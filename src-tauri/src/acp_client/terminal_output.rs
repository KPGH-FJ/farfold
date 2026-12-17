//! Passive output from the public terminal-output extension. Never executes tools.
use serde_json::{Value, json};

pub(crate) fn output_event(params: &Value) -> Option<Value> {
    let update = params.get("update")?;
    let output = update
        .pointer("/_meta/terminal_output")
        .or_else(|| update.pointer("/_meta/terminal_output_delta"))?;
    let tool = update.get("toolCallId")?.as_str()?;
    let terminal = output.get("terminal_id")?.as_str()?;
    let data = output.get("data")?.as_str()?;
    // Keep the original update on the bus. Only the ownership signal can
    // leave a thought as derived output, to invalidate a queued approval.
    if update.get("sessionUpdate").and_then(Value::as_str) == Some("agent_thought_chunk") {
        return Some(json!({
            "kind":"toolOutput", "toolCallId":tool, "terminalId":terminal, "suppressed":true
        }));
    }
    Some(json!({
        "kind":"toolOutput", "toolCallId":tool, "terminalId":terminal, "data":data
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn translates_valid_output_and_ignores_unrecognized_shapes() {
        let params = json!({"update":{"toolCallId":"call","_meta":{"terminal_output":{
            "terminal_id":"terminal","data":"OUTPUT"
        }}}});
        assert_eq!(
            output_event(&params),
            Some(
                json!({"kind":"toolOutput","toolCallId":"call","terminalId":"terminal","data":"OUTPUT"})
            )
        );
        let delta = json!({"update":{"toolCallId":"call","_meta":{"terminal_output_delta":{
            "terminal_id":"terminal","data":"OUTPUT"
        }}}});
        assert_eq!(output_event(&delta), output_event(&params));
        assert!(
            output_event(
                &json!({"update":{"toolCallId":"call","_meta":{"terminal_output":{"data":12}}}})
            )
            .is_none()
        );
    }
}
