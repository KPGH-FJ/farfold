use super::super::{
    history_supplement::OpeningSource,
    model_guard::ConfigStore,
    qoder_history::Reason,
    tool_activity::{OWNED_STOP_KIND, OwnedStop, ToolActivity},
};
use super::{DispatchContext, Operation, prompt};
use std::{future::Future, path::Path, pin::Pin, time::Duration};

const STOP_WINDOW: Duration = Duration::from_secs(30);
// Qoder can append the original tool result after returning the prompt reply.
const FIRST_READ_DELAY: Duration = Duration::from_secs(1);
const RETRY_DELAY: Duration = Duration::from_millis(300);

pub(super) struct Pending {
    target: OwnedStop,
    operation: Operation,
    read: Pin<Box<dyn Future<Output = bool> + Send>>,
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.operation.abandon();
    }
}

pub(super) fn start(
    ctx: &DispatchContext<'_>,
    store: &ConfigStore,
    outcome: &prompt::Outcome,
) -> Option<Pending> {
    let target = ctx.tools.owned_stop()?.clone();
    if target.receipt_id != outcome.receipt_id
        || outcome.result_unconfirmed
        || outcome.matched_wire_error
        || !outcome
            .result
            .as_ref()
            .is_ok_and(|reply| reply["stopReason"] == "cancelled")
    {
        return None;
    }
    let Some(OpeningSource::Qoder(source)) = ctx.ops.history_supplement_source.as_ref() else {
        return None;
    };
    let operation = Operation::new();
    let (owner, wait) = (target.clone(), operation.clone());
    let (source, store, life) = (source.clone(), store.clone(), ctx.ops.life.clone());
    let session = ctx.session_id.to_owned();
    let read = Box::pin(async move {
        tokio::time::timeout_at(owner.sent_at + STOP_WINDOW, async {
            tokio::time::sleep_until(owner.sent_at + FIRST_READ_DELAY).await;
            let verify = || {
                source.read_interruption(
                    &store,
                    Path::new(&store.cwd),
                    &session,
                    &owner.tool_call_id,
                    owner.sent_at_ms,
                    &wait,
                    &life,
                )
            };
            let first = verify().await;
            if retryable(first) {
                tokio::time::sleep(RETRY_DELAY).await;
                return verify().await == Ok(true);
            }
            first == Ok(true)
        })
        .await
        .unwrap_or(false)
    });
    Some(Pending {
        target,
        operation,
        read,
    })
}

fn retryable(result: Result<bool, Reason>) -> bool {
    match result {
        Ok(false) => true,
        #[cfg(target_os = "macos")]
        Err(Reason::Changed) => true,
        _ => false,
    }
}

pub(super) fn discard_stale(pending: &mut Option<Pending>, tools: &ToolActivity) {
    if pending
        .as_ref()
        .is_some_and(|read| tools.owned_stop() != Some(&read.target))
    {
        pending.take();
    }
}

pub(super) async fn next(pending: &mut Option<Pending>) -> bool {
    match pending {
        Some(read) => read.read.as_mut().await,
        None => std::future::pending().await,
    }
}

pub(super) fn publish(
    pending: &mut Option<Pending>,
    confirmed: bool,
    ctx: &mut DispatchContext<'_>,
) {
    if let Some(read) = pending.take()
        && confirmed
        && ctx.ops.life.state.load(std::sync::atomic::Ordering::SeqCst)
            == super::super::lifecycle::READY
        && ctx.tools.conclude_owned_stop(&read.target)
    {
        (ctx.events)(serde_json::json!({
            "kind": OWNED_STOP_KIND,
            "connectionId": ctx.ops.connection_id,
            "sessionId": ctx.session_id,
            "receiptId": read.target.receipt_id,
            "toolCallId": read.target.tool_call_id,
        }));
        (ctx.events)(ctx.tools.event());
    }
}
