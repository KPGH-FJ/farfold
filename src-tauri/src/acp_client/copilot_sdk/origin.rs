//! Additional ownership metadata for a configured Copilot SDK conversation.
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::{
    acp_client::{
        service_config::{copilot, copilot_sdk_route::TextRoute},
        session_index::session_row_id,
    },
    credentials::{ServiceIdentity, valid_model},
    meta_store::SessionRow,
};

const UNCONFIRMED: &str = "无法核对这段对话的原程序、工作文件夹或 API 设置，原记录已保留";

/// The containing service record owns the selected service identity. The
/// conversation index owns the Agent, working directory, and original ID.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Origin {
    installation_id: String,
    registered_model: String,
}

impl Origin {
    /// `installation_id` comes from the managed installation verified for the
    /// launch. Record the model only after the official SDK confirms it.
    pub(in crate::acp_client) fn from_verified_route(
        installation_id: &str,
        route: &TextRoute,
    ) -> Result<Self, String> {
        let origin = Self {
            installation_id: installation_id.to_owned(),
            registered_model: route.registered_model.clone(),
        };
        let model = &route.service.identity.model;
        if installation_id.is_empty()
            || route.service.model_id != *model
            || route.registered_model.split_once('/')
                != Some((route.provider.as_str(), model.as_str()))
            || !origin.matches_wire_model(model)
        {
            return Err(UNCONFIRMED.into());
        }
        Ok(origin)
    }

    pub(in crate::acp_client) fn installation_id(&self) -> &str {
        &self.installation_id
    }

    pub(in crate::acp_client) fn registered_model(&self) -> &str {
        &self.registered_model
    }

    /// Validate the original index row and exact managed installation before
    /// asking the SDK to read history. A mismatch is a failed SDK open.
    pub(in crate::acp_client) fn confirm_history(
        &self,
        row: &SessionRow,
        source: &ServiceIdentity,
        cwd: &Path,
        native_id: &str,
        verified_installation_id: &str,
    ) -> Result<(), String> {
        if verified_installation_id.is_empty()
            || self.installation_id() != verified_installation_id
            || row.agent_id != copilot::AGENT_ID
            || native_id.is_empty()
            || row.native_session_id.as_deref() != Some(native_id)
            || !cwd.is_absolute()
            || cwd.to_str() != Some(row.cwd.as_str())
            || row.id != session_row_id(&row.agent_id, &row.cwd, native_id)
            || !self.matches_wire_model(&source.model)
        {
            return Err(UNCONFIRMED.into());
        }
        Ok(())
    }

    /// A fresh inference route must still address the original service and
    /// registered model before the original conversation can send.
    pub(in crate::acp_client) fn confirm_inference_route(
        &self,
        source: &ServiceIdentity,
        route: &TextRoute,
    ) -> Result<(), String> {
        if source != &route.service.identity
            || route.service.model_id != source.model
            || self.registered_model() != route.registered_model.as_str()
        {
            return Err(UNCONFIRMED.into());
        }
        Ok(())
    }

    fn matches_wire_model(&self, model: &str) -> bool {
        valid_model(model)
            && copilot::require_explicit_model(model).is_ok()
            && self
                .registered_model()
                .split_once('/')
                .is_some_and(|(provider, wire_model)| !provider.is_empty() && wire_model == model)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acp_client::service_connection::ServiceContext;
    use serde_json::json;

    const INSTALLATION: &str = "managed-installation";
    const CWD: &str = if cfg!(windows) {
        r"C:\original\working-directory"
    } else {
        "/original/working-directory"
    };
    const NATIVE_ID: &str = "original-native-session";

    fn route() -> TextRoute {
        TextRoute {
            service: ServiceContext {
                identity: ServiceIdentity {
                    id: "original-service".into(),
                    fingerprint: "original-endpoint-and-format".into(),
                    model: "vendor/model".into(),
                },
                revision: "private-connection-revision".into(),
                model_id: "vendor/model".into(),
            },
            provider: "farfold-provider".into(),
            registered_model: "farfold-provider/vendor/model".into(),
        }
    }

    fn row() -> SessionRow {
        SessionRow {
            id: session_row_id(copilot::AGENT_ID, CWD, NATIVE_ID),
            agent_id: copilot::AGENT_ID.into(),
            cwd: CWD.into(),
            native_session_id: Some(NATIVE_ID.into()),
            title: None,
            config_options: None,
            pinned: false,
            archived: false,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn saved_origin_contains_only_the_managed_installation_and_qualified_model() {
        let route = route();
        let origin = Origin::from_verified_route(INSTALLATION, &route).unwrap();
        let saved = serde_json::to_value(&origin).unwrap();
        assert_eq!(
            saved,
            json!({
                "installationId": INSTALLATION,
                "registeredModel": route.registered_model,
            })
        );
        let restored: Origin = serde_json::from_value(saved).unwrap();
        assert!(restored == origin);
        assert!(
            serde_json::from_value::<Origin>(json!({
                "installationId": INSTALLATION,
                "registeredModel": route.registered_model,
                "apiKey": "unexpected",
            }))
            .is_err()
        );
    }

    #[test]
    fn only_the_original_index_directory_native_id_agent_and_installation_can_open() {
        let route = route();
        let origin = Origin::from_verified_route(INSTALLATION, &route).unwrap();
        let source = &route.service.identity;
        let original = row();
        assert!(
            origin
                .confirm_history(&original, source, Path::new(CWD), NATIVE_ID, INSTALLATION)
                .is_ok()
        );
        let other = Path::new(CWD).with_file_name("another-directory");
        for (directory, native_id, installation) in [
            (other.to_str().unwrap(), NATIVE_ID, INSTALLATION),
            (CWD, "another-id", INSTALLATION),
            (CWD, NATIVE_ID, "another-installation"),
            (CWD, NATIVE_ID, ""),
        ] {
            assert!(
                origin
                    .confirm_history(
                        &original,
                        source,
                        Path::new(directory),
                        native_id,
                        installation
                    )
                    .is_err()
            );
        }
        let mut changed = original;
        changed.agent_id = "another-agent".into();
        changed.id = session_row_id(&changed.agent_id, CWD, NATIVE_ID);
        assert!(
            origin
                .confirm_history(&changed, source, Path::new(CWD), NATIVE_ID, INSTALLATION)
                .is_err()
        );
    }

    #[test]
    fn restored_inference_requires_the_original_provider_service_and_model() {
        let route = route();
        let origin = Origin::from_verified_route(INSTALLATION, &route).unwrap();
        let source = route.service.identity.clone();
        let mut current = route;
        current.service.revision = "freshly-verified-revision".into();
        assert!(origin.confirm_inference_route(&source, &current).is_ok());

        for identity in [
            ServiceIdentity {
                id: "other-service".into(),
                ..source.clone()
            },
            ServiceIdentity {
                fingerprint: "other-endpoint-or-format".into(),
                ..source.clone()
            },
            ServiceIdentity {
                model: "other-model".into(),
                ..source.clone()
            },
        ] {
            current.service.identity = identity;
            assert!(origin.confirm_inference_route(&source, &current).is_err());
        }
        current.service.identity = source.clone();
        current.registered_model = "other-provider/vendor/model".into();
        assert!(origin.confirm_inference_route(&source, &current).is_err());

        let mut different_model = source;
        different_model.model = "other-model".into();
        assert!(
            origin
                .confirm_history(
                    &row(),
                    &different_model,
                    Path::new(CWD),
                    NATIVE_ID,
                    INSTALLATION
                )
                .is_err()
        );
    }
}
