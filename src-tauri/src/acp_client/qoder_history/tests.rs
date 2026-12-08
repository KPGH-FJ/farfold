use super::*;
use serde_json::{Value, json};

const SID: &str = "3c63e3cc-347c-4eab-ad50-b8b2a4517636";
const MESSAGE: &str = "3a848871-94d0-4531-aa26-3a6380b6f549";
const OTHER: &str = "4cd29711-803c-440d-83a8-d8bb00de7e90";
const TOOL_A: &str = "call_a";
const TOOL_D: &str = "call_d";

fn request() -> Request {
    Request {
        session_id: SID.to_owned(),
        cwd: "/private/tmp/test-fixture".into(),
        input: HistoryInput {
            message_ids: vec![MESSAGE.to_owned()],
            tool_ids: vec![TOOL_A.to_owned(), TOOL_D.to_owned()],
        },
    }
}

fn png() -> Value {
    json!({"messageId":MESSAGE,"content":{
        "type":"image","mimeType":"image/png","data":STANDARD.encode(b"\x89PNG\r\n\x1a\n")
    }})
}

fn response(request: &Request, images: Vec<Value>) -> Value {
    json!({"sessionId": request.session_id, "cwd": request.cwd, "images": images, "toolOutcomes": []})
}

fn parse(value: Value) -> Result<HistorySupplement, Reason> {
    parse_output(&serde_json::to_vec(&value).unwrap(), &request())
}

#[test]
fn returns_only_the_original_requested_image_shape() {
    let result = parse(response(&request(), vec![png()])).unwrap();
    assert_eq!(serde_json::to_value(result.images).unwrap(), json!([png()]));
    assert!(result.tool_outcomes.is_empty());
}

#[test]
fn rejects_another_session_cwd_or_message_and_additional_payloads() {
    let mut wrong_session = response(&request(), vec![png()]);
    wrong_session["sessionId"] = json!(OTHER);
    let mut wrong_cwd = response(&request(), vec![png()]);
    wrong_cwd["cwd"] = json!("/other");
    let mut wrong_message = response(&request(), vec![png()]);
    wrong_message["images"][0]["messageId"] = json!(OTHER);
    let mut raw = response(&request(), vec![png()]);
    raw["images"][0]["text"] = json!("unrelated text");
    for value in [wrong_session, wrong_cwd, wrong_message, raw] {
        assert!(matches!(parse(value), Err(Reason::Invalid)));
    }
}

#[test]
fn accepts_only_the_exact_typed_requested_tool_outcomes() {
    let outcomes = json!([
        {"toolCallId":TOOL_A,"outcome":"interrupted"},
        {"toolCallId":TOOL_D,"outcome":"user-rejected"}
    ]);
    let mut expected = response(&request(), vec![]);
    expected["toolOutcomes"] = outcomes.clone();
    let result = parse(expected.clone()).unwrap();
    assert!(result.images.is_empty());
    assert_eq!(
        serde_json::to_value(result.tool_outcomes).unwrap(),
        outcomes
    );

    for (field, illegal) in [
        ("toolCallId", json!("call_unknown")),
        ("toolCallId", json!(TOOL_D)),
        ("outcome", json!("cancelled")),
        ("userFeedback", json!("unrelated feedback")),
    ] {
        let mut result = expected.clone();
        result["toolOutcomes"][0][field] = illegal;
        assert!(matches!(parse(result), Err(Reason::Invalid)));
    }
}

#[test]
fn tool_targets_are_unique_bounded_tokens() {
    assert!(valid_ids(&[], tool_id));
    assert!(valid_ids(&["toolu_model.outcome:0".into()], tool_id));
    assert!(!valid_ids(&[TOOL_A.into(), TOOL_A.into()], tool_id));
    assert!(!valid_ids(&["a".repeat(MAX_TOOL_ID_BYTES + 1)], tool_id));
    for invalid in ["", "../outside", "call/a", "call_a\n", "call_工具"] {
        assert!(!valid_ids(&[invalid.into()], tool_id));
    }
}

#[test]
fn rejects_the_wrong_bytes_unsafe_mime_and_image_overflow() {
    let mut relative = png();
    relative["content"]["data"] = json!("/tmp/image.png");
    let mut wrong_mime = png();
    wrong_mime["content"]["mimeType"] = json!("image/svg+xml");
    let mut wrong_bytes = png();
    wrong_bytes["content"]["data"] = json!(STANDARD.encode("not a PNG"));
    for image in [relative, wrong_mime, wrong_bytes] {
        assert!(matches!(
            parse(response(&request(), vec![image])),
            Err(Reason::Invalid)
        ));
    }
    assert!(matches!(
        parse(response(&request(), vec![png(); 65])),
        Err(Reason::Invalid)
    ));
}

#[test]
fn uuid_and_project_scope_match_the_official_sdk_layout() {
    assert!(uuid(SID));
    assert!(!uuid("../../other-dialog"));
    assert!(!uuid(&format!("{SID}\n")));
    assert_eq!(source::project_name("/a/b.c/资料😀"), "-a-b-c-----");
    let long = format!("/{}", "a".repeat(206));
    assert_eq!(
        source::project_name(&long),
        format!("-{}-j0c88a", "a".repeat(199))
    );
}

#[test]
fn requires_a_fresh_interruption_proof_from_the_exact_owned_target() {
    const NOT_BEFORE: u64 = 1_796_265_444_354;
    let request = ScopedRequest {
        session_id: SID.to_owned(),
        cwd: "/private/tmp/test-fixture".into(),
        input: InterruptionInput {
            tool_id: TOOL_A.to_owned(),
            not_before_ms: NOT_BEFORE,
        },
    };
    let mut response = json!({
        "sessionId": SID, "cwd": request.cwd, "toolId": TOOL_A,
        "proof": { "messageId": MESSAGE, "occurredAtMs": NOT_BEFORE },
    });
    let parse = |output| parse_interruption(&serde_json::to_vec(&output).unwrap(), &request);
    assert_eq!(parse(response.clone()), Ok(true));
    for (field, invalid) in [
        ("sessionId", json!(OTHER)),
        ("cwd", json!("/path/other")),
        ("toolId", json!(TOOL_D)),
        ("text", json!("a stray payload")),
        ("proof", json!(true)),
        (
            "proof",
            json!({"messageId":MESSAGE,"occurredAtMs":NOT_BEFORE - 1}),
        ),
        (
            "proof",
            json!({"messageId":MESSAGE,"occurredAtMs":MAX_TIMESTAMP_MS + 1}),
        ),
        (
            "proof",
            json!({"messageId":"not a UUID","occurredAtMs":NOT_BEFORE}),
        ),
        (
            "proof",
            json!({"messageId":MESSAGE,"occurredAtMs":NOT_BEFORE,"output":"raw"}),
        ),
    ] {
        let mut unexpected = response.clone();
        unexpected[field] = invalid;
        assert_eq!(parse(unexpected), Err(Reason::Invalid));
    }
    response["proof"] = Value::Null;
    assert_eq!(parse(response.clone()), Ok(false));
    response.as_object_mut().unwrap().remove("proof");
    assert_eq!(parse(response), Err(Reason::Invalid));
}
