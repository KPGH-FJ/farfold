//! Grok's documented background-command messages on their original ACP route.
use agent_client_protocol::UntypedMessage;
use serde_json::{Value, json};

pub(super) enum Update<'a> {
    Backgrounded(&'a str),
    Completed { id: &'a str, state: &'static str },
}

pub(super) fn update<'a>(message: &'a UntypedMessage, session: &str) -> Option<Update<'a>> {
    let params = message.params();
    if params.get("sessionId")?.as_str()? != session {
        return None;
    }
    let update = params.get("update")?;
    // Grok persists these under a different method in its local history.
    match (message.method(), update.get("sessionUpdate")?.as_str()?) {
        ("_x.ai/task_backgrounded", "task_backgrounded") => {
            let id = super::text(update.get("task_id"), 4096)?;
            // Auto-backgrounding retains the original foreground call ID.
            (update.get("tool_call_id")?.as_str()? == id).then_some(Update::Backgrounded(id))
        }
        ("_x.ai/task_completed", "task_completed") => {
            let snapshot = update.get("task_snapshot")?;
            if snapshot.get("owner_session_id")?.as_str()? != session
                || snapshot.get("kind")?.as_str()? != "bash"
                || !snapshot.get("completed")?.as_bool()?
                || !snapshot.get("is_backgrounded")?.as_bool()?
            {
                return None;
            }
            let id = super::text(snapshot.get("task_id"), 4096)?;
            let explicitly_killed = snapshot.get("explicitly_killed").and_then(Value::as_bool);
            // A natural exit can win the race after Grok sets the kill flag.
            let state = match snapshot.get("exit_code") {
                Some(code) if code.as_i64() == Some(0) => "completed",
                Some(code) if code.as_i64().is_some() => "failed",
                None | Some(Value::Null) => {
                    match (super::text(snapshot.get("signal"), 128), explicitly_killed) {
                        (Some("killed"), Some(true)) => "stopped",
                        (Some(_), Some(false)) => "failed",
                        _ => "unknown",
                    }
                }
                _ => "unknown",
            };
            Some(Update::Completed { id, state })
        }
        _ => None,
    }
}

pub(super) fn stop(session: &str, id: &str) -> agent_client_protocol::Result<UntypedMessage> {
    UntypedMessage::new("_x.ai/task/kill", json!({"sessionId":session,"taskId":id}))
}

pub(super) fn stop_status(id: &str, response: Option<&Value>) -> &'static str {
    if response.is_some_and(|value| {
        value.get("error").is_none_or(Value::is_null)
            && value.pointer("/result/taskId").and_then(Value::as_str) == Some(id)
            && value.pointer("/result/outcome").and_then(Value::as_str) == Some("killed")
    }) {
        "accepted"
    } else {
        // Absence, rejection or an inconsistent receipt does not prove the
        // task ended. Keep the exact operation locked against a second send.
        "unknown"
    }
}
