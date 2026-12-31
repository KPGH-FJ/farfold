//! Two managed formats sharing one synthetic team. Confirm the provider
//! on the actual ACP connection, use the existing relay against loopback,
//! and verify that choosing one candidate never starts the other program.
use super::*;
use crate::{
    acp_client::service_config::{
        goose::{self, AGENT_ID as G},
        goose_relay::Relay,
    },
    compute::source::tests::team::verify,
};

const SCRIPT: &str = r#"
import http.client, os, urllib.parse
assert sys.argv[1:]==["acp"]
env=os.environ
assert env["GOOSE_PROVIDER"]=="openai"
model=env["GOOSE_MODEL"]
assert model=="grok-4.3"
url=urllib.parse.urlsplit(env["OPENAI_BASE_URL"])
assert env["OPENAI_HOST"]==env["OPENAI_BASE_URL"]
assert url.scheme=="http" and url.hostname=="127.0.0.1" and url.path=="/v1"
assert env["OPENAI_BASE_PATH"]=="chat/completions"
assert not any(value=="synthetic-X" for value in env.values())
record("start G")
sid="G-"+str(len(Path("seen").read_text(encoding="utf-8").splitlines()))
def option(name,value):
 return {"id":name,"name":name,"type":"select","currentValue":value,
         "options":[{"value":value,"name":value}]}
config=[option("provider","openai"),dict(option("model",model),category="model")]
for line in sys.stdin:
 m=json.loads(line)
 method=m.get("method")
 if method=="initialize":
  respond(m,{"protocolVersion":1,"agentInfo":{"name":"goose","version":"1.64.0"},"agentCapabilities":{},"authMethods":[]})
 elif method=="_goose/unstable/providers/list":
  assert m["params"]["providerIds"]==["openai"]
  record("check provider")
  respond(m,{"entries":[{"providerId":"openai","providerType":"Builtin","acp":False}]})
 elif method=="session/new":
  respond(m,{"sessionId":sid,"configOptions":config})
 elif method=="session/prompt":
  params=m["params"]
  assert params["sessionId"]==sid
  text=params["prompt"][0]["text"]
  record(sid+" "+text)
  if Path("unverified-reply").exists():
   reply="reply"
  else:
   local=http.client.HTTPConnection(url.hostname,url.port,timeout=4)
   body=json.dumps({"model":model,"messages":[{"role":"user","content":text}]})
   local.request("POST",url.path+"/chat/completions",body,
     {"Content-Type":"application/json","Authorization":"Bearer "+env["OPENAI_API_KEY"]})
   response=local.getresponse()
   assert response.status==200
   reply=json.load(response)["choices"][0]["message"]["content"]
   local.close()
  emit({"method":"session/update","params":{"sessionId":sid,"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":reply}}}})
  respond(m,{"stopReason":"end_turn"})
"#;

async fn send(
    f: &Fixture,
    m: &AcpManager,
    vault: &TestVault,
    agent: &str,
    request: Option<(&str, Arc<Prepared>)>,
) -> String {
    let unverified = f.cwd.join("unverified-reply").exists();
    let mut provider = None;
    let (reference, guard) = request.unzip();
    let (session, ended) = if agent == G {
        let (relay, received, worker) = Relay::local_provider("grok-4.3", "synthetic-X").await;
        provider = Some((received, worker));
        open_selected(f, m, (G, "X"), guard, None, |_, choice, expected, _| {
            let snapshot = vault.snapshot(&f.store, choice, expected);
            let model = snapshot.identity.model.clone();
            assert_eq!(snapshot.api_type, "chat-completions");
            assert_eq!(snapshot.endpoint, "https://api.grok.com/v1");
            assert_eq!(model, "grok-4.3");
            assert_eq!(snapshot.secret, "synthetic-X");
            let revision =
                selected_service_revision(&snapshot.identity, &snapshot.connection_revision);
            let mut environment = Default::default();
            goose::prepare_environment(&mut environment, &relay, &model).unwrap();
            PreparedService {
                environment,
                delivery: None,
                relay: Some(relay),
                context: ServiceContext {
                    identity: snapshot.identity,
                    revision,
                    model_id: model,
                },
            }
        })
        .await
        .unwrap()
    } else {
        connect_guarded(f, m, vault, (A, "X"), None, guard)
            .await
            .unwrap()
    };
    let stamp = reference
        .is_none()
        .then(|| review(f, m, agent, &session, TEXT));
    offer(
        f,
        m,
        agent,
        &session,
        (reference, stamp.as_deref()),
        TEXT,
        || (),
    )
    .await
    .unwrap();
    until_end(&ended, 1).await;
    assert_eq!(
        ended.unconfirmed.load(Ordering::SeqCst),
        usize::from(unverified)
    );
    assert_eq!(f.get(agent, "X").text_confirmed, !unverified);
    m.disconnect(agent, &f.cwd).await.unwrap();
    if let Some((mut received, worker)) = provider {
        if !unverified {
            assert_eq!(received.try_recv().unwrap(), TEXT);
        }
        assert!(received.try_recv().is_err());
        worker.abort();
        let _ = worker.await;
    }
    let start = if agent == G {
        "start G\ncheck provider"
    } else {
        "start A"
    };
    format!("{start}\n{session} {TEXT}\n")
}

#[tokio::test(flavor = "multi_thread")]
async fn one_saved_team_selects_between_two_verified_agents_and_only_starts_the_winner() {
    let f = Fixture::new();
    f.add_goose(&format!("{HEADER}{SCRIPT}"));
    register(&f, A, "A", CONFIGURED);
    let mut pool = f
        .store
        .get_setting(crate::credentials::SETTING)
        .unwrap()
        .unwrap();
    let selected = &mut pool[0];
    selected["apiType"] = json!("chat-completions");
    selected["endpoint"] = json!("https://api.grok.com/v1");
    selected["models"] = json!(["grok-4.3"]);
    f.store
        .set_setting(crate::credentials::SETTING, &pool)
        .unwrap();
    verify(&f.store, &f.cwd, "X", 1);
    assert_eq!(f.get(A, "X").source_id, f.get(G, "X").source_id);
    let m = manager(&f);
    let vault = TestVault::default();
    let seen = || std::fs::read_to_string(f.cwd.join("seen")).unwrap();
    let mut expected = String::new();
    for agent in [A, G] {
        f.grant(agent, "X", Access::Manual);
        expected += &send(&f, &m, &vault, agent, None).await;
        assert_eq!(seen(), expected);
    }
    f.enable(true);
    f.rank(A, "X", 2);
    f.rank(G, "X", 1);
    for (i, agent) in [G, A].into_iter().enumerate() {
        assert!(f.get(A, "X").automatic_eligible && f.get(G, "X").automatic_eligible);
        let reference = format!("winner-{i}");
        let choice = get(&f, &m, &reference);
        assert_eq!((&*choice.agent, &*choice.service.id), (agent, "X"));
        assert_eq!(seen(), expected);
        assert_eq!(vault.reads.borrow().len(), 2 + i);
        expected += &send(&f, &m, &vault, agent, Some((&reference, choice.clone()))).await;
        assert!(choice.offered());
        assert_eq!(seen(), expected);
        assert_eq!(vault.reads.borrow().len(), 3 + i);
        if i == 0 {
            f.rank(G, "X", 3);
        }
    }
    // Even the same polished ACP answer and end_turn cannot settle the
    // queue when this turn never reached the selected service.
    std::fs::write(f.cwd.join("unverified-reply"), "").unwrap();
    expected += &send(&f, &m, &vault, G, None).await;
    assert_eq!(seen(), expected);
}
