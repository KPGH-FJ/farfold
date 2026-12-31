//! Official account verification and work in a separately signed-in Codex profile.
#[cfg(any(target_os = "macos", windows))]
mod account;
#[cfg(any(windows, test))]
pub(in crate::acp_client) mod account_probe;
#[cfg(target_os = "macos")]
mod owner;
#[cfg(target_os = "macos")]
mod short_text;
#[cfg(target_os = "macos")]
pub(super) mod transport;
#[cfg(windows)]
#[path = "transport/windows.rs"]
pub(super) mod transport;
#[cfg(any(target_os = "macos", windows))]
#[cfg_attr(
    windows,
    expect(
        dead_code,
        reason = "Windows uses the account exchange only, not the macOS unsent-thread exchange"
    )
)]
mod wire;

use crate::meta_store::{AgentRow, codex_app_server::WorkScope};
use serde::Serialize;

pub(super) const PURPOSE: &str = "codex-official-check";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Descriptor {
    id: &'static str,
    model_option_id: &'static str,
    reasoning_option_id: &'static str,
    zero_send: bool,
    workspace_write: bool,
    read_only_work: bool,
}

impl Descriptor {
    pub(super) fn permits(&self, scope: WorkScope) -> bool {
        match scope {
            WorkScope::ReadOnly => self.read_only_work,
            WorkScope::WorkspaceWrite => self.workspace_write,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationAccess {
    kind: &'static str,
    receipt: Receipt,
    #[serde(skip_serializing_if = "Option::is_none")]
    short_text: Option<ShortTextAccess>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortTextAccess {
    permit: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Receipt {
    account_verified: bool,
    provider: &'static str,
    file_access: &'static str,
    tool_network: bool,
    approval: &'static str,
    model: String,
    effort: String,
}

pub(super) fn descriptor(
    row: &AgentRow,
    data: &std::path::Path,
    store: &crate::meta_store::MetaStore,
) -> Result<Option<Descriptor>, String> {
    if account::profile_selected(row, data, store)? {
        return Ok(Some(Descriptor {
            id: PURPOSE,
            model_option_id: "model",
            reasoning_option_id: "reasoning_effort",
            zero_send: cfg!(target_os = "macos"),
            workspace_write: cfg!(target_os = "macos"),
            read_only_work: cfg!(any(
                target_os = "macos",
                all(windows, target_arch = "x86_64")
            )),
        }));
    }
    Ok(None)
}

// Each new conversation has its own process. Reading the original ACP
// options is allowed, but that peer cannot test the independent profile.
// After a real offer the conversation stays on its original connection.
pub(super) struct Preparation {
    data: std::path::PathBuf,
    selected: bool,
    offered: std::sync::atomic::AtomicBool,
}

impl Preparation {
    pub(super) fn new(
        row: &AgentRow,
        data: &std::path::Path,
        store: &crate::meta_store::MetaStore,
    ) -> Result<Self, String> {
        Ok(Self {
            data: data.into(),
            selected: account::profile_selected(row, data, store)?,
            offered: false.into(),
        })
    }

    pub(super) fn check(&self, config: &super::model_guard::ConfigStore) -> Result<(), String> {
        use std::sync::atomic::Ordering;
        if self.offered.load(Ordering::Acquire) {
            return Ok(());
        }
        const REVIEW: &str = "请在新对话中核对独立登录和权限后再发送";
        if self.selected {
            return Err(REVIEW.into());
        }
        let row = config.store.get_agent(&config.agent_id)?.ok_or(REVIEW)?;
        if account::profile_selected(&row, &self.data, &config.store)? {
            return Err(REVIEW.into());
        }
        Ok(())
    }

    pub(super) fn offered(&self) {
        self.offered
            .store(true, std::sync::atomic::Ordering::Release);
    }
}

pub(super) use account::checked_work_account;
#[cfg(target_os = "macos")]
pub(super) use owner::{OpenRequest, open};
#[cfg(target_os = "macos")]
pub(super) use short_text::{AttemptInput, dispatch};

#[derive(Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ShortTextOutcome {
    #[cfg(target_os = "macos")]
    Completed {
        session_id: String,
        turn_id: String,
        reply: String,
        source_events: Vec<serde_json::Value>,
    },
    Rejected {
        message: &'static str,
    },
    #[cfg(target_os = "macos")]
    Unknown {
        message: &'static str,
    },
}

#[cfg(test)]
mod capability_tests {
    use super::*;

    #[test]
    fn read_only_work_grants_no_other_opening() {
        let mut selected = Descriptor {
            id: PURPOSE,
            model_option_id: "model",
            reasoning_option_id: "reasoning_effort",
            zero_send: false,
            workspace_write: false,
            read_only_work: true,
        };
        assert!(selected.permits(WorkScope::ReadOnly));
        assert!(!selected.permits(WorkScope::WorkspaceWrite));
        let wire = serde_json::to_value(&selected).unwrap();
        assert_eq!(wire["readOnlyWork"], true);
        assert_eq!(wire["zeroSend"], false);
        assert_eq!(wire["workspaceWrite"], false);
        selected.read_only_work = false;
        selected.zero_send = true;
        assert!(!selected.permits(WorkScope::ReadOnly));
        assert!(!selected.permits(WorkScope::WorkspaceWrite));
    }
}
