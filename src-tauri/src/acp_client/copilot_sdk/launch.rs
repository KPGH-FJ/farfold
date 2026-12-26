use std::{
    collections::HashMap,
    ffi::OsStr,
    path::{Path, PathBuf},
    process::Command,
};

use futures_lite::{AsyncWrite, AsyncWriteExt};

use crate::{
    acp_client::service_config::{copilot_sdk_route::TextInference, goose_relay::Relay},
    meta_store::{AgentRow, MetaStore},
};

use super::history::HistorySource;

#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
const WORKER: &str = include_str!("text_worker.mjs");
#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
const PRIVATE_INPUT_LIMIT: usize = 128 * 1024;
const UNAVAILABLE: &str = "无法准备所选 API 服务，请检查程序和服务设置";

pub(in crate::acp_client) struct Launch {
    pub node: PathBuf,
    pub args: Vec<String>,
    pub environment: HashMap<String, String>,
    pub private_startup: PrivateInput,
    pub origin: HistorySource,
    pub relay: Relay,
    pub scratch: tempfile::TempDir,
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
#[path = "managed_launch.rs"]
mod managed;
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub(in crate::acp_client) use managed::Managed;

#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
pub(in crate::acp_client) struct Managed;

pub(in crate::acp_client) fn resolve_managed(
    store: &MetaStore,
    row: &AgentRow,
    data: &Path,
    installation_id: &str,
    restored: Option<&HistorySource>,
) -> Result<Managed, String> {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        managed::resolve_managed(store, row, data, installation_id, restored)
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    {
        let _ = (store, row, data, installation_id, restored);
        Err(UNAVAILABLE.into())
    }
}

#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
impl Managed {
    pub(in crate::acp_client) async fn prepare(
        self,
        _: &Path,
        _: &Path,
        _: TextInference,
    ) -> Result<Launch, String> {
        Err(UNAVAILABLE.into())
    }
}

/// `envs` inherits the host environment. Remove these names on the owned
/// worker command before Node starts, including injected loader settings.
pub(in crate::acp_client) fn strip_inherited_environment(command: &mut Command) {
    let removed = std::env::vars_os()
        .map(|(name, _)| name)
        .chain(command.get_envs().map(|(name, _)| name.to_owned()))
        .filter(|name| remove_worker_environment(name))
        .collect::<Vec<_>>();
    for name in removed {
        command.env_remove(name);
    }
}

fn remove_worker_environment(name: &OsStr) -> bool {
    if matches!(name.to_str(), Some("COPILOT_HOME" | "COPILOT_CACHE_HOME")) {
        return false;
    }
    let name = name.to_string_lossy().to_ascii_uppercase();
    [
        "COPILOT_",
        "GITHUB_",
        "GH_",
        "GIT_",
        "NODE_",
        "DYLD_",
        "LD_",
        "OPENAI_",
        "ANTHROPIC_",
        "AWS_",
        "AZURE_",
        "OTEL_",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
        || [
            "TOKEN",
            "SECRET",
            "API_KEY",
            "APIKEY",
            "PASSWORD",
            "CREDENTIAL",
            "PROXY",
        ]
        .iter()
        .any(|part| name.contains(part))
        || matches!(
            name.as_str(),
            "SSH_AUTH_SOCK" | "SSLKEYLOGFILE" | "ELECTRON_RUN_AS_NODE"
        )
}

// This frame is written once, before the connection starts its ordinary wire.
// Never store it in AcpAgentConfig, diagnostics, settings, or a temporary file.
pub(crate) struct PrivateInput(Vec<u8>);

impl PrivateInput {
    #[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
    pub(in crate::acp_client) fn new(cwd: &Path, selected: &TextInference) -> Result<Self, String> {
        let mut frame = Self(vec![0; 4]);
        let directory = cwd
            .to_str()
            .filter(|_| cwd.is_absolute())
            .ok_or(UNAVAILABLE)?;
        frame.0.extend_from_slice(b"{\"directory\":");
        serde_json::to_writer(&mut frame.0, directory).map_err(|_| UNAVAILABLE)?;
        frame.0.extend_from_slice(b",\"inference\":");
        selected.write_private_inference(&mut frame.0)?;
        frame.0.push(b'}');
        let size = frame.0.len() - 4;
        if size > PRIVATE_INPUT_LIMIT {
            return Err(UNAVAILABLE.into());
        }
        frame.0[..4].copy_from_slice(&(size as u32).to_be_bytes());
        Ok(frame)
    }

    pub(in crate::acp_client) async fn deliver<W: AsyncWrite + Unpin>(
        self,
        output: &mut W,
    ) -> Result<(), &'static str> {
        output.write_all(&self.0).await.map_err(|_| UNAVAILABLE)?;
        output.flush().await.map_err(|_| UNAVAILABLE)
    }
}

impl Drop for PrivateInput {
    fn drop(&mut self) {
        self.0.fill(0);
    }
}

#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
pub(in crate::acp_client) fn worker_arguments(
    program: &Path,
    writer_policy: String,
    reader_policy: String,
    scratch: &Path,
    warm_cache_policy: String,
) -> Result<Vec<String>, String> {
    let program = program
        .to_str()
        .filter(|_| program.is_absolute())
        .ok_or(UNAVAILABLE)?;
    let scratch = scratch
        .to_str()
        .filter(|_| scratch.is_absolute())
        .ok_or(UNAVAILABLE)?;
    if writer_policy.is_empty()
        || reader_policy.is_empty()
        || warm_cache_policy.is_empty()
        || writer_policy == reader_policy
        || warm_cache_policy == reader_policy
        || warm_cache_policy == writer_policy
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(vec![
        "--input-type=module".into(),
        "--eval".into(),
        WORKER.into(),
        "--".into(),
        "--farfold-copilot-sdk-text".into(),
        program.into(),
        writer_policy,
        reader_policy,
        scratch.into(),
        warm_cache_policy,
    ])
}

#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
pub(super) async fn prepare_text(
    paths: &super::text_policy::Paths<'_>,
    selected: TextInference,
) -> Result<
    (
        Vec<String>,
        PrivateInput,
        crate::acp_client::service_config::goose_relay::Relay,
    ),
    String,
> {
    use super::text_policy::{Access, policy};
    use std::num::NonZeroU16;

    let reader = policy(paths, Access::Reader).map_err(|_| UNAVAILABLE)?;
    let warm_cache = policy(paths, Access::WarmCache).map_err(|_| UNAVAILABLE)?;
    let (local, relay) = selected.with_isolated_relay().await?;
    let port = NonZeroU16::new(relay.port()).ok_or(UNAVAILABLE)?;
    let writer = policy(
        paths,
        Access::Writer {
            inference_port: port,
        },
    )
    .map_err(|_| UNAVAILABLE)?;
    let arguments = worker_arguments(paths.program, writer, reader, paths.temp, warm_cache)?;
    let input = PrivateInput::new(paths.cwd, &local)?;
    Ok((arguments, input, relay))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acp_client::service_connection::ServiceContext;
    use crate::credentials::{ServiceIdentity, ServiceSnapshot, selected_service_revision};
    use std::fs;

    #[test]
    fn removes_injected_environment_without_replacing_home_or_safe_launch_fields() {
        let mut command = Command::new("/fixture/node");
        command.envs([
            ("HOME", "/original/home"),
            ("COPILOT_HOME", "/original/copilot"),
            ("COPILOT_CACHE_HOME", "/farfold/cache"),
            ("NODE_OPTIONS", "--require /fixture/preload.js"),
            ("DYLD_INSERT_LIBRARIES", "/fixture/injected.dylib"),
            ("OPENAI_API_KEY", "fixture-secret"),
        ]);
        strip_inherited_environment(&mut command);
        let observed = command.get_envs().collect::<HashMap<_, _>>();
        for name in ["NODE_OPTIONS", "DYLD_INSERT_LIBRARIES", "OPENAI_API_KEY"] {
            assert_eq!(observed.get(OsStr::new(name)), Some(&None));
        }
        assert_eq!(
            observed.get(OsStr::new("HOME")),
            Some(&Some(OsStr::new("/original/home")))
        );
        assert_eq!(
            observed.get(OsStr::new("COPILOT_HOME")),
            Some(&Some(OsStr::new("/original/copilot")))
        );
        assert_eq!(
            observed.get(OsStr::new("COPILOT_CACHE_HOME")),
            Some(&Some(OsStr::new("/farfold/cache")))
        );
    }

    #[tokio::test]
    async fn text_launch_keeps_the_real_credential_outside_worker_arguments_and_pipe() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().canonicalize().unwrap();
        for name in ["official", "vendor", "cache", "scratch", "work"] {
            fs::create_dir(root.join(name)).unwrap();
        }
        let program = root.join("official/copilot");
        fs::write(&program, b"fixture").unwrap();
        let id = ServiceIdentity {
            id: "fixture".into(),
            fingerprint: "test".into(),
            model: "model".into(),
        };
        let context = ServiceContext {
            model_id: id.model.clone(),
            revision: selected_service_revision(&id, "test"),
            identity: id.clone(),
        };
        let paths = super::super::text_policy::Paths {
            program: &program,
            vendor_home: &root.join("vendor"),
            history_home: super::super::history::HistoryHome::Original,
            cache: &root.join("cache"),
            temp: &root.join("scratch"),
            cwd: &root.join("work"),
        };
        for (api_type, wire_api) in [
            ("chat-completions", "completions"),
            ("responses", "responses"),
        ] {
            let inference = TextInference::from_snapshot(
                &context,
                ServiceSnapshot {
                    identity: id.clone(),
                    endpoint: "https://example.test/v1".into(),
                    api_type: api_type.into(),
                    models: vec![context.model_id.clone()],
                    secret: "RELAY_PRIVATE_TEST_KEY".into(),
                    connection_revision: "test".into(),
                },
            )
            .unwrap();
            let (args, input, relay) = prepare_text(&paths, inference).await.unwrap();
            let bytes: &[u8] = &input.0;
            assert_eq!(
                u32::from_be_bytes(bytes[..4].try_into().unwrap()) as usize,
                bytes.len() - 4
            );
            let parsed: serde_json::Value = serde_json::from_slice(&bytes[4..]).unwrap();
            let provider = &parsed["inference"]["providers"][0];
            assert_eq!(provider["apiKey"], relay.token());
            assert_eq!(provider["baseUrl"], relay.base_url());
            assert_eq!(provider["wireApi"], wire_api);
            assert!(!parsed.to_string().contains("RELAY_PRIVATE_TEST_KEY"));
            assert!(
                !args.iter().any(
                    |arg| arg.contains("RELAY_PRIVATE_TEST_KEY") || arg.contains(relay.token())
                )
            );
            assert!(args[6].contains(&format!("localhost:{}", relay.port())));
            assert!(!args[7].contains("network-outbound"));
            assert!(!args[9].contains("network-outbound"));
        }
    }
}
