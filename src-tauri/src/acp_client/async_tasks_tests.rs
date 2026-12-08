use super::*;
use std::sync::atomic::Ordering;
fn fixture() -> (Tasks, Arc<ConnectionLife>) {
    let life = ConnectionLife::new();
    life.ready().unwrap();
    (
        Tasks::new(
            Protocol::Air,
            "connection".into(),
            "session".into(),
            life.clone(),
        ),
        life,
    )
}
fn spawn(id: &str) -> Value {
    json!({"sessionId":"session","update":{"sessionUpdate":"async_task_spawned","asyncTaskId":id,"name":"Original task","taskType":"shell","canStop":true,"toolCallId":"tool"}})
}
fn end(id: &str, state: &str) -> Value {
    json!({"sessionId":"session","update":{"sessionUpdate":"async_task_state_update","asyncTaskId":id,"state":state,"toolCallId":"tool"}})
}

#[test]
fn grok_async_task_requires_a_prompt_even_when_restore_observes_live_tools() {
    let life = ConnectionLife::new();
    life.ready().unwrap();
    let mut tasks = Tasks::new(
        Protocol::Grok,
        "connection".into(),
        "session".into(),
        life.clone(),
    );
    let mut tools = super::super::tool_activity::ToolActivity::new(life);
    let tool =
        json!({"sessionId":"session","update":{"sessionUpdate":"tool_call","toolCallId":"task"}});
    let backgrounded = UntypedMessage::new("_x.ai/task_backgrounded", json!({
        "sessionId":"session","update":{"sessionUpdate":"task_backgrounded","task_id":"task","tool_call_id":"task"}
    })).unwrap();

    tools.begin_live();
    tools.observe(&tool);
    assert!(tools.busy());
    assert!(tasks.observe_grok(&backgrounded, &tools).is_none());
    tools.observe(&json!({"sessionId":"session","update":{
        "sessionUpdate":"tool_call_update","toolCallId":"task","status":"completed"
    }}));

    tools.start_prompt(17);
    tools.observe(&tool);
    let replay = UntypedMessage::new("_x.ai/session/update", backgrounded.params()).unwrap();
    assert!(tasks.observe_grok(&replay, &tools).is_none());
    assert_eq!(
        tasks.observe_grok(&backgrounded, &tools).unwrap()["tasks"][0]["state"],
        "running"
    );
    tools.finish_prompt(17, false);
    assert!(tasks.observe_grok(&backgrounded, &tools).is_none());
    let terminal = |exit_code| {
        UntypedMessage::new("_x.ai/task_completed", json!({
        "sessionId":"session","update":{"sessionUpdate":"task_completed","task_snapshot":{
            "task_id":"task","owner_session_id":"session","kind":"bash","completed":true,"is_backgrounded":true,
            "explicitly_killed":true,"exit_code":exit_code,"signal":null
        }}
    })).unwrap()
    };
    let unknown = tasks.observe_grok(&terminal(Value::Null), &tools).unwrap();
    assert_eq!(unknown["tasks"][0]["state"], "unknown");
    assert_eq!(unknown["tasks"][0]["canStop"], false);
    assert!(tasks.busy());
    assert_eq!(
        tasks.observe_grok(&terminal(json!(0)), &tools).unwrap()["tasks"][0]["state"],
        "completed"
    );
    assert!(!tasks.busy());
}

#[test]
fn async_task_terminal_before_spawn_cannot_reappear_running() {
    let (mut tasks, life) = fixture();
    tasks.observe(&end("a", "completed"));
    tasks.observe(&spawn("a"));
    assert_eq!(tasks.event()["tasks"][0]["state"], "completed");
    assert_eq!(tasks.event()["tasks"][0]["canStop"], false);
    assert!(!tasks.busy());
    assert_eq!(life.work.load(Ordering::SeqCst), 0);
}
#[test]
fn async_task_reused_terminal_id_is_not_a_new_controllable_execution() {
    let (mut tasks, life) = fixture();
    tasks.observe(&spawn("a"));
    tasks.observe(&end("a", "stopped"));
    let mut reused = spawn("a");
    reused["update"]["toolCallId"] = json!("different-tool");
    tasks.observe(&reused);
    assert!(!tasks.event()["tasks"][0]["canStop"].as_bool().unwrap());
    assert!(tasks.busy(), "ambiguous new work cannot be reported idle");
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
}
#[test]
fn async_task_capability_gate_is_exact_and_retains_raw_only_for_other_profiles() {
    for air in [
        json!({"version":2,"capabilities":["asyncTasks"]}),
        json!({"version":1,"capabilities":["sessionFailure"]}),
        json!({"version":1,"capabilities":["asyncTasks",null]}),
        Value::Null,
    ] {
        assert!(!supported(&json!({"_meta":{"jetbrains":{"air":air}}})));
    }
    assert!(supported(
        &json!({"_meta":{"jetbrains":{"air":{"version":1,"capabilities":["asyncTasks"]}}}})
    ));
    let (mut tasks, _) = fixture();
    tasks.protocol = Protocol::Unavailable;
    assert!(tasks.observe(&spawn("a")).is_none());
    assert!(!tasks.busy());
}
#[test]
fn async_task_bad_owner_and_malformed_data_never_grant_control() {
    let (mut tasks, _) = fixture();
    let mut v = spawn("a");
    v["sessionId"] = json!("other");
    assert!(tasks.observe(&v).is_none());
    for (key, value) in [
        ("asyncTaskId", json!(42)),
        ("name", json!(null)),
        ("canStop", json!("true")),
        ("toolCallId", json!([])),
    ] {
        let mut v = spawn("a");
        v["update"][key] = value;
        assert!(tasks.observe(&v).is_none());
    }
    assert_eq!(tasks.event()["tasks"], json!([]));
    tasks.observe(&spawn("a"));
    let mut v = end("a", "stopped");
    v["update"]["toolCallId"] = json!("other");
    tasks.observe(&v);
    assert!(tasks.busy());
}
#[test]
fn async_task_terminal_is_first_wins_and_ack_never_rewrites_it() {
    let (mut tasks, life) = fixture();
    tasks.observe(&spawn("a"));
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
    tasks.complete(Completion {
        task_id: "a".into(),
        result: Ok(json!({"stopped":true})),
    });
    assert_eq!(tasks.event()["tasks"][0]["stopRequest"], "accepted");
    assert!(tasks.busy());
    tasks.observe(&end("a", "completed"));
    tasks.observe(&end("a", "stopped"));
    assert_eq!(tasks.event()["tasks"][0]["state"], "completed");
    assert_eq!(life.work.load(Ordering::SeqCst), 0);
}
#[test]
fn async_task_bounded_retirement_never_turns_untracked_work_idle() {
    let (mut tasks, life) = fixture();
    for i in 0..LIMIT {
        tasks.observe(&end(&format!("early-{i}"), "completed"));
    }
    assert!(!tasks.busy());
    tasks.observe(&spawn("untracked"));
    assert!(tasks.busy());
    assert_eq!(tasks.event()["overflow"], true);
    assert_eq!(tasks.tasks.len() + tasks.early.len(), LIMIT);
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
}
#[test]
fn async_task_unknown_early_state_is_visible_and_holds_work() {
    let (mut tasks, life) = fixture();
    tasks.observe(&end("early", "future"));
    assert_eq!(tasks.event()["overflow"], true);
    assert!(tasks.busy());
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
    tasks.observe(&spawn("early"));
    assert_eq!(tasks.event()["tasks"][0]["state"], "unknown");
    assert_eq!(tasks.event()["tasks"][0]["canStop"], false);
}
#[test]
fn async_task_early_unknown_accepts_same_owner_first_terminal() {
    for state in ["completed", "stopped"] {
        let (mut tasks, life) = fixture();
        tasks.observe(&end("early", "future"));
        assert!(tasks.busy());
        tasks.observe(&end("early", state));
        assert!(!tasks.busy(), "same owner terminal must settle {state}");
        assert_eq!(life.work.load(Ordering::SeqCst), 0);
        tasks.observe(&spawn("early"));
        assert_eq!(tasks.event()["tasks"][0]["state"], state);
        assert_eq!(tasks.event()["tasks"][0]["canStop"], false);
    }
}
#[test]
fn async_task_early_conflicting_owner_cannot_release_unknown_work() {
    let (mut tasks, life) = fixture();
    tasks.observe(&end("early", "future"));
    let mut other = end("early", "completed");
    other["update"]["toolCallId"] = json!("other-tool");
    tasks.observe(&other);
    tasks.observe(&end("early", "completed"));
    tasks.observe(&spawn("early"));
    assert!(tasks.busy(), "a reused ID leaves another owner unresolved");
    assert_eq!(tasks.event()["overflow"], true);
    assert_eq!(tasks.event()["tasks"][0]["canStop"], false);
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
}
#[test]
fn async_task_early_terminal_never_settles_another_tool() {
    let (mut tasks, life) = fixture();
    tasks.observe(&end("a", "stopped"));
    let mut other_tool = spawn("a");
    other_tool["update"]["toolCallId"] = json!("other-tool");
    let event = tasks.observe(&other_tool).unwrap();
    assert_eq!(event["tasks"][0]["toolCallId"], "other-tool");
    assert_eq!(event["tasks"][0]["state"], "unknown");
    assert_eq!(event["tasks"][0]["canStop"], false);
    assert!(tasks.busy());
    assert_eq!(life.work.load(Ordering::SeqCst), 1);

    let mut unowned = end("a", "stopped");
    unowned["update"]
        .as_object_mut()
        .unwrap()
        .remove("toolCallId");
    assert!(tasks.observe(&unowned).is_none());
    assert_eq!(tasks.event()["tasks"][0]["state"], "unknown");
    let mut owned = end("a", "completed");
    owned["update"]["toolCallId"] = json!("other-tool");
    assert_eq!(
        tasks.observe(&owned).unwrap()["tasks"][0]["state"],
        "completed"
    );
    assert!(
        tasks.busy(),
        "the old owner's work still has ambiguous attribution"
    );
}

#[test]
fn async_task_accepted_stop_without_terminal_is_bounded() {
    let (mut tasks, life) = fixture();
    tasks.observe(&spawn("a"));
    tasks.observe(&spawn("b"));
    let (tx, rx) = oneshot::channel();
    let task = tasks.tasks.get_mut("a").unwrap();
    let now = tokio::time::Instant::now();
    let reply_deadline = now + STOP_REPLY_TIMEOUT;
    let terminal_deadline = now + STOP_TERMINAL_TIMEOUT;
    task.stop = "requested";
    task.reply = Some(tx);
    task.reply_deadline = Some(reply_deadline);
    task.terminal_deadline = Some(terminal_deadline);
    assert_eq!(tasks.deadline(), Some(reply_deadline));

    tasks.complete(Completion {
        task_id: "a".into(),
        result: Ok(json!({"stopped":true})),
    });
    assert_eq!(rx.blocking_recv().unwrap().unwrap()["status"], "accepted");
    assert_eq!(tasks.deadline(), Some(terminal_deadline));
    assert_eq!(tasks.event()["tasks"][0]["state"], "running");
    assert_eq!(tasks.event()["tasks"][0]["stopRequest"], "accepted");

    let mut unrelated = end("a", "stopped");
    unrelated["update"]["toolCallId"] = json!("other-tool");
    assert!(tasks.observe(&unrelated).is_none());
    assert_eq!(tasks.deadline(), Some(terminal_deadline));

    tasks.tasks.get_mut("a").unwrap().terminal_deadline = Some(now - Duration::from_secs(1));
    let expired = tasks.expire();
    assert_eq!(expired["tasks"][0]["state"], "running");
    assert_eq!(expired["tasks"][0]["stopRequest"], "unknown");
    assert_eq!(tasks.deadline(), None);
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
    assert!(
        tasks
            .complete(Completion {
                task_id: "a".into(),
                result: Ok(json!({"stopped":false})),
            })
            .is_none()
    );

    tasks.observe(&end("a", "stopped"));
    assert_eq!(tasks.event()["tasks"][0]["state"], "stopped");
    assert_eq!(tasks.event()["tasks"][1]["stopRequest"], "idle");
    assert_eq!(tasks.event()["tasks"][1]["state"], "running");
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
    tasks.observe(&end("b", "completed"));
    assert_eq!(life.work.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn async_task_timeout_keeps_work_and_late_ack_has_no_terminal_authority() {
    let (mut tasks, life) = fixture();
    tasks.observe(&spawn("a"));
    let (tx, rx) = oneshot::channel();
    let task = tasks.tasks.get_mut("a").unwrap();
    task.stop = "requested";
    task.reply = Some(tx);
    let now = tokio::time::Instant::now();
    task.reply_deadline = Some(now - Duration::from_secs(1));
    task.terminal_deadline = Some(now + STOP_TERMINAL_TIMEOUT);
    tasks.expire();
    assert_eq!(rx.await.unwrap().unwrap()["status"], "unknown");
    assert_eq!(life.work.load(Ordering::SeqCst), 1);
    tasks.complete(Completion {
        task_id: "a".into(),
        result: Ok(json!({"stopped":false})),
    });
    assert_eq!(tasks.event()["tasks"][0]["state"], "running");
    assert_eq!(tasks.event()["tasks"][0]["stopRequest"], "rejected");
    assert_eq!(tasks.deadline(), None);
}
