use super::*;

#[test]
fn exact_unsent_reasons_and_existing_rejections_keep_their_public_classification() {
    for (error, reason) in [
        ("FAILED:PROMPT_AUDIO_UNKNOWN", "audio_unknown"),
        ("FAILED:PROMPT_AUDIO_UNSUPPORTED", "audio_unsupported"),
        ("FAILED:PROMPT_AUDIO_LIMIT", "audio_limit"),
        ("FAILED:PROMPT_AUDIO_DURATION_LIMIT", "audio_duration_limit"),
        (
            "FAILED:PROMPT_AUDIO_FORMAT_UNSUPPORTED",
            "audio_format_unsupported",
        ),
        ("FAILED:PROMPT_AUDIO_INVALID", "audio_invalid"),
        (
            "FAILED:PROMPT_IMAGE_TRANSPORT_UNSUPPORTED",
            "image_transport_unsupported",
        ),
        (
            "FAILED: PROMPT_IMAGE_MODEL_UNSUPPORTED",
            "image_model_unsupported",
        ),
        (
            "FAILED: PROMPT_IMAGE_DISABLED_BY_SETTINGS",
            "image_disabled_by_settings",
        ),
        (
            "FAILED:PROMPT_EMBEDDED_CONTEXT_UNKNOWN",
            "embedded_context_unknown",
        ),
        (
            "FAILED:PROMPT_EMBEDDED_CONTEXT_UNSUPPORTED",
            "embedded_context_unsupported",
        ),
        ("WORK_DISABLED", "work_disabled"),
        ("UNAVAILABLE", "unavailable"),
        ("FAILED: SESSION_UNAVAILABLE", "unavailable"),
        ("FAILED: SERVICE_UNAVAILABLE", "service_unavailable"),
        ("FAILED: CONFIG_RECORD_FAILED", "config_record_failed"),
        (
            "FAILED: CONFIG_CONFIRMATION_REQUIRED",
            "config_confirmation_required",
        ),
        ("FAILED: CONFIG_BLOCKED", "config_blocked"),
        ("FAILED: session is closed", "failed"),
    ] {
        assert_eq!(
            serde_json::to_value(prompt_failure_admission(error)).unwrap(),
            serde_json::json!({"status":"rejected","reason":reason})
        );
    }
    for error in [
        "session prompt deadline elapsed",
        "session prompt channel closed",
        "PROMPT_EMBEDDED_CONTEXT_UNKNOWN",
        "PROMPT_IMAGE_TRANSPORT_UNSUPPORTED",
        "PROMPT_IMAGE_MODEL_UNSUPPORTED",
        "PROMPT_IMAGE_DISABLED_BY_SETTINGS",
    ] {
        assert_eq!(
            serde_json::to_value(prompt_failure_admission(error)).unwrap(),
            serde_json::json!({"status":"unknown","reason":"uncertain"})
        );
    }
}
