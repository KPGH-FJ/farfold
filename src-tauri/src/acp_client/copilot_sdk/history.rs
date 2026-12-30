//! Which official history directory belongs to the verified program and model.
use super::origin::Origin;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

#[derive(Clone, Copy, PartialEq)]
pub(in crate::acp_client) enum HistoryHome {
    Original,
    Dedicated,
}

#[derive(Clone, PartialEq)]
pub(crate) struct HistorySource {
    pub(in crate::acp_client) program: Origin,
    pub(in crate::acp_client) home: HistoryHome,
}

// Keep the exact original wire format for pre-existing conversations. Strip
// only the one known marker, leaving all other fields for strict validation
// by Origin. In particular, null cannot be mistaken for a missing marker.
impl<'de> Deserialize<'de> for HistorySource {
    fn deserialize<D: Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        let mut fields = serde_json::Map::deserialize(input)?;
        let home = match fields.remove("historyHome") {
            None => HistoryHome::Original,
            Some(Value::String(marker)) if marker == "dedicated" => HistoryHome::Dedicated,
            _ => return Err(serde::de::Error::custom("invalid history home")),
        };
        let program =
            Origin::deserialize(Value::Object(fields)).map_err(serde::de::Error::custom)?;
        Ok(Self { program, home })
    }
}

impl Serialize for HistorySource {
    fn serialize<S: Serializer>(&self, output: S) -> Result<S::Ok, S::Error> {
        let mut record = serde_json::to_value(&self.program).map_err(serde::ser::Error::custom)?;
        if self.home == HistoryHome::Dedicated {
            record["historyHome"] = Value::from("dedicated");
        }
        record.serialize(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        acp_client::{
            service_config::{copilot, copilot_sdk_route::TextRoute},
            service_connection::ServiceContext,
        },
        credentials::ServiceIdentity,
    };
    use serde_json::json;
    use std::path::Path;
    const INSTALLATION: &str = "managed-installation";
    const CWD: &str = if cfg!(windows) {
        r"C:\original\working-directory"
    } else {
        "/original/working-directory"
    };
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

    #[test]
    fn dedicated_origin_round_trips_only_a_fixed_marker_alongside_the_original_fields() {
        let route = route();
        let origin = HistorySource {
            program: Origin::from_verified_route(INSTALLATION, &route).unwrap(),
            home: HistoryHome::Dedicated,
        };
        let saved = serde_json::to_value(&origin).unwrap();
        assert_eq!(
            saved,
            json!({
                "installationId": INSTALLATION,
                "registeredModel": route.registered_model,
                "historyHome": "dedicated",
            })
        );
        let restored: HistorySource = serde_json::from_value(saved).unwrap();
        assert!(restored == origin);
        assert!(restored.home == HistoryHome::Dedicated);
    }

    #[tokio::test]
    async fn saved_home_survives_title_updates_and_reopen_without_a_current_program_choice() {
        use crate::{
            acp_client::{
                model_guard::ConfigStore,
                pi_sdk,
                service_connection::{
                    SdkOpen, ServiceRecord, recorded_service, session_open_route,
                },
                session_index::touch_session_row,
            },
            meta_store::{AgentRow, MetaStore},
        };

        let scratch = tempfile::tempdir().unwrap();
        let database = scratch.path().join("index.sqlite3");
        let agent = AgentRow {
            id: copilot::AGENT_ID.into(),
            name: "Copilot".into(),
            source: "registry".into(),
            command: "/fixture/unused".into(),
            args: vec![],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        let route = route();
        let store = MetaStore::open(&database).unwrap();
        store.insert_agent(&agent).unwrap();
        for (id, scope) in [
            ("legacy", HistoryHome::Original),
            ("new", HistoryHome::Dedicated),
        ] {
            let origin = HistorySource {
                program: Origin::from_verified_route(INSTALLATION, &route).unwrap(),
                home: scope,
            };
            ConfigStore {
                store: store.clone(),
                cwd: CWD.into(),
                agent_id: agent.id.clone(),
                verified_permission_option: false,
                expected_model: Some(route.registered_model.clone()),
                service_record: Some(ServiceRecord::Configured {
                    identity: route.service.identity.clone(),
                    binding: None,
                    copilot_sdk: Some(origin),
                }),
            }
            .save(id, json!({}))
            .await
            .unwrap();
        }
        drop(store);
        let store = MetaStore::open(&database).unwrap();
        assert_eq!(pi_sdk::selected(&store, &agent.id).unwrap(), None);
        assert!(pi_sdk::retains_installation(&store, &agent.id, INSTALLATION).unwrap());
        for (id, scope) in [
            ("legacy", HistoryHome::Original),
            ("new", HistoryHome::Dedicated),
        ] {
            let row = touch_session_row(&store, &agent.id, CWD, id, Some("Meeting"), None).unwrap();
            let saved = recorded_service(row.config_options.as_ref())
                .unwrap()
                .unwrap();
            let open = session_open_route(&agent, Some(id), Some(&saved), None, false).unwrap();
            let Some(SdkOpen::CopilotRestore { native_id, origin }) = open.sdk else {
                panic!("the saved SDK source must own the session");
            };
            assert_eq!(native_id, id);
            assert!(origin.home == scope);
            let source = open.expected.unwrap();
            origin
                .program
                .confirm_history(&row, &source, Path::new(CWD), id, INSTALLATION)
                .unwrap();
            origin
                .program
                .confirm_inference_route(&source, &route)
                .unwrap();
        }
    }
}
