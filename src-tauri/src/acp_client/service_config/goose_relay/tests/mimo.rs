use super::*;
use crate::compute::{policy::Access, resources::tests::Fixture};

const MIMO: &str = "https://api.xiaomimimo.com/v1/chat/completions";

fn direct(url: &str) -> (Forward, super::super::access::Turn, Arc<Gate>, Fixture) {
    let f = Fixture::new();
    f.grant("opencode", "X", Access::Manual);
    let permit = f.permit("opencode", "X", false, "single").unwrap();
    assert_eq!(permit.model, MODEL);
    let route = Route {
        active: Default::default(),
        denial: Default::default(),
        caller: Default::default(),
        failed: Default::default(),
        host: "localhost".into(),
        authorization: String::new(),
        model: MODEL.into(),
        upstream: reqwest::Url::parse(url).unwrap(),
        upstream_authorization: HeaderValue::from_static("sample"),
        client: client(true).unwrap(),
        wire_api: WireApi::ChatCompletions,
    };
    let gate = Gate::new(route.failed.clone(), false);
    assert!(
        route
            .denial
            .set(Denial {
                gate: gate.clone(),
                store: f.store.clone(),
                service: "X".into(),
                revision: permit.service_revision.clone(),
            })
            .is_ok()
    );
    let turn = gate.start(&permit).unwrap();
    let forward = Forward::begin(&route, &prompt(MODEL, false), gate.capture().unwrap()).unwrap();
    (forward, turn, gate, f)
}

// HTTP responses are constructed in memory. No client is sent a request.
fn upstream(body: String) -> reqwest::Response {
    Response::builder().status(200).body(body).unwrap().into()
}

async fn accept(url: &str, fields: &str) -> bool {
    let (mut forward, turn, gate, _fixture) = direct(url);
    let body = format!(
        r#"{{{fields}"choices":[{{"message":{{"content":"reply"}},"finish_reason":"stop"}}]}}"#
    );
    let response = non_streaming(upstream(body), WireApi::ChatCompletions, &mut forward).await;
    let success = response.status().is_success();
    if success {
        forward.confirm();
    }
    drop(forward);
    assert_eq!(turn.finish(), success);
    assert_ne!(gate.failed(), success);
    success
}

#[tokio::test]
async fn an_earlier_tool_reply_cannot_confirm_an_answer_without_a_required_model() {
    let (mut forward, turn, gate, _f) = direct("https://api.grok.com/v1/chat/completions");
    forward.issued.completed.store(true, Ordering::Release);
    let response = upstream(
        json!({
            "choices":[{"message":{"content":"reply"},"finish_reason":"stop"}]
        })
        .to_string(),
    );
    assert!(
        non_streaming(response, WireApi::ChatCompletions, &mut forward)
            .await
            .status()
            .is_success()
    );
    forward.confirm();
    assert!(!turn.finish());
    assert!(gate.failed());
}

#[tokio::test]
async fn direct_model_is_required_and_must_agree_with_the_selected_request() {
    assert!(accept(MIMO, r#""model":"same-model","usage":null,"#).await);
    for fields in [
        r#""model":"other","#,
        r#""model":"other","model":"same-model","#,
        r#""model":null,"#,
        "",
        r#""model":"same-model","usage":{"web_search_usage":{"page_usage":1}},"#,
        r#""model":"same-model","usage":{"web_search_usage":{"tool_usage":1}},"#,
    ] {
        assert!(!accept(MIMO, fields).await, "{fields}");
    }
    assert!(
        accept(
            MIMO,
            r#""model":"same-model","usage":{"web_search_usage":{"page_usage":0,"tool_usage":0}},"#
        )
        .await
    );
    // No vendor-specific model or fee semantics on an unrelated compatible API.
    assert!(
        accept(
            "https://api.xiaomimimo.com.example.test/v1/chat/completions",
            ""
        )
        .await
    );
}

#[tokio::test]
async fn a_changed_model_after_the_first_chunk_cannot_be_treated_as_success() {
    for model in ["other", MODEL] {
        for stop in ["null", r#""stop""#] {
            let (forward, turn, gate, _fixture) = direct(MIMO);
            let body = format!(
                concat!(
                    "data: {{\"model\":\"same-model\",\"choices\":[{{\"delta\":{{\"content\":\"answer\"}},\"finish_reason\":{}}}]}}\n\n",
                    "data: {{\"model\":\"{}\",\"choices\":[{{\"delta\":{{}},\"finish_reason\":\"stop\"}}]}}\n\n",
                    "data: [DONE]\n\n"
                ),
                stop, model
            );
            let mut stream = stream(upstream(body), WireApi::ChatCompletions, forward);
            let answer = stream.frame().await.unwrap().unwrap().into_data().unwrap();
            assert!(String::from_utf8_lossy(&answer).contains("answer"));
            let ok = model == MODEL;
            assert_eq!(stream.collect().await.is_ok(), ok);
            assert_eq!(turn.finish(), ok);
            assert_ne!(gate.failed(), ok);
        }
    }
}

#[tokio::test]
async fn an_explicit_openrouter_model_change_blocks_the_answer_and_further_posts() {
    let direct_api = "https://openrouter.ai/api/v1/chat/completions";
    assert!(accept(direct_api, r#""model":"same-model","#).await);
    for fields in [
        r#""model":"elsewhere","#,
        r#""model":"elsewhere","model":"same-model","#,
        r#""model":null,"#,
        "",
    ] {
        assert!(!accept(direct_api, fields).await, "{fields}");
    }
    assert!(
        accept(
            "https://openrouter.ai.example.test/api/v1/chat/completions",
            r#""model":"alias","#
        )
        .await
    );
}
