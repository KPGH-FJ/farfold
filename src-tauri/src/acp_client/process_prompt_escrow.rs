//! One process's transient prompt resources, not a completion task.
//! Resource destruction is NOT proof that a committed request stopped.
use super::super::{
    history_admission::{Failure, OfferedSlot, Permit},
    lifecycle::WorkLease,
};
use agent_client_protocol::{
    RawJsonRpcMessage, RawJsonRpcParams,
    schema::v1::{RequestId, Response},
};
use serde_json::Value;
use std::sync::{
    Arc, Mutex, OnceLock, Weak,
    atomic::{AtomicBool, Ordering},
};
use tokio::time::Instant;

use super::super::service_config::copilot::{ByokOutcome, ByokOutcomeCheck};

#[derive(Clone, Default)]
pub(in crate::acp_client) struct PromptEscrow {
    state: Arc<Mutex<State>>,
    pool: Option<Arc<super::super::history_admission::Admission>>,
    copilot_byok_check: Arc<OnceLock<ByokOutcomeCheck>>,
}
#[derive(Default)]
struct State {
    reaped: bool,
    resources: Vec<Resource>,
}
struct Resource {
    id: u64,
    session_id: Arc<str>,
    wire: WirePrompt,
    slot: Option<OfferedSlot>,
    work: Option<WorkLease>,
    completed: Arc<AtomicBool>,
    copilot_byok_outcome: ByokOutcome,
}
enum WirePrompt {
    Unsent,
    Sent(RequestId),
    Answered {
        error: bool,
        preflight_declined: bool,
        result_unconfirmed: bool,
    },
}
impl Resource {
    // Called after a known result, confirmed exact session close or owner reap.
    fn finish(mut self) {
        // Release outside both escrow and lifecycle locks. Slot release may
        // synchronously wake another waiter. The old WorkLease is released
        // first so that wake cannot observe it as still active.
        drop(self.work.take());
        self.completed.store(true, Ordering::Release);
        if let Some(slot) = self.slot.take() {
            slot.release();
        }
    }
}
impl Drop for Resource {
    fn drop(&mut self) {
        // Abort/panic, poisoned escrow, or last-control destruction is unknown.
        // OfferedSlot's destructor does NOT release the admission entry.
        // Reuse the existing scalar/managed-update transfer, not a WorkLease
        // stored inside ConnectionLife (which would create an Arc cycle).
        if let Some(work) = self.work.take() {
            work.retain_until_terminated();
        }
    }
}

/// Non-owning observation authority for exactly one committed request.
/// Dropping or aborting any holder does nothing to active capacity.
#[derive(Clone)]
pub(in crate::acp_client) struct PromptObservation {
    cell: Weak<Mutex<State>>,
    id: u64,
    session_id: Arc<str>,
    completed: Arc<AtomicBool>,
    check_copilot_byok_outcome: bool,
}

pub(in crate::acp_client) enum SessionCloseConfirmation {
    Confirmed,
    WaitForOriginal,
    Rejected,
}
impl PromptEscrow {
    pub(in crate::acp_client) fn for_pool(
        pool: Arc<super::super::history_admission::Admission>,
    ) -> Self {
        Self {
            pool: Some(pool),
            ..Self::default()
        }
    }
    pub(in crate::acp_client) fn coordination_bytes() -> usize {
        std::mem::size_of::<(
            Self,
            State,
            Resource,
            PromptObservation,
            WorkLease,
            OfferedSlot,
        )>()
    }
    pub(in crate::acp_client) fn check_copilot_byok_outcome(&self, check: ByokOutcomeCheck) {
        self.copilot_byok_check.get_or_init(|| check);
    }
    /// Synchronous final pre-SDK boundary. `work` and `permit` are still
    /// definitely unsent on any failure before commit_prompt succeeds.
    pub(in crate::acp_client) fn commit(
        &self,
        session_id: &str,
        permit: &Permit,
        work: WorkLease,
        deadline: Instant,
    ) -> Result<PromptObservation, Failure> {
        let pool = self.pool.as_ref().ok_or(Failure::Unavailable)?;
        if !permit.belongs_to(pool) {
            return Err(Failure::Invalid);
        }
        let mut state = self.state.lock().map_err(|_| Failure::Unavailable)?;
        if state.reaped {
            return Err(Failure::Closed);
        }
        // No potentially allocating Vec growth after the offer commits.
        state
            .resources
            .try_reserve(1)
            .map_err(|_| Failure::Unavailable)?;
        let session_id: Arc<str> = session_id.into();
        let completed = Arc::new(AtomicBool::new(false));
        // The scheduler lock linearizes actual-window closure, queued or
        // granted cancellation, the absolute deadline, and SDK-offer authority.
        // Lock order is escrow -> admission; no inverse path exists.
        let slot = permit.commit_prompt(deadline)?;
        let id = slot.id();
        state.resources.push(Resource {
            id,
            session_id: session_id.clone(),
            wire: WirePrompt::Unsent,
            slot: Some(slot),
            work: Some(work),
            completed: completed.clone(),
            copilot_byok_outcome: ByokOutcome::default(),
        });
        Ok(PromptObservation {
            cell: Arc::downgrade(&self.state),
            id,
            session_id,
            completed,
            check_copilot_byok_outcome: self.copilot_byok_check.get().is_some(),
        })
    }

    /// Keep the request identity, first reply shape and scoped diagnostic state.
    /// The SDK still owns matching, decoding and delivery to the session pump.
    pub(in crate::acp_client) fn inspect(&self, message: &RawJsonRpcMessage, outgoing: bool) {
        match (outgoing, message) {
            (true, RawJsonRpcMessage::Request(request))
                if request.method.as_ref() == "session/prompt" =>
            {
                let Some(RawJsonRpcParams::Object(params)) = request.params.as_ref() else {
                    return;
                };
                let Some(session_id) = params.get("sessionId").and_then(Value::as_str) else {
                    return;
                };
                if let Ok(mut state) = self.state.lock()
                    && let Some(resource) = state.resources.iter_mut().find(|resource| {
                        resource.session_id.as_ref() == session_id
                            && matches!(resource.wire, WirePrompt::Unsent)
                    })
                {
                    resource.wire = WirePrompt::Sent(request.id.clone());
                }
            }
            (false, RawJsonRpcMessage::Response(response)) => {
                let Some(id) = message.response_id() else {
                    return;
                };
                if let Ok(mut state) = self.state.lock()
                    && let Some(resource) = state.resources.iter_mut().find(|resource| {
                        matches!(&resource.wire, WirePrompt::Sent(request) if request == id)
                    })
                {
                    resource.wire = WirePrompt::Answered {
                        error: matches!(response, Response::Error { .. }),
                        preflight_declined: matches!(response, Response::Error { error, .. }
                            if super::super::codex_work::preflight_declined(error)),
                        result_unconfirmed: matches!(response, Response::Result { result, .. }
                            if resource.copilot_byok_outcome.unconfirmed(result)),
                    };
                }
            }
            (false, RawJsonRpcMessage::Notification(notification))
                if notification.method.as_ref() == "session/update" =>
            {
                let Some(&check) = self.copilot_byok_check.get() else {
                    return;
                };
                let Some(RawJsonRpcParams::Object(params)) = notification.params.as_ref() else {
                    return;
                };
                let Some(session_id) = params.get("sessionId").and_then(Value::as_str) else {
                    return;
                };
                if let Ok(mut state) = self.state.lock()
                    && let Some(resource) = state.resources.iter_mut().find(|resource| {
                        resource.session_id.as_ref() == session_id
                            && matches!(resource.wire, WirePrompt::Sent(_))
                    })
                {
                    let update = params
                        .get("update")
                        .filter(|_| !params.contains_key("_meta"));
                    resource
                        .copilot_byok_outcome
                        .observe(check, update.unwrap_or(&Value::Null));
                }
            }
            _ => {}
        }
    }

    /// ONLY the exact Child/OwnedGroup owner calls this, immediately before
    /// ProcessControl.done becomes Some, after exit + group-ended are facts.
    /// An unexpected nonzero exit still qualifies; `stop()`/EOF/timeout do not.
    pub(super) fn process_reaped(&self, _reaped: super::ReapedProcess) {
        let resources = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            state.reaped = true;
            std::mem::take(&mut state.resources)
        };
        for resource in resources {
            resource.finish();
        }
    }
}
impl PromptObservation {
    pub(in crate::acp_client) fn receipt_id(&self) -> u64 {
        self.id
    }

    pub(in crate::acp_client) fn matched_wire_error(&self) -> bool {
        self.cell.upgrade().is_some_and(|cell| {
            cell.lock().is_ok_and(|state| {
                state.resources.iter().any(|resource| {
                    resource.id == self.id
                        && matches!(resource.wire, WirePrompt::Answered { error: true, .. })
                })
            })
        })
    }

    pub(in crate::acp_client) fn result_unconfirmed(&self) -> bool {
        self.check_copilot_byok_outcome
            && self.cell.upgrade().is_some_and(|cell| {
                cell.lock().is_ok_and(|state| {
                    state.resources.iter().any(|resource| {
                        resource.id == self.id
                            && matches!(
                                resource.wire,
                                WirePrompt::Answered {
                                    result_unconfirmed: true,
                                    ..
                                }
                            )
                    })
                })
            })
    }

    pub(in crate::acp_client) fn awaits_wire_response(&self, session_id: &str) -> bool {
        if self.session_id.as_ref() != session_id {
            return false;
        }
        self.cell.upgrade().is_some_and(|cell| {
            cell.lock().is_ok_and(|state| {
                state.resources.iter().any(|resource| {
                    resource.id == self.id && matches!(resource.wire, WirePrompt::Sent(_))
                })
            })
        })
    }

    /// Only an accepted, matched official close for this live session may
    /// retire an unanswered prompt without manufacturing its original result.
    pub(in crate::acp_client) fn confirm_session_close(
        &self,
        session_id: &str,
        original_projected: bool,
        deliver_close_receipt: impl FnOnce() -> bool,
    ) -> SessionCloseConfirmation {
        use SessionCloseConfirmation::{Confirmed, Rejected, WaitForOriginal};
        if self.session_id.as_ref() != session_id {
            return Rejected;
        }
        let Some(cell) = self.cell.upgrade() else {
            return Rejected;
        };
        let resource = {
            let Ok(mut state) = cell.lock() else {
                return Rejected;
            };
            let index = state
                .resources
                .iter()
                .position(|resource| resource.id == self.id);
            let wire = index.map(|index| &state.resources[index].wire);
            if state.reaped || matches!(wire, Some(WirePrompt::Unsent)) {
                return Rejected;
            }
            // Serializes with wire observation. The SDK may have received
            // the original response or released its slot before the pump
            // has published the corresponding event.
            if !original_projected && !matches!(wire, Some(WirePrompt::Sent(_))) {
                return WaitForOriginal;
            }
            if !deliver_close_receipt() {
                return Rejected;
            }
            index.map(|index| state.resources.swap_remove(index))
        };
        if let Some(resource) = resource {
            resource.finish();
        }
        Confirmed
    }
    /// Input is the existing successfully decoded/serialized response result;
    /// no raw Agent event, error string, timeout or UI state grants authority.
    pub(in crate::acp_client) fn observe(&self, outcome: &Result<Value, String>) {
        if !outcome.as_ref().is_ok_and(|value| {
            matches!(
                value.get("stopReason").and_then(Value::as_str),
                Some("end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled")
            )
        }) {
            return;
        }
        self.finish_when(|_| true);
    }

    /// A verified official worker can explicitly decline before starting
    /// its turn. The first wire reply and the SDK callback must agree for
    /// this receipt. No other error or local observation ends the lease.
    pub(in crate::acp_client) fn finish_preflight_decline(
        &self,
        official_work: bool,
        error: &agent_client_protocol::Error,
    ) -> bool {
        official_work
            && super::super::codex_work::preflight_declined(error)
            && self.finish_when(|wire| {
                matches!(
                    wire,
                    WirePrompt::Answered {
                        error: true,
                        preflight_declined: true,
                        ..
                    }
                )
            })
    }

    fn finish_when(&self, confirmed: impl Fn(&WirePrompt) -> bool) -> bool {
        let Some(cell) = self.cell.upgrade() else {
            return false;
        };
        let resource = {
            let Ok(mut state) = cell.lock() else {
                return false;
            };
            state
                .resources
                .iter()
                .position(|r| r.id == self.id && confirmed(&r.wire))
                .map(|index| state.resources.swap_remove(index))
        };
        let Some(resource) = resource else {
            return false;
        };
        resource.finish();
        true
    }

    /// Only an explicit finish sets this fact. Weak/missing/poisoned is not
    /// completion, and an already known terminal cannot revert on cell Drop.
    pub(in crate::acp_client) fn unresolved(&self) -> bool {
        !self.completed.load(Ordering::Acquire)
    }
}

#[cfg(test)]
#[path = "process_prompt_escrow_tests.rs"]
mod tests;
