//! Synthetic service metadata and ACP peers for prompt-source regressions.
use super::*;

pub(super) const FIXTURE_API_MODEL: &str = "model";

pub(super) fn peer_with_fixture_model(peer: &str) -> String {
    let open = peer
        .lines()
        .find(|line| line.contains("method=='session/new'"))
        .expect("fixture declares a session/new reply");
    let options = json!([{
        "id": "model", "name": "Model", "category": "model", "type": "select",
        "currentValue": FIXTURE_API_MODEL,
        "options": [{"value": FIXTURE_API_MODEL, "name": "Model"}],
    }]);
    let reply = open.replace("'configOptions':[]", &format!("'configOptions':{options}"));
    assert_ne!(open, reply);
    peer.replacen(open, &reply, 1)
}

pub(super) fn save_fixture_api(
    store: &MetaStore,
    id: &str,
    reference: &str,
) -> crate::acp_client::service_connection::ServiceContext {
    use crate::credentials::{ServiceIdentity, selected_service_revision};
    use sha2::{Digest, Sha256};

    let digest = |value: Value| {
        Sha256::digest(value.to_string())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    };
    let endpoint = format!("https://{id}.fixture.test/v1");
    let api = "responses";
    let model = FIXTURE_API_MODEL;
    let identity = ServiceIdentity {
        id: id.into(),
        fingerprint: digest(json!([endpoint, api])),
        model: model.into(),
    };
    let mut services: Vec<Value> = store
        .get_setting("credentials.v1")
        .unwrap()
        .map(|saved| serde_json::from_value(saved).unwrap())
        .unwrap_or_default();
    services.retain(|saved| saved["id"] != id);
    services.push(json!({
        "id": id, "label":"Owned", "provider":"fixture",
        "endpoint":endpoint, "apiType":api, "models":[model],
        "secretRef":reference, "retired":[], "grants":[], "deleting":false
    }));
    store
        .set_setting("credentials.v1", &json!(services))
        .unwrap();
    let revision = selected_service_revision(
        &identity,
        &digest(json!([endpoint, api, [model], reference])),
    );
    crate::acp_client::service_connection::ServiceContext {
        identity,
        revision,
        model_id: model.into(),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn incomplete_or_conflicting_service_sources_never_offer_the_original_prompt() {
    use crate::acp_client::{
        manager::ManagerCommand,
        model_guard::ConfigStore,
        open_purpose::OpenPurpose,
        service_connection::{PreparedService, ServiceRecord},
    };
    for (launch_id, recorded_id) in [
        (Some("service-a"), None),
        (Some("service-a"), Some("existing")),
        (None, Some("service-a")),
        (Some("service-a"), Some("service-b")),
    ] {
        let f = Fixture::new();
        std::fs::write(f.cwd.join("peer.py"), peer_with_fixture_model(PEER)).unwrap();
        let prepared = launch_id.map(|id| PreparedService {
            environment: crate::shell_env::command_env(),
            context: save_fixture_api(&f.store, id, "fixture-reference"),
            delivery: None,
            relay: None,
        });
        let record = recorded_id.map(|id| {
            if id == "existing" {
                ServiceRecord::Existing
            } else {
                ServiceRecord::configured(
                    save_fixture_api(&f.store, id, "fixture-reference").identity,
                )
            }
        });
        f.manager
            .connect_launch_owned(
                &f.row,
                &f.cwd,
                &f.store,
                false,
                prepared,
                Some(crate::acp_client::manager::next_connection_id()),
                None,
                None,
                None,
                None,
                None,
                None,
            )
            .await
            .unwrap();
        let connection = f.manager.lock().unwrap().values().next().unwrap().clone();
        let captured = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let sink = captured.clone();
        let (result, receive) = tokio::sync::oneshot::channel();
        connection
            .send(ManagerCommand::OpenSession {
                fork_owned: false,
                purpose: OpenPurpose::Conversation,
                native_session_id: None,
                preview_token: None,
                opening_token: None,
                recorded_config: None,
                config_store: Box::new(ConfigStore {
                    store: f.store.clone(),
                    agent_id: f.row.id.clone(),
                    cwd: f.cwd.to_string_lossy().into(),
                    service_record: record,
                    expected_model: Some(FIXTURE_API_MODEL.into()),
                    verified_permission_option: false,
                }),
                config_options: vec![],
                mcp: None,
                browser_unavailable: None,
                events: Arc::new(move |e| sink.lock().unwrap().push(e)),
                result,
            })
            .unwrap();
        let opened = receive.await.unwrap().unwrap().accept().unwrap();
        let blocks =
            serde_json::from_value(json!([{"type":"text","text":"owned prompt"}])).unwrap();
        let answer = f
            .manager
            .session_prompt(&f.row.id, &f.cwd, &opened.session_id, blocks)
            .await;
        assert_eq!(
            answer,
            Err("FAILED: SERVICE_UNAVAILABLE".into()),
            "launch={launch_id:?}, record={recorded_id:?}"
        );
        assert!(
            captured
                .lock()
                .unwrap()
                .iter()
                .any(|e| e["kind"] == "serviceUnavailable")
        );
        let logs = std::fs::read_dir(f.cwd.join("logs"))
            .unwrap()
            .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
            .collect::<String>();
        assert!(logs.contains("\"event\":\"session/new\""));
        assert!(!logs.contains("\"event\":\"session/prompt\""));
        f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
    }
}
