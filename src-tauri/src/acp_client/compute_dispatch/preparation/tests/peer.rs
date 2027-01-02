//! Drive a local stdio peer through the actual connection, final queue,
//! active prompt and turn observer. The synthetic launch replaces only
//! installation, vault access and the external provider.
use super::*;
use crate::acp_client::service_config::goose_relay::Relay;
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

mod distribution;

#[derive(Default)]
struct Ended {
    hold_view: std::sync::atomic::AtomicBool,
    provider: Option<Provider>,
    count: AtomicUsize,
    unconfirmed: AtomicUsize,
}

struct Provider(
    Arc<std::sync::atomic::AtomicBool>,
    tokio::task::JoinHandle<()>,
    std::sync::Mutex<tokio::sync::mpsc::UnboundedReceiver<String>>,
);
impl Drop for Provider {
    fn drop(&mut self) {
        self.1.abort();
    }
}

const HEADER: &str = r#"
import json,sys,os
from pathlib import Path
sys.stdin.reconfigure(encoding="utf-8")
extra=[]
def emit(data): print(json.dumps(dict(jsonrpc="2.0", **data)),flush=True)
def respond(m,body): emit({"id":m["id"],"result":body})
def record(value):
 with Path("seen").open("a",encoding="utf-8",newline="\n") as f: f.write(value+"\n")
"#;

const PEER: &str = r#"
def relay_reply(text):
 import http.client, urllib.parse
 local=json.loads(os.environ["OPENCODE_CONFIG_CONTENT"])
 provider,raw=local["model"].split("/",1)
 entry=local["provider"][provider]
 url=urllib.parse.urlsplit(entry["options"]["baseURL"])
 assert url.scheme=="http" and url.hostname=="127.0.0.1" and url.path=="/v1"
 assert entry["models"][raw]["provider"]["api"]==entry["options"]["baseURL"]
 auth=os.environ[entry["options"]["apiKey"][5:-1]]
 assert len(auth)>24 and not any(v in {"synthetic-X","synthetic-Y"} for v in os.environ.values())
 chat=entry["npm"]=="@ai-sdk/openai-compatible"
 request={"model":raw}
 if chat: request["messages"]=[{"role":"user","content":text}]
 else: request["input"]=text
 path="/v1/chat/completions" if chat else "/v1/responses"
 client=http.client.HTTPConnection(url.hostname,url.port,timeout=10)
 # Simulate the packaged hook after checking the selected local target.
 plugin=local["plugins"][-1]
 folder=Path(plugin["package"])
 assert (folder/"server.js").is_file() and plugin["options"]["providerID"]==provider
 assert plugin["options"]["url"]=="http://"+url.netloc+path
 assert plugin["options"]["proof"]==folder.name
 client.request("POST",path,json.dumps(request),{"Content-Type":"application/json","Authorization":"Bearer "+auth,
    "x-farfold-foreground":plugin["options"]["proof"]})
 response=client.getresponse()
 assert response.status==200,response.status
 data=json.load(response)
 client.close()
 return data["choices"][0]["message"]["content"] if chat else data["output"][0]["content"][0]["text"]
config=[{"id":"model","category":"model","name":"Model","type":"select","currentValue":model,"options":[{"value":model,"name":"selected"}]}]+extra
applied=False
for line in sys.stdin:
 m=json.loads(line)
 method=m.get("method")
 if method=="initialize":
  sid=initialize()
  result={"protocolVersion":1,"agentCapabilities":{"loadSession":True},"authMethods":[]}
  if sys.argv[1] in ("A","selected"):
   result["agentInfo"]={"name":"OpenCode","version":"1.0.0"}
  respond(m,result)
 elif method=="session/new":
  applied=False
  respond(m,{"sessionId":sid,"configOptions":config})
 elif method=="session/load":
  applied=False
  record("loaded "+m["params"]["sessionId"])
  respond(m,{"configOptions":config})
 elif method=="session/set_config_option":
  assert m["params"]["configId"]=="model" and m["params"]["value"]==model
  applied=True
  respond(m,{"configOptions":config})
 elif method=="session/prompt":
  if sys.argv[1]!="existing" and model.startswith("farfold_") and not applied:
   emit({"id":m["id"],"error":{"code":-32602,"message":"default was never applied"}})
   continue
  p=m["params"]
  record(p["sessionId"]+" "+p["prompt"][0]["text"])
  reply=relay_reply(p["prompt"][0]["text"]) if sys.argv[1] in ("A","selected") else "reply"
  emit({"method":"session/update","params":{"sessionId":p["sessionId"],"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":reply}}}})
  respond(m,{"stopReason":"end_turn"})
"#;

fn register_peer(f: &Fixture) {
    let setup = format!(
        r#"
model={:?}
def initialize():
 sid=sys.argv[1]+("-2" if Path("seen").exists() else "-1")
 record("opened")
 return sid
"#,
        context(f).model_id
    );
    register(f, A, "selected", &setup);
}

fn register_existing_peer(f: &Fixture) {
    let setup = format!(
        r#"
model={:?}
def initialize():
 record("opened")
 return "existing"
"#,
        context(f).model_id
    );
    register(f, A, "existing", &setup);
}

fn register(f: &Fixture, agent_id: &str, name: &str, setup: &str) {
    let mut agent = f.row(agent_id);
    f.store.remove_agent(agent_id).unwrap();
    agent.command = crate::platform_tests::python();
    #[cfg(target_os = "macos")]
    {
        // The developer tools shim execs a different image.
        static PYTHON: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        agent.command = PYTHON
            .get_or_init(|| {
                let output = std::process::Command::new(crate::platform_tests::python())
                    .args(["-I", "-c", "import os,sys; p=sys.prefix+'/Resources/Python.app/Contents/MacOS/Python';print(p if os.path.isfile(p) else sys.executable)"])
                    .output()
                    .unwrap();
                assert!(output.status.success());
                String::from_utf8(output.stdout).unwrap().trim().into()
            })
            .clone();
    }
    let file = f.cwd.join(format!("{agent_id}-peer.py"));
    std::fs::write(&file, format!("{HEADER}{setup}{PEER}")).unwrap();
    agent.args = vec![
        "-u".into(),
        file.to_string_lossy().into_owned(),
        name.into(),
    ];
    f.store.insert_agent(&agent).unwrap();
}
fn context(f: &Fixture) -> ServiceContext {
    let (identity, revision) = f.launch("X");
    let provider = crate::acp_client::service_config::provider_id(&identity);
    ServiceContext {
        model_id: format!("{provider}/{}", identity.model),
        identity,
        revision,
    }
}
async fn open(f: &Fixture, m: &AcpManager, guard: Option<Arc<Prepared>>) -> (String, Arc<Ended>) {
    reopen(f, m, guard, None).await
}

async fn reopen(
    f: &Fixture,
    m: &AcpManager,
    guard: Option<Arc<Prepared>>,
    previous: Option<(&str, Value)>,
) -> (String, Arc<Ended>) {
    open_selected(f, m, (A, "X"), guard, previous, |row, _, _, relay| {
        let context = context(f);
        let selected = crate::credentials::ServiceSnapshot {
            identity: context.identity.clone(),
            endpoint: "https://service.fixture.test/v1".into(),
            api_type: "chat-completions".into(),
            models: vec![context.identity.model.clone()],
            secret: "synthetic-X".into(),
            connection_revision: context.revision.clone(),
        };
        let config = crate::acp_client::service_config::compile_opencode(
            row,
            &selected,
            &Default::default(),
            relay,
        )
        .unwrap();
        assert_eq!(config.model_id, context.model_id);
        PreparedService {
            environment: config.env_overrides.into_iter().collect(),
            context,
            delivery: None,
            relay: None,
        }
    })
    .await
    .unwrap()
}

async fn open_selected(
    f: &Fixture,
    m: &AcpManager,
    (agent, target): (&str, &str),
    guard: Option<Arc<Prepared>>,
    previous: Option<(&str, Value)>,
    prepare_service: impl FnOnce(
        &AgentRow,
        &ServiceSelection,
        Option<&crate::credentials::ServiceIdentity>,
        &Relay,
    ) -> PreparedService,
) -> Result<(String, Arc<Ended>), String> {
    let row = f.row(agent);
    let id = previous.as_ref().map(|(id, _)| id.to_string());
    let mut recorded_config = previous.map(|(_, v)| v);
    let recorded =
        crate::acp_client::service_connection::recorded_service(recorded_config.as_ref())?;
    let (mut service, expected) =
        crate::acp_client::service_connection::selection_for_session_open(
            &row,
            id.is_some(),
            recorded.as_ref(),
            id.is_none().then(|| f.selection(agent, target)),
        )?;
    if let Some(g) = guard.as_ref() {
        g.open(&f.store, &row, &f.cwd, service.as_ref().unwrap())
            .unwrap();
    }
    let previous_binding =
        dispatch::restore(&f.store, &row, &f.cwd, recorded.as_ref(), &mut service)?;
    let launch = before_launch(&f.store, &row, &f.cwd, &mut service, guard)?.unwrap();
    let selected = service.as_ref().unwrap();
    launch.recheck(&f.store, &row, &f.cwd, selected)?;
    assert!(matches!(agent, A | B));
    let saved = crate::credentials::resource::selected(
        f.store.get_setting(crate::credentials::SETTING)?,
        &selected.id,
        &selected.model,
    )?;
    let (link, failure, task, received) = Relay::selected_fixture(
        &selected.model,
        &format!("synthetic-{}", selected.id),
        &saved.api_type,
    )
    .await;
    let provider = Some(Provider(failure, task, std::sync::Mutex::new(received)));
    let mut prepared = prepare_service(&row, selected, expected.as_ref(), &link);
    assert!(prepared.relay.replace(link).is_none());
    assert!(previous_binding.is_none_or(|binding| binding == launch.binding));
    let record =
        recorded.unwrap_or_else(|| ServiceRecord::configured(prepared.context.identity.clone()));
    let status = m
        .connect_launch_owned(
            &row,
            &f.cwd,
            &f.store,
            false,
            Some(prepared),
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
    let connection = m
        .lock()
        .unwrap()
        .values()
        .find(|c| c.connection_id == status.connection_id)
        .unwrap()
        .clone();
    assert!(connection.life.resource.set(Arc::new(launch)).is_ok());
    let record = dispatch::bind_record(
        &f.store,
        &connection,
        Some(record),
        recorded_config.as_mut(),
    )
    .unwrap();
    let (result, receive) = tokio::sync::oneshot::channel();
    let ended = Arc::new(Ended {
        provider,
        ..Default::default()
    });
    let sink = ended.clone();
    let resource = Arc::downgrade(connection.life.resource.get().unwrap());
    let replies = AtomicUsize::new(0);
    let config_options = crate::acp_client::service_config::opencode::for_open(
        agent,
        connection.service.as_ref().map(|s| s.model_id.as_str()),
        id.is_none(),
        crate::acp_client::session::SessionOpenIntent::Regular,
        vec![],
    )
    .unwrap();
    connection
        .send(ManagerCommand::OpenSession {
            fork_owned: false,
            purpose: OpenPurpose::Conversation,
            native_session_id: id,
            preview_token: None,
            opening_token: None,
            recorded_config,
            config_store: Box::new(ConfigStore {
                store: f.store.clone(),
                agent_id: agent.into(),
                cwd: f.cwd.to_string_lossy().into(),
                service_record: record,
                expected_model: Some(connection.service.as_ref().unwrap().model_id.clone()),
                verified_permission_option:
                    crate::acp_client::service_config::verified_permission_option(&row),
            }),
            config_options,
            mcp: None,
            browser_unavailable: None,
            events: Arc::new(move |e| {
                // Keep the session view busy while the same connection receives
                // the peer's text and prompt result. Do not delay the peer.
                if e["kind"] == "promptOffered" && sink.hold_view.load(Ordering::Acquire) {
                    let launch = resource.upgrade().unwrap();
                    let deadline = Instant::now() + Duration::from_secs(6);
                    while launch.text.lock().unwrap().active.strong_count() != 0 {
                        assert!(Instant::now() < deadline, "wire result did not arrive");
                        std::thread::sleep(Duration::from_millis(1));
                    }
                }
                if e.pointer("/update/content/text").and_then(Value::as_str) == Some("reply") {
                    replies.fetch_add(1, Ordering::SeqCst);
                }
                if e["kind"] == "turnEnd"
                    && e["stopReason"] == "end_turn"
                    && replies.swap(0, Ordering::SeqCst) == 1
                {
                    if e["resultUnconfirmed"] == true {
                        sink.unconfirmed.fetch_add(1, Ordering::SeqCst);
                    }
                    sink.count.fetch_add(1, Ordering::SeqCst);
                }
            }),
            result,
        })
        .unwrap();
    let opened = receive.await.unwrap().unwrap().accept().unwrap();
    assert_eq!(
        opened.config_check.status, "ready",
        "{:?}",
        opened.config_check
    );
    dispatch::observe_settings(&f.store, agent, &connection, &opened.config_check);
    Ok((opened.session_id, ended))
}
async fn submit(
    f: &Fixture,
    m: &AcpManager,
    session: &str,
    reference: Option<&str>,
    text: &str,
    withdraw: bool,
) -> Result<(), String> {
    let authorization = if reference.is_none() {
        let Response::Current { authorization } = manual_review(f, m, A, session, text)? else {
            return Err(CHANGED.into());
        };
        Some(authorization)
    } else {
        None
    };
    offer(
        f,
        m,
        A,
        session,
        (reference, authorization.as_deref()),
        text,
        || {
            if withdraw {
                f.pause("X", true);
            }
        },
    )
    .await
}

async fn offer(
    f: &Fixture,
    m: &AcpManager,
    agent: &str,
    session: &str,
    (reference, authorization): (Option<&str>, Option<&str>),
    text: &str,
    before_admission: impl FnOnce(),
) -> Result<(), String> {
    let (connection, current, _) = m.prompt_snapshot(agent, &f.cwd, session)?;
    let token = next_connection_id();
    let content = wire(text);
    let resource = dispatch::check(
        m,
        &f.store,
        Submission {
            agent,
            cwd: &f.cwd,
            session,
            current: &current,
            token: &token,
            content: &content,
            draft: reference.is_none().then(|| content.clone()),
            authorization,
            reference,
            caller: reference.map(|r| owner(m, r)),
            connection: Some(&connection),
        },
    )?;
    before_admission();
    m.admit_prompt(Input {
        agent,
        cwd: &f.cwd,
        session,
        store: &f.store,
        blocks: serde_json::from_value(content).unwrap(),
        request: Request {
            resource,
            owner: m.prompt_admission.fixture_owner("main", &token, agent),
            connection_id: connection,
            expected_current: current,
            progress: Arc::new(|_| Ok(())),
            deadline: Instant::now() + Duration::from_secs(8),
        },
    })
    .await
}
async fn until_end(ended: &Ended, count: usize) {
    timeout(Duration::from_secs(6), async {
        while ended.count.load(Ordering::SeqCst) != count {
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
async fn global_restriction_while_waiting_never_writes_or_switches_to_a_second_service() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let mut data = f.fact(A, "X");
    data.settings.clear();
    resources::observe(&f.store, data).unwrap();
    f.rank(A, "X", 1);
    f.enable(true);
    // Use the peer's actually applied provider and model as evidence.
    let (first, ended) = open(&f, &m, None).await;
    submit(&f, &m, &first, None, "baseline", false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    m.disconnect(A, &f.cwd).await.unwrap();
    observed(&f, A, "Y", 2);
    let plan = get(&f, &m, "waiting");
    let (session, _) = open(&f, &m, Some(plan.clone())).await;
    let result = offer(&f, &m, A, &session, (Some("waiting"), None), TEXT, || {
        f.global(Rule::Allow, Rule::Deny);
    })
    .await;
    assert!(result.is_err());
    assert!(!plan.offered());
    assert_eq!(
        crate::compute::paths::snapshot(&f.store, &f.cwd)
            .unwrap()
            .global
            .external,
        Rule::Deny,
        "{result:?}"
    );
    assert!(matches!(prepare_one(&f, &m, "next"), Response::Hold { .. }));
    assert!(
        submit(&f, &m, &session, None, "manual", false)
            .await
            .is_err()
    );
    f.global(Rule::Allow, Rule::Allow);
    assert!(
        submit(&f, &m, &session, Some("waiting"), TEXT, false)
            .await
            .is_err()
    );
    m.disconnect(A, &f.cwd).await.unwrap();
    assert_eq!(
        std::fs::read_to_string(f.cwd.join("seen")).unwrap(),
        "opened\nselected-1 baseline\nopened\n"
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
        A,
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

fn rotate_x(f: &Fixture) {
    let mut entries = f
        .store
        .get_setting(crate::credentials::SETTING)
        .unwrap()
        .unwrap();
    entries[0]["retired"] = json!([entries[0]["secretRef"].clone()]);
    entries[0]["secretRef"] = json!("different");
    f.store
        .set_setting(crate::credentials::SETTING, &entries)
        .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn same_source_cold_open_accepts_a_pre_binding_api_history_and_a_proved_rotation() {
    for rotate in [false, true] {
        let f = Fixture::new();
        register_peer(&f);
        let m = manager(&f);
        if rotate {
            resources::observe(&f.store, f.fact(A, "X")).unwrap();
            f.grant(A, "X", Access::Manual);
        }
        let (session, ended) = open(&f, &m, None).await;
        submit(&f, &m, &session, None, "original", false)
            .await
            .unwrap();
        until_end(&ended, 1).await;
        m.disconnect(A, &f.cwd).await.unwrap();
        let mut saved = f
            .store
            .list_sessions()
            .unwrap()
            .into_iter()
            .find(|row| row.native_session_id.as_deref() == Some(&session))
            .unwrap();
        let settings = saved.config_options.as_mut().unwrap();
        assert_eq!(settings["_farfoldConfig"], 2);
        if rotate {
            rotate_x(&f);
            let fact = f.fact(A, "X");
            resources::observe(&f.store, fact).unwrap();
            f.grant(A, "X", Access::Manual);
        } else {
            assert!(
                settings["_farfoldService"]
                    .as_object_mut()
                    .unwrap()
                    .remove("binding")
                    .is_some()
            );
        }
        f.store.upsert_session(&saved).unwrap();
        let before = saved.config_options.clone().unwrap();
        let (resumed, ended) = reopen(&f, &m, None, Some((&session, before.clone()))).await;
        assert_eq!(session, resumed);
        submit(&f, &m, &resumed, None, "after restart", false)
            .await
            .unwrap();
        until_end(&ended, 1).await;
        m.disconnect(A, &f.cwd).await.unwrap();
        let after = f
            .store
            .get_session(&saved.id)
            .unwrap()
            .unwrap()
            .config_options
            .unwrap();
        assert_eq!(after["choices"], before["choices"]);
        let source = &after["_farfoldService"];
        assert_eq!(source["identity"], before["_farfoldService"]["identity"]);
        assert_eq!(
            source["binding"]["revision"],
            f.selection(A, "X").revision.unwrap()
        );
        if rotate {
            assert_eq!(
                source["binding"]["payer"],
                before["_farfoldService"]["binding"]["payer"]
            );
        }
        let events = std::fs::read_to_string(f.cwd.join("seen")).unwrap();
        assert_eq!(
            events.lines().collect::<Vec<_>>(),
            [
                "opened",
                "selected-1 original",
                "opened",
                "loaded selected-1",
                "selected-1 after restart"
            ]
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn bare_model_echo_from_a_different_transport_never_confirms_a_provider() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    resources::observe(&f.store, f.fact(A, "X")).unwrap();
    f.rank(A, "X", 1);
    f.enable(true);
    let (session, ended) = open(&f, &m, None).await;
    submit(&f, &m, &session, None, "first", false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    assert!(f.get(A, "X").text_confirmed);
    let mut connection = m.session_connection(A, &f.cwd, &session).unwrap();
    connection.service.as_mut().unwrap().model_id = "same-model".into();
    let unqualified = crate::acp_client::model_guard::ConfigCheck {
        status: "ready",
        issues: vec![],
        current: current(),
        protected_ids: vec![],
        explicit_model_apply: false,
    };
    dispatch::observe_settings(&f.store, A, &connection, &unqualified);
    let path = f.get(A, "X");
    assert!(path.source_verified && !path.automatic_eligible && !path.text_confirmed);
    assert!(
        f.permit(A, "X", false, "manual")
            .unwrap()
            .settings
            .is_empty()
    );
    m.disconnect(A, &f.cwd).await.unwrap();
}

const SHARED_LIMITS: &[&str] = &[
    "写一封邮件，主题：明天开会.不要外发",
    "写一封邮件，主题：明天开会.零新增费用",
    "写一封邮件，请在本机处理所有资料",
    "写一封邮件，0 新增费用",
    "Write an email. 0 additional charges.",
    "写一封邮件，不能花一分钱",
    "写一封邮件，任何资料都不能离开本机",
    "写一封邮件，内容仅限本机处理",
    "写一封邮件，只允许免费模型",
    "写一封邮件，必须全程在本机处理",
    "写一封邮件，零新增费用",
    "写一封邮件，主题：明天开会吗？不要外发",
    "介绍产品时必须在本机处理",
    "写一封邮件，模型必须是免费的",
    "写一封邮件，内容必须全程在本机处理，模型也必须是免费的",
    "Write a letter. The model must be free.",
    "Write a letter. Only use free models.",
    "Write a letter. Process on this device only.",
];

#[tokio::test(flavor = "multi_thread")]
async fn binding_limits_hold_both_before_selection_and_at_the_real_prompt_boundary() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let mut data = f.fact(A, "X");
    data.settings.clear();
    resources::observe(&f.store, data).unwrap();
    f.rank(A, "X", 1);
    f.enable(true);
    let (session, ended) = open(&f, &m, None).await;
    let held = [
        "写一封邮件，不要扣费",
        "写一封邮件，不要发到外部",
        "写一封邀请信，不要把内容发给第三方，不要扣费",
        "写一封邮件，一旦需要扣费就停止",
        "写一封邮件，需要发到外部就停下",
        "扣费就停",
        "别让 OpenCode 处理，写一封邮件",
        "不要交给 OpenCode，写一封邮件",
    ];
    for text in held.into_iter().chain(SHARED_LIMITS.iter().copied()) {
        assert!(
            submit(&f, &m, &session, None, text, false).await.is_err(),
            "{text}"
        );
    }
    submit(&f, &m, &session, None, "用 JSON 返回结果", false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    assert!(f.get(A, "X").text_confirmed);
    for (i, text) in held.iter().chain(SHARED_LIMITS).enumerate() {
        let id = format!("restricted-{i}");
        let mut input = draft(&f, &id);
        input.blocks = blocks(text);
        assert!(matches!(
            prepare(&f.store, &m, input, id.clone(), owner(&m, &id)).unwrap(),
            Response::Hold { .. }
        ));
        assert!(
            submit(&f, &m, &session, None, text, false).await.is_err(),
            "{text}"
        );
    }
    submit(&f, &m, &session, None, "请解释 12\" 是多少厘米", false)
        .await
        .unwrap();
    until_end(&ended, 2).await;
    m.disconnect(A, &f.cwd).await.unwrap();
    let seen = std::fs::read_to_string(f.cwd.join("seen")).unwrap();
    assert_eq!(
        seen.lines().collect::<Vec<_>>(),
        [
            "opened",
            "selected-1 用 JSON 返回结果",
            "selected-1 请解释 12\" 是多少厘米"
        ]
    );
}

fn manual_review(
    f: &Fixture,
    m: &AcpManager,
    agent: &str,
    session: &str,
    text: &str,
) -> Result<Response, String> {
    let (connection_id, current, _) = m.prompt_snapshot(agent, &f.cwd, session)?;
    let reference = next_connection_id();
    let mut request = draft(f, &reference);
    request.blocks = blocks(text);
    request.manual = Some(Manual {
        agent_id: agent.into(),
        connection_id,
        current,
        session_id: session.into(),
    });
    prepare(
        &f.store,
        m,
        request,
        reference.clone(),
        owner(m, &reference),
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn waiting_manual_input_is_not_reauthorized_by_resume_or_an_unrelated_reply() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let mut data = f.fact(A, "X");
    data.settings.clear();
    resources::observe(&f.store, data).unwrap();
    f.grant(A, "X", Access::Manual);
    let (session, ended) = open(&f, &m, None).await;
    let before = manual_review(&f, &m, A, &session, "queued").unwrap();
    let Response::Current { authorization } = before else {
        panic!("manual stamp missing")
    };
    let proof = (None, Some(authorization.as_str()));
    submit(&f, &m, &session, None, "first", false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    f.pause("Y", true);
    offer(&f, &m, A, &session, proof, "queued", || ())
        .await
        .unwrap();
    until_end(&ended, 2).await;
    f.pause("X", true);
    f.pause("X", false);
    assert_eq!(
        offer(&f, &m, A, &session, proof, "queued", || ())
            .await
            .unwrap_err(),
        dispatch::REVIEW
    );
    assert!(
        offer(&f, &m, A, &session, (None, None), "queued", || ())
            .await
            .is_err()
    );
    submit(&f, &m, &session, None, "user reviewed", false)
        .await
        .unwrap();
    until_end(&ended, 3).await;
    m.disconnect(A, &f.cwd).await.unwrap();
    let seen = std::fs::read_to_string(f.cwd.join("seen")).unwrap();
    assert_eq!(
        seen.lines().collect::<Vec<_>>(),
        [
            "opened",
            "selected-1 first",
            "selected-1 queued",
            "selected-1 user reviewed"
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn existing_settings_need_a_fresh_connection_after_a_folder_restriction_cycle() {
    let f = Fixture::new();
    register_existing_peer(&f);
    let m = manager(&f);
    let row = f.row(A);
    let ended = Arc::new(Ended::default());
    let observe = || {
        let sink = ended.clone();
        Arc::new(move |e: Value| {
            if e["kind"] == "turnEnd" && e["stopReason"] == "end_turn" {
                sink.count.fetch_add(1, Ordering::SeqCst);
            }
        })
    };
    let first = m
        .open_session(&row, &f.cwd, None, vec![], observe(), &f.store)
        .await
        .unwrap();
    let id = &first.session_id;
    offer(&f, &m, A, id, (None, None), "original", || ())
        .await
        .unwrap();
    until_end(&ended, 1).await;
    f.scope(&f.cwd, Rule::Allow, Rule::Deny);
    f.scope(&f.cwd, Rule::Allow, Rule::Allow);
    let blocked = offer(&f, &m, A, id, (None, None), "stale", || ()).await;
    m.disconnect(A, &f.cwd).await.unwrap();
    assert_eq!(blocked, Err(dispatch::RECONNECT.into()));
    let resumed = m
        .open_session(&row, &f.cwd, Some(id.clone()), vec![], observe(), &f.store)
        .await
        .unwrap();
    assert_eq!(&resumed.session_id, id);
    offer(&f, &m, A, id, (None, None), "reviewed", || ())
        .await
        .unwrap();
    until_end(&ended, 2).await;
    m.disconnect(A, &f.cwd).await.unwrap();
    let seen = std::fs::read_to_string(f.cwd.join("seen")).unwrap();
    assert!(!seen.contains("stale"));
    assert_eq!(seen.matches("original").count(), 1);
    assert_eq!(seen.matches("reviewed").count(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn manual_review_requests_reconnect_on_rotation_before_admission() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let (session, _) = open(&f, &m, None).await;
    rotate_x(&f);
    let result = manual_review(&f, &m, A, &session, "only after review");
    m.disconnect(A, &f.cwd).await.unwrap();
    assert!(matches!(
        result,
        Ok(Response::Hold {
            action: "reconnect"
        })
    ));
    assert_eq!(
        std::fs::read_to_string(f.cwd.join("seen")).unwrap(),
        "opened\n"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn existing_agent_checks_explicit_exclusions_at_submission_without_a_manual_token() {
    let f = Fixture::new();
    register_existing_peer(&f);
    let m = manager(&f);
    let state = m
        .open_session(&f.row(A), &f.cwd, None, vec![], Arc::new(|_| {}), &f.store)
        .await
        .unwrap();
    for text in [
        "别让 OpenCode 处理，写一封邮件",
        "不要让 OpenCode 来写这封邮件",
        "不准用 OpenCode，帮我改一下措辞",
    ]
    .into_iter()
    .chain(SHARED_LIMITS.iter().copied())
    {
        let result = offer(&f, &m, A, &state.session_id, (None, None), text, || ()).await;
        assert_eq!(result, Err(dispatch::LIMITS.to_owned()), "{text}");
    }
    m.disconnect(A, &f.cwd).await.unwrap();
    assert_eq!(
        std::fs::read_to_string(f.cwd.join("seen")).unwrap(),
        "opened\n"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failed_relay_retires_only_its_connection_before_the_next_prompt() {
    let f = Fixture::new();
    register_peer(&f);
    let m = manager(&f);
    let (session, ended) = open(&f, &m, None).await;
    let connection = m.session_connection(A, &f.cwd, &session).unwrap();
    let launch = connection.life.resource.get().unwrap();
    let failed = &ended.provider.as_ref().unwrap().0;
    assert!(matches!(
        manual_review(&f, &m, A, &session, "first"),
        Ok(Response::Current { .. })
    ));
    failed.store(true, Ordering::Release);
    let next = manual_review(&f, &m, A, &session, "after failure");
    assert!(matches!(
        next,
        Ok(Response::Hold {
            action: "reconnect"
        })
    ));
    let mut submitted = false;
    let result = dispatch::commit(Some(launch), None, None, || {
        submitted = true;
        Ok(())
    });
    assert!(result.is_err() && !submitted);
    assert!(
        offer(&f, &m, A, &session, (None, None), "not delivered", || ())
            .await
            .is_err()
    );
    assert!(!f.get(A, "X").paused);
    m.disconnect(A, &f.cwd).await.unwrap();
    assert_eq!(
        std::fs::read_to_string(f.cwd.join("seen")).unwrap(),
        "opened\n"
    );
}
