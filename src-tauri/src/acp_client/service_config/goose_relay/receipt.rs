//! Account-free interpretation of direct Grok and MiMo responses.
//! A confirmed charge covers one HTTP request, including a title or tool
//! continuation. It is never a task total, a balance or a spending bound.
use super::{Value, WireApi};
use serde::Deserialize;

pub(super) fn include_usage(upstream: &reqwest::Url, body: &mut Value) -> bool {
    if !crate::compute::source::grok_inference(upstream)
        || body["stream"] != true
        || !upstream.path().ends_with("/chat/completions")
    {
        return true;
    }
    if body.get("stream_options").is_none() {
        body["stream_options"] = serde_json::json!({});
    }
    let Some(options) = body["stream_options"].as_object_mut() else {
        return false;
    };
    options.insert("include_usage".into(), Value::Bool(true));
    true
}

// A routing response is not an account or cost receipt. Require the
// selected model on the reply itself. Do not infer aliases or drop :free.
// Parse original JSON so a duplicate field cannot hide a mismatch.
pub(super) fn openrouter_model(
    bytes: &[u8],
    wire: WireApi,
    selected: &str,
    event: bool,
) -> Option<()> {
    #[derive(Deserialize)]
    struct Model<'a> {
        model: &'a str,
    }
    if event && wire == WireApi::Responses {
        #[derive(Deserialize)]
        struct Envelope<'a> {
            #[serde(rename = "type")]
            kind: &'a str,
            model: Option<&'a str>,
            #[serde(borrow)]
            response: Option<Model<'a>>,
        }
        let envelope: Envelope = serde_json::from_slice(bytes).ok()?;
        if envelope.model.is_some_and(|value| value != selected) {
            return None;
        }
        // Text deltas and tool output events do not carry a response object.
        return match envelope.response {
            None => (envelope.kind != "response.completed").then_some(()),
            Some(obj) => (obj.model == selected).then_some(()),
        };
    }
    let result: Model = serde_json::from_slice(bytes).ok()?;
    (result.model == selected).then_some(())
}

// https://mimo.mi.com/docs/zh-CN/api/chat/openai-api-post
// The direct chat response and every chat chunk identify the generating
// model. A reported hosted search contradicts the admitted tool boundary.
// Decode the original frame so duplicate keys cannot mask a mismatch. No
// account, price or zero-fee guarantee is inferred from this observation.
pub(super) fn mimo_model(bytes: &[u8], selected: &str) -> Option<()> {
    #[derive(Deserialize)]
    struct Model<'a> {
        model: &'a str,
        usage: Option<Usage>,
    }
    #[derive(Deserialize)]
    struct Usage {
        web_search_usage: Option<Search>,
    }
    #[derive(Deserialize)]
    struct Search {
        tool_usage: Option<u64>,
        page_usage: Option<u64>,
    }
    let result: Model = serde_json::from_slice(bytes).ok()?;
    (result.model == selected
        && result
            .usage
            .and_then(|usage| usage.web_search_usage)
            .is_none_or(|used| {
                used.tool_usage.unwrap_or_default() == 0 && used.page_usage.unwrap_or_default() == 0
            }))
    .then_some(())
}

#[derive(Deserialize)]
struct Charge {
    cost_in_usd_ticks: Option<u64>,
}
#[derive(Deserialize)]
struct ResultFields<'a> {
    model: Option<&'a str>,
    service_tier: Option<&'a str>,
    usage: Option<Charge>,
}
#[derive(Deserialize)]
struct Event<'a> {
    #[serde(borrow)]
    response: Option<ResultFields<'a>>,
}

#[derive(Default)]
pub(super) struct Receipt {
    model_confirmed: bool,
    ticks: Option<u64>,
    reported: bool,
}

impl Receipt {
    pub(super) fn verify(
        &mut self,
        bytes: &[u8],
        wire: WireApi,
        selected: &str,
        event: bool,
    ) -> Option<()> {
        let result: ResultFields = if event && wire == WireApi::Responses {
            let Event { response } = serde_json::from_slice(bytes).ok()?;
            let Some(result) = response else {
                return Some(());
            };
            result
        } else {
            serde_json::from_slice(bytes).ok()?
        };
        if result.model.is_some_and(|model| model != selected)
            || result.service_tier.is_some_and(|tier| tier != "default")
        {
            return None;
        }
        self.model_confirmed |= result.model.is_some();
        if let Some(value) = result.usage.and_then(|usage| usage.cost_in_usd_ticks) {
            if self.ticks.is_some_and(|prior| prior != value) {
                return None;
            }
            self.ticks = Some(value);
        }
        Some(())
    }

    pub(super) fn charge(&mut self) -> Option<u64> {
        let value = self.ticks?;
        if self.reported || !self.model_confirmed {
            return None;
        }
        self.reported = true;
        Some(value)
    }

    pub(super) fn matched(&self) -> bool {
        self.model_confirmed
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_grok_streaming_chat_requests_each_include_the_final_usage_chunk() {
        for (url, stream, expected) in [
            ("https://api.grok.com/v1/chat/completions", true, true),
            ("https://api.grok.com/v1/chat/completions", false, false),
            ("https://api.grok.com/v1/responses", true, false),
            (
                "https://api.grok.com.example.test/v1/chat/completions",
                true,
                false,
            ),
        ] {
            let mut body = json!({"stream":stream,"stream_options":{"existing":true}});
            assert!(include_usage(&reqwest::Url::parse(url).unwrap(), &mut body));
            assert_eq!(body["stream_options"]["include_usage"] == true, expected);
            assert_eq!(body["stream_options"]["existing"], true);
        }
    }

    #[test]
    fn no_charge_without_confirmed_model_and_distinct_zero_from_missing_usage() {
        let mut receipt = Receipt::default();
        let observe = |receipt: &mut Receipt, data: &str| {
            receipt.verify(data.as_bytes(), WireApi::ChatCompletions, "chosen", true)
        };
        observe(
            &mut receipt,
            r#"{"model":"chosen","service_tier":"default","usage":null}"#,
        )
        .unwrap();
        assert_eq!(receipt.charge(), None);
        observe(
            &mut receipt,
            r#"{"choices":[],"usage":{"cost_in_usd_ticks":0}}"#,
        )
        .unwrap();
        assert_eq!(receipt.charge(), Some(0));
        assert_eq!(receipt.charge(), None);
        assert!(observe(&mut receipt, r#"{"usage":{"cost_in_usd_ticks":1}}"#).is_none());
        for bad in [
            r#"{"model":"other"}"#,
            r#"{"service_tier":"priority"}"#,
            r#"{"model":"other","model":"chosen"}"#,
            r#"{"usage":{"cost_in_usd_ticks":2,"cost_in_usd_ticks":0}}"#,
            r#"{"usage":{"cost_in_usd_ticks":-1}}"#,
            r#"{"usage":{"cost_in_usd_ticks":"0"}}"#,
        ] {
            assert!(observe(&mut Receipt::default(), bad).is_none());
        }
        let mut unconfirmed = Receipt::default();
        observe(&mut unconfirmed, r#"{"usage":{"cost_in_usd_ticks":22}}"#).unwrap();
        assert_eq!(unconfirmed.charge(), None);
        let mut sse = Receipt::default();
        sse.verify(
            br#"{"response":{"model":"chosen","usage":{"cost_in_usd_ticks":37756000}}}"#,
            WireApi::Responses,
            "chosen",
            true,
        )
        .unwrap();
        assert_eq!(sse.charge(), Some(37756000));
    }
}
