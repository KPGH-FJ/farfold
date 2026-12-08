//! CodeBuddy's Bash result and terminal lifecycle on its ordinary ACP client.
use agent_client_protocol::{Result, UntypedMessage};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const STOP_METHOD: &str = "_codebuddy.ai/session/cancelBackgroundTask";
const BACKGROUND_RESULT: &str = "Status: Running in background with task_id: ";

pub(super) enum Update<'a> {
    Backgrounded {
        terminal: &'a str,
        tool: &'a str,
    },
    Exited {
        terminal: &'a str,
        state: &'static str,
    },
}

pub(super) fn update<'a>(params: &'a Value, session: &str) -> Option<Update<'a>> {
    if params.get("sessionId")?.as_str()? != session {
        return None;
    }
    let update = params.get("update")?;
    match update.get("sessionUpdate")?.as_str()? {
        "tool_call_update" => {
            if update.pointer("/_meta/codebuddy.ai~1toolName")?.as_str()? != "Bash"
                || update.get("status")?.as_str()? != "completed"
            {
                return None;
            }
            // The ordinary client receives the background marker in the
            // vendor's built-in Bash result. Never take an ID from its prose:
            // the method targets the separate terminal in typed content.
            let output = update.get("rawOutput")?;
            let result = if output.get("type").and_then(Value::as_str) == Some("text") {
                output.get("text")?.as_str()?
            } else {
                output.get("output")?.as_str()?
            };
            let mut lines = result.lines();
            let task = lines.next()?.strip_prefix(BACKGROUND_RESULT)?;
            if task.is_empty()
                || task.len() > 128
                || !task.bytes().all(|b| b.is_ascii_alphanumeric())
            {
                return None;
            }
            if !lines.next()?.starts_with("Reason: ")
                || !lines
                    .next()?
                    .starts_with("To stop this command when TaskStop is deferred, ")
            {
                return None;
            }
            let mut terminals = update
                .get("content")?
                .as_array()?
                .iter()
                .filter(|item| item.get("type").and_then(Value::as_str) == Some("terminal"));
            let terminal = terminal_id(terminals.next()?.get("terminalId"))?;
            if terminals.next().is_some() {
                return None;
            }
            let tool = super::text(update.get("toolCallId"), 4096)?;
            Some(Update::Backgrounded { terminal, tool })
        }
        "terminal_update" => {
            let terminal = terminal_id(update.get("terminalId"))?;
            let exit = update.get("exitStatus")?.as_object()?;
            let code = exit.get("exitCode").and_then(Value::as_i64);
            let signal = exit.get("signal").and_then(Value::as_str);
            let reason = update
                .pointer("/_meta/codebuddy.ai/end/reason")
                .and_then(Value::as_str);
            let state = match (code, signal, reason) {
                (Some(0), _, _) => "completed",
                (_, Some("SIGTERM"), Some("cancelled-by-user")) => "stopped",
                (Some(_), _, _) => "failed",
                _ => "unknown",
            };
            Some(Update::Exited { terminal, state })
        }
        _ => None,
    }
}

fn terminal_id(value: Option<&Value>) -> Option<&str> {
    let id = super::text(value, 128)?;
    let (ordinal, nonce) = id.strip_prefix("term_")?.split_once('_')?;
    (!ordinal.is_empty()
        && ordinal.bytes().all(|b| b.is_ascii_alphanumeric())
        && nonce.len() == 8
        && nonce.bytes().all(|b| b.is_ascii_hexdigit()))
    .then_some(id)
}

#[derive(Default)]
pub(super) struct EarlyExits {
    prompt: Option<u64>,
    by_terminal: BTreeMap<String, &'static str>,
    overflow: bool,
}

impl EarlyExits {
    /// A short-lived command can exit before its tool result announces it.
    /// Unassociated terminal events never create a task or a work lease.
    pub(super) fn observe(&mut self, prompt: u64, terminal: &str, state: &'static str) {
        if self.prompt != Some(prompt) {
            self.prompt = Some(prompt);
            self.by_terminal.clear();
            self.overflow = false;
        }
        if let Some(prior) = self.by_terminal.get_mut(terminal) {
            if *prior == "unknown" {
                *prior = state;
            }
        } else if self.by_terminal.len() < super::LIMIT {
            self.by_terminal.insert(terminal.to_owned(), state);
        } else {
            self.overflow = true;
        }
    }

    pub(super) fn take(&mut self, prompt: u64, terminal: &str) -> Option<&'static str> {
        (self.prompt == Some(prompt)).then_some(())?;
        self.by_terminal
            .remove(terminal)
            .or(self.overflow.then_some("unknown"))
    }
}

pub(super) fn stop(session: &str, terminal: &str) -> Result<UntypedMessage> {
    UntypedMessage::new(
        STOP_METHOD,
        json!({"sessionId":session,"terminalId":terminal}),
    )
}

pub(super) fn stop_status(terminal: &str, response: Option<&Value>) -> &'static str {
    if response.is_some_and(|value| {
        value.get("terminalId").and_then(Value::as_str) == Some(terminal)
            && value.get("outcome").and_then(Value::as_str) == Some("cancelled")
    }) {
        "accepted"
    } else {
        "unknown"
    }
}

#[cfg(test)]
mod tests;
