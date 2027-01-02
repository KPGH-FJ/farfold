//! A private stdio child, a same-image grandchild and an unrelated caller use
//! exactly the same temporary credential. Only the pinned worker may spend.
use super::*;
use crate::acp_client::{
    handshake::Handshake, process::ProcessControl, startup_diagnostics::Diagnostics,
};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

const SAMPLE: &str = r#"
import http.client,json,os,sys,subprocess
data=json.loads(sys.stdin.readline())
def post(proof="current"):
 conn=http.client.HTTPConnection('127.0.0.1',data['port'],timeout=10)
 headers={'Content-Type':'application/json','Authorization':'Bearer '+data['token']}
 if proof!='missing':
  headers['x-farfold-foreground']=data['proof'] if proof=='current' else 'stale'
 conn.request('POST','/v1/chat/completions',json.dumps(data['body']),headers)
 r=conn.getresponse()
 r.read()
 conn.close()
 print(r.status,flush=True)
if sys.argv[1]=='other':
 post()
 sys.exit()
if sys.argv[1]=='root':
 child=subprocess.Popen([sys.executable,'serve','--stdio','--port','0'],stdin=subprocess.PIPE,text=True,start_new_session=os.name!='nt')
 child.stdin.write(json.dumps(data)+'\n')
 child.stdin.flush()
 for line in sys.stdin:
  if line.strip()=='parent':
   post()
  else:
   child.stdin.write(line)
   child.stdin.flush()
 child.stdin.close()
 sys.exit(child.wait(timeout=10))
print('ready',flush=True)
for line in sys.stdin:
 if line.strip()=='next':
  data['body']['model']='second-model'
  post()
 elif line.strip() in ('missing','stale'):
  post(line.strip())
 elif line.strip()=='child':
  subprocess.run([sys.executable,'-I',__file__,'other'],input=json.dumps(data),text=True,check=True,timeout=10)
 else:
  post()
"#;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn exact_owning_socket_required_even_with_the_token_and_the_same_executable() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("serve");
    std::fs::write(&path, SAMPLE).unwrap();
    use crate::{
        compute::resources,
        credentials::{SETTING, ServiceSelection},
    };
    let (upstream,mut received,worker)=mocked_upstream(|request|{
        assert_eq!(request.headers[AUTHORIZATION],format!("Bearer {KEY}"));
        assert_eq!(request.path,"/selected/chat/completions");
        assert!(!request.headers.contains_key("x-farfold-foreground"));
        let body: Value=serde_json::from_slice(&request.body).unwrap();
        assert_eq!(body["messages"][0]["content"],"synthetic prompt");
        json_response(StatusCode::OK, json!({"model":body["model"],"choices":[{"message":{"content":"reply"},"finish_reason":"stop"}]}))
    }).await;
    let relay = start_for_fixture(&upstream).await;
    let owner = Relay::require_opencode(Some(&relay)).unwrap();
    let f = resources::tests::Fixture::new();
    let mut items = f.store.get_setting(SETTING).unwrap().unwrap();
    items[0]["models"] = json!([MODEL, "second-model"]);
    f.store.set_setting(SETTING, &items).unwrap();
    let revision = f.get("opencode", "X").service_revision;
    let gate = relay.observe_denial(&f.store, "X", &revision).unwrap();
    let begin = |model: &str, id: &str| {
        let selected = ServiceSelection {
            id: "X".into(),
            revision: Some(revision.clone()),
            model: model.into(),
        };
        let permit =
            resources::authorize(&f.store, &f.row("opencode"), &selected, &f.cwd, false, id)
                .unwrap();
        let (identity, launch) = f.launch("X");
        resources::with_permit(&f.store, &permit, &identity, &launch, || Ok::<_, ()>(()))
            .unwrap()
            .unwrap()
            .unwrap();
        gate.start(&permit).unwrap()
    };
    let turn = begin(MODEL, "first");
    let mut command = Command::new(crate::platform_tests::python());
    command
        .arg("-I")
        .arg(path)
        .arg("root")
        .current_dir(temp.path());
    let pending = crate::process_platform::prepare_command(&mut command).unwrap();
    let mut root = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let _group = pending
        .attach_or_reap(Some(root.id()), || {
            let _ = root.kill();
            matches!(root.try_wait(), Ok(Some(_)))
        })
        .unwrap();
    let mut input = root.stdin.take().unwrap();
    let mut output = BufReader::new(root.stdout.take().unwrap()).lines();
    writeln!(
        input,
        "{}",
        json!({"port":relay.port(),"token":relay.token(),"proof":owner.foreground.marker(),"body":prompt(MODEL,false)})
    )
    .unwrap();
    assert_eq!(output.next().unwrap().unwrap(), "ready");
    let mut ask = |who: &str| {
        writeln!(input, "{who}").unwrap();
        output.next().unwrap().unwrap().parse::<u16>().unwrap()
    };
    assert_eq!(ask("worker"), 403);
    let control = ProcessControl::new(Diagnostics::open(temp.path(), "owned-client"));
    control.pid.store(root.id(), Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    let image = {
        use crate::acp_client::browser_process::Identity;
        assert!(
            control
                .identity
                .set(Identity::capture(root.id()).unwrap())
                .is_ok()
        );
        crate::supervisor::pid_exe_path(root.id()).unwrap()
    };
    #[cfg(windows)]
    let image = std::path::PathBuf::from(crate::platform_tests::python());
    let hello=Handshake::decode(json!({"protocolVersion":1,"agentCapabilities":{},"authMethods":[],"agentInfo":{"name":"OpenCode","version":"2.7.0"}})).unwrap();
    assert!(owner.bind(&control, image.to_str().unwrap(), &hello).await);
    assert_eq!(
        post(&relay, &prompt(MODEL, false))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(ask("parent"), 403);
    assert_eq!(ask("child"), 403);
    // A registered worker with the correct token must still demonstrate
    // that its guard was installed for this connection and this request.
    assert_eq!(ask("missing"), 400);
    assert_eq!(ask("stale"), 400);
    assert!(received.try_recv().is_err());
    assert_eq!(ask("worker"), 200);
    assert_eq!(
        serde_json::from_slice::<Value>(&received.try_recv().unwrap().body).unwrap()["model"],
        MODEL
    );
    assert!(turn.finish());
    let next = begin("second-model", "second");
    assert!((400..500).contains(&ask("worker")));
    assert!(received.try_recv().is_err());
    assert_eq!(ask("next"), 200);
    assert_eq!(
        serde_json::from_slice::<Value>(&received.try_recv().unwrap().body).unwrap()["model"],
        "second-model"
    );
    assert!(next.finish());
    let turn = begin("second-model", "stopped");
    gate.stop();
    assert_eq!(ask("worker"), 403);
    assert!(!turn.finish());
    assert!(received.try_recv().is_err());
    drop(input);
    assert!(root.wait().unwrap().success());
    worker.abort();
}

#[tokio::test]
async fn a_cancelled_or_unconfirmed_opencode_turn_cannot_borrow_the_next_grant() {
    for outcome in ["cancelled", "incomplete", "dropped"] {
        let (relay, mut seen, worker) = Relay::local_provider(MODEL, KEY).await;
        Relay::require_opencode(Some(&relay)).unwrap();
        let (turn, f, gate) = overlap::activate(&relay, "X");
        match outcome {
            "cancelled" => {
                gate.stop();
                assert!(!turn.finish());
            }
            "incomplete" => assert!(!turn.finish()),
            _ => drop(turn),
        }
        let next = f.permit("opencode", "X", false, "next").unwrap();
        assert!(gate.start(&next).is_none(), "{outcome}");
        assert!(gate.failed());
        assert!(seen.try_recv().is_err());
        worker.abort();
    }
}
