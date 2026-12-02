use super::*;
use serde_json::Value;

const SID: &str = "3c63e3cc-347c-4eab-ad50-b8b2a4517636";
const MESSAGE: &str = "3a848871-94d0-4531-aa26-3a6380b6f549";
const OTHER: &str = "4cd29711-803c-440d-83a8-d8bb00de7e90";

fn request() -> Request {
    Request {
        session_id: SID.to_owned(),
        cwd: "/private/tmp/test-fixture".into(),
        message_ids: vec![MESSAGE.to_owned()],
    }
}

fn png() -> Value {
    json!({"messageId":MESSAGE,"content":{
        "type":"image","mimeType":"image/png","data":STANDARD.encode(b"\x89PNG\r\n\x1a\n")
    }})
}

fn response(request: &Request, images: Vec<Value>) -> Value {
    json!({"sessionId": request.session_id, "cwd": request.cwd, "images": images})
}

fn parse(value: Value) -> Result<Vec<HistoryImage>, Reason> {
    parse_output(&serde_json::to_vec(&value).unwrap(), &request())
}

#[test]
fn returns_only_the_original_requested_image_shape() {
    let result = parse(response(&request(), vec![png()])).unwrap();
    assert_eq!(serde_json::to_value(result).unwrap(), json!([png()]));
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
