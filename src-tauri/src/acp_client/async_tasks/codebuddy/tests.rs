use super::{stop, stop_status};
use crate::acp_client::{
    async_tasks::{Completion, Protocol, Tasks},
    lifecycle::ConnectionLife,
    tool_activity::ToolActivity,
};
use serde_json::{Value, json};

const SESSION: &str = "session";
const TERMINAL: &str = "term_1_09437ca0";
const OTHER_TERMINAL: &str = "term_2_8ea0a511";

fn fixture() -> (Tasks, ToolActivity) {
    let life = ConnectionLife::new();
    life.ready().unwrap();
    (
        Tasks::new(
            Protocol::CodeBuddy,
            "connection".into(),
            SESSION.into(),
            life.clone(),
        ),
        ToolActivity::new(life),
    )
}

fn call() -> Value {
    json!({"sessionId":SESSION,"update":{"sessionUpdate":"tool_call","toolCallId":"call-1"}})
}

fn background_result() -> Value {
    json!({"sessionId":SESSION,"update":{
        "sessionUpdate":"tool_call_update","toolCallId":"call-1","status":"completed",
        "_meta":{"codebuddy.ai/toolName":"Bash"},
        "content":[{"type":"terminal","terminalId":TERMINAL}],
        "rawOutput":{"type":"text","text":concat!(
            "Status: Running in background with task_id: WytbMJ\n",
            "Reason: Launched directly in background (run_in_background=true).\n",
            "To stop this command when TaskStop is deferred, first call ToolSearch.")}
    }})
}

fn exit(session: &str, terminal: &str, code: Value, signal: Value, reason: &str) -> Value {
    json!({"sessionId":session,"update":{
        "sessionUpdate":"terminal_update","terminalId":terminal,
        "exitStatus":{"exitCode":code,"signal":signal},
        "_meta":{"codebuddy.ai":{"end":{"reason":reason}}}
    }})
}

#[test]
fn codebuddy_background_control_requires_the_original_live_bash_call_and_typed_terminal() {
    let (mut tasks, mut tools) = fixture();
    tools.begin_live();
    tools.observe(&call());
    assert!(tasks.observe_update(&background_result(), &tools).is_none());
    tools.observe(&background_result());

    tools.start_prompt(1);
    assert!(tasks.observe_update(&background_result(), &tools).is_none());
    tools.observe(&call());
    let mut other_session = background_result();
    other_session["sessionId"] = json!("other");
    assert!(tasks.observe_update(&other_session, &tools).is_none());
    let mut no_terminal = background_result();
    no_terminal["update"]["content"] = json!([]);
    assert!(tasks.observe_update(&no_terminal, &tools).is_none());
    let mut plain = background_result();
    plain["update"]["rawOutput"]["text"] =
        json!("Status: Running in background with task_id: WytbMJ");
    assert!(tasks.observe_update(&plain, &tools).is_none());

    let event = tasks.observe_update(&background_result(), &tools).unwrap();
    assert_eq!(event["tasks"][0]["asyncTaskId"], TERMINAL);
    assert_eq!(event["tasks"][0]["toolCallId"], "call-1");
    assert_eq!(event["tasks"][0]["state"], "running");
    assert_eq!(event["tasks"][0]["canStop"], true);
}

#[test]
fn codebuddy_ack_is_separate_from_the_original_terminal_exit() {
    let (mut tasks, mut tools) = fixture();
    tools.start_prompt(1);
    tools.observe(&call());
    tasks.observe_update(&background_result(), &tools).unwrap();
    tools.observe(&background_result());
    tools.finish_prompt(1, false);

    let request = stop(SESSION, TERMINAL).unwrap();
    assert_eq!(
        request.method(),
        "_codebuddy.ai/session/cancelBackgroundTask"
    );
    assert_eq!(
        request.params(),
        &json!({"sessionId":SESSION,"terminalId":TERMINAL})
    );
    assert_eq!(
        stop_status(
            TERMINAL,
            Some(&json!({"outcome":"cancelled","terminalId":OTHER_TERMINAL}))
        ),
        "unknown"
    );
    assert_eq!(
        stop_status(
            TERMINAL,
            Some(&json!({"outcome":"already_exited","terminalId":TERMINAL}))
        ),
        "unknown"
    );
    let ack = tasks
        .complete(Completion {
            task_id: TERMINAL.to_owned(),
            result: Ok(json!({"outcome":"cancelled","terminalId":TERMINAL})),
        })
        .unwrap();
    assert_eq!(ack["tasks"][0]["stopRequest"], "accepted");
    assert_eq!(ack["tasks"][0]["state"], "running");
    assert!(tasks.busy());

    for (session, terminal) in [("other", TERMINAL), (SESSION, OTHER_TERMINAL)] {
        let other_exit = exit(
            session,
            terminal,
            Value::Null,
            json!("SIGTERM"),
            "cancelled-by-user",
        );
        assert!(tasks.observe_update(&other_exit, &tools).is_none());
    }
    let original_exit = exit(
        SESSION,
        TERMINAL,
        Value::Null,
        json!("SIGTERM"),
        "cancelled-by-user",
    );
    let event = tasks.observe_update(&original_exit, &tools).unwrap();
    assert_eq!(event["tasks"][0]["state"], "stopped");
    assert!(!tasks.busy());
}

#[test]
fn codebuddy_terminal_exit_before_background_result_stays_terminal() {
    let (mut tasks, mut tools) = fixture();
    tools.start_prompt(1);
    tools.observe(&call());
    let early = exit(SESSION, TERMINAL, json!(0), Value::Null, "exited");
    assert!(tasks.observe_update(&early, &tools).is_none());
    assert!(!tasks.busy());
    let event = tasks.observe_update(&background_result(), &tools).unwrap();
    assert_eq!(event["tasks"][0]["state"], "completed");
    assert_eq!(event["tasks"][0]["canStop"], false);

    let late = exit(
        SESSION,
        TERMINAL,
        Value::Null,
        json!("SIGTERM"),
        "cancelled-by-user",
    );
    assert!(tasks.observe_update(&late, &tools).is_none());
    assert!(!tasks.busy());
}

#[test]
fn codebuddy_does_not_inherit_an_unassociated_exit_from_a_previous_prompt() {
    let (mut tasks, mut tools) = fixture();
    tools.start_prompt(1);
    tools.observe(&call());
    let previous_exit = exit(SESSION, TERMINAL, json!(0), Value::Null, "exited");
    assert!(tasks.observe_update(&previous_exit, &tools).is_none());
    tools.observe(&background_result());
    tools.finish_prompt(1, false);

    tools.start_prompt(2);
    tools.observe(&call());
    let event = tasks.observe_update(&background_result(), &tools).unwrap();
    assert_eq!(event["tasks"][0]["state"], "running");
    assert_eq!(event["tasks"][0]["canStop"], true);
}
