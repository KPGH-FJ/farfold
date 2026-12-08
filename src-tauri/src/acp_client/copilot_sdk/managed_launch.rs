//! Admit the exact managed program and give one text connection owned storage.
use std::{
    ffi::OsString,
    fs::{self, DirBuilder},
    io::ErrorKind,
    os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt},
};

use crate::acp_client::{auth_route, cold_history_open, official_preflight::offline};

use super::{
    AgentRow, Launch, MetaStore, Origin, Path, PathBuf, TextInference, UNAVAILABLE, prepare_text,
};

pub(in crate::acp_client) struct Managed {
    node: PathBuf,
    program: PathBuf,
    vendor_home: PathBuf,
    data: PathBuf,
    installation_id: String,
}

pub(in crate::acp_client) fn resolve_managed(
    store: &MetaStore,
    row: &AgentRow,
    data: &Path,
    installation_id: &str,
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
    let vendor_home = match existing("COPILOT_HOME") {
        Some(home) => PathBuf::from(home),
        None => PathBuf::from(existing("HOME").ok_or(UNAVAILABLE)?).join(".copilot"),
    };
    let vendor_home = owned_directory(&vendor_home, false)?;
    Ok(Managed {
        node,
        program,
        vendor_home,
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
        if root.starts_with(&self.vendor_home) || self.vendor_home.starts_with(&root) {
            return Err(UNAVAILABLE.into());
        }
        let origin = Origin::from_verified_route(&self.installation_id, &selected.route)?;
        let root = private_directory(&root)?;
        let cache = private_directory(&root.join("runtime-cache"))?;
        let scratch = tempfile::Builder::new()
            .prefix("connection-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(&root)
            .map_err(|_| UNAVAILABLE)?;
        owned_directory(scratch.path(), true)?;
        let paths = super::super::text_policy::Paths {
            program: &self.program,
            vendor_home: &self.vendor_home,
            cache: &cache,
            temp: scratch.path(),
            cwd,
        };
        let (args, private_startup, relay) = prepare_text(&paths, selected).await?;
        let mut environment =
            std::collections::HashMap::from([("PATH".into(), "/usr/bin:/bin".into())]);
        for (name, path) in [
            ("COPILOT_HOME", self.vendor_home.as_path()),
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
