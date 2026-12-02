//! Optional, exact-user-message images from Qoder's official local history SDK.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Reason {
    Unavailable,
    #[cfg(target_os = "macos")]
    Changed,
    #[cfg(target_os = "macos")]
    Invalid,
    #[cfg(target_os = "macos")]
    Limit,
    #[cfg(target_os = "macos")]
    Cancelled,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct HistoryImage {
    message_id: String,
    content: Content,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Content {
    Image {
        #[serde(rename = "mimeType")]
        mime_type: String,
        data: String,
    },
}

#[cfg(target_os = "macos")]
mod read;
#[cfg(target_os = "macos")]
mod source;
#[cfg(target_os = "macos")]
pub(super) use read::Source;

#[cfg(not(target_os = "macos"))]
mod unsupported {
    use super::{HistoryImage, Reason};
    use crate::{
        acp_client::{lifecycle::ConnectionLife, model_guard::ConfigStore, operations::Operation},
        meta_store::AgentRow,
    };
    use std::{path::Path, sync::Arc};

    #[derive(Clone)]
    pub(in crate::acp_client) struct Source;

    impl Source {
        pub(in crate::acp_client) fn capture(_: &AgentRow, _: &Path, _: &Path) -> Option<Self> {
            None
        }

        pub(in crate::acp_client) async fn read(
            &self,
            _: &ConfigStore,
            _: &Path,
            _: &str,
            _: &[String],
            _: &Operation,
            _: &Arc<ConnectionLife>,
        ) -> Result<Vec<HistoryImage>, Reason> {
            Err(Reason::Unavailable)
        }
    }
}
#[cfg(not(target_os = "macos"))]
pub(super) use unsupported::Source;
