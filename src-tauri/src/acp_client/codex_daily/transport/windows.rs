//! Windows supplies the same official working connection, restricted to
//! read-only work. The macOS empty-thread and write routes stay independent.
use super::account::PROFILE;
use crate::acp_client::extension_inventory::{Code, Result, launch::Directory};
use crate::acp_client::official_preflight::offline::{self, ReviewedProgram};
use crate::file_access::{self, PinnedPath};
use crate::meta_store::AgentRow;
use std::{
    collections::HashMap,
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
};

#[path = "login.rs"]
pub(in crate::acp_client) mod login;
#[path = "windows_profile.rs"]
mod windows_profile;
#[path = "work_network.rs"]
mod work_network;
#[path = "workspace.rs"]
mod workspace;
pub(in crate::acp_client) use workspace::{WorkLaunch, launch_work};

fn no_overrides(directory: &PinnedPath) -> bool {
    [".env", "environments.toml"].iter().all(|name| {
        file_access::metadata_child(directory.file(), OsStr::new(name)).is_ok_and(|v| v.is_none())
    })
}

struct Profile {
    root: PathBuf,
    base: PinnedPath,
    directory: PinnedPath,
    original: PinnedPath,
    // Hold the directory identities through process retirement. Files remain
    // writable and replaceable by the official client (e.g. auth and SQLite).
    children: Vec<PinnedPath>,
}

impl Profile {
    fn current(&self) -> bool {
        [&self.base, &self.directory, &self.original]
            .into_iter()
            .chain(&self.children)
            .all(|pin| pin.verify().is_ok() && file_access::private_owner(pin.file()).is_ok())
            && no_overrides(&self.directory)
            && workspace::clean_profile(&self.root)
    }

    fn admit_children(&mut self) -> Result<()> {
        self.children =
            windows_profile::verify(&self.directory).ok_or(Code::ConfigurationReadOnly)?;
        Ok(())
    }

    fn auth_file_present(&self) -> bool {
        offline::auth(&self.directory).is_ok()
    }

    fn check_workspace(&self, cwd: &Path, scratch: &Path) -> Result<(PinnedPath, PinnedPath)> {
        let cwd = PinnedPath::directory(cwd).map_err(|_| Code::CwdUnavailable)?;
        let scratch = offline::private_directory(scratch)?;
        for pin in [&self.base, &self.original] {
            if !offline::disjoint(&cwd, pin) || !offline::disjoint(&scratch, pin) {
                return Err(Code::CwdUnavailable.into());
            }
        }
        if !offline::disjoint(&cwd, &scratch) {
            return Err(Code::CwdUnavailable.into());
        }
        Ok((cwd, scratch))
    }
}

struct Selection {
    profile: Profile,
    program: ReviewedProgram,
    original: PathBuf,
    environment: HashMap<OsString, OsString>,
}

fn selection(row: &AgentRow, app_data: &Path) -> Result<Selection> {
    let base = offline::private_directory(app_data)?;
    let original = offline::original_home(row)?;
    let directory = offline::private_directory(&app_data.join(PROFILE))?;
    if !offline::disjoint(&original, &base) || !directory.has_ancestor(base.identity()) {
        return Err(Code::ConfigurationChanged.into());
    }
    let program = ReviewedProgram::open(row, &original)?;
    if !program.outside(&directory) {
        return Err(Code::EntryUnverified.into());
    }
    let home = offline::ordinary(Path::new(&original.path))?;
    let root = offline::ordinary(Path::new(&directory.path))?;
    let profile = Profile {
        base,
        root,
        directory,
        original,
        children: Vec::new(),
    };
    if !profile.current() {
        return Err(Code::ConfigurationChanged.into());
    }
    // ProcessControl removes unsafe case variants before the explicit launch
    // values are applied. The original HOME and system trust store remain.
    Ok(Selection {
        profile,
        program,
        original: home,
        environment: HashMap::new(),
    })
}

struct LaunchIdentity {
    profile: Profile,
    program: ReviewedProgram,
    workspace: Directory,
    pins: (PinnedPath, PinnedPath),
}

impl LaunchIdentity {
    fn current(&self) -> bool {
        self.workspace.current()
            && self.profile.current()
            && self.program.current()
            && self.pins.0.verify().is_ok()
            && self.pins.1.verify().is_ok()
            && file_access::private_owner(self.pins.1.file()).is_ok()
    }
}
