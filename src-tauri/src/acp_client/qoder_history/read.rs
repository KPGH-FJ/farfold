use super::{
    Content, HistoryImage, HistorySupplement, HistoryToolOutcome, ReadTargets, Reason,
    source::{self, Paths},
};
use crate::{
    acp_client::{
        extension_inventory::{
            self as inventory, Code,
            process::{self, Control, FixedExchange},
        },
        lifecycle::{ConnectionLife, READY},
        model_guard::ConfigStore,
        official_preflight::offline,
        operations::Operation,
    },
    installations::Installation,
    meta_store::{AgentRow, MetaStore},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, atomic::Ordering},
    time::{Duration, Instant},
};

const WORKER: &str = include_str!("read.mjs");
const MAX_TARGETS: usize = 4096;
const MAX_TOOL_ID_BYTES: usize = 128;
const MAX_IMAGES: usize = 64;
const MAX_ENCODED_IMAGES: usize = 8 * 1024 * 1024;
const OUTPUT_LIMIT: usize = MAX_ENCODED_IMAGES + 16 * 1024 + MAX_TARGETS * (MAX_TOOL_ID_BYTES + 64);
const INTERRUPTION_OUTPUT_LIMIT: usize = 8 * 1024;
const MAX_TIMESTAMP_MS: u64 = 8_640_000_000_000_000;
// The shared process owner drains up to 8 KiB between 10 ms polls.
const READ_TIMEOUT: Duration = Duration::from_secs(15);

#[path = "locations.rs"]
mod locations;
pub(in crate::acp_client) use locations::{MAX_DEFAULT_LOCATIONS, MAX_LOCATIONS};

#[derive(Clone)]
pub(in crate::acp_client) struct Source {
    fingerprint: [u8; 32],
    data: PathBuf,
    resource: PathBuf,
}

impl Source {
    pub(in crate::acp_client) fn capture(
        row: &AgentRow,
        app_data_dir: &Path,
        resource_dir: &Path,
    ) -> Option<Self> {
        (source::eligible(row) && app_data_dir.is_absolute() && resource_dir.is_absolute()).then(
            || Self {
                fingerprint: source::fingerprint(row),
                data: app_data_dir.to_owned(),
                resource: resource_dir.to_owned(),
            },
        )
    }

    pub(in crate::acp_client) async fn read(
        &self,
        config: &ConfigStore,
        cwd: &Path,
        native_id: &str,
        targets: ReadTargets<'_>,
        operation: &Operation,
        life: &Arc<ConnectionLife>,
    ) -> Result<HistorySupplement, Reason> {
        let cwd = checked_scope(config, cwd, native_id)?;
        if !valid_ids(targets.message_ids, uuid) || !valid_ids(targets.tool_ids, tool_id) {
            return Err(Reason::Invalid);
        }
        if targets.message_ids.is_empty() && targets.tool_ids.is_empty() {
            return Ok(HistorySupplement::default());
        }
        let request = ScopedRequest {
            cwd: cwd.to_owned(),
            session_id: native_id.to_owned(),
            input: HistoryInput {
                message_ids: targets.message_ids.to_vec(),
                tool_ids: targets.tool_ids.to_vec(),
            },
        };
        self.read_scoped(config, request, operation, life, OUTPUT_LIMIT, parse_output)
            .await
    }

    #[allow(clippy::too_many_arguments)] // The already owned live request supplies these separately.
    pub(in crate::acp_client) async fn read_interruption(
        &self,
        config: &ConfigStore,
        cwd: &Path,
        native_id: &str,
        target_id: &str,
        not_before_ms: u64,
        operation: &Operation,
        life: &Arc<ConnectionLife>,
    ) -> Result<bool, Reason> {
        let cwd = checked_scope(config, cwd, native_id)?;
        if !tool_id(target_id) || !(1..=MAX_TIMESTAMP_MS).contains(&not_before_ms) {
            return Err(Reason::Invalid);
        }
        let request = ScopedRequest {
            cwd: cwd.to_owned(),
            session_id: native_id.to_owned(),
            input: InterruptionInput {
                tool_id: target_id.to_owned(),
                not_before_ms,
            },
        };
        self.read_scoped(
            config,
            request,
            operation,
            life,
            INTERRUPTION_OUTPUT_LIMIT,
            parse_interruption,
        )
        .await
    }

    async fn read_scoped<T: Serialize + Send + 'static, U: Send + 'static>(
        &self,
        config: &ConfigStore,
        request: ScopedRequest<T>,
        operation: &Operation,
        life: &Arc<ConnectionLife>,
        output_limit: usize,
        parse: fn(&[u8], &ScopedRequest<T>) -> Result<U, Reason>,
    ) -> Result<U, Reason> {
        let control = ReadControl {
            operation: operation.clone(),
            life: life.clone(),
            deadline: Instant::now() + READ_TIMEOUT,
        };
        let activity = crate::managed_update::activity().map_err(|_| Reason::Unavailable)?;
        let guard = tokio::select! {
            _ = operation.cancelled() => return Err(Reason::Cancelled),
            _ = tokio::time::sleep(READ_TIMEOUT) => return Err(Reason::Unavailable),
            guard = crate::install_job::configuration_guard(&config.agent_id) => guard,
        };
        control.ensure_interested()?;
        let source = self.clone();
        let store = config.store.clone();
        // The actual process and configuration guard outlive a dropped observer.
        tokio::task::spawn_blocking(move || {
            let _owners = (activity, guard);
            let (row, items) = source.selected(&store)?;
            let paths = Paths::resolve(
                &row,
                &source.data,
                &source.resource,
                &items,
                &request.cwd,
                &request.session_id,
            )?;
            let pending = serde_json::to_vec(&request).map_err(|_| Reason::Invalid)?;
            let mut bytes = run_worker(&paths, &control, WORKER, pending, output_limit)?;
            let output = parse(&bytes, &request);
            bytes.fill(0);
            source.verify_current(&store, &paths)?;
            control.ensure_interested()?;
            output
        })
        .await
        .map_err(|_| Reason::Unavailable)?
    }

    fn selected(&self, store: &MetaStore) -> Result<(AgentRow, Vec<Installation>), Reason> {
        let row = store
            .get_agent(source::AGENT_ID)
            .map_err(|_| Reason::Unavailable)?
            .ok_or(Reason::Unavailable)?;
        if source::fingerprint(&row) != self.fingerprint {
            return Err(Reason::Changed);
        }
        let value = store
            .get_setting("installations.v1")
            .map_err(|_| Reason::Unavailable)?
            .ok_or(Reason::Unavailable)?;
        let items = serde_json::from_value(value).map_err(|_| Reason::Unavailable)?;
        Ok((row, items))
    }

    fn verify_current(&self, store: &MetaStore, paths: &Paths) -> Result<(), Reason> {
        let current = store
            .get_agent(source::AGENT_ID)
            .map_err(|_| Reason::Changed)?
            .ok_or(Reason::Changed)?;
        if source::fingerprint(&current) != self.fingerprint || !paths.current() {
            return Err(Reason::Changed);
        }
        Ok(())
    }
}

fn checked_scope<'a>(
    config: &ConfigStore,
    cwd: &'a Path,
    native_id: &str,
) -> Result<&'a str, Reason> {
    let label = cwd.to_str().ok_or(Reason::Invalid)?;
    if config.agent_id != source::AGENT_ID
        || config.cwd != label
        || !cwd.is_absolute()
        || label.len() > 4096
        || !uuid(native_id)
    {
        return Err(Reason::Invalid);
    }
    Ok(label)
}

struct ReadControl {
    operation: Operation,
    life: Arc<ConnectionLife>,
    deadline: Instant,
}

impl ReadControl {
    fn ensure_interested(&self) -> Result<(), Reason> {
        if !self.interested() {
            return Err(Reason::Cancelled);
        }
        if Instant::now() >= self.deadline {
            return Err(Reason::Unavailable);
        }
        Ok(())
    }
}

impl Control for ReadControl {
    fn interested(&self) -> bool {
        self.operation.interested() && self.life.state.load(Ordering::SeqCst) == READY
    }
    fn deadline(&self) -> Instant {
        self.deadline
    }
    fn pending_cleanup(&self) {} // run_owned keeps the child and permits until actual exit.
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScopedRequest<T> {
    cwd: String,
    session_id: String,
    #[serde(flatten)]
    input: T,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryInput {
    message_ids: Vec<String>,
    tool_ids: Vec<String>,
}

type Request = ScopedRequest<HistoryInput>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InterruptionInput {
    tool_id: String,
    not_before_ms: u64,
}

struct Exchange {
    pending: Vec<u8>,
    sent: usize,
    received: usize,
    done: bool,
}

impl Drop for Exchange {
    fn drop(&mut self) {
        self.pending.fill(0);
    }
}

impl FixedExchange for Exchange {
    fn write(&mut self, writer: &mut dyn Write) -> inventory::Result<()> {
        if self.sent == self.pending.len() {
            return Ok(());
        }
        match writer.write(&self.pending[self.sent..]) {
            Ok(0) => Err(Code::QueryFailed.into()),
            Ok(count) => {
                self.sent += count;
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

    fn received(&mut self, bytes: &mut Vec<u8>) -> inventory::Result<()> {
        if self.done && bytes.len() != self.received
            || !bytes.is_empty() && self.sent != self.pending.len()
        {
            return Err(Code::InvalidOutput.into());
        }
        if let Some(newline) = bytes[self.received..].iter().position(|&b| b == b'\n') {
            if self.received + newline + 1 != bytes.len() {
                return Err(Code::InvalidOutput.into());
            }
            self.done = true;
        }
        self.received = bytes.len();
        Ok(())
    }

    fn done(&self) -> bool {
        self.done
    }
}

fn policy(paths: &Paths) -> Result<String, Reason> {
    let quoted = |path: &Path| offline::quote(path).map_err(|_| Reason::Unavailable);
    let files = paths
        .transcript_files()
        .map(|path| quoted(path).map(|path| format!(" (literal {path})")))
        .collect::<Result<String, _>>()?;
    let directory = paths
        .project_directory()
        .map(|path| quoted(path).map(|path| format!("\n(allow file-read-data (literal {path}))")))
        .transpose()?
        .unwrap_or_default();
    Ok(format!(
        "(version 1)\n(allow default)\n(deny network* file-read* file-write* process-exec process-fork mach-lookup appleevent-send user-preference-read user-preference-write)\n\
         (allow file-read-metadata)\n(allow file-read* (require-all (subpath \"/System\") (require-not (subpath \"/System/Volumes\"))) (subpath \"/usr/lib\") (subpath \"/usr/share\") (subpath \"/private/etc\") (subpath \"/private/var/db/timezone\") (literal \"/\") (literal \"/dev/null\") (literal \"/dev/urandom\") (literal \"/dev/random\"))\n\
         (allow process-exec file-read* (literal {}))\n(allow file-read* (subpath {}){files}){directory}",
        quoted(&paths.node)?,
        quoted(&paths.bundle)?
    ))
}

fn run_worker(
    paths: &Paths,
    control: &ReadControl,
    worker: &str,
    mut pending: Vec<u8>,
    output_limit: usize,
) -> Result<Vec<u8>, Reason> {
    control.ensure_interested()?;
    if !paths.current() || !offline::available() {
        return Err(Reason::Unavailable);
    }
    pending.push(b'\n');
    let mut exchange = Exchange {
        pending,
        sent: 0,
        received: 0,
        done: false,
    };
    let mut command = Command::new(offline::SANDBOX_EXEC);
    command
        .arg("-p")
        .arg(policy(paths)?)
        .arg(&paths.node)
        .args([
            "--max-old-space-size=192",
            "--input-type=module",
            "--eval",
            worker,
            "--",
        ])
        .arg(&paths.sdk)
        .current_dir(&paths.bundle)
        .env("QODER_CONFIG_DIR", &paths.profile);
    for name in [
        "NODE_OPTIONS",
        "NODE_PATH",
        "NODE_COMPILE_CACHE",
        "NODE_DEBUG",
        "LD_PRELOAD",
        "DYLD_INSERT_LIBRARIES",
        "DYLD_LIBRARY_PATH",
        "QODER_CLI_HOME",
        "QODER_CONFIG_DIR_NAME",
    ] {
        command.env_remove(name);
    }
    let mut bytes = process::run_owned(command, control, Some(&mut exchange), output_limit)
        .map_err(|error| match error.code {
            Code::OutputLimit => Reason::Limit,
            Code::Cancelled => Reason::Cancelled,
            Code::InvalidOutput => Reason::Invalid,
            _ => Reason::Unavailable,
        })?;
    if !exchange.done || !paths.current() {
        bytes.fill(0);
        return Err(Reason::Changed);
    }
    Ok(bytes)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Output {
    session_id: String,
    cwd: String,
    images: Vec<HistoryImage>,
    tool_outcomes: Vec<HistoryToolOutcome>,
}

fn parse_output(bytes: &[u8], request: &Request) -> Result<HistorySupplement, Reason> {
    let output: Output = serde_json::from_slice(bytes).map_err(|_| Reason::Invalid)?;
    if output.session_id != request.session_id
        || output.cwd != request.cwd
        || output.images.len() > MAX_IMAGES
        || output.tool_outcomes.len() > request.input.tool_ids.len()
    {
        return Err(Reason::Invalid);
    }
    let allowed: HashSet<_> = request
        .input
        .message_ids
        .iter()
        .map(String::as_str)
        .collect();
    let mut length = 0;
    for image in &output.images {
        let Content::Image { mime_type, data } = &image.content;
        length += data.len();
        if !allowed.contains(image.message_id.as_str())
            || data.is_empty()
            || length > MAX_ENCODED_IMAGES
        {
            return Err(Reason::Invalid);
        }
        let mut decoded = STANDARD.decode(data).map_err(|_| Reason::Invalid)?;
        let matches = match mime_type.as_str() {
            "image/png" => decoded.starts_with(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg" => decoded.starts_with(b"\xff\xd8\xff"),
            "image/gif" => decoded.starts_with(b"GIF87a") || decoded.starts_with(b"GIF89a"),
            "image/webp" => decoded.starts_with(b"RIFF") && decoded.get(8..12) == Some(b"WEBP"),
            _ => false,
        };
        let valid = matches && STANDARD.encode(&decoded) == *data;
        decoded.fill(0);
        if !valid {
            return Err(Reason::Invalid);
        }
    }
    let mut remaining_tools: HashSet<_> =
        request.input.tool_ids.iter().map(String::as_str).collect();
    if output
        .tool_outcomes
        .iter()
        .any(|tool| !remaining_tools.remove(tool.tool_call_id.as_str()))
    {
        return Err(Reason::Invalid);
    }
    Ok(HistorySupplement {
        images: output.images,
        tool_outcomes: output.tool_outcomes,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InterruptionOutput {
    session_id: String,
    cwd: String,
    tool_id: String,
    #[serde(deserialize_with = "Option::deserialize")]
    proof: Option<InterruptionProof>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InterruptionProof {
    message_id: String,
    occurred_at_ms: u64,
}

fn parse_interruption(
    bytes: &[u8],
    request: &ScopedRequest<InterruptionInput>,
) -> Result<bool, Reason> {
    let output: InterruptionOutput = serde_json::from_slice(bytes).map_err(|_| Reason::Invalid)?;
    if output.session_id != request.session_id
        || output.cwd != request.cwd
        || output.tool_id != request.input.tool_id
    {
        return Err(Reason::Invalid);
    }
    let Some(proof) = output.proof else {
        return Ok(false);
    };
    if !uuid(&proof.message_id)
        || !(request.input.not_before_ms..=MAX_TIMESTAMP_MS).contains(&proof.occurred_at_ms)
    {
        return Err(Reason::Invalid);
    }
    Ok(true)
}

fn valid_ids(ids: &[String], valid: fn(&str) -> bool) -> bool {
    ids.len() <= MAX_TARGETS && {
        let unique: HashSet<_> = ids.iter().map(String::as_str).collect();
        unique.len() == ids.len() && unique.into_iter().all(valid)
    }
}

fn tool_id(id: &str) -> bool {
    id.len() <= MAX_TOOL_ID_BYTES
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b':'))
}

pub(in crate::acp_client) fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
