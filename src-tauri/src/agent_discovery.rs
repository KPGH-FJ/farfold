//! Local agent discovery.
//!
//! Candidate directories come from the login-shell PATH plus the well-known
//! install locations GUI apps do not inherit (`~/.opencode/bin`, nvm, npm
//! globals, Homebrew). Discovery is a probe only — presence is reported, and
//! compatibility is decided by the ACP handshake at connect time, not here.

use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::agent_catalog::{AgentDef, builtin_defs};
use crate::shell_env;

#[cfg(target_os = "macos")]
pub(crate) mod nvm;

const VERSION_TIMEOUT: Duration = Duration::from_secs(10);
/// Bound on `--version` output we bother parsing.
const VERSION_OUTPUT_CAP: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredBinary {
    pub agent_id: String,
    pub path: String,
    pub version: Option<String>,
}

fn home_dir() -> Option<PathBuf> {
    crate::process_platform::home_dir()
}

/// All directories probed for agent binaries: login-shell PATH entries plus
/// the standard install locations, deduplicated, existing dirs only.
pub fn candidate_dirs() -> Vec<PathBuf> {
    let env = shell_env::command_env();
    candidate_dirs_from(env.get("PATH").map(String::as_str), home_dir().as_deref())
}

fn candidate_dirs_from(path: Option<&str>, home: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = path
        .map(|path| std::env::split_paths(path).collect())
        .unwrap_or_default();

    if let Some(home) = home.filter(|home| home.is_absolute()) {
        for extra in [".opencode/bin", ".local/bin", ".npm-global/bin"] {
            dirs.push(home.join(extra));
        }
        let nvm_root = home.join(".nvm/versions/node");
        dirs.extend(nvm_bin_dirs(&nvm_root));
    }
    #[cfg(unix)]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    #[cfg(windows)]
    {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("npm"));
        }
        if let Some(programs) = std::env::var_os("ProgramFiles") {
            dirs.push(PathBuf::from(programs).join("nodejs"));
        }
    }

    let mut seen = std::collections::HashSet::new();
    // An empty or relative PATH entry must never turn the working directory
    // into a source of launch commands, even for an optional version probe.
    dirs.retain(|dir| dir.is_absolute() && dir.is_dir() && seen.insert(dir.clone()));
    dirs
}

fn nvm_bin_dirs(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut versions: Vec<_> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let name = name.to_str()?;
            let version = semver::Version::parse(name.strip_prefix('v').unwrap_or(name)).ok()?;
            let bin = entry.path().join("bin");
            bin.is_dir().then_some((version, bin))
        })
        .collect();
    versions.sort_by(|a, b| b.0.cmp(&a.0));
    // Match discovery's per-Agent bound. Preserve several intentional installs
    // without walking the user's filesystem or assuming PATH lists every copy.
    versions
        .into_iter()
        .take(16)
        .map(|(_, path)| path)
        .collect()
}

fn is_executable(path: &Path) -> bool {
    crate::process_platform::executable(path)
}

fn binary_in(directory: &Path, binary: &str) -> Option<PathBuf> {
    let path = directory.join(binary);
    if is_executable(&path) {
        return Some(path);
    }
    #[cfg(windows)]
    if path.extension().is_none() {
        for extension in ["exe", "com", "cmd", "bat"] {
            let candidate = path.with_extension(extension);
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

/// Locate `binary` in `dirs`. Returns the first match (PATH order wins).
pub fn find_binary(binary: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    if Path::new(binary).components().count() > 1 || Path::new(binary).is_absolute() {
        let path = PathBuf::from(binary);
        return is_executable(&path).then_some(path);
    }
    dirs.iter()
        .filter(|dir| dir.is_absolute())
        .find_map(|dir| binary_in(dir, binary))
}

fn parse_version_output(output: &str) -> Option<String> {
    let trimmed = output.trim();
    if trimmed.is_empty() {
        return None;
    }
    // First semver-ish token, else the first line trimmed.
    for token in trimmed.split_whitespace() {
        let token = token.trim_matches(|c: char| c == 'v' || c == '(' || c == ')' || c == ',');
        if semver::Version::parse(token).is_ok() {
            return Some(token.to_string());
        }
    }
    trimmed
        .lines()
        .next()
        .map(|line| line.chars().take(80).collect())
}

/// Run `<binary> --version` with a hard timeout; output is capped.
pub fn probe_version(binary: &Path) -> Option<String> {
    probe_version_for(binary, VERSION_TIMEOUT)
}

fn probe_version_for(binary: &Path, timeout: Duration) -> Option<String> {
    version_output(binary, timeout, || Ok(()))
        .ok()
        .flatten()
        .and_then(|output| parse_version_output(&output))
}

struct VersionChild {
    child: Child,
    _group: crate::process_platform::OwnedGroup,
}

impl Drop for VersionChild {
    fn drop(&mut self) {
        // A wrapper may exit before its descendants close stdout. The probe
        // owns this group, including after the leader has already exited.
        crate::supervisor::signal_owned_group(self.child.id(), crate::supervisor::KILL);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
fn version_probe_diagnostic(
    reason: &'static str,
    errno: Option<i32>,
    exit_code: Option<i32>,
    bytes: usize,
    eof: bool,
) {
    eprintln!(
        "[farfold-version-probe] reason={reason} errno={errno:?} exit_code={exit_code:?} bytes={bytes} eof={eof}"
    );
}

#[cfg(test)]
fn version_probe_timeout_state(
    child: &Child,
    started: Instant,
    last_exit_status: Option<std::process::ExitStatus>,
) {
    // Observe only existing state; do not poll/reap the child an extra time.
    eprintln!(
        "[farfold-version-probe-state] pid={} elapsed_ms={} last_exit_status={last_exit_status:?}",
        child.id(),
        started.elapsed().as_millis(),
    );
}

/// Shared bounded probe for discovery and install preparation. Cancellation
/// is checked even when no output arrives or a descendant retains the pipe.
pub(crate) fn version_output(
    binary: &Path,
    timeout: Duration,
    check: impl Fn() -> Result<(), String>,
) -> Result<Option<String>, String> {
    check()?;
    let environment = crate::shell_env::command_env();
    #[cfg(target_os = "macos")]
    let environment = nvm::for_local_program(binary, environment)?;
    let mut command = Command::new(binary);
    command.arg("--version").envs(environment);
    let pending =
        crate::process_platform::prepare_command(&mut command).map_err(|_| "无法准备程序检查")?;
    let child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        #[cfg(test)]
        if let Err(error) = child {
            version_probe_diagnostic("spawn_failed", error.raw_os_error(), None, 0, false);
        }
        return Ok(None);
    };
    let group = pending
        .attach_or_reap(Some(child.id()), || {
            let _ = child.kill();
            matches!(child.try_wait(), Ok(Some(_)))
        })
        .map_err(|_| "无法确认程序检查进程")?;
    let mut child = VersionChild {
        child,
        _group: group,
    };
    let Some(stdout) = child.child.stdout.take() else {
        #[cfg(test)]
        version_probe_diagnostic("stdout_missing", None, None, 0, false);
        return Ok(None);
    };
    let mut stdout =
        crate::process_platform::PipeReader::new(stdout).map_err(|_| "无法读取程序检查结果")?;
    #[cfg(test)]
    let probe_started = Instant::now();
    #[cfg(test)]
    let mut last_exit_status = None;
    let deadline = Instant::now() + timeout;
    let mut buffer = Vec::new();
    let mut eof = false;
    let mut chunk = [0u8; 4096];
    loop {
        check()?;
        if Instant::now() >= deadline {
            #[cfg(test)]
            {
                version_probe_diagnostic("deadline_loop", None, None, buffer.len(), eof);
                version_probe_timeout_state(&child.child, probe_started, last_exit_status);
            }
            return Ok(None);
        }
        while !eof {
            check()?;
            if Instant::now() >= deadline {
                #[cfg(test)]
                {
                    version_probe_diagnostic("deadline_read", None, None, buffer.len(), eof);
                    version_probe_timeout_state(&child.child, probe_started, last_exit_status);
                }
                return Ok(None);
            }
            match stdout.read(&mut chunk) {
                Ok(0) => eof = true,
                Ok(count) if buffer.len() + count <= VERSION_OUTPUT_CAP => {
                    buffer.extend_from_slice(&chunk[..count]);
                }
                Ok(_count) => {
                    #[cfg(test)]
                    version_probe_diagnostic("output_cap", None, None, buffer.len() + _count, eof);
                    return Ok(None);
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => break,
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_error) => {
                    #[cfg(test)]
                    version_probe_diagnostic(
                        "read_failed",
                        _error.raw_os_error(),
                        None,
                        buffer.len(),
                        eof,
                    );
                    return Ok(None);
                }
            }
        }
        match child.child.try_wait() {
            Ok(Some(status)) if status.success() && eof => {
                return Ok(Some(String::from_utf8_lossy(&buffer).trim().to_string()));
            }
            Ok(Some(status)) if !status.success() => {
                #[cfg(test)]
                version_probe_diagnostic("exit_failed", None, status.code(), buffer.len(), eof);
                return Ok(None);
            }
            Err(_error) => {
                #[cfg(test)]
                version_probe_diagnostic(
                    "wait_failed",
                    _error.raw_os_error(),
                    None,
                    buffer.len(),
                    eof,
                );
                return Ok(None);
            }
            #[cfg(test)]
            Ok(Some(status)) => last_exit_status = Some(status),
            _ => {}
        }
        std::thread::sleep(
            deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(20)),
        );
    }
}

/// Find executable paths in search order. Inventory retains alternate installs.
pub(crate) fn discover_paths(dirs: &[PathBuf]) -> Vec<DiscoveredBinary> {
    let mut found = Vec::new();
    for def in builtin_defs() {
        let mut seen = std::collections::HashSet::new();
        for dir in dirs {
            let Some(path) = binary_in(dir, def.discovery_binary) else {
                continue;
            };
            let Ok(path) = path.canonicalize() else {
                continue;
            };
            let Some(value) = path.to_str() else {
                continue;
            };
            if !seen.insert(path.clone()) {
                continue;
            }
            found.push(DiscoveredBinary {
                agent_id: def.id.into(),
                path: value.to_owned(),
                version: None,
            });
            if seen.len() >= 16 {
                break;
            }
        }
    }
    found
}

pub(crate) fn probe_versions(found: &mut [DiscoveredBinary], started: Instant) {
    let deadline = started + Duration::from_secs(20);
    for entry in found {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        if let Ok(path) = current_discovery_path(&entry.path) {
            entry.version = probe_version_for(&path, VERSION_TIMEOUT.min(remaining));
        }
    }
}

pub fn discover_def(def: &AgentDef, dirs: &[PathBuf]) -> Option<DiscoveredBinary> {
    let path = find_binary(def.discovery_binary, dirs)?;
    Some(DiscoveredBinary {
        agent_id: def.id.to_string(),
        path: path.to_str()?.to_owned(),
        version: probe_version(&path),
    })
}

pub(crate) const LOCAL_PROGRAM_CHANGED: &str = "AGENT_LOCAL_PROGRAM_CHANGED";

/// Scanning publishes canonical targets. If a new link redirects the
/// path, the user must choose again before we run a different program.
pub(crate) fn current_discovery_path(path: &str) -> Result<PathBuf, String> {
    validate_executable_path(path)
        .ok()
        .filter(|resolved| resolved == Path::new(path))
        .ok_or_else(|| LOCAL_PROGRAM_CHANGED.into())
}

pub(crate) fn is_direct_program(row: &crate::meta_store::AgentRow) -> bool {
    row.source == "discovered"
        && crate::agent_catalog::def_for(&row.id)
            .is_some_and(|def| def.binary_args.as_ref() == Some(&row.args))
}

pub(crate) fn check_program(command: &Path, registered: &str) -> Result<(), String> {
    if current_program_matches(command, registered) {
        Ok(())
    } else {
        Err(LOCAL_PROGRAM_CHANGED.into())
    }
}

/// Check both the actual launch target and the registration if it used
/// an equivalent alias. Neither may redirect to another executable.
pub(crate) fn current_program_matches(command: &Path, registered: &str) -> bool {
    let Some(path) = command.to_str() else {
        return false;
    };
    current_discovery_path(path).is_ok()
        && (registered == path
            || validate_executable_path(registered).is_ok_and(|target| target == command))
}

/// Validation for `agent_add_custom` / `prepare_discovered`: the path must be
/// an existing executable file. Returns the normalized absolute path.
pub fn validate_executable_path(raw: &str) -> Result<PathBuf, String> {
    if raw.trim().is_empty() {
        return Err("command path is empty".to_string());
    }
    let path = PathBuf::from(raw);
    if !path.exists() {
        return Err(format!("command does not exist: {raw}"));
    }
    if !path.is_file() {
        return Err(format!("command is not a file: {raw}"));
    }
    if !is_executable(&path) {
        return Err(format!("command is not executable: {raw}"));
    }
    path.canonicalize()
        .map_err(|error| format!("cannot resolve {raw}: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_scan_never_looks_in_the_working_directory_via_relative_path_entries() {
        let path = std::env::join_paths([".", "", ".."]).unwrap();
        let dirs = candidate_dirs_from(path.to_str(), None);
        assert!(dirs.iter().all(|dir| dir.is_absolute()));
    }

    #[cfg(unix)]
    #[test]
    fn local_scan_finder_path_falls_back_to_home_and_keeps_alternate_installs() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("Home With Spaces");
        let user = home.join(".opencode/bin");
        let other = home.join(".local/bin");
        let preferred = home.join("cli");
        for dir in [&user, &other, &preferred] {
            std::fs::create_dir_all(dir).unwrap();
        }
        for path in [user.join("opencode"), other.join("opencode")] {
            std::fs::write(&path, b"fixture, never executed").unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        symlink(other.join("opencode"), preferred.join("opencode")).unwrap();
        let paths = |path| {
            let dirs = candidate_dirs_from(Some(path), Some(&home))
                .into_iter()
                .filter(|dir| dir.starts_with(&home))
                .collect::<Vec<_>>();
            discover_paths(&dirs)
                .into_iter()
                .map(|entry| {
                    assert_eq!(entry.agent_id, "opencode");
                    assert!(entry.version.is_none());
                    PathBuf::from(entry.path)
                })
                .collect::<Vec<_>>()
        };
        let local = user.join("opencode").canonicalize().unwrap();
        let alternate = other.join("opencode").canonicalize().unwrap();
        assert_eq!(paths("/usr/bin:/bin"), [local.clone(), alternate.clone()]);
        assert_eq!(paths(preferred.to_str().unwrap()), [alternate, local]);
    }

    #[test]
    fn nvm_discovery_keeps_multiple_installs_in_numeric_version_order() {
        let directory = tempfile::tempdir().unwrap();
        for version in ["v9.9.0", "v10.0.0", "v22.0.0", "v24.1.0"] {
            std::fs::create_dir_all(directory.path().join(version).join("bin")).unwrap();
        }
        let dirs = nvm_bin_dirs(directory.path());
        assert_eq!(dirs.len(), 4);
        assert_eq!(dirs[0], directory.path().join("v24.1.0/bin"));
        assert_eq!(dirs[3], directory.path().join("v9.9.0/bin"));
    }

    #[test]
    fn parse_version_prefers_semver_tokens() {
        assert_eq!(
            parse_version_output("opencode 1.15.13 (build abc)").as_deref(),
            Some("1.15.13")
        );
        assert_eq!(
            parse_version_output("codex-cli 0.143.0").as_deref(),
            Some("0.143.0")
        );
        assert!(parse_version_output("").is_none());
    }

    #[test]
    fn validate_executable_path_rejects_missing_and_dirs() {
        assert!(validate_executable_path("").is_err());
        assert!(validate_executable_path("/definitely/not/here").is_err());
        let directory = tempfile::tempdir().unwrap();
        assert!(validate_executable_path(directory.path().to_str().unwrap()).is_err());
        assert!(
            validate_executable_path(std::env::current_exe().unwrap().to_str().unwrap()).is_ok()
        );
    }

    #[cfg(unix)]
    #[test]
    fn probe_version_reads_real_binary() {
        // /bin/echo ignores --version and prints it back — exercises the
        // spawn+read path without depending on a real agent.
        let output = probe_version(Path::new("/bin/echo"));
        assert_eq!(output.as_deref(), Some("--version"));
    }

    #[cfg(unix)]
    #[test]
    fn version_probe_rejects_hanging_failed_and_oversized_output() {
        use std::os::unix::fs::PermissionsExt;
        let directory = tempfile::tempdir().unwrap();
        let binary = directory.path().join("version-probe");
        for script in [
            "#!/bin/sh\n/bin/sleep 2\n/usr/bin/printf 'v1.2.3\\n'\n",
            "#!/bin/sh\n/usr/bin/printf 'v1.2.3\\n'\nexit 1\n",
            "#!/bin/sh\nwhile :; do printf '0123456789abcdef'; done\n",
        ] {
            std::fs::write(&binary, script).unwrap();
            std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
            let started = Instant::now();
            assert!(
                version_output(&binary, Duration::from_millis(75), || Ok(()))
                    .unwrap()
                    .is_none()
            );
            assert!(started.elapsed() < Duration::from_millis(750));
        }
    }

    #[test]
    fn candidate_dirs_are_existing_dirs_without_dupes() {
        let dirs = candidate_dirs();
        assert!(!dirs.is_empty());
        assert!(dirs.iter().all(|dir| dir.is_dir()));
        let unique: std::collections::HashSet<_> = dirs.iter().collect();
        assert_eq!(unique.len(), dirs.len());
    }
}
