use serde_json::{Value, json};
use std::{collections::HashSet, sync::Mutex};

pub(in crate::acp_client) const KIND: &str = "historyMessageImages";
pub(in crate::acp_client) const TOOL_OUTCOMES_KIND: &str = "historyToolOutcomes";
const TARGET_LIMIT: usize = 4096;

#[derive(Default)]
struct IdSet {
    ids: HashSet<String>,
    overflowed: bool,
}

impl IdSet {
    fn collect(&mut self, id: &str) {
        if self.overflowed {
            return;
        }
        if self.ids.len() == TARGET_LIMIT && !self.ids.contains(id) {
            self.overflowed = true;
            self.ids.clear();
        } else {
            self.ids.insert(id.to_owned());
        }
    }

    fn sorted(self) -> Vec<String> {
        let mut ids: Vec<_> = self.ids.into_iter().collect();
        ids.sort_unstable();
        ids
    }
}

#[derive(Default)]
struct CapturedIds {
    messages: IdSet,
    tools: IdSet,
}

#[derive(Default)]
pub(in crate::acp_client) struct Targets {
    pub message_ids: Vec<String>,
    pub tool_ids: Vec<String>,
}

/// Collect exact original identities from this opening's ordinary replay.
pub(in crate::acp_client) struct Replay {
    session: String,
    ids: Mutex<Option<CapturedIds>>,
}

impl Replay {
    pub(in crate::acp_client) fn new(session: String) -> Self {
        Self {
            session,
            ids: Mutex::new(Some(CapturedIds::default())),
        }
    }

    pub(in crate::acp_client) fn observe(&self, event: &Value) {
        if event.get("sessionId").and_then(Value::as_str) != Some(self.session.as_str()) {
            return;
        }
        let Some(update) = event.get("update") else {
            return;
        };
        let (id, for_tool) = match update.get("sessionUpdate").and_then(Value::as_str) {
            Some("user_message_chunk") => (update.get("messageId"), false),
            Some("tool_call" | "tool_call_update")
                if matches!(
                    update.get("status").and_then(Value::as_str),
                    Some("failed" | "cancelled")
                ) =>
            {
                (update.get("toolCallId"), true)
            }
            _ => return,
        };
        let Some(id) = id.and_then(Value::as_str) else {
            return;
        };
        if !(if for_tool { tool_id(id) } else { uuid(id) }) {
            return;
        }
        if let Ok(mut capture) = self.ids.lock()
            && let Some(ids) = capture.as_mut()
        {
            let matching = if for_tool {
                &mut ids.tools
            } else {
                &mut ids.messages
            };
            matching.collect(id);
        }
    }

    pub(in crate::acp_client) fn finish(&self) -> Targets {
        self.ids
            .lock()
            .ok()
            .and_then(|mut capture| capture.take())
            .map(|ids| Targets {
                message_ids: ids.messages.sorted(),
                tool_ids: ids.tools.sorted(),
            })
            .unwrap_or_default()
    }
}

fn tool_id(id: &str) -> bool {
    id.len() <= 128
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b':'))
}

fn uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

pub(in crate::acp_client) fn events(
    supplement: super::super::qoder_history::HistorySupplement,
    token: &str,
    connection: &str,
    session: &str,
    cwd: &str,
) -> Vec<Value> {
    let mut events = Vec::with_capacity(2);
    if !supplement.images.is_empty() {
        events.push(json!({"kind":KIND,"openToken":token,"connectionId":connection,"sessionId":session,"cwd":cwd,"images":supplement.images}));
    }
    if !supplement.tool_outcomes.is_empty() {
        events.push(json!({"kind":TOOL_OUTCOMES_KIND,"openToken":token,"connectionId":connection,"sessionId":session,"cwd":cwd,"outcomes":supplement.tool_outcomes}));
    }
    events
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_user_ids_are_taken_once_and_foreign_updates_are_ignored() {
        let replay = Replay::new("our-session".into());
        let id = "3a848871-94d0-4531-aa26-3a6380b6f549";
        let update = |session: &str, role: &str, message: &str| json!({"sessionId":session,"update":{"sessionUpdate":role,"messageId":message}});
        replay.observe(&update("other-session", "user_message_chunk", id));
        replay.observe(&update("our-session", "agent_message_chunk", id));
        replay.observe(&update("our-session", "user_message_chunk", "missing-id"));
        let message = update("our-session", "user_message_chunk", id);
        replay.observe(&message);
        replay.observe(&message);
        assert_eq!(replay.finish().message_ids, [id]);
        replay.observe(&message);
        assert!(replay.finish().message_ids.is_empty());
    }

    #[test]
    fn tool_targets_only_include_exact_failed_or_cancelled_replay_in_the_original_session() {
        let replay = Replay::new("our-session".into());
        let input = |session: &str, id: &str, status: &str| json!({"sessionId":session,"update":{"sessionUpdate":"tool_call_update","toolCallId":id,"status":status}});
        replay.observe(&input("other-session", "call_0", "failed"));
        replay.observe(&input("our-session", "call_1", "completed"));
        replay.observe(&input("our-session", "call_2", "cancelled"));
        replay.observe(&input("our-session", "call_3", "failed"));
        replay.observe(&input("our-session", "call_3", "failed"));
        assert_eq!(replay.finish().tool_ids, ["call_2", "call_3"]);
    }

    #[test]
    fn peer_cannot_mint_a_local_history_image_event() {
        for kind in [KIND, TOOL_OUTCOMES_KIND] {
            let peer = json!({"kind":kind,"update":{},"sessionId":"our-session"});
            let guarded = crate::acp_client::tool_media::guard_notification(peer.clone());
            assert_eq!(guarded["kind"], "notification");
            assert_eq!(guarded["params"], peer);
        }
    }
}
