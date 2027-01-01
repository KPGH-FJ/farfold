//! Space guidance uses conservative working allowances, never Content-Length.
//! Read metadata only when the user requests a measurement of a known root.
use super::*;
use crate::agent_catalog::{AgentLaunch, RegistryAgent};
use std::fs;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    location: String,
    #[serde(rename = "reserveMiB")]
    reserve_mib: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    blocked: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    node: Option<Node>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tool: Option<Tool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    present: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    location: String,
    present: bool,
    #[serde(rename = "reserveMiB")]
    reserve_mib: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Tool {
    Node,
    Uv,
    Python,
}

impl Tool {
    fn root(self, data: &Path) -> PathBuf {
        match self {
            Self::Node => crate::node_runtime::bundled_layout(data).0,
            Self::Uv => crate::uv_runtime::uv_root(data),
            Self::Python => crate::uv_runtime::python_root(data),
        }
    }
}

impl Plan {
    fn new(data: &Path, location: &Path, reserve_mib: u32, node: bool) -> Self {
        let node = node.then(|| {
            let (root, exe, npm) = crate::node_runtime::bundled_layout(data);
            Node {
                location: root.display().to_string(),
                present: exe.is_file() && npm.is_file(),
                reserve_mib: 256,
            }
        });
        Self {
            location: location.display().to_string(),
            reserve_mib,
            version: None,
            blocked: None,
            node,
            tool: None,
            present: None,
        }
    }
    pub(crate) fn registry(
        data: &Path,
        id: &str,
        entry: &RegistryAgent,
        launch: &AgentLaunch,
    ) -> Self {
        let parent = crate::managed_paths::parent(data, id, crate::managed_paths::Layout::Agent);
        // Allow 1 GiB for extraction and package dependencies. This is an
        // estimate, not an archive limit or a guarantee of available space.
        let mut plan = Self::new(
            data,
            &parent,
            1024,
            matches!(launch, AgentLaunch::Npx { .. }),
        );
        plan.version = Some(entry.version.clone());
        plan.blocked = crate::acp_client::registry_release::known_blocker(id, entry, launch);
        plan
    }
    pub(crate) fn companion(data: &Path, id: &str, node: bool) -> Self {
        let parent = crate::managed_programs::parent(data, id);
        // The single-executable installer has a 512 MiB expanded file limit.
        Self::new(data, &parent, if node { 1024 } else { 512 }, node)
    }
    pub(crate) fn shared(data: &Path, tool: Tool) -> Self {
        let mut plan = Self::new(
            data,
            &tool.root(data),
            if matches!(tool, Tool::Python) {
                512
            } else {
                256
            },
            false,
        );
        plan.tool = Some(tool);
        plan.present = Some(tool.root(data).is_dir());
        plan
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Target {
    Managed {
        agent_id: String,
        installation_id: String,
    },
    Shared {
        tool: Tool,
    },
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Usage {
    file_bytes: u64,
    disk_bytes: u64,
}

const UNREADABLE: &str = "无法核对这份安装的磁盘空间，请刷新程序清单后重试。";

fn root_for(store: &MetaStore, data: &Path, target: &Target) -> Option<PathBuf> {
    let data = data.canonicalize().ok()?;
    let root = match target {
        Target::Managed {
            agent_id,
            installation_id,
        } => {
            let item = read(store).ok()?.into_iter().find(|item| {
                item.agent_id == *agent_id
                    && item.id == *installation_id
                    && item.source == "managed"
            })?;
            let root = owned_root(&item, &data).ok()?;
            if item.id != identity(agent_id, root.to_str()?) {
                return None;
            }
            root
        }
        Target::Shared { tool } => tool.root(&data),
    };
    (root.is_dir() && root.canonicalize().ok()? == root).then_some(root)
}

fn link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(unix)]
    {
        metadata.is_symlink()
    }
}

fn measure(root: &Path) -> Option<Usage> {
    use crate::file_access;
    let mut usage = Usage::default();
    let mut files = std::collections::HashSet::new();
    let mut pending = vec![root.to_owned()];
    let mut remaining = 100_000usize;
    while let Some(directory) = pending.pop() {
        let parent = file_access::open_directory(&directory).ok()?;
        for entry in fs::read_dir(&directory).ok()? {
            remaining = remaining.checked_sub(1)?;
            let entry = entry.ok()?;
            let meta = entry.metadata().ok()?;
            if link(&meta) {
                continue;
            }
            if meta.is_dir() {
                pending.push(entry.path());
            } else if meta.is_file() {
                let file =
                    file_access::open_relative(&parent, Path::new(&entry.file_name())).ok()?;
                let stamp = file_access::stamp(&file).ok()?;
                if !stamp.regular {
                    return None;
                }
                if files.insert((stamp.identity.device, stamp.identity.inode)) {
                    #[cfg(unix)]
                    let allocated = {
                        use std::os::unix::fs::MetadataExt;
                        file.metadata().ok()?.blocks().checked_mul(512)?
                    };
                    #[cfg(windows)]
                    let allocated = file_access::allocated_bytes(&file).ok()?;
                    usage.file_bytes = usage.file_bytes.checked_add(stamp.size)?;
                    usage.disk_bytes = usage.disk_bytes.checked_add(allocated)?;
                }
            }
        }
    }
    Some(usage)
}

#[tauri::command]
pub(crate) async fn agent_installation_space(
    app: AppHandle,
    target: Target,
) -> Result<Usage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = app.path().app_data_dir().ok()?;
        let store = app.state::<MetaStore>();
        let root = root_for(&store, &data, &target)?;
        let usage = measure(&root)?;
        (root_for(&store, &data, &target)? == root).then_some(usage)
    })
    .await
    .ok()
    .flatten()
    .ok_or_else(|| UNREADABLE.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn plan_separates_optional_shared_node_and_managed_component_without_making_files() {
        let data = tempfile::tempdir().unwrap();
        let entry = RegistryAgent {
            version: "2.0".into(),
            ..Default::default()
        };
        let launch = AgentLaunch::Npx {
            package: "example".into(),
            args: vec![],
        };
        let plan = Plan::registry(data.path(), "codex", &entry, &launch);
        let plan = serde_json::to_value(plan).unwrap();
        assert_eq!(plan["version"], "2.0");
        assert_eq!(plan["reserveMiB"], 1024);
        assert_eq!(plan["node"]["reserveMiB"], 256);
        assert_eq!(plan["node"]["present"], false);
        let location = Path::new(plan["location"].as_str().unwrap());
        assert!(location.starts_with(data.path().join("agent-installations")));
        assert!(!Path::new(plan["node"]["location"].as_str().unwrap()).starts_with(location));
        assert!(
            Plan::companion(data.path(), "fixture", false)
                .node
                .is_none()
        );
        assert!(data.path().read_dir().unwrap().next().is_none());
    }

    #[test]
    fn usage_requires_the_exact_record_skips_links_counts_hardlinks_once_and_separates_shared_files()
     {
        let data = tempfile::tempdir().unwrap();
        let dir = data.path().canonicalize().unwrap();
        let store = MetaStore::open(&dir.join("meta.db")).unwrap();
        let id = "opencode";
        let parent = crate::managed_paths::prepare_agent_parent(&dir, id).unwrap();
        let root = parent.join("install-checked");
        fs::create_dir_all(root.join("sub")).unwrap();
        let entry = root.join("app");
        fs::write(&entry, [0u8; 8193]).unwrap();
        fs::hard_link(&entry, root.join("sub/again")).unwrap();
        fs::write(root.join("sub/second"), [7; 11]).unwrap();
        let other = Tool::Node.root(&dir);
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("shared"), [1; 42]).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&other, root.join("link")).unwrap();
            std::os::unix::fs::symlink(other.join("shared"), root.join("file-link")).unwrap();
        }
        let target = Target::Managed {
            agent_id: id.into(),
            installation_id: identity(id, root.to_str().unwrap()),
        };
        assert!(root_for(&store, &dir, &target).is_none());
        let row = AgentRow {
            id: id.into(),
            name: "Example".into(),
            command: entry.display().to_string(),
            source: "registry".into(),
            args: vec![],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        record(&store, &row, &root).unwrap();
        let checked = root_for(&store, &dir, &target).unwrap();
        let usage = measure(&checked).unwrap();
        assert_eq!(usage.file_bytes, 8204);
        let shared = root_for(&store, &dir, &Target::Shared { tool: Tool::Node }).unwrap();
        assert_eq!(measure(&shared).unwrap().file_bytes, 42);
        let wrong = Target::Managed {
            agent_id: "codex".into(),
            installation_id: identity(id, root.to_str().unwrap()),
        };
        assert!(root_for(&store, &dir, &wrong).is_none());
        assert!(
            serde_json::from_value::<Target>(
                serde_json::json!({"kind":"shared","tool":"node","path":"/other"})
            )
            .is_err()
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!(
                usage.disk_bytes,
                512 * (entry.metadata().unwrap().blocks()
                    + root.join("sub/second").metadata().unwrap().blocks())
            );
            fs::rename(&root, parent.join("moved")).unwrap();
            std::os::unix::fs::symlink(&other, &root).unwrap();
            assert!(root_for(&store, &dir, &target).is_none());
        }
    }
}
