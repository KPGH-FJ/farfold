use super::Reason;
use crate::{file_access, installations::Installation, managed_paths, meta_store::AgentRow};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};

pub(super) const AGENT_ID: &str = "registry:qoder";
const CLI_DIR: &str = "node_modules/@qoder-ai/qodercli";
const CLI_ENTRY: &str = "bundle/qodercli.js";
const SDK_DIR: &str = "node_modules/@qoder-ai/qoder-agent-sdk";
const SDK_ENTRY: &str = "dist/index.js";
const SDK_VERSION: &str = "1.0.61";
const MAX_HISTORY: u64 = 32 * 1024 * 1024;

#[path = "project_lookup.rs"]
mod project_lookup;

pub(super) fn fingerprint(row: &AgentRow) -> [u8; 32] {
    let mut bytes = serde_json::to_vec(&(&row.id, &row.source, &row.command, &row.args, &row.env))
        .unwrap_or_default();
    let hash = Sha256::digest(&bytes).into();
    bytes.fill(0);
    hash
}

pub(super) fn eligible(row: &AgentRow) -> bool {
    row.id == AGENT_ID
        && row.source == "registry"
        && row.args.len() == 2
        && row.args[1] == "--acp"
        && Path::new(&row.args[0]).is_absolute()
        && Path::new(&row.args[0]).ends_with(Path::new(CLI_DIR).join(CLI_ENTRY))
        && Path::new(&row.command).is_absolute()
        && crate::process_platform::program_name(Path::new(&row.command)).as_deref() == Some("node")
}

fn regular(path: &Path) -> Option<File> {
    let dir = file_access::open_directory(path.parent()?).ok()?;
    let file = file_access::open_relative(&dir, Path::new(path.file_name()?)).ok()?;
    file_access::stamp(&file).ok()?.regular.then_some(file)
}

struct Watched {
    path: PathBuf,
    file: File,
    stamp: file_access::Stamp,
}

impl Watched {
    fn capture(path: PathBuf, size: u64) -> Option<Self> {
        if path.canonicalize().ok()?.as_os_str() != path.as_os_str() {
            return None;
        }
        let file = regular(&path)?;
        let stamp = file_access::stamp(&file).ok()?;
        (stamp.size <= size).then_some(Self { path, file, stamp })
    }

    fn current(&self) -> bool {
        file_access::stamp(&self.file).ok().as_ref() == Some(&self.stamp)
            && regular(&self.path)
                .and_then(|file| file_access::stamp(&file).ok())
                .as_ref()
                == Some(&self.stamp)
    }

    fn manifest(&self) -> Option<Value> {
        let mut bytes = Vec::new();
        (&self.file)
            .take(self.stamp.size + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        if bytes.len() as u64 != self.stamp.size || !self.current() {
            return None;
        }
        serde_json::from_slice(&bytes).ok()
    }
}

pub(super) struct Paths {
    pub node: PathBuf,
    pub sdk: PathBuf,
    pub bundle: PathBuf,
    pub profile: PathBuf,
    watched: Vec<Watched>,
    transcripts: Vec<(String, Watched)>,
    projects: Option<project_lookup::Projects>,
}

fn default_profile(row: &AgentRow) -> Option<PathBuf> {
    let inherited = crate::shell_env::cached_command_env();
    for key in [
        "QODER_CONFIG_DIR",
        "QODER_CONFIG_DIR_NAME",
        "QODER_CLI_HOME",
    ] {
        let value = row
            .env
            .iter()
            .rev()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.clone())
            .or_else(|| inherited.as_ref()?.get(key).cloned())
            .or_else(|| std::env::var(key).ok());
        if value.is_some_and(|value| !value.is_empty()) {
            return None;
        }
    }
    let home = crate::process_platform::home_dir()?.canonicalize().ok()?;
    if row.env.iter().any(|(name, _)| name == "HOME")
        || inherited
            .as_ref()
            .and_then(|env| env.get("HOME"))
            .is_some_and(|login_home| Path::new(login_home) != home)
    {
        return None;
    }
    let profile = home.join(".qoder");
    (profile.canonicalize().ok()?.as_os_str() == profile.as_os_str()).then_some(profile)
}

// The pinned SDK's exact local directory encoding. It is only used to make
// the sandbox permit one original file, and grants no permission to read it
// outside the SDK's own dir and session-id lookup.
pub(super) fn project_name(cwd: &str) -> String {
    let mut encoded: String = cwd
        .encode_utf16()
        .map(|code| match code {
            48..=57 | 65..=90 | 97..=122 => char::from(code as u8),
            _ => '-',
        })
        .collect();
    if encoded.len() <= 200 {
        return encoded;
    }
    let hash = cwd.encode_utf16().fold(5381i32, |hash, code| {
        hash.wrapping_mul(33) ^ i32::from(code)
    });
    let mut value = hash.unsigned_abs();
    let mut digits = Vec::new();
    loop {
        digits.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(value % 36) as usize]);
        value /= 36;
        if value == 0 {
            break;
        }
    }
    encoded.truncate(200);
    encoded.push('-');
    encoded.extend(digits.into_iter().rev().map(char::from));
    encoded
}

impl Paths {
    pub fn resolve(
        row: &AgentRow,
        data: &Path,
        resource: &Path,
        items: &[Installation],
        cwd: &str,
        sid: &str,
    ) -> Result<Self, Reason> {
        let paths = Self::resolve_locations(row, data, resource, items, cwd, [sid])?;
        if paths.transcripts.is_empty() {
            return Err(Reason::Unavailable);
        }
        Ok(paths)
    }

    pub fn resolve_locations<'a>(
        row: &AgentRow,
        data: &Path,
        resource: &Path,
        items: &[Installation],
        cwd: &str,
        ids: impl IntoIterator<Item = &'a str>,
    ) -> Result<Self, Reason> {
        if Path::new(cwd).canonicalize().ok().as_deref() != Some(Path::new(cwd)) {
            return Err(Reason::Unavailable);
        }
        let mut paths = Self::verified(row, data, resource, items).ok_or(Reason::Unavailable)?;
        let bucket = paths.profile.join("projects").join(project_name(cwd));
        let mut remaining = MAX_HISTORY;
        for id in ids {
            let Some(owned) = Watched::capture(bucket.join(format!("{id}.jsonl")), remaining)
            else {
                continue;
            };
            if owned.stamp.links == 1 {
                remaining -= owned.stamp.size;
                paths.transcripts.push((id.to_owned(), owned));
            }
        }
        Ok(paths)
    }

    pub fn resolve_default_locations<'a>(
        row: &AgentRow,
        data: &Path,
        resource: &Path,
        items: &[Installation],
        ids: impl IntoIterator<Item = &'a str>,
    ) -> Result<Self, Reason> {
        let mut paths = Self::verified(row, data, resource, items).ok_or(Reason::Unavailable)?;
        let (projects, transcripts) = project_lookup::resolve(&paths.profile, ids)?;
        paths.projects = Some(projects);
        paths.transcripts = transcripts;
        Ok(paths)
    }

    fn verified(
        row: &AgentRow,
        data: &Path,
        resource: &Path,
        items: &[Installation],
    ) -> Option<Self> {
        if !eligible(row) {
            return None;
        }
        let mut matching = items.iter().filter(|item| {
            item.agent_id == AGENT_ID
                && item.source == "managed"
                && !item.program_only
                && item.command == row.command
                && item.args == row.args
        });
        let selected = matching.next()?;
        let root = Path::new(selected.managed_root.as_deref()?);
        if matching.next().is_some() || Path::new(&selected.path) != root {
            return None;
        }
        let root = managed_paths::recorded_root(
            data,
            AGENT_ID,
            root,
            managed_paths::Layout::Agent,
            false,
        )?;
        let cli = root.join(CLI_DIR);
        let entry = Watched::capture(cli.join(CLI_ENTRY), u64::MAX)?;
        if entry.path != Path::new(&row.args[0]) {
            return None;
        }
        let cli_manifest = Watched::capture(cli.join("package.json"), 64 * 1024)?;
        let declaration = cli_manifest.manifest()?;
        if declaration["name"] != "@qoder-ai/qodercli"
            || declaration["bin"]["qodercli"] != CLI_ENTRY
        {
            return None;
        }
        let node = Watched::capture(Path::new(&row.command).canonicalize().ok()?, u64::MAX)?;
        if !crate::process_platform::executable(&node.path) {
            return None;
        }
        let bundle = resource.canonicalize().ok()?.join("qoder-history-sdk");
        let sdk = bundle.join(SDK_DIR);
        let sdk_manifest = Watched::capture(sdk.join("package.json"), 64 * 1024)?;
        let declaration = sdk_manifest.manifest()?;
        if declaration["name"] != "@qoder-ai/qoder-agent-sdk"
            || declaration["version"] != SDK_VERSION
            || declaration["type"] != "module"
            || declaration["exports"]["."]["default"] != "./dist/index.js"
        {
            return None;
        }
        let sdk = Watched::capture(sdk.join(SDK_ENTRY), 1024 * 1024)?;
        let profile = default_profile(row)?;
        Some(Self {
            node: node.path.clone(),
            sdk: sdk.path.clone(),
            bundle,
            profile,
            watched: vec![node, entry, cli_manifest, sdk, sdk_manifest],
            transcripts: Vec::new(),
            projects: None,
        })
    }

    pub fn native_ids(&self) -> impl Iterator<Item = &str> {
        self.transcripts.iter().map(|(id, _)| id.as_str())
    }

    pub fn transcript_files(&self) -> impl Iterator<Item = &Path> {
        self.transcripts.iter().map(|(_, file)| file.path.as_path())
    }

    pub fn project_directory(&self) -> Option<&Path> {
        self.projects.as_ref().map(project_lookup::Projects::root)
    }

    pub fn cwd_matches(&self, id: &str, cwd: &str) -> bool {
        project_lookup::cwd_matches(&self.profile, &self.transcripts, id, cwd)
    }

    pub fn current(&self) -> bool {
        self.watched.iter().all(Watched::current)
            && self.transcripts.iter().all(|(_, file)| file.current())
            && self
                .projects
                .as_ref()
                .is_none_or(project_lookup::Projects::current)
    }
}
