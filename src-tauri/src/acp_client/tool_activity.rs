//! Transient ownership of officially reported live tools, not an execution loop.
use super::lifecycle::{ConnectionLife, WorkLease};
use serde_json::{Value, json};
use std::{collections::BTreeMap, sync::Arc};
use tokio::time::Instant;

mod permission_input;
mod stopped_close;

pub(super) const OWNED_STOP_KIND: &str = "ownedToolStop";

#[derive(Clone, PartialEq, Eq)]
pub(super) struct OwnedStop {
    pub receipt_id: u64,
    pub tool_call_id: String,
    pub sent_at: Instant,
    pub sent_at_ms: u64,
}

pub(super) struct ToolActivity {
    life: Arc<ConnectionLife>,
    active: BTreeMap<String, bool>,
    lease: Option<WorkLease>,
    live: bool,
    background_unconfirmed: bool,
    prompt_owner: Option<u64>,
    permission_input: Option<permission_input::PermissionInput>,
    stopped_close: stopped_close::Proof,
    owned_stop: Option<OwnedStop>,
}
impl ToolActivity {
    pub(super) fn new(life: Arc<ConnectionLife>) -> Self {
        Self {
            life,
            active: BTreeMap::new(),
            lease: None,
            live: false,
            background_unconfirmed: false,
            prompt_owner: None,
            permission_input: None,
            stopped_close: Default::default(),
            owned_stop: None,
        }
    }
    /// Treat pre-prompt notifications, including replay delayed past open's
    /// received prefix, as history. Only a locally admitted prompt starts live
    /// observation; the protocol has no separate activity-query receipt.
    pub(super) fn begin_live(&mut self) {
        self.live = true;
    }
    pub(super) fn start_prompt(&mut self, receipt: u64) {
        self.begin_live();
        self.owned_stop = None;
        let clean = self.active.is_empty();
        self.prompt_owner = clean.then_some(receipt);
        self.permission_input = clean.then(|| permission_input::PermissionInput::new(receipt));
        self.stopped_close.start(receipt, clean);
    }
    pub(super) fn invalidate_stopped_close(&mut self) {
        self.stopped_close.invalidate();
    }
    pub(super) fn observe_permission(&mut self, request_id: &str, tool_call: &Value) {
        self.stopped_close.permission(request_id, tool_call);
    }
    pub(super) fn permission_event(
        &mut self,
        request_id: String,
        owner: Value,
        request: Value,
    ) -> Value {
        let mut event = json!({
            "kind": "permissionRequest",
            "requestId": request_id,
            "owner": owner,
            "toolCall": request["toolCall"],
            "options": request["options"],
            "request": request,
        });
        if event["owner"]["sessionId"]
            .as_str()
            .is_some_and(|session| event["request"]["sessionId"] == session)
            && let Some(input) = self
                .permission_input
                .as_mut()
                .and_then(|proof| proof.for_request(&event["toolCall"]))
        {
            event["reportedToolInput"] = input;
        }
        event
    }
    pub(super) fn first_permission_id(&self) -> Option<&str> {
        self.stopped_close.permission_id()
    }
    pub(super) fn cancel_first_permission(&mut self, confirmed: bool) {
        self.stopped_close.cancelled_permission(confirmed);
    }
    pub(super) fn finish_prompt(&mut self, receipt: u64, cancelled: bool) {
        if self.prompt_owner == Some(receipt) {
            self.prompt_owner = None;
        }
        if self
            .permission_input
            .as_ref()
            .is_some_and(|proof| proof.receipt() == receipt)
        {
            self.permission_input = None;
        }
        self.stopped_close.finish(receipt, cancelled);
    }
    pub(super) fn note_owned_stop(&mut self, receipt_id: u64, sent_at: Instant, sent_at_ms: u64) {
        if self.prompt_owner != Some(receipt_id)
            || self.active.len() != 1
            || self.owned_stop.is_some()
            || sent_at_ms == 0
        {
            return;
        }
        if let Some((id, true)) = self.active.first_key_value() {
            self.owned_stop = Some(OwnedStop {
                receipt_id,
                tool_call_id: id.clone(),
                sent_at,
                sent_at_ms,
            });
        }
    }
    pub(super) fn owned_stop(&self) -> Option<&OwnedStop> {
        self.owned_stop.as_ref()
    }
    pub(super) fn conclude_owned_stop(&mut self, evidence: &OwnedStop) -> bool {
        if self.owned_stop.as_ref() != Some(evidence)
            || self.active.len() != 1
            || self.active.get(&evidence.tool_call_id) != Some(&true)
        {
            return false;
        }
        self.owned_stop.take();
        self.active.remove(&evidence.tool_call_id);
        self.lease.take();
        true
    }
    pub(super) fn stopped_close(&self) -> Option<(&str, u64)> {
        let (id, receipt) = self.stopped_close.stopped()?;
        (self.active.len() == 1 && self.active.contains_key(id)).then_some((id, receipt))
    }
    pub(super) fn release_stopped_close(&mut self) {
        self.active.clear();
        self.lease.take();
        self.permission_input = None;
        self.stopped_close.invalidate();
        self.owned_stop = None;
    }
    // This is not an active tool lease or evidence of an exit. Keep the
    // next input held on this live route without interrupting an offered turn.
    pub(super) fn observe_background(&mut self, reported: bool) {
        self.background_unconfirmed |= self.live && reported;
    }
    pub(super) fn require_prompt_ready(&self) -> Result<(), String> {
        if self.background_unconfirmed {
            return Err("PROMPT_BACKGROUND_UNCONFIRMED".into());
        }
        Ok(())
    }
    pub(super) fn busy(&self) -> bool {
        !self.active.is_empty()
    }
    pub(super) fn owns_live_tool(&self, id: &str) -> bool {
        self.prompt_owner.is_some() && self.active.contains_key(id)
    }
    pub(super) fn owns_executing_tool(&self, id: &str) -> bool {
        self.prompt_owner.is_some() && self.active.get(id) == Some(&true)
    }
    pub(super) fn current_prompt_owner(&self) -> Option<u64> {
        self.prompt_owner
    }
    pub(super) fn event(&self) -> Value {
        json!({"kind":"toolActivity", "toolCallIds":self.active.keys().collect::<Vec<_>>()})
    }
    pub(super) fn observe(&mut self, params: &Value) -> Option<Value> {
        if !self.live {
            return None;
        }
        let update = params.get("update")?;
        let kind = update.get("sessionUpdate").and_then(Value::as_str);
        let id = update
            .get("toolCallId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty());
        let Some(kind @ ("tool_call" | "tool_call_update")) = kind else {
            // Official terminal output can be rendered without a tool-update
            // label. Its presence still defeats the pre-approval proof.
            if stopped_close::reports_output_extension(update) {
                if let (Some(id), Some(proof)) = (id, &mut self.permission_input) {
                    proof.disqualify(id);
                }
                self.stopped_close.invalidate();
            } else if matches!(kind, Some("config_option_update" | "current_mode_update")) {
                self.stopped_close.config_changed();
            }
            return None;
        };
        let Some(id) = id else {
            self.stopped_close.invalidate();
            return None;
        };
        // The official ToolCall schema omits its default Pending status when
        // serializing. Partial ToolCallUpdate has no such initial default.
        let status = match update.get("status") {
            None if kind == "tool_call" => Some("pending"),
            value => value.and_then(Value::as_str),
        };
        if self.owned_stop.as_ref().is_some_and(|stop| {
            kind == "tool_call"
                || (id == stop.tool_call_id
                    && matches!(status, Some("pending" | "completed" | "failed")))
                || (id != stop.tool_call_id && matches!(status, Some("pending" | "in_progress")))
        }) {
            self.owned_stop = None;
        }
        self.stopped_close.tool(kind, id, status, update);
        if let Some(proof) = &mut self.permission_input {
            proof.observe(kind, id, status, update);
        }
        let changed = match status {
            Some("pending" | "in_progress") => {
                if self.lease.is_none() {
                    // Live prompt admission already owns work. If shutdown has
                    // won the race, keep the reported IDs until actual teardown.
                    self.lease = self.life.work().ok();
                }
                self.active
                    .insert(id.to_owned(), status == Some("in_progress"))
                    .is_none()
            }
            Some("completed" | "failed") => self.active.remove(id).is_some(),
            // Partial and future updates do not prove an existing tool ended.
            _ => false,
        };
        if self.active.is_empty() {
            self.lease.take();
        }
        changed.then(|| self.event())
    }
}
impl Drop for ToolActivity {
    fn drop(&mut self) {
        if let Some(lease) = self.lease.take() {
            lease.retain_until_terminated();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_client_protocol::schema::v1::{SessionNotification, SessionUpdate, ToolCall};
    use std::sync::atomic::Ordering;

    fn tool_update(kind: &str, id: &str, status: &str) -> Value {
        json!({"update":{"sessionUpdate":kind,"toolCallId":id,"status":status}})
    }

    #[test]
    fn owned_readback_requires_a_single_executing_tool_and_retires_only_it() {
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let mut tools = ToolActivity::new(life.clone());
        let now = Instant::now();
        tools.start_prompt(41);
        tools.observe(&tool_update("tool_call", "original", "pending"));
        assert!(!tools.owns_executing_tool("original"));
        tools.note_owned_stop(41, now, 111);
        assert!(tools.owned_stop().is_none());
        tools.observe(&tool_update("tool_call_update", "original", "in_progress"));
        assert!(tools.owns_executing_tool("original"));
        assert!(!tools.owns_executing_tool("other"));
        tools.note_owned_stop(42, now, 111);
        assert!(tools.owned_stop().is_none());
        tools.observe(&tool_update("tool_call", "other", "pending"));
        tools.note_owned_stop(41, now, 111);
        assert!(tools.owned_stop().is_none());
        tools.observe(&tool_update("tool_call_update", "other", "failed"));
        tools.note_owned_stop(41, now, 111);
        let exact = tools.owned_stop().unwrap().clone();
        tools.finish_prompt(41, true);
        assert!(!tools.owns_executing_tool("original"));
        assert_eq!(tools.event()["toolCallIds"], json!(["original"]));
        assert_eq!(life.work.load(Ordering::SeqCst), 1);
        assert!(tools.conclude_owned_stop(&exact));
        assert!(!tools.busy());
        assert!(!tools.conclude_owned_stop(&exact));
        assert_eq!(life.work.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn owned_readback_yields_to_real_terminal_replacement_or_new_prompt() {
        for replacement in [
            Some(tool_update("tool_call_update", "original", "completed")),
            Some(tool_update("tool_call", "original", "in_progress")),
            Some(tool_update("tool_call", "other", "pending")),
            None,
        ] {
            let life = ConnectionLife::new();
            life.ready().unwrap();
            let mut tools = ToolActivity::new(life);
            tools.start_prompt(41);
            tools.observe(&tool_update("tool_call", "original", "in_progress"));
            tools.note_owned_stop(41, Instant::now(), 111);
            let exact = tools.owned_stop().unwrap().clone();
            tools.finish_prompt(41, true);
            if let Some(update) = replacement {
                tools.observe(&update);
            } else {
                tools.start_prompt(42);
            }
            let state = tools.event();
            assert!(!tools.conclude_owned_stop(&exact));
            assert_eq!(tools.event(), state);
        }
    }

    #[test]
    fn reported_permission_input_stays_in_the_original_prompt_and_session() {
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let mut tools = ToolActivity::new(life);
        let tool = |id| {
            json!({"update":{"sessionUpdate":"tool_call","toolCallId":id,
            "status":"in_progress","rawInput":"fixture"}})
        };
        let decision = |tools: &mut ToolActivity, session, id| {
            tools.permission_event(
                "permission".into(),
                json!({"sessionId":"original"}),
                json!({"sessionId":session,"toolCall":{"toolCallId":id}}),
            )
        };
        tools.observe(&tool("history"));
        tools.start_prompt(101);
        assert!(
            decision(&mut tools, "original", "history")
                .get("reportedToolInput")
                .is_none()
        );
        tools.observe(&tool("current"));
        assert!(
            decision(&mut tools, "different", "current")
                .get("reportedToolInput")
                .is_none()
        );
        assert_eq!(
            decision(&mut tools, "original", "current")["reportedToolInput"],
            "fixture"
        );
        tools.observe(&tool("previous"));
        tools.observe(&tool("with-output"));
        tools.observe(
            &json!({"update":{"toolCallId":"with-output","_meta":{"terminal_output":{
                "terminal_id":"term","data":"fixture output"
            }}}}),
        );
        assert!(
            decision(&mut tools, "original", "with-output")
                .get("reportedToolInput")
                .is_none()
        );
        tools.finish_prompt(101, false);
        assert!(
            decision(&mut tools, "original", "previous")
                .get("reportedToolInput")
                .is_none()
        );
    }

    #[test]
    fn stopped_tool_close_invalidates_for_reported_output_without_a_tool_update_label() {
        for (kind, extension) in [
            (None, "terminal_output"),
            (Some("agent_message_chunk"), "terminal_output_delta"),
        ] {
            let life = ConnectionLife::new();
            life.ready().unwrap();
            let mut tools = ToolActivity::new(life.clone());
            tools.start_prompt(13);
            tools.observe(&json!({"update":{"sessionUpdate":"tool_call","toolCallId":"exact"}}));
            tools.observe_permission("held", &json!({"toolCallId":"exact"}));
            tools.cancel_first_permission(true);
            tools.finish_prompt(13, true);
            assert_eq!(tools.stopped_close(), Some(("exact", 13)));

            let mut output = json!({"update":{"toolCallId":"exact","_meta":{}}});
            output["update"]["_meta"][extension] = json!({"terminal_id":"tty","data":"worked"});
            if let Some(kind) = kind {
                output["update"]["sessionUpdate"] = json!(kind);
            }
            assert_eq!(
                crate::acp_client::terminal_output::output_event(&output).unwrap()["data"],
                "worked"
            );
            assert!(tools.observe(&output).is_none());
            assert!(tools.stopped_close().is_none());
            assert!(tools.busy());
            assert_eq!(life.work.load(Ordering::SeqCst), 1);
        }
    }

    #[test]
    fn tool_call_default_status_from_official_sdk_retains_pending_work() {
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let mut tools = ToolActivity::new(life.clone());
        tools.begin_live();
        let envelope = serde_json::to_value(SessionNotification::new(
            "session",
            SessionUpdate::ToolCall(ToolCall::new("pending-default", "Preparing a tool")),
        ))
        .unwrap();
        assert!(envelope["update"].get("status").is_none());
        let event = tools
            .observe(&envelope)
            .expect("omitted initial status means pending");
        assert_eq!(event["toolCallIds"], json!(["pending-default"]));
        assert_eq!(life.work.load(Ordering::SeqCst), 1);
        // Only the initial announcement has a pending default. A partial
        // update without status neither invents a new tool nor ends one.
        let partial =
            |id: &str| json!({"update":{"sessionUpdate":"tool_call_update","toolCallId":id}});
        assert!(tools.observe(&partial("unannounced")).is_none());
        assert!(tools.observe(&partial("pending-default")).is_none());
        assert_eq!(tools.event()["toolCallIds"], json!(["pending-default"]));
        tools.observe(&json!({"update":{"sessionUpdate":"tool_call_update","toolCallId":"pending-default","status":"completed"}}));
        assert_eq!(life.work.load(Ordering::SeqCst), 0);
    }
    #[test]
    fn replay_partial_unknown_and_duplicate_statuses_keep_truthful_ownership() {
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let mut tools = ToolActivity::new(life.clone());
        let update = |id: &str, status: Value| json!({"update":{"sessionUpdate":"tool_call_update","toolCallId":id,"status":status}});
        assert!(
            tools
                .observe(&update("history", json!("in_progress")))
                .is_none()
        );
        assert!(!tools.busy());
        tools.begin_live();
        assert!(tools.observe(&update("a", json!("pending"))).is_some());
        assert!(tools.observe(&update("a", json!("pending"))).is_none());
        tools.observe(&update("b", json!("in_progress")));
        assert_eq!(life.work.load(Ordering::SeqCst), 1);
        tools.observe(&update("a", Value::Null));
        tools.observe(&update("a", json!("future-status")));
        assert_eq!(tools.event()["toolCallIds"], json!(["a", "b"]));
        tools.observe(&update("b", json!("failed")));
        assert!(tools.busy());
        tools.observe(&update("a", json!("completed")));
        assert!(!tools.busy());
        assert_eq!(life.work.load(Ordering::SeqCst), 0);
    }
}
