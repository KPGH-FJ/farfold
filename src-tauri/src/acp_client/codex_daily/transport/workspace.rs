#[cfg(target_os = "macos")]
use super::configure_short_text_tls;
use super::work_network::WorkNetwork;
use super::{LaunchIdentity, Selection, selection};
use crate::acp_client::extension_inventory::{Code, Result, launch::Directory};
use crate::acp_client::official_preflight::{offline, quote};
use crate::meta_store::{AgentRow, codex_app_server::WorkScope};
use std::fs::OpenOptions;
#[cfg(unix)]
use std::fs::Permissions;
use std::io::Write;
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;

// The CLI reads .env during arg0 setup, before any protocol response.
// Only proven absence is safe. Never open either file or follow a link.
pub(super) fn clean_profile(profile: &Path) -> bool {
    [".env", "environments.toml"].iter().all(|leaf| {
        profile
            .join(leaf)
            .symlink_metadata()
            .is_err_and(|err| err.kind() == std::io::ErrorKind::NotFound)
    })
}

pub(in crate::acp_client) struct WorkLaunch {
    command: Option<Command>,
    identity: LaunchIdentity,
    pub(in crate::acp_client) original: PathBuf,
    cwd: PathBuf,
    network: WorkNetwork,
    scratch: Option<tempfile::TempDir>,
}

impl WorkLaunch {
    pub(in crate::acp_client) fn write_worker(&self, name: &str, bytes: &[u8]) -> Result<PathBuf> {
        if !matches!(name, "worker.mjs" | "events.mjs") || !self.current() {
            return Err(Code::InvalidRequest.into());
        }
        let path = self
            .scratch
            .as_ref()
            .ok_or(Code::CwdUnavailable)?
            .path()
            .join(name);
        let mut options = OpenOptions::new();
        #[cfg(unix)]
        options.mode(0o600);
        options
            .write(true)
            .create_new(true)
            .open(&path)
            .and_then(|mut file| file.write_all(bytes))
            .map_err(|_| Code::CwdUnavailable)?;
        Ok(path)
    }

    pub(in crate::acp_client) fn take_command(&mut self) -> Option<Command> {
        self.command.take()
    }

    pub(in crate::acp_client) fn cwd(&self) -> &Path {
        &self.cwd
    }

    pub(in crate::acp_client) fn current(&self) -> bool {
        self.identity.current()
    }

    pub(in crate::acp_client) fn enable_network(&mut self) -> Result<()> {
        #[cfg(windows)]
        self.identity.profile.admit_children()?;
        if !self.current() || !self.identity.profile.auth_file_present() {
            return Err(Code::ConfigurationChanged.into());
        }
        self.network.enable()?;
        if !self.current() || !self.identity.profile.auth_file_present() {
            self.close_network();
            return Err(Code::ConfigurationChanged.into());
        }
        Ok(())
    }

    pub(in crate::acp_client) fn close_network(&self) {
        self.network.close();
    }

    pub(in crate::acp_client) fn keep_scratch(&mut self) {
        if let Some(scratch) = self.scratch.take() {
            let _ = scratch.keep();
        }
    }
}

impl Drop for WorkLaunch {
    fn drop(&mut self) {
        self.close_network();
    }
}

fn disjoint(left: &Path, right: &Path) -> bool {
    !left.starts_with(right) && !right.starts_with(left)
}

pub(in crate::acp_client) fn launch_work(
    row: &AgentRow,
    app_data: &Path,
    cwd: &Path,
    model: &str,
    effort: &str,
    scope: WorkScope,
) -> Result<WorkLaunch> {
    #[cfg(windows)]
    if scope != WorkScope::ReadOnly {
        return Err(Code::PlatformUnsupported.into());
    }
    let Selection {
        profile,
        program,
        original,
        environment,
    } = selection(row, app_data)?;
    if !profile.auth_file_present() {
        return Err(if profile
            .root
            .join("auth.json")
            .symlink_metadata()
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
        {
            Code::PreferenceNotConfigured
        } else {
            Code::ConfigurationReadOnly
        }
        .into());
    }
    let cwd = cwd.canonicalize().map_err(|_| Code::CwdUnavailable)?;
    #[cfg(windows)]
    let cwd = offline::ordinary(&cwd)?;
    if cwd.starts_with(&profile.root) || cwd.starts_with(&original) {
        return Err(Code::CwdUnavailable.into());
    }
    if !disjoint(&cwd, app_data) || !disjoint(&cwd, &original) {
        return Err(Code::CwdUnavailable.into());
    }
    if !profile.current() {
        return Err(Code::ConfigurationChanged.into());
    }
    let workspace = Directory::open(cwd.to_str().ok_or(Code::CwdUnavailable)?)?;
    let tmp = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| Code::CwdUnavailable)?;
    if tmp.starts_with(&profile.root) {
        return Err(Code::CwdUnavailable.into());
    }
    let mut builder = tempfile::Builder::new();
    #[cfg(unix)]
    builder.permissions(Permissions::from_mode(0o700));
    let scratch = builder
        .prefix("farfold-codex-conversation-")
        .tempdir_in(tmp)
        .map_err(|_| Code::CwdUnavailable)?;
    let root = scratch.path();
    if !disjoint(&cwd, root) {
        return Err(Code::CwdUnavailable.into());
    }
    #[cfg(windows)]
    let pins = profile.check_workspace(&cwd, root)?;
    // The reviewed native client applies its workspace tools policy itself.
    let mut command = Command::new(program.path());
    command.current_dir(root).envs(&environment);
    for name in environment.keys().filter(|key| {
        let bytes = key.as_encoded_bytes();
        bytes.starts_with(b"CODEX_") || bytes.starts_with(b"OPENAI_")
    }) {
        command.env_remove(name);
    }
    command
        .env("CODEX_HOME", &profile.root)
        .env("CODEX_SQLITE_HOME", &profile.root)
        .env("TMPDIR", root)
        .env("RUST_LOG", "off")
        .env("CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED", "1");
    for name in [
        "CFFIXED_USER_HOME",
        "__CFPREFERENCES_AVOID_DAEMON",
        "SSH_AUTH_SOCK",
        "OPENAI_API_KEY",
        "CODEX_API_KEY",
        "OPENAI_BASE_URL",
        "OPENAI_ORG",
        "OPENAI_ORGANIZATION",
        "OPENAI_PROJECT",
        "OPENAI_PROJECT_ID",
        "CHATGPT_BASE_URL",
        "CODEX_APP_SERVER_LOGIN_ISSUER",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "NO_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
        "no_proxy",
    ] {
        command.env_remove(name);
    }
    command
        .arg("-c")
        .arg(format!("log_dir={}", quote(root)?))
        .arg("-c")
        .arg(format!("sqlite_home={}", quote(&profile.root)?))
        .arg("-c")
        .arg(format!(
            "model={}",
            serde_json::to_string(model).map_err(|_| Code::InvalidRequest)?
        ))
        .arg("-c")
        .arg(format!(
            "model_reasoning_effort={}",
            serde_json::to_string(effort).map_err(|_| Code::InvalidRequest)?
        ));
    for option in [
        "cli_auth_credentials_store=\"file\"",
        "model_provider=\"openai\"",
        "approval_policy=\"on-request\"",
        "approvals_reviewer=\"user\"",
        "web_search=\"disabled\"",
        "analytics.enabled=false",
        "features.shell_tool=false",
        "features.unified_exec=false",
        "features.apps=false",
        "features.plugins=false",
        "features.browser_use=false",
    ] {
        command.args(["-c", option]);
    }
    configure_work_tools(&mut command, &cwd, &profile.root, &original, scope)?;
    let network = WorkNetwork::hold()?;
    #[cfg(target_os = "macos")]
    configure_short_text_tls(&mut command)?;
    #[cfg(windows)]
    command.env("TEMP", root).env("TMP", root);
    let proxy = network.proxy_url();
    command.env("HTTPS_PROXY", &proxy).env("HTTP_PROXY", proxy);
    command.args([
        "-c",
        "chatgpt_base_url=\"https://chatgpt.com/backend-api/\"",
        "-c",
        "openai_base_url=\"https://chatgpt.com/backend-api/codex\"",
        "-c",
        "features.restored_history_prewarm=false",
        "-c",
        "features.code_mode_prewarm=false",
    ]);
    command.args(["app-server", "--listen", "stdio://"]);
    #[cfg(target_os = "macos")]
    offline::prevent_inherited_connections(&mut command)?;

    let launch = WorkLaunch {
        command: Some(command),
        original,
        identity: LaunchIdentity {
            profile,
            program,
            workspace,
            #[cfg(windows)]
            pins,
        },
        cwd,
        network,
        scratch: Some(scratch),
    };
    if !launch.current() {
        return Err(Code::ConfigurationChanged.into());
    }
    Ok(launch)
}

fn configure_work_tools(
    command: &mut Command,
    cwd: &Path,
    profile: &Path,
    original: &Path,
    scope: WorkScope,
) -> Result<()> {
    command.arg("-c").arg(format!(
        "projects={{{}={{trust_level=\"untrusted\"}}}}",
        quote(cwd)?
    ));
    let (name, roots) = match scope {
        WorkScope::WorkspaceWrite => (
            "farfold_work",
            r#""."="write",".git"="read",".agents"="read",".codex"="read",".aws"="read""#,
        ),
        WorkScope::ReadOnly => ("farfold_readonly_work", r#""."="read""#),
    };
    command.arg("-c").arg(format!(
        "permissions.{name}.filesystem={{\":minimal\"=\"read\",\":workspace_roots\"={{{roots}}},{}=\"deny\",{}=\"deny\"}}",
        quote(profile)?,
        quote(original)?
    ));
    command
        .arg("-c")
        .arg(format!("default_permissions=\"{name}\""));
    command
        .arg("-c")
        .arg(format!("permissions.{name}.network.enabled=false"));
    for option in [
        "project_root_markers=[]",
        "notify=[]",
        "allow_login_shell=false",
        "shell_environment_policy.inherit=\"none\"",
        "features.hooks=false",
        "features.shell_snapshot=false",
        "features.shell_snapshot_v2=false",
        "features.skill_mcp_dependency_install=false",
        "features.multi_agent=false",
        "features.multi_agent_v2=false",
        "features.runtime_agent_instances=false",
    ] {
        command.args(["-c", option]);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_only_work_leaves_no_write_root_or_network_grant() {
        let mut command = Command::new("/bin/native");
        configure_work_tools(
            &mut command,
            Path::new("/project"),
            Path::new("/data/official"),
            Path::new("/sample/.codex"),
            WorkScope::ReadOnly,
        )
        .unwrap();
        let args: Vec<_> = command
            .get_args()
            .map(|arg| arg.to_str().unwrap())
            .collect();
        assert!(args.contains(&"default_permissions=\"farfold_readonly_work\""));
        assert!(args.contains(&"permissions.farfold_readonly_work.network.enabled=false"));
        assert!(args.contains(&concat!(
            "permissions.farfold_readonly_work.filesystem={\":minimal\"=\"read\",",
            "\":workspace_roots\"={\".\"=\"read\"},",
            "\"/data/official\"=\"deny\",\"/sample/.codex\"=\"deny\"}"
        )));
        assert!(
            !args
                .iter()
                .any(|a| a.contains("\"write\"") || a.contains("farfold_work"))
        );
    }

    #[test]
    fn work_uses_native_tool_isolation_and_ignores_project_launch_configuration() {
        let workspace = Path::new("/sample/work");
        let mut command = Command::new("/bin/native");
        configure_work_tools(
            &mut command,
            workspace,
            Path::new("/app/isolated"),
            Path::new("/sample/.codex"),
            WorkScope::WorkspaceWrite,
        )
        .unwrap();
        let args: Vec<_> = command
            .get_args()
            .map(|arg| arg.to_str().unwrap())
            .collect();
        for expected in [
            "projects={\"/sample/work\"={trust_level=\"untrusted\"}}",
            "features.hooks=false",
            "default_permissions=\"farfold_work\"",
            "permissions.farfold_work.network.enabled=false",
            concat!(
                "permissions.farfold_work.filesystem={\":minimal\"=\"read\",",
                "\":workspace_roots\"={\".\"=\"write\",\".git\"=\"read\",",
                "\".agents\"=\"read\",\".codex\"=\"read\",\".aws\"=\"read\"},",
                "\"/app/isolated\"=\"deny\",\"/sample/.codex\"=\"deny\"}"
            ),
        ] {
            assert!(args.contains(&expected));
        }
        assert!(!disjoint(workspace, Path::new("/sample")));
        assert!(!disjoint(workspace, Path::new("/sample/work/result")));
        assert!(disjoint(workspace, Path::new("/sample/.codex")));
    }
}
