use super::*;

fn wrapper(update: Value) -> Value {
    json!({"kind":"notification","method":METHOD,"params":{"sessionId":"owned","update":update,"_meta":{"future":[1,null,{"exact":true}]}}})
}

#[test]
fn live_status_adds_only_presentation_and_preserves_the_full_original_envelope() {
    for kind in ["notice", "progress"] {
        let raw = wrapper(
            json!({"sessionUpdate":"status_message","status":{"type":kind,"message":"line 1\nline 2\r\t👩‍💻","future":"retained"},"unknown":{"nested":true}}),
        );
        let projected = present(raw.clone(), "owned", true, || true);
        assert_eq!(projected["method"], raw["method"]);
        assert_eq!(projected["params"], raw["params"]);
        let mut restored = projected.clone();
        restored.as_object_mut().unwrap().remove("presentation");
        assert_eq!(restored, raw);
        assert_eq!(
            projected["presentation"],
            json!({"kind":"liveStatus","status":{"type":kind,"message":"line 1\nline 2\r\t👩‍💻","truncated":false}})
        );
    }
}

#[test]
fn live_status_projection_has_a_unicode_budget_and_never_interprets_text() {
    let text = format!("<b>Compaction complete</b> {}", "字".repeat(2048));
    let raw = wrapper(
        json!({"sessionUpdate":"status_message","status":{"type":"progress","message":text}}),
    );
    let projected = present(raw.clone(), "owned", true, || true);
    assert_eq!(projected["params"], raw["params"]);
    assert_eq!(
        projected["presentation"]["status"]["message"]
            .as_str()
            .unwrap()
            .chars()
            .count(),
        2048
    );
    assert_eq!(projected["presentation"]["status"]["type"], "progress");
    assert_eq!(projected["presentation"]["status"]["truncated"], true);
    assert!(projected.get("compactionActivity").is_none());
    assert!(projected.get("sessionUpdate").is_none());
}

#[test]
fn live_status_known_malformed_shape_is_null_without_discarding_its_raw_fields() {
    for status in [
        Value::Null,
        json!([]),
        json!({}),
        json!({"type":"notice","message":null}),
        json!({"type":"notice","message":false}),
        json!({"type":"future","message":"keep"}),
        json!({"type":"notice","message":""}),
        json!({"type":"notice","message":" \n\t"}),
        json!({"type":"notice","message":"x\0"}),
        json!({"type":"notice","message":"x\u{1b}"}),
        json!({"type":"notice","message":"x\u{0085}"}),
    ] {
        let raw = wrapper(
            json!({"sessionUpdate":"status_message","status":status,"unrecognized":[3,2,1]}),
        );
        let projected = present(raw.clone(), "owned", true, || true);
        assert_eq!(projected["params"], raw["params"]);
        assert_eq!(
            projected["presentation"],
            json!({"kind":"liveStatus","status":null})
        );
    }
}

#[test]
fn live_status_unrecognized_variant_method_foreign_session_gets_no_hint_and_old_owner_is_null() {
    let raw = wrapper(
        json!({"sessionUpdate":"status_message","status":{"type":"notice","message":"text"}}),
    );
    assert_eq!(present(raw.clone(), "foreign", true, || true), raw);
    assert_eq!(
        present(raw.clone(), "owned", true, || false)["presentation"],
        json!({"kind":"liveStatus","status":null})
    );
    assert_eq!(present(raw.clone(), "owned", false, || true), raw);
    for update in [
        json!({"sessionUpdate":"message_usage","usage":{"isCompaction":true}}),
        json!({"sessionUpdate":"future","status":{"type":"notice","message":"text"}}),
        json!({"sessionUpdate":null}),
    ] {
        let value = wrapper(update);
        assert_eq!(present(value.clone(), "owned", true, || true), value);
    }
    let mut other = raw.clone();
    other["method"] = json!("session/update");
    assert_eq!(present(other.clone(), "owned", true, || true), other);
}

#[test]
fn live_status_initialize_opt_in_changes_only_the_reviewed_goose_route() {
    let original = Meta::from_iter([
        ("terminal-auth".into(), json!(true)),
        ("jetbrains".into(), json!({"air":{"failure":true}})),
    ]);
    let mut disabled = original.clone();
    initialize_meta(&mut disabled, false);
    assert_eq!(disabled, original);
    let mut enabled = original.clone();
    initialize_meta(&mut enabled, true);
    assert_eq!(
        enabled.remove("goose"),
        Some(json!({"customNotifications":true}))
    );
    assert_eq!(enabled, original);
}

#[test]
fn kilo_unconfirmed_shell_result_requires_the_same_session_and_an_explicit_null_exit() {
    let mut raw = json!({"sessionId":"owned","update":{
        "sessionUpdate":"tool_call_update","toolCallId":"command","status":"completed",
        "rawOutput":{"output":"User aborted the command","metadata":{"exit":null}}
    }});
    let original = raw.clone();
    assert_eq!(
        reported_tool_outcome(ToolOutcomeSource::Kilo, &raw, "owned", "connection"),
        Some(json!({
            "kind": "toolResultUnconfirmed",
            "connectionId": "connection",
            "sessionId": "owned",
            "toolCallId": "command",
        }))
    );
    assert_eq!(raw, original);
    assert!(
        reported_tool_outcome(ToolOutcomeSource::Kilo, &raw, "foreign", "connection").is_none()
    );
    for exit in [json!(0), json!(143), json!("null")] {
        raw["update"]["rawOutput"]["metadata"]["exit"] = exit;
        assert!(
            reported_tool_outcome(ToolOutcomeSource::Kilo, &raw, "owned", "connection").is_none()
        );
    }
    raw["update"]["rawOutput"]["metadata"] = json!({});
    assert!(reported_tool_outcome(ToolOutcomeSource::Kilo, &raw, "owned", "connection").is_none());
    raw["update"]["rawOutput"]["metadata"]["exit"] = Value::Null;
    raw["update"]["status"] = json!("failed");
    assert!(reported_tool_outcome(ToolOutcomeSource::Kilo, &raw, "owned", "connection").is_none());
}

#[test]
fn opencode_shell_interruption_requires_the_exact_failed_tool_update_and_reviewed_route() {
    let raw = json!({"sessionId":"owned","update":{
        "sessionUpdate":"tool_call_update","toolCallId":"command","kind":"execute","status":"failed",
        "rawOutput":{"error":"Command stopped by the user.",
            "metadata":{"interrupted":true,"shellID":"original-shell"}}
    }});
    let event = |params: &Value| {
        reported_tool_outcome(ToolOutcomeSource::OpenCode, params, "owned", "connection")
    };
    let original = raw.clone();
    assert_eq!(
        event(&raw),
        Some(json!({
            "kind": "toolResultInterrupted",
            "connectionId": "connection",
            "sessionId": "owned",
            "toolCallId": "command",
        }))
    );
    assert_eq!(raw, original);
    for source in [ToolOutcomeSource::Unavailable, ToolOutcomeSource::Kilo] {
        assert!(reported_tool_outcome(source, &raw, "owned", "connection").is_none());
    }
    for (path, value) in [
        ("/sessionId", json!("previous")),
        ("/update/toolCallId", json!("")),
        ("/update/sessionUpdate", json!("tool_call")),
        ("/update/status", json!("completed")),
        ("/update/kind", json!("edit")),
        ("/update/rawOutput/metadata/interrupted", json!(false)),
        ("/update/rawOutput/metadata/interrupted", json!("true")),
        ("/update/rawOutput/metadata/interrupted", Value::Null),
        ("/update/rawOutput/metadata/shellID", json!(" ")),
        (
            "/update/rawOutput/metadata",
            json!({"shellID":"original-shell","exit":0}),
        ),
    ] {
        let mut other = raw.clone();
        *other.pointer_mut(path).unwrap() = value;
        assert!(event(&other).is_none(), "matched {path}");
    }
}

#[test]
fn devin_interruption_requires_the_exact_failed_exec_and_reviewed_scope() {
    // The sparse update does not repeat kind. The original tool call
    // carries execute, which the conversation projection checks by tool ID.
    let raw = json!({"sessionId":"owned","update":{
        "sessionUpdate":"tool_call_update","toolCallId":"call_b51d7daecd0709a4","status":"failed",
        "_meta":{"cognition.ai/inferenceToolName":"exec","cognition.ai/canceled":true}
    }});
    let event = |source: ToolOutcomeSource, trusted_scope, params: &Value| {
        reported_tool_outcome(
            source.for_update(trusted_scope, false),
            params,
            "owned",
            "connection",
        )
    };
    let original = raw.clone();
    assert_eq!(
        event(ToolOutcomeSource::Devin, true, &raw),
        Some(json!({
            "kind":"toolResultInterrupted", "connectionId":"connection", "sessionId":"owned",
            "toolCallId":"call_b51d7daecd0709a4"
        }))
    );
    assert_eq!(raw, original);
    for source in [
        ToolOutcomeSource::Unavailable,
        ToolOutcomeSource::Kilo,
        ToolOutcomeSource::OpenCode,
    ] {
        assert!(event(source, true, &raw).is_none());
    }
    assert!(event(ToolOutcomeSource::Devin, false, &raw).is_none());
    for (path, value) in [
        ("/sessionId", json!("previous")),
        ("/update/sessionUpdate", json!("tool_call")),
        ("/update/toolCallId", json!("")),
        ("/update/status", json!("completed")),
        ("/update/_meta/cognition.ai~1canceled", json!(false)),
        ("/update/_meta/cognition.ai~1canceled", json!("true")),
        (
            "/update/_meta/cognition.ai~1inferenceToolName",
            json!("get_output"),
        ),
        (
            "/update/_meta",
            json!({"cognition.ai/inferenceToolName":"exec"}),
        ),
    ] {
        let mut changed = raw.clone();
        *changed.pointer_mut(path).unwrap() = value;
        assert!(
            event(ToolOutcomeSource::Devin, true, &changed).is_none(),
            "{path}"
        );
    }
    let mut other_tool = raw;
    other_tool["update"]["kind"] = json!("read");
    assert!(event(ToolOutcomeSource::Devin, true, &other_tool).is_none());
}

#[test]
fn tool_outcome_source_requires_the_reviewed_opencode_launch_and_initialize() {
    use super::super::{browser_capability::reviewed_opencode_launch, handshake::Handshake};
    use crate::meta_store::AgentRow;

    let row = AgentRow {
        id: "opencode".into(),
        name: "OpenCode".into(),
        source: "discovered".into(),
        command: std::env::temp_dir()
            .join(format!("opencode{}", std::env::consts::EXE_SUFFIX))
            .to_str()
            .unwrap()
            .into(),
        args: vec!["acp".into()],
        env: vec![],
        version: None,
        handshake: None,
        created_at: 1,
        updated_at: 1,
    };
    assert!(reviewed_opencode_launch(&row));
    for other in [
        AgentRow {
            source: "custom".into(),
            ..row.clone()
        },
        AgentRow {
            args: vec!["alternate".into()],
            ..row.clone()
        },
        AgentRow {
            command: format!("opencode{}", std::env::consts::EXE_SUFFIX),
            ..row.clone()
        },
        AgentRow {
            command: std::env::temp_dir()
                .join("wrapper")
                .to_str()
                .unwrap()
                .into(),
            ..row.clone()
        },
    ] {
        assert!(!reviewed_opencode_launch(&other));
    }
    let handshake = |name: &str, version: &str| {
        Handshake::decode(json!({
            "protocolVersion":1, "agentInfo":{"name":name,"version":version}
        }))
        .unwrap()
    };
    let opencode = handshake("OpenCode", "2.4.3");
    let kilo = handshake("Kilo", "7.8.1");
    let devin = handshake("affogato", "3000.16.11");
    assert!(matches!(
        ToolOutcomeSource::from_initialize(ToolLaunch::DiscoveredOpenCode, &opencode),
        ToolOutcomeSource::OpenCode
    ));
    for other in [
        ToolOutcomeSource::from_initialize(ToolLaunch::Unavailable, &opencode),
        ToolOutcomeSource::from_initialize(
            ToolLaunch::DiscoveredOpenCode,
            &handshake("OpenCode", "2.4.4"),
        ),
        ToolOutcomeSource::from_initialize(ToolLaunch::Kilo, &opencode),
        ToolOutcomeSource::from_initialize(ToolLaunch::DiscoveredOpenCode, &kilo),
        ToolOutcomeSource::from_initialize(ToolLaunch::Unavailable, &devin),
        ToolOutcomeSource::from_initialize(ToolLaunch::Devin, &handshake("affogato", "3000.15.14")),
        ToolOutcomeSource::from_initialize(
            ToolLaunch::Devin,
            &handshake("Devin Agent", "3000.16.11"),
        ),
    ] {
        assert!(matches!(other, ToolOutcomeSource::Unavailable));
    }
    assert!(matches!(
        ToolOutcomeSource::from_initialize(ToolLaunch::Kilo, &kilo),
        ToolOutcomeSource::Kilo
    ));
    assert!(matches!(
        ToolOutcomeSource::from_initialize(ToolLaunch::Devin, &devin),
        ToolOutcomeSource::Devin
    ));
}

#[test]
fn agent_notifications_cannot_supply_local_tool_outcome_events() {
    for kind in [TOOL_RESULT_UNCONFIRMED, TOOL_RESULT_INTERRUPTED] {
        let raw = json!({"kind":kind,"sessionId":"owned",
            "connectionId":"connection","toolCallId":"command"});
        assert_eq!(
            super::super::tool_media::guard_notification(raw.clone()),
            json!({"kind":"notification","method":"session/update","params":raw})
        );
    }
}

#[test]
fn background_command_receipt_does_not_claim_a_command_exit_or_reach_other_programs() {
    use crate::acp_client::handshake::Handshake;
    let raw = json!({"sessionId":"owned","update":{
        "sessionUpdate":"tool_call_update", "toolCallId":"command", "status":"completed",
        "rawOutput":{"metadata":{"shellID":"example-shell","status":"running","truncated":false}}
    }});
    let outcome = |version: &str, reviewed: bool, params: &Value| {
        let handshake = Handshake::decode(json!({
            "protocolVersion":1, "agentInfo":{"name":"OpenCode","version":version}
        }))
        .unwrap();
        let source = ToolOutcomeSource::from_initialize(
            if reviewed {
                ToolLaunch::DiscoveredOpenCode
            } else {
                ToolLaunch::Unavailable
            },
            &handshake,
        );
        reported_tool_outcome(source, params, "owned", "connection")
    };
    let expected = json!({"kind":"toolResultUnconfirmed","background":true,"connectionId":"connection",
        "sessionId":"owned","toolCallId":"command"});
    for version in ["2.2.7", "2.4.3", "2.5.1", "2.7.0"] {
        assert_eq!(outcome(version, true, &raw).as_ref(), Some(&expected));
        let mut explicit = raw.clone();
        explicit["update"]["kind"] = json!("execute");
        assert_eq!(outcome(version, true, &explicit).as_ref(), Some(&expected));
        explicit["update"]["kind"] = Value::Null;
        assert_eq!(outcome(version, true, &explicit).as_ref(), Some(&expected));
        assert!(outcome(version, false, &raw).is_none());
    }
    assert!(outcome("2.4.4", true, &raw).is_none());
    for source in [ToolOutcomeSource::Kilo, ToolOutcomeSource::Devin] {
        assert!(reported_tool_outcome(source, &raw, "owned", "connection").is_none());
    }
    for (path, value) in [
        ("/sessionId", json!("other")),
        ("/update/toolCallId", json!("")),
        ("/update/sessionUpdate", json!("tool_call")),
        ("/update/status", json!("failed")),
        ("/update/rawOutput/metadata/status", json!("completed")),
        ("/update/rawOutput/metadata/shellID", json!(false)),
        ("/update/rawOutput/metadata/shellID", json!(" ")),
        (
            "/update/rawOutput/metadata/shellID",
            json!("invalid\nshell"),
        ),
        (
            "/update/rawOutput",
            json!({"text":"running", "shellID":"shell"}),
        ),
    ] {
        let mut other = raw.clone();
        *other.pointer_mut(path).unwrap() = value;
        assert!(outcome("2.4.3", true, &other).is_none(), "{path}");
    }
    let mut unrelated = raw.clone();
    unrelated["update"]["kind"] = json!("edit");
    assert!(outcome("2.4.3", true, &unrelated).is_none());
}
