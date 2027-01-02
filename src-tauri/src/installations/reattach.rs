//! Reuse a complete managed installation only after an explicit new review.
//! The receipt supplies launch files, never the previous authorization.
use super::*;

const CHANGED: &str = "保留的安装已变化，请刷新后重新检查。";
const STALE: &str = "接入状态已变化，请刷新后重新选择。";

pub(super) fn check_intent(row: Option<&AgentRow>, reattach: Option<bool>) -> Result<(), String> {
    if row.is_none() != reattach.unwrap_or(false) {
        return Err(STALE.into());
    }
    Ok(())
}

fn name(id: &str) -> Option<&str> {
    if let Some(def) = crate::agent_catalog::def_for(id) {
        return Some(def.display_name);
    }
    let registry = id.strip_prefix("registry:")?;
    crate::acp_client::first_release::first_batch_visible(registry).then_some(registry)
}

fn same_entry(path: &Path, resolved: &Path) -> bool {
    if path == resolved {
        return true;
    }
    // Windows passes an ordinary absolute drive path to the Node ESM loader.
    #[cfg(windows)]
    if let Some(plain) = resolved.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        return path == Path::new(plain);
    }
    false
}

fn target(item: &Installation, data: &Path) -> Option<PathBuf> {
    name(&item.agent_id)?;
    if item.program_only
        || item.source != "managed"
        || item.managed_root.as_ref() != Some(&item.path)
        || item.id != identity(&item.agent_id, &item.path)
    {
        return None;
    }
    let root = crate::managed_paths::recorded_root(
        data,
        &item.agent_id,
        Path::new(&item.path),
        crate::managed_paths::Layout::Agent,
        false,
    )?;
    let command = Path::new(&item.command);
    if !command.is_absolute() {
        return None;
    }
    let resolved = crate::agent_discovery::validate_executable_path(&item.command).ok()?;
    if resolved.starts_with(&root) {
        return same_entry(command, &resolved).then_some(resolved);
    }
    // Only the shared Node executable may live outside this installation.
    if crate::process_platform::program_name(command).as_deref() != Some("node")
        || crate::process_platform::program_name(&resolved).as_deref() != Some("node")
    {
        return None;
    }
    let script = Path::new(item.args.first()?);
    let actual = script.canonicalize().ok()?;
    if !same_entry(script, &actual)
        || !actual.is_file()
        || !actual.starts_with(root.join("node_modules"))
    {
        return None;
    }
    Some(resolved)
}

pub(super) fn available(item: &Installation, data: &Path) -> bool {
    target(item, data).is_some()
}

pub(crate) struct Retained {
    item: Installation,
    data: PathBuf,
    command: PathBuf,
}

impl Retained {
    pub(crate) fn review(
        item: Installation,
        data: PathBuf,
        catalog: &AgentCatalog,
    ) -> Result<(AgentRow, Self), String> {
        let command = target(&item, &data).ok_or(CHANGED)?;
        let name = catalog
            .cached_entry(&item.agent_id)
            .map(|entry| entry.name)
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| name(&item.agent_id).unwrap_or(&item.agent_id).to_owned());
        let now = crate::agent_install::now_millis();
        let row = AgentRow {
            id: item.agent_id.clone(),
            name,
            source: "registry".into(),
            command: item.command.clone(),
            args: item.args.clone(),
            version: item.version.clone(),
            env: vec![],
            handshake: None,
            created_at: now,
            updated_at: now,
        };
        Ok((
            row,
            Self {
                item,
                data,
                command,
            },
        ))
    }

    pub(crate) fn recheck(&self, items: Option<&[Installation]>) -> Result<(), String> {
        if let Some(items) = items {
            require_current_receipt(items, &self.item)?;
        }
        if target(&self.item, &self.data).as_ref() != Some(&self.command) {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

fn require_current_receipt(items: &[Installation], item: &Installation) -> Result<(), String> {
    if !items.iter().any(|i| {
        i.id == item.id
            && i.agent_id == item.agent_id
            && i.path == item.path
            && i.command == item.command
            && i.args == item.args
            && i.version == item.version
            && i.source == item.source
            && i.managed_root == item.managed_root
            && !i.program_only
    }) {
        return Err(CHANGED.into());
    }
    Ok(())
}

pub(super) async fn select(
    app: AppHandle,
    agent_id: String,
    installation_id: String,
    reattach: Option<bool>,
    webview: tauri::Webview,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<(), String> {
    let lease = crate::install_job::begin(
        &agent_id,
        progress
            .map(|id| id.channel_on(webview))
            .unwrap_or_else(|| tauri::ipc::Channel::new(|_| Ok(()))),
    )?;
    tauri::async_runtime::spawn(async move {
        let _guard = lease.job.configuration(&agent_id).await?;
        let prepare_app = app.clone();
        let (item, expected, data) = tauri::async_runtime::spawn_blocking(move || {
            let store = prepare_app.state::<MetaStore>();
            let item = inventory(&store, &prepare_app.state::<AgentCatalog>(), &agent_id)?
                .into_iter()
                .find(|i| i.id == installation_id)
                .ok_or("程序已不存在，请刷新")?;
            let expected = store.get_agent(&agent_id)?;
            check_intent(expected.as_ref(), reattach)?;
            let data = prepare_app
                .path()
                .app_data_dir()
                .map_err(|_| "无法读取安装目录")?;
            if let Some(previous) = &expected {
                validate_selection_paths(&item, previous)?;
            } else if !available(&item, &data) {
                return Err(CHANGED.into());
            }
            Ok::<_, String>((item, expected, data))
        })
        .await
        .map_err(|_| "无法读取程序选择")??;
        lease.job.check()?;
        crate::agent_install::release_connections(&app, &item.agent_id).await?;
        let Some(expected) = expected else {
            let review_app = app.clone();
            let (row, review) = tauri::async_runtime::spawn_blocking(move || {
                let store = review_app.state::<MetaStore>();
                check_intent(store.get_agent(&item.agent_id)?.as_ref(), reattach)?;
                require_current_receipt(&read(&store)?, &item)?;
                Retained::review(item, data, &review_app.state::<AgentCatalog>())
            })
            .await
            .map_err(|_| CHANGED)??;
            return crate::agent_install::select_retained(&app, row, lease.job.clone(), review)
                .await;
        };
        let prepare_job = lease.job.clone();
        let (row, expected) = tauri::async_runtime::spawn_blocking(move || {
            let row = selection_candidate(&item, &expected, &data, || prepare_job.check())?;
            Ok::<_, String>((row, expected))
        })
        .await
        .map_err(|_| "无法读取程序选择")??;
        crate::agent_install::check_and_select(&app, row, Some(expected), None, lease.job.clone())
            .await
            .map(|_| ())
    })
    .await
    .map_err(|_| "程序选择未保存".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn executable(root: &Path, name: &str) -> String {
        let p = root.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
        fs::write(&p, "synthetic").unwrap();
        crate::process_platform::set_executable(&p).unwrap();
        p.canonicalize().unwrap().to_str().unwrap().to_owned()
    }

    fn receipt(data: &Path) -> Installation {
        let parent = crate::managed_paths::prepare_agent_parent(data, "opencode").unwrap();
        let dir = parent.join("install-retained");
        fs::create_dir(&dir).unwrap();
        let path = dir.to_str().unwrap().to_owned();
        Installation {
            id: identity("opencode", &path),
            agent_id: "opencode".into(),
            path: path.clone(),
            command: executable(&dir, "agent"),
            args: vec!["acp".into()],
            source: "managed".into(),
            managed_root: Some(path),
            program_only: false,
            version: Some("1.0".into()),
            node_launch: None,
            release: None,
        }
    }

    #[test]
    fn explicit_reattach_rechecks_an_exact_receipt_at_commit_without_carrying_old_access() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let store = MetaStore::open(&data.join("db")).unwrap();
        let catalog = AgentCatalog::new(data.into());
        let item = receipt(data);
        write(&store, std::slice::from_ref(&item)).unwrap();
        let (row, review) = Retained::review(item.clone(), data.into(), &catalog).unwrap();
        assert!(row.env.is_empty() && row.handshake.is_none());
        assert!(check_intent(None, None).is_err());
        assert!(check_intent(None, Some(false)).is_err());
        assert!(check_intent(Some(&row), Some(true)).is_err());
        check_intent(None, Some(true)).unwrap();
        check_intent(Some(&row), None).unwrap();
        let commit = || {
            commit_candidate_with_program(&store, &row, None, None, None, |items| {
                review.recheck(Some(items))
            })
        };
        for changed in ["removed", "different-version", "different-args"] {
            let mut stale = item.clone();
            match changed {
                "removed" => write(&store, &[]).unwrap(),
                _ => {
                    if changed == "different-version" {
                        stale.version = None
                    } else {
                        stale.args.clear();
                    }
                    write(&store, &[stale]).unwrap();
                }
            }
            assert!(commit().is_err());
            assert!(store.get_agent("opencode").unwrap().is_none());
        }
        write(&store, std::slice::from_ref(&item)).unwrap();
        commit().unwrap();
        let active = store.get_agent("opencode").unwrap().unwrap();
        assert_eq!(active, row);
        assert!(commit().is_err());
        assert_eq!(read(&store).unwrap().len(), 1);
        assert!(
            store
                .get_setting("installPrevious.opencode")
                .unwrap()
                .unwrap()
                .is_null()
        );
        fs::remove_file(&item.command).unwrap();
        assert!(!available(&item, data));
        assert!(review.recheck(None).is_err());
    }

    #[test]
    fn only_complete_owned_entries_and_their_own_node_scripts_can_be_reused() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let item = receipt(data);
        assert!(available(&item, data));
        for invalid in ["id", "agent", "external", "companion", "missing", "escape"] {
            let mut bad = item.clone();
            match invalid {
                "id" => bad.id.push('x'),
                "agent" => bad.agent_id = "codex".into(),
                "external" => bad.source = "external".into(),
                "companion" => bad.program_only = true,
                "missing" => bad.managed_root = None,
                _ => bad.command = executable(data, "outside"),
            }
            assert!(!available(&bad, data));
        }
        let mut node = item.clone();
        node.command = executable(data, "node");
        let modules = Path::new(&item.path).join("node_modules");
        fs::create_dir(&modules).unwrap();
        let script = modules.join("start.js");
        fs::write(&script, "// fixture").unwrap();
        node.args[0] = script.to_str().unwrap().into();
        assert!(available(&node, data));
        let outside = data.join("other.js");
        fs::write(&outside, "// fixture").unwrap();
        node.args[0] = outside.to_str().unwrap().into();
        assert!(!available(&node, data));
        #[cfg(unix)]
        {
            let (_, review) =
                Retained::review(item.clone(), data.into(), &AgentCatalog::new(data.into()))
                    .unwrap();
            fs::remove_file(&item.command).unwrap();
            std::os::unix::fs::symlink(&node.command, &item.command).unwrap();
            assert!(review.recheck(None).is_err());
        }
    }
}
