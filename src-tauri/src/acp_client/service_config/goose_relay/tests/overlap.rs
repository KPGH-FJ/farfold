use super::*;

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
