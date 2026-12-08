//! An OS-reaped peer can still have a final original frame in its stdout pipe.
use super::*;
use agent_client_protocol::{Channel, RawJsonRpcMessage, TransportFrame};
use futures_lite::{StreamExt, io::sink};
use std::{fs::File, os::fd::OwnedFd, process::Stdio};

async fn verify_tail(hold_writer: bool) {
    let (reader, writer) = std::io::pipe().unwrap();
    let reader = async_io::Async::new(File::from(OwnedFd::from(reader))).unwrap();
    let logs = tempfile::tempdir().unwrap();
    let diagnostics = Diagnostics::open(logs.path(), "tail-test");
    let control = ProcessControl::new(diagnostics.clone());
    let status = std::process::Command::new("/usr/bin/printf")
        .args([
            "%s\n",
            r#"{"jsonrpc":"2.0","method":"tail/original","params":{"marker":"last"}}"#,
        ])
        .stdout(Stdio::from(writer.try_clone().unwrap()))
        .status()
        .unwrap();
    assert!(status.success());
    let _other_writer = hold_writer.then_some(writer);
    control.started.store(true, Ordering::SeqCst);
    control.complete_process(
        process_completion(&Some(Ok(status)), false).unwrap(),
        Ok(()),
    );

    let (client, mut peer) = Channel::duplex();
    let probe = super::super::ingress_permit::ConsumerProbe::default();
    let budget = super::super::transient_pressure::Budget::new(100, 1);
    let pressure = budget.hold(1);
    let bridge = super::super::process_bridge::run(
        sink(),
        reader,
        client,
        probe.clone(),
        budget,
        diagnostics,
        control,
    );
    // Existing backpressure prevents the transport from reading on its first
    // poll. Only after the OS completion is observable does the reader wake.
    let consumer = probe.observe(async move {
        tokio::time::sleep(Duration::from_millis(10)).await;
        drop(pressure);
        let mut seen = vec![];
        while let Some(frame) = peer.rx.next().await {
            if let TransportFrame::Single(RawJsonRpcMessage::Notification(message)) = frame {
                seen.push(message.method.to_string());
            }
        }
        seen
    });
    let (result, seen) = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(bridge, consumer)
    })
    .await
    .expect("stdout retirement must be bounded despite a surviving writer");
    assert_eq!(seen, ["tail/original"]);
    if hold_writer {
        let error = result.expect_err("a surviving writer precludes verified EOF");
        assert!(format!("{error:?}").contains("输出"), "{error:?}");
    } else {
        result.unwrap();
    }
}

#[tokio::test]
async fn owned_exit_preserves_last_original_stdout_frame() {
    verify_tail(false).await
}

#[tokio::test]
async fn surviving_stdout_writer_preserves_frame_without_claiming_eof() {
    verify_tail(true).await
}

#[tokio::test]
async fn official_connection_dispatches_reaped_peers_final_response() {
    use agent_client_protocol::{AcpAgentConfig, ConnectionTo, UntypedMessage};
    use serde_json::{Value, json};
    let directory = tempfile::tempdir().unwrap();
    let ready = directory.path().join("response-written");
    let diagnostics = Diagnostics::open(&directory.path().join("logs"), "tail-dispatch-test");
    let control = ProcessControl::new(diagnostics.clone());
    let life = ConnectionLife::new();
    let ingress = life.ingress.clone();
    let hold = life.routes.unclaimed_budget().hold(4 * 1024 * 1024);
    let script = concat!(
        "import json,sys,pathlib\n",
        "request=json.loads(sys.stdin.readline())\n",
        "print(json.dumps({'jsonrpc':'2.0','id':request['id'],'result':{'marker':'last'}}),flush=True)\n",
        "pathlib.Path(sys.argv[1]).touch()\n",
    );
    let transport = ProcessTransport {
        agent: AcpAgent::new(AcpAgentConfig::new("/usr/bin/python3").args([
            "-c".to_owned(),
            script.to_owned(),
            ready.to_string_lossy().into_owned(),
        ])),
        control: control.clone(),
        life,
        data_dir: directory.path().into(),
        agent_id: "tail-dispatch-test".into(),
        cwd: directory.path().to_string_lossy().into_owned(),
        diagnostics,
        private_startup: None,
    };
    let (sent, received) = tokio::sync::oneshot::channel();
    let connection = ingress.observe(Client.builder().name("tail-test").connect_with(
        transport,
        move |cx: ConnectionTo<Agent>| async move {
            let cmd = UntypedMessage::new("tail/test", json!({}))?;
            let response: Value = cx.send_request(cmd).block_task().await?;
            let _ = sent.send(response);
            Ok(())
        },
    ));
    let resume_after_exit = async {
        while !ready.exists() {
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        control.closed().await.unwrap();
        drop(hold);
    };
    tokio::time::timeout(Duration::from_secs(4), async {
        let (result, ()) = tokio::join!(connection, resume_after_exit);
        result.unwrap();
        assert_eq!(received.await.unwrap(), json!({"marker":"last"}));
    })
    .await
    .expect("SDK must dispatch the final original result");
}

#[tokio::test]
async fn read_failure_before_process_exit_marks_the_output_incomplete() {
    let root = tempfile::tempdir().unwrap();
    let diagnostics = Diagnostics::open(root.path(), "tail-test");
    let control = ProcessControl::new(diagnostics.clone());
    control.started.store(true, Ordering::SeqCst);
    let (client, _peer) = Channel::duplex();
    let result = super::super::process_bridge::run(
        sink(),
        futures_lite::io::Cursor::new([0xff, b'\n']),
        client,
        Default::default(),
        super::super::transient_pressure::Budget::independent(),
        diagnostics,
        control.clone(),
    )
    .await;
    assert!(result.is_err(), "retain the SDK's original UTF-8 error");
    assert!(control.stdout_incomplete());
}
