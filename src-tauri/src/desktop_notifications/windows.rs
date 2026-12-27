//! Installed Windows desktop toasts through the official WinRT API.
//! Setting() is the actual system decision. Windows does not expose separate
//! banner/sound settings here, and no cold-start COM activator is registered.
use super::{
    DesktopNotifications, NoticeKind, Permission, SystemSettings,
    diagnostic::{Attempt, Reason, Stage},
    test_notification::{
        NOT_SUBMITTED, WINDOWS_NOT_FOUND, WINDOWS_PREPARE, WINDOWS_REJECTED, WINDOWS_SETTINGS,
        WINDOWS_START, WindowsTest, permission_error, submission_settings,
    },
    windows_payload::{APP_ID, ClickId},
};
use std::collections::VecDeque;
use std::sync::{
    Arc, Mutex, OnceLock,
    atomic::{AtomicU64, Ordering},
};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager};
use windows::{
    Data::Xml::Dom::XmlDocument,
    Foundation::TypedEventHandler,
    UI::Notifications::{
        NotificationMirroring, NotificationSetting, ToastFailedEventArgs, ToastNotification,
        ToastNotificationManager, ToastNotifier,
    },
    Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize},
    core::{HSTRING, IInspectable},
};

const GROUP: &str = "farfold-work";
static NEXT: AtomicU64 = AtomicU64::new(1);

pub(super) struct Apartment(bool);
impl Apartment {
    pub(super) fn enter() -> Result<Self, String> {
        match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
            Ok(()) => Ok(Self(true)),
            // The Tauri main thread may already have an STA. Preserve that
            // apartment and do not uninitialize somebody else's ownership.
            Err(error) if error.code().0 == 0x80010106u32 as i32 => Ok(Self(false)),
            Err(_) => Err(WINDOWS_START.into()),
        }
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { RoUninitialize() };
        }
    }
}

struct Notice {
    click: ClickId,
    app: AppHandle,
    target: String,
    id: u64,
    tag: String,
    toast: ToastNotification,
    activated: i64,
    failed: i64,
}
impl Drop for Notice {
    fn drop(&mut self) {
        let _ = self.toast.RemoveActivated(self.activated);
        let _ = self.toast.RemoveFailed(self.failed);
    }
}
fn notices() -> &'static Mutex<Option<VecDeque<Notice>>> {
    static NOTICES: OnceLock<Mutex<Option<VecDeque<Notice>>>> = OnceLock::new();
    NOTICES.get_or_init(|| Mutex::new(Some(VecDeque::new())))
}
fn open() -> bool {
    notices().lock().is_ok_and(|list| list.is_some())
}
pub(super) fn clicked(click: ClickId) {
    // Claim once under the lock. Never call WinRT or the UI while holding it.
    let Some(notice) = notices()
        .lock()
        .ok()
        .and_then(|mut list| click.claim(list.as_mut()?, |notice| notice.click))
    else {
        return;
    };
    notice
        .app
        .state::<DesktopNotifications>()
        .diagnostic
        .observe_notice(&notice.tag, |d| d.clicked = true);
    let app = notice.app.clone();
    let target = notice.target.clone();
    let _ = notice.app.run_on_main_thread(move || {
        if open() {
            super::activate(&app, &target)
        }
    });
}
fn forget(id: u64) {
    // Release the map before unsubscribing: callbacks may be synchronous.
    let removed = notices().lock().ok().and_then(|mut list| {
        let values = list.as_mut()?;
        values
            .iter()
            .position(|n| n.id == id)
            .and_then(|index| values.remove(index))
    });
    drop(removed);
}
fn notifier() -> Result<ToastNotifier, String> {
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_ID))
        .map_err(|_| WINDOWS_START.into())
}
fn system(notifier: &ToastNotifier) -> Result<SystemSettings, String> {
    let setting = notifier.Setting().map_err(|error| {
        if error.code().0 as u32 == 0x80070490 {
            WINDOWS_NOT_FOUND
        } else {
            WINDOWS_SETTINGS
        }
    })?;
    let permission = match setting {
        NotificationSetting::Enabled => Permission::Authorized,
        NotificationSetting::DisabledForApplication
        | NotificationSetting::DisabledForUser
        | NotificationSetting::DisabledByGroupPolicy
        | NotificationSetting::DisabledByManifest => Permission::Denied,
        _ => Permission::Unknown,
    };
    Ok(SystemSettings {
        permission,
        system_alert: None,
        system_sound: None,
    })
}

pub(super) fn initialize(_app: &AppHandle) {
    super::windows_activation::register();
}
pub(super) async fn settings(_app: &AppHandle, _request: bool) -> Result<SystemSettings, String> {
    // Enabling is still an explicit application preference. Windows users grant
    // or deny it in system settings; there is no fabricated request/acknowledgement.
    tokio::time::timeout(
        Duration::from_secs(5),
        tauri::async_runtime::spawn_blocking(|| {
            let _apartment = Apartment::enter()?;
            system(&notifier()?)
        }),
    )
    .await
    .map_err(|_| WINDOWS_SETTINGS)?
    .map_err(|_| WINDOWS_SETTINGS)?
}

pub(super) async fn submit(
    app: &AppHandle,
    target: super::NoticeTarget,
    kind: NoticeKind,
    sound: bool,
    revision: u64,
    attempt: Attempt,
    ticket: super::Ticket,
) -> Result<bool, String> {
    let owned = app.clone();
    let queued_attempt = attempt.clone();
    let may_probe = target.may_probe_missing_setting(kind);
    let (target, on_failure) = target.into_parts();
    let test = on_failure.map(|channel| Arc::new(WindowsTest::new(channel)));
    let worker_test = test.clone();
    let result = tokio::time::timeout(
        Duration::from_secs(5),
        tauri::async_runtime::spawn_blocking(move || {
            let test = worker_test;
            let app = owned;
            let attempt = queued_attempt;
            let _apartment = Apartment::enter().inspect_err(|_| {
                super::diagnostic_stop(&app, &attempt, Stage::Native, Reason::NativeUnavailable);
            })?;
            let notifier = notifier().inspect_err(|_| {
                super::diagnostic_stop(&app, &attempt, Stage::Native, Reason::NativeUnavailable);
            })?;
            let system =
                submission_settings(system(&notifier), may_probe, sound).inspect_err(|_| {
                    super::diagnostic_stop(&app, &attempt, Stage::Native, Reason::SystemReadFailed);
                })?;
            app.state::<DesktopNotifications>()
                .diagnostic
                .update(&attempt, |d| {
                    d.system(system.unwrap_or_else(SystemSettings::unknown))
                });
            if let Some(system) = system
                && !system.allowed()
            {
                super::diagnostic_stop(&app, &attempt, Stage::Native, Reason::SystemNotAllowed);
                if kind == NoticeKind::Test {
                    return Err(permission_error(system.permission).into());
                }
                return Ok(false);
            }
            let mut nonce = [0; 16];
            getrandom::fill(&mut nonce).map_err(|_| WINDOWS_PREPARE)?;
            let click = ClickId(nonce);
            let xml = XmlDocument::new().map_err(|_| WINDOWS_PREPARE)?;
            xml.LoadXml(&HSTRING::from(super::windows_payload::toast_xml(
                kind.body(),
                sound,
                click,
            )))
            .map_err(|_| WINDOWS_PREPARE)?;
            let toast =
                ToastNotification::CreateToastNotification(&xml).map_err(|_| WINDOWS_PREPARE)?;
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let tag = super::target_digest(&format!(
                "{}:{:?}:{id}",
                std::process::id(),
                SystemTime::now()
            ))[..16]
                .to_owned();
            toast
                .SetTag(&HSTRING::from(&tag))
                .map_err(|_| WINDOWS_PREPARE)?;
            toast
                .SetGroup(&HSTRING::from(GROUP))
                .map_err(|_| WINDOWS_PREPARE)?;
            // Keep the reminder on this computer; the target digest is only meaningful here.
            toast
                .SetNotificationMirroring(NotificationMirroring::Disabled)
                .map_err(|_| WINDOWS_PREPARE)?;
            let activated = toast
                .Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(
                    move |_, _| {
                        clicked(click);
                        Ok(())
                    },
                ))
                .map_err(|_| WINDOWS_PREPARE)?;
            // Dismissed(TimedOut) only means the banner faded out. Retain the
            // activation callback while the toast may remain in the notification
            // center; ownership is bounded by eviction, activation/failure/exit.
            let failed_test = test.clone();
            let failed_app = app.clone();
            let failed_notice = tag.clone();
            let failed = toast
                .Failed(
                    &TypedEventHandler::<ToastNotification, ToastFailedEventArgs>::new(
                        move |_, _| {
                            forget(id);
                            failed_app
                                .state::<DesktopNotifications>()
                                .diagnostic
                                .notice_failed(&failed_notice);
                            if let Some(test) = &failed_test {
                                test.failed();
                            }
                            Ok(())
                        },
                    ),
                )
                .map_err(|_| WINDOWS_PREPARE)?;
            let notice = Notice {
                click,
                app: app.clone(),
                target: target.clone(),
                id,
                tag: tag.clone(),
                toast: toast.clone(),
                activated,
                failed,
            };
            let state = app.state::<DesktopNotifications>();
            let Ok(_change) = state.changes.try_lock() else {
                super::diagnostic_stop(&app, &attempt, Stage::Native, Reason::ChangeBusy);
                return Ok(false);
            };
            if !super::may_submit_locked(&app, &ticket, kind, revision, &attempt, Stage::Native) {
                return Ok(false);
            }
            if !super::target_current(
                app.state::<crate::meta_store::MetaStore>().inner(),
                &target,
                kind,
            ) {
                super::diagnostic_stop(&app, &attempt, Stage::Native, Reason::TargetUnconfirmed);
                return Ok(false);
            }
            // Register before Show in case it calls back synchronously. The
            // change lock serializes submissions. Evict an older notice only
            // after acceptance, never for a timeout, withdrawal or rejection.
            notices()
                .lock()
                .map_err(|_| WINDOWS_PREPARE)?
                .as_mut()
                .ok_or(WINDOWS_PREPARE)?
                .push_back(notice);
            let submitted = ticket.dispatch(|| {
                if !open() || test.as_ref().is_some_and(|t| !t.claim()) {
                    forget(id);
                    return Ok(false);
                }
                state.diagnostic.show_notice(&attempt, &tag, || {
                    if notifier.Show(&toast).is_err() {
                        forget(id);
                        if let Some(test) = &test {
                            test.failed();
                        }
                        return Err(WINDOWS_REJECTED.into());
                    }
                    // Accepted by the system API, never described as visible or delivered.
                    Ok(true)
                })
            });
            if matches!(submitted, Some(Ok(true))) {
                let evicted = notices().lock().ok().and_then(|mut list| {
                    let values = list.as_mut()?;
                    if values.len() > 128 {
                        values.pop_front()
                    } else {
                        None
                    }
                });
                if let Some(old) = evicted {
                    remove(&notifier, &old.toast, &old.tag);
                }
            }
            // Show may have raced shutdown after the last admission check.
            if !open() && matches!(submitted, Some(Ok(true))) {
                remove(&notifier, &toast, &tag);
            }
            submitted.unwrap_or_else(|| {
                // Withdrawal won after registration but before Show. Remove
                // only this new notice and release its subscribed callbacks.
                forget(id);
                super::diagnostic_stop(&app, &attempt, Stage::Native, Reason::AttemptRetired);
                Ok(false)
            })
        }),
    )
    .await;
    match result {
        Err(_) | Ok(Err(_)) => {
            if test.as_ref().is_some_and(|t| t.claim()) {
                super::diagnostic_stop(app, &attempt, Stage::Native, Reason::AttemptRetired);
                return Err(NOT_SUBMITTED.into());
            }
            app.state::<DesktopNotifications>()
                .diagnostic
                .update(&attempt, |d| d.unconfirmed());
            Err("提醒提交结果尚未确认，不会自动重试".into())
        }
        Ok(Ok(result)) => {
            if result.is_err() {
                app.state::<DesktopNotifications>()
                    .diagnostic
                    .update(&attempt, |d| d.bridge_start_failed());
            }
            result
        }
    }
}

fn remove(notifier: &ToastNotifier, toast: &ToastNotification, tag: &str) {
    let _ = notifier.Hide(toast);
    if let Ok(history) = ToastNotificationManager::History() {
        let _ = history.RemoveGroupedTagWithId(
            &HSTRING::from(tag),
            &HSTRING::from(GROUP),
            &HSTRING::from(APP_ID),
        );
    }
}

pub(super) fn shutdown() {
    // Invalidate callbacks even if WinRT cannot remove the visible items.
    let removed = notices()
        .lock()
        .ok()
        .and_then(|mut list| list.take())
        .unwrap_or_default();
    super::windows_activation::revoke();
    let Ok(_apartment) = Apartment::enter() else {
        return;
    };
    let Ok(notifier) = notifier() else {
        return;
    };
    for notice in removed {
        remove(&notifier, &notice.toast, &notice.tag);
    }
}
