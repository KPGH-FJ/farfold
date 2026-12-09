//! Fixed, bounded App Server exchange for an owned, unsent Codex thread.
use super::super::extension_inventory::{Code, Result, output, process::FixedExchange};
use serde::{
    Deserialize, Deserializer,
    de::{IgnoredAny, MapAccess, Visitor, value::MapAccessDeserializer},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fmt::{self, Write as _},
    io,
    marker::PhantomData,
    path::{Component, Path, PathBuf},
    time::Instant,
};

const PROVIDER: &str = "openai";

#[path = "wire_text.rs"]
mod text;
pub(super) use text::TextReplay;
use text::TextTurn;
#[cfg(target_os = "macos")]
pub(super) use text::valid_text;

#[derive(Deserialize)]
struct Header<'a> {
    #[serde(default, deserialize_with = "non_null")]
    id: Option<u64>,
    #[serde(borrow, default, deserialize_with = "non_null")]
    method: Option<&'a str>,
    #[serde(default, deserialize_with = "non_null")]
    result: Option<IgnoredAny>,
    #[serde(default, deserialize_with = "non_null")]
    error: Option<RpcError>,
}

#[derive(Deserialize)]
struct RpcError {
    code: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ErrorNotice {
    thread_id: String,
    turn_id: String,
    will_retry: bool,
    #[serde(deserialize_with = "object")]
    error: TurnError,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnError {
    codex_error_info: Option<Value>,
}

type ErrorDiagnostic = (&'static str, Option<u16>, bool);

impl ErrorNotice {
    fn diagnostic(&self) -> ErrorDiagnostic {
        let (name, status) = match self.error.codex_error_info.as_ref() {
            Some(Value::String(code)) => (
                match code.as_str() {
                    "unauthorized" => "unauthorized",
                    "badRequest" => "bad_request",
                    "rateLimitExceeded" => "rate_limit",
                    "usageLimitExceeded" => "usage_limit",
                    "modelNotFound" => "model_not_found",
                    "serverOverloaded" => "server_overloaded",
                    "internalServerError" => "internal_server_error",
                    "sandboxError" => "sandbox_error",
                    _ => "unknown",
                },
                None,
            ),
            Some(Value::Object(code)) if code.len() == 1 => {
                let (key, detail) = code.iter().next().expect("one error variant");
                let name = match key.as_str() {
                    "httpConnectionFailed" => "http_connection_failed",
                    "responseStreamConnectionFailed" => "stream_connection_failed",
                    "responseStreamDisconnected" => "stream_disconnected",
                    "responseTooManyFailedAttempts" => "stream_attempts_exhausted",
                    _ => "unknown",
                };
                let status = (name != "unknown")
                    .then(|| detail.get("httpStatusCode")?.as_u64())
                    .flatten()
                    .filter(|code| (100..=599).contains(code))
                    .map(|code| code as u16);
                (name, status)
            }
            _ => ("unknown", None),
        };
        (name, status, self.will_retry)
    }
}

#[derive(Deserialize)]
#[serde(bound(deserialize = "T: Deserialize<'de>"))]
struct Reply<T> {
    #[serde(deserialize_with = "object")]
    result: T,
}

#[derive(Deserialize)]
#[serde(bound(deserialize = "T: Deserialize<'de>"))]
struct Event<T> {
    #[serde(deserialize_with = "object")]
    params: T,
}

fn non_null<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> std::result::Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

// Serde accepts positional arrays for structs; this protocol has named objects.
fn object<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> std::result::Result<T, D::Error> {
    struct Named<T>(PhantomData<T>);
    impl<'de, T: Deserialize<'de>> Visitor<'de> for Named<T> {
        type Value = T;
        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("a JSON object")
        }
        fn visit_map<A: MapAccess<'de>>(self, map: A) -> std::result::Result<T, A::Error> {
            T::deserialize(MapAccessDeserializer::new(map))
        }
    }
    d.deserialize_map(Named(PhantomData))
}

fn objects<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> std::result::Result<Vec<T>, D::Error> {
    #[derive(Deserialize)]
    #[serde(bound(deserialize = "T: Deserialize<'de>"))]
    struct Entry<T>(#[serde(deserialize_with = "object")] T);
    Ok(Vec::<Entry<T>>::deserialize(d)?
        .into_iter()
        .map(|entry| entry.0)
        .collect())
}

fn read<'de, T: Deserialize<'de>>(line: &'de [u8]) -> Result<T> {
    serde_json::from_slice(line).map_err(|_| Code::InvalidOutput.into())
}

fn keep_source_fields(value: &mut Value) {
    match value {
        Value::Object(fields) => fields.retain(|name, value| {
            let key = name.replace(['-', '_'], "").to_ascii_lowercase();
            if matches!(
                key.as_str(),
                "apikey"
                    | "auth"
                    | "authorization"
                    | "proxyauthorization"
                    | "token"
                    | "accesstoken"
                    | "refreshtoken"
                    | "bearertoken"
                    | "sessiontoken"
                    | "idtoken"
                    | "password"
                    | "secret"
                    | "clientsecret"
                    | "credential"
                    | "credentials"
                    | "cookie"
                    | "cookies"
                    | "setcookie"
                    | "headers"
                    | "requestheaders"
                    | "responseheaders"
                    | "error"
                    | "errormessage"
                    | "errorbody"
                    | "finalerror"
                    | "diagnostic"
                    | "diagnostics"
                    | "stack"
                    | "stacktrace"
                    | "responsebody"
            ) {
                return false;
            }
            keep_source_fields(value);
            true
        }),
        Value::Array(entries) => entries.iter_mut().for_each(keep_source_fields),
        _ => {}
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Initialize {
    user_agent: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Accounts {
    active_session_id: Option<String>,
    #[serde(deserialize_with = "objects")]
    sessions: Vec<Account>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    session_id: String,
    is_active: bool,
    user_id: Option<String>,
    selected_workspace_account_id: Option<String>,
    #[serde(deserialize_with = "objects")]
    workspaces: Vec<Workspace>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Workspace {
    account_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AccountUpdate {
    auth_mode: String,
    reason: String,
    #[serde(rename = "planType")]
    _plan_type: Option<String>,
}

impl Accounts {
    fn identity(&self) -> Result<AccountIdentity> {
        let current = self
            .active_session_id
            .as_deref()
            .filter(|value| selection(value, 256))
            .ok_or(Code::Unavailable)?;
        let mut active = self
            .sessions
            .iter()
            .filter(|session| session.session_id == current || session.is_active);
        let one = active.next().ok_or(Code::Unavailable)?;
        if !one.is_active || one.session_id != current || active.next().is_some() {
            return Err(Code::InvalidOutput.into());
        }
        let user = one
            .user_id
            .as_deref()
            .filter(|value| selection(value, 256))
            .ok_or(Code::Unavailable)?;
        let workspace = one
            .selected_workspace_account_id
            .as_deref()
            .filter(|value| selection(value, 256))
            .ok_or(Code::Unavailable)?;
        // Offline cached workspaces may be empty. A nonempty inventory must
        // independently identify the workspace reported by the active account.
        if !one.workspaces.is_empty()
            && one
                .workspaces
                .iter()
                .filter(|entry| entry.account_id == workspace)
                .count()
                != 1
        {
            return Err(Code::InvalidOutput.into());
        }
        Ok(AccountIdentity {
            user_id: user.into(),
            workspace_id: workspace.into(),
        })
    }
}

/// Values are read from the vendor's cached account response and kept in this
/// process. A separately signed-in profile can have a different login ID.
#[derive(PartialEq, Eq)]
pub(super) struct AccountIdentity {
    user_id: String,
    workspace_id: String,
}

impl AccountIdentity {
    pub(super) fn fingerprint(&self) -> String {
        let mut digest = Sha256::new();
        digest.update(b"Farfold Codex App Server ChatGPT account\0");
        for value in [&self.user_id, &self.workspace_id] {
            digest.update((value.len() as u64).to_be_bytes());
            digest.update(value.as_bytes());
        }
        let mut fingerprint = String::with_capacity(64);
        for byte in digest.finalize() {
            let _ = write!(fingerprint, "{byte:02x}");
        }
        fingerprint
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ThreadResult {
    #[serde(deserialize_with = "object")]
    thread: Thread,
    #[serde(default)]
    runtime_workspace_roots: Vec<String>,
    #[serde(flatten)]
    settings: Settings,
}

#[derive(Deserialize)]
struct ThreadMetadata {
    #[serde(deserialize_with = "object")]
    thread: Thread,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    model: String,
    model_provider: String,
    #[serde(alias = "effort")]
    reasoning_effort: String,
    approval_policy: String,
    approvals_reviewer: String,
    cwd: String,
    #[serde(alias = "sandboxPolicy", deserialize_with = "object")]
    sandbox: Sandbox,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsChanged {
    thread_id: String,
    #[serde(deserialize_with = "object")]
    thread_settings: TextSettings,
}

#[derive(Deserialize)]
struct TextSettings {
    // The short-text request explicitly disables all execution environments.
    environments: [IgnoredAny; 0],
    #[serde(flatten)]
    settings: Settings,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Sandbox {
    #[serde(rename = "type")]
    kind: String,
    network_access: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Thread {
    id: String,
    session_id: String,
    cwd: String,
    ephemeral: bool,
    name: Option<String>,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    path: Option<PathBuf>,
    turns: [IgnoredAny; 0],
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Related {
    thread_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ThreadStatus {
    thread_id: String,
    #[serde(deserialize_with = "object")]
    status: Status,
}

#[derive(Deserialize)]
struct Status {
    #[serde(rename = "type")]
    kind: String,
    #[serde(rename = "activeFlags")]
    active_flags: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TitleChanged {
    thread_id: String,
    thread_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolStartup {
    thread_id: String,
    status: ToolStartupState,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum ToolStartupState {
    Starting,
    Failed,
    Cancelled,
    Ready,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

fn selection(value: &str, limit: usize) -> bool {
    !value.is_empty()
        && value.len() <= limit
        && value.trim() == value
        && !value.chars().any(char::is_control)
}

fn lower_hex(byte: u8) -> bool {
    byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
}

fn valid_thread_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                lower_hex(byte)
            }
        })
}

fn valid_path(path: &Path) -> bool {
    path.is_absolute()
        && path
            .components()
            .all(|component| matches!(component, Component::RootDir | Component::Normal(_)))
}

enum Operation {
    Account,
    Start {
        title: String,
        account_sha256: String,
    },
    Resume {
        account_sha256: String,
    },
    ResumeText {
        account_sha256: String,
        turn_id: String,
    },
    ShortText {
        account_sha256: String,
        turn: Box<TextTurn>,
    },
}

impl Operation {
    fn expected_account(&self) -> Option<&str> {
        match self {
            Self::Start { account_sha256, .. }
            | Self::Resume { account_sha256 }
            | Self::ResumeText { account_sha256, .. }
            | Self::ShortText { account_sha256, .. } => Some(account_sha256),
            Self::Account => None,
        }
    }
}

#[derive(Clone, Copy, PartialEq, PartialOrd)]
enum Step {
    Initialize = 1,
    Accounts,
    Open,
    Persist,
    ReadPersisted,
    ReadTextHistory,
    VerifyAccount,
    SendText,
    VerifyTextAccount,
    Done,
}

pub(super) struct Receipt {
    pub(super) thread_id: String,
    pub(super) account_sha256: String,
    pub(super) cwd: String,
    pub(super) model: String,
    pub(super) effort: String,
    pub(super) provider: &'static str,
    pub(super) path: Option<PathBuf>,
    pub(super) replay: Option<TextReplay>,
    pub(super) source_events: Vec<Value>,
}

pub(super) struct TextReceipt {
    pub(super) session: Receipt,
    pub(super) turn_id: String,
    pub(super) text: String,
}

pub(super) struct Exchange {
    operation: Operation,
    step: Step,
    cwd: String,
    model: String,
    effort: String,
    history_root: PathBuf,
    thread_id: Option<String>,
    path: Option<PathBuf>,
    account: Option<AccountIdentity>,
    replay: Option<TextReplay>,
    source_events: Vec<Value>,
    pending: Vec<u8>,
    written: usize,
    failed_frame: Option<&'static str>,
    failed_error_notice: Option<ErrorDiagnostic>,
    first_error_notice_at: Option<Instant>,
    process_termination_started_at: Option<Instant>,
}

impl Exchange {
    #[cfg(any(target_os = "macos", test))]
    pub(super) fn failed_frame(&self) -> Option<&'static str> {
        self.failed_frame
    }

    #[cfg(any(target_os = "macos", test))]
    pub(super) fn failed_error_notice(&self) -> Option<ErrorDiagnostic> {
        self.failed_error_notice
    }

    #[cfg(any(target_os = "macos", test))]
    pub(super) fn first_error_notice_at(&self) -> Option<Instant> {
        self.first_error_notice_at
    }

    pub(super) fn process_termination_started_at(&self) -> Option<Instant> {
        self.process_termination_started_at
    }

    #[cfg(target_os = "macos")]
    pub(super) fn stage(&self) -> &'static str {
        match self.step {
            Step::Initialize => "initialize",
            Step::Accounts => "account",
            Step::Open => "open",
            Step::Persist => "name",
            Step::ReadPersisted => "read",
            Step::ReadTextHistory => "read_text_history",
            Step::VerifyAccount => "verify_account",
            Step::SendText => "text_turn",
            Step::VerifyTextAccount => "verify_text_account",
            Step::Done => "close",
        }
    }
    pub(super) fn account() -> Result<Self> {
        Self::new(Operation::Account, None, "", "", "", Path::new(""))
    }

    pub(super) fn start(
        cwd: &str,
        model: &str,
        effort: &str,
        title: &str,
        expected_account: &AccountIdentity,
        history_root: &Path,
    ) -> Result<Self> {
        if !selection(title, 120) {
            return Err(Code::InvalidRequest.into());
        }
        Self::new(
            Operation::Start {
                title: title.into(),
                account_sha256: expected_account.fingerprint(),
            },
            None,
            cwd,
            model,
            effort,
            history_root,
        )
    }

    pub(super) fn resume(
        cwd: &str,
        model: &str,
        effort: &str,
        id: &str,
        expected_account_sha256: &str,
        history_root: &Path,
    ) -> Result<Self> {
        Self::resume_operation(
            cwd,
            model,
            effort,
            id,
            expected_account_sha256,
            history_root,
            Operation::Resume {
                account_sha256: expected_account_sha256.into(),
            },
        )
    }

    pub(super) fn resume_text(
        cwd: &str,
        model: &str,
        effort: &str,
        id: &str,
        expected_account_sha256: &str,
        history_root: &Path,
        expected_turn_id: &str,
    ) -> Result<Self> {
        if !valid_thread_id(expected_turn_id) {
            return Err(Code::InvalidRequest.into());
        }
        Self::resume_operation(
            cwd,
            model,
            effort,
            id,
            expected_account_sha256,
            history_root,
            Operation::ResumeText {
                account_sha256: expected_account_sha256.into(),
                turn_id: expected_turn_id.into(),
            },
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn short_text(
        cwd: &str,
        model: &str,
        effort: &str,
        id: &str,
        expected_account_sha256: &str,
        history_root: &Path,
        input: &str,
        approve: impl FnOnce(&Receipt) -> Result<()> + Send + 'static,
    ) -> Result<Self> {
        let turn = Box::new(TextTurn::new(input, approve)?);
        Self::resume_operation(
            cwd,
            model,
            effort,
            id,
            expected_account_sha256,
            history_root,
            Operation::ShortText {
                account_sha256: expected_account_sha256.into(),
                turn,
            },
        )
    }

    fn resume_operation(
        cwd: &str,
        model: &str,
        effort: &str,
        id: &str,
        expected_account_sha256: &str,
        history_root: &Path,
        operation: Operation,
    ) -> Result<Self> {
        if !valid_thread_id(id)
            || expected_account_sha256.len() != 64
            || !expected_account_sha256.bytes().all(lower_hex)
        {
            return Err(Code::InvalidRequest.into());
        }
        Self::new(operation, Some(id.into()), cwd, model, effort, history_root)
    }

    fn new(
        operation: Operation,
        thread_id: Option<String>,
        cwd: &str,
        model: &str,
        effort: &str,
        history_root: &Path,
    ) -> Result<Self> {
        if !matches!(operation, Operation::Account)
            && (!valid_path(Path::new(cwd))
                || !valid_path(history_root)
                || history_root.parent().is_none()
                || !selection(cwd, 4096)
                || !selection(model, 256)
                || !selection(effort, 64))
        {
            return Err(Code::InvalidRequest.into());
        }
        let mut exchange = Self {
            operation,
            step: Step::Initialize,
            cwd: cwd.into(),
            model: model.into(),
            effort: effort.into(),
            history_root: history_root.into(),
            thread_id,
            path: None,
            account: None,
            replay: None,
            source_events: vec![],
            pending: vec![],
            written: 0,
            failed_frame: None,
            failed_error_notice: None,
            first_error_notice_at: None,
            process_termination_started_at: None,
        };
        exchange.call(Step::Initialize, "initialize", json!({
            "clientInfo":{"name":"farfold_codex_daily","title":"Farfold","version":env!("CARGO_PKG_VERSION")},
            "capabilities":{"experimentalApi":true},
        }))?;
        Ok(exchange)
    }

    fn queue(&mut self, value: Value) -> Result<()> {
        serde_json::to_writer(&mut self.pending, &value).map_err(|_| Code::InvalidRequest)?;
        self.pending.push(b'\n');
        Ok(())
    }

    fn call(&mut self, step: Step, method: &str, params: Value) -> Result<()> {
        self.step = step;
        self.queue(json!({"jsonrpc":"2.0","id":step as u64,"method":method,"params":params}))
    }

    fn read_account(&mut self, step: Step) -> Result<()> {
        self.call(
            step,
            "accountSession/list",
            json!({"refreshWorkspaceMetadata":false}),
        )
    }

    fn open(&mut self) -> Result<()> {
        match self.operation {
            Operation::Start { .. } => self.call(
                Step::Open,
                "thread/start",
                json!({
                    "model":self.model,"modelProvider":PROVIDER,"cwd":self.cwd,
                    "sandbox":"read-only","approvalPolicy":"on-request",
                    "approvalsReviewer":"user","ephemeral":false,
                    "config":{"model_reasoning_effort":self.effort,"web_search":"disabled"},
                }),
            ),
            Operation::Resume { .. }
            | Operation::ResumeText { .. }
            | Operation::ShortText { .. } => self.call(
                Step::Open,
                "thread/resume",
                // An unsent thread's saved metadata can contain no reasoning
                // effort. The server clears the process default on cold open
                // unless the resume request itself restates the saved choice.
                json!({
                    "threadId":self.thread_id,"excludeTurns":true,
                    "config":{"model_reasoning_effort":self.effort},
                }),
            ),
            Operation::Account => Err(Code::InvalidRequest.into()),
        }
    }

    fn bind_thread(&mut self, id: &str) -> Result<()> {
        if !valid_thread_id(id) {
            return Err(Code::InvalidOutput.into());
        }
        match &self.thread_id {
            Some(known) if known != id => Err(Code::InvalidOutput.into()),
            Some(_) => Ok(()),
            None => {
                self.thread_id = Some(id.into());
                Ok(())
            }
        }
    }

    fn thread(&mut self, thread: Thread, require_path: bool) -> Result<()> {
        let Thread {
            id,
            session_id,
            cwd,
            ephemeral,
            name,
            path,
            turns: [],
        } = thread;
        if id != session_id || cwd != self.cwd || ephemeral || (require_path && path.is_none()) {
            return Err(Code::InvalidOutput.into());
        }
        if self.step == Step::ReadPersisted
            && let Operation::Start { title, .. } = &self.operation
            && name.as_ref() != Some(title)
        {
            return Err(Code::InvalidOutput.into());
        }
        self.bind_thread(&id)?;
        if let Some(path) = path {
            if !valid_path(&path)
                || !path.starts_with(&self.history_root)
                || path == self.history_root
                || path.extension().and_then(|ext| ext.to_str()) != Some("jsonl")
                || !path
                    .file_stem()
                    .and_then(|stem| stem.to_str())
                    .is_some_and(|stem| stem.starts_with("rollout-") && stem.ends_with(&id))
                || self.path.as_ref().is_some_and(|known| known != &path)
            {
                return Err(Code::InvalidOutput.into());
            }
            self.path = Some(path);
        }
        Ok(())
    }

    fn settings(&self, settings: &Settings) -> Result<()> {
        if settings.model != self.model
            || settings.model_provider != PROVIDER
            || settings.cwd != self.cwd
            || settings.sandbox.kind != "readOnly"
            || settings.sandbox.network_access
            || settings.approval_policy != "on-request"
            || settings.approvals_reviewer != "user"
            || settings.reasoning_effort != self.effort
        {
            return Err(Code::InvalidOutput.into());
        }
        Ok(())
    }

    fn accept_open(&mut self, result: ThreadResult) -> Result<()> {
        let resumed = !matches!(self.operation, Operation::Start { .. });
        self.thread(result.thread, resumed)?;
        if result
            .runtime_workspace_roots
            .iter()
            .any(|root| root != &self.cwd)
        {
            return Err(Code::InvalidOutput.into());
        }
        self.settings(&result.settings)?;
        match &self.operation {
            Operation::Start { title, .. } => self.call(
                Step::Persist,
                "thread/name/set",
                json!({"threadId":self.thread_id,"name":title}),
            ),
            Operation::Resume { .. }
            | Operation::ResumeText { .. }
            | Operation::ShortText { .. } => self.call(
                Step::ReadTextHistory,
                "thread/turns/list",
                json!({"threadId":self.thread_id,"limit":2,"itemsView":"full"}),
            ),
            Operation::Account => Err(Code::InvalidRequest.into()),
        }
    }

    fn notification(&mut self, method: &str, line: &[u8]) -> Result<()> {
        if matches!(method, "configWarning" | "remoteControl/status/changed") {
            return Ok(());
        }
        if self.step < Step::Open {
            return match method {
                "account/updated" | "account/rateLimits/updated" => Ok(()),
                _ => Err(Code::InvalidOutput.into()),
            };
        }
        if matches!(
            method,
            "turn/started"
                | "turn/completed"
                | "item/started"
                | "item/completed"
                | "item/agentMessage/delta"
                | "item/reasoning/summaryTextDelta"
                | "item/reasoning/summaryPartAdded"
                | "item/reasoning/textDelta"
                | "thread/tokenUsage/updated"
                | "turn/moderationMetadata"
                | "model/safetyBuffering/updated"
                | "thread/readState/changed"
        ) {
            return self.text_notification(method, line);
        }
        match method {
            "thread/started" if self.step == Step::Open || self.thread_id.is_some() => {
                self.thread(read::<Event<ThreadMetadata>>(line)?.params.thread, false)
            }
            "thread/settings/updated" if self.may_have_dispatched() => {
                let event = read::<Event<SettingsChanged>>(line)?.params;
                self.bind_thread(&event.thread_id)?;
                let TextSettings {
                    environments: [],
                    settings,
                } = event.thread_settings;
                self.settings(&settings)
            }
            "thread/status/changed" => {
                let event = read::<Event<ThreadStatus>>(line)?.params;
                let idle = matches!(event.status.kind.as_str(), "idle" | "notLoaded");
                let active_without_tools = event.status.kind == "active"
                    && self.may_have_dispatched()
                    && event
                        .status
                        .active_flags
                        .is_some_and(|flags| flags.is_empty());
                if !(idle || active_without_tools) {
                    return Err(Code::InvalidOutput.into());
                }
                self.bind_thread(&event.thread_id)?;
                self.remember_owned_conversation_event(line)
            }
            "thread/closed" | "thread/goal/cleared" => {
                self.bind_thread(&read::<Event<Related>>(line)?.params.thread_id)?;
                self.remember_owned_conversation_event(line)
            }
            "warning" => self.bind_thread(&read::<Event<Related>>(line)?.params.thread_id),
            "thread/name/updated" if self.step >= Step::Persist => {
                let Operation::Start { title, .. } = &self.operation else {
                    return Err(Code::InvalidOutput.into());
                };
                let event = read::<Event<TitleChanged>>(line)?.params;
                if event.thread_name.as_ref() != Some(title) {
                    return Err(Code::InvalidOutput.into());
                }
                self.bind_thread(&event.thread_id)
            }
            "mcpServer/startupStatus/updated" => {
                let event = read::<Event<ToolStartup>>(line)?.params;
                self.bind_thread(&event.thread_id)?;
                if event.status == ToolStartupState::Ready {
                    return Err(Code::Unavailable.into());
                }
                Ok(())
            }
            "account/updated"
                if matches!(self.step, Step::SendText | Step::VerifyTextAccount)
                    && self.may_have_dispatched()
                    && (self.step != Step::SendText || self.written == self.pending.len()) =>
            {
                let event = read::<Event<AccountUpdate>>(line)?.params;
                // Codex targets this initial discovery notification to the
                // same authenticated owner. It grants no authority to send
                // or finish; the final account read still must match.
                if event.auth_mode == "chatgpt" && event.reason == "workspaceRoutingReady" {
                    Ok(())
                } else {
                    Err(Code::InvalidOutput.into())
                }
            }
            "account/rateLimits/updated" if self.may_have_dispatched() => Ok(()),
            _ => Err(Code::InvalidOutput.into()),
        }
    }

    pub(super) fn may_have_dispatched(&self) -> bool {
        matches!(&self.operation, Operation::ShortText { turn, .. } if turn.attempted())
    }

    fn text_notification(&mut self, method: &str, line: &[u8]) -> Result<()> {
        let expected_thread = self.thread_id.as_deref().ok_or(Code::InvalidOutput)?;
        if let Operation::ResumeText { turn_id, .. } = &self.operation
            && method == "thread/tokenUsage/updated"
        {
            text::verify_turn_usage(line, expected_thread, turn_id)?;
            return self.remember_source_event(line);
        }
        let Operation::ShortText { turn, .. } = &mut self.operation else {
            return Err(Code::InvalidOutput.into());
        };
        if !turn.attempted() || (self.step == Step::SendText && self.written != self.pending.len())
        {
            return Err(Code::InvalidOutput.into());
        }
        turn.notification(method, expected_thread, &self.model, line)?;
        self.verify_after_turn()?;
        self.remember_source_event(line)
    }

    fn remember_source_event(&mut self, line: &[u8]) -> Result<()> {
        // Capture only admitted session notifications, not RPC responses or
        // warnings. The process output budget already bounds this collection.
        let mut envelope = read::<Value>(line)?;
        keep_source_fields(&mut envelope);
        self.source_events.push(envelope);
        Ok(())
    }

    fn remember_owned_conversation_event(&mut self, line: &[u8]) -> Result<()> {
        // Keep the owned conversation status with its text result. Startup,
        // settings, account and diagnostic messages stay in the verifier.
        if self.may_have_dispatched() || matches!(self.operation, Operation::ResumeText { .. }) {
            self.remember_source_event(line)?;
        }
        Ok(())
    }

    fn verify_after_turn(&mut self) -> Result<()> {
        if self.step == Step::SendText
            && matches!(&self.operation, Operation::ShortText { turn, .. } if turn.completed())
        {
            self.read_account(Step::VerifyTextAccount)?;
        }
        Ok(())
    }

    fn frame(&mut self, line: &[u8]) -> Result<()> {
        self.failed_frame = Some("malformed");
        self.failed_error_notice = None;
        if !line.trim_ascii_start().starts_with(b"{") || !output::bounded_depth(line) {
            return Err(Code::InvalidOutput.into());
        }
        let header: Header<'_> = read(line)?;
        self.failed_frame = Some(match header.method {
            Some(_) if header.id.is_some() => "server_request",
            Some("error") => {
                if header.result.is_none()
                    && header.error.is_none()
                    && let Operation::ShortText { turn, .. } = &self.operation
                    && turn.attempted()
                    && let Ok(event) = read::<Event<ErrorNotice>>(line)
                    && self.thread_id.as_deref() == Some(event.params.thread_id.as_str())
                    && turn.matches_turn_for_diagnostics(&event.params.turn_id)
                {
                    // Capture ordering before fail-closed process teardown can
                    // itself cause sockets to close.
                    self.first_error_notice_at.get_or_insert_with(Instant::now);
                    self.failed_error_notice = Some(event.params.diagnostic());
                }
                "app_server_error_notice"
            }
            Some("thread/settings/updated") => "thread_settings",
            Some("thread/status/changed") => "thread_status",
            Some("thread/readState/changed") => "thread_read_state",
            Some("thread/tokenUsage/updated") => "thread_token_usage",
            Some("turn/started" | "turn/completed") => "turn_event",
            Some("turn/moderationMetadata") => "turn_moderation_metadata",
            Some("item/started" | "item/completed") => "item_event",
            Some("item/agentMessage/delta") => "agent_message_delta",
            Some("item/reasoning/summaryTextDelta") => "reasoning_summary_text_delta",
            Some("item/reasoning/summaryPartAdded") => "reasoning_summary_part_added",
            Some("item/reasoning/textDelta") => "reasoning_text_delta",
            Some("model/rerouted") => "model_rerouted",
            Some("model/verification") => "model_verification",
            Some("model/safetyBuffering/updated") => "model_safety_buffering",
            Some("modelProvider/authRecoveryStarted") => "provider_auth_recovery_started",
            Some("modelProvider/authRecoveryCompleted") => "provider_auth_recovery_completed",
            Some("account/updated") => "account_updated",
            Some("account/rateLimits/updated") => "account_rate_limits",
            Some("warning") => "warning_notice",
            Some("guardianWarning") => "guardian_warning_notice",
            Some("deprecationNotice") => "deprecation_notice",
            Some("mcpServer/startupStatus/updated") => "tool_startup_status",
            Some("rawResponseItem/completed") => "raw_response_item_completed",
            Some("rawResponse/completed") => "raw_response_completed",
            Some(_) => "notification",
            None if header.error.is_some() => "rpc_error",
            None => "rpc_reply",
        });
        self.accept_frame(header, line)?;
        self.failed_frame = None;
        Ok(())
    }

    fn accept_frame(&mut self, header: Header<'_>, line: &[u8]) -> Result<()> {
        if let Some(method) = header.method {
            if header.id.is_some() || header.result.is_some() || header.error.is_some() {
                return Err(Code::InvalidOutput.into());
            }
            return self.notification(method, line);
        }
        if self.step == Step::Done
            || self.written != self.pending.len()
            || header.id != Some(self.step as u64)
        {
            return Err(Code::InvalidOutput.into());
        }
        if let Some(error) = header.error {
            if header.result.is_some() {
                return Err(Code::InvalidOutput.into());
            }
            return Err(if error.code == -32601 {
                Code::Unavailable
            } else {
                Code::QueryFailed
            }
            .into());
        }
        if header.result.is_none() {
            return Err(Code::InvalidOutput.into());
        }
        self.pending.fill(0);
        self.pending.clear();
        self.written = 0;
        match self.step {
            Step::Initialize => {
                let reply: Reply<Initialize> = read(line)?;
                if !selection(&reply.result.user_agent, 1024) {
                    return Err(Code::InvalidOutput.into());
                }
                self.queue(json!({"jsonrpc":"2.0","method":"initialized","params":{}}))?;
                self.read_account(Step::Accounts)
            }
            Step::Accounts => {
                let account = read::<Reply<Accounts>>(line)?.result.identity()?;
                if self
                    .operation
                    .expected_account()
                    .is_some_and(|expected| expected != account.fingerprint())
                {
                    return Err(Code::SelectionChanged.into());
                }
                self.account = Some(account);
                if matches!(self.operation, Operation::Account) {
                    self.step = Step::Done;
                    return Ok(());
                }
                self.open()
            }
            Step::Open => self.accept_open(read::<Reply<ThreadResult>>(line)?.result),
            Step::Persist => {
                let _: Reply<Empty> = read(line)?;
                self.call(
                    Step::ReadPersisted,
                    "thread/read",
                    json!({"threadId":self.thread_id,"includeTurns":false}),
                )
            }
            Step::ReadPersisted => {
                self.thread(read::<Reply<ThreadMetadata>>(line)?.result.thread, true)?;
                self.read_account(Step::VerifyAccount)
            }
            Step::ReadTextHistory => {
                let expected = match &self.operation {
                    Operation::ResumeText { turn_id, .. } => Some(turn_id.as_str()),
                    Operation::Resume { .. } | Operation::ShortText { .. } => None,
                    _ => return Err(Code::InvalidOutput.into()),
                };
                self.replay = text::read_history(line, expected)?;
                self.read_account(Step::VerifyAccount)
            }
            Step::VerifyAccount | Step::VerifyTextAccount => {
                let account = read::<Reply<Accounts>>(line)?.result.identity()?;
                if self.account.as_ref() != Some(&account) {
                    return Err(Code::SelectionChanged.into());
                }
                if self.step == Step::VerifyAccount
                    && matches!(self.operation, Operation::ShortText { .. })
                {
                    let receipt = self.receipt()?;
                    let Operation::ShortText { turn, .. } = &mut self.operation else {
                        unreachable!()
                    };
                    let params = turn.approve(&receipt)?;
                    return self.call(Step::SendText, "turn/start", params);
                }
                self.step = Step::Done;
                Ok(())
            }
            Step::SendText => {
                let Operation::ShortText { turn, .. } = &mut self.operation else {
                    return Err(Code::InvalidOutput.into());
                };
                turn.acknowledge(line)?;
                self.verify_after_turn()
            }
            _ => Err(Code::InvalidOutput.into()),
        }
    }

    pub(super) fn finish(mut self, bytes: &[u8]) -> Result<Receipt> {
        if !self.complete(bytes)
            || matches!(
                self.operation,
                Operation::Account | Operation::ShortText { .. }
            )
        {
            return Err(Code::InvalidOutput.into());
        }
        let mut receipt = self.receipt()?;
        receipt.replay = self.replay.take();
        receipt.source_events = self.source_events;
        Ok(receipt)
    }

    fn receipt(&self) -> Result<Receipt> {
        Ok(Receipt {
            thread_id: self.thread_id.clone().ok_or(Code::InvalidOutput)?,
            account_sha256: self
                .account
                .as_ref()
                .ok_or(Code::InvalidOutput)?
                .fingerprint(),
            cwd: self.cwd.clone(),
            model: self.model.clone(),
            effort: self.effort.clone(),
            provider: PROVIDER,
            path: self.path.clone(),
            replay: None,
            source_events: vec![],
        })
    }

    pub(super) fn finish_turn(self, bytes: &[u8]) -> Result<TextReceipt> {
        if !self.complete(bytes) {
            return Err(Code::InvalidOutput.into());
        }
        let mut session = self.receipt()?;
        let Operation::ShortText { turn, .. } = self.operation else {
            return Err(Code::InvalidOutput.into());
        };
        let (turn_id, text) = turn.finish()?;
        session.source_events = self.source_events;
        Ok(TextReceipt {
            session,
            turn_id,
            text,
        })
    }

    pub(super) fn finish_account(self, bytes: &[u8]) -> Result<AccountIdentity> {
        if !self.complete(bytes) || !matches!(self.operation, Operation::Account) {
            return Err(Code::InvalidOutput.into());
        }
        self.account.ok_or(Code::InvalidOutput.into())
    }

    fn complete(&self, bytes: &[u8]) -> bool {
        self.step == Step::Done && bytes.iter().all(u8::is_ascii_whitespace)
    }
}

impl FixedExchange for Exchange {
    fn write(&mut self, writer: &mut dyn io::Write) -> Result<()> {
        if self.written == self.pending.len() {
            return Ok(());
        }
        match writer.write(&self.pending[self.written..]) {
            Ok(0) => Err(Code::QueryFailed.into()),
            Ok(written) => {
                self.written += written;
                if self.step == Step::SendText
                    && let Operation::ShortText { turn, .. } = &mut self.operation
                {
                    turn.record_write();
                }
                Ok(())
            }
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                Ok(())
            }
            Err(_) => Err(Code::QueryFailed.into()),
        }
    }

    fn received(&mut self, bytes: &mut Vec<u8>) -> Result<()> {
        let mut start = 0;
        while let Some(end) = bytes[start..].iter().position(|&byte| byte == b'\n') {
            let next = start + end + 1;
            let result = self.frame(&bytes[start..next - 1]);
            bytes[start..next].fill(0);
            result?;
            start = next;
        }
        bytes.drain(..start);
        Ok(())
    }

    fn done(&self) -> bool {
        self.step == Step::Done
    }

    fn process_termination_started(&mut self) {
        if matches!(self.operation, Operation::ShortText { .. }) {
            self.process_termination_started_at
                .get_or_insert_with(Instant::now);
        }
    }
}

#[cfg(test)]
#[path = "wire_tests.rs"]
mod tests;
