use super::{ProcessEndedReceipt, SessionMap};
use crate::acp_client::lifecycle::CloseReason;
use serde_json::json;
use std::{future::Future, time::Duration};

impl super::SessionEntry {
    pub(crate) fn abandon(self) {
        let _ = self.control.send(super::SessionControl::Shutdown);
        self._retention.retain_until_terminated();
    }

    /// Register under the same map lock used by notify_connection_lost/drain.
    /// An existing read owner is never replaced by a second observer.
    pub(crate) fn observe_process_end(
        &mut self,
        connection_id: &str,
        sink: super::ProcessEndedSink,
    ) -> Result<(), String> {
        if self.connection_id != connection_id || self.process_ended_sink.is_some() {
            return Err("Agent 连接已变化，请重新打开对话".into());
        }
        self.process_ended_sink = Some(sink);
        Ok(())
    }
}

/// EOF in the SDK follows dispatch of prior frames and their ordered response
/// callbacks. The session pumps run separately: let them finish delivering
/// that prefix before disconnecting their event sinks and stopping the pumps.
pub(crate) async fn flush_received_output(sessions: &SessionMap) -> bool {
    let receivers = {
        let Ok(map) = sessions.lock() else {
            return false;
        };
        map.values()
            .map(|entry| {
                let (send, received) = tokio::sync::oneshot::channel();
                let _ = entry
                    .control
                    .send(super::SessionControl::FlushReceived(send));
                received
            })
            .collect::<Vec<_>>()
    };
    tokio::time::timeout(Duration::from_secs(1), async move {
        for received in receivers {
            received.await?;
        }
        Ok::<(), tokio::sync::oneshot::error::RecvError>(())
    })
    .await
    .is_ok_and(|outcome| outcome.is_ok())
}

/// A disconnected transport and OS-confirmed process exit have separate
/// owners. Allow normal cleanup to retain its event order, but end UI delivery
/// promptly if an owned command takes longer to reap.
pub(crate) async fn wait_for_connection_end<T>(
    sessions: &SessionMap,
    reason: CloseReason,
    stdout_incomplete: bool,
    cleanup: impl Future<Output = T>,
) -> (T, bool) {
    wait_with_transport_notice(cleanup, Duration::from_secs(1), || {
        if let Ok(map) = sessions.lock() {
            for entry in map.values() {
                (entry.events)(json!({"kind":"connectionLost", "closeReason":reason, "stdoutIncomplete":stdout_incomplete}));
            }
        }
    })
    .await
}

async fn wait_with_transport_notice<T>(
    cleanup: impl Future<Output = T>,
    grace: Duration,
    transport_lost: impl FnOnce(),
) -> (T, bool) {
    let mut cleanup = std::pin::pin!(cleanup);
    tokio::select! {
        biased;
        result = &mut cleanup => (result, false),
        () = tokio::time::sleep(grace) => {
            transport_lost();
            (cleanup.await, true)
        }
    }
}

pub(crate) fn notify_connection_end(
    sessions: &SessionMap,
    reason: CloseReason,
    processes_ended: bool,
    transport_reported: bool,
    stdout_incomplete: bool,
) {
    if let Ok(mut map) = sessions.lock() {
        for (session_id, entry) in map.drain() {
            if processes_ended {
                (entry.events)(
                    json!({"kind":"toolActivity", "toolCallIds":[], "reason":"process_ended"}),
                );
                (entry.events)(
                    json!({"kind":"compactionActivity", "connectionId":entry.connection_id,
                    "sessionId":session_id, "compactionIds":[], "uncertain":false, "reason":"process_ended"}),
                );
            }
            if !transport_reported {
                (entry.events)(
                    json!({"kind":"connectionLost", "closeReason":reason, "stdoutIncomplete":stdout_incomplete}),
                );
            }
            // Only the actual process owner can send this independent
            // receipt. The transport notification has no such authority.
            if processes_ended && let Some(sink) = &entry.process_ended_sink {
                sink(ProcessEndedReceipt {
                    stdout_incomplete,
                    connection_id: entry.connection_id.clone(),
                    close_reason: reason,
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::wait_with_transport_notice;
    use std::time::Duration;

    #[tokio::test]
    async fn slow_process_reap_notifies_transport_loss_without_settling_ownership() {
        let (reaped, cleanup) = tokio::sync::oneshot::channel();
        let (lost, mut observed) = tokio::sync::oneshot::channel();
        let wait = tokio::spawn(wait_with_transport_notice(
            cleanup,
            Duration::ZERO,
            move || lost.send(()).unwrap(),
        ));
        (&mut observed).await.unwrap();
        assert!(!wait.is_finished());
        reaped.send("owned process reaped").unwrap();
        assert_eq!(wait.await.unwrap(), (Ok("owned process reaped"), true));
    }

    #[tokio::test]
    async fn completed_cleanup_retains_normal_event_order() {
        let result = wait_with_transport_notice(std::future::ready(7), Duration::ZERO, || {
            panic!("finished cleanup reports loss in normal order")
        })
        .await;
        assert_eq!(result, (7, false));
    }
}
