//! Local stdio fixture under the production pump, admission and close path.
//! The official worker itself is exercised separately against a local peer.
use super::*;
use crate::acp_client::{
    active_prompt::{Input, Request},
    elicitation::ConnectionElicitations,
    model_guard::ConfigStore,
    open_purpose::OpenPurpose,
    operations::Operation,
    process::{ProcessControl, ProcessTransport},
    pump::{SessionOps, open_session_on_connection},
    startup_diagnostics::Diagnostics,
};
use crate::compute::resources::{existing, tests::Fixture};
use agent_client_protocol::{AcpAgent, AcpAgentConfig, Client, Dispatch};
use std::time::Duration;
use tokio::time::{Instant, timeout};

const AGENT: &str = "codex";
const SESSION: &str = "owned-first";
const PEER: &str = r#"
import json,sys
for line in sys.stdin:
    m=json.loads(line)
    if 'id' not in m: continue
    reply={'jsonrpc':'2.0','id':m['id']}
    if m['method']=='session/new':
        reply['result']={'sessionId':'owned-first','configOptions':[]}
    elif m['method']=='session/load':
        assert m['params']['sessionId']=='owned-first'
        reply['result']={'configOptions':[],'_meta':{'farfoldVerifiedEmpty':'owned-first'}}
    elif m['method']=='session/prompt':
        reply['error']={'code':-32603,'message':'Codex work scope could not be confirmed before turn/start'}
    else:
        raise AssertionError(m['method'])
    print(json.dumps(reply),flush=True)
"#;

async fn one(manager: Arc<AcpManager>, f: &Fixture, reopen: bool) {
    let current = if reopen { "second" } else { "first" };
    let cwd = f.cwd.clone();
    let key = ConnectionKey {
        agent_id: AGENT.into(),
        cwd: cwd.clone(),
        conversation_id: Some(current.into()),
        candidate: false,
        service: None,
    };
    let mut connection = register(&manager, key.clone(), STATE_READY);
    connection.single_session_worker = true;
    connection.connection_id = current.into();
    manager
        .lock()
        .unwrap()
        .insert(key.clone(), connection.clone());
    let life = connection.life.clone();
    assert!(
        life.existing
            .set(existing(&f.store, &f.row(AGENT), &cwd, false).unwrap())
            .is_ok()
    );
    let diagnostics = Diagnostics::open(&cwd.join("logs"), AGENT);
    let process = ProcessControl::new(diagnostics.clone())
        .with_prompt_admission(manager.prompt_admission.clone());
    let transport = ProcessTransport {
        agent: AcpAgent::new(AcpAgentConfig::new("/usr/bin/python3").args(["-c", PEER])),
        private_startup: None,
        control: process.clone(),
        life: life.clone(),
        data_dir: cwd.clone(),
        agent_id: AGENT.into(),
        cwd: cwd.to_string_lossy().into_owned(),
        diagnostics,
    };
    let ops = SessionOps {
        session_tools: connection.session_tools.clone(),
        workspace_access: connection.workspace_access.clone(),
        live_status_enabled: false,
        official_work: true,
        tool_outcome_source: Default::default(),
        tool_media_enabled: false,
        history_supplement_source: None,
        configuration_dialect: Default::default(),
        session_title_supported: false,
        prompt_escrow: process.prompt_escrow(),
        async_task_protocol: Default::default(),
        opening: None,
        connection_id: current.into(),
        verify_identity: Arc::new(|_, _, _| Ok(None)),
        elicitations: Default::default(),
        inquiries: ConnectionElicitations::new(Default::default(), life.clone(), current.into()),
        life: life.clone(),
    };
    let store = f.store.clone();
    let running = manager.clone();
    let routes = life.routes.clone();
    let mut stop = life.stop_receiver();
    let (ready, close) = oneshot::channel();
    let (finish, finished) = oneshot::channel();
    let client = life.ingress.clone().observe(
        Client
            .builder()
            .name("owned")
            .on_receive_dispatch(
                async move |message: Dispatch, _cx| routes.dispatch(message),
                agent_client_protocol::on_receive_dispatch!(),
            )
            .connect_with(transport, async move |cx| {
                let (sink, mut events) = mpsc::unbounded_channel();
                let opened = open_session_on_connection(
                    &cx,
                    &cwd,
                    OpenPurpose::Conversation,
                    reopen.then(|| SESSION.into()),
                    None,
                    None,
                    None,
                    ConfigStore {
                        store: store.clone(),
                        agent_id: AGENT.into(),
                        cwd: cwd.to_string_lossy().into_owned(),
                        service_record: None,
                        expected_model: None,
                        verified_permission_option: false,
                    },
                    vec![],
                    Arc::new(move |e| {
                        let _ = sink.send(e);
                    }),
                    &connection.sessions,
                    &Default::default(),
                    ops,
                    Operation::new(),
                    None,
                    None,
                )
                .await
                .unwrap();
                assert_eq!(opened.session_id, SESSION);
                assert_eq!(opened.history_empty_confirmed, reopen);
                drop(opened);
                if !reopen {
                    let (id, expected_current, _) =
                        running.prompt_snapshot(AGENT, &cwd, SESSION).unwrap();
                    running
                        .admit_prompt(Input {
                            agent: AGENT,
                            cwd: &cwd,
                            session: SESSION,
                            store: &store,
                            blocks: serde_json::from_value(
                                json!([{"type":"text","text":"owned first"}]),
                            )
                            .unwrap(),
                            request: Request {
                                resource: None,
                                connection_id: id,
                                expected_current,
                                owner: running
                                    .prompt_admission
                                    .fixture_owner("owned", "request", AGENT),
                                progress: Arc::new(|_| Ok(())),
                                deadline: Instant::now() + Duration::from_secs(5),
                            },
                        })
                        .await
                        .unwrap();
                    loop {
                        let event = events.recv().await.unwrap();
                        if event["kind"] == "turnEnd" {
                            assert_eq!(event["rejectedBeforeStart"], true);
                            assert_eq!(event["error"], "SERVICE_UNAVAILABLE");
                            break;
                        }
                    }
                }
                ready.send(()).unwrap();
                tokio::select! {_ = stop.changed()=>{},_ = finished=>{}}
                Ok(())
            }),
    );
    let close_work = async {
        close.await.unwrap();
        let outstanding = life.work.load(Ordering::SeqCst);
        let occupied = manager.prompt_admission.counts();
        let result = manager
            .close_session_for_reconnect(AGENT, &f.cwd, SESSION, current)
            .await;
        let _ = finish.send(());
        (outstanding, occupied, result)
    };
    let own_process = async {
        let result = client.await;
        process.stop();
        let outcome = process.closed().await;
        life.finish(outcome.clone());
        result.unwrap();
        outcome.unwrap();
    };
    let ((), (work, slots, closed)) = tokio::join!(own_process, close_work);
    manager.lock().unwrap().remove(&key);
    assert_eq!((work, slots, closed), (0, (0, 0, 0), Ok(())));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn verified_decline_releases_first_slot_before_detaching_and_reopening_same_empty_thread() {
    let f = Fixture::new();
    let manager = Arc::new(AcpManager::new(f.cwd.join("logs"), f.cwd.clone()));
    for reopen in [false, true] {
        timeout(Duration::from_secs(12), one(manager.clone(), &f, reopen))
            .await
            .unwrap();
    }
}
