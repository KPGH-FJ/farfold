use serde_json::Value;

use super::{super::handshake::Handshake, Dialect};

const OPTION_ID: &str = "permissionMode";
const OFFICIAL_DESCRIPTION: &str =
    "Controls how MiniMax Code handles tool permission requests in this process.";
const ASK_DESCRIPTION: &str = "「Ask」会在规则要求时弹出审批。规则允许的操作会直接执行。";

impl Dialect {
    pub(crate) fn is_registered_minimax(agent: &crate::meta_store::AgentRow) -> bool {
        agent.source == "registry"
            && agent.id == "registry:minimax-code"
            && matches!(agent.args.as_slice(), [loader, mode]
                if mode == "acp" && std::path::Path::new(loader).ends_with("node_modules/@minimax-ai/code-acp/acp.js"))
    }

    pub(crate) fn is_minimax_handshake(handshake: &Handshake) -> bool {
        handshake
            .typed
            .agent_info
            .as_ref()
            .is_some_and(|info| info.name == "minimax-code")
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
