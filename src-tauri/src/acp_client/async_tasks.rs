//! Control of officially reported tasks on their original connection.
//! This is bounded live metadata, never a command executor or history ledger.
use super::lifecycle::{ConnectionLife, WorkLease};
use agent_client_protocol::{Agent, ConnectionTo, UntypedMessage};
use serde_json::{Value, json};
use std::{collections::BTreeMap, sync::Arc, time::Duration};
use tokio::sync::{mpsc, oneshot};

mod codebuddy;
mod grok;

const LIMIT: usize = 512;
const STOP_REPLY_TIMEOUT: Duration = Duration::from_secs(10);
const STOP_TERMINAL_TIMEOUT: Duration = Duration::from_secs(30);
pub(super) const STOP_METHOD: &str = "_session/async_task/stop";

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(super) enum Protocol {
    #[default]
    Unavailable,
    Air,
    Grok,
    CodeBuddy,
}

impl Protocol {
    pub(super) fn from_initialize(
        agent_id: &str,
        handshake: &Value,
        ordinary_codebuddy: bool,
    ) -> Self {
        if ordinary_codebuddy {
            Self::CodeBuddy
        } else if agent_id == "registry:grok-build"
            && handshake.pointer("/_meta/grokShell") == Some(&Value::Bool(true))
        {
            Self::Grok
        } else if supported(handshake) {
            Self::Air
        } else {
            Self::Unavailable
        }
    }
}

pub(super) fn supported(handshake: &Value) -> bool {
    let Some(air) = handshake.pointer("/_meta/jetbrains/air") else {
        return false;
    };
    air.get("version").and_then(Value::as_u64) == Some(1)
        && air
            .get("capabilities")
            .and_then(Value::as_array)
            .is_some_and(|list| {
                list.len() <= 64
                    && list.iter().all(Value::is_string)
                    && list.iter().any(|v| v == "asyncTasks")
            })
}

fn text(value: Option<&Value>, limit: usize) -> Option<&str> {
    value?
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= limit && !s.contains('\0'))
}

struct Task {
    name: String,
    task_type: String,
    tool: Option<String>,
    can_stop: bool,
    tool_identity_required: bool,
    state: &'static str,
    stop: &'static str,
    reply_deadline: Option<tokio::time::Instant>,
    terminal_deadline: Option<tokio::time::Instant>,
    reply: Option<oneshot::Sender<Result<Value, String>>>,
}

impl Task {
    fn observe_state(&mut self, state: &'static str) {
        self.state = state;
        if state == "unknown" {
            self.can_stop = false;
        } else {
            self.terminal_deadline = None;
        }
    }
}

struct EarlyState {
    state: &'static str,
    tool: Option<String>,
}

fn reported_state(update: &Value) -> &'static str {
    match update.get("state").and_then(Value::as_str) {
        Some("completed") => "completed",
        Some("failed") => "failed",
        Some("stopped") => "stopped",
        _ => "unknown",
    }
}

pub(super) struct Completion {
    task_id: String,
    result: Result<Value, agent_client_protocol::Error>,
}

pub(super) struct Tasks {
    protocol: Protocol,
    connection: String,
    session: String,
    tasks: BTreeMap<String, Task>,
    early: BTreeMap<String, EarlyState>,
    codebuddy_early_exits: codebuddy::EarlyExits,
    overflow: bool,
    life: Arc<ConnectionLife>,
    lease: Option<WorkLease>,
}

impl Tasks {
    pub(super) fn new(
        protocol: Protocol,
        connection: String,
        session: String,
        life: Arc<ConnectionLife>,
    ) -> Self {
        Self {
            protocol,
            connection,
            session,
            tasks: BTreeMap::new(),
            early: BTreeMap::new(),
            codebuddy_early_exits: codebuddy::EarlyExits::default(),
            overflow: false,
            life,
            lease: None,
        }
    }

    pub(super) fn busy(&self) -> bool {
        self.overflow
            || self.early.values().any(|value| value.state == "unknown")
            || self
                .tasks
                .values()
                .any(|t| matches!(t.state, "running" | "unknown"))
    }

    fn hold(&mut self) {
        if self.busy() {
            if self.lease.is_none() {
                self.lease = self.life.work().ok();
            }
        } else {
            self.lease.take();
        }
    }

    pub(super) fn event(&self) -> Value {
        let mut event = json!({"kind":"asyncTasks", "connectionId":self.connection, "sessionId":self.session,
            "supported":self.protocol != Protocol::Unavailable, "overflow":self.overflow || self.early.values().any(|value| value.state == "unknown"),
            "tasks":self.tasks.iter().map(|(id,t)| json!({"asyncTaskId":id,"name":t.name,
                "taskType":t.task_type,"toolCallId":t.tool,"canStop":t.can_stop,
                "state":t.state,"stopRequest":t.stop})).collect::<Vec<_>>()});
        if self.protocol == Protocol::Grok {
            event["stopMayResume"] = json!(true);
        }
        event
    }

    pub(super) fn observe(&mut self, params: &Value) -> Option<Value> {
        if self.protocol != Protocol::Air
            || params.get("sessionId").and_then(Value::as_str) != Some(&self.session)
        {
            return None;
        }
        let update = params.get("update")?;
        let kind = update.get("sessionUpdate")?.as_str()?;
        if !matches!(kind, "async_task_spawned" | "async_task_state_update") {
            return None;
        }
        let id = text(update.get("asyncTaskId"), 4096)?;
        if kind == "async_task_spawned" {
            let name = text(update.get("name"), 4096)?;
            let task_type = text(update.get("taskType"), 128)?;
            let can_stop = update.get("canStop")?.as_bool()?;
            let tool = match update.get("toolCallId") {
                None | Some(Value::Null) => None,
                value => Some(text(value, 4096)?.to_owned()),
            };
            return self.announce(id, name, task_type, can_stop, tool);
        } else {
            if !self.tasks.contains_key(id) {
                let tool = match update.get("toolCallId") {
                    None | Some(Value::Null) => None,
                    value => Some(text(value, 4096)?.to_owned()),
                };
                if let Some(prior) = self.early.get_mut(id) {
                    if prior.tool != tool {
                        // A terminal from another owner cannot settle this ID.
                        self.overflow = true;
                    } else if prior.state == "unknown" {
                        prior.state = reported_state(update);
                    }
                } else {
                    if self.tasks.len() + self.early.len() >= LIMIT {
                        self.overflow = true;
                    } else {
                        self.early.insert(
                            id.to_owned(),
                            EarlyState {
                                state: reported_state(update),
                                tool,
                            },
                        );
                    }
                }
                self.hold();
                return Some(self.event());
            }
            let task = self.tasks.get_mut(id).unwrap();
            let tool = update.get("toolCallId");
            if (task.tool_identity_required && tool.and_then(Value::as_str).is_none())
                || tool.is_some_and(|value| value.as_str() != task.tool.as_deref())
            {
                return None;
            }
            if !matches!(task.state, "running" | "unknown") {
                return None;
            }
            task.observe_state(reported_state(update));
        }
        self.hold();
        Some(self.event())
    }

    fn announce(
        &mut self,
        id: &str,
        name: &str,
        task_type: &str,
        can_stop: bool,
        tool: Option<String>,
    ) -> Option<Value> {
        if let Some(old) = self.tasks.get_mut(id) {
            // A repeated ID cannot replace its original execution owner.
            if old.name == name
                && old.task_type == task_type
                && old.tool == tool
                && old.can_stop == can_stop
            {
                return None;
            }
            self.overflow = true;
            old.tool_identity_required |= old.tool != tool;
            old.can_stop = false;
            if old.state == "running" {
                old.state = "unknown";
            }
        } else if self.tasks.len() + self.early.len() >= LIMIT && !self.early.contains_key(id) {
            // Do not silently turn untracked reported work into idle.
            self.overflow = true;
        } else {
            // An early terminal can settle only its own tool.
            let early = self.early.remove(id);
            let tool_identity_required = early.as_ref().is_some_and(|prior| prior.tool != tool);
            let state = match &early {
                Some(prior) if !tool_identity_required => prior.state,
                Some(_) => {
                    self.overflow = true;
                    "unknown"
                }
                None => "running",
            };
            self.tasks.insert(
                id.to_owned(),
                Task {
                    name: name.to_owned(),
                    task_type: task_type.to_owned(),
                    tool,
                    can_stop: can_stop && early.is_none(),
                    tool_identity_required,
                    state,
                    stop: "idle",
                    reply_deadline: None,
                    terminal_deadline: None,
                    reply: None,
                },
            );
        }
        self.hold();
        Some(self.event())
    }

    pub(super) fn observe_grok(
        &mut self,
        message: &UntypedMessage,
        tools: &super::tool_activity::ToolActivity,
    ) -> Option<Value> {
        if self.protocol != Protocol::Grok {
            return None;
        }
        match grok::update(message, &self.session)? {
            grok::Update::Backgrounded(id)
                if tools.owns_live_tool(id) && !self.tasks.contains_key(id) =>
            {
                self.announce(id, "后台命令", "shell", true, Some(id.to_owned()))
            }
            grok::Update::Completed { id, state } => {
                if let Some(task) = self.tasks.get_mut(id) {
                    if !matches!(task.state, "running" | "unknown") {
                        return None;
                    }
                    task.observe_state(state);
                } else if let Some(early) = self.early.get_mut(id) {
                    if early.state != "unknown" || early.state == state {
                        return None;
                    }
                    early.state = state;
                } else if tools.owns_live_tool(id) {
                    if self.tasks.len() + self.early.len() >= LIMIT {
                        self.overflow = true;
                    } else {
                        self.early.insert(
                            id.to_owned(),
                            EarlyState {
                                state,
                                tool: Some(id.to_owned()),
                            },
                        );
                    }
                } else {
                    return None;
                }
                self.hold();
                Some(self.event())
            }
            _ => None,
        }
    }

    pub(super) fn observe_update(
        &mut self,
        params: &Value,
        tools: &super::tool_activity::ToolActivity,
    ) -> Option<Value> {
        if self.protocol == Protocol::CodeBuddy {
            self.observe_codebuddy(params, tools)
        } else {
            self.observe(params)
        }
    }

    fn observe_codebuddy(
        &mut self,
        params: &Value,
        tools: &super::tool_activity::ToolActivity,
    ) -> Option<Value> {
        match codebuddy::update(params, &self.session)? {
            codebuddy::Update::Backgrounded { terminal, tool } if tools.owns_live_tool(tool) => {
                if !self.tasks.contains_key(terminal)
                    && self.tasks.len() + self.early.len() < LIMIT
                    && let Some(prompt) = tools.current_prompt_owner()
                    && let Some(state) = self.codebuddy_early_exits.take(prompt, terminal)
                {
                    self.early.insert(
                        terminal.to_owned(),
                        EarlyState {
                            state,
                            tool: Some(tool.to_owned()),
                        },
                    );
                }
                self.announce(terminal, "后台命令", "shell", true, Some(tool.to_owned()))
            }
            codebuddy::Update::Exited { terminal, state } => {
                let Some(task) = self.tasks.get_mut(terminal) else {
                    if tools.busy()
                        && let Some(prompt) = tools.current_prompt_owner()
                    {
                        self.codebuddy_early_exits.observe(prompt, terminal, state);
                    }
                    return None;
                };
                // A terminal ID alone cannot settle a known tool conflict.
                if task.tool_identity_required
                    || !matches!(task.state, "running" | "unknown")
                    || task.state == state
                {
                    return None;
                }
                task.observe_state(state);
                self.hold();
                Some(self.event())
            }
            _ => None,
        }
    }

    fn receipt(&self, id: &str, status: &str) -> Value {
        json!({"connectionId":self.connection,"sessionId":self.session,"asyncTaskId":id,"status":status})
    }

    pub(super) fn start(
        &mut self,
        cx: &ConnectionTo<Agent>,
        connection: &str,
        id: &str,
        reply: oneshot::Sender<Result<Value, String>>,
        completed: mpsc::UnboundedSender<Completion>,
    ) -> Value {
        if self.protocol == Protocol::Unavailable
            || connection != self.connection
            || !self.tasks.get(id).is_some_and(|t| {
                t.can_stop && t.state == "running" && matches!(t.stop, "idle" | "rejected")
            })
        {
            let _ = reply.send(Ok(self.receipt(id, "rejected")));
            return self.event();
        }
        let request = match self.protocol {
            Protocol::Grok => grok::stop(&self.session, id),
            Protocol::CodeBuddy => codebuddy::stop(&self.session, id),
            _ => UntypedMessage::new(
                STOP_METHOD,
                json!({"sessionId":self.session,"asyncTaskId":id}),
            ),
        };
        let task_id = id.to_owned();
        let sent = request.and_then(|request| {
            cx.send_request_to(Agent, request)
                .on_receiving_result(async move |result| {
                    let _ = completed.send(Completion { task_id, result });
                    Ok(())
                })
        });
        if sent.is_err() {
            let _ = reply.send(Ok(self.receipt(id, "unknown")));
            self.tasks.get_mut(id).unwrap().stop = "unknown";
        } else {
            let task = self.tasks.get_mut(id).unwrap();
            let now = tokio::time::Instant::now();
            task.stop = "requested";
            task.reply_deadline = Some(now + STOP_REPLY_TIMEOUT);
            task.terminal_deadline = Some(now + STOP_TERMINAL_TIMEOUT);
            task.reply = Some(reply);
        }
        self.event()
    }

    pub(super) fn complete(&mut self, completion: Completion) -> Option<Value> {
        let status = match self.protocol {
            Protocol::Grok => {
                grok::stop_status(&completion.task_id, completion.result.as_ref().ok())
            }
            Protocol::CodeBuddy => {
                codebuddy::stop_status(&completion.task_id, completion.result.as_ref().ok())
            }
            _ => match completion
                .result
                .as_ref()
                .ok()
                .and_then(|value| value.get("stopped"))
                .and_then(Value::as_bool)
            {
                Some(true) => "accepted",
                Some(false) => "rejected",
                None => "unknown",
            },
        };
        let task = self.tasks.get(&completion.task_id)?;
        if task.stop == "unknown" && task.terminal_deadline.is_none() {
            // Only the original task terminal can settle an expired stop.
            return None;
        }
        let status = if task
            .terminal_deadline
            .is_some_and(|deadline| deadline <= tokio::time::Instant::now())
        {
            "unknown"
        } else {
            status
        };
        let receipt = self.receipt(&completion.task_id, status);
        let task = self.tasks.get_mut(&completion.task_id)?;
        task.stop = status;
        task.reply_deadline = None;
        if status != "accepted" {
            task.terminal_deadline = None;
        }
        if let Some(reply) = task.reply.take() {
            let _ = reply.send(Ok(receipt));
        }
        // A method response never rewrites the task, tool or prompt terminal state.
        Some(self.event())
    }

    pub(super) fn deadline(&self) -> Option<tokio::time::Instant> {
        self.tasks
            .values()
            .flat_map(|task| [task.reply_deadline, task.terminal_deadline])
            .flatten()
            .min()
    }

    pub(super) fn expire(&mut self) -> Value {
        let connection = &self.connection;
        let session = &self.session;
        let now = tokio::time::Instant::now();
        for (id, task) in &mut self.tasks {
            if task
                .terminal_deadline
                .is_some_and(|deadline| deadline <= now)
            {
                task.terminal_deadline = None;
                task.stop = "unknown";
            }
            if task.reply_deadline.is_some_and(|deadline| deadline <= now) {
                task.reply_deadline = None;
                task.stop = "unknown";
                if let Some(reply) = task.reply.take() {
                    let _ = reply.send(Ok(json!({"connectionId":connection,"sessionId":session,"asyncTaskId":id,"status":"unknown"})));
                }
            }
        }
        self.event()
    }
}

impl Drop for Tasks {
    fn drop(&mut self) {
        if let Some(lease) = self.lease.take() {
            lease.retain_until_terminated();
        }
    }
}

#[cfg(test)]
#[path = "async_tasks_tests.rs"]
mod tests;
