//! Real owned pipes and the official ByteStreams; no installed Agent or user store.
use super::*;
use agent_client_protocol::{AcpAgentConfig, ConnectionTo, UntypedMessage};
use serde_json::{Value, json};

fn records(path: &Path) -> Vec<Value> {
    std::fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter_map(|entry| std::fs::read_to_string(entry.path()).ok())
        .flat_map(|text| {
            text.lines()
                .filter_map(|line| serde_json::from_str::<Value>(line).ok())
                .collect::<Vec<_>>()
        })
        .collect()
}

async fn final_io(logs: &Path) -> Value {
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if let Some(value) = records(logs)
                .into_iter()
                .rev()
                .find_map(|value| value.get("transportIo").cloned())
            {
                return value;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("parent pipe observations must survive cancellation and cleanup")
}

#[tokio::test]
async fn private_sdk_input_arrives_before_acp_and_is_outside_the_diagnostics() {
    use crate::acp_client::{
        copilot_sdk::launch::PrivateInput, service_config::copilot_sdk_route::TextInference,
        service_connection::ServiceContext,
    };
    use crate::credentials::{ServiceIdentity, ServiceSnapshot, selected_service_revision};

    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let logs = cwd.join("logs");
    let diagnostics = Diagnostics::open(&logs, "private-sdk-fixture");
    let control = ProcessControl::new(diagnostics.clone());
    let life = ConnectionLife::new();
    let ingress = life.ingress.clone();
    let identity = ServiceIdentity {
        id: "fixture".into(),
        fingerprint: "owned".into(),
        model: "fixture-model".into(),
    };
    let context = ServiceContext {
        model_id: identity.model.clone(),
        revision: selected_service_revision(&identity, "fixture-revision"),
        identity: identity.clone(),
    };
    let inference = TextInference::from_snapshot(
        &context,
        ServiceSnapshot {
            identity,
            endpoint: "https://example.test/v1".into(),
            api_type: "chat-completions".into(),
            models: vec![context.model_id.clone()],
            secret: "PRIVATE_PIPE_CANARY".into(),
            connection_revision: "fixture-revision".into(),
        },
    )
    .unwrap();
    let command = "import json,os,sys\np=sys.stdin.buffer\na=json.loads(p.read(int.from_bytes(p.read(4),'big')))\nassert a['directory']==os.getcwd() and a['inference']['providers'][0]['apiKey']=='PRIVATE_PIPE_CANARY'\nb=p.readline()\nr=json.loads(b)\nassert r['method']=='initialize'\nprint(json.dumps({'jsonrpc':'2.0','id':r['id'],'result':{'protocolVersion':1,'count':len(b)}}),flush=True)\np.read()\n";
    let script = cwd.join("synthetic_private_sdk.py");
    std::fs::write(&script, command).unwrap();
    let transport = ProcessTransport {
        private_startup: Some(PrivateInput::new(&cwd, &inference).unwrap()),
        agent: AcpAgent::new(
            AcpAgentConfig::new("/usr/bin/python3").args([script.to_string_lossy().into_owned()]),
        ),
        control: control.clone(),
        life,
        data_dir: cwd.clone(),
        agent_id: "private-sdk-fixture".into(),
        cwd: cwd.to_string_lossy().into_owned(),
        diagnostics,
    };
    let (received, receipt) = tokio::sync::oneshot::channel();
    tokio::time::timeout(
        Duration::from_secs(3),
        ingress.observe(Client.builder().name("fixture").connect_with(
            transport,
            move |cx: ConnectionTo<Agent>| async move {
                let response: Value = cx
                    .send_request(UntypedMessage::new(
                        "initialize",
                        json!({"protocolVersion":1}),
                    )?)
                    .block_task()
                    .await?;
                let _ = received.send(response);
                Ok(())
            },
        )),
    )
    .await
    .unwrap()
    .unwrap();
    let receipt = receipt.await.unwrap();
    assert_eq!(receipt["protocolVersion"], 1);
    tokio::time::timeout(Duration::from_secs(5), control.closed())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(final_io(&logs).await["stdin"]["bytes"], receipt["count"]);
    assert!(
        records(&logs)
            .iter()
            .all(|record| !record.to_string().contains("PRIVATE_PIPE_CANARY"))
    );
}

async fn witness(source: &str, closed_input: bool) -> (tempfile::TempDir, Value, Vec<Value>) {
    let root = tempfile::tempdir().unwrap();
    let script = root.path().join("synthetic_peer.py");
    let marker = root.path().join("ready");
    let logs = root.path().join("logs");
    std::fs::write(&script, source).unwrap();
    let diagnostics = Diagnostics::open(&logs, "pipe-diagnostic-fixture");
    let control = ProcessControl::new(diagnostics.clone());
    let life = ConnectionLife::new();
    let ingress = life.ingress.clone();
    let transport = ProcessTransport {
        private_startup: None,
        agent: AcpAgent::new(AcpAgentConfig::new("/usr/bin/python3").args([
            "-u".to_owned(),
            script.to_string_lossy().into_owned(),
            marker.to_string_lossy().into_owned(),
        ])),
        control: control.clone(),
        life,
        data_dir: root.path().to_owned(),
        agent_id: "pipe-diagnostic-fixture".into(),
        cwd: root.path().to_string_lossy().into_owned(),
        diagnostics: diagnostics.clone(),
    };
    let request_diagnostics = diagnostics.clone();
    // The peer must close stdin or emit its partial line before the write
    // observation starts. Interpreter startup is not part of that window.
    let (begin, ready) = tokio::sync::oneshot::channel();
    let exchange = ingress.observe(Client.builder().name("fixture").connect_with(
        transport,
        move |cx: ConnectionTo<Agent>| async move {
            while !marker.exists() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            request_diagnostics.phase(Phase::Initialize);
            let message = UntypedMessage::new("initialize", json!({"protocolVersion":1}))?;
            begin.send(tokio::time::Instant::now()).unwrap();
            let _: Value = cx.send_request(message).block_task().await?;
            Ok(())
        },
    ));
    let deadline = async {
        let start = tokio::time::timeout(Duration::from_secs(3), ready)
            .await
            .expect("controlled peer ready")
            .expect("controlled peer disconnected before initialize");
        tokio::time::sleep_until(start + Duration::from_millis(500)).await;
    };
    let result = tokio::select! {
        biased;
        result = exchange => Ok(result),
        () = deadline => Err(()),
    };
    if closed_input {
        assert!(
            matches!(result, Ok(Err(_))),
            "broken input must stay an error"
        );
    } else {
        assert!(
            result.is_err(),
            "partial JSON cannot become an initialize reply"
        );
    }
    control.stop();
    tokio::time::timeout(Duration::from_secs(5), control.closed())
        .await
        .unwrap()
        .unwrap();
    let all = records(&logs);
    assert!(!all.iter().any(|record| record["dir"] == "in"));
    assert!(
        all.iter()
            .any(|record| record["dir"] == "out" && record["event"] == "initialize")
    );
    assert!(
        all.iter()
            .all(|record| !record.to_string().contains("PRIVATE_PIPE_CANARY")),
        "no payload or raw error text in diagnostics"
    );
    let io = final_io(&logs).await;
    (root, io, all)
}

#[tokio::test]
async fn partial_stdout_has_pipe_bytes_with_zero_decoded_incoming_records() {
    let (_root, io, all) = witness(
        "import os,sys,time\nos.write(1,b'{\"PRIVATE_PIPE_CANARY\":')\nopen(sys.argv[1],'w').write('ready')\ntime.sleep(10)\n",
        false,
    )
    .await;
    assert!(!all.iter().any(|record| record["dir"] == "in"));
    assert!(
        all.iter()
            .any(|record| record["dir"] == "out" && record["event"] == "initialize")
    );
    assert_eq!(io["completion"], "parent_wrappers_dropped");
    assert_eq!(io["stdout"]["bytes"], 23);
    assert!(io["stdin"]["bytes"].as_u64().unwrap() > 0);
}

#[tokio::test]
async fn outgoing_bridge_event_does_not_prove_a_successful_pipe_write() {
    let (_root, io, all) = witness(
        "import os,sys,time\nos.close(0)\nopen(sys.argv[1],'w').write('ready')\ntime.sleep(10)\n",
        true,
    )
    .await;
    assert!(
        all.iter()
            .any(|record| record["dir"] == "out" && record["event"] == "initialize")
    );
    assert_eq!(io["stdin"]["bytes"], 0);
    assert!(io["stdin"]["errorCount"].as_u64().unwrap() > 0);
    assert_eq!(io["stdin"]["firstError"]["operation"], "write");
    assert_eq!(io["stdin"]["firstError"]["kind"], "broken_pipe");
}
