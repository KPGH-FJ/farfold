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
def post():
 conn=http.client.HTTPConnection('127.0.0.1',data['port'],timeout=10)
 conn.request('POST','/v1/chat/completions',json.dumps(data['body']),
    {'Content-Type':'application/json','Authorization':'Bearer '+data['token']})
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
 if line.strip()=='child':
  subprocess.run([sys.executable,'-I',__file__,'other'],input=json.dumps(data),text=True,check=True,timeout=10)
 else:
  post()
"#;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn exact_owning_socket_required_even_with_the_token_and_the_same_executable() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("serve");
    std::fs::write(&path, SAMPLE).unwrap();
    let (relay, mut received, worker) = Relay::local_provider(MODEL, KEY).await;
    let owner = Relay::require_opencode(Some(&relay)).unwrap();
    let (turn, _f, gate) = overlap::activate(&relay, "Y");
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
        json!({"port":relay.port(),"token":relay.token(),"body":prompt(MODEL,false)})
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
    assert!(received.try_recv().is_err());
    assert_eq!(ask("worker"), 200);
    assert_eq!(received.try_recv().unwrap(), "synthetic prompt");
    gate.stop();
    assert_eq!(ask("worker"), 403);
    assert!(!turn.finish());
    assert!(received.try_recv().is_err());
    drop(input);
    assert!(root.wait().unwrap().success());
    worker.abort();
}
