//! Explicit inference configuration for the managed Copilot text route.
use std::{fmt::Write as _, io::Write};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::acp_client::service_connection::ServiceContext;
use crate::credentials::{
    ServiceSnapshot, selected_service_revision, valid_model, validate_endpoint,
};

const SERVICE_CHANGED: &str = "API 配置已改变，请重新选择服务和模型";
const INVALID_FORMAT: &str = "这个 Agent 不支持所选 API 接口，请选择兼容的配置";
const INVALID_MESSAGES_BASE: &str = "GitHub Copilot 需要以 /v1 结尾的 Messages 基础地址";
const PRIVATE_WRITE_FAILED: &str = "未能交付所选 API 配置，请检查后重试";

/// The provider-qualified SDK model and the original selected service.
pub(in crate::acp_client) struct TextRoute {
    pub service: ServiceContext,
    pub provider: String,
    pub registered_model: String,
}

/// The only serialization path writes directly to the verified SDK's private input.
pub(in crate::acp_client) struct TextInference {
    pub route: TextRoute,
    provider_type: &'static str,
    wire_api: Option<&'static str>,
    base_url: String,
    credential: String,
}

impl TextInference {
    pub(in crate::acp_client) fn from_snapshot(
        service: &ServiceContext,
        snapshot: ServiceSnapshot,
    ) -> Result<Self, String> {
        let model = &snapshot.identity.model;
        if service.identity != snapshot.identity
            || service.model_id != *model
            || service.revision
                != selected_service_revision(&snapshot.identity, &snapshot.connection_revision)
            || !valid_model(model)
            || !snapshot.models.contains(model)
            || snapshot.secret.is_empty()
        {
            return Err(SERVICE_CHANGED.into());
        }
        super::copilot::require_explicit_model(model)?;

        let endpoint = validate_endpoint(&snapshot.endpoint)?;
        let (provider_type, wire_api, base_url) = match snapshot.api_type.as_str() {
            "chat-completions" => ("openai", Some("completions"), endpoint),
            "responses" => ("openai", Some("responses"), endpoint),
            "messages" => {
                let base = crate::api_endpoint::base_url(&endpoint, "messages")?;
                // The SDK appends /v1/messages to the provider base.
                let root = base.strip_suffix("/v1").ok_or(INVALID_MESSAGES_BASE)?;
                ("anthropic", None, root.to_owned())
            }
            _ => return Err(INVALID_FORMAT.into()),
        };

        let mut digest = Sha256::new();
        digest.update(service.identity.id.as_bytes());
        digest.update([0]);
        digest.update(service.identity.fingerprint.as_bytes());
        let mut provider = String::from("farfold-");
        for byte in digest.finalize() {
            write!(provider, "{byte:02x}").expect("writing to a String cannot fail");
        }
        Ok(Self {
            route: TextRoute {
                registered_model: format!("{provider}/{model}"),
                service: service.clone(),
                provider,
            },
            provider_type,
            wire_api,
            base_url,
            credential: snapshot.secret,
        })
    }

    pub(in crate::acp_client) async fn with_isolated_relay(
        mut self,
    ) -> Result<(Self, super::goose_relay::Relay), String> {
        // The official program receives only the one-connection local token.
        // The real credential remains inside the relay for the selected origin.
        let endpoint = std::mem::take(&mut self.base_url);
        let model = self.route.service.model_id.clone();
        let key = std::mem::take(&mut self.credential);
        let relay = match self.wire_api {
            Some("completions") => super::goose_relay::start(endpoint, model, key).await?,
            Some("responses") => super::goose_relay::start_responses(endpoint, model, key).await?,
            _ => return Err(INVALID_FORMAT.into()),
        };
        self.base_url = relay.base_url().to_owned();
        self.credential = relay.token().to_owned();
        Ok((self, relay))
    }

    /// Send this value only as the inference member of the official private RPC.
    pub(in crate::acp_client) fn write_private_inference(
        &self,
        input: &mut impl Write,
    ) -> Result<(), String> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Provider<'a> {
            name: &'a str,
            #[serde(rename = "type")]
            kind: &'static str,
            #[serde(skip_serializing_if = "Option::is_none")]
            wire_api: Option<&'static str>,
            base_url: &'a str,
            api_key: &'a str,
        }

        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Model<'a> {
            id: &'a str,
            provider: &'a str,
            wire_model: &'a str,
        }

        #[derive(Serialize)]
        struct Inference<'a> {
            providers: [Provider<'a>; 1],
            models: [Model<'a>; 1],
        }

        let model = &self.route.service.identity.model;
        serde_json::to_writer(
            input,
            &Inference {
                providers: [Provider {
                    name: &self.route.provider,
                    kind: self.provider_type,
                    wire_api: self.wire_api,
                    base_url: &self.base_url,
                    api_key: &self.credential,
                }],
                models: [Model {
                    id: model,
                    provider: &self.route.provider,
                    wire_model: model,
                }],
            },
        )
        .map_err(|_| PRIVATE_WRITE_FAILED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::ServiceIdentity;
    use serde_json::{Value, json};

    const KEY: &str = "synthetic-private-key";
    const MODEL: &str = "vendor/exact-model";

    fn snapshot(endpoint: &str, api_type: &str, model: &str) -> ServiceSnapshot {
        ServiceSnapshot {
            identity: ServiceIdentity {
                id: "saved-service".into(),
                fingerprint: "saved-endpoint-and-format".into(),
                model: model.into(),
            },
            endpoint: endpoint.into(),
            api_type: api_type.into(),
            models: vec![model.into()],
            secret: KEY.into(),
            connection_revision: "verified-credential-revision".into(),
        }
    }

    fn context(snapshot: &ServiceSnapshot) -> ServiceContext {
        ServiceContext {
            identity: snapshot.identity.clone(),
            revision: selected_service_revision(&snapshot.identity, &snapshot.connection_revision),
            model_id: snapshot.identity.model.clone(),
        }
    }

    #[test]
    fn prepares_exact_official_inference_for_each_supported_format() {
        let base = "https://example.test/prefix/v1/repeat/v1";
        for (api_type, kind, wire_api, endpoint, expected_base) in [
            (
                "chat-completions",
                "openai",
                Some("completions"),
                base,
                base,
            ),
            ("responses", "openai", Some("responses"), base, base),
            (
                "messages",
                "anthropic",
                None,
                base,
                "https://example.test/prefix/v1/repeat",
            ),
            (
                "messages",
                "anthropic",
                None,
                "https://api.anthropic.com",
                "https://api.anthropic.com",
            ),
        ] {
            let snapshot = snapshot(endpoint, api_type, MODEL);
            let service = context(&snapshot);
            let inference = TextInference::from_snapshot(&service, snapshot).unwrap();
            let provider = &inference.route.provider;
            assert_eq!(inference.route.service.identity, service.identity);
            assert_eq!(inference.route.service.revision, service.revision);
            assert_eq!(
                inference.route.registered_model,
                format!("{provider}/{MODEL}")
            );

            let mut bytes = Vec::new();
            inference.write_private_inference(&mut bytes).unwrap();
            let json: Value = serde_json::from_slice(&bytes).unwrap();
            let mut expected_provider = json!({
                "name": provider,
                "type": kind,
                "baseUrl": expected_base,
                "apiKey": KEY,
            });
            if let Some(wire_api) = wire_api {
                expected_provider["wireApi"] = json!(wire_api);
            }
            assert_eq!(
                json,
                json!({
                    "providers": [expected_provider],
                    "models": [{"id": MODEL, "provider": provider, "wireModel": MODEL}]
                })
            );
        }
    }

    #[test]
    fn rejects_credential_rotation_wrong_identity_model_or_unselected_models() {
        for change in [
            "revision",
            "service",
            "fingerprint",
            "model",
            "listed",
            "key",
        ] {
            let mut snapshot = snapshot("https://example.test/v1", "responses", MODEL);
            let mut service = context(&snapshot);
            match change {
                "revision" => snapshot.connection_revision = "rotated".into(),
                "service" => service.identity.id = "other-service".into(),
                "fingerprint" => service.identity.fingerprint = "other-source".into(),
                "model" => service.model_id = "other-model".into(),
                "listed" => snapshot.models.clear(),
                "key" => snapshot.secret.clear(),
                _ => unreachable!(),
            }
            assert_eq!(
                TextInference::from_snapshot(&service, snapshot)
                    .err()
                    .as_deref(),
                Some(SERVICE_CHANGED)
            );
        }
    }

    #[test]
    fn rejects_unverified_format_non_https_messages_prefix_and_auto() {
        for (endpoint, api_type, model) in [
            ("https://example.test/v1", "unknown", MODEL),
            ("http://example.test/v1", "responses", MODEL),
            ("https://example.test/prefix", "messages", MODEL),
            ("https://example.test/v1", "chat-completions", "Auto"),
        ] {
            let snapshot = snapshot(endpoint, api_type, model);
            assert!(TextInference::from_snapshot(&context(&snapshot), snapshot).is_err());
        }
    }

    #[test]
    fn private_writer_failure_does_not_echo_credentials() {
        struct BrokenInput;
        impl Write for BrokenInput {
            fn write(&mut self, _bytes: &[u8]) -> std::io::Result<usize> {
                Err(std::io::Error::other(KEY))
            }

            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }

        let snapshot = snapshot("https://example.test/v1", "responses", MODEL);
        let inference = TextInference::from_snapshot(&context(&snapshot), snapshot).unwrap();
        assert_eq!(
            inference
                .write_private_inference(&mut BrokenInput)
                .unwrap_err(),
            PRIVATE_WRITE_FAILED
        );
    }
}
