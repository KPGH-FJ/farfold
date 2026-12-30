//! Official zero-send ownership for the explicitly authorized, separate Codex profile.
#[cfg(target_os = "macos")]
mod owner;
#[cfg(target_os = "macos")]
mod short_text;
#[cfg(target_os = "macos")]
pub(super) mod transport;
#[cfg(any(target_os = "macos", test))]
#[cfg_attr(
    windows,
    expect(
        dead_code,
        reason = "Windows checks account reads and rejects paths for the macOS-only thread route"
    )
)]
mod wire;

use crate::meta_store::AgentRow;
use serde::Serialize;

pub(super) const PURPOSE: &str = "codex-official-check";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Descriptor {
    id: &'static str,
    model_option_id: &'static str,
    reasoning_option_id: &'static str,
    read_only_work: bool,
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
    #[cfg(target_os = "macos")]
    if transport::profile_selected(row, data, store)? {
        return Ok(Some(Descriptor {
            id: PURPOSE,
            model_option_id: "model",
            reasoning_option_id: "reasoning_effort",
            read_only_work: true,
        }));
    }
    let _ = (row, data, store);
    Ok(None)
}

#[cfg(target_os = "macos")]
pub(super) use owner::{OpenRequest, checked_work_account, open};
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
