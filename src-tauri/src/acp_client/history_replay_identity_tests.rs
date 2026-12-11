//! Load replay through the official SDK transport and an offline local peer.
use super::{manager::AcpManager, session_discovery::open_import_preview};
use crate::meta_store::{AgentRow, MetaStore};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

// From the checked-in OpenCode 1.18.31 initialize and cold_load captures in
// docs/evidence/2026-09-27-prototype-rollout/real-agent-work/opencode-probe.json.
// Keep the capability declaration and selected options. Omit authentication,
// unselected catalog entries and conversation content.
const OPENCODE_CAPTURE: &str = include_str!("tests/fixtures/opencode-acp-1.18.31-cold-load.json");

const PEER: &str = r#"
import sys,json
from pathlib import Path
root=Path(__file__).parent
capture_path=root/'recorded.json'
capture=json.loads(capture_path.read_text()) if capture_path.exists() else None
def send(v): print(json.dumps(dict(jsonrpc='2.0',**v)),flush=True)
def reply(m,r): send({'id':m['id'],'result':r})
for line in sys.stdin:
 m=json.loads(line); method=m.get('method'); p=m.get('params',{})
 if method is None: continue
 with (root/'calls.txt').open('a') as calls: calls.write(method+'\n')
 if method=='initialize':
  reply(m,capture['initialize'] if capture else {'protocolVersion':1,'agentCapabilities':{'loadSession':True},'authMethods':[]})
 elif method=='session/load':
  if capture:
   assert Path(p['cwd']).resolve()==root.resolve(), 'load changed the original working directory'
  if p['sessionId']=='advertised-but-refused':
   send({'id':m['id'],'error':{'code':-32601,'message':'Method not found'}})
   continue
  if capture: assert p['sessionId']=='original-captured-shape', 'load changed the original session'
  chunks=[('user_message_chunk','user-1','First '),('user_message_chunk','user-1','message'),('user_message_chunk','user-2','First message'),('agent_message_chunk','agent-1','First answer'),('agent_message_chunk','agent-2','Second answer')]
  for role,id,text in chunks:
   send({'method':'session/update','params':{'sessionId':p['sessionId'],'update':{'sessionUpdate':role,'messageId':id,'content':{'type':'text','text':text},'_meta':{'futureField':id}}}})
  if p['sessionId']=='fails-after-prefix': send({'id':m['id'],'error':{'code':-32603,'message':'fixture history read failed'}})
  else: reply(m,capture['load'] if capture else {'_meta':{'fixture':'load-response-is-the-protocol-boundary'}})
 elif method=='session/new': raise AssertionError('history must never silently become a new session')
 elif method=='session/close': reply(m,{})
"#;

struct Fixture {
    _root: tempfile::TempDir,
    cwd: std::path::PathBuf,
    store: MetaStore,
    manager: AcpManager,
    agent: AgentRow,
}

impl Fixture {
    fn new() -> Self {
        Self::with_capture(None)
    }

    fn with_capture(capture: Option<&Value>) -> Self {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().canonicalize().unwrap();
        let script = cwd.join("peer.py");
        std::fs::write(&script, PEER).unwrap();
        if let Some(capture) = capture {
            std::fs::write(cwd.join("recorded.json"), capture.to_string()).unwrap();
        }
        let store = MetaStore::open(&cwd.join("meta.db")).unwrap();
        let agent = AgentRow {
            id: "replay-identity-fixture".into(),
            name: "Fixture".into(),
            source: "custom".into(),
            command: crate::platform_tests::python(),
            args: vec!["-u".into(), script.to_string_lossy().into()],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        store.insert_agent(&agent).unwrap();
        Self {
            manager: AcpManager::new(cwd.join("logs"), cwd.clone()),
            _root: root,
            cwd,
            store,
            agent,
        }
    }

    fn calls(&self) -> Vec<String> {
        std::fs::read_to_string(self.cwd.join("calls.txt"))
            .unwrap()
            .lines()
            .map(str::to_owned)
            .collect()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.manager.stop_for_shutdown();
    }
}

#[tokio::test]
async fn load_replay_preserves_official_message_ids_and_unknown_fields_before_local_marker() {
    let f = Fixture::new();
    let events = Arc::new(Mutex::new(Vec::<Value>::new()));
    let received = events.clone();
    let channel = tauri::ipc::Channel::new(move |body| {
        received.lock().unwrap().push(body.deserialize::<Value>()?);
        Ok(())
    });
    let preview = open_import_preview(
        &f.manager,
        &f.store,
        &f.agent,
        &f.cwd,
        "history".into(),
        "owned-preview".into(),
        "owned-preview-open",
        channel,
        None,
    )
    .await
    .unwrap();
    let events = events.lock().unwrap();
    assert_eq!(events.last().unwrap()["openToken"], "owned-preview-open");
    let updates = events
        .iter()
        .filter_map(|event| event.get("update"))
        .collect::<Vec<_>>();
    assert_eq!(updates.len(), 5);
    for (update, expected_id) in updates
        .iter()
        .zip(["user-1", "user-1", "user-2", "agent-1", "agent-2"])
    {
        assert_eq!(update["messageId"], expected_id);
        assert_eq!(update["_meta"]["futureField"], expected_id);
    }
    assert_eq!(
        events.last(),
        Some(
            &json!({"kind":"history_preview_complete","previewToken":"owned-preview","openToken":"owned-preview-open"})
        )
    );
    assert_eq!(preview.session.native_session_id, "history");
    assert!(f.store.list_sessions().unwrap().is_empty());
}

#[tokio::test]
async fn failed_load_after_partial_replay_never_publishes_a_completion_marker_or_index() {
    let f = Fixture::new();
    let events = Arc::new(Mutex::new(Vec::<Value>::new()));
    let received = events.clone();
    let channel = tauri::ipc::Channel::new(move |body| {
        received.lock().unwrap().push(body.deserialize::<Value>()?);
        Ok(())
    });
    let result = open_import_preview(
        &f.manager,
        &f.store,
        &f.agent,
        &f.cwd,
        "fails-after-prefix".into(),
        "failed-preview".into(),
        "owned-preview-open",
        channel,
        None,
    )
    .await;
    assert!(result.is_err());
    assert!(
        events
            .lock()
            .unwrap()
            .iter()
            .all(|event| event["kind"] != "history_preview_complete")
    );
    assert!(f.store.list_sessions().unwrap().is_empty());
}

#[tokio::test]
async fn recorded_opencode_load_returns_selected_config_without_sending_or_mutating() {
    let capture: Value = serde_json::from_str(OPENCODE_CAPTURE).unwrap();
    let f = Fixture::with_capture(Some(&capture));
    let preview = open_import_preview(
        &f.manager,
        &f.store,
        &f.agent,
        &f.cwd,
        "original-captured-shape".into(),
        "preview".into(),
        "open",
        tauri::ipc::Channel::new(|_| Ok(())),
        None,
    )
    .await
    .unwrap();

    assert_eq!(preview.session.native_session_id, "original-captured-shape");
    assert!(preview.session.config_options_modern);
    let options = preview.session.config_options.as_array().unwrap();
    for (id, value) in [("model", "opencode/big-pickle"), ("mode", "build")] {
        let option = options.iter().find(|option| option["id"] == id).unwrap();
        assert_eq!(option["currentValue"], value);
        assert!(
            option["options"]
                .as_array()
                .unwrap()
                .iter()
                .any(|choice| choice["value"] == value)
        );
    }
    assert_read_only_calls(&f, 1);
    assert!(f.store.list_sessions().unwrap().is_empty());
}

#[tokio::test]
async fn missing_or_refused_load_never_falls_back_to_a_new_conversation() {
    for (declared, expected_loads) in [(false, 0), (true, 1)] {
        let mut capture: Value = serde_json::from_str(OPENCODE_CAPTURE).unwrap();
        if !declared {
            capture["initialize"]["agentCapabilities"]
                .as_object_mut()
                .unwrap()
                .remove("loadSession");
        }
        let f = Fixture::with_capture(Some(&capture));
        let result = open_import_preview(
            &f.manager,
            &f.store,
            &f.agent,
            &f.cwd,
            "advertised-but-refused".into(),
            "preview".into(),
            "open",
            tauri::ipc::Channel::new(|_| Ok(())),
            None,
        )
        .await;
        assert!(result.is_err());
        assert_read_only_calls(&f, expected_loads);
        assert!(f.store.list_sessions().unwrap().is_empty());
    }
}

fn assert_read_only_calls(fixture: &Fixture, expected_loads: usize) {
    let calls = fixture.calls();
    assert!(calls.iter().any(|call| call == "initialize"));
    assert_eq!(
        calls
            .iter()
            .filter(|call| call.as_str() == "session/load")
            .count(),
        expected_loads
    );
    assert!(
        calls.iter().all(|call| matches!(
            call.as_str(),
            "initialize" | "session/load" | "session/close"
        )),
        "unexpected ACP request: {calls:?}"
    );
}
