use super::*;

const CWD: &str = "/sample/work";
const STORE: &str = "/sample/codex-app-server/sessions";
const THREAD_ID: &str = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
#[cfg(unix)]
const OTHER_ID: &str = "11111111-2222-3333-4444-555555555555";
const MODEL: &str = "gpt-6-astra";
const EFFORT: &str = "ultra";
const TITLE: &str = "New conversation";
#[cfg(unix)]
const TURN: &str = "99999999-aaaa-7bbb-8ccc-dddddddddddd";
#[cfg(unix)]
const PROMPT: &str = "Reply OK without tools.";

fn identity() -> AccountIdentity {
    AccountIdentity {
        user_id: "same-user".into(),
        workspace_id: "same-workspace".into(),
    }
}

#[cfg(unix)]
fn root() -> &'static Path {
    Path::new(STORE)
}

#[cfg(unix)]
fn path() -> PathBuf {
    root().join(format!(
        "2026/11/22/rollout-2026-11-22T10-00-00-{THREAD_ID}.jsonl"
    ))
}

fn requests(exchange: &mut Exchange) -> Vec<Value> {
    let mut output = vec![];
    exchange.write(&mut output).unwrap();
    output
        .split(|b| *b == b'\n')
        .filter(|line| !line.is_empty())
        .map(|line| serde_json::from_slice(line).unwrap())
        .collect()
}

fn inject(exchange: &mut Exchange, value: Value) -> Result<()> {
    let mut frame = serde_json::to_vec(&value).unwrap();
    frame.push(b'\n');
    exchange.received(&mut frame)?;
    assert!(frame.is_empty());
    Ok(())
}

fn respond(exchange: &mut Exchange, step: Step, result: Value) -> Result<()> {
    inject(exchange, json!({"id":step as u64,"result":result}))
}

fn accounts(login: &str, workspace: &str) -> Value {
    json!({"activeSessionId":login,"sessions":[{
        "sessionId":login,"isActive":true,"userId":"same-user",
        "selectedWorkspaceAccountId":workspace,"workspaces":[{"accountId":workspace}]
    }]})
}

fn initialized(exchange: &mut Exchange) {
    let first = requests(exchange);
    assert_eq!(first[0]["method"], "initialize");
    assert_eq!(first[0]["params"]["capabilities"]["experimentalApi"], true);
    respond(
        exchange,
        Step::Initialize,
        json!({"userAgent":"official test"}),
    )
    .unwrap();
    let messages = requests(exchange);
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[0]["method"], "initialized");
    assert_eq!(messages[1]["method"], "accountSession/list");
    assert_eq!(
        messages[1]["params"],
        json!({"refreshWorkspaceMetadata":false})
    );
}

#[cfg(unix)]
fn open(exchange: &mut Exchange) -> Value {
    initialized(exchange);
    respond(
        exchange,
        Step::Accounts,
        accounts("other-login", "same-workspace"),
    )
    .unwrap();
    let messages = requests(exchange);
    assert_eq!(messages.len(), 1);
    messages.into_iter().next().unwrap()
}

#[cfg(unix)]
fn thread(id: &str, rollout: Option<&Path>, title: Option<&str>) -> Value {
    json!({
        "id":id,"sessionId":id,"cwd":CWD,"ephemeral":false,"path":rollout,
        "name":title,"turns":[],
    })
}

#[cfg(unix)]
fn official_open(thread: Value, reasoning_effort: Option<&str>) -> Value {
    json!({
        "thread":thread,"model":MODEL,"modelProvider":"openai","cwd":CWD,
        "runtimeWorkspaceRoots":[CWD],"reasoningEffort":reasoning_effort,
        "approvalPolicy":"on-request","approvalsReviewer":"user",
        "sandbox":{"type":"readOnly","networkAccess":false},
    })
}

#[cfg(unix)]
fn verify_account(exchange: &mut Exchange, login: &str) {
    let messages = requests(exchange);
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["method"], "accountSession/list");
    respond(
        exchange,
        Step::VerifyAccount,
        accounts(login, "same-workspace"),
    )
    .unwrap();
    assert!(exchange.done());
}

#[cfg(unix)]
fn turn(id: &str, status: &str, items: Vec<Value>) -> Value {
    json!({"id":id,"rootTurnId":id,"status":status,"items":items,"itemsView":"full","error":null})
}

#[cfg(unix)]
fn user_text() -> Value {
    json!({"type":"userMessage","id":"input-item","content":[{"type":"text","text":PROMPT,"text_elements":[]}]})
}

#[cfg(unix)]
fn applied_text_settings() -> Value {
    json!({"method":"thread/settings/updated","params":{
        "threadId":THREAD_ID,
        "threadSettings":{
            "cwd":CWD,"model":MODEL,"modelProvider":"openai","effort":EFFORT,
            "disabledPluginIds":[],"environments":[],"approvalPolicy":"on-request",
            "approvalsReviewer":"user","sandboxPolicy":{"type":"readOnly","networkAccess":false},
            "activePermissionProfile":null,"serviceTier":null,
        }
    }})
}

#[cfg(unix)]
fn final_text() -> Value {
    json!({"type":"agentMessage","id":"output-item","phase":"final_answer","text":"OK"})
}

#[cfg(unix)]
fn workspace_routing_ready() -> Value {
    json!({"method":"account/updated","params":{
        "authMode":"chatgpt","planType":null,"reason":"workspaceRoutingReady",
    }})
}

#[cfg(unix)]
fn short(approval: impl FnOnce(&Receipt) -> Result<()> + Send + 'static) -> Exchange {
    Exchange::short_text(
        CWD,
        MODEL,
        EFFORT,
        THREAD_ID,
        &identity().fingerprint(),
        root(),
        PROMPT,
        approval,
    )
    .unwrap()
}

#[cfg(unix)]
fn request_history(exchange: &mut Exchange) {
    let loaded = open(exchange);
    assert_eq!(loaded["method"], "thread/resume");
    assert_eq!(loaded["params"]["threadId"], THREAD_ID);
    respond(
        exchange,
        Step::Open,
        official_open(thread(THREAD_ID, Some(&path()), Some(TITLE)), Some(EFFORT)),
    )
    .unwrap();
    let requests = requests(exchange);
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0]["method"], "thread/turns/list");
    assert_eq!(
        requests[0]["params"],
        json!({"threadId":THREAD_ID,"limit":2,"itemsView":"full"})
    );
}

#[cfg(unix)]
fn verify_before_dispatch(exchange: &mut Exchange) -> Result<()> {
    request_history(exchange);
    respond(
        exchange,
        Step::ReadTextHistory,
        json!({"data":[],"nextCursor":null}),
    )
    .unwrap();
    let before = requests(exchange);
    assert_eq!(before.len(), 1);
    assert_eq!(before[0]["method"], "accountSession/list");
    assert!(!exchange.may_have_dispatched());
    respond(
        exchange,
        Step::VerifyAccount,
        accounts("login-2", "same-workspace"),
    )
}

#[cfg(unix)]
#[test]
fn short_text_dispatches_once_only_after_owner_approval_and_repeats_the_account_check() {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    let approvals = Arc::new(AtomicUsize::new(0));
    let counter = approvals.clone();
    let mut exchange = short(move |receipt| {
        assert_eq!(receipt.thread_id, THREAD_ID);
        assert_eq!(receipt.account_sha256, identity().fingerprint());
        assert_eq!(receipt.path.as_ref(), Some(&path()));
        assert_eq!(receipt.model, MODEL);
        assert_eq!(receipt.effort, EFFORT);
        counter.fetch_add(1, Ordering::SeqCst);
        Ok(())
    });
    assert_eq!(approvals.load(Ordering::SeqCst), 0);
    verify_before_dispatch(&mut exchange).unwrap();
    assert_eq!(approvals.load(Ordering::SeqCst), 1);
    assert!(!exchange.may_have_dispatched());
    let batch = requests(&mut exchange);
    assert_eq!(batch.len(), 1);
    assert_eq!(batch[0]["method"], "turn/start");
    assert_eq!(
        batch[0]["params"],
        json!({"threadId":THREAD_ID,"input":[{"type":"text","text":PROMPT,"text_elements":[]}],"environments":[]})
    );
    assert!(exchange.may_have_dispatched());
    assert!(requests(&mut exchange).is_empty());
    // Official 0.171.0 publishes the new empty environments before the RPC ACK.
    inject(&mut exchange, applied_text_settings()).unwrap();
    inject(&mut exchange, workspace_routing_ready()).unwrap();
    assert!(requests(&mut exchange).is_empty());
    inject(&mut exchange, json!({"method":"turn/moderationMetadata","params":{"threadId":THREAD_ID,"turnId":TURN,"metadata":{"presentation":"inline"}}})).unwrap();
    inject(&mut exchange, json!({"method":"model/safetyBuffering/updated","params":{"threadId":THREAD_ID,"turnId":TURN,"model":MODEL,"reasons":[],"useCases":[],"showBufferingUi":true,"fasterModel":"other"}})).unwrap();
    assert!(!exchange.done());
    assert!(requests(&mut exchange).is_empty());
    inject(&mut exchange, json!({"method":"warning","params":{"threadId":THREAD_ID,"message":"Fixture host unavailable"}})).unwrap();
    let status = json!({"method":"thread/status/changed","params":{"threadId":THREAD_ID,"status":{"type":"active","activeFlags":[]},"future":[1,null]}});
    inject(&mut exchange, status.clone()).unwrap();
    inject(&mut exchange, json!({"method":"turn/started","params":{"threadId":THREAD_ID,"turn":turn(TURN,"inProgress",vec![])}})).unwrap();
    let reasoning = json!({"method":"item/reasoning/summaryTextDelta","params":{
        "threadId":THREAD_ID,"turnId":TURN,"itemId":"reasoning-item","delta":"fixture reasoning","extension":{"future":[1,null,3]}
    }});
    inject(&mut exchange, reasoning.clone()).unwrap();
    inject(&mut exchange, json!({"method":"item/completed","params":{"threadId":THREAD_ID,"turnId":TURN,"item":final_text()}})).unwrap();
    inject(&mut exchange, json!({"method":"thread/readState/changed","params":{"threadId":THREAD_ID,"readState":{"revision":"opaque","firstUnread":{"type":"turn","turnId":OTHER_ID}}}})).unwrap();
    // Real terminal notification can be observed ahead of the RPC acknowledgement.
    inject(&mut exchange, json!({"method":"turn/completed","params":{"threadId":THREAD_ID,"turn":turn(TURN,"completed",vec![user_text(),final_text()])}})).unwrap();
    assert!(!exchange.done());
    respond(
        &mut exchange,
        Step::SendText,
        json!({"turn":turn(TURN,"inProgress",vec![])}),
    )
    .unwrap();
    let mut usage = json!({"method":"thread/tokenUsage/updated","params":{
        "threadId":THREAD_ID,"turnId":TURN,"tokenUsage":{"inputTokens":12},"future":{"exact":true}
    }});
    let safe_usage = usage.clone();
    usage["params"]["future"]["authorization"] = json!("private-credential-canary");
    usage["params"]["future"]["diagnostics"] = json!({"errorMessage":"private-diagnostic-canary"});
    inject(&mut exchange, usage).unwrap();
    // Readiness in the completion batch cannot replace the final identity read.
    inject(&mut exchange, workspace_routing_ready()).unwrap();
    assert!(!exchange.done());
    let after = requests(&mut exchange);
    assert_eq!(after.len(), 1);
    assert_eq!(after[0]["method"], "accountSession/list");
    respond(
        &mut exchange,
        Step::VerifyTextAccount,
        accounts("verified-login", "same-workspace"),
    )
    .unwrap();
    let result = exchange.finish_turn(&[]).unwrap();
    let notices = &result.session.source_events;
    assert_eq!(
        notices
            .iter()
            .map(|notice| notice["method"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
            "turn/moderationMetadata",
            "model/safetyBuffering/updated",
            "thread/status/changed",
            "turn/started",
            "item/reasoning/summaryTextDelta",
            "item/completed",
            "thread/readState/changed",
            "turn/completed",
            "thread/tokenUsage/updated",
        ]
    );
    assert_eq!(notices[2], status);
    assert_eq!(notices[4], reasoning);
    assert_eq!(notices.last(), Some(&safe_usage));
    assert_eq!(
        (
            result.session.thread_id.as_str(),
            result.turn_id.as_str(),
            result.text.as_str()
        ),
        (THREAD_ID, TURN, "OK")
    );
}

#[cfg(unix)]
#[test]
fn official_cold_start_prefix_reaches_the_exact_user_item() {
    let mut exchange = short(|_| Ok(()));
    verify_before_dispatch(&mut exchange).unwrap();
    assert_eq!(requests(&mut exchange).len(), 1);
    inject(&mut exchange, applied_text_settings()).unwrap();
    inject(&mut exchange, json!({"method":"warning","params":{"threadId":THREAD_ID,"message":"Fixture host unavailable"}})).unwrap();
    let mut started = turn(TURN, "inProgress", vec![]);
    started["itemsView"] = json!("notLoaded");
    respond(&mut exchange, Step::SendText, json!({"turn":started})).unwrap();
    inject(&mut exchange, json!({"method":"thread/status/changed","params":{"threadId":THREAD_ID,"status":{"type":"active","activeFlags":[]}}})).unwrap();
    inject(
        &mut exchange,
        json!({"method":"turn/started","params":{"threadId":THREAD_ID,"turn":started}}),
    )
    .unwrap();
    for method in ["item/started", "item/completed"] {
        inject(&mut exchange, json!({"method":method,"params":{"threadId":THREAD_ID,"turnId":TURN,"item":user_text()}})).unwrap();
    }
    assert!(!exchange.done());
    assert!(requests(&mut exchange).is_empty());
}

#[cfg(unix)]
#[test]
fn applied_text_settings_cannot_change_the_verified_scope() {
    for (path, changed) in [
        ("/params/threadId", json!(TURN)),
        ("/params/threadSettings/cwd", json!("/other")),
        ("/params/threadSettings/model", json!("other")),
        ("/params/threadSettings/effort", json!("high")),
        ("/params/threadSettings/environments", json!([{}])),
        (
            "/params/threadSettings/sandboxPolicy/networkAccess",
            json!(true),
        ),
    ] {
        let mut exchange = short(|_| Ok(()));
        verify_before_dispatch(&mut exchange).unwrap();
        assert_eq!(requests(&mut exchange).len(), 1);
        let mut updated = applied_text_settings();
        *updated.pointer_mut(path).unwrap() = changed;
        assert!(inject(&mut exchange, updated).is_err());
        assert!(requests(&mut exchange).is_empty());
    }
}

#[cfg(unix)]
#[test]
fn denial_or_preexisting_or_unseen_history_does_not_dispatch() {
    let mut denied = short(|_| Err(Code::InvalidRequest.into()));
    assert!(verify_before_dispatch(&mut denied).is_err());
    assert!(!denied.may_have_dispatched());
    assert!(requests(&mut denied).is_empty());

    for history in [
        json!({"data":[turn(TURN,"completed",vec![])],"nextCursor":null}),
        json!({"data":[],"nextCursor":"unknown-page"}),
        json!({"data":[]}),
    ] {
        let mut exchange = short(|_| panic!("must not request owner approval"));
        request_history(&mut exchange);
        assert!(respond(&mut exchange, Step::ReadTextHistory, history).is_err());
        assert!(!exchange.may_have_dispatched());
        assert!(requests(&mut exchange).is_empty());
    }
}

#[cfg(unix)]
#[test]
fn tool_requests_invalid_frames_and_process_exit_do_not_prove_completion() {
    let tool = json!({"type":"commandExecution","id":"shell"});
    let frames = [
        (
            json!({"id":88,"method":"item/commandExecution/requestApproval","params":{"threadId":THREAD_ID,"turnId":TURN}}),
            "server_request",
        ),
        (
            json!({"method":"item/started","params":{"threadId":THREAD_ID,"turnId":TURN,"item":tool}}),
            "item_event",
        ),
        (
            json!({"method":"thread/status/changed","params":{"threadId":THREAD_ID,"status":{"type":"active","activeFlags":["waitingOnApproval"]}}}),
            "thread_status",
        ),
        (
            json!({"method":"turn/completed","params":{"threadId":OTHER_ID,"turn":turn(TURN,"completed",vec![final_text()])}}),
            "turn_event",
        ),
        (
            json!({"method":"turn/completed","params":{"threadId":THREAD_ID,"turn":turn(TURN,"failed",vec![final_text()])}}),
            "turn_event",
        ),
        (
            json!({"method":"model/rerouted","params":{"threadId":THREAD_ID,"turnId":TURN,"fromModel":MODEL,"toModel":"other"}}),
            "model_rerouted",
        ),
        (
            json!({"method":"model/verification","params":{"threadId":THREAD_ID,"turnId":TURN,"verifications":[]}}),
            "model_verification",
        ),
        (
            json!({"method":"account/updated","params":{"authMode":null,"planType":null}}),
            "account_updated",
        ),
        (
            json!({"method":"account/updated","params":{"authMode":"apikey","planType":null,"reason":"workspaceRoutingReady"}}),
            "account_updated",
        ),
        (
            json!({"method":"account/updated","params":{"authMode":"chatgpt","planType":{},"reason":"workspaceRoutingReady"}}),
            "account_updated",
        ),
        (
            json!({"method":"account/updated","params":{"authMode":"chatgpt","planType":null,"reason":"unknown"}}),
            "account_updated",
        ),
        (
            json!({"method":"thread/tokenUsage/updated","params":{"threadId":OTHER_ID,"turnId":TURN}}),
            "thread_token_usage",
        ),
        (
            json!({"method":"item/agentMessage/delta","params":{"threadId":OTHER_ID,"turnId":TURN,"itemId":"id","delta":"fixture-private"}}),
            "agent_message_delta",
        ),
        (
            json!({"method":"warning","params":{"threadId":null,"message":"fixture-private"}}),
            "warning_notice",
        ),
        (
            json!({"method":"turn/moderationMetadata","params":{"threadId":OTHER_ID,"turnId":TURN,"metadata":{}}}),
            "turn_moderation_metadata",
        ),
        (
            json!({"method":"turn/moderationMetadata","params":{"threadId":THREAD_ID,"turnId":TURN}}),
            "turn_moderation_metadata",
        ),
        (
            json!({"method":"model/safetyBuffering/updated","params":{"threadId":THREAD_ID,"turnId":TURN,"model":"other","reasons":[],"useCases":[],"showBufferingUi":true}}),
            "model_safety_buffering",
        ),
        (
            json!({"method":"thread/readState/changed","params":{"threadId":OTHER_ID,"readState":{"revision":"opaque"}}}),
            "thread_read_state",
        ),
        (
            json!({"method":"thread/readState/changed","params":{"threadId":THREAD_ID,"readState":{"revision":"opaque","firstUnread":{"type":"turn","turnId":"invalid"}}}}),
            "thread_read_state",
        ),
        (
            json!({"method":"error","params":{"threadId":THREAD_ID,"turnId":TURN,"willRetry":true,"error":{"message":"fixture-sensitive-detail"}}}),
            "app_server_error_notice",
        ),
        (
            json!({"method":"fixture-unknown-method-with-sensitive-detail","params":{}}),
            "notification",
        ),
    ];
    for (frame, expected_label) in frames {
        let mut exchange = short(|_| Ok(()));
        verify_before_dispatch(&mut exchange).unwrap();
        let _ = requests(&mut exchange);
        assert_eq!(exchange.failed_frame(), None);
        assert!(inject(&mut exchange, frame).is_err());
        assert_eq!(exchange.failed_frame(), Some(expected_label));
        assert!(exchange.may_have_dispatched());
        assert!(exchange.finish_turn(&[]).is_err());
    }

    let mut exchange = short(|_| Ok(()));
    verify_before_dispatch(&mut exchange).unwrap();
    assert!(inject(&mut exchange, json!({"method":"turn/moderationMetadata","params":{"threadId":THREAD_ID,"turnId":TURN,"metadata":{}}})).is_err());
    assert!(!exchange.may_have_dispatched());
    let _ = requests(&mut exchange);
    respond(
        &mut exchange,
        Step::SendText,
        json!({"turn":turn(TURN,"inProgress",vec![])}),
    )
    .unwrap();
    assert!(inject(&mut exchange, json!({"method":"turn/moderationMetadata","params":{"threadId":THREAD_ID,"turnId":OTHER_ID,"metadata":{}}})).is_err());
    assert!(exchange.finish_turn(&[]).is_err());

    let mut exchange = short(|_| Ok(()));
    verify_before_dispatch(&mut exchange).unwrap();
    let _ = requests(&mut exchange);
    respond(
        &mut exchange,
        Step::SendText,
        json!({"turn":turn(TURN,"inProgress",vec![])}),
    )
    .unwrap();
    inject(&mut exchange, json!({"method":"item/completed","params":{"threadId":THREAD_ID,"turnId":TURN,"item":final_text()}})).unwrap();
    assert!(exchange.finish_turn(&[]).is_err());
}

#[cfg(unix)]
#[test]
fn short_text_error_diagnostics_expose_only_typed_same_turn_fields() {
    let mut exchange = short(|_| Ok(()));
    assert!(exchange.process_termination_started_at().is_none());
    verify_before_dispatch(&mut exchange).unwrap();
    let _ = requests(&mut exchange);
    respond(
        &mut exchange,
        Step::SendText,
        json!({"turn":turn(TURN,"inProgress",vec![])}),
    )
    .unwrap();
    let mut first_notice = None;
    for (thread, turn_id, info, expected) in [
        (OTHER_ID, TURN, json!("unauthorized"), None),
        (THREAD_ID, OTHER_ID, json!("rateLimitExceeded"), None),
        (
            THREAD_ID,
            TURN,
            json!({"responseStreamConnectionFailed":{"httpStatusCode":502}}),
            Some(("stream_connection_failed", Some(502), true)),
        ),
        (
            THREAD_ID,
            TURN,
            json!({"responseStreamDisconnected":{"httpStatusCode":null}}),
            Some(("stream_disconnected", None, true)),
        ),
        (
            THREAD_ID,
            TURN,
            json!({"dynamic-sensitive-key":{"httpStatusCode":502}}),
            Some(("unknown", None, true)),
        ),
        (OTHER_ID, TURN, json!("unauthorized"), None),
        (THREAD_ID, OTHER_ID, json!("rateLimitExceeded"), None),
    ] {
        let notice = json!({"method":"error","params":{
            "threadId":thread,"turnId":turn_id,"willRetry":true,
            "error":{"message":"fixture-detail","codexErrorInfo":info,"additionalDetails":"fixture-context"}
        }});
        assert!(inject(&mut exchange, notice).is_err());
        assert_eq!(exchange.failed_frame(), Some("app_server_error_notice"));
        assert_eq!(exchange.failed_error_notice(), expected);
        if expected.is_some() && first_notice.is_none() {
            first_notice = exchange.first_error_notice_at();
            assert!(first_notice.is_some());
        }
        assert_eq!(exchange.first_error_notice_at(), first_notice);
        assert!(requests(&mut exchange).is_empty());
    }
    exchange.process_termination_started();
    let termination = exchange.process_termination_started_at().unwrap();
    assert!(termination >= first_notice.unwrap());
    exchange.process_termination_started();
    assert_eq!(exchange.process_termination_started_at(), Some(termination));
}

#[cfg(unix)]
#[test]
fn cold_reads_only_the_owned_completed_text_turn() {
    let make = || {
        Exchange::resume_text(
            CWD,
            MODEL,
            EFFORT,
            THREAD_ID,
            &identity().fingerprint(),
            root(),
            TURN,
        )
        .unwrap()
    };
    let mut exchange = make();
    request_history(&mut exchange);
    let usage = json!({"method":"thread/tokenUsage/updated","params":{
        "threadId":THREAD_ID,"turnId":TURN,"tokenUsage":{"inputTokens":12},"future":[null,"metadata"]
    }});
    inject(&mut exchange, usage.clone()).unwrap();
    respond(
        &mut exchange,
        Step::ReadTextHistory,
        json!({"data":[turn(TURN,"completed",vec![user_text(),final_text()])],"nextCursor":null}),
    )
    .unwrap();
    verify_account(&mut exchange, "same-account-other-login");
    assert!(!exchange.may_have_dispatched());
    let receipt = exchange.finish(&[]).unwrap();
    assert_eq!(receipt.source_events, [usage]);
    let replay = receipt.replay.unwrap();
    assert_eq!(
        (
            replay.turn_id.as_str(),
            replay.user_text.as_str(),
            replay.assistant_text.as_str()
        ),
        (TURN, PROMPT, "OK")
    );

    for record in [
        turn(OTHER_ID, "completed", vec![user_text(), final_text()]),
        turn(TURN, "inProgress", vec![user_text(), final_text()]),
        turn(
            TURN,
            "completed",
            vec![
                user_text(),
                json!({"type":"webSearch","id":"search"}),
                final_text(),
            ],
        ),
        turn(TURN, "completed", vec![final_text()]),
    ] {
        let mut exchange = make();
        request_history(&mut exchange);
        assert!(
            respond(
                &mut exchange,
                Step::ReadTextHistory,
                json!({"data":[record],"nextCursor":null})
            )
            .is_err()
        );
        assert!(!exchange.may_have_dispatched());
    }
}

#[test]
fn account_only_reads_stable_identity_without_opening_a_thread() {
    let mut exchange = Exchange::account().unwrap();
    initialized(&mut exchange);
    respond(
        &mut exchange,
        Step::Accounts,
        accounts("new-login", "same-workspace"),
    )
    .unwrap();
    assert!(requests(&mut exchange).is_empty());
    assert!(exchange.finish_account(b"").unwrap() == identity());
}

#[cfg(windows)]
#[test]
fn thread_operations_reject_windows_paths_for_the_mac_route() {
    let account = identity();
    let fingerprint = account.fingerprint();
    for (cwd, store) in [
        (CWD, STORE),
        (r"C:\sample\work", r"C:\sample\codex-app-server\sessions"),
    ] {
        let root = Path::new(store);
        let start = Exchange::start(cwd, MODEL, EFFORT, TITLE, &account, root);
        let resume = Exchange::resume(cwd, MODEL, EFFORT, THREAD_ID, &fingerprint, root);
        for result in [start, resume] {
            assert_eq!(result.err().unwrap().code, Code::InvalidRequest);
        }
    }
}

#[cfg(unix)]
#[test]
fn start_rejects_other_workspaces_before_opening_a_thread() {
    let mut exchange = Exchange::start(CWD, MODEL, EFFORT, TITLE, &identity(), root()).unwrap();
    initialized(&mut exchange);
    assert_eq!(
        respond(
            &mut exchange,
            Step::Accounts,
            accounts("new-login", "different-workspace")
        )
        .unwrap_err()
        .code,
        Code::SelectionChanged,
    );
    assert!(requests(&mut exchange).is_empty());
}

#[cfg(unix)]
fn named_start() -> Exchange {
    let mut exchange = Exchange::start(CWD, MODEL, EFFORT, TITLE, &identity(), root()).unwrap();
    let start = open(&mut exchange);
    assert_eq!(start["method"], "thread/start");
    assert_eq!(start["params"]["cwd"], CWD);
    assert_eq!(start["params"]["sandbox"], "read-only");
    assert_eq!(start["params"]["ephemeral"], false);
    assert_eq!(start["params"]["config"]["model_reasoning_effort"], EFFORT);
    assert_eq!(start["params"]["config"]["web_search"], "disabled");
    let first = thread(THREAD_ID, None, None);
    inject(
        &mut exchange,
        json!({"method":"thread/started","params":{"thread":first}}),
    )
    .unwrap();
    respond(
        &mut exchange,
        Step::Open,
        official_open(first, Some(EFFORT)),
    )
    .unwrap();
    let save = requests(&mut exchange);
    assert_eq!(save[0]["method"], "thread/name/set");
    assert_eq!(
        save[0]["params"],
        json!({"threadId":THREAD_ID,"name":TITLE})
    );
    respond(&mut exchange, Step::Persist, json!({})).unwrap();
    let read = requests(&mut exchange);
    assert_eq!(read[0]["method"], "thread/read");
    assert_eq!(
        read[0]["params"],
        json!({"threadId":THREAD_ID,"includeTurns":false})
    );
    exchange
}

#[cfg(unix)]
#[test]
fn new_title_only_persists_the_requested_owned_empty_thread() {
    let mut exchange = named_start();
    inject(
        &mut exchange,
        json!({"method":"thread/name/updated","params":{
            "threadId":THREAD_ID,"threadName":TITLE,
        }}),
    )
    .unwrap();
    let saved = thread(THREAD_ID, Some(&path()), Some(TITLE));
    respond(&mut exchange, Step::ReadPersisted, json!({"thread":saved})).unwrap();
    verify_account(&mut exchange, "new-login");
    let result = exchange.finish(b"").unwrap();
    assert_eq!(result.thread_id, THREAD_ID);
    assert_eq!(result.account_sha256, identity().fingerprint());
    assert_eq!(result.cwd, CWD);
    assert_eq!(result.model, MODEL);
    assert_eq!(result.effort, EFFORT);
    assert_eq!(result.provider, "openai");
    assert_eq!(result.path, Some(path()));
}

#[cfg(unix)]
#[test]
fn persisted_path_must_be_inside_the_dedicated_history() {
    let invalid = [
        Path::new("/old/sessions").join(path().file_name().unwrap()),
        root().join("../old").join(path().file_name().unwrap()),
        root().join("unrelated.jsonl"),
    ];
    for invalid in invalid {
        let mut exchange = named_start();
        let saved = thread(THREAD_ID, Some(&invalid), Some(TITLE));
        assert_eq!(
            respond(&mut exchange, Step::ReadPersisted, json!({"thread":saved}))
                .unwrap_err()
                .code,
            Code::InvalidOutput,
        );
    }
}

#[cfg(unix)]
fn resume() -> Exchange {
    let mut exchange = Exchange::resume(
        CWD,
        MODEL,
        EFFORT,
        THREAD_ID,
        &identity().fingerprint(),
        root(),
    )
    .unwrap();
    let request = open(&mut exchange);
    assert_eq!(request["method"], "thread/resume");
    assert_eq!(
        request["params"],
        json!({
            "threadId":THREAD_ID,"excludeTurns":true,
            "config":{"model_reasoning_effort":EFFORT},
        })
    );
    exchange
}

#[cfg(unix)]
#[test]
fn cold_open_requires_the_saved_effort_in_the_official_resume_response() {
    let mut exchange = resume();
    respond(
        &mut exchange,
        Step::Open,
        official_open(thread(THREAD_ID, Some(&path()), Some(TITLE)), Some(EFFORT)),
    )
    .unwrap();
    inject(
        &mut exchange,
        json!({"method":"thread/goal/cleared","params":{"threadId":THREAD_ID}}),
    )
    .unwrap();
    let list = requests(&mut exchange);
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["method"], "thread/turns/list");
    respond(
        &mut exchange,
        Step::ReadTextHistory,
        json!({"data":[],"nextCursor":null}),
    )
    .unwrap();
    verify_account(&mut exchange, "new-login");
    let receipt = exchange.finish(b"").unwrap();
    assert_eq!(receipt.thread_id, THREAD_ID);
    assert_eq!(receipt.effort, EFFORT);
    assert!(receipt.replay.is_none());
}

#[cfg(unix)]
#[test]
fn cold_open_does_not_report_unproven_history_as_empty() {
    for page in [
        json!({"data":[turn(TURN,"completed",vec![user_text(),final_text()])],"nextCursor":null}),
        json!({"data":[],"nextCursor":"another-page"}),
        json!({"data":[]}),
    ] {
        let mut exchange = resume();
        respond(
            &mut exchange,
            Step::Open,
            official_open(thread(THREAD_ID, Some(&path()), Some(TITLE)), Some(EFFORT)),
        )
        .unwrap();
        let list = requests(&mut exchange);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["method"], "thread/turns/list");
        assert_eq!(
            list[0]["params"],
            json!({"threadId":THREAD_ID,"limit":2,"itemsView":"full"}),
        );
        assert_eq!(
            respond(&mut exchange, Step::ReadTextHistory, page)
                .unwrap_err()
                .code,
            Code::InvalidOutput,
        );
        assert!(requests(&mut exchange).is_empty());
        assert!(!exchange.may_have_dispatched());
        assert!(exchange.finish(b"").is_err());
    }
}

#[cfg(unix)]
#[test]
fn cold_identity_model_and_permissions_fail_closed() {
    let valid = official_open(thread(THREAD_ID, Some(&path()), Some(TITLE)), Some(EFFORT));
    let cases = [
        ("/thread/id", json!(OTHER_ID)),
        ("/thread/sessionId", json!(OTHER_ID)),
        ("/modelProvider", json!("other")),
        ("/reasoningEffort", json!("high")),
        ("/reasoningEffort", Value::Null),
        ("/sandbox/networkAccess", json!(true)),
        ("/sandbox/type", json!("workspaceWrite")),
        ("/runtimeWorkspaceRoots", json!([CWD, "/some/other/root"])),
        ("/approvalsReviewer", json!("autoReview")),
    ];
    for (pointer, value) in cases {
        let mut wrong = valid.clone();
        *wrong.pointer_mut(pointer).unwrap() = value;
        let mut exchange = resume();
        assert_eq!(
            respond(&mut exchange, Step::Open, wrong).unwrap_err().code,
            Code::InvalidOutput
        );
        assert!(!exchange.done());
    }
}

#[cfg(unix)]
#[test]
fn tool_ready_and_official_callbacks_cannot_advance_zero_send() {
    for notification in [
        json!({"method":"mcpServer/startupStatus/updated","params":{"threadId":THREAD_ID,"status":"ready"}}),
        json!({"method":"turn/started","params":{"threadId":THREAD_ID}}),
        json!({"id":88,"method":"item/commandExecution/requestApproval","params":{"threadId":THREAD_ID}}),
    ] {
        let mut exchange = resume();
        assert!(inject(&mut exchange, notification).is_err());
        assert!(!exchange.done());
    }
}

#[cfg(windows)]
#[test]
fn text_operations_reject_unsupported_paths_before_requesting_approval() {
    let fingerprint = identity().fingerprint();
    for (cwd, store) in [
        (CWD, STORE),
        (r"C:\sample\work", r"C:\sample\codex-app-server\sessions"),
    ] {
        let root = Path::new(store);
        let resume =
            Exchange::resume_text(cwd, MODEL, EFFORT, THREAD_ID, &fingerprint, root, THREAD_ID);
        let send = Exchange::short_text(
            cwd,
            MODEL,
            EFFORT,
            THREAD_ID,
            &fingerprint,
            root,
            "hello",
            |_| panic!("an unsupported path must be rejected before approval"),
        );
        for result in [resume, send] {
            assert_eq!(result.err().unwrap().code, Code::InvalidRequest);
        }
    }
}
