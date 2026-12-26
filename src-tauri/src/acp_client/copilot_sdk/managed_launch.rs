//! Admit the exact managed program and give one text connection owned storage.
use std::{
    ffi::OsString,
    fs::{self, DirBuilder},
    io::ErrorKind,
    os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt},
};

use crate::acp_client::{auth_route, cold_history_open, official_preflight::offline};

use super::super::{history::HistoryHome, origin::Origin};
use super::{
    AgentRow, HistorySource, Launch, MetaStore, Path, PathBuf, TextInference, UNAVAILABLE,
    prepare_text,
};

pub(in crate::acp_client) struct Managed {
    node: PathBuf,
    program: PathBuf,
    original_home: PathBuf,
    restored: Option<HistoryHome>,
    data: PathBuf,
    installation_id: String,
}

pub(in crate::acp_client) fn resolve_managed(
    store: &MetaStore,
    row: &AgentRow,
    data: &Path,
    installation_id: &str,
    restored: Option<&HistorySource>,
) -> Result<Managed, String> {
    let data = owned_directory(data, false)?;
    let current = store.get_agent(&row.id)?.ok_or(UNAVAILABLE)?;
    if !cold_history_open::same_launch(row, &current)
        || current.version != row.version
        || !offline::available()
    {
        return Err(UNAVAILABLE.into());
    }
    let program = auth_route::copilot_sdk_program(&current, store, &data, installation_id)
        .ok_or(UNAVAILABLE)?;
    let node = crate::agent_discovery::validate_executable_path(&current.command)
        .map_err(|_| UNAVAILABLE)?;
    let environment = crate::shell_env::command_env();
    let existing = |key: &str| {
        current
            .env
            .iter()
            .rev()
            .find(|(name, _)| name == key)
            .map(|(_, value)| OsString::from(value.as_str()))
            .or_else(|| {
                environment
                    .get(key)
                    .map(|value| OsString::from(value.as_str()))
            })
            .or_else(|| std::env::var_os(key))
    };
    let original_home = match existing("COPILOT_HOME") {
        Some(home) => PathBuf::from(home),
        None => PathBuf::from(existing("HOME").ok_or(UNAVAILABLE)?).join(".copilot"),
    };
    let restored = restored.map(|source| source.home);
    check_boundary(&data.join("copilot-sdk-text"), &original_home, restored)?;
    Ok(Managed {
        node,
        program,
        original_home,
        restored,
        data,
        installation_id: installation_id.to_owned(),
    })
}

impl Managed {
    pub(in crate::acp_client) async fn prepare(
        self,
        data: &Path,
        cwd: &Path,
        selected: TextInference,
    ) -> Result<Launch, String> {
        if owned_directory(data, false)? != self.data {
            return Err(UNAVAILABLE.into());
        }
        let root = data.join("copilot-sdk-text");
        let (history_home, vendor_home) = open_home(&root, &self.original_home, self.restored)?;
        let origin = HistorySource {
            program: Origin::from_verified_route(&self.installation_id, &selected.route)?,
            home: history_home,
        };
        let cache = private_directory(&root.join("runtime-cache"))?;
        let scratch = tempfile::Builder::new()
            .prefix("connection-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(&root)
            .map_err(|_| UNAVAILABLE)?;
        owned_directory(scratch.path(), true)?;
        let paths = super::super::text_policy::Paths {
            program: &self.program,
            vendor_home: &vendor_home,
            history_home,
            cache: &cache,
            temp: scratch.path(),
            cwd,
        };
        let (args, private_startup, relay) = prepare_text(&paths, selected).await?;
        let mut environment =
            std::collections::HashMap::from([("PATH".into(), "/usr/bin:/bin".into())]);
        for (name, path) in [
            ("COPILOT_HOME", vendor_home.as_path()),
            ("COPILOT_CACHE_HOME", cache.as_path()),
            ("TMPDIR", scratch.path()),
        ] {
            environment.insert(name.into(), path.to_str().ok_or(UNAVAILABLE)?.to_owned());
        }
        Ok(Launch {
            node: self.node,
            args,
            environment,
            private_startup,
            origin,
            relay,
            scratch,
        })
    }
}

// Capability queries must not create directories. A new SDK conversation no
// longer needs an existing login profile. It must not claim that profile as its
// own, even when COPILOT_HOME has been configured explicitly.
fn check_boundary(
    root: &Path,
    original: &Path,
    restored: Option<HistoryHome>,
) -> Result<(), String> {
    // The fixed child names can be aliases on a case-insensitive volume.
    let root_key = PathBuf::from(root.as_os_str().to_ascii_lowercase());
    let original_key = PathBuf::from(original.as_os_str().to_ascii_lowercase());
    if !original.is_absolute()
        || root_key.starts_with(&original_key)
        || original_key.starts_with(&root_key)
        || original
            .components()
            .any(|part| part == std::path::Component::ParentDir)
    {
        return Err(UNAVAILABLE.into());
    }
    if restored == Some(HistoryHome::Original) {
        return owned_directory(original, false).map(|_| ());
    }
    // A missing final directory does not rule out a redirected parent.
    for path in original.ancestors() {
        match path.symlink_metadata() {
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Ok(_) if path == original => return owned_directory(original, false).map(|_| ()),
            Ok(meta)
                if meta.is_dir()
                    && path
                        .canonicalize()
                        .is_ok_and(|p| p.as_os_str() == path.as_os_str()) =>
            {
                return Ok(());
            }
            _ => break,
        }
    }
    Err(UNAVAILABLE.into())
}

fn open_home(
    root: &Path,
    original: &Path,
    restored: Option<HistoryHome>,
) -> Result<(HistoryHome, PathBuf), String> {
    check_boundary(root, original, restored)?;
    let scope = restored.unwrap_or(HistoryHome::Dedicated);
    if restored == Some(HistoryHome::Dedicated) {
        owned_directory(root, true)?;
    } else {
        private_directory(root)?;
    }
    if scope == HistoryHome::Original {
        return Ok((scope, original.to_owned()));
    }

    let home = root.join("history");
    if restored.is_some() {
        owned_directory(&home, true)?;
    } else {
        private_directory(&home)?;
    }
    // The SDK may enumerate only this directory. No account settings, plugin
    // files, or replacement profile may be present. Never rebuild a missing
    // history during restore or retry the same native ID in another home.
    let state = home.join("session-state");
    let mut found = false;
    for entry in fs::read_dir(&home).map_err(|_| UNAVAILABLE)? {
        if entry.map_err(|_| UNAVAILABLE)?.path() != state {
            return Err(UNAVAILABLE.into());
        }
        owned_directory(&state, false)?;
        found = true;
    }
    if restored.is_some() && !found {
        return Err(UNAVAILABLE.into());
    }
    check_boundary(root, original, restored)?;
    Ok((scope, home))
}

fn private_directory(path: &Path) -> Result<PathBuf, String> {
    match DirBuilder::new().mode(0o700).create(path) {
        Ok(()) => {}
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
        Err(_) => return Err(UNAVAILABLE.into()),
    }
    owned_directory(path, true)
}

fn owned_directory(path: &Path, private: bool) -> Result<PathBuf, String> {
    let metadata = path.symlink_metadata().map_err(|_| UNAVAILABLE)?;
    let canonical = path.canonicalize().map_err(|_| UNAVAILABLE)?;
    if canonical.as_os_str() != path.as_os_str()
        || !metadata.is_dir()
        || path.parent().is_none()
        || metadata.uid() != unsafe { libc::geteuid() }
        || metadata.mode() & 0o022 != 0
        || (private && metadata.mode() & 0o7777 != 0o700)
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(canonical)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn new_and_restored_conversations_use_only_their_own_home() {
        let base = tempfile::tempdir().unwrap();
        let base = base.path().canonicalize().unwrap();
        let root = base.join("copilot-sdk-text");
        let original = base.join("original");
        check_boundary(&root, &original, None).unwrap();
        assert!(!root.exists());
        assert!(open_home(&root, &original, Some(HistoryHome::Dedicated)).is_err());
        assert!(!root.exists());
        let (scope, home) = open_home(&root, &original, None).unwrap();
        assert!(scope == HistoryHome::Dedicated);
        assert_eq!(home, root.join("history"));
        assert!(!original.exists());
        assert!(open_home(&root, &original, Some(HistoryHome::Original)).is_err());
        private_directory(&original).unwrap();
        fs::write(original.join("config.json"), b"fixture").unwrap();
        assert!(open_home(&root, &original, Some(HistoryHome::Dedicated)).is_err());
        private_directory(&home.join("session-state")).unwrap();
        let (scope, restored) = open_home(&root, &original, Some(HistoryHome::Dedicated)).unwrap();
        assert!(scope == HistoryHome::Dedicated);
        assert_eq!(home, restored);
        let (scope, legacy) = open_home(&root, &original, Some(HistoryHome::Original)).unwrap();
        assert!(scope == HistoryHome::Original);
        assert_eq!(original, legacy);
        fs::write(home.join("config.json"), b"unexpected").unwrap();
        assert!(open_home(&root, &original, None).is_err());
        assert!(open_home(&root, &original, Some(HistoryHome::Dedicated)).is_err());
        assert!(open_home(&root, &original, Some(HistoryHome::Original)).is_ok());
        assert_eq!(fs::read(original.join("config.json")).unwrap(), b"fixture");
    }

    #[test]
    fn missing_profile_through_an_alias_cannot_claim_the_private_home() {
        let base = tempfile::tempdir().unwrap();
        let base = base.path().canonicalize().unwrap();
        let data = private_directory(&base.join("data")).unwrap();
        let root = data.join("copilot-sdk-text");
        let alias = base.join("alias");
        symlink(&data, &alias).unwrap();
        for configured in [
            alias.join("copilot-sdk-text/history"),
            alias.join("copilot-sdk-text/history/session-state"),
            data.join("COPILOT-sdk-text/history"),
        ] {
            assert!(check_boundary(&root, &configured, None).is_err());
            assert!(open_home(&root, &configured, None).is_err());
            assert!(!root.exists());
        }
        let unrelated = data.join("other/missing");
        assert!(open_home(&root, &unrelated, None).is_ok());
        assert!(!unrelated.exists());
    }

    #[test]
    fn overlapping_and_redirected_homes_cannot_supply_dedicated_history() {
        let base = tempfile::tempdir().unwrap();
        let base = base.path().canonicalize().unwrap();
        let root = base.join("copilot-sdk-text");
        let original = private_directory(&base.join("original")).unwrap();
        for configured in [
            &base,
            &root,
            &root.join("history"),
            &root.join("history/session-state"),
        ] {
            assert!(open_home(&root, configured, None).is_err());
        }
        assert!(!root.exists());
        private_directory(&root).unwrap();
        let home = root.join("history");
        symlink(&original, &home).unwrap();
        assert!(open_home(&root, &original, None).is_err());
        fs::remove_file(&home).unwrap();
        private_directory(&home).unwrap();
        symlink(&original, home.join("session-state")).unwrap();
        for restored in [None, Some(HistoryHome::Dedicated)] {
            assert!(open_home(&root, &original, restored).is_err());
        }
        assert_eq!(fs::read_dir(&original).unwrap().count(), 0);
    }

    #[test]
    fn runtime_cache_reuses_only_the_owned_private_directory() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let cache = root.join("runtime-cache");
        assert_eq!(private_directory(&cache).unwrap(), cache);
        assert_eq!(private_directory(&cache).unwrap(), cache);
        let redirected = root.join("redirected");
        symlink(&cache, &redirected).unwrap();
        assert!(private_directory(&redirected).is_err());
        fs::set_permissions(&cache, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(private_directory(&cache).is_err());
    }
}
