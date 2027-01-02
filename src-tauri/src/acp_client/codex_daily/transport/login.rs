//! User-initiated setup only. The same selected native CLI owns its login,
//! storage and browser flow. Never copy auth files or write CLI settings.
#[cfg(any(windows, test))]
use super::PROFILE;
use super::{AgentRow, Code, Path, PathBuf, Result, ReviewedProgram, offline, selection};
use crate::acp_client::{
    official_preflight::permitted_variable, preparation_actions::PreparationAction,
};
use crate::pty::PreparationCheck;
use portable_pty::CommandBuilder;
use std::{ffi::OsStr, fs, sync::OnceLock};

const ACTION: &str = "login-official-work-profile";
const CHANGED: &str = "请重新核对官方程序和独立登录目录";
const FLAGS: &[&str] = &[
    "-c",
    "cli_auth_credentials_store=\"file\"",
    "-c",
    "project_root_markers=[]",
    "-c",
    "analytics.enabled=false",
];

fn arguments(logout: bool) -> Vec<String> {
    FLAGS
        .iter()
        .copied()
        .chain([if logout { "logout" } else { "login" }])
        .map(str::to_owned)
        .collect()
}

#[cfg(target_os = "macos")]
fn location(row: &AgentRow, data: &Path) -> Result<(PathBuf, ReviewedProgram)> {
    use std::os::unix::fs::MetadataExt;
    if !offline::available() {
        return Err(Code::PlatformUnsupported.into());
    }
    let original = offline::reviewed_original_home(&offline::reviewed_environment(row)?)?;
    let root = super::Profile::location(data, &original)?;
    let program = offline::reviewed_program(row, &original)?;
    // Presence is a prerequisite only. Actual identity is checked on open.
    for name in ["installation_id", "auth.json"] {
        let info = original
            .join(name)
            .symlink_metadata()
            .map_err(|_| Code::Unavailable)?;
        if !info.is_file()
            || info.nlink() != 1
            || info.uid() != unsafe { libc::geteuid() }
            || info.len() == 0
        {
            return Err(Code::Unavailable.into());
        }
    }
    Ok((root, program))
}

#[cfg(windows)]
fn location(row: &AgentRow, data: &Path) -> Result<(PathBuf, ReviewedProgram)> {
    if !offline::available() {
        return Err(Code::PlatformUnsupported.into());
    }
    let base = offline::private_directory(data)?;
    let original = offline::original_home(row)?;
    if !offline::disjoint(&base, &original) {
        return Err(Code::ConfigurationChanged.into());
    }
    offline::auth(&original)?;
    crate::file_access::private_metadata(original.file(), OsStr::new("installation_id"))
        .map_err(|_| Code::ConfigurationReadOnly)?
        .filter(|s| s.size > 0)
        .ok_or(Code::Unavailable)?;
    let program = ReviewedProgram::open(row, &original)?;
    Ok((
        offline::ordinary(Path::new(&base.path))?.join(PROFILE),
        program,
    ))
}

fn missing(path: &Path) -> bool {
    path.symlink_metadata()
        .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

// A cancelled first attempt may have created an empty or partially initialized
// profile. Never replace a saved login or run pre-existing local configuration.
fn unconfigured(root: &Path) -> bool {
    no_settings(root) && missing(&root.join("auth.json"))
}

fn no_settings(root: &Path) -> bool {
    [
        ".env",
        "config.toml",
        "environments.toml",
        "requirements.toml",
    ]
    .iter()
    .all(|leaf| missing(&root.join(leaf)))
}

fn candidate(row: &AgentRow, data: &Path) -> Result<(PathBuf, ReviewedProgram)> {
    let (root, program) = location(row, data)?;
    if program.path().starts_with(&root) || !program.current() {
        return Err(Code::EntryUnverified.into());
    }
    if !missing(&root) {
        let selected = selection(row, data)?;
        if selected.profile.root != root || !unconfigured(&root) {
            return Err(Code::ConfigurationChanged.into());
        }
    }
    Ok((root, program))
}

// Keep the reviewed logout tied to the private regular file, without
// opening its contents or handing file metadata to the webview.
fn logout_id(profile: &super::Profile) -> Option<String> {
    use std::hash::{BuildHasher, RandomState};
    static REVIEW: OnceLock<RandomState> = OnceLock::new();
    if !profile.current() || !no_settings(&profile.root) || !profile.auth_file_present() {
        return None;
    }
    #[cfg(target_os = "macos")]
    let stamp = {
        use std::os::unix::fs::MetadataExt;
        let file = profile.root.join("auth.json").symlink_metadata().ok()?;
        (
            file.dev(),
            file.ino(),
            file.len(),
            file.ctime(),
            file.ctime_nsec(),
            file.mtime(),
            file.mtime_nsec(),
        )
    };
    #[cfg(windows)]
    let stamp = {
        let file = offline::auth(&profile.directory).ok()?;
        (
            file.identity.device,
            file.identity.inode,
            file.size,
            file.modified,
            file.changed,
        )
    };
    let revision = REVIEW
        .get_or_init(RandomState::new)
        .hash_one((&profile.root, stamp));
    Some(format!("logout-official-work-profile-{revision:016x}"))
}

pub(in crate::acp_client) fn action(row: &AgentRow, data: &Path) -> Option<PreparationAction> {
    let (id, program, logout) = if let Ok((_, program)) = candidate(row, data) {
        (ACTION.into(), program, false)
    } else {
        let selected = selection(row, data).ok()?;
        (logout_id(&selected.profile)?, selected.program, true)
    };
    Some(PreparationAction {
        id,
        purpose: if logout {
            "separate_profile_logout"
        } else {
            "separate_profile_login"
        },
        transport: "terminal",
        command: program.path().to_str()?.to_owned(),
        args: arguments(logout),
        source_url: "https://developers.openai.com/codex/auth/".into(),
    })
}

pub(in crate::acp_client) fn applies(action: &PreparationAction) -> bool {
    matches!(
        action.purpose,
        "separate_profile_login" | "separate_profile_logout"
    )
}

fn create_if_missing(root: &Path) -> Result<()> {
    if missing(root) {
        let builder = fs::DirBuilder::new();
        #[cfg(unix)]
        let builder = {
            use std::os::unix::fs::DirBuilderExt;
            let mut b = builder;
            b.mode(0o700);
            b
        };
        builder
            .create(root)
            .map_err(|_| Code::ConfigurationChanged)?;
    }
    Ok(())
}

fn environment(cmd: &mut CommandBuilder, root: &Path) {
    let blocked = |name: &OsStr| {
        !permitted_variable(name)
            || [
                "BROWSER",
                "BROWSER_ARGS",
                "CDPATH",
                "OLDPWD",
                "PWD",
                "RUST_LOG",
            ]
            .iter()
            .any(|key| name.eq_ignore_ascii_case(key))
            || name
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("DYLD_")
    };
    let remove: Vec<_> = cmd
        .iter_full_env_as_str()
        .map(|(key, _)| std::ffi::OsString::from(key))
        .chain(std::env::vars_os().map(|(key, _)| key))
        .filter(|k| blocked(k))
        .collect();
    for key in remove {
        cmd.env_remove(key);
    }
    cmd.cwd(root);
    cmd.env("CODEX_HOME", root);
    cmd.env("CODEX_SQLITE_HOME", root);
    cmd.env("RUST_LOG", "off");
    cmd.env("CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED", "1");
}

pub(in crate::acp_client) fn check(
    row: &AgentRow,
    data: &Path,
    action: &PreparationAction,
) -> PreparationCheck {
    let row = row.clone();
    let data = data.to_owned();
    let expected = action.clone();
    let held = OnceLock::new();
    Box::new(move |cmd| {
        if held.get().is_some() || self::action(&row, &data).as_ref() != Some(&expected) {
            return Err(CHANGED.into());
        }
        if expected.id == ACTION {
            let (root, _) = candidate(&row, &data).map_err(|_| CHANGED)?;
            // Check the actual read-only policy before leaving a selected
            // profile on disk. Building this command starts no process.
            #[cfg(windows)]
            let _probe = offline::launch(&row)
                .map_err(|_| "此电脑暂时无法隔离核对原账号，未开始独立登录")?;
            create_if_missing(&root).map_err(|_| CHANGED)?;
        }
        let selected = selection(&row, &data).map_err(|_| CHANGED)?;
        let profile = selected.profile;
        #[cfg(windows)]
        let profile = {
            let mut profile = profile;
            profile.admit_children().map_err(|_| CHANGED)?;
            profile
        };
        let program = selected.program;
        let scope_matches = if expected.id == ACTION {
            unconfigured(&profile.root)
        } else {
            logout_id(&profile).as_deref() == Some(&expected.id)
        };
        if !scope_matches
            || !profile.current()
            || !program.current()
            || program.path() != Path::new(&expected.command)
        {
            return Err(CHANGED.into());
        }
        environment(cmd, &profile.root);
        held.set((profile, program))
            .map_err(|_| CHANGED.to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preparing_an_unconfigured_profile_never_edits_an_existing_login() {
        let tmp = crate::test_support::tempdir().unwrap();
        let root = tmp.path().join(PROFILE);
        assert!(missing(&root));
        create_if_missing(&root).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&root).unwrap().permissions().mode() & 0o7777,
                0o700
            );
        }
        assert!(unconfigured(&root));
        for name in [
            "auth.json",
            "requirements.toml",
            "config.toml",
            ".env",
            "environments.toml",
        ] {
            let path = root.join(name);
            fs::write(&path, b"unchanged").unwrap();
            assert!(!unconfigured(&root));
            create_if_missing(&root).unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"unchanged");
            fs::remove_file(path).unwrap();
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(tmp.path().join("missing"), root.join("auth.json")).unwrap();
            assert!(!unconfigured(&root));
        }
    }

    #[test]
    fn independent_logout_binds_only_the_last_reviewed_private_file() {
        #[cfg(unix)]
        let (tmp, other) = (
            crate::test_support::tempdir().unwrap(),
            crate::test_support::tempdir().unwrap(),
        );
        #[cfg(unix)]
        let (base, original) = (
            tmp.path().canonicalize().unwrap(),
            other.path().canonicalize().unwrap(),
        );
        #[cfg(windows)]
        let tmp =
            offline::private_fixture(&["app", "app/codex-app-server", "original"], &["pending"]);
        #[cfg(windows)]
        let (base, original) = (tmp.path().join("app"), tmp.path().join("original"));
        let root = base.join(PROFILE);
        create_if_missing(&root).unwrap();
        #[cfg(unix)]
        let profile = super::super::Profile::open(&base, &original).unwrap();
        #[cfg(windows)]
        let profile = super::super::Profile {
            root: root.clone(),
            base: offline::private_directory(&base).unwrap(),
            directory: offline::private_directory(&root).unwrap(),
            original: offline::private_directory(&original).unwrap(),
            children: vec![],
        };
        let file = root.join("auth.json");
        assert!(logout_id(&profile).is_none());
        #[cfg(windows)]
        fs::rename(tmp.path().join("pending"), &file).unwrap();
        fs::write(&file, b"synthetic").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
            assert!(logout_id(&profile).is_none());
            fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        }
        let reviewed = logout_id(&profile).unwrap();
        assert_eq!(logout_id(&profile), Some(reviewed.clone()));
        fs::write(&file, b"replacement").unwrap();
        assert_ne!(logout_id(&profile).unwrap(), reviewed);
        fs::write(root.join("config.toml"), b"unreviewed").unwrap();
        assert!(logout_id(&profile).is_none());
        fs::remove_file(root.join("config.toml")).unwrap();
        fs::hard_link(&file, original.join("other")).unwrap();
        assert!(logout_id(&profile).is_none());
        assert_eq!(fs::read(&file).unwrap(), b"replacement");
        assert!(!unconfigured(&root));
    }

    #[test]
    fn the_official_login_keeps_the_system_home_and_separates_the_work_location() {
        let tmp = crate::test_support::tempdir().unwrap();
        let root = tmp.path().join(PROFILE);
        let mut cmd = CommandBuilder::new("never-executed");
        cmd.cwd(tmp.path());
        cmd.args(arguments(false));
        let before = cmd.get_argv().clone();
        let home = cmd.get_env("HOME").map(OsStr::to_owned);
        let user = cmd.get_env("USERPROFILE").map(OsStr::to_owned);
        let removed = [
            "CODEX_PATH",
            "CoDeX_App_Server_Login_Issuer",
            "OPENAI_API_KEY",
            "ChatGPT_BASE_URL",
            "BROWSER",
            "http_proxy",
            "CURL_CA_BUNDLE",
            "NODE_OPTIONS",
            "DYLD_LIBRARY_PATH",
        ];
        for key in removed {
            cmd.env(key, "fixture");
        }
        cmd.env("CODEX_HOME", "old");
        cmd.env("CODEX_SQLITE_HOME", "old");
        environment(&mut cmd, &root);
        assert_eq!(cmd.get_argv(), &before);
        assert_eq!(cmd.get_env("HOME"), home.as_deref());
        assert_eq!(cmd.get_env("USERPROFILE"), user.as_deref());
        assert_eq!(
            cmd.get_cwd().map(|path| path.as_os_str()),
            Some(root.as_os_str())
        );
        for key in ["CODEX_HOME", "CODEX_SQLITE_HOME"] {
            assert_eq!(cmd.get_env(key), Some(root.as_os_str()));
        }
        for key in removed {
            assert!(cmd.get_env(key).is_none(), "{key}");
        }
        assert_eq!(arguments(false).last().unwrap(), "login");
        assert_eq!(arguments(true).last().unwrap(), "logout");
        assert_eq!(&arguments(true)[..FLAGS.len()], FLAGS);
        assert!(!root.exists());
    }
}
