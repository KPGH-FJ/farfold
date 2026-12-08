//! Commands are serialized by their one actual session pump.
use super::*;
use agent_client_protocol::schema::v1::ContentBlock;

/// Commands delivered to the session pump task.
pub(crate) enum SessionControl {
    ToolsChange {
        request: Box<super::super::session_tool_changes::Request>,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), super::super::session_tool_changes::ChangeError>>,
    },
    ToolsRead {
        request: Box<super::super::session_tools::Request>,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), super::super::session_tools::ToolsError>>,
    },
    IdentityRead {
        request: Box<super::super::identity_read::Request>,
        scope: super::super::manager::AccountScope,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<super::super::identity_read::Reply>,
    },
    WorkspaceAccessDecision {
        request: Box<super::super::workspace_access::Request>,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<
            Result<
                super::super::workspace_access::decision::Admission,
                super::super::workspace_access::decision::DecisionError,
            >,
        >,
    },
    WorkspaceAccessDecisionCommit {
        request: Box<super::super::workspace_access::decision::Commit>,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<
            Result<
                super::super::workspace_access::decision::Sent,
                super::super::workspace_access::decision::DecisionError,
            >,
        >,
    },
    WorkspaceAccessRead {
        request: Box<super::super::workspace_access::Read>,
        deadline: tokio::time::Instant,
    },
    Fork {
        request: Box<super::super::session_fork::ForkRequest>,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<
            Result<
                Arc<super::super::session_fork::SourceFork>,
                super::super::session_fork::AdmissionFailure,
            >,
        >,
    },
    Prompt {
        blocks: Vec<ContentBlock>,
        grant: Box<super::super::active_prompt::Granted>,
        result: oneshot::Sender<super::super::active_prompt::DispatchResult>,
    },
    CancelPrompt {
        request: super::super::active_prompt::CancelRequest,
        deadline: tokio::time::Instant,
    },
    Cancel {
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), String>>,
    },
    StopTask {
        connection_id: String,
        task_id: String,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<Value, String>>,
    },
    SetConfig {
        config_id: String,
        value: Value,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<Value, String>>,
    },
    ConfirmConfig {
        displayed: Value,
        connection_id: Option<String>,
        restore_selection: Option<Value>,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<Value, String>>,
    },
    OriginalConfig {
        connection_id: String,
        request: super::super::original_config::Request,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<Value, String>>,
    },
    /// `session/set_mode` — agents that expose `modes` outside
    /// `configOptions` (the synthetic `mode` option in the UI calls this).
    SetMode {
        mode_id: String,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), String>>,
    },
    Close {
        /// Automatic read cleanup must preserve newly arrived interactions.
        require_idle_interactions: bool,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), String>>,
    },
    RetireChangedService {
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<bool, String>>,
    },
    /// Close on the original route as the first step of deletion.
    DeleteClose {
        deadline: tokio::time::Instant,
        /// A confirmed close reports whether deletion is still admissible.
        result: oneshot::Sender<Result<bool, String>>,
    },
    CheckUnapprovedStoppedClose {
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<Option<StoppedToolCloseReceipt>, String>>,
    },
    CloseUnapprovedStopped {
        tool_call_id: String,
        proof_id: String,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<StoppedToolCloseReceipt, String>>,
    },
    CheckUnconfirmedStopClose {
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<Option<UnconfirmedStopCloseReceipt>, String>>,
    },
    CloseUnconfirmedStop {
        proof_id: String,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<UnconfirmedStopCloseReceipt, String>>,
    },
    CheckFailedWorkClose {
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<Option<FailedWorkCloseReceipt>, String>>,
    },
    CloseFailedWork {
        proof_id: String,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<FailedWorkCloseReceipt, String>>,
    },
    /// Internal handoff owner retains this one close until its actual reply.
    ForkClose {
        result: oneshot::Sender<Result<(), String>>,
    },
    /// `session/delete` — removes the session agent-side, then ends the pump.
    Delete {
        opening: Option<super::super::lifecycle::OpenReservation>,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), super::super::mutation::DeleteFailure>>,
    },
    /// Detach a live local route only after this pump confirms it is idle.
    Detach {
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), String>>,
    },
    /// Remove a local route before local-only deletion.
    DeleteDetach {
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<(), String>>,
    },
    /// Metadata mutation serialized with this session's prompt/config admission.
    Archive {
        row: Box<crate::meta_store::SessionRow>,
        canonical_cwd: String,
        reservations: Vec<super::super::lifecycle::OpenReservation>,
        admission: crate::managed_update::ActivityPermit,
        deadline: tokio::time::Instant,
        result: oneshot::Sender<Result<crate::meta_store::SessionRow, String>>,
    },
    FlushReceived(oneshot::Sender<()>),
    /// Local teardown without a protocol call (connection already dead).
    Shutdown,
}

impl SessionControl {
    pub(super) fn deletion(&self) -> bool {
        matches!(
            self,
            Self::DeleteClose { .. } | Self::Delete { .. } | Self::DeleteDetach { .. }
        )
    }
    pub(super) async fn pending_tools_error(
        &self,
        store: &super::super::model_guard::ConfigStore,
        native: &str,
    ) -> Option<String> {
        if matches!(
            self,
            Self::Prompt { .. }
                | Self::SetConfig { .. }
                | Self::ConfirmConfig { .. }
                | Self::OriginalConfig { .. }
                | Self::SetMode { .. }
                | Self::Fork { .. }
                | Self::Delete { .. }
                | Self::Archive { .. }
                | Self::WorkspaceAccessDecision { .. }
                | Self::WorkspaceAccessDecisionCommit { .. }
        ) {
            super::super::session_tool_recovery::require_ready(store, native)
                .await
                .err()
        } else {
            None
        }
    }
    pub(super) fn reject_abandoned(self) {
        match self {
            Self::Delete { result, .. } => {
                let _ = result.send(Err(super::super::mutation::DeleteFailure::NotDispatched));
            }
            Self::ToolsChange { result, .. } => {
                let _ = result.send(Err(super::super::session_tool_changes::Code::Timeout.into()));
            }
            _ => {}
        }
    }
    pub(super) fn reject_restore(
        self,
        error: String,
        code: super::super::restore_confirmation::Code,
    ) {
        let restore = matches!(
            &self,
            Self::ConfirmConfig {
                restore_selection: Some(_),
                ..
            }
        );
        self.reject(code.for_restore(restore, error));
    }
    pub(super) fn reject(self, error: String) {
        match self {
            Self::ToolsChange { result, .. } => {
                let _ = result.send(Err(super::super::session_tool_changes::Code::Changed.into()));
            }
            Self::ToolsRead { result, .. } => {
                let _ = result.send(Err(super::super::session_tools::Code::Changed.into()));
            }
            Self::IdentityRead { result, .. } => {
                let _ = result.send(Err(super::super::identity_read::Code::Changed.into()));
            }
            Self::WorkspaceAccessDecision { result, .. } => {
                let _ = result.send(Err(
                    super::super::workspace_access::decision::DecisionError::rejected(
                        super::super::workspace_access::decision::Code::Changed,
                    ),
                ));
            }
            Self::WorkspaceAccessDecisionCommit { result, .. } => {
                let _ = result.send(Err(
                    super::super::workspace_access::decision::DecisionError::rejected(
                        super::super::workspace_access::decision::Code::Changed,
                    ),
                ));
            }
            Self::WorkspaceAccessRead { request, .. } => {
                request.reject(super::super::workspace_access::ErrorKind::Changed);
            }
            Self::Prompt { result, .. } => {
                let _ = result.send(super::super::active_prompt::DispatchResult::Rejected(error));
            }
            Self::CancelPrompt { request, .. } => {
                let _ = request.result.send(Err(error));
            }
            Self::Cancel { result, .. }
            | Self::SetMode { result, .. }
            | Self::Close { result, .. }
            | Self::ForkClose { result }
            | Self::Detach { result, .. }
            | Self::DeleteDetach { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::DeleteClose { result, .. } | Self::RetireChangedService { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::Delete { result, .. } => {
                let _ = result.send(Err(super::super::mutation::DeleteFailure::NotDispatched));
            }
            Self::StopTask { result, .. }
            | Self::SetConfig { result, .. }
            | Self::OriginalConfig { result, .. }
            | Self::ConfirmConfig { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::CheckUnapprovedStoppedClose { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::CloseUnapprovedStopped { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::CheckUnconfirmedStopClose { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::CloseUnconfirmedStop { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::CheckFailedWorkClose { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::CloseFailedWork { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::Archive { result, .. } => {
                let _ = result.send(Err(error));
            }
            Self::Fork { result, .. } => {
                let _ = result.send(Err(error.into()));
            }
            Self::FlushReceived(_) | Self::Shutdown => {}
        }
    }
    pub(super) fn abandoned(&self) -> bool {
        let (deadline, closed) = match self {
            Self::ToolsChange {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::ToolsRead {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::IdentityRead {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::WorkspaceAccessDecision {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::WorkspaceAccessDecisionCommit {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::WorkspaceAccessRead { deadline, request } => (*deadline, request.closed()),
            Self::ForkClose { result } => return result.is_closed(),
            Self::Fork {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::Prompt { grant, result, .. } => (grant.deadline, result.is_closed()),
            Self::CancelPrompt { request, deadline } => (*deadline, request.result.is_closed()),
            Self::Cancel { deadline, result }
            | Self::SetMode {
                deadline, result, ..
            }
            | Self::Close {
                deadline, result, ..
            }
            | Self::Detach { deadline, result }
            | Self::DeleteDetach { deadline, result } => (*deadline, result.is_closed()),
            Self::DeleteClose { deadline, result }
            | Self::RetireChangedService { deadline, result } => (*deadline, result.is_closed()),
            Self::Delete {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::StopTask {
                deadline, result, ..
            }
            | Self::SetConfig {
                deadline, result, ..
            }
            | Self::OriginalConfig {
                deadline, result, ..
            }
            | Self::ConfirmConfig {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::CheckUnapprovedStoppedClose { deadline, result } => {
                (*deadline, result.is_closed())
            }
            Self::CloseUnapprovedStopped {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::CheckUnconfirmedStopClose { deadline, result } => (*deadline, result.is_closed()),
            Self::CloseUnconfirmedStop {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::CheckFailedWorkClose { deadline, result } => (*deadline, result.is_closed()),
            Self::CloseFailedWork {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::Archive {
                deadline, result, ..
            } => (*deadline, result.is_closed()),
            Self::FlushReceived(_) | Self::Shutdown => return false,
        };
        closed || tokio::time::Instant::now() >= deadline
    }
}

pub(super) struct LocalDetach {
    reply: oneshot::Sender<Result<(), String>>,
    lease: super::super::lifecycle::OperationLease,
}

pub(super) fn retire_changed_service(
    result: oneshot::Sender<Result<bool, String>>,
    ctx: &DispatchContext<'_>,
    revision_rejected: bool,
    busy: bool,
) {
    let outcome = if !revision_rejected {
        Ok(false)
    } else if busy
        || super::restore_config::deletion_busy(ctx)
        || ctx
            .terminals
            .is_some_and(super::tool_terminal::Session::blocked)
    {
        Err(super::super::session::SERVICE_CONNECTION_BUSY.into())
    } else {
        ctx.ops.life.retire_changed_service().map(|()| true)
    };
    let _ = result.send(outcome);
}

impl LocalDetach {
    pub(super) fn start(
        ctx: &DispatchContext<'_>,
        busy: bool,
        reply: oneshot::Sender<Result<(), String>>,
    ) -> Option<Self> {
        if busy {
            let _ = reply.send(Err(
                "请先完成此对话的任务及待处理事项，再关闭或重新连接".into()
            ));
            return None;
        }
        // Use the same exact session exclusion as remote close. A tool report
        // can still own this lease after its caller stops waiting.
        match ctx.ops.life.operation(format!("open:{}", ctx.session_id)) {
            Ok(lease) => Some(Self { reply, lease }),
            Err(error) => {
                let _ = reply.send(Err(error));
                None
            }
        }
    }

    pub(super) fn finish(self, sessions: &SessionMap, session_id: &str) {
        let Self { reply, lease } = self;
        let outcome = sessions
            .lock()
            .map(|mut entries| {
                entries.remove(session_id);
            })
            .map_err(|_| "无法完成对话关闭，请重试".to_string());
        drop(lease);
        let _ = reply.send(outcome);
    }
}

pub(super) async fn saved_delete_ready(
    store: &super::super::model_guard::ConfigStore,
    native: &str,
) -> bool {
    let id = crate::meta_store::MetaStore::dismissed_id(&store.agent_id, &store.cwd, native);
    store
        .store
        .run(move |store| store.require_delete_ready(&id))
        .await
        .is_ok()
}

pub(crate) fn clear_connection_interactions(
    pending: &PendingPermissions,
    forms: &PendingElicitations,
    life: &Arc<ConnectionLife>,
) {
    if let Ok(map) = pending.lock() {
        let mut ids = map
            .iter()
            .filter(|(_, item)| item.lease.belongs_to(life))
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        drop(map);
        cancel_permissions(pending, &mut ids);
    }
    if let Ok(map) = forms.lock() {
        let mut ids = map
            .iter()
            .filter(|(_, item)| item.lease.belongs_to(life))
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        drop(map);
        cancel_elicitations(forms, &mut ids);
    }
}

#[cfg(test)]
mod restore_confirmation_tests {
    use super::*;
    use crate::acp_client::restore_confirmation::Code;

    #[tokio::test]
    async fn common_rejection_only_classifies_saved_selection_confirmation() {
        for code in [Code::ReadOnly, Code::Opening, Code::ForkPending] {
            for restore in [false, true] {
                let (result, receive) = oneshot::channel();
                let command = SessionControl::ConfirmConfig {
                    displayed: serde_json::json!({"private":"PRIVATE_DISPLAYED_CANARY"}),
                    connection_id: Some("PRIVATE_CONNECTION_CANARY".into()),
                    restore_selection: restore
                        .then(|| serde_json::json!({"private":"PRIVATE_SELECTED_CANARY"})),
                    deadline: tokio::time::Instant::now() + std::time::Duration::from_secs(1),
                    result,
                };
                command.reject_restore("PRIVATE_ORIGINAL_ERROR_CANARY".into(), code);
                assert_eq!(
                    receive.await.unwrap(),
                    Err::<Value, _>(if restore {
                        code.into()
                    } else {
                        "PRIVATE_ORIGINAL_ERROR_CANARY".into()
                    })
                );
            }
        }
        let (result, receive) = oneshot::channel();
        SessionControl::SetConfig {
            config_id: "PRIVATE_CONFIG_CANARY".into(),
            value: Value::Null,
            deadline: tokio::time::Instant::now(),
            result,
        }
        .reject_restore("unchanged unrelated command".into(), Code::Opening);
        assert_eq!(
            receive.await.unwrap(),
            Err::<Value, _>("unchanged unrelated command".into())
        );
    }
}
