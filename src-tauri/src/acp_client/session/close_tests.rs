use super::*;
use crate::acp_client::lifecycle::{CLOSING, CONNECTING, ConnectionLife};
use serde_json::json;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock, atomic::AtomicU32},
};

fn register(manager: &AcpManager, key: ConnectionKey, state: u8) -> ManagedConnection {
    let life = ConnectionLife::new();
    life.state.store(state, Ordering::SeqCst);
    let (command_tx, _receive) = mpsc::unbounded_channel();
    let connection = ManagedConnection {
        sdk_installation_id: None,
        copilot_sdk_origin: None,
        single_session_worker: false,
        launch_identity: None,
        connection_id: "fixture-connection".into(),
        account: Default::default(),
        account_query: None,
        workspace_access: crate::acp_client::workspace_access::Availability::new(None),
        identity_read: crate::acp_client::identity_read::Availability::new(None),
        session_tools: crate::acp_client::session_tools::Availability::unavailable(),
        command_tx,
        state: life.state.clone(),
        handshake: Arc::new(OnceLock::new()),
        sessions: Arc::new(Mutex::new(HashMap::new())),
        child_pid: Arc::new(AtomicU32::new(0)),
        process_identity: Default::default(),
        browser_launch: None,
        mcp_spawn_facts: Arc::new(std::sync::OnceLock::new()),
        life,
        service: None,
    };
    manager.lock().unwrap().insert(key, connection.clone());
    connection
}

fn key(cwd: &Path) -> ConnectionKey {
    ConnectionKey {
        agent_id: "close-retry-fixture".into(),
        cwd: cwd.into(),
        candidate: false,
        conversation_id: None,
        service: None,
    }
}

#[tokio::test]
async fn rejected_sdk_open_releases_only_the_idle_new_connection() {
    use crate::acp_client::lifecycle::CloseReason;

    let dir = tempfile::tempdir().unwrap();
    let manager = AcpManager::new(dir.path().join("logs"), dir.path().into());
    let mut connection = register(&manager, key(dir.path()), STATE_READY);
    let rejection = OPEN_PROGRAM_PREPARATION_FAILED;
    assert_eq!(
        rejected_open::finish(&connection, rejection.into(), true, false).await,
        rejection
    );
    assert_eq!(connection.life.close_reason(), None);
    connection.copilot_sdk_origin = Some(
        serde_json::from_value(json!({
            "installationId": "fixture",
            "registeredModel": "service/model",
        }))
        .unwrap(),
    );
    for (new, error) in [
        (false, rejection),
        (true, "AGENT_OPEN_CLOSED"),
        (true, "AUTH_REQUIRED"),
    ] {
        assert_eq!(
            rejected_open::finish(&connection, error.into(), new, false).await,
            error
        );
        assert_eq!(connection.life.close_reason(), None);
    }
    let lease = connection.life.operation("unconfirmed".into()).unwrap();
    assert_eq!(
        rejected_open::finish(&connection, rejection.into(), true, false).await,
        rejection
    );
    assert_eq!(connection.life.close_reason(), None);
    drop(lease);

    let life = &connection.life;
    let mut stop = life.stop_receiver();
    let close = rejected_open::finish(&connection, rejection.into(), true, false);
    tokio::pin!(close);
    tokio::select! {
        result = &mut close => panic!("returned before the owner confirmed shutdown: {result}"),
        result = stop.changed() => result.unwrap(),
    }
    assert_eq!(life.close_reason(), Some(CloseReason::Idle));
    assert!(!life.finished());
    life.finish(Ok(()));
    assert_eq!(close.await, rejection);
}

#[tokio::test]
async fn auth_cleanup_can_retry_confirmed_absence_without_changing_default_close() {
    let dir = tempfile::tempdir().unwrap();
    let manager = AcpManager::new(dir.path().join("logs"), dir.path().into());
    assert!(
        manager
            .close_session("close-retry-fixture", dir.path(), "gone")
            .await
            .is_err()
    );
    assert!(
        manager
            .close_session_for_auth("close-retry-fixture", dir.path(), "gone")
            .await
            .is_ok()
    );
    register(&manager, key(dir.path()), STATE_READY);
    assert!(
        manager
            .close_session_for_auth("close-retry-fixture", dir.path(), "gone")
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn connecting_or_closing_process_owner_is_not_confirmed_absence() {
    for state in [CONNECTING, CLOSING] {
        let dir = tempfile::tempdir().unwrap();
        let manager = AcpManager::new(dir.path().join("logs"), dir.path().into());
        let mut same_source = key(dir.path());
        same_source.service = Some("other-existing-source".into());
        register(&manager, same_source, state);
        assert!(
            manager
                .close_session_for_auth("close-retry-fixture", dir.path(), "gone")
                .await
                .is_err()
        );
    }
}

#[tokio::test]
async fn unrelated_directory_or_candidate_does_not_replace_the_exact_absence_check() {
    let dir = tempfile::tempdir().unwrap();
    let manager = AcpManager::new(dir.path().join("logs"), dir.path().into());
    let mut candidate = key(dir.path());
    candidate.candidate = true;
    register(&manager, candidate, CLOSING);
    register(&manager, key(&dir.path().join("elsewhere")), CONNECTING);
    assert!(
        manager
            .close_session_for_auth("close-retry-fixture", dir.path(), "gone")
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn failed_route_lookup_is_not_confirmed_absence() {
    let dir = tempfile::tempdir().unwrap();
    let store = crate::meta_store::MetaStore::open(&dir.path().join("meta.db")).unwrap();
    let manager = AcpManager::new(dir.path().join("logs"), dir.path().into());
    let connection = register(&manager, key(dir.path()), STATE_READY);
    let sessions = connection.sessions.clone();
    assert!(
        std::thread::spawn(move || {
            let _guard = sessions.lock().unwrap();
            panic!("controlled lock failure");
        })
        .join()
        .is_err()
    );
    assert!(
        manager
            .close_and_delete_session("close-retry-fixture", dir.path(), "gone", &store)
            .await
            .result
            .is_err(),
        "a failed owner lookup must not fall through to preparation deletion"
    );
    assert!(
        manager
            .close_session_for_auth("close-retry-fixture", dir.path(), "gone")
            .await
            .is_err()
    );
}

const INTERACTION_PEER: &str = r#"
import sys,json,time,threading,os
def send(v): print(json.dumps(dict(jsonrpc='2.0',**v)),flush=True)
def pending():
 while not os.path.exists(sys.argv[1]+'_emit'): time.sleep(.005)
 params={'sessionId':'preview'}
 if sys.argv[2]=='permission':
  params.update(toolCall={'toolCallId':'startup','title':'Startup permission','kind':'other'},options=[{'optionId':'allow','name':'Allow','kind':'allow_once'}])
  method='session/request_permission'
 else:
  params.update(mode='form',message='Startup question',requestedSchema={'type':'object','properties':{}})
  method='elicitation/create'
 send({'id':100,'method':method,'params':params})
for line in sys.stdin:
 m=json.loads(line); method=m.get('method')
 if method=='initialize':
  capabilities={cap:{} for cap in sys.argv[3].split(',') if cap}
  result={'protocolVersion':1,'agentCapabilities':{'sessionCapabilities':capabilities},'authMethods':[]}
 elif method=='session/new':
  result={'sessionId':'preview','configOptions':[]}
  send({'id':m['id'],'result':result})
  threading.Thread(target=pending,daemon=True).start(); continue
 elif method=='session/close':
  open(sys.argv[1]+'_closed','w').write('closed')
  if os.path.exists(sys.argv[1]+'_hold_close'):
   while not os.path.exists(sys.argv[1]+'_release_close'): time.sleep(.005)
  result={}
 elif method=='session/delete': open(sys.argv[1]+'_deleted','w').write('deleted'); result={}
 elif method is None and m.get('id')==100:
  reply=m.get('result',{})
  cancelled=reply.get('action')=='cancel' or reply.get('outcome',{}).get('outcome')=='cancelled'
  marker=sys.argv[1]+'_answered'
  with open(marker+'.tmp','w',encoding='utf-8') as f: f.write('cancelled' if cancelled else 'accepted')
  os.replace(marker+'.tmp',marker); continue
 else: continue
 send({'id':m['id'],'result':result})
"#;

struct InteractionFixture {
    _dir: tempfile::TempDir,
    cwd: PathBuf,
    store: crate::meta_store::MetaStore,
    manager: Arc<AcpManager>,
    row: crate::meta_store::AgentRow,
    marker: PathBuf,
    kind: &'static str,
}

impl InteractionFixture {
    async fn new(kind: &'static str) -> Self {
        Self::with_capabilities(kind, "close").await
    }

    async fn with_capabilities(kind: &'static str, capabilities: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let cwd = dir.path().canonicalize().unwrap();
        let script = cwd.join("pending.py");
        let marker = cwd.join("interaction");
        std::fs::write(&script, INTERACTION_PEER).unwrap();
        let store = crate::meta_store::MetaStore::open(&cwd.join("meta.db")).unwrap();
        let manager = Arc::new(AcpManager::new(cwd.join("logs"), cwd.clone()));
        let row = crate::meta_store::AgentRow {
            id: "close-pending-fixture".into(),
            name: "Fixture".into(),
            source: "custom".into(),
            command: crate::platform_tests::python(),
            args: vec![
                "-u".into(),
                script.to_string_lossy().into_owned(),
                marker.to_string_lossy().into_owned(),
                kind.into(),
                capabilities.into(),
            ],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        store.insert_agent(&row).unwrap();
        manager
            .open_session(&row, &cwd, None, vec![], Arc::new(|_| {}), &store)
            .await
            .unwrap();
        Self {
            _dir: dir,
            cwd,
            store,
            manager,
            row,
            marker,
            kind,
        }
    }

    fn marker(&self, suffix: &str) -> PathBuf {
        self.marker.with_file_name(format!("interaction_{suffix}"))
    }

    fn pending(&self) -> bool {
        let owner = self
            .manager
            .session_connection(&self.row.id, &self.cwd, "preview")
            .unwrap();
        if self.kind == "permission" {
            self.manager
                .pending_permissions
                .lock()
                .unwrap()
                .values()
                .any(|entry| entry.session_id == "preview" && entry.lease.belongs_to(&owner.life))
        } else {
            self.manager
                .pending_elicitations
                .lock()
                .unwrap()
                .values()
                .any(|entry| entry.session_id == "preview" && entry.lease.belongs_to(&owner.life))
        }
    }

    async fn emit(&self) {
        // Models the frontend's earlier idle check, followed by an Agent
        // interaction arriving before the backend admits automatic cleanup.
        assert!(!self.pending());
        std::fs::write(self.marker("emit"), "emit").unwrap();
        bounded_until(|| self.pending()).await;
    }

    fn answer(&self) {
        if self.kind == "permission" {
            let mut map = self.manager.pending_permissions.lock().unwrap();
            let id = map.keys().next().unwrap().clone();
            map.remove(&id)
                .unwrap()
                .responder
                .unwrap()
                .respond(json!({"outcome":{"outcome":"selected","optionId":"allow"}}))
                .unwrap();
        } else {
            let mut map = self.manager.pending_elicitations.lock().unwrap();
            let id = map.keys().next().unwrap().clone();
            map.remove(&id)
                .unwrap()
                .responder
                .unwrap()
                .respond(json!({"action":"accept","content":{}}))
                .unwrap();
        }
    }
}

impl Drop for InteractionFixture {
    fn drop(&mut self) {
        self.manager.stop_for_shutdown();
    }
}

async fn bounded_until(mut ready: impl FnMut() -> bool) {
    tokio::time::timeout(std::time::Duration::from_secs(3), async {
        while !ready() {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn auth_cleanup_rejects_late_pending_interactions_without_sending_remote_close() {
    for kind in ["permission", "elicitation"] {
        let f = InteractionFixture::new(kind).await;
        f.emit().await;
        assert!(
            f.manager
                .close_session_for_auth(&f.row.id, &f.cwd, "preview")
                .await
                .is_err(),
            "automatic cleanup closed a late pending {kind}"
        );
        assert!(!f.marker("closed").exists());
        assert!(!f.marker("answered").exists());
        assert!(f.pending());
        f.answer();
        bounded_until(|| f.marker("answered").exists()).await;
        assert_eq!(
            std::fs::read_to_string(f.marker("answered")).unwrap(),
            "accepted"
        );
        f.manager
            .close_session_for_auth(&f.row.id, &f.cwd, "preview")
            .await
            .unwrap();
        assert!(f.marker("closed").exists());
        assert!(
            f.manager
                .session_owner(&f.row.id, &f.cwd, "preview")
                .unwrap()
                .is_none()
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn explicit_remote_close_keeps_its_existing_pending_interaction_behavior() {
    for kind in ["permission", "elicitation"] {
        let f = InteractionFixture::new(kind).await;
        f.emit().await;
        f.manager
            .close_session(&f.row.id, &f.cwd, "preview")
            .await
            .unwrap();
        bounded_until(|| f.marker("answered").exists()).await;
        assert_eq!(
            std::fs::read_to_string(f.marker("answered")).unwrap(),
            "cancelled"
        );
        assert!(f.marker("closed").exists());
        assert!(
            f.manager
                .session_owner(&f.row.id, &f.cwd, "preview")
                .unwrap()
                .is_none()
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn auth_cleanup_does_not_touch_another_agents_pending_interaction_with_same_session_id() {
    for kind in ["permission", "elicitation"] {
        let f = InteractionFixture::new(kind).await;
        let mut foreign = f.row.clone();
        foreign.id = "other-pending-fixture".into();
        foreign.args[2] = f.cwd.join("foreign").to_string_lossy().into_owned();
        f.store.insert_agent(&foreign).unwrap();
        f.manager
            .open_session(&foreign, &f.cwd, None, vec![], Arc::new(|_| {}), &f.store)
            .await
            .unwrap();
        std::fs::write(f.cwd.join("foreign_emit"), "emit").unwrap();
        bounded_until(|| {
            if kind == "permission" {
                !f.manager.pending_permissions.lock().unwrap().is_empty()
            } else {
                !f.manager.pending_elicitations.lock().unwrap().is_empty()
            }
        })
        .await;
        assert!(!f.pending());
        f.manager
            .close_session_for_auth(&f.row.id, &f.cwd, "preview")
            .await
            .unwrap();
        assert!(f.marker("closed").exists());
        assert!(!f.cwd.join("foreign_closed").exists());
        assert!(!f.cwd.join("foreign_answered").exists());
        assert!(
            f.manager
                .session_owner(&foreign.id, &f.cwd, "preview")
                .unwrap()
                .is_some()
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn delete_preserves_late_interactions_before_any_close_detach_or_delete() {
    use crate::acp_client::mutation::DeleteFailure;

    for capabilities in ["close,delete", "delete", ""] {
        for kind in ["permission", "elicitation"] {
            let f = InteractionFixture::with_capabilities(kind, capabilities).await;
            f.emit().await;
            let refused = f
                .manager
                .close_and_delete_session(&f.row.id, &f.cwd, "preview", &f.store)
                .await;
            assert_eq!(
                refused.result,
                Err(DeleteFailure::NotDispatched),
                "{capabilities}: deletion with pending {kind}"
            );
            assert!(!refused.connection_closed);
            assert!(!f.marker("closed").exists());
            assert!(!f.marker("deleted").exists());
            assert!(!f.marker("answered").exists());
            assert!(f.pending());
            f.answer();
            bounded_until(|| f.marker("answered").exists()).await;
            let admitted = f
                .manager
                .close_and_delete_session(&f.row.id, &f.cwd, "preview", &f.store)
                .await;
            assert_eq!(admitted.result, Ok(capabilities.contains("delete")));
            assert!(admitted.connection_closed);
            assert_eq!(f.marker("closed").exists(), capabilities.contains("close"));
            assert_eq!(
                f.marker("deleted").exists(),
                capabilities.contains("delete")
            );
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn close_acknowledges_but_never_deletes_after_work_arrives_during_close() {
    use crate::acp_client::{
        session_commands::{SessionDeleteFailure, delete_session_in_scope},
        session_index::touch_session_row,
    };

    for protection in ["permission", "elicitation", "draft", "unknown"] {
        let f = InteractionFixture::with_capabilities(protection, "close,delete").await;
        let row = touch_session_row(
            &f.store,
            &f.row.id,
            &f.cwd.to_string_lossy(),
            "preview",
            Some("Keep original"),
            None,
        )
        .unwrap();
        std::fs::write(f.marker("hold_close"), []).unwrap();
        let deletion = delete_session_in_scope(&f.manager, &f.store, &f.row.id, &f.cwd, "preview");
        tokio::pin!(deletion);
        tokio::select! {
            _ = &mut deletion => panic!("a held close must not already settle"),
            () = bounded_until(|| f.marker("closed").exists()) => {}
        }
        if protection == "draft" {
            f.store
                .set_setting(
                    "unsentWork.v1",
                    &json!({"version":1,"composers":{format!("session:{}", row.id):{
                        "text":"keep draft","attachments":[]
                    }},"feedback":{},"queues":{}}),
                )
                .unwrap();
        } else if protection == "unknown" {
            f.store
                .set_setting(
                    "unsentWork.v1",
                    &json!({"version":1,"composers":{},"feedback":{},"queues":{
                        &row.id:{"blocks":[],"uncertainIndex":null,"outcomeUnknown":true}
                    }}),
                )
                .unwrap();
        } else {
            f.emit().await;
        }
        std::fs::write(f.marker("release_close"), []).unwrap();
        let outcome = deletion.await;
        assert!(f.marker("closed").exists(), "{protection}");
        assert!(!f.marker("deleted").exists(), "{protection}");
        assert!(
            matches!(
                outcome,
                Err(SessionDeleteFailure::LocalNotRemoved {
                    agent: None,
                    connection_closed: true
                })
            ),
            "{protection}: close succeeded, but deletion must be refused"
        );
        assert_eq!(f.store.get_session(&row.id).unwrap(), Some(row));
        assert!(f.store.list_dismissed().unwrap().is_empty());
    }
}

#[tokio::test]
async fn only_a_matched_original_worker_decline_can_release_its_own_offer() {
    use crate::acp_client::process::{PromptEscrow, SessionCloseConfirmation};
    const MESSAGE: &str = "Codex work scope could not be confirmed before turn/start";
    let exact = || agent_client_protocol::Error::new(-32603, MESSAGE);
    for stale in [true, false] {
        let g = crate::acp_client::active_prompt::production();
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let cell = PromptEscrow::for_pool(g.clone());
        let permit = g
            .enqueue_prompt(g.fixture_owner("window", "first", "worker"), 128)
            .unwrap()
            .acquire()
            .await
            .unwrap();
        let first = cell
            .commit(
                "test",
                &permit,
                life.work().unwrap(),
                tokio::time::Instant::now() + std::time::Duration::from_secs(5),
            )
            .unwrap();
        drop(permit);
        let inspect = |value: Value, outgoing| {
            cell.inspect(&serde_json::from_value(value).unwrap(), outgoing)
        };
        inspect(
            json!({"jsonrpc":"2.0","id":7,"method":"session/prompt","params":{"sessionId":"test"}}),
            true,
        );
        let reply =
            |id, msg| json!({"jsonrpc":"2.0","id":id,"error":{"code":-32603,"message":msg}});
        inspect(reply(8, MESSAGE), false);
        assert!(!first.finish_preflight_decline(true, &exact()));
        if stale {
            inspect(reply(7, "other refusal"), false);
        }
        inspect(reply(7, MESSAGE), false);
        assert!(!first.finish_preflight_decline(false, &exact()));
        for error in [
            exact().data(json!({})),
            agent_client_protocol::Error::new(-32602, MESSAGE),
            agent_client_protocol::Error::new(-32603, "Codex reported that this request failed"),
        ] {
            assert!(!first.finish_preflight_decline(true, &error));
        }
        assert_eq!(g.counts().0, 1);
        assert_eq!(first.finish_preflight_decline(true, &exact()), !stale);
        assert!(!first.finish_preflight_decline(true, &exact()));
        assert_eq!(first.unresolved(), stale);
        if stale {
            assert_eq!(g.counts().0, 1);
            assert_eq!(life.work.load(Ordering::SeqCst), 1);
            assert!(matches!(
                first.confirm_session_close("test", true, || true),
                SessionCloseConfirmation::Confirmed
            ));
        }
        assert_eq!(life.work.load(Ordering::SeqCst), 0);
        assert_eq!(g.counts(), (0, 0, 0));
    }
}

#[cfg(target_os = "macos")]
#[path = "official_reconnect.rs"]
mod official_reconnect;
