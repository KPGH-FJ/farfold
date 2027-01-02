//! A loopback-only provider endpoint for the managed-package peer test.
use super::*;

impl Relay {
    pub(in crate::acp_client) async fn local_provider(
        model: &str,
        key: &str,
    ) -> (Self, mpsc::UnboundedReceiver<String>, JoinHandle<()>) {
        let (relay, _, task, seen) = Self::selected_fixture(model, key, "chat-completions").await;
        (relay, seen, task)
    }

    pub(in crate::acp_client) async fn selected_fixture(
        model: &str,
        key: &str,
        api: &str,
    ) -> (
        Self,
        Arc<AtomicBool>,
        JoinHandle<()>,
        mpsc::UnboundedReceiver<String>,
    ) {
        let (record, seen) = mpsc::unbounded_channel();
        let selected = model.to_owned();
        let expected = format!("Bearer {key}");
        let (wire, route) = match api {
            "chat-completions" => (WireApi::ChatCompletions, "/chat/completions"),
            "responses" => (WireApi::Responses, "/responses"),
            _ => panic!("unsupported synthetic API"),
        };
        let (upstream,_,task)=mocked_upstream(move |request|{
            assert_eq!(request.path,format!("/selected{route}"));
            assert_eq!(request.headers[AUTHORIZATION],expected.as_str());
            let message:Value=serde_json::from_slice(&request.body).unwrap();
            assert_eq!(message["model"],selected);
            let text = match wire {
                WireApi::ChatCompletions => &message["messages"][0]["content"],
                WireApi::Responses => &message["input"],
            };
            record.send(text.as_str().unwrap().to_owned()).unwrap();
            json_response(StatusCode::OK,match wire {
                WireApi::ChatCompletions=>json!({"model":selected,"choices":[{"message":{"content":"reply"},"finish_reason":"stop"}]}),
                WireApi::Responses=>json!({"object":"response","status":"completed","model":selected,
                    "output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"reply"}]}]}),
            })
        }).await;
        crate::transport_security::ensure_rustls_crypto_provider();
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let relay = spawn(
            reqwest::Url::parse(&format!("{upstream}{route}")).unwrap(),
            model.into(),
            key.into(),
            client,
            wire,
        )
        .await
        .unwrap();
        let failed = relay.failed.clone();
        (relay, failed, task, seen)
    }
}
