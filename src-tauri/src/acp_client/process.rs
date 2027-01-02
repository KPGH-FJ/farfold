//! Exact Child ownership around the official SDK byte-stream transport.
use super::{
    lifecycle::ConnectionLife,
    startup_diagnostics::{Diagnostics, Phase},
};
use crate::supervisor;
use agent_client_protocol::{AcpAgent, Agent, Client, ConnectTo};
use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::Duration,
};
use tokio::sync::watch;

#[path = "process_io.rs"]
pub(super) mod io;
#[path = "process_prompt_escrow.rs"]
mod prompt_escrow;
pub(super) use prompt_escrow::SessionCloseConfirmation;
pub(super) use prompt_escrow::{PromptEscrow, PromptObservation};

#[cfg(test)]
#[path = "process_mcp_tests.rs"]
mod mcp_tests;

#[cfg(target_os = "macos")]
#[path = "process_stdio.rs"]
mod stdio;

/// Effective launch facts only. Values never enter process diagnostics or status.
/// Absence of this cell means a completed asynchronous launch has not been confirmed.
#[derive(Clone, Copy)]
pub(crate) struct McpSpawnFacts {
    pub kind: super::browser_capability::LaunchKind,
    pub logs_safe: bool,
    pub inline_mcp_safe: Option<bool>,
}

fn freeze_launch_env(
    command: &mut std::process::Command,
    name: &str,
    inherited: impl FnOnce() -> Option<OsString>,
) -> Option<OsString> {
    let explicit = command
        .get_envs()
        .find(|(key, _)| launch_env_key_matches(key, name, crate::shell_env::EnvNames::current()))
        .map(|(_, value)| value.map(OsStr::to_owned));
    let effective = explicit.unwrap_or_else(inherited);
    // Preserve precisely the observed value (including empty) or its absence.
    // Freezing just these keys prevents a concurrent parent-environment change
    // between observation and spawn from invalidating the fact. No env_clear,
    // log switch rewrite, secret logging or parent-environment mutation.
    match &effective {
        Some(value) => {
            command.env(name, value);
        }
        None => {
            command.env_remove(name);
        }
    }
    effective
}

fn launch_env_key_matches(key: &OsStr, name: &str, names: crate::shell_env::EnvNames) -> bool {
    key.to_str().is_some_and(|key| names.matches(key, name))
}

fn inline_mcp_safe(config: Option<&OsStr>) -> Option<bool> {
    let Some(config) = config.filter(|value| !value.is_empty()) else {
        return Some(true);
    };
    let object: serde_json::Value = serde_json::from_str(config.to_str()?).ok()?;
    Some(
        !object
            .as_object()?
            .keys()
            .any(|key| key == "mcp_servers" || key.starts_with("mcp_servers.")),
    )
}

fn capture_mcp_spawn_facts(
    command: &mut std::process::Command,
    inherited: impl Fn(&str) -> Option<OsString>,
) -> McpSpawnFacts {
    let logs = freeze_launch_env(command, "APP_SERVER_LOGS", || inherited("APP_SERVER_LOGS"));
    let config = freeze_launch_env(command, "CODEX_CONFIG", || inherited("CODEX_CONFIG"));
    McpSpawnFacts {
        kind: super::browser_capability::LaunchKind::Node,
        logs_safe: logs.is_none_or(|value| value.is_empty()),
        inline_mcp_safe: inline_mcp_safe(config.as_deref()),
    }
}

fn capture_opencode_mcp_spawn_facts(
    command: &mut std::process::Command,
    inherited: impl Fn(&str) -> Option<OsString>,
) -> Option<McpSpawnFacts> {
    // These are existing official diagnostics, not Farfold switches. Freeze
    // their exact effective values; never disable them on the user's behalf.
    let heap = freeze_launch_env(command, "OPENCODE_AUTO_HEAP_SNAPSHOT", || {
        inherited("OPENCODE_AUTO_HEAP_SNAPSHOT")
    });
    let telemetry = freeze_launch_env(command, "OTEL_EXPORTER_OTLP_ENDPOINT", || {
        inherited("OTEL_EXPORTER_OTLP_ENDPOINT")
    });
    let heap_enabled = match heap.as_deref() {
        None => false,
        Some(value) => matches!(value.to_str()?.to_ascii_lowercase().as_str(), "true" | "1"),
    };
    let telemetry_enabled = match telemetry.as_deref() {
        None => false,
        Some(value) => !value.to_str()?.is_empty(),
    };
    Some(McpSpawnFacts {
        kind: super::browser_capability::LaunchKind::OpenCode,
        logs_safe: !heap_enabled && !telemetry_enabled,
        // Dynamic ACP add merges its own entry in memory. CODEX_CONFIG has no
        // reviewed meaning for this source and must not be inspected here.
        inline_mcp_safe: Some(true),
    })
}

// This proof can be constructed only from successful Child status and the
// exact owned-group observation. An io::Error is not a reaping receipt.
struct ReapedProcess;
fn process_completion(
    exit: &Option<std::io::Result<std::process::ExitStatus>>,
    group_active: bool,
) -> Option<ReapedProcess> {
    (exit.as_ref().is_some_and(Result::is_ok) && !group_active).then_some(ReapedProcess)
}

enum StartFailure {
    Spawn,
    LocalProgramChanged,
}

#[derive(Clone)]
pub(crate) struct ProcessControl {
    pub pid: Arc<AtomicU32>,
    pub(crate) identity: Arc<OnceLock<super::browser_process::Identity>>,
    started: Arc<AtomicBool>,
    start_failure: Arc<OnceLock<StartFailure>>,
    discovered_program: Option<String>,
    stdout_incomplete: Arc<AtomicBool>,
    stop: watch::Sender<bool>,
    done: watch::Sender<Option<Result<(), String>>>,
    prompt_escrow: PromptEscrow,
    diagnostics: Arc<Diagnostics>,
    pub(crate) mcp_spawn_facts: Arc<OnceLock<McpSpawnFacts>>,
    capture_mcp_facts: Option<super::browser_capability::LaunchKind>,
    restrict_inherited_connections: bool,
    minimax_version: Option<&'static str>,
}
impl ProcessControl {
    pub fn new(diagnostics: Arc<Diagnostics>) -> Self {
        Self {
            diagnostics,
            mcp_spawn_facts: Arc::new(OnceLock::new()),
            capture_mcp_facts: None,
            restrict_inherited_connections: false,
            minimax_version: None,
            pid: Arc::new(AtomicU32::new(0)),
            identity: Arc::new(OnceLock::new()),
            started: Arc::new(AtomicBool::new(false)),
            start_failure: Arc::new(OnceLock::new()),
            discovered_program: None,
            stdout_incomplete: Arc::new(AtomicBool::new(false)),
            stop: watch::channel(false).0,
            done: watch::channel(None).0,
            prompt_escrow: PromptEscrow::default(),
        }
    }
    pub(super) fn require_discovered_program(mut self, registered: &str) -> Self {
        self.discovered_program = Some(registered.to_owned());
        self
    }
    pub(crate) fn review_mcp_launch(
        mut self,
        reviewed: Option<super::browser_capability::LaunchKind>,
    ) -> Self {
        self.capture_mcp_facts = reviewed;
        self
    }
    pub(super) fn with_prompt_admission(
        mut self,
        gate: Arc<super::history_admission::Admission>,
    ) -> Self {
        assert!(
            !self.started.load(Ordering::SeqCst),
            "prompt pool is set only before launch"
        );
        self.prompt_escrow = PromptEscrow::for_pool(gate);
        self
    }
    pub(super) fn prompt_escrow(&self) -> PromptEscrow {
        self.prompt_escrow.clone()
    }
    pub(super) fn with_minimax_protection(mut self, version: Option<&'static str>) -> Self {
        self.minimax_version = version;
        self
    }
    pub(super) fn restrict_inherited_connections(mut self, restrict: bool) -> Self {
        self.restrict_inherited_connections = restrict;
        self
    }
    fn complete_process(&self, reaped: ReapedProcess, outcome: Result<(), String>) {
        self.prompt_escrow.process_reaped(reaped);
        self.done.send_replace(Some(outcome));
    }
    pub fn stop(&self) {
        self.stop.send_replace(true);
    }
    pub(super) fn mark_stdout_incomplete(&self) {
        self.stdout_incomplete.store(true, Ordering::SeqCst);
    }
    pub(super) fn stdout_incomplete(&self) -> bool {
        self.stdout_incomplete.load(Ordering::SeqCst)
    }
    pub fn start_failed(&self) -> bool {
        self.start_failure.get().is_some()
    }
    pub(super) fn local_program_changed(&self) -> bool {
        matches!(
            self.start_failure.get(),
            Some(StartFailure::LocalProgramChanged)
        )
    }
    pub async fn closed(&self) -> Result<(), String> {
        if !self.started.load(Ordering::SeqCst) {
            return Ok(());
        }
        let mut done = self.done.subscribe();
        loop {
            if let Some(result) = done.borrow().clone() {
                return result;
            }
            done.changed()
                .await
                .map_err(|_| "无法确认连接进程已结束".to_string())?;
        }
    }
}
struct StopOnDrop(ProcessControl);
impl Drop for StopOnDrop {
    fn drop(&mut self) {
        self.0.stop();
    }
}

fn observe_exit(
    status: std::io::Result<std::process::ExitStatus>,
    stop: &watch::Receiver<bool>,
    connection_stop: &watch::Receiver<bool>,
) -> (std::io::Result<std::process::ExitStatus>, bool) {
    // select! may choose a ready exit after a stop request is already visible.
    // Freeze intent at observation, not after cleanup: later cancellation must
    // never erase an unexpected exit we have already observed.
    let unexpected = !*stop.borrow() && !*connection_stop.borrow();
    (status, unexpected)
}

struct OwnedProcess {
    child: async_process::Child,
    _group: crate::process_platform::OwnedGroup,
    pid: u32,
    drain_stop: Arc<AtomicBool>,
    armed: bool,
    diagnostics: Arc<Diagnostics>,
}
impl OwnedProcess {
    fn signal(&self, signal: i32) {
        if !self.armed {
            return;
        }
        #[cfg(target_os = "macos")]
        if supervisor::unreaped_child_status(self.pid).is_err() {
            return;
        }
        supervisor::signal_owned_group(self.pid, signal);
    }

    #[cfg(target_os = "macos")]
    fn try_status(&mut self) -> std::io::Result<Option<std::process::ExitStatus>> {
        supervisor::unreaped_child_status(self.pid)
    }

    #[cfg(not(target_os = "macos"))]
    fn try_status(&mut self) -> std::io::Result<Option<std::process::ExitStatus>> {
        self.child.try_status()
    }

    #[cfg(target_os = "macos")]
    async fn status(&mut self) -> std::io::Result<std::process::ExitStatus> {
        // async-process's status() reaps the leader. Retain it until the group
        // has finished, checking less frequently while the connection is idle.
        loop {
            if let Some(status) = self.try_status()? {
                return Ok(status);
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    #[cfg(not(target_os = "macos"))]
    async fn status(&mut self) -> std::io::Result<std::process::ExitStatus> {
        self.child.status().await
    }

    #[cfg(target_os = "macos")]
    fn reap_group(
        &mut self,
        exit: &Option<std::io::Result<std::process::ExitStatus>>,
    ) -> Option<ReapedProcess> {
        if self.armed {
            if !exit.as_ref().is_some_and(Result::is_ok)
                || !supervisor::only_owned_group_leader(self.pid)
            {
                return None;
            }
            // Once the leader is alone, no further group signal is necessary.
            // Keep retrying the Child wait if its receipt is not available yet.
            self.armed = false;
        }
        process_completion(&self.child.try_status().transpose(), false)
    }

    #[cfg(not(target_os = "macos"))]
    fn reap_group(
        &mut self,
        exit: &Option<std::io::Result<std::process::ExitStatus>>,
    ) -> Option<ReapedProcess> {
        process_completion(exit, supervisor::owned_group_alive(self.pid))
    }
}

impl Drop for OwnedProcess {
    fn drop(&mut self) {
        self.drain_stop.store(true, Ordering::SeqCst);
        if self.armed {
            self.diagnostics.signal_requested(true, false);
            self.signal(supervisor::KILL);
        }
    }
}

pub(crate) struct ProcessTransport {
    pub agent: AcpAgent,
    pub private_startup: Option<super::copilot_sdk::launch::PrivateInput>,
    pub control: ProcessControl,
    pub life: Arc<ConnectionLife>,
    pub data_dir: PathBuf,
    pub agent_id: String,
    pub cwd: String,
    pub diagnostics: Arc<Diagnostics>,
}

#[cfg(not(target_os = "macos"))]
type SpawnedProcess = (
    async_process::ChildStdin,
    async_process::ChildStdout,
    async_process::ChildStderr,
    async_process::Child,
    crate::process_platform::OwnedGroup,
);

#[cfg(target_os = "macos")]
type SpawnedProcess = (
    stdio::Input,
    stdio::Output,
    stdio::Output,
    async_process::Child,
    crate::process_platform::OwnedGroup,
);

fn spawn_process_in(
    agent: &AcpAgent,
    cwd: &Path,
    control: &ProcessControl,
    has_private_startup: bool,
) -> Result<SpawnedProcess, agent_client_protocol::Error> {
    // Mirror the locked SDK's process construction, adding only this connection's
    // actual cwd. The SDK config has no cwd setter; ByteStreams and the existing
    // exact Child owner below still handle the protocol and process lifetime.
    let config = agent.config();
    let mut command = std::process::Command::new(config.command());
    if has_private_startup {
        super::copilot_sdk::launch::strip_inherited_environment(&mut command);
    }
    if control.restrict_inherited_connections {
        super::official_preflight::offline::prevent_inherited_connections(&mut command)
            .map_err(|_| agent_client_protocol::Error::internal_error())?;
    }
    command
        .args(config.arguments())
        .envs(config.environment())
        .current_dir(cwd);
    if let Some(version) = control.minimax_version {
        super::session_config::minimax::protect(&mut command, version)
            .map_err(agent_client_protocol::util::internal_error)?;
    }
    use super::browser_capability::LaunchKind;
    let mcp_spawn_facts = match control.capture_mcp_facts {
        Some(LaunchKind::Node) => Some(capture_mcp_spawn_facts(&mut command, |name| {
            std::env::var_os(name)
        })),
        Some(LaunchKind::OpenCode) => {
            capture_opencode_mcp_spawn_facts(&mut command, |name| std::env::var_os(name))
        }
        _ => None,
    };
    let pending_group = crate::process_platform::prepare_command(&mut command)
        .map_err(agent_client_protocol::Error::into_internal_error)?;
    let command = async_process::Command::from(command);
    #[cfg(not(target_os = "macos"))]
    let mut command = command;
    #[cfg(not(target_os = "macos"))]
    command
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    // Connection cleanup and environment preparation may have taken time.
    // Recheck the selected canonical path, including on a cold start. Windows
    // prepare_command wraps the target, so check the original SDK command.
    if let Some(registered) = &control.discovered_program
        && !crate::agent_discovery::current_program_matches(config.command(), registered)
    {
        let _ = control.start_failure.set(StartFailure::LocalProgramChanged);
        return Err(agent_client_protocol::Error::internal_error());
    }
    #[cfg(target_os = "macos")]
    let launch = stdio::spawn(command);
    #[cfg(not(target_os = "macos"))]
    let launch = command.spawn();
    let launched = launch.map_err(|error| {
        // No controlled Child handle was acquired. macOS stdio preparation now
        // precedes OS spawn; other platforms retain their existing post-spawn
        // conversion. An old log's childStarted=false is not a no-child proof.
        control.diagnostics.spawn_failed(&error);
        let _ = control.start_failure.set(StartFailure::Spawn);
        agent_client_protocol::Error::into_internal_error(error)
    })?;
    #[cfg(target_os = "macos")]
    let (streams, mut child) = launched;
    #[cfg(not(target_os = "macos"))]
    let mut child = launched;
    let group = pending_group
        .attach_or_reap(Some(child.id()), || {
            let _ = child.kill();
            matches!(child.try_status(), Ok(Some(_)))
        })
        .map_err(agent_client_protocol::Error::into_internal_error)?;
    if let Some(facts) = mcp_spawn_facts {
        let _ = control.mcp_spawn_facts.set(facts);
    }
    control.diagnostics.started();
    if let Some(identity) = super::browser_process::Identity::capture(child.id()) {
        let _ = control.identity.set(identity);
    }
    #[cfg(not(target_os = "macos"))]
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| agent_client_protocol::util::internal_error("无法打开程序输入"))?;
    #[cfg(not(target_os = "macos"))]
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| agent_client_protocol::util::internal_error("无法打开程序输出"))?;
    #[cfg(not(target_os = "macos"))]
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| agent_client_protocol::util::internal_error("无法打开程序错误输出"))?;
    #[cfg(not(target_os = "macos"))]
    {
        Ok((stdin, stdout, stderr, child, group))
    }
    #[cfg(target_os = "macos")]
    {
        Ok((streams.stdin, streams.stdout, streams.stderr, child, group))
    }
}

impl ConnectTo<Client> for ProcessTransport {
    async fn connect_to(
        self,
        client: impl ConnectTo<Agent>,
    ) -> Result<(), agent_client_protocol::Error> {
        let (stdin, stdout, stderr, child, group) = spawn_process_in(
            &self.agent,
            Path::new(&self.cwd),
            &self.control,
            self.private_startup.is_some(),
        )?;
        let (mut stdin, stdout, mut stderr) =
            io::observe(stdin, stdout, stderr, self.diagnostics.clone());
        let pid = child.id();
        let drain_stop = Arc::new(AtomicBool::new(false));
        let mut guard = OwnedProcess {
            child,
            _group: group,
            pid,
            drain_stop: drain_stop.clone(),
            armed: true,
            diagnostics: self.diagnostics.clone(),
        };
        self.control.pid.store(pid, Ordering::SeqCst);
        self.control.started.store(true, Ordering::SeqCst);
        let process = self.control.clone();
        let _stop_on_drop = StopOnDrop(process.clone());
        let mut stop = process.stop.subscribe();
        let mut connection_stop = self.life.stop_receiver();
        let data_dir = self.data_dir;
        let diagnostics = self.diagnostics;
        let stderr_records = diagnostics.clone();
        // Async process pipes own any blocking Windows IO internally. The
        // observer checks stop independently; stderr content is never retained.
        let mut drain = super::manager::runtime().spawn(async move {
            use futures_lite::AsyncReadExt;
            let mut buffer = [0u8; 8192];
            while !drain_stop.load(Ordering::SeqCst) {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(50)) => {},
                    result = stderr.read(&mut buffer) => match result {
                        Ok(0) | Err(_) => break,
                        Ok(count) => stderr_records.record(serde_json::json!({"version":1,"ts":super::tap::now_millis(),"dir":"err","event":"other","bytes":count,"error":"stderr"})),
                    }
                }
            }
        });
        // This one task owns the exact Child until wait/reap completes. Dropping
        // protocol futures only requests shutdown; it never abandons the Child.
        let completion = process.clone();
        let (registered, registration_result) = tokio::sync::oneshot::channel();
        let command = self.agent.config().command().to_string_lossy().into_owned();
        let owner_diagnostics = diagnostics.clone();
        #[cfg(all(test, windows))]
        let retirement_observer = self.life.retirement_observer.clone();
        super::manager::runtime().spawn(async move {
            #[cfg(all(test, windows))]
            let observe_retirement = |group: &crate::process_platform::OwnedGroup, point, original_child_pid, exit: &Option<std::io::Result<std::process::ExitStatus>>| {
                if let Some(observer) = retirement_observer.get() {
                    observer(group.acp_retirement_observation_for_test(point, original_child_pid, exit));
                }
            };
            let registration_dir = data_dir.clone();
            let mut registration_task = tauri::async_runtime::spawn_blocking(move || {
                supervisor::register_pid(&registration_dir, &self.agent_id, &self.cwd, &command, pid)
            });
            let mut exit = None;
            let mut unexpected_exit = false;
            let registration = if *stop.borrow() || *connection_stop.borrow() { None } else {
                tokio::select! {
                    result = &mut registration_task => Some(result.map_err(|_| "无法保存连接进程".to_string()).and_then(|result| result)),
                    value = guard.status() => {
                        let (status, unexpected) = observe_exit(value, &stop, &connection_stop);
                        exit = Some(status); unexpected_exit = unexpected; None
                    },
                    _ = stop.changed() => None,
                    _ = connection_stop.changed() => None,
                }
            };
            let registered_ok = matches!(registration, Some(Ok(_)));
            let _ = registered.send(match &registration {
                Some(result) => result.as_ref().map(|_| ()).map_err(Clone::clone),
                None => Err("连接已结束".to_string()),
            });
            if registered_ok && !*stop.borrow() && !*connection_stop.borrow() {
                tokio::select! {
                    value = guard.status() => {
                        let (status, unexpected) = observe_exit(value, &stop, &connection_stop);
                        exit = Some(status); unexpected_exit = unexpected;
                    }
                    _ = stop.changed() => {}
                    _ = connection_stop.changed() => {}
                }
            }
            if let Some(status) = &exit { owner_diagnostics.exit(status); }
            owner_diagnostics.phase(Phase::Cleanup);
            #[cfg(all(test, windows))]
            observe_retirement(&guard._group, "beforeInitialTermination", guard.child.id(), &exit);
            owner_diagnostics.signal_requested(false, exit.as_ref().is_some_and(Result::is_ok));
            guard.signal(supervisor::TERM);
            // Keep draining stderr as the owned process shuts down. Closing
            // the reader here can discard its final output or interrupt its
            // own graceful exit with a broken pipe.
            let started = tokio::time::Instant::now();
            let mut killed = false;
            let reaped = loop {
                if !exit.as_ref().is_some_and(Result::is_ok) {
                    let previous_error = exit.as_ref().is_some_and(Result::is_err);
                    exit = guard.try_status().transpose();
                    if let Some(status) = &exit
                        && (!previous_error || status.is_ok())
                    { owner_diagnostics.exit(status); }
                }
                if let Some(reaped) = guard.reap_group(&exit) {
                    owner_diagnostics.group_ended();
                    break reaped;
                }
                if !killed && started.elapsed() >= Duration::from_secs(2) {
                    #[cfg(all(test, windows))]
                    observe_retirement(&guard._group, "beforeEscalation", guard.child.id(), &exit);
                    owner_diagnostics.signal_requested(true, false);
                    guard.signal(supervisor::KILL);
                    killed = true;
                }
                // The caller stops waiting after five seconds, while this exact
                // owner stays alive until reap and group termination are facts.
                tokio::time::sleep(Duration::from_millis(
                    if started.elapsed() < Duration::from_secs(5) {
                        25
                    } else {
                        250
                    },
                ))
                .await;
            };
            #[cfg(all(test, windows))]
            observe_retirement(&guard._group, "actualOwnerCompletion", guard.child.id(), &exit);
            guard.armed = false;
            if tokio::time::timeout(Duration::from_millis(100), &mut drain)
                .await
                .is_err()
            {
                // An unowned writer can hold a pipe open past the owned
                // group's exit. Retire our read task without claiming EOF.
                drain.abort();
                let _ = drain.await;
            }
            let outcome = if unexpected_exit
                && !exit
                    .as_ref()
                    .is_some_and(|r| r.as_ref().is_ok_and(|s| s.success()))
            {
                Err("Agent 已意外退出".to_string())
            } else {
                Ok(())
            };
            // Completion is an OS fact. A slow registry filesystem must not
            // keep a reaped process alive in the manager's state.
            drop(guard);
            completion.complete_process(reaped, outcome);
            let registration = match registration {
                Some(result) => result,
                None => registration_task.await.map_err(|_| "无法保存连接进程".to_string()).and_then(|result| result),
            };
            if let Ok(registration) = registration {
                let _ = tauri::async_runtime::spawn_blocking(move || supervisor::unregister_pid(&data_dir, &registration)).await;
            }

        });
        registration_result
            .await
            .map_err(|_| agent_client_protocol::util::internal_error("无法确认连接进程"))?
            .map_err(agent_client_protocol::util::internal_error)?;
        if let Some(startup) = self.private_startup {
            let mut stopping = process.stop.subscribe();
            let mut closing = self.life.stop_receiver();
            let error = || agent_client_protocol::util::internal_error("无法交付所选 API 配置");
            if *stopping.borrow() || *closing.borrow() {
                return Err(error());
            }
            tokio::select! {
                biased;
                _ = stopping.changed() => return Err(error()),
                _ = closing.changed() => return Err(error()),
                result = tokio::time::timeout(
                    std::time::Duration::from_secs(5),
                    startup.deliver(stdin.private_startup_input()),
                ) => result.map_err(|_| error())?.map_err(agent_client_protocol::util::internal_error)?,
            }
        }
        super::process_bridge::run(
            stdin,
            stdout,
            client,
            self.life.ingress.clone(),
            self.life.routes.unclaimed_budget(),
            diagnostics,
            process,
        )
        .await
    }
}

#[cfg(test)]
#[path = "process_cwd_tests.rs"]
mod cwd_tests;

#[cfg(test)]
#[path = "process_startup_tests.rs"]
mod startup_tests;

#[cfg(all(test, unix))]
#[path = "process_io_tests.rs"]
mod io_tests;

#[cfg(all(test, unix))]
#[path = "process_tail_tests.rs"]
mod tail_tests;
