//! Fixed read-only Windows Git selection. No repository PATH lookup or shell.
use super::{
    git, read_policy,
    types::{Result, error},
    windows_scope::Scope,
};
use crate::file_access::PinnedPath;
use std::{
    path::Path,
    process::{Command, Stdio},
    sync::{Arc, atomic::AtomicBool},
    time::Duration,
};

#[path = "windows_git_paths.rs"]
pub(super) mod paths;

fn executable(scope: &Scope) -> Result<PinnedPath> {
    let paths = std::env::var_os("PATH").ok_or(error("gitUnavailable"))?;
    executable_from(scope, &paths)
}
pub(super) fn executable_from(scope: &Scope, paths: &std::ffi::OsStr) -> Result<PinnedPath> {
    for directory in std::env::split_paths(paths).filter(|p| p.is_absolute()) {
        let path = directory.join("git.exe");
        // Do not search cwd, scripts, relative PATH, Agent config or another HOME.
        // An absolute project-local decoy is still ineligible by held identities.
        let Ok(pin) = PinnedPath::regular(&path) else {
            continue;
        };
        if scope.contains_project(&pin) {
            continue;
        }
        return Ok(pin);
    }
    Err(error("gitUnavailable"))
}
pub(super) struct ReadContext {
    pub scope: Scope,
    executable: PinnedPath,
    cancel: Arc<AtomicBool>,
}
enum Read<'a> {
    LayoutSettings,
    Query(&'a [&'a str]),
}
pub(super) struct MoveContext {
    pub(super) metadata: super::windows_scope::MoveMetadata,
    executable: PinnedPath,
}
impl MoveContext {
    pub(super) fn verify(&self) -> Result<()> {
        git::environment()?;
        self.metadata.verify()?;
        self.executable.verify().map_err(|_| error("changed"))
    }
    pub(super) fn finish(self, root: &Path) -> Result<ReadContext> {
        self.verify()?;
        let scope = Scope::open(root)?;
        if scope.git.identity() != self.metadata.git.identity()
            || scope.common.identity() != self.metadata.common.identity()
            || scope.contains_project(&self.executable)
        {
            return Err(error("changed"));
        }
        let context = ReadContext {
            scope,
            executable: self.executable,
            cancel: Arc::default(),
        };
        context.validate()?;
        self.metadata.verify()?;
        Ok(context)
    }
}
impl ReadContext {
    pub(super) fn into_move_context(
        self,
        forward: &crate::file_access::Identity,
        backward: &crate::file_access::Identity,
    ) -> Result<MoveContext> {
        self.executable.verify().map_err(|_| error("changed"))?;
        let result = MoveContext {
            metadata: self.scope.into_move_metadata(forward, backward)?,
            executable: self.executable,
        };
        result.verify()?;
        Ok(result)
    }
    pub(super) fn managed_root_git(&self) -> Result<super::windows_scope::managed_git::RootGit> {
        super::windows_scope::managed_git::RootGit::capture(self)
    }
    // Borrow the program already admitted against the ORIGINAL source scope.
    // No PATH re-search and no arbitrary Command constructor is exposed.
    pub(super) fn selected_program(&self) -> &PinnedPath {
        &self.executable
    }
    pub fn open(root: &Path) -> Result<Self> {
        Self::open_with_cancel(root, Arc::default())
    }
    pub fn open_with_cancel(root: &Path, cancel: Arc<AtomicBool>) -> Result<Self> {
        git::environment()?;
        let scope = Scope::open(root)?;
        let executable = executable(&scope)?;
        let context = Self {
            scope,
            executable,
            cancel,
        };
        context.validate()?;
        Ok(context)
    }
    fn validate(&self) -> Result<()> {
        // Explicit work-tree selection must not silently override a configured
        // layout. This first slice supports only default main/linked layouts.
        let output = self.run(Read::LayoutSettings, &self.cancel, Duration::from_secs(10))?;
        read_policy::validate_layout(output, |name, boolean| self.config(name, boolean))
    }
    pub fn execute(
        &self,
        args: &[&str],
        cancel: &AtomicBool,
        timeout: Duration,
    ) -> Result<git::Output> {
        self.run(Read::Query(args), cancel, timeout)?
            .ok_or(error("tooLarge"))
    }
    fn run(
        &self,
        read: Read<'_>,
        cancel: &AtomicBool,
        timeout: Duration,
    ) -> Result<Option<git::Output>> {
        let args = match read {
            Read::LayoutSettings => read_policy::LAYOUT_SETTINGS,
            Read::Query(args) if read_policy::allowed(args) => args,
            Read::Query(_) => return Err(error("unsupportedGit")),
        };
        // Reject inherited overrides before adding this child's fixed context.
        git::environment()?;
        self.scope.verify()?;
        self.executable.verify().map_err(|_| error("changed"))?;
        let paths = crate::worktrees::windows_git::paths::Paths::new(&[
            &self.executable,
            &self.scope.root,
            &self.scope.git,
            &self.scope.common,
        ])?;
        let mut command = Command::new(paths.path(&self.executable)?);
        command
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_COMMON_DIR", paths.path(&self.scope.common)?)
            .args(["--no-pager", "--no-replace-objects", "-c"])
            // Only traditional hooksPath lookup is addressed by this held file.
            // These fixed read commands do not authorize configured hooks.
            .arg(format!(
                "core.hooksPath={}",
                paths.path(&self.executable)?.display()
            ))
            .args([
                "-c",
                "core.fsmonitor=false",
                "-c",
                "maintenance.auto=false",
                "-c",
                "gc.auto=0",
                "-c",
                "submodule.recurse=false",
                "-c",
                "worktree.guessRemote=false",
                "-c",
                "credential.helper=",
            ])
            .arg("--git-dir")
            .arg(paths.path(&self.scope.git)?)
            .arg("--work-tree")
            .arg(paths.path(&self.scope.root)?)
            .arg("-C")
            .arg(paths.path(&self.scope.root)?)
            .args(args)
            .current_dir(paths.path(&self.scope.root)?)
            .stdin(Stdio::null());
        let output = match read {
            Read::LayoutSettings => git::execute_checkout_settings(command, cancel, timeout),
            Read::Query(_) => git::execute_command(command, cancel, timeout).map(Some),
        };
        paths.verify()?;
        // The exact child has been reaped and its direct Job is inactive.
        self.scope.verify()?;
        self.executable.verify().map_err(|_| error("changed"))?;
        output
    }
    pub(super) fn query(&self, args: &[&str]) -> Result<git::Output> {
        self.execute(args, &self.cancel, Duration::from_secs(10))
    }
    pub fn read(&self, args: &[&str]) -> Result<Vec<u8>> {
        let output = self.query(args)?;
        if output.success {
            Ok(output.bytes)
        } else {
            Err(error("unavailable"))
        }
    }
    pub fn text(&self, args: &[&str]) -> Result<String> {
        String::from_utf8(self.read(args)?)
            .map(|s| s.strip_suffix('\n').unwrap_or(&s).to_owned())
            .map_err(|_| error("unsupportedGit"))
    }
    pub fn config(&self, name: &str, boolean: bool) -> Result<Option<String>> {
        let mut args = vec!["config"];
        if boolean {
            args.push("--type=bool");
        }
        args.extend(["--get", name]);
        let output = self.query(&args)?;
        #[cfg(test)]
        eprintln!(
            "FARFOLD_WINDOWS_GIT_TEST_CONFIG {}",
            serde_json::json!({
                "name": name,
                "boolean": boolean,
                "exitCode": output.code,
                "success": output.success,
                "stdoutBytes": output.bytes.len(),
            })
        );
        match output.code {
            Some(1) if output.bytes.is_empty() => Ok(None),
            Some(0) => String::from_utf8(output.bytes)
                .map(|s| Some(s.strip_suffix('\n').unwrap_or(&s).to_owned()))
                .map_err(|_| error("unsupportedGit")),
            _ => Err(error("unsupportedGit")),
        }
    }
}
pub(super) fn execute(
    root: &Path,
    args: &[&str],
    cancel: &AtomicBool,
    timeout: Duration,
) -> Result<git::Output> {
    ReadContext::open(root)?.execute(args, cancel, timeout)
}

#[cfg(test)]
#[path = "windows_git_launch_matrix_tests.rs"]
pub(super) mod launch_matrix_tests;

// The same originally selected program and shared metadata outlive only linked
// body/private read pins. This object exposes verification, never a command.
pub(super) struct RemovalContext {
    metadata: super::windows_scope::RemoveMetadata,
    executable: PinnedPath,
}
impl RemovalContext {
    pub(super) fn verify(&self) -> Result<()> {
        git::environment()?;
        self.metadata.verify()?;
        self.executable.verify().map_err(|_| error("changed"))
    }
}
impl ReadContext {
    pub(super) fn into_removal_context(
        self,
        snapshot: &super::inspect::Snapshot,
    ) -> Result<RemovalContext> {
        let value = RemovalContext {
            metadata: self.scope.into_remove_metadata(snapshot)?,
            executable: self.executable,
        };
        value.verify()?;
        Ok(value)
    }
}
