//! A synthetic peer reports a background launch after the first prompt
//! already ended. Fence the second submission on both sides of admission.
use super::*;

const SHELL_PEER: &str = r#"
import json,sys,time,threading,pathlib
root=pathlib.Path.cwd()
sid="owned-shell"
output=threading.Lock()
def send(**packet):
 with output: print(json.dumps(dict(jsonrpc="2.0",**packet)),flush=True)
def update(tag,**fields):
 send(method="session/update",params=dict(sessionId=sid,update=dict(sessionUpdate=tag,**fields)))
def late():
 while not (root/"release-command").exists(): time.sleep(.005)
 fields={"kind":None} if (root/"null-kind").exists() else {}
 update("tool_call_update",toolCallId="cmd",status="completed",**fields,rawOutput={"metadata":{"status":"running","shellID":"cmd-owner"}})
 send(id=900,method="fixture/inbox_fence",params={})
for line in sys.stdin:
 m=json.loads(line)
 method=m.get("method")
 if method=="initialize":
  send(id=m["id"],result=dict(protocolVersion=1,agentCapabilities={},authMethods=[],agentInfo=dict(name="OpenCode",version="2.5.1")))
 elif method=="session/new": send(id=m["id"],result=dict(sessionId=sid))
 elif method=="session/prompt":
  first=not (root/"sent").exists()
  with (root/"sent").open("ab") as f: f.write(b"sent\n")
  if first:
   update("tool_call",toolCallId="cmd",title="Synthetic",kind="execute",status="in_progress")
   update("tool_call_update",toolCallId="cmd",status="completed")
  if not first and (root/"hold-second").exists():
   while not (root/"complete-second").exists(): time.sleep(.005)
  update("agent_message_chunk",content=dict(type="text",text="answer"))
  send(id=m["id"],result=dict(stopReason="end_turn"))
  if first: threading.Thread(target=late,daemon=True).start()
 elif method is None and m.get("id")==900:
  assert m["error"]["code"]==-32601
  ready=root/"ready"
  ready.write_text("prior-updates-dispatched")
  ready.replace(root/"routed")
"#;

async fn open(s: &mut Suite) -> Conversation {
    open_package(s, None).await
}
async fn open_package(s: &mut Suite, package: Option<(&str, bool)>) -> Conversation {
    let (root, source, code) = if package.is_some() {
        let parent = crate::managed_paths::prepare_agent_parent(&s.cwd, "opencode").unwrap();
        let root = parent.join("install-synthetic");
        std::fs::create_dir(&root).unwrap();
        (root, "registry", SHELL_PEER.replace("2.5.1", "2.7.0"))
    } else {
        (s.cwd.clone(), "discovered", SHELL_PEER.to_owned())
    };
    let command = crate::platform_tests::python_peer(&root, "opencode", &code);
    let row = AgentRow {
        id: "opencode".into(),
        name: "Fixture".into(),
        source: source.into(),
        command: command.to_string_lossy().into(),
        args: vec!["acp".into()],
        env: vec![],
        version: package.map(|(version, _)| version.into()),
        handshake: None,
        created_at: 0,
        updated_at: 0,
    };
    if let Some((_, record)) = package {
        if record {
            crate::installations::record(&s.store, &row, &root).unwrap();
        }
        assert!(!super::super::browser_capability::eligible(&row));
    }
    let mut c = s.open_row(row, s.cwd.join("routed")).await;
    s.manager
        .session_prompt(&c.agent, &s.cwd, &c.session, blocks(0).0)
        .await
        .unwrap();
    boundary(&mut c).await;
    ending(&mut c).await;
    c
}
async fn boundary(c: &mut Conversation) -> u64 {
    while let Some(v) = c.events.recv().await {
        assert_ne!(v["update"]["sessionUpdate"], "agent_message_chunk");
        assert_ne!(v["kind"], "turnEnd");
        if v["kind"] == "promptOffered" {
            assert_eq!(v["connectionId"], c.connection);
            assert_eq!(v["sessionId"], c.session);
            return v["promptReceiptId"].as_u64().unwrap();
        }
    }
    panic!("missing offer on the ordered event channel");
}
async fn ending(c: &mut Conversation) {
    while let Some(v) = c.events.recv().await {
        assert_ne!(
            v["kind"], "toolResultUnconfirmed",
            "unexpected early background result"
        );
        if v["kind"] == "turnEnd" {
            assert_eq!(v["stopReason"], "end_turn", "{v}");
            return;
        }
    }
    panic!("no ending");
}
async fn unconfirmed(c: &mut Conversation) {
    while let Some(v) = c.events.recv().await {
        if v["kind"] == "toolResultUnconfirmed" {
            assert_eq!(v["connectionId"], c.connection);
            assert_eq!(v["sessionId"], c.session);
            assert_eq!(v["background"], true);
            return;
        }
    }
    panic!("no owned receipt");
}
fn release(s: &Suite) {
    std::fs::write(s.cwd.join("release-command"), "now").unwrap();
}

async fn next(s: &Suite, c: &Conversation, request: Request) -> Result<(), String> {
    s.manager
        .admit_prompt(Input {
            agent: &c.agent,
            cwd: &s.cwd,
            session: &c.session,
            blocks: blocks(1).0,
            request,
            store: &s.store,
        })
        .await
}
fn refused(s: &Suite, mut progress: mpsc::UnboundedReceiver<Progress>, result: Result<(), String>) {
    assert_eq!(result, Err("FAILED: PROMPT_BACKGROUND_UNCONFIRMED".into()));
    while let Ok(event) = progress.try_recv() {
        assert_ne!(event.phase, Phase::Offered);
    }
    assert_eq!(
        std::fs::read_to_string(s.cwd.join("sent")).unwrap(),
        "sent\n"
    );
}
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn previous_background_launch_during_a_capacity_wait_prevents_the_next_offer() {
    checked(|s|Box::pin(async move{
    let mut c=open(s).await;
    let mut a=s.open(1,"agent-a","empty").await;
    let mut b=s.open(2,"agent-b","empty").await;
    for (index,other) in [(2,&mut a),(3,&mut b)]{
        let (content,digest)=blocks(index);
        s.manager.session_prompt(&other.agent,&s.cwd,&other.session,content).await.unwrap();
        start(other,&digest).await;
    }
    let (request,mut progress)=s.request(&c,"queued",Instant::now()+Duration::from_secs(20));
    let outcome={
        let pending=next(s,&c,request);
        tokio::pin!(pending);
        tokio::select!{_=waiting(&mut progress)=>{},_=&mut pending=>panic!("must be queued")}
        release(s);
        actor_fence(&c).await;
        s.manager.session_cancel(&a.agent,&s.cwd,&a.session).await.unwrap();
        terminal(&mut a).await;
        pending.await
    };
    unconfirmed(&mut c).await;
    s.manager.session_cancel(&b.agent,&s.cwd,&b.session).await.unwrap();
    terminal(&mut b).await;
    refused(s,progress,outcome);
 })).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn previous_background_launch_during_a_config_save_prevents_the_next_offer() {
    checked(|s|Box::pin(async move{
    let mut c=open(s).await;
    let (request,progress)=s.request(&c,"preparing",Instant::now()+Duration::from_secs(20));
    let life=&s.lives[0];
    assert_eq!(life.work.load(Ordering::SeqCst),0);
    let database=rusqlite::Connection::open(s.cwd.join("metadata.db")).unwrap();
    database.execute_batch("BEGIN IMMEDIATE").unwrap();
    let outcome={
        let pending=next(s,&c,request);
        tokio::pin!(pending);
        tokio::select!{
            _=async{while life.work.load(Ordering::SeqCst)==0{tokio::task::yield_now().await;}}=>{},
            value=&mut pending=>panic!("resolved before saving: {value:?}"),
        }
        release(s);
        actor_fence(&c).await;
        database.execute_batch("ROLLBACK").unwrap();
        pending.await
    };
    unconfirmed(&mut c).await;
    refused(s,progress,outcome);
 })).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn earlier_launch_does_not_withdraw_an_already_offered_second_prompt() {
    for receipt_first in [true, false] {
        checked(move |s| {
            Box::pin(async move {
                let mut c = open(s).await;
                if receipt_first {
                    std::fs::write(s.cwd.join("hold-second"), "hold").unwrap();
                }
                let (request, mut progress) =
                    s.request(&c, "offered", Instant::now() + Duration::from_secs(20));
                next(s, &c, request).await.unwrap();
                let ordered = boundary(&mut c).await;
                loop {
                    let p = progress.recv().await.unwrap();
                    assert_eq!(p.receipt_id, ordered);
                    if p.phase == Phase::Offered {
                        break;
                    }
                }
                // Exercise both legal orders without losing the earlier
                // receipt while reading events up to the other one.
                if receipt_first {
                    release(s);
                    unconfirmed(&mut c).await;
                    std::fs::write(s.cwd.join("complete-second"), "resume").unwrap();
                    ending(&mut c).await;
                } else {
                    ending(&mut c).await;
                    release(s);
                    unconfirmed(&mut c).await;
                }
                assert_eq!(
                    std::fs::read_to_string(s.cwd.join("sent")).unwrap(),
                    "sent\nsent\n"
                );
            })
        })
        .await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn managed_opencode_holds_new_input_only_for_matching_installation_and_runtime() {
    for (version, record, null_kind, expected) in [
        ("2.7.0", true, false, true),
        ("2.7.0", true, true, true),
        ("2.5.1", true, false, false),
        ("2.7.0", false, false, false),
    ] {
        checked(move |s| {
            Box::pin(async move {
                if null_kind {
                    std::fs::write(s.cwd.join("null-kind"), "").unwrap();
                }
                let mut c = open_package(s, Some((version, record))).await;
                release(s);
                actor_fence(&c).await;
                let (request, progress) =
                    s.request(&c, "later", Instant::now() + Duration::from_secs(20));
                let result = next(s, &c, request).await;
                if expected {
                    refused(s, progress, result);
                    unconfirmed(&mut c).await;
                } else {
                    result.unwrap();
                    boundary(&mut c).await;
                    ending(&mut c).await;
                    assert_eq!(
                        std::fs::read_to_string(s.cwd.join("sent")).unwrap(),
                        "sent\nsent\n"
                    );
                }
            })
        })
        .await;
    }
}
