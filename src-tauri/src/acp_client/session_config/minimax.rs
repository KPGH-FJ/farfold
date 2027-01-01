use serde_json::Value;
use std::{path::Path, process::Command};

use super::{super::handshake::Handshake, Dialect};

const OPTION_ID: &str = "permissionMode";
const OFFICIAL_DESCRIPTION: &str =
    "Controls how MiniMax Code handles tool permission requests in this process.";
const ASK_DESCRIPTION: &str =
    "当前只支持文字对话。即使更改权限，也无法运行命令、读写文件或使用外部工具。";
const LEGACY: &str = "0.8.1";
const WITH_PTC: &str = "0.9.4";

pub(in crate::acp_client) fn reviewed(version: &str) -> Option<&'static str> {
    match version {
        LEGACY => Some(LEGACY),
        WITH_PTC => Some(WITH_PTC),
        _ => None,
    }
}
pub(in crate::acp_client) const TEXT_ONLY: &str = "_farfoldTextOnly";
pub(in crate::acp_client) const UNAVAILABLE: &str =
    "无法确认此程序已关闭工具。请检查 MiniMax Code 的程序和版本。";

/// The official launcher inherits the process environment. Its ACP greeting
/// alone is identical with and without tools. Check the actual command after
/// all normal launch settings have been applied, before creating the child.
pub(in crate::acp_client) fn protect(
    command: &mut Command,
    expected: &str,
) -> Result<(), &'static str> {
    let program = Path::new(command.get_program());
    let mut args = command.get_args();
    let loader = Path::new(args.next().ok_or(UNAVAILABLE)?);
    if !program.is_absolute()
        || crate::process_platform::program_name(program).as_deref() != Some("node")
        || !loader.is_absolute()
        || !loader.ends_with("node_modules/@minimax-ai/code-acp/acp.js")
        || args.next() != Some(std::ffi::OsStr::new("acp"))
        || args.next().is_some()
        || !loader.is_file()
    {
        return Err(UNAVAILABLE);
    }
    let canonical = loader.canonicalize().map_err(|_| UNAVAILABLE)?;
    // The npm installer gives Node a plain drive path on Windows. Use the
    // same checked representation and read the manifest at the resolved path.
    #[cfg(windows)]
    if !program
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        || crate::node_runtime::script_argument(&canonical, None).map_err(|_| UNAVAILABLE)?
            != loader.to_str().ok_or(UNAVAILABLE)?
    {
        return Err(UNAVAILABLE);
    }
    #[cfg(not(windows))]
    if canonical != loader {
        return Err(UNAVAILABLE);
    }
    let package = canonical.parent().ok_or(UNAVAILABLE)?;
    let manifest: Value =
        super::super::account_launch::text(&package.join("package.json"), package)
            .and_then(|text| serde_json::from_str(&text).ok())
            .ok_or(UNAVAILABLE)?;
    if manifest["name"] != "@minimax-ai/code-acp"
        || reviewed(expected).is_none()
        || manifest["version"] != expected
        || manifest["bin"]["code-acp"] != "acp.js"
    {
        return Err(UNAVAILABLE);
    }
    let names = crate::shell_env::EnvNames::current();
    for name in [
        "NODE_OPTIONS",
        "NODE_PATH",
        "MCODE_ACP_PACKAGE_NAME",
        "MCODE_ACP_TARGET_VERSION",
        "MCODE_ACP_CACHE_DIR",
        "MCODE_ACP_NODE_ABI",
        "MCODE_INSTALL_DIR",
    ] {
        let override_value = command
            .get_envs()
            .find(|(k, _)| k.to_str().is_some_and(|k| names.matches(k, name)));
        if override_value.map_or_else(
            || std::env::var_os(name).is_some_and(|v| !v.is_empty()),
            |(_, v)| v.is_some_and(|v| !v.is_empty()),
        ) {
            return Err(UNAVAILABLE);
        }
    }
    // 0.9.4 still executes run_code with just the local tools disabled.
    // Use the official process-only ACP option, never edit the user's profile.
    if expected == WITH_PTC {
        command.arg("--no-ptc");
    }
    command.env("MAVIS_LOCAL_RUNTIME_DISABLE_TOOLS", "1");
    Ok(())
}

impl Dialect {
    pub(in crate::acp_client) fn minimax_launch(
        agent: &crate::meta_store::AgentRow,
    ) -> Result<Option<&'static str>, String> {
        if agent.id != "registry:minimax-code" {
            return Ok(None);
        }
        if agent.source != "registry" {
            return Err(UNAVAILABLE.into());
        }
        // Versionless rows previously had access only to the legacy loader.
        reviewed(agent.version.as_deref().unwrap_or(LEGACY))
            .map(Some)
            .ok_or_else(|| UNAVAILABLE.into())
    }

    pub(in crate::acp_client) fn is_minimax_handshake(
        handshake: &Handshake,
        expected: &str,
    ) -> bool {
        handshake
            .typed
            .agent_info
            .as_ref()
            .is_some_and(|info| info.name == "minimax-code" && info.version == expected)
    }

    pub(in crate::acp_client) fn accepts_history(self, record: Option<&Value>) -> bool {
        // Restore also uses an ordinary ModelGuard to compare only model
        // choices. The MiniMax connection owns the tool restriction.
        self != Self::MiniMax
            || record.is_some_and(|v| v["_farfoldConfig"] == 2 && v[TEXT_ONLY] == true)
    }
}

pub(super) fn options(mut options: Value) -> Value {
    let Some(entries) = options.as_array_mut() else {
        return options;
    };
    let mut matching = entries
        .iter_mut()
        .filter(|option| option["id"] == OPTION_ID);
    let Some(option) = matching.next() else {
        return options;
    };
    if matching.next().is_none()
        && option["category"] == "_permission"
        && option["type"] == "select"
        && option["description"] == OFFICIAL_DESCRIPTION
        && option
            .pointer("/_meta/minimax-code~1scope")
            .and_then(Value::as_str)
            == Some("process")
        && option["options"].as_array().is_some_and(|choices| {
            choices
                .iter()
                .any(|choice| choice["value"] == "default" && choice["name"] == "Ask")
        })
    {
        option["description"] = Value::String(ASK_DESCRIPTION.into());
    }
    options
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acp_client::session_config::SessionConfig;
    use agent_client_protocol::{Dispatch, UntypedMessage};
    use serde_json::json;

    fn permission_option() -> Value {
        json!({
            "id":OPTION_ID,
            "name":"Permission mode",
            "description":OFFICIAL_DESCRIPTION,
            "category":"_permission",
            "type":"select",
            "currentValue":"default",
            "options":[
                {"value":"default","name":"Ask"},
                {"value":"auto","name":"Auto"},
                {"value":"bypassPermissions","name":"Full access"}
            ],
            "_meta":{"minimax-code/scope":"process"}
        })
    }

    #[test]
    fn minimax_text_only_requires_the_reviewed_runtime_and_a_new_record() {
        use crate::acp_client::model_guard::ModelGuard;
        let handshake = |version: &str| {
            Handshake::decode(json!({
                "protocolVersion": 1, "agentCapabilities": {},
                "agentInfo": {"name":"minimax-code","version":version}
            }))
            .unwrap()
        };
        assert!(Dialect::is_minimax_handshake(&handshake("0.8.1"), LEGACY));
        assert!(!Dialect::is_minimax_handshake(&handshake("0.8.2"), LEGACY));
        let options =
            json!([{"category":"model","type":"select","id":"model","currentValue":"fixture"}]);
        let original = ModelGuard::new(&options, None, false).record();
        let guarded = ModelGuard::for_connection(&options, None, false, Dialect::MiniMax).record();
        assert_eq!(guarded["_farfoldTextOnly"], true);
        assert!(original.get("_farfoldTextOnly").is_none());
        assert_eq!(original["choices"], guarded["choices"]);
        assert!(
            !ModelGuard::for_connection(&options, Some(&original), true, Dialect::MiniMax)
                .admissible()
        );
        assert!(
            ModelGuard::for_connection(&options, Some(&guarded), true, Dialect::MiniMax)
                .admissible()
        );
    }

    #[test]
    fn minimax_ask_description_survives_configuration_boundaries() {
        let original = json!([permission_option(), {"id":"model", "category":"model"}]);
        let mut expected = original.clone();
        expected[0]["description"] = json!(ASK_DESCRIPTION);
        let response = json!({"configOptions":original});
        let mut configuration = SessionConfig::from_connection(&response, Dialect::MiniMax);
        assert_eq!(configuration.options(), Some(expected.clone()));
        assert_eq!(
            SessionConfig::from_connection(&response, Dialect::Standard).options(),
            Some(original.clone())
        );
        assert_eq!(response["configOptions"], original);

        let mut changed = original.clone();
        changed[0]["currentValue"] = json!("auto");
        expected[0]["currentValue"] = json!("auto");
        let message = UntypedMessage::new(
            "session/update",
            json!({"sessionId":"test", "update":{"sessionUpdate":"config_option_update", "configOptions":changed}}),
        )
        .unwrap();
        assert_eq!(
            configuration.observe(&Dispatch::Notification(message.clone())),
            Some(expected.clone())
        );
        assert_eq!(message.params()["update"]["configOptions"], changed);

        let request = configuration.prepare(OPTION_ID, &json!("default")).unwrap();
        expected[0]["currentValue"] = json!("default");
        assert_eq!(
            configuration.complete(&request, original).unwrap(),
            expected
        );
    }

    #[test]
    fn minimax_description_leaves_other_permission_declarations_unchanged() {
        let mut changed_scope = permission_option();
        changed_scope["_meta"]["minimax-code/scope"] = json!("session");
        let mut explained = permission_option();
        explained["description"] = json!("Ask follows the Agent policy.");
        for original in [
            json!([changed_scope]),
            json!([explained]),
            json!([permission_option(), permission_option()]),
        ] {
            assert_eq!(options(original.clone()), original);
        }
    }
}
