//! App-owned active prompt admission. No Agent actor waits on this queue.
use super::{
    history_admission::{Admission, Cancel, Failure, Owner, Permit, Policy, Waiting},
    manager::AcpManager,
    prompt_wait::RequestGuard,
};
use agent_client_protocol::schema::v1::ContentBlock;
use serde_json::Value;
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use tokio::time::Instant;

pub(super) type PublicSnapshot = Arc<Mutex<Value>>;
pub(super) type ProgressSink = Arc<dyn Fn(Progress) -> Result<(), String> + Send + Sync>;
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Waiting,
    Preparing,
    Offered,
}
#[derive(Clone, Copy, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub receipt_id: u64,
    pub phase: Phase,
}
pub(super) struct Request {
    pub resource: Option<Box<crate::compute::resources::Permit>>,
    pub owner: Owner,
    pub connection_id: String,
    pub expected_current: Value,
    pub progress: ProgressSink,
    pub deadline: Instant,
}
pub(crate) struct Granted {
    pub(super) resource: Option<Box<crate::compute::resources::Permit>>,
    pub(super) permit: Permit,
    pub(super) owner: Owner,
    pub(super) connection_id: String,
    pub(super) launched_service: Option<super::service_connection::ServiceContext>,
    pub(super) session_id: String,
    pub(super) expected_current: Value,
    pub(super) progress: ProgressSink,
    pub(super) deadline: Instant,
    pub(super) receipt_id: u64,
}
pub(crate) struct CancelRequest {
    pub(super) owner: Owner,
    pub(super) receipt_id: u64,
    pub(super) result: tokio::sync::oneshot::Sender<Result<bool, String>>,
}
pub(crate) enum DispatchResult {
    Rejected(String),
    // SDK offer/registration may fail after the request entered its queue.
    Offered(Result<(), String>),
}
pub(super) enum DispatchFailure {
    Error(String),
    Deadline,
}
impl From<String> for DispatchFailure {
    fn from(error: String) -> Self {
        Self::Error(error)
    }
}
impl From<&str> for DispatchFailure {
    fn from(error: &str) -> Self {
        Self::Error(error.into())
    }
}
pub(super) struct Input<'a> {
    pub agent: &'a str,
    pub cwd: &'a Path,
    pub session: &'a str,
    pub blocks: Vec<ContentBlock>,
    pub request: Request,
    pub store: &'a crate::meta_store::MetaStore,
}
pub(super) fn production() -> Arc<Admission> {
    // Initial engineering choice, not a measured optimum or RSS cap.
    Admission::new(Policy {
        active: 2,
        pending: 8,
        bytes: 64 * 1024 * 1024,
    })
    .expect("valid active prompt policy")
}
pub(super) fn failure(error: Failure) -> String {
    format!("FAILED: {}", failure_code(error))
}
fn failure_code(error: Failure) -> &'static str {
    match error {
        Failure::Full => "PROMPT_QUEUE_FULL",
        Failure::Payload => "PROMPT_QUEUE_PAYLOAD",
        Failure::Cancelled => "PROMPT_QUEUE_CANCELLED",
        Failure::Timeout => "PROMPT_QUEUE_TIMEOUT",
        Failure::Closed | Failure::Invalid | Failure::Unavailable => "PROMPT_QUEUE_UNAVAILABLE",
    }
}

fn deadline_failure(guard: &RequestGuard, deadline: Instant) -> String {
    match guard.expire(deadline) {
        Ok(Cancel::CancelledWaiting) => failure(Failure::Timeout),
        Err(Failure::Cancelled) => failure(Failure::Cancelled),
        // An elapsed wait is not proof of an unsent request. Keep missing,
        // closed, poisoned and already committed observations unknown.
        _ => "session prompt deadline elapsed".into(),
    }
}

/// Read-only copy of the ONE current public report. It only rejects early;
/// the pump's real ModelGuard remains the authority after grant/save/drain.
pub(super) fn observed_sink(
    sink: super::pump::SessionSink,
    snapshot: PublicSnapshot,
) -> super::pump::SessionSink {
    Arc::new(move |event| {
        if event.get("kind").and_then(Value::as_str) == Some("configCheck")
            && event.get("sessionId").is_none()
            && event.get("update").is_none()
            && let Some(current) = event.get("check").and_then(|v| v.get("current"))
            && let Ok(mut value) = snapshot.lock()
        {
            *value = current.clone();
        }
        sink(event); // original event/order/unknown fields, outside snapshot lock
    })
}

impl Granted {
    pub(super) fn location_deadline(&self) -> Instant {
        self.deadline
            .min(Instant::now() + crate::file_read_check::CHECK_WAIT)
    }

    pub(super) async fn recheck_locations(
        &self,
        blocks: &[ContentBlock],
        until: Instant,
    ) -> Result<(), &'static str> {
        let check_wait = || {
            self.permit
                .check_reserved(self.deadline)
                .map_err(failure_code)?;
            // If a timer and a late success are both ready, timeout_at can
            // return that success. Check the batch deadline on both sides.
            if Instant::now() >= until {
                return Err("PROMPT_ATTACHMENT_UNAVAILABLE");
            }
            Ok(())
        };
        for block in blocks {
            if let ContentBlock::ResourceLink(link) = block
                && link
                    .uri
                    .get(..5)
                    .is_some_and(|scheme| scheme.eq_ignore_ascii_case("file:"))
            {
                check_wait()?;
                let checked = tokio::time::timeout_at(
                    until,
                    crate::draft_attachment::recheck_location(&link.uri),
                )
                .await;
                check_wait()?;
                if !matches!(checked, Ok(Ok(()))) {
                    return Err("PROMPT_ATTACHMENT_UNAVAILABLE");
                }
            }
        }
        Ok(())
    }
}

impl AcpManager {
    pub(super) fn prompt_snapshot(
        &self,
        agent: &str,
        cwd: &Path,
        session: &str,
    ) -> Result<(String, Value, crate::meta_store::MetaStore), String> {
        let connection = self
            .session_connection(agent, cwd, session)
            .map_err(|_| "FAILED: SESSION_UNAVAILABLE")?;
        let (snapshot, store) = {
            let sessions = connection
                .sessions
                .lock()
                .map_err(|_| "FAILED: SESSION_UNAVAILABLE")?;
            let entry = sessions.get(session).ok_or("FAILED: SESSION_UNAVAILABLE")?;
            if entry.preview_token.is_some() {
                return Err("FAILED: 此对话正在预览，加入后再继续".into());
            }
            (entry.prompt_snapshot.clone(), entry.prompt_store.clone())
        };
        let current = snapshot
            .lock()
            .map_err(|_| "FAILED: CONFIG_BLOCKED")?
            .clone();
        Ok((connection.connection_id, current, store))
    }

    pub(super) async fn admit_prompt(&self, input: Input<'_>) -> Result<(), String> {
        let Input {
            agent,
            cwd,
            session,
            blocks,
            request,
            store,
        } = input;
        let cwd_text = cwd.to_str().ok_or("FAILED: SESSION_UNAVAILABLE")?;
        let key = super::session_index::session_row_id(agent, cwd_text, session);
        if key.starts_with("v2.") {
            let prior = store
                .run(move |store| store.legacy_work_may_have_sent(&key))
                .await;
            if prior.ok() != Some(false) {
                return Err("FAILED: SESSION_UNAVAILABLE".into());
            }
        }
        let (connection, public_current, _) = self.prompt_snapshot(agent, cwd, session)?;
        // A valid Agent with no configOptions has {choices: []}; not null and
        // not a made-up model. The actual public empty snapshot is admissible.
        if connection != request.connection_id {
            return Err("FAILED: SESSION_UNAVAILABLE".into());
        }
        if !request.expected_current.is_object() || request.expected_current != public_current {
            return Err("FAILED: CONFIG_BLOCKED".into());
        }
        drop(public_current); // Do not retain a second snapshot while waiting.
        if Instant::now() >= request.deadline {
            return Err(failure(Failure::Timeout));
        }
        let cost = super::prompt_charge::whole_request(
            &request.owner,
            &blocks,
            &request.expected_current,
            [cwd_text, session, &connection],
            (std::mem::size_of::<(Request, Granted, RequestGuard, Waiting, Permit)>()
                + super::process::PromptEscrow::coordination_bytes())
            .saturating_add(
                request
                    .resource
                    .as_deref()
                    .map_or(0, |p| p.retained_bytes()),
            ),
            self.prompt_admission.policy().bytes,
        )
        .map_err(failure)?;
        let waiting = self
            .prompt_admission
            .enqueue_prompt(request.owner.clone(), cost)
            .map_err(failure)?;
        let receipt_id = waiting.receipt_id();
        let guard = RequestGuard::new(self.prompt_admission.clone(), request.owner, receipt_id);
        let phase = if waiting.queued() {
            Phase::Waiting
        } else {
            Phase::Preparing
        };
        (request.progress)(Progress { receipt_id, phase })
            .map_err(|_| failure(Failure::Unavailable))?;
        let permit = {
            let acquire = tokio::time::timeout_at(request.deadline, waiting.acquire());
            tokio::pin!(acquire);
            match acquire.as_mut().await {
                Ok(result) => result.map_err(failure)?,
                // Keep Waiting/any granted Slot alive until the mutex decides
                // whether this deadline, cancellation, or offer won first.
                Err(_) => return Err(deadline_failure(&guard, request.deadline)),
            }
        };
        (request.progress)(Progress {
            receipt_id,
            phase: Phase::Preparing,
        })
        .map_err(|_| failure(Failure::Unavailable))?;
        // A cancellation in the progress callback must not enter the pump.
        permit.check_reserved(request.deadline).map_err(failure)?;
        let granted = Granted {
            resource: request.resource,
            permit,
            owner: guard.owner().clone(),
            connection_id: connection,
            launched_service: None,
            session_id: session.to_owned(),
            expected_current: request.expected_current,
            progress: request.progress,
            deadline: request.deadline,
            receipt_id,
        };
        // Preserve early rejection after a capacity wait, before the cwd gate
        // and before the pump can save configuration or touch the index.
        if phase == Phase::Waiting {
            granted
                .recheck_locations(&blocks, granted.location_deadline())
                .await
                .map_err(|reason| format!("FAILED: {reason}"))?;
        }
        // The same absolute deadline covers queue + cwd gate + pump checks.
        let dispatch = tokio::time::timeout_at(
            request.deadline,
            crate::work_policy::admit(store, agent, cwd, || async {
                // Preserve the inner reply timer's origin separately from
                // work-policy or SDK errors; never infer it from error text.
                Ok(self
                    .send_granted_prompt(agent, cwd, session, blocks, granted)
                    .await)
            }),
        );
        tokio::pin!(dispatch);
        let outcome = match dispatch.as_mut().await {
            Ok(Ok(Ok(()))) => Ok(()),
            Ok(Ok(Err(DispatchFailure::Error(error)))) | Ok(Err(error)) => Err(error),
            Ok(Ok(Err(DispatchFailure::Deadline))) | Err(_) => {
                // Retain the same future/Granted until withdrawal is classified.
                return Err(deadline_failure(&guard, request.deadline));
            }
        };
        match outcome {
            Ok(()) => Ok(()),
            Err(error) if error.starts_with("FAILED:") || error == "WORK_DISABLED" => Err(error),
            Err(error) => match guard.cancel() {
                Ok(Cancel::CancelledWaiting) => Err(failure(Failure::Cancelled)),
                // Lost receipt / terminal won / poison: never invent unsent.
                _ => Err(error),
            },
        }
    }
}
