use super::prompt_failure_admission;

#[test]
fn permission_scope_rejection_is_definite_only_with_pre_dispatch_failure_prefix() {
    let rejected = serde_json::to_value(prompt_failure_admission(
        "FAILED: PROMPT_PERMISSION_SCOPE_UNVERIFIED",
    ))
    .unwrap();
    assert_eq!(
        rejected,
        serde_json::json!({"status":"rejected","reason":"permission_scope_unverified"})
    );
    for unknown in [
        "PROMPT_PERMISSION_SCOPE_UNVERIFIED",
        "lost reply",
        "timeout",
    ] {
        let unknown = serde_json::to_value(prompt_failure_admission(unknown)).unwrap();
        assert_eq!(
            unknown,
            serde_json::json!({"status":"unknown","reason":"uncertain"})
        );
    }
}

#[test]
fn send_wait_timeout_serialization_requires_exact_unsent_native_code() {
    assert_eq!(
        serde_json::to_value(prompt_failure_admission("FAILED: PROMPT_QUEUE_TIMEOUT")).unwrap(),
        serde_json::json!({"status":"rejected","reason":"send_wait_timeout"})
    );
    assert_eq!(
        serde_json::to_value(prompt_failure_admission("FAILED: PROMPT_QUEUE_CANCELLED")).unwrap(),
        serde_json::json!({"status":"rejected","reason":"send_wait_cancelled"})
    );
    assert_eq!(
        serde_json::to_value(prompt_failure_admission(
            "FAILED: PROMPT_ATTACHMENT_UNAVAILABLE"
        ))
        .unwrap(),
        serde_json::json!({"status":"rejected","reason":"attachment_unavailable"})
    );
    for error in [
        "PROMPT_ATTACHMENT_UNAVAILABLE",
        "PROMPT_QUEUE_TIMEOUT",
        "session prompt deadline elapsed",
        "lost reply",
        "cancel unconfirmed",
    ] {
        assert_eq!(
            serde_json::to_value(prompt_failure_admission(error)).unwrap(),
            serde_json::json!({"status":"unknown","reason":"uncertain"})
        );
    }
}

#[test]
fn compute_refusals_are_correctable_only_with_a_definite_pre_offer_receipt() {
    for (code, reason) in [
        ("PROMPT_COMPUTE_LIMITS", "compute_limits"),
        ("PROMPT_BACKGROUND_UNCONFIRMED", "background_unconfirmed"),
        ("PROMPT_COMPUTE_REVIEW", "compute_review"),
    ] {
        let rejected = prompt_failure_admission(&format!("FAILED: {code}"));
        assert_eq!(rejected.status, "rejected");
        assert_eq!(rejected.reason, Some(reason));
        assert_eq!(prompt_failure_admission(code).status, "unknown");
    }
}
