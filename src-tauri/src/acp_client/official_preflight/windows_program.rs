//! Bind the selected ACP installation to its native Windows CLI. No shell
//! wrapper, PATH search, package install, override substitution or login.
use crate::acp_client::extension_inventory::{Code, Result, launch};
use crate::file_access::{self, PinnedPath};
use crate::meta_store::AgentRow;
use std::{
    ffi::OsStr,
    io::Read,
    path::{Path, PathBuf},
};

const CLI: &str = "@openai/codex";
const PACKAGE: &str = "@openai/codex-win32-x64";
const TARGET: &str = "x86_64-pc-windows-msvc";

pub(in crate::acp_client) fn ordinary(path: &Path) -> Result<PathBuf> {
    file_access::absolute(path).map_err(|_| Code::InvalidExecutablePath)?;
    let text = path.to_str().ok_or(Code::InvalidExecutablePath)?;
    let raw = text.strip_prefix(r"\\?\").unwrap_or(text);
    let result = PathBuf::from(raw);
    file_access::absolute(&result).map_err(|_| Code::InvalidExecutablePath)?;
    Ok(result)
}

fn program_file(path: &Path) -> Result<PinnedPath> {
    let pin = PinnedPath::regular(path).map_err(|_| Code::EntryUnverified)?;
    file_access::protected_program(pin.file()).map_err(|_| Code::EntryUnverified)?;
    if ordinary(Path::new(&pin.path))? != ordinary(path)?
        || file_access::stamp(pin.file())
            .map_err(|_| Code::EntryUnverified)?
            .links
            != 1
    {
        return Err(Code::EntryUnverified.into());
    }
    Ok(pin)
}

fn manifest(root: &Path, allowed: &[&str]) -> Result<String> {
    let pin = program_file(&root.join("package.json"))?;
    let mut bytes = Vec::new();
    pin.file()
        .take(65537)
        .read_to_end(&mut bytes)
        .map_err(|_| Code::EntryUnverified)?;
    if bytes.len() > 65536 {
        return Err(Code::EntryUnverified.into());
    }
    let parsed: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| Code::EntryUnverified)?;
    let name = parsed["name"].as_str().ok_or(Code::EntryUnverified)?;
    let version = parsed["version"].as_str().ok_or(Code::EntryUnverified)?;
    if !allowed.contains(&name) || semver::Version::parse(version).is_err() {
        return Err(Code::EntryUnverified.into());
    }
    Ok(version.to_owned())
}

fn installed(path: &Path) -> Result<bool> {
    match path.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(Code::EntryUnverified.into()),
    }
}

fn package(modules: &Path, name: &str) -> PathBuf {
    modules
        .join("@openai")
        .join(name.strip_prefix("@openai/").expect("constant name"))
}

fn resolve(entry: &Path) -> Result<PathBuf> {
    // The wrapper resolves the native optional dependency first next to
    // itself, then from the hoisted installation. A broken first hit is final.
    let adapter = entry
        .parent()
        .and_then(Path::parent)
        .ok_or(Code::EntryUnverified)?;
    if !adapter.ends_with(r"node_modules\@agentclientprotocol\codex-acp")
        || entry != adapter.join("dist").join("index.js")
    {
        return Err(Code::EntryUnverified.into());
    }
    manifest(adapter, &["@agentclientprotocol/codex-acp"])?;
    let modules = adapter
        .parent()
        .and_then(Path::parent)
        .ok_or(Code::EntryUnverified)?;
    let local = package(&adapter.join("node_modules"), CLI);
    let wrapper = if installed(&local)? {
        local
    } else {
        package(modules, CLI)
    };
    let version = manifest(&wrapper, &[CLI])?;
    program_file(&wrapper.join("bin").join("codex.js"))?;
    let mut locations = vec![wrapper.join("node_modules")];
    if let Some(parent) = wrapper.parent().and_then(Path::parent) {
        locations.push(parent.to_owned());
    }
    locations.push(modules.to_owned());
    for location in locations {
        let platform = package(&location, PACKAGE);
        if installed(&platform)? {
            let selected = manifest(&platform, &[CLI, PACKAGE])?;
            if selected != format!("{version}-win32-x64") && selected != version {
                return Err(Code::EntryUnverified.into());
            }
            return Ok(binary(&platform));
        }
    }
    Ok(binary(&wrapper))
}

fn binary(root: &Path) -> PathBuf {
    root.join("vendor")
        .join(TARGET)
        .join("bin")
        .join("codex.exe")
}

pub(super) fn native_file(path: &Path) -> Result<PinnedPath> {
    let root = path.ancestors().nth(4).ok_or(Code::EntryUnverified)?;
    if !cfg!(target_arch = "x86_64")
        || !(root.ends_with(r"node_modules\@openai\codex-win32-x64")
            || root.ends_with(r"node_modules\@openai\codex"))
        || binary(root) != path
        || !crate::process_platform::executable(path)
    {
        return Err(Code::EntryUnverified.into());
    }
    manifest(root, &[CLI, PACKAGE])?;
    program_file(path)
}

pub(in crate::acp_client) struct ReviewedProgram {
    native: PinnedPath,
    node: PinnedPath,
    entry: PinnedPath,
}

impl ReviewedProgram {
    pub(in crate::acp_client) fn open(row: &AgentRow, home: &PinnedPath) -> Result<Self> {
        launch::admission(row)?;
        let node = Path::new(&row.command);
        let entry = ordinary(Path::new(row.args.first().ok_or(Code::EntryUnverified)?))?;
        if node.file_name() != Some(OsStr::new("node.exe")) {
            return Err(Code::EntryUnverified.into());
        }
        let mut override_path = std::env::var_os("CODEX_PATH");
        for (key, value) in &row.env {
            if key.eq_ignore_ascii_case("CODEX_PATH") {
                override_path = Some(value.into());
            } else if !key.eq_ignore_ascii_case("CODEX_HOME") {
                return Err(Code::EnvironmentUnavailable.into());
            }
        }
        let entry_pin = program_file(&entry)?;
        let native = match override_path {
            Some(value) => ordinary(Path::new(&value))?,
            None => resolve(&entry)?,
        };
        let result = Self {
            native: native_file(&native)?,
            node: program_file(node)?,
            entry: entry_pin,
        };
        if !result.current() || !result.outside(home) {
            return Err(Code::EntryUnverified.into());
        }
        Ok(result)
    }

    pub(in crate::acp_client) fn path(&self) -> &Path {
        Path::new(&self.native.path)
    }

    pub(in crate::acp_client) fn outside(&self, dir: &PinnedPath) -> bool {
        [&self.native, &self.node, &self.entry]
            .iter()
            .all(|pin| !pin.has_ancestor(dir.identity()))
    }

    pub(in crate::acp_client) fn current(&self) -> bool {
        [&self.native, &self.node, &self.entry].iter().all(|pin| {
            pin.verify().is_ok()
                && file_access::protected_program(pin.file()).is_ok()
                && file_access::stamp(pin.file()).is_ok_and(|s| s.regular && s.links == 1)
        })
    }
}
