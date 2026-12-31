use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;

mod denial;

fn configuration(api: &str) -> ApiConfiguration {
    ApiConfiguration {
        endpoint: "https://example.test/v1".into(),
        api_type: api.into(),
        secret: "test-secret".into(),
        saved: None,
    }
}

#[test]
fn format_selection_controls_endpoint_auth_and_response_shape() {
    let samples = [
        (
            "chat-completions",
            "chat/completions",
            json!({"choices":[{"message":{"content":"OK"}}]}),
        ),
        (
            "responses",
            "responses",
            json!({"output":[{"content":[{"type":"output_text","text":"OK"}]}]}),
        ),
        (
            "messages",
            "messages",
            json!({"content":[{"type":"text","text":"OK"}]}),
        ),
    ];
    for (api, path, response) in samples {
        let config = configuration(api);
        let request = request(&client().unwrap(), &config, Some("model-x"))
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(
            request.url().as_str(),
            format!("https://example.test/v1/{path}")
        );
        assert_eq!(
            request.headers().contains_key("x-api-key"),
            api == "messages"
        );
        assert_eq!(
            request.headers().contains_key("authorization"),
            api != "messages"
        );
        let body: Value =
            serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(body["model"], "model-x");
        assert_eq!(body["stream"], false);
        assert!(body.get("tools").is_none());
        assert!(!body.to_string().contains("test-secret"));
        assert_eq!(parse_text(&response, api, &config.secret).unwrap(), "OK");
    }
}

#[test]
fn messages_official_root_uses_versioned_request_paths() {
    let mut config = configuration("messages");
    config.endpoint = "https://api.anthropic.com".into();
    for (model, path) in [(None, "models"), (Some("model-x"), "messages")] {
        let built = request(&client().unwrap(), &config, model)
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(
            built.url().as_str(),
            format!("https://api.anthropic.com/v1/{path}")
        );
    }
}

#[test]
fn errors_and_echoed_credentials_never_expose_the_key() {
    let error = json!({"error":{"message":"test-secret"}});
    assert!(
        !parse_text(&error, "responses", "test-secret")
            .unwrap_err()
            .contains("test-secret")
    );
    let response = json!({"choices":[{"message":{"content":"key=test-secret"}}]});
    assert!(
        !parse_text(&response, "chat-completions", "test-secret")
            .unwrap()
            .contains("test-secret")
    );
    assert_eq!(
        parse_models(&json!({"data":[{"id":"model-x"},{"id":"model-x"},{"id":"\nbad"}]})).unwrap(),
        ["model-x"]
    );
}

#[test]
fn diagnostic_output_limit_is_not_misreported_as_bad_configuration_or_success() {
    // Real Atria sample: all 64 output tokens were reasoning, no text yet.
    // Partial text is also incomplete, even if it includes the requested OK.
    for (api, sample) in [
        (
            "chat-completions",
            json!({"choices":[{"finish_reason":"length","message":{"content":null}}]}),
        ),
        (
            "chat-completions",
            json!({"choices":[{"finish_reason":"length","message":{"content":"OK"}}]}),
        ),
        (
            "responses",
            json!({"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[]}),
        ),
        (
            "messages",
            json!({"stop_reason":"max_tokens","content":[{"type":"text","text":"OK"}]}),
        ),
    ] {
        let error = parse_text(&sample, api, "test-secret").unwrap_err();
        assert!(error.contains("本次简短测试达到输出上限"));
        assert!(!error.contains("检查模型和接口格式"));
    }
}

async fn local_response(
    status: &str,
    headers: &str,
) -> Result<(Vec<String>, Option<String>), String> {
    local_diagnostic("responses", None, status, headers, "").await
}

async fn local_diagnostic(
    api: &str,
    model: Option<String>,
    status: &str,
    headers: &str,
    body: &str,
) -> Result<(Vec<String>, Option<String>), String> {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = server.local_addr().unwrap();
    let response = format!("HTTP/1.1 {status}\r\n{headers}\r\nConnection: close\r\n\r\n{body}");
    let worker = std::thread::spawn(move || {
        let (mut socket, _) = server.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut buffer = [0; 4096];
        let _ = socket.read(&mut buffer);
        socket.write_all(response.as_bytes()).unwrap();
    });
    let mut config = configuration(api);
    // Only this test bypasses public HTTPS validation to exercise actual HTTP handling.
    config.endpoint = format!("http://{addr}");
    let dir = tempfile::tempdir().unwrap();
    let store = MetaStore::open(&dir.path().join("diagnostic.db")).unwrap();
    let result = perform(&store, config, model).await;
    worker.join().unwrap();
    result
}

fn diagnostic_body(api: &str, state: &str) -> Value {
    match api {
        "chat-completions" => {
            json!({"choices":[{"finish_reason":state,"message":{"role":"assistant","content":"OK"}}]})
        }
        "responses" => {
            json!({"status":state,"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}]})
        }
        "messages" => json!({"stop_reason":state,"content":[{"type":"text","text":"OK"}]}),
        _ => unreachable!(),
    }
}

#[tokio::test]
async fn partial_text_does_not_validate_a_filtered_failed_or_unfinished_diagnostic() {
    let mut outcomes = Vec::new();
    for (api, state) in [
        ("chat-completions", "content_filter"),
        ("chat-completions", "tool_calls"),
        ("responses", "failed"),
        ("responses", "incomplete"),
        ("responses", "cancelled"),
        ("responses", "in_progress"),
        ("responses", "queued"),
        ("messages", "pause_turn"),
        ("messages", "refusal"),
        ("messages", "tool_use"),
        ("messages", "model_context_window_exceeded"),
    ] {
        let body = diagnostic_body(api, state).to_string();
        let headers = format!(
            "Content-Type: application/json\r\nContent-Length: {}",
            body.len()
        );
        let result = run_operation(format!("test-reply-{api}-{state}"), true, |_| async {
            local_diagnostic(api, Some("model-x".into()), "200 OK", &headers, &body).await
        })
        .await
        .unwrap();
        outcomes.push((state, result.status, result.response_text, result.message));
    }
    assert!(
        outcomes
            .iter()
            .all(|(_, status, text, message)| *status == "failed"
                && text.is_none()
                && message.contains("没有取得完整回复")),
        "{outcomes:?}"
    );
    let complete = diagnostic_body("responses", "completed").to_string();
    let headers = format!(
        "Content-Type: application/json\r\nContent-Length: {}",
        complete.len()
    );
    let (_, text) = local_diagnostic(
        "responses",
        Some("model-x".into()),
        "200 OK",
        &headers,
        &complete,
    )
    .await
    .unwrap();
    assert_eq!(text.as_deref(), Some("OK"));
}

#[test]
fn completed_text_and_existing_compatible_response_shapes_remain_usable() {
    for (api, state) in [
        ("responses", "completed"),
        ("messages", "end_turn"),
        ("messages", "stop_sequence"),
        ("chat-completions", "stop"),
    ] {
        assert_eq!(
            parse_text(&diagnostic_body(api, state), api, "test-secret").unwrap(),
            "OK"
        );
    }
    let mut conflicting = diagnostic_body("responses", "completed");
    conflicting["error"] = json!({"message":"test-secret"});
    let error = parse_text(&conflicting, "responses", "test-secret").unwrap_err();
    assert!(error.contains("没有取得完整回复"));
    assert!(!error.contains("test-secret"));
    // Compatibility providers may omit stopping metadata entirely.
    assert_eq!(
        parse_text(
            &json!({"output":[{"content":[{"type":"output_text","text":"OK"}]}]}),
            "responses",
            "test-secret"
        )
        .unwrap(),
        "OK"
    );
}

#[tokio::test]
async fn redirects_are_not_followed_and_body_limit_applies_before_reading() {
    assert!(
        local_response(
            "302 Found",
            "Location: https://example.invalid/credential-trap\r\nContent-Length: 0"
        )
        .await
        .unwrap_err()
        .contains("没有跟随跳转")
    );
    assert!(
        local_response("200 OK", "Content-Length: 1048577")
            .await
            .unwrap_err()
            .contains("内容过大")
    );
}

#[tokio::test]
async fn cancel_is_bound_to_request_and_releases_its_registration() {
    let id = "api-cancel-test".to_string();
    let (started, ready) = tokio::sync::oneshot::channel();
    let worker_id = id.clone();
    let task = tokio::spawn(async move {
        run_operation(worker_id, true, |_| async move {
            started.send(()).unwrap();
            std::future::pending().await
        })
        .await
        .unwrap()
    });
    ready.await.unwrap();
    assert!(!api_test_cancel("another-request".into()));
    assert!(Job::start(&id).is_err());
    assert!(api_test_cancel(id.clone()));
    let result = tokio::time::timeout(Duration::from_secs(1), task)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result.status, "cancelled");
    assert_eq!(result.request_id, id);
    assert!(!api_test_cancel(id.clone()));
    assert!(Job::start(&id).is_ok());
}

#[tokio::test]
async fn cancelled_keychain_worker_keeps_its_slot_until_it_really_finishes() {
    let id = "api-keychain-cancel-test".to_string();
    let (started, ready) = tokio::sync::oneshot::channel();
    let (release, released) = std::sync::mpsc::channel();
    let (finished, done) = tokio::sync::oneshot::channel();
    let worker_id = id.clone();
    let task = tokio::spawn(async move {
        run_operation(worker_id, true, |job| async move {
            tokio::task::spawn_blocking(move || {
                let job = job;
                started.send(()).unwrap();
                released.recv_timeout(Duration::from_secs(2)).unwrap();
                drop(job);
                finished.send(()).unwrap();
            })
            .await
            .unwrap();
            Ok((vec![], None))
        })
        .await
        .unwrap()
    });
    ready.await.unwrap();
    assert!(api_test_cancel(id.clone()));
    assert_eq!(task.await.unwrap().status, "cancelled");
    assert!(
        Job::start(&id).is_err(),
        "cancellation is not synchronous worker completion"
    );
    release.send(()).unwrap();
    done.await.unwrap();
    assert!(Job::start(&id).is_ok());
}

#[test]
fn explicit_model_tests_respect_hard_limits_and_do_not_resume_after_a_vault_wait() {
    use crate::compute::{policy::Rule, resources::tests::Fixture};
    let f = Fixture::new();
    let saved = ApiSource::Saved {
        id: "X".into(),
        revision: "v1".into(),
    };
    let draft: ApiSource = serde_json::from_value(json!({
        "kind": "draft", "input": {
            "label":"draft", "provider":"Example", "endpoint":"https://service.fixture.test/v1",
            "apiType":"responses"
        }
    }))
    .unwrap();
    let usable = |source| {
        model_test_configuration(&f.store, source, "same-model", || {
            Ok(configuration("responses"))
        })
        .is_ok()
    };
    let blocked = |source| {
        model_test_configuration(&f.store, source, "same-model", || panic!("no key read")).is_err()
    };
    assert!(usable(&saved) && usable(&draft));
    for (paid, external) in [(Rule::Deny, Rule::Allow), (Rule::Allow, Rule::Deny)] {
        f.global(paid, external);
        assert!(blocked(&saved) && blocked(&draft));
    }
    f.global(Rule::Allow, Rule::Allow);
    f.pause("X", true);
    assert!(blocked(&saved) && usable(&draft));
    f.pause("X", false);
    assert!(
        model_test_configuration(&f.store, &saved, "same-model", || {
            f.global(Rule::Deny, Rule::Allow);
            f.global(Rule::Allow, Rule::Allow);
            Ok(configuration("responses"))
        })
        .is_err()
    );
    assert!(
        model_test_configuration(&f.store, &saved, "same-model", || {
            f.pause("X", true);
            f.pause("X", false);
            Ok(configuration("responses"))
        })
        .is_err()
    );
    assert!(
        model_test_configuration(&f.store, &saved, "same-model", || {
            f.pause("Y", true);
            Ok(configuration("responses"))
        })
        .is_ok()
    );
}

#[test]
fn diagnostics_cannot_skip_a_known_service_budget_even_when_it_arrives_during_a_vault_read() {
    use crate::compute::{
        quota::Limit,
        resources::{observe, tests::Fixture},
    };
    let f = Fixture::new();
    let saved = |id: &str| ApiSource::Saved {
        id: id.into(),
        revision: f.get("opencode", id).service_revision,
    };
    let x = saved("X");
    let y = saved("Y");
    let mut fact = f.fact("opencode", "X");
    let time = fact.observed_at_ms;
    fact.windows.push(Limit {
        pool: "one".into(),
        window: "budget".into(),
        unit: "cents".into(),
        revision: 1,
        observed_at_ms: time,
        expires_at_ms: time + 30_000,
        reset_at_ms: time + 60_000,
        remaining: Some(100),
        limit: None,
        used: None,
        reserve: 0,
        bound: None,
        enforced: true,
        reconciled: true,
    });
    let delayed = model_test_configuration(&f.store, &x, "same-model", || {
        observe(&f.store, fact).unwrap();
        Ok(configuration("responses"))
    });
    assert!(delayed.is_err());
    assert!(
        model_test_configuration(&f.store, &x, "same-model", || panic!("no key read")).is_err()
    );
    assert!(
        model_test_configuration(&f.store, &y, "same-model", || Ok(configuration(
            "chat-completions"
        )))
        .is_ok()
    );
    assert!(model_test_configuration(&f.store, &x, "new-model", || panic!("no key read")).is_err());
    let draft: ApiSource = serde_json::from_value(json!({
        "kind":"draft","input":{"id":"X","provider":"Synthetic","label":"Editing",
        "apiType":"responses","endpoint":"https://service.fixture.test/v1"}
    }))
    .unwrap();
    assert!(
        model_test_configuration(&f.store, &draft, "same-model", || panic!("no key read")).is_err()
    );
}

#[test]
fn explicit_tests_never_delegate_model_selection_or_add_an_online_operation() {
    let client = client().unwrap();
    for api in ["chat-completions", "messages", "responses"] {
        let mut config = configuration(api);
        let alias = "openrouter/auto";
        assert!(request(&client, &config, Some(alias)).is_ok());
        config.endpoint = "https://openrouter.ai/api/v1/".into();
        for name in [
            alias,
            "@preset/other",
            "vendor/model:online",
            "vendor/model:free:online",
        ] {
            assert!(request(&client, &config, Some(name)).is_err(), "{name}");
        }
        assert!(request(&client, &config, None).is_ok());
        assert!(request(&client, &config, Some("vendor/model")).is_ok());
    }
}

#[test]
fn adding_a_model_cannot_turn_a_known_key_limit_into_a_test_request() {
    crate::compute::source::tests::budgets::check_added_model(|store, path| {
        let saved = ApiSource::Saved {
            id: path.service_id.clone(),
            revision: path.service_revision.clone(),
        };
        assert!(
            model_test_configuration(store, &saved, &path.model, || panic!(
                "must not read the key"
            ))
            .is_err()
        );
    });
}
