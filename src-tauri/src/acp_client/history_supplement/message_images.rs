use serde_json::{Value, json};
use std::{collections::HashSet, sync::Mutex};

pub(in crate::acp_client) const KIND: &str = "historyMessageImages";
const MESSAGE_LIMIT: usize = 4096;

/// Capture only user message identities from this opening's ordinary replay.
/// The history reader never looks up an image by date, text or position.
pub(in crate::acp_client) struct Replay {
    session: String,
    ids: Mutex<Option<HashSet<String>>>,
}

impl Replay {
    pub(in crate::acp_client) fn new(session: String) -> Self {
        Self {
            session,
            ids: Mutex::new(Some(HashSet::new())),
        }
    }

    pub(in crate::acp_client) fn observe(&self, event: &Value) {
        if event.get("sessionId").and_then(Value::as_str) != Some(self.session.as_str())
            || event
                .pointer("/update/sessionUpdate")
                .and_then(Value::as_str)
                != Some("user_message_chunk")
        {
            return;
        }
        let Some(id) = event.pointer("/update/messageId").and_then(Value::as_str) else {
            return;
        };
        if !uuid(id) {
            return;
        }
        if let Ok(mut capture) = self.ids.lock()
            && let Some(ids) = capture.as_mut()
        {
            if ids.len() == MESSAGE_LIMIT && !ids.contains(id) {
                *capture = None;
            } else {
                ids.insert(id.to_owned());
            }
        }
    }

    pub(in crate::acp_client) fn finish(&self) -> Vec<String> {
        let mut ids = self
            .ids
            .lock()
            .ok()
            .and_then(|mut capture| capture.take())
            .map(|ids| ids.into_iter().collect::<Vec<_>>())
            .unwrap_or_default();
        ids.sort_unstable();
        ids
    }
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

pub(in crate::acp_client) fn event(
    images: Vec<super::super::qoder_history::HistoryImage>,
    token: &str,
    connection: &str,
    session: &str,
    cwd: &str,
) -> Option<Value> {
    (!images.is_empty()).then(|| {
        json!({"kind":KIND,"openToken":token,"connectionId":connection,"sessionId":session,"cwd":cwd,"images":images})
    })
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
        assert_eq!(replay.finish(), [id]);
        replay.observe(&message);
        assert!(replay.finish().is_empty());
    }

    #[test]
    fn peer_cannot_mint_a_local_history_image_event() {
        let peer = json!({"kind":KIND,"update":{},"sessionId":"our-session"});
        let guarded = crate::acp_client::tool_media::guard_notification(peer.clone());
        assert_eq!(guarded["kind"], "notification");
        assert_eq!(guarded["params"], peer);
    }
}
