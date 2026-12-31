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
    os::windows::fs::{FileExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::Command,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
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

// Do not pass a second provider, proxy, CA override or Node preload through a
// case variant. Keep system and user environment including HOME unchanged.
pub(in crate::acp_client) fn permitted_variable(key: &OsStr) -> bool {
    let Some(key) = key.to_str() else {
        return false;
    };
    let upper = key.to_ascii_uppercase();
    ![
        "CODEX_",
        "OPENAI_",
        "CHATGPT_",
        "NODE_",
        "ELECTRON_",
        "SSL_CERT_",
        "CARGO_HTTP_",
        "OTEL_",
        "NPM_CONFIG_",
        "GIT_CONFIG_",
        "AWS_",
        "AZURE_",
        "ANTHROPIC_",
        "GOOGLE_",
    ]
    .iter()
    .any(|prefix| upper.starts_with(prefix))
        && ![
            "_PROXY",
            "_API_KEY",
            "_APIKEY",
            "_SECRET",
            "_TOKEN",
            "_PASSWORD",
        ]
        .iter()
        .any(|suffix| upper.ends_with(suffix))
        && !matches!(
            upper.as_str(),
            "REQUESTS_CA_BUNDLE"
                | "CURL_CA_BUNDLE"
                | "SSH_AUTH_SOCK"
                | "OPENSSL_CONF"
                | "SSLKEYLOGFILE"
                | "RUST_LOG"
                | "RUST_LOG_STYLE"
                | "RUST_BACKTRACE"
                | "RUST_LIB_BACKTRACE"
                | "NODE_OPTIONS"
                | "NODE_PATH"
                | "SSL_CERT_FILE"
                | "RUSTLS_PLATFORM_VERIFIER"
        )
}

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

pub(in crate::acp_client) fn launch(row: &AgentRow) -> Result<Launch> {
    if !mxc_sdk::v1::platform_support()
        .available_methods
        .iter()
        .any(|method| method.eq_ignore_ascii_case("processcontainer"))
    {
        return Err(Code::PlatformUnsupported.into());
    }
    let original = Original::capture(original_home(row)?)?;
    let native = ReviewedProgram::open(row, &original.home)?;
    let tmp = PinnedPath::directory(&std::env::temp_dir()).map_err(|_| Code::CwdUnavailable)?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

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
        let tmp = crate::test_support::tempdir().unwrap();
        let path = tmp.path().join("installation_id");
        fs::write(
            &path,
            format!("{:08x}-{:04x}-{:04x}-{:04x}-{:012x}", 9, 2, 3, 4, 5),
        )
        .unwrap();
        fs::write(tmp.path().join("auth.json"), b"synthetic").unwrap();
        let open = || Original::capture(private_directory(tmp.path()).unwrap());
        let peer = File::options().read(true).write(true).open(&path).unwrap();
        peer.try_lock().unwrap();
        assert!(open().is_err());
        peer.unlock().unwrap();
        let held = open().unwrap();
        assert!(peer.try_lock().is_err());
        peer.try_lock_shared().unwrap();
        assert!(held.current());
        assert!(fs::rename(&path, tmp.path().join("moved")).is_err());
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
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../scripts/codex-windows-history.fixture.mjs");
        let mut command = Command::new("node");
        command
            .arg(fixture)
            .arg(crate::windows_process::helper_executable().unwrap());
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
        let tmp = crate::test_support::tempdir().unwrap();
        let path = tmp.path().join("auth.json");
        fs::write(&path, "synthetic").unwrap();
        let acl = OwnedDacl::new(&path);
        let home = PinnedPath::directory(tmp.path()).unwrap();
        acl.set("D:P(A;;FR;;;WD)");
        assert!(auth(&home).is_err());
        acl.restore();
    }
}
