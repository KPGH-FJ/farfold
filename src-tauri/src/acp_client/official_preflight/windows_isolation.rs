//! Narrow Windows equivalent of the offline account probe. No firewall,
//! package ACL, elevation, profile provisioning or non-isolated fallback.
use super::*;
use crate::acp_client::codex_daily::account_probe;
use mxc_sdk::v1::{self, policy::*};

fn text(path: &Path) -> Result<String> {
    let path = ordinary(path)?;
    path.to_str()
        .filter(|s| !s.contains('"') && !s.chars().any(char::is_control))
        .map(str::to_owned)
        .ok_or(Code::InvalidExecutablePath.into())
}

// CreateProcess takes one command line. These arguments are built here and
// passed directly to the CLI (no cmd.exe, shell expansion or wrapper).
fn argument(raw: &str) -> String {
    let mut result = String::from("\"");
    let mut slashes = 0usize;
    for ch in raw.chars() {
        if ch == '\\' {
            slashes += 1;
        } else {
            result.extend(std::iter::repeat_n(
                '\\',
                if ch == '"' { 2 * slashes + 1 } else { slashes },
            ));
            slashes = 0;
            result.push(ch);
        }
    }
    result.extend(std::iter::repeat_n('\\', 2 * slashes));
    result.push('"');
    result
}

fn policy(native: &Path, original: &Original, scratch: &Path) -> Result<v1::ContainerRequest> {
    let home = ordinary(Path::new(&original.home.path))?;
    let native = text(native)?;
    let mut readonly_paths = vec![native.clone()];
    for name in [
        "auth.json",
        "config.toml",
        "requirements.toml",
        "models_cache.json",
    ] {
        if file_access::private_metadata(original.home.file(), OsStr::new(name))
            .map_err(|_| Code::ConfigurationReadOnly)?
            .is_some()
        {
            readonly_paths.push(text(&home.join(name))?);
        }
    }
    let mut denied_paths = Vec::new();
    // arg0 helper setup is optional for accountSession/list. Deny it instead
    // of permitting the CLI to tidy pre-existing helper directories.
    for name in ["sessions", "archived_sessions", "tmp"] {
        let path = home.join(name);
        match path.symlink_metadata() {
            Ok(_) => {
                private_directory(&path)?;
                denied_paths.push(text(&path)?);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(Code::ConfigurationReadOnly.into()),
        }
    }
    request(&native, &home, scratch, readonly_paths, denied_paths)
}

fn request(
    native: &str,
    home: &Path,
    scratch: &Path,
    readonly_paths: Vec<String>,
    denied_paths: Vec<String>,
) -> Result<v1::ContainerRequest> {
    let scratch = ordinary(scratch)?;
    let log = super::super::quote(&scratch.join("log"))?;
    let database = super::super::quote(&scratch.join("sqlite"))?;
    let options = [
        "analytics.enabled=false",
        "features.shell_tool=false",
        "features.unified_exec=false",
        "features.apps=false",
        "features.plugins=false",
        "features.browser_use=false",
        "features.hooks=false",
        "features.restored_history_prewarm=false",
        "features.code_mode_prewarm=false",
        "features.runtime_agent_instances=false",
        "features.shell_snapshot=false",
        "features.shell_snapshot_v2=false",
        "notify=[]",
        "project_root_markers=[]",
        &format!("log_dir={log}"),
        &format!("sqlite_home={database}"),
    ];
    let mut command = argument(native);
    for option in options {
        command.push_str(" -c ");
        command.push_str(&argument(option));
    }
    command.push_str(" app-server --listen stdio://");
    let mut request = v1::ContainerRequest::new(command);
    request.containment = Containment::ProcessContainer(Default::default());
    request.working_directory = Some(text(&scratch.join("work"))?);
    request.timeout_ms = Some(24_000);
    request.ui = Some(UiPolicy::default());
    request.network = Some(NetworkPolicy {
        egress: Some(NetworkEgressPolicy {
            default: Some(NetworkAction::Deny),
            allow: None,
            deny: None,
        }),
        ingress: Some(NetworkIngressPolicy {
            default: Some(NetworkAction::Deny),
            host_loopback: Some(NetworkAction::Deny),
        }),
        runtime_config: None,
    });
    request.filesystem = Some(FilesystemPolicy {
        readonly_paths,
        readwrite_paths: vec![text(&home.join("installation_id"))?, text(&scratch)?],
        denied_paths,
        clear_policy_on_exit: Some(true),
    });
    let mut environment = Vec::new();
    for (key, value) in std::env::vars_os() {
        if permitted_variable(&key)
            && !key.eq_ignore_ascii_case("TMP")
            && !key.eq_ignore_ascii_case("TEMP")
            && !key.eq_ignore_ascii_case("TMPDIR")
        {
            environment.push((
                key.into_string()
                    .map_err(|_| Code::EnvironmentUnavailable)?,
                value
                    .into_string()
                    .map_err(|_| Code::EnvironmentUnavailable)?,
            ));
        }
    }
    for required in ["SYSTEMROOT", "LOCALAPPDATA", "USERPROFILE"] {
        if !environment
            .iter()
            .any(|(key, value)| key.eq_ignore_ascii_case(required) && !value.is_empty())
        {
            return Err(Code::EnvironmentUnavailable.into());
        }
    }
    environment.extend([
        ("CODEX_HOME".into(), text(home)?),
        ("CODEX_SQLITE_HOME".into(), text(&scratch.join("sqlite"))?),
        (
            "CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED".into(),
            "1".into(),
        ),
        ("RUST_LOG".into(), "off".into()),
        ("TMP".into(), text(&scratch.join("tmp"))?),
        ("TEMP".into(), text(&scratch.join("tmp"))?),
        ("TMPDIR".into(), text(&scratch.join("tmp"))?),
    ]);
    request.environment = Some(environment);
    Ok(request)
}

// A listed backend is insufficient: the OS build has to support this
// particular policy, including any denied paths. Probe without starting a
// process. Check again in the helper, before handing over the account.
fn supported(request: &v1::ContainerRequest) -> Result<()> {
    let probe = v1::probe(Some(request)).map_err(|_| Code::PlatformUnsupported)?;
    if probe.tier != Some("base-container")
        || probe.needs_dacl_augmentation != Some(false)
        || probe.error.is_some()
        || !probe.warnings.is_empty()
    {
        return Err(Code::PlatformUnsupported.into());
    }
    Ok(())
}

pub(super) fn check_support(native: &Path, original: &Original, scratch: &Path) -> Result<()> {
    supported(&policy(native, original, scratch)?)
}

fn exchange(process: &mut v1::MxcProcess) -> Result<String> {
    let writer = process.take_stdin().ok_or(Code::QueryFailed)?;
    let reader = process.take_stdout().ok_or(Code::QueryFailed)?;
    let errors = process.take_stderr().ok_or(Code::QueryFailed)?;
    // Wait with the container deadline while draining both pipes. The
    // existing outer owner still governs the complete helper job on cancel.
    std::thread::scope(|scope| {
        let account = scope.spawn(move || account_probe::drive(reader, writer));
        let diagnostics = scope.spawn(move || account_probe::discard_diagnostics(errors));
        if !matches!(process.wait(), Ok(v1::WaitResult::Exited(0))) {
            let _ = process.kill();
            return Err(Code::QueryFailed.into());
        }
        diagnostics.join().map_err(|_| Code::QueryFailed)??;
        account.join().map_err(|_| Code::QueryFailed)?
    })
}

pub(super) fn probe(native: &Path, home: &Path) -> Result<String> {
    let native = program::native_file(native)?;
    let original = Original::capture(original(home)?)?;
    let cwd = std::env::current_dir().map_err(|_| Code::CwdUnavailable)?;
    let scratch = private_directory(&cwd)?;
    let temporary =
        PinnedPath::directory(&std::env::temp_dir()).map_err(|_| Code::CwdUnavailable)?;
    if !cwd
        .file_name()
        .and_then(OsStr::to_str)
        .is_some_and(|name| name.starts_with(TEMP))
        || Path::new(&scratch.path).parent() != Some(Path::new(&temporary.path))
        || !disjoint(&scratch, &original.home)
        || native.has_ancestor(original.home.identity())
        || !std::fs::read_dir(&cwd).is_ok_and(|mut entries| entries.next().is_none())
    {
        return Err(Code::CwdUnavailable.into());
    }
    for name in ["tmp", "work", "log", "sqlite"] {
        let path = cwd.join(name);
        std::fs::create_dir(&path).map_err(|_| Code::CwdUnavailable)?;
        private_directory(&path)?;
    }
    let request = policy(Path::new(&native.path), &original, &cwd)?;
    supported(&request)?;
    if !original.current() || native.verify().is_err() || scratch.verify().is_err() {
        return Err(Code::ConfigurationChanged.into());
    }
    let mut options = v1::SpawnExtendedOptions::default();
    options.stdio = v1::SpawnStdio::Pipes;
    options.telemetry = Some(v1::TelemetryConfig {
        enabled: Some(false),
    });
    let mut process =
        v1::spawn_with_extended_options(request, options).map_err(|_| Code::PlatformUnsupported)?;
    if !process.warnings().is_empty() {
        let _ = process.kill();
        let _ = process.wait();
        return Err(Code::PlatformUnsupported.into());
    }
    let digest = exchange(&mut process).inspect_err(|_| {
        let _ = process.kill();
        let _ = process.wait();
    })?;
    if !process.warnings().is_empty()
        || !original.current()
        || native.verify().is_err()
        || scratch.verify().is_err()
    {
        return Err(Code::ConfigurationChanged.into());
    }
    Ok(digest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_native_probe_with_no_host_network_and_no_original_directory_writes() {
        let old = Path::new(r"C:\fixture\original");
        let tmp = Path::new(r"D:\fixture\工作 1");
        let program = r"C:\fixture\official cli\codex.exe";
        let request = request(
            program,
            old,
            tmp,
            vec![program.into(), text(&old.join("auth.json")).unwrap()],
            vec![text(&old.join("sessions")).unwrap()],
        )
        .unwrap();
        assert!(matches!(
            request.containment,
            Containment::ProcessContainer(_)
        ));
        assert!(request.ui.unwrap().disable);
        assert_eq!(request.timeout_ms, Some(24000));
        assert!(request.command.starts_with(&format!("\"{program}\" -c ")));
        assert!(request.command.ends_with(" app-server --listen stdio://"));
        assert!(!request.command.contains("auth.json"));
        assert_eq!(
            request.working_directory.unwrap(),
            text(&tmp.join("work")).unwrap()
        );
        let rules = request.filesystem.unwrap();
        assert_eq!(
            rules.readwrite_paths,
            [
                text(&old.join("installation_id")).unwrap(),
                text(tmp).unwrap()
            ]
        );
        assert_eq!(rules.denied_paths, [text(&old.join("sessions")).unwrap()]);
        let network = request.network.unwrap();
        let out = network.egress.unwrap();
        assert!(out.allow.is_none() && matches!(out.default, Some(NetworkAction::Deny)));
        let incoming = network.ingress.unwrap();
        assert!(matches!(incoming.default, Some(NetworkAction::Deny)));
        assert!(matches!(incoming.host_loopback, Some(NetworkAction::Deny)));
        assert!(network.runtime_config.is_none());
        let environment = request.environment.unwrap();
        for key in [
            "CODEX_HOME",
            "CODEX_SQLITE_HOME",
            "USERPROFILE",
            "LOCALAPPDATA",
            "SYSTEMROOT",
        ] {
            assert_eq!(
                1,
                environment
                    .iter()
                    .filter(|(name, _)| name.eq_ignore_ascii_case(key))
                    .count()
            );
        }
    }

    #[test]
    fn environment_cannot_override_account_node_or_network() {
        for name in [
            "Node_Options",
            "node_path",
            "HTTP_pRoxy",
            "SSL_cErT_File",
            "Openai_Base_Url",
            "Codex_Path",
            "cOdEx_HOME",
            "cURL_CA_BuNDLE",
            "example_api_KEY",
        ] {
            assert!(!permitted_variable(OsStr::new(name)));
        }
        for name in ["USERPROFILE", "HOME", "SystemRoot", "LOCALAPPDATA", "Path"] {
            assert!(permitted_variable(OsStr::new(name)));
        }
        assert_eq!(argument("drive path\\"), "\"drive path\\\\\"");
        assert_eq!(argument("a\"b"), "\"a\\\"b\"");
    }
}
