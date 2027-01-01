//! Agent installation: registry installs and discovered-binary registration.
//!
//! Two routes produce a launchable agent row:
//! - Registry candidates get a private `npm install` under
//!   `app_data/agent-installations/<encoded-id>/install-*`; binary distributions are downloaded
//!   (sha256-verified when the registry entry carries one) and unpacked.
//! - `prepare_discovered`: a binary the user already installed becomes the
//!   launch target verbatim — `{command, args, env}` only, never rewritten.
//!
//! Updates and selections initialize a candidate using the shared ACP client,
//! confirm process cleanup, then atomically select it. First use of a discovered program
//! follows the same checks before establishing the normal connection.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::acp_client::registry_release;
use crate::agent_catalog::{AgentLaunch, RegistryAgent, def_for};
use crate::agent_discovery::{current_discovery_path, probe_version, validate_executable_path};
use crate::install_job::Job;
use crate::meta_store::{AgentRow, MetaStore};
use crate::node_runtime;

mod archive;
mod cleanup;
#[cfg(all(test, target_os = "macos"))]
mod local_connection_tests;
mod raw_executable;
#[cfg(any(windows, test))]
mod windows_tar;
use archive::extract_archive;

const ARCHIVE_TIMEOUT: Duration = Duration::from_secs(300);

pub(crate) fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or_default()
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut encoded = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(encoded, "{byte:02x}");
    }
    encoded
}

fn bundled_env(id: &str) -> Option<&'static str> {
    def_for(id)
        .filter(|def| def.bundled_program)?
        .discovered_cli_env
}

fn install_binary_agent(
    agent_id: &str,
    entry: &RegistryAgent,
    install_dir: &Path,
    job: &Job,
) -> Result<(String, Vec<String>), String> {
    let binary = entry
        .distribution
        .binary
        .as_ref()
        .and_then(|map| map.get(crate::agent_catalog::registry_platform()))
        .ok_or_else(|| {
            format!(
                "{agent_id} has no {} binary distribution",
                crate::agent_catalog::registry_platform()
            )
        })?;
    let raw_target = cfg!(windows)
        .then(|| crate::archive_zip::raw_executable_target(&binary.archive, &binary.cmd))
        .flatten();
    let archive = if cfg!(windows) {
        job.download_bounded(
            &binary.archive,
            ARCHIVE_TIMEOUT,
            raw_executable::MAX_BYTES,
            None,
        )?
    } else {
        job.download(&binary.archive, ARCHIVE_TIMEOUT)?
    };
    job.report("verify", None, None);
    job.check()?;
    if let Some(expected) = &binary.sha256 {
        let actual = sha256_hex(&archive);
        if &actual != expected {
            return Err(format!(
                "{} archive sha256 mismatch: expected {expected}, got {actual}",
                agent_id
            ));
        }
    }
    std::fs::create_dir_all(install_dir)
        .map_err(|error| format!("cannot create install dir: {error}"))?;
    job.report("extract", None, None);
    job.check()?;
    if raw_target.is_some() {
        raw_executable::write(&archive, install_dir, &binary.archive, &binary.cmd, || {
            job.check()
        })?;
    } else {
        extract_archive(&archive, install_dir, &binary.archive, job)?;
    }
    job.check()?;
    let cmd = install_dir.join(&binary.cmd);
    let cmd = cmd
        .canonicalize()
        .map_err(|error| format!("installed {agent_id} binary missing: {error}"))?;
    if !cmd.starts_with(install_dir.canonicalize().map_err(|_| "无法读取安装目录")?) {
        return Err("下载内容中的执行文件位置无效".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let _ = std::fs::set_permissions(&cmd, std::fs::Permissions::from_mode(0o755));
    }
    Ok((cmd.to_string_lossy().into_owned(), binary.args.clone()))
}

struct PreparedInstallation {
    first_program: Option<FirstProgram>,
    row: AgentRow,
    previous: Option<AgentRow>,
    staging: tempfile::TempDir,
}

/// None uses the previous registration or the existing non-companion route.
/// A reviewed component without an installed program stays unselected.
struct FirstProgram {
    name: &'static str,
    selected: Option<(String, std::path::PathBuf)>,
}

impl FirstProgram {
    fn review(agent_id: &str, previous: Option<&AgentRow>) -> Result<Option<Self>, String> {
        if previous.is_some() {
            return Ok(None);
        }
        let Some(declaration) = crate::acp_client::companion::first_program_declaration(agent_id)
        else {
            return Ok(None);
        };
        let path = crate::acp_client::companion::first_program(declaration)?;
        Self::from_path(declaration.program_env, path).map(Some)
    }

    fn from_path(name: &'static str, path: Option<std::path::PathBuf>) -> Result<Self, String> {
        let selected = path
            .map(|path| {
                let invalid = "所选程序不可用，请检查路径和执行权限后重试。";
                if !path.is_absolute() {
                    return Err(invalid.to_string());
                }
                let spelling = path.to_str().ok_or(invalid)?;
                let canonical = validate_executable_path(spelling).map_err(|_| invalid)?;
                Ok((spelling.to_owned(), canonical))
            })
            .transpose()?;
        Ok(Self { name, selected })
    }

    fn recheck(&self) -> Result<(), String> {
        if let Some((spelling, canonical)) = &self.selected
            && validate_executable_path(spelling).ok().as_ref() != Some(canonical)
        {
            return Err("所选程序的位置已变化，请重新检查。".into());
        }
        Ok(())
    }

    fn environment(&self) -> Result<Vec<(String, String)>, String> {
        self.recheck()?;
        let Some((spelling, _)) = &self.selected else {
            return Ok(vec![]);
        };
        Ok(vec![(self.name.into(), spelling.clone())])
    }
}

struct ReviewedInstallation {
    first_program: Option<FirstProgram>,
    entry: RegistryAgent,
    launch: AgentLaunch,
    args: Vec<String>,
    previous: Option<AgentRow>,
}

/// Freeze one distribution snapshot and validate public input before any
/// runtime/package preparation. The same entry is later used for downloading.
fn review_installation(
    catalog: &crate::agent_catalog::AgentCatalog,
    store: &MetaStore,
    agent_id: &str,
    input: Option<&crate::acp_client::installation_parameters::InstallationInput>,
) -> Result<ReviewedInstallation, String> {
    let (entry, launch) = catalog.installation_entry(agent_id)?;
    let previous = store.get_agent(agent_id)?;
    let args = crate::acp_client::installation_parameters::compile_args(
        &entry,
        &launch,
        previous.as_ref(),
        input,
    )?;
    Ok(ReviewedInstallation {
        first_program: FirstProgram::review(agent_id, previous.as_ref())?,
        entry,
        launch,
        args,
        previous,
    })
}

/// Prepare a separate candidate. No selected target or receipt changes yet.
fn prepare_from_registry(
    agent_id: &str,
    reviewed: ReviewedInstallation,
    node: Option<&node_runtime::NodeRuntime>,
    app_data_dir: &Path,
    job: &Job,
) -> Result<PreparedInstallation, String> {
    job.check()?;
    let def = def_for(agent_id);
    let ReviewedInstallation {
        first_program,
        entry,
        launch,
        args: startup_args,
        previous,
    } = reviewed;

    let parent = crate::managed_paths::prepare_agent_parent(app_data_dir, agent_id)?;
    let staging = tempfile::Builder::new()
        .prefix("install-")
        .tempdir_in(&parent)
        .map_err(|_| "无法准备安装目录".to_string())?;
    job.check()?;
    let (command, args, declared_env) = match &launch {
        AgentLaunch::Npx { .. } => {
            let npx = entry
                .distribution
                .npx
                .clone()
                .ok_or_else(|| format!("{agent_id} has no npx distribution"))?;
            job.report("install", None, None);
            let installed = node_runtime::npm_install(
                node.ok_or("无法准备安装工具")?,
                &npx.package,
                staging.path(),
                job,
            )?;
            let mut args = installed.prefix_args;
            args.extend(startup_args.clone());
            (
                installed.command.to_string_lossy().into_owned(),
                args,
                npx.env,
            )
        }
        AgentLaunch::Binary { .. } => {
            let (command, _) = install_binary_agent(agent_id, &entry, staging.path(), job)?;
            let env = entry
                .distribution
                .binary
                .as_ref()
                .and_then(|map| map.get(crate::agent_catalog::registry_platform()))
                .map(|binary| binary.env.clone())
                .unwrap_or_default();
            (command, startup_args.clone(), env)
        }
        AgentLaunch::Uvx { .. } => {
            let uvx = crate::agent_catalog::RegistryUvx::decode(
                entry
                    .distribution
                    .uvx
                    .as_ref()
                    .ok_or("目录没有提供此安装方式")?,
            )
            .ok_or("此安装声明尚不能使用，请查看官方说明")?;
            let command = crate::uv_runtime::install_package(
                app_data_dir,
                staging.path(),
                &uvx.package,
                job,
            )?;
            (
                command.to_string_lossy().into_owned(),
                startup_args.clone(),
                uvx.env,
            )
        }
    };
    let mut row = AgentRow {
        id: agent_id.to_string(),
        name: previous
            .as_ref()
            .map(|row| row.name.clone())
            .unwrap_or_else(|| {
                def.as_ref()
                    .map_or_else(|| entry.name.clone(), |def| def.display_name.to_string())
            }),
        source: "registry".to_string(),
        command,
        args,
        env: declared_env.into_iter().collect(),
        version: Some(entry.version.clone()),
        handshake: None,
        created_at: previous
            .as_ref()
            .map(|row| row.created_at)
            .unwrap_or_else(now_millis),
        updated_at: now_millis(),
    };
    let first_program = if let Some(program) = first_program {
        apply_first_program(&mut row, program)?
    } else {
        let existing = previous
            .as_ref()
            .map(|row| row.env.clone())
            .unwrap_or_default();
        for (name, value) in existing {
            row.env.retain(|(key, _)| key != &name);
            row.env.push((name, value));
        }
        None
    };
    job.check()?;
    Ok(PreparedInstallation {
        first_program,
        row,
        previous,
        staging,
    })
}

// A bundled adapter has a static CLI override. Other components still
// require the verified recipe and manifest before adding an override.
fn apply_first_program(
    row: &mut AgentRow,
    program: FirstProgram,
) -> Result<Option<FirstProgram>, String> {
    let bundled = row.source == "registry" && bundled_env(&row.id) == Some(program.name);
    if bundled
        || crate::acp_client::recipes::verified_for(row)
            .iter()
            .any(|dep| dep.program_env == program.name)
    {
        for (name, value) in program.environment()? {
            row.env
                .retain(|(key, _)| !crate::shell_env::EnvNames::current().matches(key, &name));
            row.env.push((name, value));
        }
        if bundled || program.selected.is_some() {
            return Ok(Some(program));
        }
    }
    Ok(None)
}

/// All install/program-selection paths use the same candidate lifecycle. The
/// operation task keeps the configuration reservation until cleanup and commit.
pub(crate) async fn check_and_select(
    app: &AppHandle,
    candidate: AgentRow,
    previous: Option<AgentRow>,
    staging: Option<tempfile::TempDir>,
    job: Arc<Job>,
) -> Result<AgentRow, String> {
    check_and_select_program(app, candidate, previous, staging, job, None).await
}

pub(crate) async fn check_and_select_program(
    app: &AppHandle,
    candidate: AgentRow,
    previous: Option<AgentRow>,
    staging: Option<tempfile::TempDir>,
    job: Arc<Job>,
    program: Option<crate::installations::ProgramReceipt>,
) -> Result<AgentRow, String> {
    let manager = app.state::<crate::acp_client::manager::AcpManager>();
    let store = app.state::<MetaStore>();
    let catalog = app.state::<crate::agent_catalog::AgentCatalog>();
    check_candidate(
        (&manager, &store, &catalog),
        candidate,
        previous,
        staging,
        job,
        program,
        None,
    )
    .await
}

enum FirstChoice {
    Program(FirstProgram),
    Retained(Box<crate::installations::Retained>),
}

pub(crate) async fn select_retained(
    app: &AppHandle,
    row: AgentRow,
    job: Arc<Job>,
    review: crate::installations::Retained,
) -> Result<(), String> {
    check_candidate(
        (
            &app.state::<crate::acp_client::manager::AcpManager>(),
            &app.state::<MetaStore>(),
            &app.state::<crate::agent_catalog::AgentCatalog>(),
        ),
        row,
        None,
        None,
        job,
        None,
        Some(FirstChoice::Retained(Box::new(review))),
    )
    .await
    .map(|_| ())
}

async fn check_candidate(
    services: (
        &crate::acp_client::manager::AcpManager,
        &MetaStore,
        &crate::agent_catalog::AgentCatalog,
    ),
    candidate: AgentRow,
    previous: Option<AgentRow>,
    staging: Option<tempfile::TempDir>,
    job: Arc<Job>,
    program: Option<crate::installations::ProgramReceipt>,
    first_choice: Option<FirstChoice>,
) -> Result<AgentRow, String> {
    let (manager, store, catalog) = services;
    let (first_program, retained) = match first_choice {
        Some(FirstChoice::Program(program)) => (Some(program), None),
        Some(FirstChoice::Retained(review)) => (None, Some(review)),
        None => (None, None),
    };
    let local =
        (previous.is_none() && candidate.source == "discovered").then(|| catalog.local_check());
    let bundled = first_program
        .as_ref()
        .filter(|p| bundled_env(&candidate.id) == Some(p.name))
        .map(|p| {
            (
                catalog.local_check(),
                p.selected.as_ref().map(|(path, _)| path.clone()),
            )
        });
    let check_local = move |row: &AgentRow,
                            items: Option<&[crate::installations::Installation]>|
          -> Result<(), String> {
        if let Some(review) = &retained {
            review.recheck(items)?;
        }
        if let Some((check, path)) = &bundled {
            check(&row.id, path.as_deref())?;
        }
        if let Some(check) = &local {
            check(&row.id, Some(&row.command))?;
        }
        // Existing selections and rollbacks need no fresh inventory scan,
        // but must still point to the executable that passed the probe.
        if local.is_some() || crate::agent_discovery::is_direct_program(row) {
            current_discovery_path(&row.command)?;
        }
        Ok(())
    };
    job.check()?;
    check_local(&candidate, None)?;
    job.report("check", None, None);
    let diagnostics = manager.startup_diagnostics(&candidate.id);
    if staging.is_some() {
        diagnostics.cleanup(crate::acp_client::startup_diagnostics::Cleanup::Pending);
    }
    let probe = async {
        if let Some(choice) = &first_program {
            choice.recheck()?;
        }
        manager
            .probe_launch_diagnosed(&candidate, store, job.cancelled(), diagnostics.clone())
            .await
    }
    .await;
    if let Err(error) = probe {
        if let Some(staging) = staging {
            if manager.candidate_pending(&candidate.id).unwrap_or(true)
                || !diagnostics.candidate_files_releasable()
            {
                // Unresolved ownership retains executable files and the existing receipt.
                let root = staging.keep();
                diagnostics.cleanup(crate::acp_client::startup_diagnostics::Cleanup::Retained);
                let row = candidate.clone();
                store
                    .run(move |store| match program.as_ref() {
                        Some(program) => crate::installations::record_with_program(
                            store,
                            &row,
                            &root,
                            Some(program),
                        ),
                        None => crate::installations::record(store, &row, &root),
                    })
                    .await
                    .map_err(|_| "检查进程尚未确认结束；安装文件已保留，但清单未能保存，请重试")?;
            } else {
                let observer = diagnostics.clone();
                let _ = tauri::async_runtime::spawn_blocking(move || {
                    cleanup::close(staging, &observer)
                })
                .await;
            }
        }
        return Err(error);
    }
    let selected = candidate.clone();
    store
        .run(move |store| {
            let mut staging = staging;
            let result = job.commit(|| {
                check_local(&candidate, None)?;
                job.report("activate", None, None);
                crate::installations::commit_candidate_with_program(
                    store,
                    &candidate,
                    previous.as_ref(),
                    staging.as_ref().map(|directory| directory.path()),
                    program.as_ref(),
                    |items| {
                        // A rescan or path change can also happen while waiting for the write locks.
                        check_local(&candidate, Some(items))?;
                        first_program.as_ref().map_or(Ok(()), FirstProgram::recheck)
                    },
                )?;
                if let Some(staging) = staging.take() {
                    let _ = staging.keep();
                    diagnostics.cleanup(crate::acp_client::startup_diagnostics::Cleanup::Retained);
                }
                job.report("ready", None, None);
                Ok(())
            });
            if let Some(staging) = staging {
                cleanup::close(staging, &diagnostics);
            }
            result
        })
        .await?;
    Ok(selected)
}

/// Prepare only. The shared candidate check owns activation after a
/// successful initialize and confirmed cleanup of the probe process.
fn prepare_discovered(agent_id: &str, path: &str) -> Result<AgentRow, String> {
    let def = def_for(agent_id).ok_or("找不到此 Agent，请重新扫描。")?;
    let args = def.binary_args.ok_or("此 Agent 需要先安装接入组件。")?;
    let resolved = current_discovery_path(path)?;
    let version = probe_version(&resolved);
    current_discovery_path(path)?;
    Ok(AgentRow {
        id: def.id.to_string(),
        name: def.display_name.to_string(),
        source: "discovered".to_string(),
        command: path.into(),
        args,
        env: vec![],
        version,
        handshake: None,
        created_at: now_millis(),
        updated_at: now_millis(),
    })
}

/// Register a user-supplied command as a custom agent (source=`custom`).
pub fn register_custom(
    name: &str,
    command: &str,
    args: &[String],
    env: &[(String, String)],
    secret_env: &[(String, String)],
    store: &MetaStore,
) -> Result<AgentRow, String> {
    crate::auth::agent_environment::validate(env, secret_env)?;
    if args.iter().any(|arg| arg.contains('\0')) {
        return Err("参数不能包含空字符".into());
    }
    let name = name.trim();
    if name.is_empty() {
        return Err("agent name is empty".to_string());
    }
    let resolved = validate_executable_path(command)?;
    let row = AgentRow {
        id: String::new(),
        name: name.to_string(),
        source: "custom".to_string(),
        command: resolved.to_string_lossy().into_owned(),
        args: args.to_vec(),
        env: env.to_vec(),
        version: probe_version(&resolved),
        handshake: None,
        created_at: now_millis(),
        updated_at: now_millis(),
    };
    crate::auth::agent_environment::register(store, row, secret_env)
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Register a locally discovered binary as the launch target for `agent_id`.
#[tauri::command]
pub async fn agent_register(
    app: AppHandle,
    agent_id: String,
    path: String,
) -> Result<AgentRow, String> {
    let lease = crate::install_job::begin(&agent_id, tauri::ipc::Channel::new(|_| Ok(())))?;
    tauri::async_runtime::spawn(async move {
        let _guard = lease.job.configuration(&agent_id).await?;
        let catalog = app.state::<crate::agent_catalog::AgentCatalog>();
        let check = catalog.local_check();
        check(&agent_id, Some(&path))?;
        let store = app.state::<MetaStore>();
        let candidate = store
            .run(move |store| {
                if store.get_agent(&agent_id)?.is_some() {
                    return Err("程序设置已变化，请重新检查后选择。".into());
                }
                prepare_discovered(&agent_id, &path)
            })
            .await?;
        lease.job.check()?;
        check(&candidate.id, Some(&candidate.command))?;
        release_connections(&app, &candidate.id).await?;
        check_and_select(&app, candidate, None, None, lease.job.clone()).await
    })
    .await
    .map_err(|_| "未能完成本机程序检查，请重试。".to_string())?
}

/// Register a user-supplied `{command, args, env}` as a custom agent.
#[tauri::command]
pub async fn agent_add_custom(
    app: AppHandle,
    name: String,
    command: String,
    args: Vec<String>,
    env: std::collections::HashMap<String, String>,
    secret_env: Option<std::collections::HashMap<String, String>>,
) -> Result<AgentRow, String> {
    let activity = crate::managed_update::activity()?;
    register_local_program(activity, move || {
        let store = app.state::<MetaStore>();
        let env: Vec<(String, String)> = env.into_iter().collect();
        let secrets: Vec<(String, String)> = secret_env.unwrap_or_default().into_iter().collect();
        register_custom(&name, &command, &args, &env, &secrets, &store)
    })
    .await
}

async fn register_local_program(
    activity: crate::managed_update::ActivityPermit,
    register: impl FnOnce() -> Result<AgentRow, String> + Send + 'static,
) -> Result<AgentRow, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // The version probe and database write can outlive the caller.
        let _activity = activity;
        register()
    })
    .await
    .map_err(|_| "无法添加 Agent，请重试".to_string())?
}

/// A download reviewed on a first-use card must not become an update
/// while waiting for the configuration lock or for the release lookup.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FirstInstall {
    registry_version: String,
    local_path: Option<String>,
}

impl FirstInstall {
    fn bind_bundled(
        first: Option<&Self>,
        id: &str,
        review: &mut ReviewedInstallation,
    ) -> Result<(), String> {
        if review.previous.is_none()
            && let Some(name) = bundled_env(id)
        {
            let choice = first.ok_or(crate::agent_discovery::LOCAL_PROGRAM_CHANGED)?;
            review.first_program = Some(FirstProgram::from_path(
                name,
                choice.local_path.as_deref().map(Into::into),
            )?);
        }
        Ok(())
    }

    fn matches_review(&self, review: &ReviewedInstallation) -> Result<(), String> {
        let mismatch = review.first_program.as_ref().is_some_and(|program| {
            let target = program
                .selected
                .as_ref()
                .and_then(|(_, target)| target.to_str());
            target != self.local_path.as_deref()
        });
        if mismatch || self.registry_version != review.entry.version {
            return Err(crate::agent_discovery::LOCAL_PROGRAM_CHANGED.into());
        }
        Ok(())
    }

    fn check(
        &self,
        catalog: &crate::agent_catalog::AgentCatalog,
        agent_id: &str,
        registered: bool,
    ) -> Result<(), String> {
        if registered {
            return Err(crate::agent_discovery::LOCAL_PROGRAM_CHANGED.into());
        }
        catalog.local_check()(agent_id, self.local_path.as_deref())
    }
}

/// Install `agent_id` from the ACP registry (npx private install or binary
/// archive download) and write the agents row.
#[tauri::command]
pub async fn agent_install(
    app: AppHandle,
    agent_id: String,
    progress: tauri::ipc::Channel<crate::install_job::Progress>,
    installation_input: Option<crate::acp_client::installation_parameters::InstallationInput>,
    first_install: Option<FirstInstall>,
    reviewed_version: Option<String>,
) -> Result<AgentRow, String> {
    let lease = crate::install_job::begin(&agent_id, progress)?;
    tauri::async_runtime::spawn(async move {
        let _guard = lease.job.configuration(&agent_id).await?;
        let review_app = app.clone();
        let review_id = agent_id.clone();
        let review_job = lease.job.clone();
        let (reviewed, first_install) = tauri::async_runtime::spawn_blocking(move || {
            let store = review_app.state::<MetaStore>();
            let catalog = review_app.state::<crate::agent_catalog::AgentCatalog>();
            review_job.report("prepare", None, None);
            review_job.check()?;
            let mut reviewed =
                review_installation(&catalog, &store, &review_id, installation_input.as_ref())?;
            if let Some(first) = &first_install {
                first.check(&catalog, &review_id, reviewed.previous.is_some())?;
            }
            FirstInstall::bind_bundled(first_install.as_ref(), &review_id, &mut reviewed)?;
            if let Some(first) = &first_install {
                first.matches_review(&reviewed)?;
            } else if reviewed_version.as_deref() != Some(reviewed.entry.version.as_str()) {
                return Err("安装版本已变化，请刷新并重新确认。".into());
            }
            registry_release::verify(&review_id, &reviewed.entry, &reviewed.launch)?;
            if let Some(first) = &first_install {
                first.check(&catalog, &review_id, store.get_agent(&review_id)?.is_some())?;
            }
            review_job.check()?;
            Ok::<_, String>((reviewed, first_install))
        })
        .await
        .map_err(|_| "安装准备未完成，请重试")??;
        // Invalid or stale choices must leave the current connections intact.
        lease.job.check()?;
        release_connections(&app, &agent_id).await?;
        let prepare_app = app.clone();
        let prepare_job = lease.job.clone();
        let prepared = tauri::async_runtime::spawn_blocking(move || {
            let app_data_dir = prepare_app
                .path()
                .app_data_dir()
                .map_err(|_| "无法读取安装目录")?;
            prepare_job.check()?;
            if let Some(first) = &first_install {
                let catalog = prepare_app.state::<crate::agent_catalog::AgentCatalog>();
                let store = prepare_app.state::<MetaStore>();
                first.check(&catalog, &agent_id, store.get_agent(&agent_id)?.is_some())?;
                let (entry, launch) = catalog.installation_entry(&agent_id)?;
                if entry != reviewed.entry || launch != reviewed.launch {
                    return Err(crate::agent_discovery::LOCAL_PROGRAM_CHANGED.into());
                }
            }
            let node = if matches!(reviewed.launch, AgentLaunch::Npx { .. }) {
                Some(
                    prepare_app
                        .state::<node_runtime::NodeRuntimeState>()
                        .get(&prepare_job)?,
                )
            } else {
                None
            };
            prepare_from_registry(
                &agent_id,
                reviewed,
                node.as_ref(),
                &app_data_dir,
                &prepare_job,
            )
        })
        .await
        .map_err(|_| "安装准备未完成，请重试")??;
        check_candidate(
            (
                &app.state::<crate::acp_client::manager::AcpManager>(),
                &app.state::<MetaStore>(),
                &app.state::<crate::agent_catalog::AgentCatalog>(),
            ),
            prepared.row,
            prepared.previous,
            Some(prepared.staging),
            lease.job.clone(),
            None,
            prepared.first_program.map(FirstChoice::Program),
        )
        .await
    })
    .await
    .map_err(|_| "安装未完成，请重试".to_string())?
}

/// Configuration changes end this Agent's safe idle connections themselves and
/// wait for confirmed termination — no separate user disconnect step exists.
/// The caller must already hold the configuration reservation. Work, pending
/// approvals, account operations, unfinished checks or unconfirmed results
/// still block the change with an honest reason.
pub(crate) async fn release_connections(app: &AppHandle, id: &str) -> Result<(), String> {
    let guarded = id.to_owned();
    app.state::<MetaStore>()
        .run(move |store| store.require_mcp_agent_ready(&guarded))
        .await?;
    let manager = app.state::<crate::acp_client::manager::AcpManager>();
    if manager.candidate_pending(id)? {
        return Err("版本检查进程尚未确认结束，请稍后重试".into());
    }
    manager.release_for_configuration(id).await
}

#[tauri::command]
pub async fn agent_install_rollback(app: AppHandle, agent_id: String) -> Result<(), String> {
    let lease = crate::install_job::begin(&agent_id, tauri::ipc::Channel::new(|_| Ok(())))?;
    tauri::async_runtime::spawn(async move {
        let _guard = lease.job.configuration(&agent_id).await?;
        release_connections(&app, &agent_id).await?;
        let store = app.state::<MetaStore>();
        let (row, expected) = store
            .run(move |store| {
                let expected = store.get_agent(&agent_id)?.ok_or("尚未添加此 Agent")?;
                let mut row = expected.clone();
                let previous = store
                    .get_setting(&format!("installPrevious.{agent_id}"))?
                    .ok_or("没有可返回的安装")?;
                row.command = previous["command"]
                    .as_str()
                    .ok_or("没有可返回的安装")?
                    .into();
                row.args = serde_json::from_value(previous["args"].clone())
                    .map_err(|_| "无法读取原设置")?;
                row.source = previous["source"].as_str().unwrap_or("registry").into();
                row.version = previous["version"].as_str().map(str::to_string);
                if let Some(name) = previous["programEnv"].as_str() {
                    if crate::acp_client::preparation::program_env(&agent_id) != Some(name) {
                        return Err("程序设置已变化，请重新选择安装版本".into());
                    }
                    row.env.retain(|(key, _)| key != name);
                    if let Some(path) = previous["programPath"].as_str() {
                        row.env.push((name.into(), path.into()));
                    }
                }
                row.handshake = None;
                Ok((row, expected))
            })
            .await?;
        check_and_select(&app, row, Some(expected), None, lease.job.clone())
            .await
            .map(|_| ())
    })
    .await
    .map_err(|_| "未能返回原设置".to_string())?
}

#[tauri::command]
pub async fn agent_select_program(
    app: AppHandle,
    agent_id: String,
    path: Option<String>,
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
        let store = app.state::<MetaStore>();
        let (row, expected) = store
            .run(move |store| {
                let name = crate::acp_client::preparation::program_env(&agent_id)
                    .ok_or("此接入不支持选择程序")?;
                let expected = store.get_agent(&agent_id)?.ok_or("请先安装接入组件")?;
                let mut row = expected.clone();
                let selected = match path {
                    Some(p) => Some(validate_executable_path(&p)?.to_string_lossy().into_owned()),
                    None if def_for(&agent_id).is_some_and(|def| def.bundled_program) => None,
                    None => return Err("请先选择已安装的程序".into()),
                };
                row.env.retain(|(key, _)| key != name);
                if let Some(path) = selected {
                    row.env.push((name.into(), path));
                }
                row.handshake = None;
                Ok((row, expected))
            })
            .await?;
        lease.job.check()?;
        release_connections(&app, &expected.id).await?;
        check_and_select(&app, row, Some(expected), None, lease.job.clone())
            .await
            .map(|_| ())
    })
    .await
    .map_err(|_| "程序选择未保存".to_string())?
}

/// Result of removing Farfold's access to one Agent. The Agent's own program,
/// configuration, account and history are untouched; only Farfold's row,
/// credential grants and (optionally) owned installation receipts change.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovalOutcome {
    /// `false` means the Agent row was already absent.
    pub removed: bool,
    /// Managed installations the user asked to delete but which stayed on
    /// disk, each shown with its path and the refused reason.
    pub kept_installations: Vec<String>,
}

/// Remove Farfold's access to `agent_id`: idle connections are ended and
/// confirmed first, Farfold credential grants revoked and the row removed.
/// Session/history records stay so conversations remain in 所有对话, and the
/// Agent can be added again later. `uninstall_installations` optionally names
/// recorded managed installation ids whose owned roots are deleted after the
/// row is gone; any refused deletion is reported rather than failing removal.
#[tauri::command]
pub async fn agent_remove(
    app: AppHandle,
    agent_id: String,
    uninstall_installations: Option<Vec<String>>,
) -> Result<RemovalOutcome, String> {
    let activity = crate::managed_update::activity()?;
    let _guard = crate::install_job::configuration_guard(&agent_id).await;
    let requested = uninstall_installations.unwrap_or_default();
    let managed = if requested.is_empty() {
        Vec::new()
    } else {
        let inventory =
            crate::installations::agent_installations(app.clone(), agent_id.clone()).await?;
        let managed = crate::installations::reviewed_removals(&inventory, &requested)?;
        crate::installations::check_launch_before_uninstall(&app, &agent_id, &requested).await?;
        managed
    };
    release_connections(&app, &agent_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let _guard = _guard;
        let store = app.state::<MetaStore>();
        let catalog = app.state::<crate::agent_catalog::AgentCatalog>();
        let data = app.path().app_data_dir().map_err(|_| "无法读取安装目录")?;
        crate::installations::remember_before_remove(&store, &catalog, &agent_id)?;
        crate::credentials::revoke_agent(&store, &agent_id)?;
        let removed = crate::auth::agent_environment::remove_agent(&store, &agent_id)?;
        // With the row gone, requested installs delete one by one. A refused
        // or failed deletion keeps its receipt and is reported honestly.
        let mut kept_installations = Vec::new();
        for item in managed {
            if let Err(error) =
                crate::installations::remove_installed(&store, &data, &agent_id, &item.id)
            {
                kept_installations.push(format!("{}（{error}）", item.path));
            }
        }
        Ok(RemovalOutcome {
            removed,
            kept_installations,
        })
    })
    .await
    .map_err(|_| "移除未完成，请重试".to_string())?
}

#[cfg(test)]
mod npm_entry_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_parameter_review_freezes_one_directory_snapshot_before_preparation() {
        use crate::acp_client::installation_parameters::{InstallationInput, options};
        let dir = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&dir.path().join("store.sqlite3")).unwrap();
        let entry: RegistryAgent = serde_json::from_value(serde_json::json!({
            "id":"fast-agent","name":"fast-agent","version":"0.10.1",
            "distribution":{"uvx":{"package":"fast-agent-acp==0.10.1","args":["-x"],
                "env":{"FAST_AGENT_MODEL":"codexplan"}}}
        }))
        .unwrap();
        let launch = crate::agent_catalog::registry_launch(&entry).unwrap();
        let options = options(&entry, &launch, None).unwrap();
        let input = InstallationInput {
            declaration_id: options.declaration_id,
            registry_version: options.registry_version,
            launch: options.launch,
            values: std::collections::BTreeMap::from([("model".into(), "$system.default".into())]),
        };
        let now = now_millis() as u64;
        let cache = dir.path().join("registry-cache.json");
        let write_cache = |entry: &RegistryAgent, fetched_at: u64| {
            std::fs::write(
                &cache,
                serde_json::to_vec(&serde_json::json!({
                    "source":crate::agent_catalog::REGISTRY_URL,
                    "fetchedAt":fetched_at,"agents":[entry]
                }))
                .unwrap(),
            )
            .unwrap();
        };
        write_cache(&entry, now);
        let catalog = crate::agent_catalog::AgentCatalog::new(dir.path().into());
        let reviewed =
            review_installation(&catalog, &store, "registry:fast-agent", Some(&input)).unwrap();
        let mut changed = entry.clone();
        changed.distribution.uvx.as_mut().unwrap()["env"]["FAST_AGENT_MODEL"] =
            serde_json::json!("other-public-model");
        write_cache(&changed, now + 1);
        assert!(
            review_installation(&catalog, &store, "registry:fast-agent", Some(&input)).is_err()
        );
        // Preparation consumes this owned snapshot, never a second catalog lookup.
        assert_eq!(reviewed.entry, entry);
        assert_eq!(reviewed.launch, launch);
        assert_eq!(reviewed.args, vec!["-x", "--model", "$system.default"]);
        assert!(reviewed.previous.is_none());
        assert!(store.list_agents().unwrap().is_empty());
        assert!(!dir.path().join("agents").exists());
        assert!(store.get_setting("installations.v1").unwrap().is_none());
    }

    #[test]
    fn first_program_env_needs_the_reviewed_component_and_manifest() {
        let root = tempfile::tempdir().unwrap();
        let mut row =
            crate::acp_client::recipes::tests::official_row(root.path(), "pi", "pi-acp", "0.0.34");
        let key = "PI_ACP_PI_COMMAND";
        let path = existing_program();
        let choice = || FirstProgram::from_path(key, Some(path.clone().into())).unwrap();
        let original = row.env.clone();
        row.version = Some("unknown".into());
        assert!(apply_first_program(&mut row, choice()).unwrap().is_none());
        assert_eq!(row.env, original);
        row.version = Some("0.0.34".into());
        let selected = apply_first_program(&mut row, choice()).unwrap().unwrap();
        selected.recheck().unwrap();
        assert!(row.env.contains(&(key.into(), path)));
    }

    #[test]
    fn bundled_program_only_binds_the_selected_target_and_never_rescans_to_pick_the_first() {
        let root = tempfile::tempdir().unwrap();
        let mut row = crate::acp_client::recipes::tests::official_row(
            root.path(),
            "codex",
            "@agentclientprotocol/codex-acp",
            "2.18.0",
        );
        let mut review = ReviewedInstallation {
            entry: RegistryAgent {
                version: "2.18.0".into(),
                ..Default::default()
            },
            launch: def_for("codex").unwrap().install_launch,
            args: vec![],
            previous: None,
            first_program: None,
        };
        let chosen = existing_program();
        let first = FirstInstall {
            registry_version: "2.18.0".into(),
            local_path: Some(chosen.clone()),
        };
        assert!(FirstInstall::bind_bundled(None, "codex", &mut review).is_err());
        FirstInstall::bind_bundled(Some(&first), "codex", &mut review).unwrap();
        first.matches_review(&review).unwrap();
        let no_cli = FirstInstall {
            registry_version: "2.18.0".into(),
            local_path: None,
        };
        assert!(no_cli.matches_review(&review).is_err());
        row.env.push(("CODEX_PATH".into(), "first".into()));
        apply_first_program(&mut row, review.first_program.take().unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(
            row.env
                .iter()
                .filter(|(key, _)| key == "CODEX_PATH")
                .collect::<Vec<_>>(),
            vec![&("CODEX_PATH".into(), chosen)]
        );
        FirstInstall::bind_bundled(Some(&no_cli), "codex", &mut review).unwrap();
        no_cli.matches_review(&review).unwrap();
        assert!(
            review
                .first_program
                .take()
                .unwrap()
                .environment()
                .unwrap()
                .is_empty()
        );
        review.previous = Some(row);
        FirstInstall::bind_bundled(None, "codex", &mut review).unwrap();
        assert!(review.first_program.is_none());
    }

    #[test]
    fn first_install_rechecks_local_choice_and_registration_after_waiting() {
        let root = tempfile::tempdir().unwrap();
        let catalog = crate::agent_catalog::AgentCatalog::new(root.path().into());
        let install = FirstInstall {
            local_path: None,
            registry_version: "1.0".into(),
        };
        assert!(install.check(&catalog, "opencode", false).is_err());
        catalog.publish_local(vec![]);
        assert!(install.check(&catalog, "opencode", false).is_ok());
        assert!(install.check(&catalog, "opencode", true).is_err());
        let path = existing_program();
        catalog.publish_local(vec![crate::agent_discovery::DiscoveredBinary {
            agent_id: "opencode".into(),
            path: path.clone(),
            version: None,
        }]);
        assert!(install.check(&catalog, "opencode", false).is_err());
        let explicit = FirstInstall {
            registry_version: "1.0".into(),
            local_path: Some(path),
        };
        assert!(explicit.check(&catalog, "opencode", false).is_ok());
        catalog.publish_local(vec![]);
        assert!(explicit.check(&catalog, "opencode", false).is_err());
    }

    #[test]
    fn first_program_rejects_broken_choices_and_keeps_registered_settings() {
        let declaration = crate::acp_client::companion::first_program_declaration("pi").unwrap();
        let key = declaration.program_env;
        let root = tempfile::tempdir().unwrap();
        for path in [
            std::path::PathBuf::new(),
            "pi".into(),
            "./pi".into(),
            root.path().into(),
            root.path().join("missing"),
        ] {
            assert!(FirstProgram::from_path(key, Some(path)).is_err());
        }
        assert!(
            FirstProgram::from_path(key, None)
                .unwrap()
                .environment()
                .unwrap()
                .is_empty()
        );
        let program = existing_program();
        let old = AgentRow {
            id: "pi".into(),
            name: "Pi".into(),
            source: "registry".into(),
            command: program.clone(),
            args: vec![],
            env: vec![(key.into(), program.clone())],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        assert!(FirstProgram::review("pi", Some(&old)).unwrap().is_none());
        let selected = FirstProgram::from_path(key, Some(program.into())).unwrap();
        assert_eq!(selected.environment().unwrap(), old.env);
    }

    #[cfg(unix)]
    #[test]
    fn first_program_preserves_alias_and_rejects_redirection_during_install() {
        let root = tempfile::tempdir().unwrap();
        let alias = root.path().join("Alias with spaces");
        let target = root.path().join("pi");
        let other = root.path().join("pi2");
        for program in [&target, &other] {
            std::fs::write(program, b"synthetic fixture, never executed").unwrap();
            crate::process_platform::set_executable(program).unwrap();
        }
        std::os::unix::fs::symlink(&target, &alias).unwrap();
        let review = || FirstProgram::from_path("PI_ACP_PI_COMMAND", Some(alias.clone())).unwrap();
        assert_eq!(
            review().environment().unwrap()[0].1,
            alias.to_str().unwrap()
        );
        let pending = review();
        let mut row =
            crate::acp_client::recipes::tests::official_row(root.path(), "pi", "pi-acp", "0.0.34");
        let selected = apply_first_program(&mut row, review()).unwrap().unwrap();
        selected.recheck().unwrap();
        // Recreating the alias to the same program is still a valid choice.
        std::fs::remove_file(&alias).unwrap();
        std::os::unix::fs::symlink(&target, &alias).unwrap();
        selected.recheck().unwrap();
        std::fs::remove_file(&alias).unwrap();
        assert!(selected.recheck().is_err());
        std::os::unix::fs::symlink(&other, &alias).unwrap();
        assert!(pending.environment().is_err());
        assert!(selected.recheck().is_err());
        let store = MetaStore::open(&root.path().join("meta.db")).unwrap();
        let result = crate::installations::commit_candidate_with_program(
            &store,
            &row,
            None,
            None,
            None,
            |_| selected.recheck(),
        );
        assert_eq!(result, selected.recheck());
        assert!(store.get_agent(&row.id).unwrap().is_none());
        assert!(store.get_setting("installPrevious.pi").unwrap().is_none());
        assert!(store.get_setting("installations.v1").unwrap().is_none());
    }

    #[test]
    fn cancelled_install_preserves_previous_program_and_credentials() {
        let dir = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&dir.path().join("store.sqlite3")).unwrap();
        let program = existing_program();
        let old = register_custom("old", &program, &[], &[], &[], &store).unwrap();
        let mut old = old;
        old.env = vec![("KEY".into(), "__keychain__".into())];
        old.id = "codex".into();
        store.insert_agent(&old).unwrap();
        let reviewed = ReviewedInstallation {
            first_program: None,
            entry: RegistryAgent::default(),
            launch: AgentLaunch::Npx {
                package: "not-executed".into(),
                args: vec![],
            },
            args: vec![],
            previous: Some(old.clone()),
        };
        let lease =
            crate::install_job::begin("codex-cancel-test", tauri::ipc::Channel::new(|_| Ok(())))
                .unwrap();
        crate::install_job::agent_install_cancel("codex-cancel-test".into()).unwrap();
        assert!(prepare_from_registry("codex", reviewed, None, dir.path(), &lease.job).is_err());
        let after = store.get_agent("codex").unwrap().unwrap();
        assert_eq!(after.command, old.command);
        assert_eq!(after.env, old.env);
        let installs = dir.path().join("agents/codex");
        assert!(!installs.exists() || std::fs::read_dir(installs).unwrap().count() == 0);
    }

    fn store() -> MetaStore {
        let directory = tempfile::tempdir().expect("tempdir");
        MetaStore::open(&directory.path().join("farfold.sqlite3")).expect("open store")
    }

    fn existing_program() -> String {
        std::env::current_exe()
            .unwrap()
            .canonicalize()
            .unwrap()
            .to_str()
            .unwrap()
            .into()
    }

    #[test]
    fn access_regression_custom_add_never_replaces_an_existing_identity() {
        let directory = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&directory.path().join("meta.db")).unwrap();
        let program = existing_program();
        let first = register_custom(
            "助手甲",
            &program,
            &["first-agent".into()],
            &[("ORDINARY".into(), "keep".into())],
            &[],
            &store,
        )
        .unwrap();
        let second = register_custom(
            "助手乙",
            &program,
            &["second-agent".into()],
            &[],
            &[],
            &store,
        )
        .unwrap();
        assert_ne!(first.id, second.id);
        assert_eq!(store.get_agent(&first.id).unwrap().unwrap(), first);
        assert_eq!(store.list_agents().unwrap().len(), 2);
    }

    #[test]
    fn concurrent_custom_adds_preserve_legacy_session_and_credential_ids() {
        let directory = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&directory.path().join("meta.db")).unwrap();
        let program = existing_program();
        let legacy = AgentRow {
            id: "custom-existing".into(),
            name: "助手".into(),
            source: "custom".into(),
            command: program.clone(),
            args: vec!["existing".into()],
            env: vec![("TOKEN".into(), "__keychain__".into())],
            version: None,
            handshake: Some(serde_json::json!({"authMethods": []})),
            created_at: 1,
            updated_at: 1,
        };
        store.insert_agent(&legacy).unwrap();
        let session = crate::meta_store::SessionRow {
            id: "legacy-session".into(),
            agent_id: legacy.id.clone(),
            cwd: "/existing".into(),
            native_session_id: Some("native-history".into()),
            title: Some("keep".into()),
            config_options: None,
            pinned: true,
            archived: false,
            created_at: 1,
            updated_at: 1,
        };
        store.upsert_session(&session).unwrap();
        let grant = serde_json::json!([{"id": "fixture-key", "label": "fixture", "provider": "fixture", "endpoint": "", "apiType": "", "secretRef": "fixture-reference", "retired": [], "grants": [{"agentId": legacy.id, "envName": "TOKEN", "overrideExisting": true}], "deleting": false}]);
        store.set_setting("credentials.v1", &grant).unwrap();
        std::thread::scope(|scope| {
            let handles = (0..4)
                .map(|_| {
                    scope.spawn(|| {
                        register_custom("助手", &program, &["new".into()], &[], &[], &store)
                            .unwrap()
                            .id
                    })
                })
                .collect::<Vec<_>>();
            let ids = handles
                .into_iter()
                .map(|h| h.join().unwrap())
                .collect::<std::collections::HashSet<_>>();
            assert_eq!(ids.len(), 4);
        });
        assert_eq!(store.get_agent(&legacy.id).unwrap().unwrap(), legacy);
        assert_eq!(store.get_session(&session.id).unwrap().unwrap(), session);
        assert_eq!(store.get_setting("credentials.v1").unwrap().unwrap(), grant);
        assert_eq!(store.list_agents().unwrap().len(), 5);
    }

    #[test]
    fn register_custom_writes_row_and_validates() {
        let store = store();
        let program = existing_program();
        assert!(register_custom("bad", "/no/such/bin", &[], &[], &[], &store).is_err());
        assert!(register_custom("", &program, &[], &[], &[], &store).is_err());

        let row = register_custom(
            "My Agent",
            &program,
            &["--acp".to_string()],
            &[("FOO".to_string(), "1".to_string())],
            &[],
            &store,
        )
        .unwrap();
        assert!(row.id.starts_with("custom-"));
        assert_eq!(row.source, "custom");
        assert_eq!(row.args, vec!["--acp".to_string()]);
        assert_eq!(row.env, vec![("FOO".to_string(), "1".to_string())]);
        assert!(store.get_agent(&row.id).unwrap().is_some());
    }

    #[tokio::test]
    async fn registration_worker_holds_admission_after_its_caller_leaves() {
        let gate = crate::managed_update::UpdateAdmission::default();
        let permit = gate.activity().unwrap();
        let (started, running) = tokio::sync::oneshot::channel();
        let (release, wait) = std::sync::mpsc::channel();
        let (finished, done) = tokio::sync::oneshot::channel();
        let caller = tokio::spawn(register_local_program(permit, move || {
            started.send(()).unwrap();
            wait.recv_timeout(Duration::from_secs(5)).unwrap();
            finished.send(()).unwrap();
            Err("temporary registration failed".into())
        }));
        tokio::time::timeout(Duration::from_secs(2), running)
            .await
            .unwrap()
            .unwrap();
        caller.abort();
        let _ = caller.await;
        let blocked = gate.update().is_err();
        release.send(()).unwrap();
        done.await.unwrap();
        assert!(blocked);
        tokio::time::timeout(Duration::from_secs(2), async {
            while gate.update().is_err() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
    }

    #[test]
    fn prepare_discovered_requires_binary_capable_def() {
        let program = existing_program();
        assert!(prepare_discovered("codex", &program).is_err());
        assert!(prepare_discovered("nope", &program).is_err());
        assert!(prepare_discovered("opencode", "/definitely/missing").is_err());
    }

    #[test]
    fn prepare_discovered_opencode_uses_its_native_arguments() {
        let program = existing_program();
        let row = prepare_discovered("opencode", &program).unwrap();
        assert_eq!(row.source, "discovered");
        assert_eq!(row.args, vec!["acp".to_string()]);
        assert_eq!(row.command, program);
    }
}
