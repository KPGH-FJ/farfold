//! Drive a local stdio peer through the actual connection, final queue,
//! active prompt and turn observer. The synthetic launch replaces only
//! installation, vault access and the external provider.
use super::*;
use crate::acp_client::{
    active_prompt::{Input, Request},
    compute_dispatch::{self as dispatch, Submission},
    manager::{ManagerCommand, next_connection_id},
    model_guard::ConfigStore,
    open_purpose::OpenPurpose,
    service_connection::{PreparedService, ServiceContext, ServiceRecord},
};
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::time::{Instant, timeout};

const MODEL: &str = "provider/same-model";
const PEER: &str = r#"
import json,sys
from pathlib import Path
def emit(data): print(json.dumps(dict(jsonrpc="2.0", **data)),flush=True)
def respond(m,body): emit({"id":m["id"],"result":body})
def record(value):
 with Path("seen").open("a",encoding="utf-8") as f: f.write(value+"\n")
model="provider/same-model"
config=[{"id":"model","category":"model","name":"Model","type":"select","currentValue":model,"options":[{"value":model,"name":"selected"}]}]
for line in sys.stdin:
 m=json.loads(line)
 method=m.get("method")
 if method=="initialize":
  sid=sys.argv[1]+("-2" if Path("seen").exists() else "-1")
  record("opened")
  respond(m,{"protocolVersion":1,"agentCapabilities":{"loadSession":True},"authMethods":[]})
 elif method=="session/new":
  respond(m,{"sessionId":sid,"configOptions":config})
 elif method=="session/prompt":
  p=m["params"]
  record(p["sessionId"]+" "+p["prompt"][0]["text"])
  emit({"method":"session/update","params":{"sessionId":p["sessionId"],"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"reply"}}}})
  respond(m,{"stopReason":"end_turn"})
"#;

fn register_peer(f: &Fixture) {
    let mut agent = f.row(A);
    f.store.remove_agent(A).unwrap();
    agent.command = crate::platform_tests::python();
    let file = f.cwd.join("peer.py");
    std::fs::write(&file, PEER).unwrap();
    agent.args = vec![
        "-u".into(),
        file.to_string_lossy().into_owned(),
        "selected".into(),
    ];
    f.store.insert_agent(&agent).unwrap();
}
fn context(f: &Fixture) -> ServiceContext {
    let (identity, revision) = f.launch("X");
    ServiceContext {
        identity,
        revision,
        model_id: MODEL.into(),
    }
}
async fn open(
    f: &Fixture,
    m: &AcpManager,
    guard: Option<Arc<Prepared>>,
) -> (String, Arc<AtomicUsize>) {
    let row = f.row(A);
    let mut service = Some(f.selection(A, "X"));
    if let Some(g) = guard.as_ref() {
        g.open(&f.store, &row, &f.cwd, service.as_ref().unwrap())
            .unwrap();
    }
    let launch = before_launch(&f.store, &row, &f.cwd, &mut service, guard)
        .unwrap()
        .unwrap();
    let context = context(f);
    let record = ServiceRecord::configured(context.identity.clone());
    m.connect_launch_owned(
        &row,
        &f.cwd,
        &f.store,
        false,
        Some(PreparedService {
            environment: crate::shell_env::command_env(),
            context,
            delivery: None,
            relay: None,
        }),
        Some(next_connection_id()),
        None,
        None,
        None,
        None,
        None,
        Some((&row, Some(&launch))),
    )
    .await
    .unwrap();
    let connection = m.lock().unwrap().values().next().unwrap().clone();
    assert!(connection.life.resource.set(Arc::new(launch)).is_ok());
    let record = dispatch::bind_record(&f.store, &connection, Some(record)).unwrap();
    let (result, receive) = tokio::sync::oneshot::channel();
    let ended = Arc::new(AtomicUsize::new(0));
    let sink = ended.clone();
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
                agent_id: A.into(),
                cwd: f.cwd.to_string_lossy().into(),
                service_record: record,
                expected_model: Some(MODEL.into()),
                verified_permission_option: false,
            }),
            config_options: vec![],
            mcp: None,
            browser_unavailable: None,
            events: Arc::new(move |e| {
                if e["kind"] == "turnEnd" {
                    sink.fetch_add(1, Ordering::SeqCst);
                }
            }),
            result,
        })
        .unwrap();
    let opened = receive.await.unwrap().unwrap().accept().unwrap();
    dispatch::observe_settings(&f.store, &connection, &opened.config_check);
    (opened.session_id, ended)
}
async fn submit(
    f: &Fixture,
    m: &AcpManager,
    session: &str,
    reference: Option<&str>,
    text: &str,
    withdraw: bool,
) -> Result<(), String> {
    let (connection, current, _) = m.prompt_snapshot(A, &f.cwd, session)?;
    let token = next_connection_id();
    let content = wire(text);
    let resource = dispatch::check(
        m,
        &f.store,
        Submission {
            agent: A,
            cwd: &f.cwd,
            session,
            current: &current,
            token: &token,
            content: &content,
            draft: reference.is_none().then(|| content.clone()),
            reference,
            caller: reference.map(|r| owner(m, r)),
            connection: Some(&connection),
        },
    )?;
    if withdraw {
        f.pause("X", true);
    }
    m.admit_prompt(Input {
        agent: A,
        cwd: &f.cwd,
        session,
        store: &f.store,
        blocks: serde_json::from_value(content).unwrap(),
        request: Request {
            resource,
            owner: m.prompt_admission.fixture_owner("main", &token, A),
            connection_id: connection,
            expected_current: current,
            progress: Arc::new(|_| Ok(())),
            deadline: Instant::now() + Duration::from_secs(8),
        },
    })
    .await
}
async fn until_end(ended: &AtomicUsize, count: usize) {
    timeout(Duration::from_secs(6), async {
        while ended.load(Ordering::SeqCst) != count {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}
#[tokio::test(flavor = "multi_thread")]
async fn retained_service_is_the_only_peer_receiving_manual_automatic_and_followup() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let mut data = f.fact(A, "X");
    data.settings.clear();
    resources::observe(&f.store, data).unwrap();
    f.rank(A, "X", 1);
    f.enable(true);
    assert!(matches!(
        prepare_one(&f, &m, "no-evidence"),
        Response::Hold { .. }
    ));
    let (session, ended) = open(&f, &m, None).await;
    assert!(!f.get(A, "X").text_confirmed);
    submit(&f, &m, &session, None, "first", false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    assert!(f.get(A, "X").text_confirmed);
    m.disconnect(A, &f.cwd).await.unwrap();

    observed(&f, B, "X", 3);
    observed(&f, A, "Y", 2);
    let plan = get(&f, &m, "chosen");
    assert_eq!((&*plan.agent, &*plan.service.id), (A, "X"));
    let (session, ended) = open(&f, &m, Some(plan.clone())).await;
    assert!(
        submit(&f, &m, &session, Some("wrong"), TEXT, false)
            .await
            .is_err()
    );
    submit(&f, &m, &session, Some("chosen"), TEXT, false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    assert!(plan.offered());
    assert!(
        submit(&f, &m, &session, Some("chosen"), TEXT, false)
            .await
            .is_err()
    );
    f.enable(false);
    submit(&f, &m, &session, None, "follow up", false)
        .await
        .unwrap();
    until_end(&ended, 2).await;
    assert!(
        submit(&f, &m, &session, None, "do not offer", true)
            .await
            .is_err()
    );
    m.disconnect(A, &f.cwd).await.unwrap();
    let seen = std::fs::read_to_string(f.cwd.join("seen")).unwrap();
    assert_eq!(
        seen.lines().collect::<Vec<_>>(),
        [
            "opened",
            "selected-1 first",
            "opened",
            &format!("selected-2 {TEXT}"),
            "selected-2 follow up"
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_paused_service_never_starts_the_waiting_process() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let row = f.row(A);
    let mut service = Some(f.selection(A, "X"));
    let launch = before_launch(&f.store, &row, &f.cwd, &mut service, None)
        .unwrap()
        .unwrap();
    let context = context(&f);
    launch
        .before_start(&f.store, &row, &f.cwd, Some(&context))
        .unwrap();
    f.pause("X", true);
    f.pause("X", false);
    assert!(
        launch
            .recheck(&f.store, &row, &f.cwd, service.as_ref().unwrap())
            .is_err()
    );
    let outcome = m
        .connect_launch_owned(
            &row,
            &f.cwd,
            &f.store,
            false,
            Some(PreparedService {
                environment: crate::shell_env::command_env(),
                context,
                delivery: None,
                relay: None,
            }),
            Some(next_connection_id()),
            None,
            None,
            None,
            None,
            None,
            Some((&row, Some(&launch))),
        )
        .await;
    assert!(outcome.is_err());
    assert!(!f.cwd.join("seen").exists());
    assert!(m.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn conflicting_connected_settings_retire_only_the_proved_transport() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let mut data = f.fact(A, "X");
    data.settings.clear();
    resources::observe(&f.store, data).unwrap();
    f.rank(A, "X", 1);
    f.enable(true);
    let (session, ended) = open(&f, &m, None).await;
    submit(&f, &m, &session, None, "first", false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    let original = f.get(A, "X");
    assert!(original.text_confirmed);
    let plan = get(&f, &m, "earlier");
    let connection = m.session_connection(A, &f.cwd, &session).unwrap();
    let mut conflict = current();
    conflict["choices"][0]["value"] = json!("another/same-model");
    dispatch::observe_settings(
        &f.store,
        &connection,
        &crate::acp_client::model_guard::ConfigCheck {
            status: "ready",
            issues: vec![],
            current: conflict,
            protected_ids: vec![],
            explicit_model_apply: false,
        },
    );
    let retired = f.get(A, "X");
    assert!(!retired.text_confirmed && !retired.automatic_eligible && retired.source_verified);
    assert!(
        plan.open(&f.store, &f.row(A), &f.cwd, &plan.service)
            .is_err()
    );
    m.disconnect(A, &f.cwd).await.unwrap();
}
