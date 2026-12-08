//! The reply and completion for one fixed plain-text App Server turn.
use super::{
    Code, Event, Receipt, Reply, Result, object, objects, read, selection, valid_thread_id,
};
use serde::{Deserialize, de::IgnoredAny};
use serde_json::{Value, json};

const MAX_INPUT: usize = 512;
const MAX_REPLY: usize = 16 * 1024;
const MAX_ITEMS: usize = 32;

pub(in crate::acp_client::codex_daily) fn valid_text(input: &str) -> bool {
    selection(input, MAX_INPUT) && !input.starts_with('/')
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Turn {
    id: String,
    root_turn_id: Option<String>,
    status: String,
    error: Option<IgnoredAny>,
    #[serde(deserialize_with = "objects")]
    items: Vec<Item>,
    items_view: ItemsView,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum ItemsView {
    NotLoaded,
    Summary,
    Full,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Item {
    UserMessage {
        id: String,
        content: Vec<Input>,
    },
    AgentMessage {
        id: String,
        text: String,
        phase: Option<Phase>,
        questions: Option<IgnoredAny>,
        memory_citation: Option<IgnoredAny>,
        delivery: Option<IgnoredAny>,
    },
    Reasoning {
        id: String,
    },
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Input {
    Text {
        text: String,
        #[serde(default, alias = "text_elements")]
        text_elements: Vec<IgnoredAny>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Commentary,
    PartialAnswer,
    FinalAnswer,
}

#[derive(Deserialize)]
struct TurnResult {
    #[serde(deserialize_with = "object")]
    turn: Turn,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnEvent {
    thread_id: String,
    #[serde(deserialize_with = "object")]
    turn: Turn,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemEvent {
    thread_id: String,
    turn_id: String,
    #[serde(deserialize_with = "object")]
    item: Item,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnRelated {
    thread_id: String,
    turn_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemRelated {
    thread_id: String,
    turn_id: String,
    item_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModerationMetadata {
    thread_id: String,
    turn_id: String,
    #[serde(rename = "metadata", deserialize_with = "Deserialize::deserialize")]
    _metadata: IgnoredAny,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SafetyBuffering {
    thread_id: String,
    turn_id: String,
    model: String,
    #[serde(rename = "fasterModel")]
    _faster_model: Option<String>,
    #[serde(rename = "showBufferingUi")]
    _show_buffering_ui: bool,
    #[serde(rename = "useCases")]
    _use_cases: Vec<String>,
    #[serde(rename = "reasons")]
    _reasons: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadStateChanged {
    thread_id: String,
    #[serde(deserialize_with = "object")]
    read_state: ReadState,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadState {
    #[serde(rename = "revision")]
    _revision: String,
    first_unread: Option<UnreadPosition>,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum UnreadPosition {
    ThreadStart,
    Turn { turn_id: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnsPage {
    #[serde(deserialize_with = "objects")]
    data: Vec<Turn>,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    next_cursor: Option<String>,
}

pub(in super::super) struct TextReplay {
    pub(in super::super) turn_id: String,
    pub(in super::super) user_text: String,
    pub(in super::super) assistant_text: String,
}

pub(super) fn verify_turn_usage(line: &[u8], thread: &str, turn: &str) -> Result<()> {
    let event = read::<Event<TurnRelated>>(line)?.params;
    if event.thread_id != thread || event.turn_id != turn {
        return Err(Code::InvalidOutput.into());
    }
    Ok(())
}

fn plain_reply(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= MAX_REPLY
        && !value
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
}

struct Message {
    id: String,
    text: String,
}

#[derive(Default)]
struct TextItems {
    user: Option<Message>,
    final_reply: Option<Message>,
    unknown_reply: Option<Message>,
}

fn save_once(slot: &mut Option<Message>, id: String, text: String) -> Result<()> {
    if let Some(previous) = slot {
        if previous.id != id || previous.text != text {
            return Err(Code::InvalidOutput.into());
        }
    } else {
        *slot = Some(Message { id, text });
    }
    Ok(())
}

impl TextItems {
    fn item(&mut self, item: Item, completed: bool, expected_input: Option<&str>) -> Result<()> {
        let id = match &item {
            Item::UserMessage { id, .. }
            | Item::AgentMessage { id, .. }
            | Item::Reasoning { id } => id,
        };
        if !selection(id, 256) {
            return Err(Code::InvalidOutput.into());
        }
        match item {
            Item::UserMessage { id, content } => {
                let [
                    Input::Text {
                        text,
                        text_elements,
                    },
                ] = content.as_slice()
                else {
                    return Err(Code::InvalidOutput.into());
                };
                if !text_elements.is_empty()
                    || !selection(text, MAX_INPUT)
                    || expected_input.is_some_and(|expected| expected != text)
                {
                    return Err(Code::InvalidOutput.into());
                }
                save_once(&mut self.user, id, text.clone())
            }
            Item::AgentMessage {
                id,
                text,
                phase,
                questions,
                memory_citation,
                delivery,
            } => {
                if questions.is_some() || memory_citation.is_some() || delivery.is_some() {
                    return Err(Code::InvalidOutput.into());
                }
                if !completed || matches!(phase, Some(Phase::Commentary | Phase::PartialAnswer)) {
                    return Ok(());
                }
                if !plain_reply(&text) {
                    return Err(Code::InvalidOutput.into());
                }
                let reply = if phase.is_some() {
                    &mut self.final_reply
                } else {
                    &mut self.unknown_reply
                };
                save_once(reply, id, text)
            }
            Item::Reasoning { .. } => Ok(()),
        }
    }

    fn reply(self) -> Result<String> {
        self.final_reply
            .or(self.unknown_reply)
            .map(|reply| reply.text)
            .ok_or_else(|| Code::InvalidOutput.into())
    }
}

impl Turn {
    fn check(&self, status: &str) -> Result<()> {
        if !valid_thread_id(&self.id)
            || self
                .root_turn_id
                .as_ref()
                .is_some_and(|root| root != &self.id)
            || self.status != status
            || self.error.is_some()
            || self.items.len() > MAX_ITEMS
        {
            return Err(Code::InvalidOutput.into());
        }
        Ok(())
    }
}

pub(super) fn read_history(line: &[u8], expected_turn: Option<&str>) -> Result<Option<TextReplay>> {
    let Reply { result: page } = read::<Reply<TurnsPage>>(line)?;
    if page.next_cursor.is_some() {
        return Err(Code::InvalidOutput.into());
    }
    let Some(expected_turn) = expected_turn else {
        return if page.data.is_empty() {
            Ok(None)
        } else {
            Err(Code::InvalidOutput.into())
        };
    };
    let [turn]: [Turn; 1] = page.data.try_into().map_err(|_| Code::InvalidOutput)?;
    turn.check("completed")?;
    if turn.id != expected_turn || turn.items_view != ItemsView::Full {
        return Err(Code::InvalidOutput.into());
    }
    let mut messages = TextItems::default();
    for item in turn.items {
        messages.item(item, true, None)?;
    }
    let user_text = messages.user.take().ok_or(Code::InvalidOutput)?.text;
    Ok(Some(TextReplay {
        turn_id: turn.id,
        user_text,
        assistant_text: messages.reply()?,
    }))
}

type Approval = Box<dyn FnOnce(&Receipt) -> Result<()> + Send>;

pub(super) struct TextTurn {
    input: String,
    approval: Option<Approval>,
    turn_id: Option<String>,
    ack: bool,
    started: bool,
    completed: bool,
    attempted: bool,
    items: TextItems,
}

impl TextTurn {
    pub(super) fn new(
        input: &str,
        approval: impl FnOnce(&Receipt) -> Result<()> + Send + 'static,
    ) -> Result<Self> {
        if !valid_text(input) {
            return Err(Code::InvalidRequest.into());
        }
        Ok(Self {
            input: input.into(),
            approval: Some(Box::new(approval)),
            turn_id: None,
            ack: false,
            started: false,
            completed: false,
            attempted: false,
            items: TextItems::default(),
        })
    }

    pub(super) fn approve(&mut self, receipt: &Receipt) -> Result<Value> {
        self.approval.take().ok_or(Code::InvalidRequest)?(receipt)?;
        Ok(
            json!({"threadId":receipt.thread_id,"input":[{"type":"text","text":self.input,"text_elements":[]}],"environments":[]}),
        )
    }

    pub(super) fn attempted(&self) -> bool {
        self.attempted
    }

    pub(super) fn matches_turn_for_diagnostics(&self, id: &str) -> bool {
        valid_thread_id(id) && self.turn_id.as_deref().is_none_or(|known| known == id)
    }

    pub(super) fn record_write(&mut self) {
        self.attempted = true;
    }

    pub(super) fn completed(&self) -> bool {
        self.ack && self.completed
    }

    fn same_turn(&mut self, id: &str) -> Result<()> {
        if !valid_thread_id(id) || self.turn_id.as_ref().is_some_and(|known| known != id) {
            return Err(Code::InvalidOutput.into());
        }
        if self.turn_id.is_none() {
            self.turn_id = Some(id.into());
        }
        Ok(())
    }

    pub(super) fn acknowledge(&mut self, line: &[u8]) -> Result<()> {
        if self.ack {
            return Err(Code::InvalidOutput.into());
        }
        let turn = read::<Reply<TurnResult>>(line)?.result.turn;
        turn.check("inProgress")?;
        self.same_turn(&turn.id)?;
        for item in turn.items {
            self.items.item(item, false, Some(&self.input))?;
        }
        self.ack = true;
        Ok(())
    }

    fn identity(
        &mut self,
        actual_thread: &str,
        expected_thread: &str,
        turn_id: &str,
    ) -> Result<()> {
        if actual_thread != expected_thread {
            return Err(Code::InvalidOutput.into());
        }
        self.same_turn(turn_id)
    }

    pub(super) fn notification(
        &mut self,
        method: &str,
        thread: &str,
        model: &str,
        line: &[u8],
    ) -> Result<()> {
        match method {
            "turn/started" | "turn/completed" => {
                let event = read::<Event<TurnEvent>>(line)?.params;
                self.identity(&event.thread_id, thread, &event.turn.id)?;
                let terminal = method == "turn/completed";
                if self.completed || (!terminal && self.started) {
                    return Err(Code::InvalidOutput.into());
                }
                event
                    .turn
                    .check(if terminal { "completed" } else { "inProgress" })?;
                for item in event.turn.items {
                    self.items.item(item, terminal, Some(&self.input))?;
                }
                if terminal {
                    self.completed = true;
                } else {
                    self.started = true;
                }
                Ok(())
            }
            "item/started" | "item/completed" if !self.completed => {
                let item = read::<Event<ItemEvent>>(line)?.params;
                self.identity(&item.thread_id, thread, &item.turn_id)?;
                self.items
                    .item(item.item, method == "item/completed", Some(&self.input))
            }
            "item/agentMessage/delta"
            | "item/reasoning/summaryTextDelta"
            | "item/reasoning/summaryPartAdded"
            | "item/reasoning/textDelta"
                if !self.completed =>
            {
                let item = read::<Event<ItemRelated>>(line)?.params;
                if !selection(&item.item_id, 256) {
                    return Err(Code::InvalidOutput.into());
                }
                self.identity(&item.thread_id, thread, &item.turn_id)
            }
            "thread/tokenUsage/updated" => {
                let event = read::<Event<TurnRelated>>(line)?.params;
                self.identity(&event.thread_id, thread, &event.turn_id)
            }
            "turn/moderationMetadata" => {
                // This notice carries presentation metadata. Codex remains
                // responsible for moderation and the actual terminal result.
                let event = read::<Event<ModerationMetadata>>(line)?.params;
                self.identity(&event.thread_id, thread, &event.turn_id)
            }
            "model/safetyBuffering/updated" => {
                // This exchange holds all text until the verified terminal
                // result. Never act on the alternative model suggestion.
                let event = read::<Event<SafetyBuffering>>(line)?.params;
                if event.model != model {
                    return Err(Code::SelectionChanged.into());
                }
                self.identity(&event.thread_id, thread, &event.turn_id)
            }
            "thread/readState/changed" => {
                let event = read::<Event<ReadStateChanged>>(line)?.params;
                if event.thread_id != thread
                    || matches!(event.read_state.first_unread, Some(UnreadPosition::Turn { turn_id }) if !valid_thread_id(&turn_id))
                {
                    return Err(Code::InvalidOutput.into());
                }
                // The first unread position may point to an earlier turn.
                Ok(())
            }
            _ => Err(Code::InvalidOutput.into()),
        }
    }

    pub(super) fn finish(self) -> Result<(String, String)> {
        if !self.completed() || self.items.user.is_none() {
            return Err(Code::InvalidOutput.into());
        }
        Ok((
            self.turn_id.ok_or(Code::InvalidOutput)?,
            self.items.reply()?,
        ))
    }
}
