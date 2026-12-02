use super::{
    Content, HistoryImage, Reason,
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
    meta_store::AgentRow,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashSet,
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, atomic::Ordering},
    time::{Duration, Instant},
};

const WORKER: &str = include_str!("read.mjs");
const MAX_MESSAGES: usize = 4096;
const MAX_IMAGES: usize = 64;
const MAX_ENCODED_IMAGES: usize = 8 * 1024 * 1024;
const OUTPUT_LIMIT: usize = MAX_ENCODED_IMAGES + 16 * 1024;
// The shared process owner drains up to 8 KiB between 10 ms polls.
const READ_TIMEOUT: Duration = Duration::from_secs(15);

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
        message_ids: &[String],
        operation: &Operation,
        life: &Arc<ConnectionLife>,
    ) -> Result<Vec<HistoryImage>, Reason> {
        let cwd = cwd.to_str().ok_or(Reason::Invalid)?;
        if config.agent_id != source::AGENT_ID
            || config.cwd != cwd
            || cwd.len() > 4096
            || !uuid(native_id)
            || message_ids.len() > MAX_MESSAGES
        {
            return Err(Reason::Invalid);
        }
        let messages: HashSet<_> = message_ids.iter().map(String::as_str).collect();
        if messages.len() != message_ids.len() || messages.iter().any(|id| !uuid(id)) {
            return Err(Reason::Invalid);
        }
        if messages.is_empty() {
            return Ok(Vec::new());
        }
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
        let request = Request {
            cwd: cwd.to_owned(),
            session_id: native_id.to_owned(),
            message_ids: message_ids.to_vec(),
        };
        // The actual process and Original Open guard outlive a dropped UI observer.
        tokio::task::spawn_blocking(move || {
            let _owners = (activity, guard);
            let row = store
                .get_agent(source::AGENT_ID)
                .map_err(|_| Reason::Unavailable)?
                .ok_or(Reason::Unavailable)?;
            if source::fingerprint(&row) != source.fingerprint {
                return Err(Reason::Changed);
            }
            let installations = store
                .get_setting("installations.v1")
                .map_err(|_| Reason::Unavailable)?
                .ok_or(Reason::Unavailable)?;
            let items: Vec<Installation> =
                serde_json::from_value(installations).map_err(|_| Reason::Unavailable)?;
            let paths = Paths::resolve(
                &row,
                &source.data,
                &source.resource,
                &items,
                &request.cwd,
                &request.session_id,
            )?;
            let output = execute(&paths, &control, &request)?;
            let current = store
                .get_agent(source::AGENT_ID)
                .map_err(|_| Reason::Changed)?
                .ok_or(Reason::Changed)?;
            if source::fingerprint(&current) != source.fingerprint || !paths.current() {
                return Err(Reason::Changed);
            }
            control.ensure_interested()?;
            Ok(output)
        })
        .await
        .map_err(|_| Reason::Unavailable)?
    }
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

struct Request {
    cwd: String,
    session_id: String,
    message_ids: Vec<String>,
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
    Ok(format!(
        "(version 1)\n(allow default)\n(deny network* file-read* file-write* process-exec process-fork mach-lookup appleevent-send user-preference-read user-preference-write)\n\
         (allow file-read-metadata)\n(allow file-read* (require-all (subpath \"/System\") (require-not (subpath \"/System/Volumes\"))) (subpath \"/usr/lib\") (subpath \"/usr/share\") (subpath \"/private/etc\") (subpath \"/private/var/db/timezone\") (literal \"/\") (literal \"/dev/null\") (literal \"/dev/urandom\") (literal \"/dev/random\"))\n\
         (allow process-exec file-read* (literal {}))\n(allow file-read* (subpath {}) (literal {}))",
        quoted(&paths.node)?,
        quoted(&paths.bundle)?,
        quoted(&paths.transcript)?
    ))
}

fn execute(
    paths: &Paths,
    control: &ReadControl,
    request: &Request,
) -> Result<Vec<HistoryImage>, Reason> {
    control.ensure_interested()?;
    if !paths.current() || !offline::available() {
        return Err(Reason::Unavailable);
    }
    let mut pending = serde_json::to_vec(&json!({
        "sessionId": request.session_id, "cwd": request.cwd, "messageIds": request.message_ids
    }))
    .map_err(|_| Reason::Invalid)?;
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
            WORKER,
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
    let mut bytes = process::run_owned(command, control, Some(&mut exchange), OUTPUT_LIMIT)
        .map_err(|error| match error.code {
            Code::OutputLimit => Reason::Limit,
            Code::Cancelled => Reason::Cancelled,
            Code::InvalidOutput => Reason::Invalid,
            _ => Reason::Unavailable,
        })?;
    let parsed = if exchange.done && paths.current() {
        parse_output(&bytes, request)
    } else {
        Err(Reason::Changed)
    };
    bytes.fill(0);
    parsed
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Output {
    session_id: String,
    cwd: String,
    images: Vec<HistoryImage>,
}

fn parse_output(bytes: &[u8], request: &Request) -> Result<Vec<HistoryImage>, Reason> {
    let output: Output = serde_json::from_slice(bytes).map_err(|_| Reason::Invalid)?;
    if output.session_id != request.session_id
        || output.cwd != request.cwd
        || output.images.len() > MAX_IMAGES
    {
        return Err(Reason::Invalid);
    }
    let allowed: HashSet<_> = request.message_ids.iter().map(String::as_str).collect();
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
    Ok(output.images)
}

fn uuid(id: &str) -> bool {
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
