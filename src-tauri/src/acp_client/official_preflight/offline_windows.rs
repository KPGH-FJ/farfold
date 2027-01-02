//! The original-account probe runs a fixed, network-denied official process.
//! The working connection has a separate profile and never receives this auth.
#[path = "windows_isolation.rs"]
mod isolation;
#[path = "windows_program.rs"]
mod program;
use crate::acp_client::extension_inventory::{Code, Result};
use crate::file_access::{self, PinnedPath, Stamp};
use crate::meta_store::AgentRow;
pub(in crate::acp_client) use program::{ReviewedProgram, ordinary};
use sha2::{Digest, Sha256};
use std::{
    ffi::{OsStr, OsString},
    fs::File,
    os::windows::{
        ffi::OsStringExt,
        fs::{FileExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    process::Command,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE, GetShortPathNameW,
};

const PROBE: &str = "--farfold-codex-account";
pub(in crate::acp_client) const HISTORY: &str = "--farfold-codex-history-owner";
const TEMP: &str = "farfold-codex-preparation-";

pub(in crate::acp_client) fn private_directory(path: &Path) -> Result<PinnedPath> {
    let pin = PinnedPath::directory(path).map_err(|_| Code::ConfigurationReadOnly)?;
    if ordinary(Path::new(&pin.path))? != ordinary(path)? {
        return Err(Code::ConfigurationChanged.into());
    }
    file_access::private_owner(pin.file()).map_err(|_| Code::ConfigurationReadOnly)?;
    Ok(pin)
}

pub(in crate::acp_client) fn original_home(row: &AgentRow) -> Result<PinnedPath> {
    let mut selected = std::env::var_os("CODEX_HOME");
    let mut seen = false;
    for (name, value) in &row.env {
        if name.eq_ignore_ascii_case("CODEX_HOME") {
            if seen {
                return Err(Code::ConfigurationChanged.into());
            }
            seen = true;
            selected = Some(OsString::from(value));
        }
    }
    let system = user_root()?;
    let home = selected
        .map(PathBuf::from)
        .unwrap_or_else(|| system.join(".codex"));
    original(&home)
}

fn user_root() -> Result<PathBuf> {
    std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .ok_or(Code::ConfigurationReadOnly.into())
}

fn original(path: &Path) -> Result<PinnedPath> {
    let home = private_directory(path)?;
    let user = PinnedPath::directory(&user_root()?).map_err(|_| Code::ConfigurationReadOnly)?;
    if !home.has_ancestor(user.identity()) || home.identity() == user.identity() {
        return Err(Code::ConfigurationReadOnly.into());
    }
    Ok(home)
}

pub(in crate::acp_client) fn auth(home: &PinnedPath) -> Result<Stamp> {
    file_access::private_metadata(home.file(), OsStr::new("auth.json"))
        .map_err(|_| Code::ConfigurationReadOnly)?
        .filter(|s| s.size > 0)
        .ok_or(Code::Unavailable.into())
}

pub(in crate::acp_client) fn disjoint(left: &PinnedPath, right: &PinnedPath) -> bool {
    !left.has_ancestor(right.identity()) && !right.has_ancestor(left.identity())
}

struct Original {
    home: PinnedPath,
    auth: Stamp,
    id: File,
    stamp: Stamp,
    hash: [u8; 32],
}

impl Original {
    fn capture(home: PinnedPath) -> Result<Self> {
        let auth = auth(&home)?;
        let name = OsStr::new("installation_id");
        let stamp = file_access::private_metadata(home.file(), name)
            .map_err(|_| Code::ConfigurationReadOnly)?
            .ok_or(Code::ConfigurationReadOnly)?;
        // The CLI locks this existing file read/write even on its read path.
        // Deny delete/replace and admit only a complete pre-existing UUID.
        let id = File::options()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(Path::new(&home.path).join(name))
            .map_err(|_| Code::ConfigurationReadOnly)?;
        if file_access::stamp(&id).ok().as_ref() != Some(&stamp) {
            return Err(Code::ConfigurationChanged.into());
        }
        // The official reader uses a shared file lock too. Take it without
        // waiting before the first byte, and keep it until the job has exited.
        id.try_lock_shared()
            .map_err(|_| Code::ConfigurationReadOnly)?;
        let hash = installation(&id).ok_or(Code::ConfigurationReadOnly)?;
        let original = Self {
            home,
            auth,
            id,
            stamp,
            hash,
        };
        if !original.current() {
            return Err(Code::ConfigurationChanged.into());
        }
        Ok(original)
    }

    fn current(&self) -> bool {
        self.home.verify().is_ok()
            && file_access::private_owner(self.home.file()).is_ok()
            && auth(&self.home).ok().as_ref() == Some(&self.auth)
            && file_access::private_metadata(self.home.file(), OsStr::new("installation_id"))
                .ok()
                .flatten()
                .as_ref()
                == Some(&self.stamp)
            && file_access::stamp(&self.id).ok().as_ref() == Some(&self.stamp)
            && installation(&self.id) == Some(self.hash)
    }
}

fn installation(file: &File) -> Option<[u8; 32]> {
    let mut buffer = [0u8; 65];
    let count = file.seek_read(&mut buffer, 0).ok()?;
    if u64::try_from(count).ok()? != file.metadata().ok()?.len() {
        return None;
    }
    let bytes = &buffer[..count];
    let text = bytes
        .strip_suffix(b"\r\n")
        .or_else(|| bytes.strip_suffix(b"\n"))
        .unwrap_or(bytes);
    if text.len() != 36
        || !text.iter().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                *b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
    {
        return None;
    }
    Some(Sha256::digest(bytes).into())
}

use super::permitted_variable;

pub(in crate::acp_client) fn prevent_inherited_connections(command: &mut Command) -> Result<()> {
    for (key, _) in std::env::vars_os() {
        if !permitted_variable(&key) {
            command.env_remove(key);
        }
    }
    Ok(())
}

pub(in crate::acp_client) struct Launch {
    pub(in crate::acp_client) command: Option<Command>,
    original: Original,
    native: ReviewedProgram,
    _scratch: tempfile::TempDir,
}

impl Launch {
    pub(in crate::acp_client) fn unchanged(&self) -> bool {
        self.native.current() && self.original.current()
    }
}

pub(in crate::acp_client) fn available() -> bool {
    mxc_sdk::v1::platform_support()
        .available_methods
        .iter()
        .any(|method| method.eq_ignore_ascii_case("processcontainer"))
}

fn short_name(directory: &PinnedPath) -> Result<PathBuf> {
    let long: Vec<_> = directory.path.encode_utf16().chain(Some(0)).collect();
    let mut buffer = vec![0u16; 4097];
    // SAFETY: the pinned name is NUL-terminated. Both buffers are live and
    // distinct, and the API receives the writable length in UTF-16 units.
    let count =
        unsafe { GetShortPathNameW(long.as_ptr(), buffer.as_mut_ptr(), buffer.len() as u32) }
            as usize;
    if count == 0 || count >= buffer.len() {
        return Err(Code::CwdUnavailable.into());
    }
    ordinary(Path::new(&OsString::from_wide(&buffer[..count])))
}

fn pin_temporary(path: &Path, local: Option<&OsStr>) -> Result<PinnedPath> {
    if let Ok(directory) = PinnedPath::directory(path) {
        return Ok(directory);
    }
    // GetTempPath2W can return the 8.3 spelling of the user's default Temp.
    // Ask Windows for the alias of the already pinned long name. Never follow
    // an untrusted alias or junction to discover the directory to use.
    let requested = ordinary(path)?;
    let default = Path::new(local.ok_or(Code::CwdUnavailable)?).join("Temp");
    let directory = private_directory(&default)?;
    if requested == default || requested != short_name(&directory)? {
        return Err(Code::CwdUnavailable.into());
    }
    Ok(directory)
}

fn temporary_directory() -> Result<PinnedPath> {
    pin_temporary(
        &std::env::temp_dir(),
        std::env::var_os("LOCALAPPDATA").as_deref(),
    )
}

pub(in crate::acp_client) fn launch(row: &AgentRow) -> Result<Launch> {
    if !available() {
        return Err(Code::PlatformUnsupported.into());
    }
    let original = Original::capture(original_home(row)?)?;
    let native = ReviewedProgram::open(row, &original.home)?;
    let tmp = temporary_directory()?;
    if tmp.has_ancestor(original.home.identity()) {
        return Err(Code::CwdUnavailable.into());
    }
    let scratch = tempfile::Builder::new()
        .prefix(TEMP)
        .tempdir_in(&tmp.path)
        .map_err(|_| Code::CwdUnavailable)?;
    private_directory(scratch.path())?;
    isolation::check_support(native.path(), &original, scratch.path())?;
    let mut command = Command::new(
        crate::windows_process::helper_executable().map_err(|_| Code::EntryUnverified)?,
    );
    command
        .arg(PROBE)
        .arg(native.path())
        .arg(&original.home.path)
        .current_dir(scratch.path());
    prevent_inherited_connections(&mut command)?;
    let launch = Launch {
        command: Some(command),
        original,
        native,
        _scratch: scratch,
    };
    if !launch.unchanged() {
        return Err(Code::ConfigurationChanged.into());
    }
    Ok(launch)
}

fn history(profile: &Path, rollout: &Path) -> Result<()> {
    let profile_pin = private_directory(profile)?;
    let root = profile.join("sessions");
    let sessions = private_directory(&root)?;
    let parent = private_directory(rollout.parent().ok_or(Code::InvalidRequest)?)?;
    let name = rollout
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or(Code::InvalidRequest)?;
    if profile.file_name() != Some(OsStr::new("codex-app-server"))
        || !name.starts_with("rollout-")
        || !name.ends_with(".jsonl")
        || !rollout.starts_with(&root)
        || !sessions.has_ancestor(profile_pin.identity())
        || !parent.has_ancestor(sessions.identity())
        || file_access::private_metadata(parent.file(), OsStr::new(name))
            .map_err(|_| Code::ConfigurationReadOnly)?
            .is_none()
    {
        return Err(Code::ConfigurationReadOnly.into());
    }
    parent
        .verify()
        .map_err(|_| Code::ConfigurationChanged.into())
}

pub(crate) fn helper_if_requested() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    let mode = args.next()?;
    let mode = mode.to_str()?;
    if !matches!(mode, PROBE | HISTORY) {
        return None;
    }
    let valid = match (args.next(), args.next(), args.next()) {
        (Some(first), Some(second), None) => {
            let (first, second) = (Path::new(&first), Path::new(&second));
            if mode == HISTORY {
                history(first, second).is_ok()
            } else {
                use std::io::Write;
                isolation::probe(first, second).is_ok_and(|digest| {
                    let mut output = std::io::stdout().lock();
                    output
                        .write_all(digest.as_bytes())
                        .and_then(|_| output.flush())
                        .is_ok()
                })
            }
        }
        _ => false,
    };
    Some(if valid { 0 } else { 1 })
}

// CI can run with an elevated token whose default owner is a group. Give
// only these new synthetic objects the current user's SID at creation. Never
// take ownership of an existing object or change production admission.
#[cfg(test)]
pub(in crate::acp_client) fn private_fixture(dirs: &[&str], files: &[&str]) -> tempfile::TempDir {
    use std::{io::Write, process::Stdio};
    let tmp = crate::test_support::tempdir().unwrap();
    for name in dirs.iter().chain(files) {
        assert!(name.split('/').all(|part| {
            !matches!(part, "" | "." | "..")
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        }));
    }
    let shell = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let create = r#"
$ErrorActionPreference = 'Stop'
$parts = [Console]::In.ReadToEnd().Split(':')
if ($parts.Length -ne 2) { exit 1 }
$root = (Get-Location).ProviderPath
if (([IO.File]::GetAttributes($root) -band [IO.FileAttributes]::ReparsePoint) -or
    [IO.Directory]::GetFileSystemEntries($root).Length) { exit 1 }
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$dir = [Security.AccessControl.DirectorySecurity]::new()
$dir.SetOwner($user)
$dir.SetAccessRuleProtection($true, $false)
$dir.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
  $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
foreach ($name in $parts[0].Split(';')) {
  $path = [IO.Path]::Combine($root, $name)
  if (Test-Path -LiteralPath $path) { exit 1 }
  [void][IO.Directory]::CreateDirectory($path, $dir)
  if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
}
$file = [Security.AccessControl.FileSecurity]::new()
$file.SetOwner($user)
$file.SetAccessRuleProtection($true, $false)
$file.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user,'FullControl','Allow'))
foreach ($name in $parts[1].Split(';')) {
  $stream = [IO.FileStream]::new([IO.Path]::Combine($root, $name), [IO.FileMode]::CreateNew,
    [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None,
    4096, [IO.FileOptions]::None, $file)
  $stream.Dispose()
}
"#;
    let mut command = Command::new(shell);
    prevent_inherited_connections(&mut command).unwrap();
    let mut child = command
        .current_dir(tmp.path())
        .stdin(Stdio::piped())
        .args(["-NoProfile", "-NonInteractive", "-Command", create])
        .spawn()
        .expect("create the private Windows fixture");
    let input = format!("{}:{}", dirs.join(";"), files.join(";"));
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let status = child.wait().unwrap();
    assert!(status.success(), "private Windows fixture: {status:?}");
    tmp
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn system_temp_alias_is_limited_to_the_pinned_default_directory() {
        let root = private_fixture(
            &[
                "local-application-data",
                "local-application-data/Temp",
                "other",
                "other/Temp",
            ],
            &["local-application-data/Temp/marker"],
        );
        let local = root.path().join("local-application-data");
        let long = local.join("Temp");
        let direct = pin_temporary(&long, None).unwrap();
        let short = short_name(&direct).unwrap();
        let other = root.path().join("other");
        // Like GetTempPath2W, include the trailing directory separator.
        let selected = pin_temporary(&short.join(""), Some(local.as_os_str())).unwrap();
        assert_eq!(selected.identity(), direct.identity());
        assert_eq!(selected.path, direct.path);
        assert!(pin_temporary(&local.join("absent"), Some(local.as_os_str())).is_err());
        // NTFS can have 8.3 name creation disabled. In that case the OS
        // returns the long path, which still takes the normal strict route.
        if !short.as_os_str().eq_ignore_ascii_case(long.as_os_str()) {
            assert!(PinnedPath::directory(&short).is_err());
            assert!(private_directory(&short).is_err());
            assert!(pin_temporary(&short, None).is_err());
            assert!(pin_temporary(&short, Some(other.as_os_str())).is_err());
            assert!(pin_temporary(&short.join("marker"), Some(local.as_os_str())).is_err());
        }
    }

    #[test]
    fn missing_or_damaged_installation_id_cannot_trigger_repair() {
        let tmp = crate::test_support::tempdir().unwrap();
        let path = tmp.path().join("installation_id");
        let valid = format!("{:08x}-{:04x}-{:04x}-{:04x}-{:012x}", 1, 2, 3, 4, 5);
        fs::write(&path, &valid).unwrap();
        let read = || installation(&File::open(&path).unwrap());
        let original = read().unwrap();
        fs::write(&path, format!("{valid}\r\n")).unwrap();
        assert_ne!(read(), Some(original));
        for bad in [
            "",
            "x",
            &format!("{valid}0"),
            &format!(" {valid}"),
            &"9".repeat(100),
        ] {
            fs::write(&path, bad).unwrap();
            assert_eq!(read(), None);
            assert_eq!(fs::read_to_string(&path).unwrap(), bad);
        }
    }

    #[test]
    fn original_id_cannot_be_read_during_repair_or_replaced_during_the_check() {
        let tmp = private_fixture(
            &["original"],
            &["original/auth.json", "original/installation_id"],
        );
        let home = tmp.path().join("original");
        let path = home.join("installation_id");
        fs::write(
            &path,
            format!("{:08x}-{:04x}-{:04x}-{:04x}-{:012x}", 9, 2, 3, 4, 5),
        )
        .unwrap();
        fs::write(home.join("auth.json"), b"synthetic").unwrap();
        let open = || Original::capture(private_directory(&home).unwrap());
        let peer = File::options().read(true).write(true).open(&path).unwrap();
        peer.try_lock().unwrap();
        assert!(open().is_err());
        peer.unlock().unwrap();
        let held = open().unwrap();
        assert!(peer.try_lock().is_err());
        peer.try_lock_shared().unwrap();
        assert!(held.current());
        assert!(fs::rename(&path, home.join("moved")).is_err());
        peer.unlock().unwrap();
        drop(held);
        peer.try_lock().unwrap();
    }

    #[test]
    fn previous_id_and_directory_cannot_cover_another_workspace_or_link() {
        let tmp = crate::test_support::tempdir().unwrap();
        let profile = tmp.path().join("codex-app-server");
        let sessions = profile.join("sessions");
        fs::create_dir_all(&sessions).unwrap();
        let old = PinnedPath::directory(&profile).unwrap();
        let child = PinnedPath::directory(&sessions).unwrap();
        assert!(!disjoint(&old, &old));
        assert!(!disjoint(&old, &child));
        assert!(!disjoint(&child, &old));
        let marker = tmp.path().join("rollout-other.jsonl");
        fs::write(&marker, b"controlled").unwrap();
        assert!(history(&profile, &marker).is_err());
        let alias = sessions.join("rollout-other.jsonl");
        fs::hard_link(&marker, &alias).unwrap();
        assert!(history(&profile, &alias).is_err());
        assert!(program::native_file(&marker).is_err());
        assert!(isolation::probe(&marker, &profile).is_err());
        assert!(!profile.join("installation_id").exists());
    }

    #[test]
    fn native_history_requires_the_held_owner_during_worker_replay() {
        let tmp = private_fixture(
            &["codex-app-server", "codex-app-server/sessions"],
            &[
                "codex-app-server/sessions/rollout-fixture-demo-talk.jsonl",
                "codex-app-server/sessions/rollout-second-demo-talk.jsonl",
            ],
        );
        let profile = tmp.path().join("codex-app-server");
        let sessions = profile.join("sessions");
        for name in [
            "rollout-fixture-demo-talk.jsonl",
            "rollout-second-demo-talk.jsonl",
        ] {
            history(&profile, &sessions.join(name)).unwrap();
        }
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../scripts/codex-windows-history.fixture.mjs");
        let mut command = Command::new("node");
        command
            .arg(fixture)
            .arg(crate::windows_process::helper_executable().unwrap())
            .arg(sessions);
        prevent_inherited_connections(&mut command).unwrap();
        let result = command.output().expect("start the Node history fixture");
        assert!(
            result.status.success(),
            "synthetic replay failed: {:?}",
            result.status
        );
    }

    #[test]
    fn broadly_readable_auth_fails_even_when_the_current_user_can_read_it() {
        use crate::file_access::security_test_fixture::OwnedDacl;
        let tmp = private_fixture(&["original"], &["original/auth.json"]);
        let original = tmp.path().join("original");
        let path = original.join("auth.json");
        fs::write(&path, "synthetic").unwrap();
        let home = private_directory(&original).unwrap();
        assert!(auth(&home).is_ok());
        let acl = OwnedDacl::new(&path);
        acl.set("D:P(A;;FR;;;WD)");
        assert!(auth(&home).is_err());
        acl.restore();
        assert!(auth(&home).is_ok());
    }
}
