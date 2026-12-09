//! Deterministic subprocess/SQLite boundary coverage, not real-Agent acceptance.
use super::{
    manager::AcpManager,
    pump::{SessionControl, SessionSink},
};
use crate::meta_store::{AgentRow, MetaStore};
use serde_json::{Value, json};
use std::{
    sync::{Arc, mpsc},
    time::Duration,
};
const PEER: &str = r#"
import sys,json,time,os
options=[{'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'agent','options':[{'value':v,'name':v,'description':'Exact choice description'} for v in ['read-only','agent','agent-full-access']]}]
def send(x): print(json.dumps(dict(jsonrpc='2.0',**x)),flush=True)
for line in sys.stdin:
 m=json.loads(line); p=m.get('params',{}); method=m.get('method'); result={}
 if method=='initialize': result={'protocolVersion':1,'agentCapabilities':{'loadSession':True},'authMethods':[]}
 elif method in ('session/new','session/load'):
  os.chdir(p['cwd'])
  options[0]['currentValue']='agent'
  result=dict(configOptions=options,**({'sessionId':'permission-proof'} if method=='session/new' else {}))
 elif method=='session/set_config_option':
  if p['value']=='agent-full-access':
   send({'id':m['id'],'error':{'code':-32602,'message':'fixture rejection'}});continue
  if os.path.exists('delay'):
   os.unlink('delay');time.sleep(.15)
  options[0]['currentValue']=p['value'];result={'configOptions':options}
 elif method=='session/prompt': result={'stopReason':'end_turn'}
 if 'id' in m: send({'id':m['id'],'result':result})
"#;
struct Stop(Arc<AcpManager>);
impl Drop for Stop {
    fn drop(&mut self) {
        self.0.stop_for_shutdown();
    }
}
fn next(rx: &mpsc::Receiver<Value>, kind: &str, state: Option<&str>) -> Value {
    loop {
        let value = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        if value["kind"] == kind && state.is_none_or(|s| value["permissionState"] == s) {
            return value;
        }
    }
}

const TITLE_PEER: &str = r#"
import json, sys
from pathlib import Path
trace, scenario = Path(sys.argv[1]), sys.argv[2]
options = [
 {'id':'model','name':'Model','category':'model','type':'select','currentValue':'Atria-Dawn','options':[{'value':'Atria-Dawn','name':'Atria-Dawn'}]},
 {'id':'mode','name':'Mode','category':'mode','type':'select','currentValue':'agent',
  'options':[{'value':v,'name':v} for v in ['read-only','agent','agent-full-access']]}]
for line in sys.stdin.buffer:
 m=json.loads(line); p=m.get('params',{}); method=m['method']
 if 'id' not in m: continue
 with trace.open('a') as f: f.write(method+'\n')
 if method=='initialize':
  capabilities={'loadSession':True}
  if scenario!='legacy': capabilities['sessionCapabilities']={'title':{}}
  result={'protocolVersion':1,'agentCapabilities':capabilities,'authMethods':[]}
 elif method in ('session/new','session/load'):
  result={'configOptions':options}
  if method=='session/new': result['sessionId']='fixture-title-owner'
  if scenario=='named': result['title']='Existing name'
 elif method=='session/set_config_option':
  options[1]['currentValue']=p['value']; result={'configOptions':options}
 elif method=='session/set_title':
  assert p['sessionId']=='fixture-title-owner'
  assert options[1]['currentValue']=='read-only'
  if scenario=='unconfirmed':
   result={'title':'Wrong echo'}
  else:
   result={'title':p['title']}
   print(json.dumps({'jsonrpc':'2.0','method':'session/update','params':{
    'sessionId':p['sessionId'],'update':{'sessionUpdate':'session_info_update','title':p['title']}
   }}),flush=True)
 else: result={}
 print(json.dumps(dict(jsonrpc='2.0',id=m['id'],result=result)),flush=True)
"#;

#[tokio::test(flavor = "multi_thread")]
async fn only_a_new_selected_codex_draft_gets_the_confirmed_placeholder() {
    use super::manager::ManagerCommand;
    use super::open_purpose::OpenPurpose;
    use super::service_connection::ServiceRecord;
    for (scenario, title_attempted, succeeds) in [
        ("new", true, true),
        ("unconfirmed", true, false),
        ("named", false, true),
        ("legacy", false, true),
        ("cold", false, true),
        ("cross-directory-history", false, false),
        ("cross-directory-dismissed", false, false),
        ("cross-directory-live", false, false),
        ("cross-directory-opening", false, false),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let cwd = dir.path().canonicalize().unwrap();
        let trace = cwd.join("methods");
        let script = cwd.join("title-peer.py");
        std::fs::write(&script, TITLE_PEER).unwrap();
        let store = MetaStore::open(&cwd.join("meta.db")).unwrap();
        let manager = Arc::new(AcpManager::new(cwd.join("logs"), cwd.clone()));
        let _stop = Stop(manager.clone());
        let row = AgentRow {
            id: "codex".into(),
            name: "Fixture".into(),
            source: "registry".into(),
            command: crate::platform_tests::python(),
            args: vec![
                "-u".into(),
                script.to_string_lossy().into_owned(),
                trace.to_string_lossy().into_owned(),
                scenario.into(),
            ],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        store.insert_agent(&row).unwrap();
        let other = cwd.join("other-project");
        std::fs::create_dir(&other).unwrap();
        let native_id = "fixture-title-owner";
        let other_id = MetaStore::dismissed_id(&row.id, &other.to_string_lossy(), native_id);
        let mut other_opening = None;
        let mut other_live = None;
        match scenario {
            "cross-directory-history" => {
                super::session_index::touch_session_row(
                    &store,
                    &row.id,
                    &other.to_string_lossy(),
                    native_id,
                    Some("Preserve original name"),
                    None,
                )
                .unwrap();
            }
            "cross-directory-dismissed" => store.dismiss_session(&other_id).unwrap(),
            "cross-directory-live" => {
                other_live = Some(
                    manager
                        .open_session(&row, &other, None, vec![], Arc::new(|_| {}), &store)
                        .await
                        .unwrap(),
                );
            }
            "cross-directory-opening" => {
                other_opening = Some(
                    manager
                        .opening_sessions
                        .reserve(&row.id, &other, native_id)
                        .unwrap(),
                );
            }
            _ => {}
        }
        manager
            .connect_launch(&row, &cwd, &store, false, None)
            .await
            .unwrap();
        let connection = manager.live_connection(&row.id, &cwd).unwrap();
        let (events_tx, events_rx) = mpsc::channel();
        let (result, receive) = tokio::sync::oneshot::channel();
        connection
            .send(ManagerCommand::OpenSession {
                fork_owned: false,
                purpose: OpenPurpose::Conversation,
                native_session_id: (scenario == "cold").then(|| "fixture-title-owner".into()),
                preview_token: None,
                opening_token: None,
                recorded_config: None,
                config_store: Box::new(super::model_guard::ConfigStore {
                    store: store.clone(),
                    agent_id: row.id.clone(),
                    cwd: cwd.to_string_lossy().into_owned(),
                    service_record: Some(ServiceRecord::Existing),
                    expected_model: Some("Atria-Dawn".into()),
                    verified_permission_option: true,
                }),
                config_options: if scenario == "cold" {
                    vec![]
                } else {
                    vec![("mode".into(), json!("read-only"))]
                },
                mcp: None,
                browser_unavailable: None,
                events: Arc::new(move |event| {
                    let _ = events_tx.send(event);
                }),
                result,
            })
            .unwrap();
        let outcome = receive.await.unwrap().unwrap().accept();
        assert_eq!(
            outcome.is_ok(),
            succeeds,
            "{scenario}: {:?}",
            outcome.as_ref().err()
        );
        if let Err(error) = outcome {
            let expected = match scenario {
                "cross-directory-history" | "cross-directory-dismissed" => "已有历史记录",
                "cross-directory-live" => "标识已被使用",
                "cross-directory-opening" => "上次打开尚未结束",
                "unconfirmed" => "未能确认新对话的标题",
                _ => unreachable!("{scenario}"),
            };
            assert!(error.contains(expected), "{scenario}: {error}");
        }
        let methods = std::fs::read_to_string(&trace).unwrap();
        assert_eq!(
            methods
                .lines()
                .filter(|m| *m == "session/set_title")
                .count(),
            usize::from(title_attempted)
        );
        assert!(!methods.contains("session/prompt"), "{scenario}");
        if scenario == "cross-directory-history" {
            assert_eq!(
                store
                    .get_session(&other_id)
                    .unwrap()
                    .unwrap()
                    .title
                    .as_deref(),
                Some("Preserve original name")
            );
        }
        if scenario == "cross-directory-dismissed" {
            assert!(store.list_dismissed().unwrap().contains(&other_id));
        }
        if let Some(live) = other_live {
            assert_eq!(
                manager
                    .session_connection(&row.id, &other, native_id)
                    .unwrap()
                    .connection_id,
                live.connection_id,
            );
        }
        drop(other_opening);
        if scenario == "new" {
            let marker = next(&events_rx, "draftTitlePlaceholder", None);
            assert_eq!(marker["connectionId"], connection.connection_id);
            assert_eq!(marker["sessionId"], "fixture-title-owner");
            loop {
                let event = events_rx.recv_timeout(Duration::from_secs(5)).unwrap();
                if event["update"]["sessionUpdate"] == "session_info_update" {
                    assert_eq!(event["update"]["title"], marker["title"]);
                    break;
                }
            }
        }
    }
}
#[tokio::test(flavor = "multi_thread")]
async fn configuration_change_permissions_gate_cold_load_failed_timeout_late_and_explicit_retry() {
    let dir = tempfile::tempdir().unwrap();
    let cwd = dir.path().canonicalize().unwrap();
    std::fs::write(cwd.join("peer.py"), PEER).unwrap();
    let store = MetaStore::open(&cwd.join("meta.db")).unwrap();
    let manager = Arc::new(AcpManager::new(cwd.join("logs"), cwd.clone()));
    let _stop = Stop(manager.clone());
    // The test fixture exercises the registered identity capability with the
    // recorded protocol shape; it does not launch any installed Agent.
    let row = AgentRow {
        id: "codex".into(),
        name: "Fixture".into(),
        source: "registry".into(),
        command: crate::platform_tests::python(),
        args: vec!["-u".into(), cwd.join("peer.py").to_string_lossy().into()],
        env: vec![],
        version: None,
        handshake: None,
        created_at: 0,
        updated_at: 0,
    };
    store.insert_agent(&row).unwrap();
    let (tx, rx) = mpsc::channel();
    let sink: SessionSink = Arc::new(move |v| {
        let _ = tx.send(v);
    });
    let opened = manager
        .open_session(&row, &cwd, None, vec![], sink.clone(), &store)
        .await
        .unwrap();
    assert_eq!(opened.permission_config_id.as_deref(), Some("mode"));
    assert_eq!(opened.permission_state, "ready");
    let blocks = || serde_json::from_value(json!([{"type":"text","text":"fixture"}])).unwrap();
    manager
        .session_prompt(&row.id, &cwd, &opened.session_id, blocks())
        .await
        .unwrap();
    next(&rx, "turnEnd", None);
    manager
        .close_session(&row.id, &cwd, &opened.session_id)
        .await
        .unwrap();
    let restored = manager
        .open_session(
            &row,
            &cwd,
            Some(opened.session_id.clone()),
            vec![],
            sink,
            &store,
        )
        .await
        .unwrap();
    assert_eq!(restored.permission_state, "required");
    let archive_id =
        super::session_index::session_row_id(&row.id, &cwd.to_string_lossy(), &opened.session_id);
    assert!(
        manager
            .archive_session(&store, archive_id.clone(), true)
            .await
            .is_err()
    );
    assert!(
        manager
            .session_prompt(&row.id, &cwd, &opened.session_id, blocks())
            .await
            .unwrap_err()
            .contains("重新确认权限")
    );
    assert!(
        manager
            .session_set_mode(&row.id, &cwd, &opened.session_id, "agent")
            .await
            .is_err()
    );
    assert!(
        manager
            .session_set_config(
                &row.id,
                &cwd,
                &opened.session_id,
                "mode",
                json!("agent-full-access")
            )
            .await
            .is_err()
    );
    assert!(
        manager
            .session_prompt(&row.id, &cwd, &opened.session_id, blocks())
            .await
            .is_err()
    );
    while rx.try_recv().is_ok() {}
    std::fs::write(cwd.join("delay"), "").unwrap();
    let connection = manager
        .session_connection(&row.id, &cwd, &opened.session_id)
        .unwrap();
    let control = connection
        .sessions
        .lock()
        .unwrap()
        .get(&opened.session_id)
        .unwrap()
        .control
        .clone();
    let (result, receive) = tokio::sync::oneshot::channel();
    control
        .send(SessionControl::SetConfig {
            config_id: "mode".into(),
            value: json!("read-only"),
            deadline: tokio::time::Instant::now() + Duration::from_millis(30),
            result,
        })
        .unwrap();
    assert!(receive.await.unwrap().unwrap_err().contains("尚未确认"));
    next(&rx, "permissionState", Some("unknown")); // timeout
    next(&rx, "permissionState", Some("unknown")); // late success remains unknown
    assert!(
        manager
            .archive_session(&store, archive_id, true)
            .await
            .is_err()
    );
    assert!(
        manager
            .session_prompt(&row.id, &cwd, &opened.session_id, blocks())
            .await
            .is_err()
    );
    let options = manager
        .session_set_config(
            &row.id,
            &cwd,
            &opened.session_id,
            "mode",
            json!("read-only"),
        )
        .await
        .unwrap();
    assert_eq!(options["configOptions"][0]["currentValue"], "read-only");
    assert_eq!(options["permissionState"], "ready");
    manager
        .session_prompt(&row.id, &cwd, &opened.session_id, blocks())
        .await
        .unwrap();
    next(&rx, "turnEnd", None);
}
