//! An explicit settings action, using the same permission/ticket/native pipeline.
//! It never creates a conversation or changes reminder preferences.
use super::*;

pub(super) fn target() -> String {
    Sha256::digest(b"farfold-notification-settings-v1")
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn main_only(label: &str) -> Result<(), String> {
    if label == "main" {
        Ok(())
    } else {
        Err("NOTIFICATION_TEST_MAIN_ONLY".into())
    }
}

// Only fixed categories may reach the test UI. In particular, a timeout
// after entering the submission path cannot be reported as a refusal.
pub(super) const WINDOWS_START: &str = "WINDOWS_NOTIFICATION_START";
pub(super) const WINDOWS_SETTINGS: &str = "WINDOWS_NOTIFICATION_SETTINGS";
pub(super) const WINDOWS_NOT_FOUND: &str = "WINDOWS_NOTIFICATION_NOT_FOUND";
pub(super) const WINDOWS_PREPARE: &str = "WINDOWS_NOTIFICATION_PREPARE";
pub(super) const WINDOWS_REJECTED: &str = "WINDOWS_NOTIFICATION_REJECTED";
pub(super) const PERMISSION_REQUIRED: &str = "NOTIFICATION_TEST_PERMISSION_REQUIRED";
pub(super) const NOT_SUBMITTED: &str = "NOTIFICATION_TEST_NOT_SUBMITTED";
const SYSTEM_UNAVAILABLE: &str = "NOTIFICATION_TEST_SYSTEM_UNAVAILABLE";
const UNCONFIRMED: &str = "NOTIFICATION_TEST_UNCONFIRMED";

fn test_error(reason: &str, fallback: &'static str) -> &'static str {
    match reason {
        WINDOWS_START => WINDOWS_START,
        WINDOWS_SETTINGS => WINDOWS_SETTINGS,
        WINDOWS_NOT_FOUND => WINDOWS_NOT_FOUND,
        WINDOWS_PREPARE => WINDOWS_PREPARE,
        WINDOWS_REJECTED => WINDOWS_REJECTED,
        PERMISSION_REQUIRED => PERMISSION_REQUIRED,
        NOT_SUBMITTED => NOT_SUBMITTED,
        SYSTEM_UNAVAILABLE => SYSTEM_UNAVAILABLE,
        _ => fallback,
    }
}

pub(super) fn permission_error(permission: Permission) -> &'static str {
    #[cfg(any(target_os = "macos", test))]
    if permission == Permission::NotDetermined {
        return "NOTIFICATION_TEST_NOT_REQUESTED";
    }
    if permission == Permission::Denied {
        PERMISSION_REQUIRED
    } else {
        SYSTEM_UNAVAILABLE
    }
}

// On Windows the setting can be absent until the first Show. Only an
// explicit silent test may probe it. None never grants permission.
pub(super) fn submission_settings(
    read: Result<SystemSettings, String>,
    may_probe: bool,
    sound: bool,
) -> Result<Option<SystemSettings>, String> {
    match read {
        Err(reason) if may_probe && !sound && reason == WINDOWS_NOT_FOUND => Ok(None),
        other => other.map(Some),
    }
}

#[cfg(any(windows, test))]
impl NoticeTarget {
    pub(super) fn may_probe_missing_setting(&self, kind: NoticeKind) -> bool {
        kind == NoticeKind::Test
            && matches!(
                self,
                Self::Test {
                    missing_setting: true,
                    ..
                }
            )
    }
}

// Only one side can win the race between the final dispatch and the
// timeout. A stalled system Show never holds up the timeout handler.
#[cfg(any(windows, test))]
pub(super) struct WindowsTest {
    claimed: std::sync::atomic::AtomicBool,
    reported: std::sync::Once,
    channel: tauri::ipc::Channel<()>,
}
#[cfg(any(windows, test))]
impl WindowsTest {
    pub(super) fn new(channel: tauri::ipc::Channel<()>) -> Self {
        Self {
            claimed: false.into(),
            reported: std::sync::Once::new(),
            channel,
        }
    }
    pub(super) fn claim(&self) -> bool {
        !self.claimed.swap(true, Ordering::AcqRel)
    }
    pub(super) fn failed(&self) {
        self.reported.call_once(|| {
            let _ = self.channel.send(());
        });
    }
}

#[tauri::command]
pub async fn desktop_notification_test(
    app: AppHandle,
    webview: tauri::Webview,
    renderer_nonce: String,
    sequence: u64,
    on_failure: tauri::ipc::Channel<()>,
) -> Result<Submission, String> {
    main_only(webview.label())?;
    let state = app.state::<DesktopNotifications>();
    let revision = state.revision.load(Ordering::SeqCst);
    // Missing/invalid preference data cannot silently become a different sound choice.
    let preference = read_preference(app.state::<MetaStore>().inner())
        .map_err(|_| "NOTIFICATION_TEST_PREFERENCE_UNAVAILABLE")?;
    let attempt = state.diagnostic.begin(&renderer_nonce, sequence);
    let ticket = state
        .tickets
        .claim(&renderer_nonce, sequence)
        .map_err(|_| NOT_SUBMITTED)?;
    if !may_submit(&app, &ticket, NoticeKind::Test, revision, &attempt) {
        return Ok(Submission::Suppressed);
    }
    // Permission requests remain exclusively in the existing explicit enable flow.
    let read = native::settings(&app, false).await;
    let system = submission_settings(read, cfg!(windows), preference.sound).map_err(|reason| {
        diagnostic_stop(&app, &attempt, Stage::Backend, Reason::SystemReadFailed);
        test_error(&reason, SYSTEM_UNAVAILABLE)
    })?;
    state.diagnostic.update(&attempt, |d| {
        d.system(system.unwrap_or_else(SystemSettings::unknown))
    });
    if let Some(system) = system
        && !system.allowed()
    {
        diagnostic_stop(&app, &attempt, Stage::Backend, Reason::SystemNotAllowed);
        return Err(permission_error(system.permission).into());
    }
    if !may_submit(&app, &ticket, NoticeKind::Test, revision, &attempt) {
        return Ok(Submission::Suppressed);
    }
    let sound = preference.sound && system.is_some_and(|s| s.system_sound != Some(false));
    state
        .diagnostic
        .update(&attempt, |d| d.sound_requested = Some(sound));
    let submitted = native::submit(
        &app,
        NoticeTarget::Test {
            on_failure,
            #[cfg(any(windows, test))]
            missing_setting: system.is_none(),
        },
        NoticeKind::Test,
        sound,
        revision,
        attempt,
        ticket,
    )
    .await
    .map_err(|reason| test_error(&reason, UNCONFIRMED))?;
    Ok(if submitted {
        Submission::Submitted
    } else {
        Submission::Suppressed
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_message_does_not_guarantee_windows_notification_center_navigation() {
        let body = NoticeKind::Test.body();
        assert!(body.contains("测试提醒"));
        assert_eq!(body.contains("点击返回提醒设置"), !cfg!(windows));
    }

    #[test]
    fn only_explicit_denial_reports_missing_permission() {
        assert_eq!(permission_error(Permission::Denied), PERMISSION_REQUIRED);
        assert_eq!(permission_error(Permission::Unknown), SYSTEM_UNAVAILABLE);
        assert_eq!(
            permission_error(Permission::NotDetermined),
            "NOTIFICATION_TEST_NOT_REQUESTED"
        );
    }

    #[test]
    fn only_a_silent_windows_test_can_reach_show_with_a_missing_setting() {
        let missing = || Err(WINDOWS_NOT_FOUND.to_owned());
        let first = submission_settings(missing(), true, false).unwrap();
        assert!(first.is_none());
        let test = |missing_setting| NoticeTarget::Test {
            on_failure: tauri::ipc::Channel::new(|_| panic!("no failure event")),
            missing_setting,
        };
        let target = test(first.is_none());
        let probe = target.may_probe_missing_setting(NoticeKind::Test);
        assert!(probe);
        assert!(
            submission_settings(missing(), probe, false)
                .unwrap()
                .is_none()
        );
        assert!(submission_settings(missing(), probe, true).is_err());
        assert!(submission_settings(missing(), false, false).is_err());
        assert!(!test(false).may_probe_missing_setting(NoticeKind::Test));
        assert!(!target.may_probe_missing_setting(NoticeKind::Success));
        assert!(
            !NoticeTarget::Conversation(target_digest("row"))
                .may_probe_missing_setting(NoticeKind::Test)
        );
        for code in [
            WINDOWS_SETTINGS,
            WINDOWS_START,
            UNCONFIRMED,
            "WINDOWS_NOTIFICATION_NOT_FOUND: extra",
        ] {
            assert!(submission_settings(Err(code.into()), probe, false).is_err());
        }
        for permission in [
            Permission::Unknown,
            Permission::Denied,
            Permission::Authorized,
        ] {
            let settings = SystemSettings {
                permission,
                ..SystemSettings::unknown()
            };
            let result = submission_settings(Ok(settings), probe, false)
                .unwrap()
                .unwrap();
            assert_eq!(result.allowed(), permission == Permission::Authorized);
        }
    }

    #[test]
    fn test_errors_are_bounded_and_timeouts_preserve_the_dispatch_boundary() {
        for reason in [
            WINDOWS_START,
            WINDOWS_SETTINGS,
            WINDOWS_NOT_FOUND,
            WINDOWS_PREPARE,
            WINDOWS_REJECTED,
            PERMISSION_REQUIRED,
            SYSTEM_UNAVAILABLE,
        ] {
            assert_eq!(test_error(reason, UNCONFIRMED), reason);
        }
        for reason in [
            "WINDOWS_NOTIFICATION_SETTINGS: private",
            "提醒提交结果尚未确认，不会自动重试",
            "",
        ] {
            assert_eq!(test_error(reason, SYSTEM_UNAVAILABLE), SYSTEM_UNAVAILABLE);
            assert_eq!(test_error(reason, UNCONFIRMED), UNCONFIRMED);
        }
    }

    #[test]
    fn only_a_test_can_signal_a_failure_to_its_own_control() {
        let (sender, receiver) = std::sync::mpsc::channel();
        let control = tauri::ipc::Channel::new(move |response| {
            sender.send(response).unwrap();
            Ok(())
        });
        let (digest, failure) = NoticeTarget::Test {
            on_failure: control,
            missing_setting: false,
        }
        .into_parts();
        assert_eq!(digest, target());
        let (other, silent) = NoticeTarget::Conversation(target_digest("row")).into_parts();
        assert_ne!(digest, other);
        assert!(silent.is_none());
        let test = WindowsTest::new(failure.unwrap());
        assert!(test.claim()); // Show starts
        assert!(!test.claim()); // timeout cannot cancel an in-flight Show
        test.failed(); // WinRT Failed
        test.failed(); // direct Show failure
        assert!(
            matches!(receiver.try_recv(), Ok(tauri::ipc::InvokeResponseBody::Json(s)) if s == "null")
        );
        assert!(receiver.try_recv().is_err());
    }

    #[test]
    fn an_expired_windows_test_cannot_enter_show_later() {
        let test = WindowsTest::new(tauri::ipc::Channel::new(|_| panic!("no failure event")));
        assert!(test.claim()); // timeout
        assert!(!test.claim()); // late dispatch
        assert_eq!(test_error(NOT_SUBMITTED, UNCONFIRMED), NOT_SUBMITTED);
    }

    #[test]
    fn test_kind_is_not_accepted_by_the_normal_submission_payload() {
        assert!(serde_json::from_value::<NoticeKind>(json!("test")).is_err());
        for value in ["approval", "question", "interrupted", "success"] {
            assert!(serde_json::from_value::<NoticeKind>(json!(value)).is_ok());
        }
        assert!(main_only("main").is_ok());
        for label in ["", "page", "main-other", "browser-main"] {
            assert!(main_only(label).is_err());
        }
    }

    #[test]
    fn settings_target_does_not_require_or_create_a_conversation() {
        let dir = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&dir.path().join("meta.db")).unwrap();
        assert_eq!(
            serde_json::to_value(resolve_activation(&store, &target())).unwrap(),
            json!({"kind":"settings","section":"notifications"})
        );
        assert!(resolve_target(&store, &target()).is_none());
        assert!(target_current(&store, &target(), NoticeKind::Test));
        assert!(!target_current(&store, &target(), NoticeKind::Approval));
        assert!(!target_current(
            &store,
            &target_digest("row"),
            NoticeKind::Test
        ));
        assert!(store.list_sessions().unwrap().is_empty());
        assert!(store.get_setting(SETTINGS_KEY).unwrap().is_none());
    }

    #[test]
    fn only_explicit_test_can_present_in_foreground_and_never_on_unknown_window_state() {
        assert!(presentation_gate(NoticeKind::Test, Some(true), Some(true)).is_ok());
        for kind in [
            NoticeKind::Approval,
            NoticeKind::Question,
            NoticeKind::Interrupted,
            NoticeKind::Success,
        ] {
            assert_eq!(
                presentation_gate(kind, Some(true), Some(true)),
                Err(Reason::WindowFocused)
            );
        }
        for (visible, focused) in [(None, Some(true)), (Some(true), None), (None, None)] {
            assert!(presentation_gate(NoticeKind::Test, visible, focused).is_err());
        }
    }

    #[test]
    fn explicit_test_preserves_disabled_preferences_and_still_checks_revision_and_corrupt_storage()
    {
        let dir = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&dir.path().join("meta.db")).unwrap();
        save_preference(&store, false, false, true).unwrap();
        let before = store.get_setting(SETTINGS_KEY).unwrap();
        assert!(preference_gate(&store, NoticeKind::Test, 2, 2).is_ok());
        assert_eq!(
            preference_gate(&store, NoticeKind::Test, 2, 3),
            Err(Reason::PreferenceChanged)
        );
        assert_eq!(
            preference_gate(&store, NoticeKind::Approval, 2, 2),
            Err(Reason::PreferenceOff)
        );
        assert_eq!(store.get_setting(SETTINGS_KEY).unwrap(), before);
        store
            .set_setting(SETTINGS_KEY, &json!({"version":99}))
            .unwrap();
        assert_eq!(
            preference_gate(&store, NoticeKind::Test, 2, 2),
            Err(Reason::PreferenceUnreadable)
        );
    }
}
