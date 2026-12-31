use super::super::access::Turn;
use super::*;
use crate::compute::{
    policy::Access,
    resources::{self, tests::Fixture},
};

fn issue(gate: &Arc<Gate>, f: &Fixture, service: &str, intent: &str) -> Turn {
    let permit = f.permit("opencode", service, false, intent).unwrap();
    let (identity, revision) = f.launch(service);
    resources::with_permit(&f.store, &permit, &identity, &revision, || Ok::<_, ()>(()))
        .unwrap()
        .unwrap()
        .unwrap();
    gate.start(&permit).unwrap()
}

pub(super) fn activate(relay: &Relay, service: &str) -> (Turn, Fixture, Arc<Gate>) {
    let f = Fixture::new();
    let chosen = f.get("opencode", service);
    f.grant("opencode", service, Access::Manual);
    let gate = relay
        .observe_denial(&f.store, service, &chosen.service_revision)
        .unwrap();
    let turn = issue(&gate, &f, service, "first");
    (turn, f, gate)
}

#[tokio::test]
async fn identical_input_is_not_reoffered_while_the_original_stream_remains_open() {
    let (upstream, mut seen, fixture) = mocked_upstream(|request| {
        let input: Value = serde_json::from_slice(&request.body).unwrap();
        if input["stream"] == true {
            let frames = futures_lite::stream::unfold(false, |started| async move {
                if started {
                    std::future::pending().await
                } else {
                    Some((
                        Ok(Frame::data(Bytes::from_static(
                            b"data: {\"choices\":[]}\n\n",
                        ))),
                        true,
                    ))
                }
            });
            respond(
                StatusCode::OK,
                "text/event-stream",
                StreamBody::new(frames).boxed_unsync(),
            )
        } else {
            json_response(
                StatusCode::OK,
                json!({"choices":[{"message":{"content":"Title"},"finish_reason":"stop"}]}),
            )
        }
    })
    .await;
    let relay = start_for_fixture(&upstream).await;
    let _running = activate(&relay, "X");
    let mut original = post(&relay, &prompt(MODEL, true)).send().await.unwrap();
    assert!(original.chunk().await.unwrap().is_some());
    assert!(seen.try_recv().is_ok());
    let mut title = prompt(MODEL, false);
    title["messages"][0]["content"] = json!("Different input for a title");
    let parallel = post(&relay, &title).send().await.unwrap();
    assert_eq!(parallel.status(), StatusCode::OK);
    assert!(seen.try_recv().is_ok());
    for stream in [false, true] {
        let repeat = post(&relay, &prompt(MODEL, stream)).send().await.unwrap();
        assert_eq!(repeat.status(), StatusCode::CONFLICT);
        assert!(seen.try_recv().is_err());
    }
    assert!(!relay.failed.load(Ordering::Acquire));
    drop(original);
    fixture.abort();
}

#[tokio::test]
async fn a_completed_responses_envelope_without_answer_text_stops_the_next_post() {
    for stream in [false, true] {
        let (upstream, mut seen, fixture) = mocked_upstream(move |_| {
            let response = json!({"object":"response","status":"completed","output":[]});
            if !stream {
                return json_response(StatusCode::OK, response);
            }
            let event = json!({"type":"response.completed","response":response});
            respond(
                StatusCode::OK,
                "text/event-stream",
                full(Bytes::from(format!("data: {event}\n\n"))),
            )
        })
        .await;
        let relay = spawn(
            reqwest::Url::parse(&format!("{upstream}/v1/responses")).unwrap(),
            MODEL.into(),
            KEY.into(),
            client(false).unwrap(),
            WireApi::Responses,
        )
        .await
        .unwrap();
        let _running = activate(&relay, "Y");
        let send = || {
            client(false)
                .unwrap()
                .post(format!("{}/responses", relay.base_url()))
                .bearer_auth(relay.token())
                .json(&json!({"model":MODEL,"input":"Test","stream":stream}))
                .send()
        };
        if let Ok(response) = send().await {
            let _ = response.bytes().await;
        }
        assert!(seen.try_recv().is_ok());
        assert_eq!(send().await.unwrap().status(), StatusCode::CONFLICT);
        assert!(seen.try_recv().is_err());
        fixture.abort();
    }
}

#[test]
fn completed_is_not_output_and_opaque_reasoning_is_not_an_answer() {
    let completed =
        b"data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n";
    let mut output = false;
    for (kind, delta) in [
        ("response.reasoning_text.delta", "internal"),
        ("response.output_text.delta", "  "),
    ] {
        let frame = format!("data: {}\n\n", json!({"type":kind,"delta":delta}));
        assert_eq!(
            event_complete(frame.as_bytes(), WireApi::Responses, &mut output),
            Some(false)
        );
    }
    assert_eq!(
        event_complete(completed, WireApi::Responses, &mut output),
        None
    );
    assert_eq!(
        event_complete(
            b"data: {\"type\":\"response.output_text.delta\",\"delta\":\"answer\"}\n\n",
            WireApi::Responses,
            &mut output
        ),
        Some(false)
    );
    assert_eq!(
        event_complete(completed, WireApi::Responses, &mut output),
        Some(true)
    );
}

#[tokio::test]
async fn an_open_connection_alone_cannot_start_an_inference() {
    let (upstream, mut seen, fixture) = mocked_upstream(|_| {
        json_response(
            StatusCode::OK,
            json!({"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}),
        )
    })
    .await;
    let relay = start_for_fixture(&upstream).await;
    let f = crate::compute::resources::tests::Fixture::new();
    let chosen = f.get("opencode", "X");
    let _active = relay
        .observe_denial(&f.store, "X", &chosen.service_revision)
        .unwrap();
    for streaming in [false, true] {
        let reply = post(&relay, &prompt(MODEL, streaming))
            .send()
            .await
            .unwrap();
        assert!(reply.status().is_client_error());
        assert!(seen.try_recv().is_err());
    }
    fixture.abort();
}

fn successful_chat(_: &Observation) -> Response<RelayBody> {
    json_response(
        StatusCode::OK,
        json!({"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}),
    )
}

#[tokio::test]
async fn cancelled_or_finished_turns_cannot_keep_spending_after_reuse() {
    let (upstream, mut seen, fixture) = mocked_upstream(successful_chat).await;
    let relay = start_for_fixture(&upstream).await;
    let (original, f, gate) = activate(&relay, "X");
    let send = || post(&relay, &prompt(MODEL, false)).send();
    gate.stop();
    assert_eq!(send().await.unwrap().status(), StatusCode::FORBIDDEN);
    let next = issue(&gate, &f, "X", "next");
    drop(original);
    assert_eq!(send().await.unwrap().status(), StatusCode::OK);
    assert!(seen.try_recv().is_ok());
    assert!(next.finish());
    assert_eq!(send().await.unwrap().status(), StatusCode::FORBIDDEN);
    let no_traffic = issue(&gate, &f, "X", "pretend");
    assert!(!no_traffic.finish());
    assert!(seen.try_recv().is_err());
    fixture.abort();
}

#[tokio::test]
async fn disabling_new_automatic_tasks_keeps_only_the_already_accepted_turn() {
    use crate::compute::policy::Rule;
    for reopen in [false, true] {
        let (upstream, mut seen, fixture) = mocked_upstream(successful_chat).await;
        let relay = start_for_fixture(&upstream).await;
        let f = Fixture::new();
        let fact = f.fact("opencode", "X");
        let gate = relay
            .observe_denial(&f.store, "X", &fact.service_revision)
            .unwrap();
        resources::observe(&f.store, fact).unwrap();
        f.grant("opencode", "X", Access::Automatic);
        f.enable(true);
        let authorize = |id| f.permit("opencode", "X", true, id);
        let accepted = authorize("accepted").unwrap();
        let waiting = authorize("waiting").unwrap();
        let (identity, revision) = f.launch("X");
        let commit = |permit| {
            resources::with_permit(&f.store, permit, &identity, &revision, || Ok::<_, ()>(()))
        };
        commit(&accepted).unwrap().unwrap().unwrap();
        let turn = gate.start(&accepted).unwrap();
        let send = || post(&relay, &prompt(MODEL, false)).send();
        assert_eq!(send().await.unwrap().status(), StatusCode::OK);
        assert!(seen.try_recv().is_ok());
        f.enable(false);
        assert!(authorize("new").is_err());
        if reopen {
            f.enable(true);
            assert_ne!(
                authorize("fresh").unwrap().queue_revision,
                waiting.queue_revision
            );
        }
        assert!(commit(&waiting).is_err());
        assert_eq!(
            send().await.unwrap().status(),
            StatusCode::OK,
            "reopen={reopen}"
        );
        assert!(seen.try_recv().is_ok());
        if reopen {
            f.access("opencode", "X", Access::Automatic, Rule::Deny, Rule::Allow)
                .unwrap();
        } else {
            f.grant("opencode", "X", Access::Revoked);
        }
        assert_eq!(send().await.unwrap().status(), StatusCode::FORBIDDEN);
        assert!(seen.try_recv().is_err());
        drop(turn);
        fixture.abort();
    }
}

#[tokio::test]
async fn changing_grants_or_cost_rules_stops_follow_on_posts() {
    use crate::compute::policy::Rule;
    for change in ["revoke", "pause", "external", "pay"] {
        let (upstream, mut seen, fixture) = mocked_upstream(successful_chat).await;
        let relay = start_for_fixture(&upstream).await;
        let (turn, f, _gate) = activate(&relay, "X");
        let send = || post(&relay, &prompt(MODEL, false)).send();
        assert_eq!(send().await.unwrap().status(), StatusCode::OK);
        assert!(seen.try_recv().is_ok());
        match change {
            "revoke" => f.grant("opencode", "X", Access::Revoked),
            "pause" => f.pause("X", true),
            "external" => f.global(Rule::Allow, Rule::Deny),
            _ => f.global(Rule::Deny, Rule::Allow),
        }
        assert_eq!(
            send().await.unwrap().status(),
            StatusCode::FORBIDDEN,
            "{change}"
        );
        if change == "revoke" {
            f.grant("opencode", "X", Access::Manual);
            assert_eq!(send().await.unwrap().status(), StatusCode::FORBIDDEN);
        }
        assert!(seen.try_recv().is_err());
        drop(turn);
        fixture.abort();
    }
}

// The 100 response proves that the first connection has already entered
// dispatch and is waiting for its body. Do not rely on a scheduler delay.
#[tokio::test]
async fn a_slow_body_cannot_borrow_the_next_turn() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (upstream, mut seen, fixture) = mocked_upstream(successful_chat).await;
    let relay = start_for_fixture(&upstream).await;
    let (first, f, gate) = activate(&relay, "X");
    let addr = reqwest::Url::parse(relay.base_url())
        .unwrap()
        .socket_addrs(|| None)
        .unwrap()[0];
    let mut client = tokio::net::TcpStream::connect(addr).await.unwrap();
    let body = prompt(MODEL, false).to_string();
    let header = format!(
        "POST /v1/chat/completions HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nExpect: 100-continue\r\n\r\n",
        relay.token(),
        body.len()
    );
    client.write_all(header.as_bytes()).await.unwrap();
    let mut ack = *b"HTTP/1.1 100 Continue\r\n\r\n";
    ack.fill(0);
    timeout(Duration::from_secs(3), client.read_exact(&mut ack))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(&ack, b"HTTP/1.1 100 Continue\r\n\r\n");
    drop(first);
    let second = issue(&gate, &f, "X", "second");
    client.write_all(body.as_bytes()).await.unwrap();
    let mut result = Vec::new();
    timeout(Duration::from_secs(3), client.read_to_end(&mut result))
        .await
        .unwrap()
        .unwrap();
    assert!(result.starts_with(b"HTTP/1.1 403 "));
    assert!(seen.try_recv().is_err());
    assert_eq!(
        post(&relay, &prompt(MODEL, false))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert!(second.finish());
    assert!(seen.try_recv().is_ok());
    assert!(seen.try_recv().is_err());
    fixture.abort();
}

#[tokio::test]
async fn the_last_held_unit_can_be_forwarded_once_without_another_charge() {
    let (upstream, mut seen, fixture) = mocked_upstream(successful_chat).await;
    let relay = start_for_fixture(&upstream).await;
    let f = Fixture::new();
    let mut fact = f.fact("opencode", "X");
    let time = fact.observed_at_ms;
    fact.windows.push(crate::compute::quota::Limit {
        pool: "team".into(),
        window: "day".into(),
        unit: "request".into(),
        revision: 1,
        observed_at_ms: time,
        expires_at_ms: time + 60_000,
        reset_at_ms: time + 120_000,
        remaining: Some(1),
        limit: None,
        used: None,
        reserve: 0,
        bound: Some(1),
        enforced: true,
        reconciled: true,
    });
    let gate = relay
        .observe_denial(&f.store, "X", &fact.service_revision)
        .unwrap();
    resources::observe(&f.store, fact).unwrap();
    f.grant("opencode", "X", Access::Manual);
    let turn = issue(&gate, &f, "X", "last");
    assert!(f.permit("opencode", "X", false, "extra").is_err());
    let send = || post(&relay, &prompt(MODEL, false)).send();
    assert_eq!(send().await.unwrap().status(), StatusCode::OK);
    assert_eq!(send().await.unwrap().status(), StatusCode::FORBIDDEN);
    assert!(turn.finish());
    assert!(seen.try_recv().is_ok());
    assert!(seen.try_recv().is_err());
    assert_eq!(f.get("opencode", "X").quota[0].remaining, Some(0));
    fixture.abort();
}

#[tokio::test]
async fn hosted_extras_and_multiple_completions_never_reach_the_service() {
    let (upstream, mut seen, fixture) = mocked_upstream(successful_chat).await;
    let relay = start_for_fixture(&upstream).await;
    let (turn, _fixture, _gate) = activate(&relay, "X");
    for (field, value) in [
        ("tools", json!([{"type":"web_search","force_search":true}])),
        ("tools", json!([{"type":"openrouter:web_search"}])),
        ("n", json!(2)),
        ("service_tier", json!("priority")),
        ("best_of", json!(2)),
    ] {
        let mut request = prompt(MODEL, false);
        request[field] = value;
        assert_eq!(
            post(&relay, &request).send().await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );
        assert!(seen.try_recv().is_err());
    }
    let mut request = prompt(MODEL, false);
    request["tools"] = json!([{"type":"function","function":{"name":"approved"}}]);
    assert_eq!(
        post(&relay, &request).send().await.unwrap().status(),
        StatusCode::OK
    );
    assert!(turn.finish());
    assert!(seen.try_recv().is_ok());
    fixture.abort();
}
