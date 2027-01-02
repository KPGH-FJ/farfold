use super::*;
use std::sync::atomic::AtomicUsize;
use std::time::Duration;

#[derive(Debug)]
struct Receipt(Arc<AtomicUsize>);
impl Drop for Receipt {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

#[tokio::test]
async fn open_reply_timeout_is_fixed_and_late_receipt_returns_to_sender() {
    let (send, receive) = oneshot::channel::<Result<Receipt, String>>();
    let failure = open_reply(receive, Duration::from_millis(1))
        .await
        .unwrap_err();
    assert_eq!(failure, "AGENT_OPEN_TIMEOUT");
    let drops = Arc::new(AtomicUsize::new(0));
    let receipt = send.send(Ok(Receipt(drops.clone()))).unwrap_err().unwrap();
    assert!(Arc::ptr_eq(&receipt.0, &drops));
    assert_eq!(drops.load(Ordering::SeqCst), 0);
    drop(receipt);
    assert_eq!(drops.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn open_reply_closed_is_fixed_without_a_remote_error() {
    let (send, receive) = oneshot::channel::<()>();
    drop(send);
    assert_eq!(
        open_reply(receive, Duration::from_secs(1)).await,
        Err("AGENT_OPEN_CLOSED".to_owned())
    );
}

#[tokio::test]
async fn open_reply_keeps_delayed_success_and_inner_manager_errors() {
    for outcome in [Ok(7), Err("controlled Manager/SDK failure".to_owned())] {
        let (send, receive) = oneshot::channel();
        let expected = outcome.clone();
        let sending = tokio::spawn(async move {
            tokio::task::yield_now().await;
            send.send(outcome).unwrap();
        });
        assert_eq!(
            open_reply(receive, Duration::from_secs(1)).await.unwrap(),
            expected
        );
        sending.await.unwrap();
    }
}
