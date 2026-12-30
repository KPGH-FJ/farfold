//! Explicit user login commands. No command is inferred from identity or prose.
use crate::{
    acp_client::manager::{AccountScope, AcpManager},
    auth,
    meta_store::{AgentRow, MetaStore},
    pty,
};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualAuth {
    pub command: String,
    pub args: Vec<String>,
    pub env_name: Option<String>,
}
pub(crate) fn valid_env(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}
fn setting_key(agent: &str, method: &str) -> String {
    format!("auth.manual.v1.{}", serde_json::json!([agent, method]))
}
fn validate(config: &ManualAuth) -> Result<(), String> {
    let path = Path::new(&config.command);
    if !path.is_absolute() || !crate::process_platform::executable(path) {
        return Err("请选择可执行文件的完整路径".into());
    }
    if config.args.iter().any(|arg| arg.contains('\0')) {
        return Err("登录参数无效".into());
    }
    if config
        .env_name
        .as_deref()
        .is_some_and(|name| !valid_env(name))
    {
        return Err("密钥变量名无效".into());
    }
    Ok(())
}
fn read(store: &MetaStore, agent: &str, method: &str) -> Result<Option<ManualAuth>, String> {
    match store.get_setting(&setting_key(agent, method))? {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(value) => serde_json::from_value(value)
            .map(Some)
            .map_err(|_| "无法读取登录配置".into()),
    }
}
#[tauri::command]
pub fn auth_manual_get(
    app: AppHandle,
    agent_id: String,
    method_id: String,
) -> Result<Option<ManualAuth>, String> {
    read(&app.state::<MetaStore>(), &agent_id, &method_id)
}
#[tauri::command]
pub async fn auth_manual_set(
    app: AppHandle,
    agent_id: String,
    method_id: String,
    config: Option<ManualAuth>,
) -> Result<(), String> {
    let configuration = crate::install_job::configuration_guard(&agent_id).await;
    tauri::async_runtime::spawn_blocking(move || {
        let _configuration = configuration;
        let store = app.state::<MetaStore>();
        store.require_mcp_agent_ready(&agent_id)?;
        if store.get_agent(&agent_id)?.is_none() {
            return Err("请先连接 Agent".into());
        }
        if let Some(value) = &config {
            validate(value)?;
        }
        store.set_setting(
            &setting_key(&agent_id, &method_id),
            &serde_json::to_value(config).map_err(|_| "无法保存登录配置")?,
        )
    })
    .await
    .map_err(|_| "登录配置未能保存".to_string())?
}
#[tauri::command]
pub async fn auth_manual_run(
    app: AppHandle,
    agent_id: String,
    method_id: String,
    cwd: String,
    source: Option<String>,
    attempt_id: String,
    on_output: Channel<serde_json::Value>,
) -> Result<String, String> {
    if source.as_ref().is_some_and(|value| !value.is_empty()) {
        return Err("当前使用 API 配置，请返回 API 设置检查此服务".into());
    }
    let attempt = auth::attempts::reserve(&agent_id, &attempt_id)?;
    let cwd = attempt
        .setup(crate::acp_client::manager::validate_cwd_async(&cwd))
        .await?;
    let configuration = attempt
        .configuration_guard(&app.state::<MetaStore>())
        .await?;
    attempt.check()?;
    tauri::async_runtime::spawn_blocking(move || {
        attempt.check()?;
        let store = app.state::<MetaStore>();
        let (row, config, scope) =
            prepare_manual_terminal(&app.state::<AcpManager>(), &store, &agent_id, &method_id)?;
        auth::terminal::run(
            &app.state::<pty::PtyManager>(),
            &config.command,
            &config.args,
            &cwd,
            auth::terminal::Ownership {
                output: on_output,
                configuration,
                scope,
                attempt,
            },
            || {
                Ok(auth::environment_for(&store, &row, &cwd)?
                    .into_iter()
                    .collect())
            },
        )
        .map_err(run_error)
    })
    .await
    .map_err(|_| "登录操作未完成")?
}

fn prepare_manual_terminal(
    manager: &AcpManager,
    store: &MetaStore,
    agent_id: &str,
    method_id: &str,
) -> Result<(AgentRow, ManualAuth, AccountScope), String> {
    let row = store.get_agent(agent_id)?.ok_or("请先连接 Agent")?;
    let config = read(store, agent_id, method_id)?.ok_or("请先保存登录配置")?;
    validate(&config)?;
    let scope = manager.reserve_preparation_action(&row, &config.command, &config.args)?;
    Ok((row, config, scope))
}

fn run_error(error: String) -> String {
    if error == "AUTH_CANCELLED" {
        error
    } else {
        "无法运行登录命令".into()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const INITIALIZE_ONLY: &str = r#"
import json,sys
for line in sys.stdin:
    request = json.loads(line)
    assert request['method'] == 'initialize', 'unexpected probe'
    print(json.dumps({'jsonrpc':'2.0','id':request['id'],'result':{'protocolVersion':1,'agentCapabilities':{},'authMethods':[]}}),flush=True)
"#;

    struct ManualLoginFixture {
        manager: AcpManager,
        store: MetaStore,
        cwd: PathBuf,
        _directory: tempfile::TempDir,
    }

    impl ManualLoginFixture {
        fn new() -> Self {
            let directory = tempfile::tempdir().unwrap();
            let cwd = directory.path().canonicalize().unwrap();
            Self {
                manager: AcpManager::new(cwd.join("logs"), cwd.clone()),
                store: MetaStore::open(&cwd.join("meta.db")).unwrap(),
                cwd,
                _directory: directory,
            }
        }

        fn register(&self, id: &str, program: &Path) -> AgentRow {
            let row = AgentRow {
                id: id.into(),
                name: id.into(),
                source: "custom".into(),
                command: program.display().to_string(),
                args: vec![],
                env: vec![],
                version: None,
                handshake: None,
                created_at: 0,
                updated_at: 0,
            };
            self.store.insert_agent(&row).unwrap();
            row
        }
    }

    impl Drop for ManualLoginFixture {
        fn drop(&mut self) {
            self.manager.stop_for_shutdown();
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn manual_login_reserves_both_known_programs_without_blocking_unrelated_work() {
        let fixture = ManualLoginFixture::new();
        let primary = crate::platform_tests::python_peer(&fixture.cwd, "primary", INITIALIZE_ONLY);
        let terminal =
            crate::platform_tests::python_peer(&fixture.cwd, "terminal", INITIALIZE_ONLY);
        let other = crate::platform_tests::python_peer(&fixture.cwd, "other", INITIALIZE_ONLY);
        let requested = fixture.register("manual-login", &primary);
        let original_alias = fixture.register("primary-alias", &primary);
        let companion_alias = fixture.register("terminal-alias", &terminal);
        let unrelated = fixture.register("unrelated", &other);
        let config = ManualAuth {
            command: terminal.display().to_string(),
            args: vec!["login".into()],
            env_name: None,
        };
        fixture
            .store
            .set_setting(
                &setting_key(&requested.id, "manual"),
                &serde_json::to_value(config).unwrap(),
            )
            .unwrap();
        for row in [&original_alias, &companion_alias, &unrelated] {
            fixture
                .manager
                .connect(row, &fixture.cwd, &fixture.store)
                .await
                .unwrap();
        }
        let live = |row: &AgentRow| {
            fixture
                .manager
                .live_connection(&row.id, &fixture.cwd)
                .unwrap()
        };
        let original = live(&original_alias);
        let companion = live(&companion_alias);
        let independent = live(&unrelated);
        let prepare =
            || prepare_manual_terminal(&fixture.manager, &fixture.store, &requested.id, "manual");
        let blocked = "此 Agent 还有操作待确认。请等待操作结束，再继续账号设置。";

        let pending_login_program = companion.life.operation("list".into()).unwrap();
        assert_eq!(prepare().err().as_deref(), Some(blocked));
        drop(pending_login_program);
        let pending_registered_program = original.life.operation("list".into()).unwrap();
        assert_eq!(prepare().err().as_deref(), Some(blocked));
        drop(pending_registered_program);

        let _unrelated_work = independent.life.work().unwrap();
        let (_, selected, scope) = prepare().unwrap();
        assert_eq!(selected.command, companion_alias.command);
        assert_eq!(selected.args, ["login"]);
        assert!(original.life.work().is_err());
        assert!(companion.life.work().is_err());
        drop(scope);
        assert!(original.life.work().is_ok());
        assert!(companion.life.work().is_ok());
    }

    #[test]
    fn rejects_new_environment_only_or_empty_command_configuration() {
        for env_name in [None, Some("LEGACY_KEY".into())] {
            let config = ManualAuth {
                command: String::new(),
                args: vec![],
                env_name,
            };
            assert_eq!(validate(&config), Err("请选择可执行文件的完整路径".into()));
        }
    }

    #[test]
    fn legacy_environment_only_settings_remain_readable_and_repairable() {
        let directory = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&directory.path().join("meta.db")).unwrap();
        let key = setting_key("legacy-agent", "login");
        let original = serde_json::json!({
            "command": "",
            "args": [],
            "envName": "LEGACY_KEY"
        });
        store.set_setting(&key, &original).unwrap();
        let mut config = read(&store, "legacy-agent", "login").unwrap().unwrap();
        assert!(validate(&config).is_err());
        assert_eq!(store.get_setting(&key).unwrap(), Some(original));

        config.command = std::env::current_exe()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        config.args = vec!["login".into()];
        validate(&config).unwrap();
        store
            .set_setting(&key, &serde_json::to_value(&config).unwrap())
            .unwrap();
        let restored = read(&store, "legacy-agent", "login").unwrap().unwrap();
        assert_eq!(restored.command, config.command);
        assert_eq!(restored.args, ["login"]);
        assert_eq!(restored.env_name.as_deref(), Some("LEGACY_KEY"));
    }

    #[test]
    fn validates_explicit_arguments_without_shell_interpretation() {
        let cfg = ManualAuth {
            command: std::env::current_exe()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            args: vec!["$(touch SHOULD_NOT_EXIST)".into()],
            env_name: Some("API_KEY".into()),
        };
        validate(&cfg).unwrap();
        assert!(valid_env("API_KEY"));
        assert!(!valid_env("KEY=value"));
        assert!(!valid_env("1_KEY"));
        #[cfg(unix)]
        {
            let out = std::process::Command::new("/bin/echo")
                .args(&cfg.args)
                .output()
                .unwrap();
            assert_eq!(String::from_utf8(out.stdout).unwrap().trim(), cfg.args[0]);
        }
    }
    #[test]
    fn settings_are_scoped_by_agent_and_method() {
        assert_ne!(setting_key("a", "b:c"), setting_key("a:b", "c"));
    }
    #[test]
    fn cancellation_keeps_the_shared_cancelled_status() {
        assert_eq!(run_error("AUTH_CANCELLED".into()), "AUTH_CANCELLED");
        assert_eq!(
            run_error("private process diagnostic".into()),
            "无法运行登录命令"
        );
    }
}
