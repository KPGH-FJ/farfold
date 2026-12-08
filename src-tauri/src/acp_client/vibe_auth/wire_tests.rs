//! The real Vibe connection path with the official ACP transport and local replies.
use super::{CANCELLED_BEFORE_COMPLETE, COMPLETION_UNCONFIRMED, ConfirmPublicSignIn, METHOD, run};
use crate::acp_client::{
    elicitation::ConnectionElicitations, lifecycle::ConnectionLife, operations::Operation,
};
use agent_client_protocol::{Channel, Client, TransportFrame};
use futures_lite::StreamExt;
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::sync::oneshot;

const ATTEMPT_ID: &str = "controlled-browser-attempt";
const SIGN_IN_URL: &str = "https://console.mistral.ai/vibe/sign-in/controlled-browser-attempt";

#[derive(Clone, Copy)]
enum CancelAt {
    StartReplyPending,
    BrowserOpen,
    CompleteReplyPending,
    CompleteConnectionLost,
}

async fn next_frame(peer: &mut Channel) -> Value {
    let frame = peer.rx.next().await.expect("original wire request");
    serde_json::from_str(&frame.to_json().unwrap()).unwrap()
}

fn reply(peer: &Channel, request: &Value, metadata: Value) {
    let frame = json!({
        "jsonrpc": "2.0",
        "id": request["id"],
        "result": {"_meta": {(METHOD): metadata}}
    });
    peer.tx
        .unbounded_send(TransportFrame::parse_json(&frame.to_string()))
        .unwrap();
}

async fn observe_cancel(peer: &mut Channel, original: &Value) {
    let cancel = next_frame(peer).await;
    assert_eq!(cancel["method"], "$/cancel_request");
    assert_eq!(cancel["params"]["requestId"], original["id"]);
    assert!(cancel.get("id").is_none());
}

async fn exercise(cancel_at: CancelAt) {
    let life = ConnectionLife::new();
    life.ready().unwrap();
    let inquiries = ConnectionElicitations::new(Default::default(), life, "vibe-fixture".into());
    let operation = Operation::new();
    let client_operation = operation.clone();
    let (opened, mut browser) = oneshot::channel();
    let (approve, approval) = oneshot::channel();
    let (deliver, mut result) = oneshot::channel();
    let confirm: ConfirmPublicSignIn = Box::new(move |url| {
        Box::pin(async move {
            opened.send(url).unwrap();
            approval.await.map_err(|_| ())
        })
    });
    let (client, mut peer) = Channel::duplex();
    let connection = Client.builder().connect_with(client, async move |cx| {
        let outcome = run(
            &cx,
            &inquiries,
            &client_operation,
            Arc::new(|_| {}),
            Arc::new(|| panic!("controlled reply did not settle")),
            confirm,
        )
        .await;
        deliver.send(outcome).unwrap();
        Ok(())
    });
    let remote = async move {
        let start = next_frame(&mut peer).await;
        assert_eq!(start["method"], "authenticate");
        assert_eq!(start["params"]["methodId"], METHOD);
        assert_eq!(start["params"]["_meta"]["action"], "start");
        assert_eq!(start["params"]["_meta"]["signInTarget"], "mistral");
        if matches!(cancel_at, CancelAt::StartReplyPending) {
            operation.abandon();
            observe_cancel(&mut peer, &start).await;
            assert_eq!(result.try_recv(), Err(oneshot::error::TryRecvError::Empty));
        }
        reply(
            &peer,
            &start,
            json!({
                "attemptId": ATTEMPT_ID,
                "expiresAt": "2099-12-31T23:59:59.123456Z",
                "signInUrl": SIGN_IN_URL,
            }),
        );

        match cancel_at {
            CancelAt::StartReplyPending => {
                assert_eq!(result.await.unwrap(), Err(CANCELLED_BEFORE_COMPLETE.into()));
                assert_eq!(
                    browser.try_recv(),
                    Err(oneshot::error::TryRecvError::Closed)
                );
            }
            CancelAt::BrowserOpen => {
                assert_eq!(browser.await.unwrap().as_str(), SIGN_IN_URL);
                operation.abandon();
                assert_eq!(result.await.unwrap(), Err(CANCELLED_BEFORE_COMPLETE.into()));
            }
            CancelAt::CompleteReplyPending | CancelAt::CompleteConnectionLost => {
                assert_eq!(browser.await.unwrap().as_str(), SIGN_IN_URL);
                approve.send(true).unwrap();
                let complete = next_frame(&mut peer).await;
                assert_eq!(complete["method"], "authenticate");
                assert_eq!(complete["params"]["methodId"], METHOD);
                assert_eq!(complete["params"]["_meta"]["action"], "complete");
                assert_eq!(complete["params"]["_meta"]["attemptId"], ATTEMPT_ID);
                assert_ne!(complete["id"], start["id"]);
                if matches!(cancel_at, CancelAt::CompleteConnectionLost) {
                    drop(peer.tx);
                    assert_eq!(result.await.unwrap(), Err(COMPLETION_UNCONFIRMED.into()));
                    return;
                }
                operation.abandon();
                observe_cancel(&mut peer, &complete).await;
                assert_eq!(result.try_recv(), Err(oneshot::error::TryRecvError::Empty));

                reply(
                    &peer,
                    &complete,
                    json!({"attemptId": ATTEMPT_ID, "status": "completed"}),
                );
                assert_eq!(result.await.unwrap(), Ok(()));
            }
        }
        assert!(
            peer.rx.next().await.is_none(),
            "extra request after the original outcome"
        );
    };
    tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(connection, remote).0.unwrap();
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn cancelling_before_start_reply_waits_for_the_receipt_and_never_completes() {
    exercise(CancelAt::StartReplyPending).await;
}

#[tokio::test]
async fn cancelling_after_start_does_not_send_complete() {
    exercise(CancelAt::BrowserOpen).await;
}

#[tokio::test]
async fn a_confirmed_attempt_sends_one_complete_and_preserves_its_late_reply() {
    exercise(CancelAt::CompleteReplyPending).await;
}

#[tokio::test]
async fn transport_loss_after_complete_leaves_the_result_unconfirmed() {
    exercise(CancelAt::CompleteConnectionLost).await;
}
