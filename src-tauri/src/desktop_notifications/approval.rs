//! Foreground exception: only a different, live conversation's new Agent approval.
//! No visible route or approval identity is persisted or sent to the system.
use super::{
    DesktopNotifications, NoticeKind, diagnostic, preference_gate, resolve_target, target_digest,
};
use crate::{acp_client::manager::AcpManager, meta_store::MetaStore};
use serde::Deserialize;
use std::{
    path::Path,
    sync::{Mutex, atomic::Ordering},
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub(super) struct View(Mutex<ViewState>);

#[derive(Default)]
struct ViewState {
    issued: u32,
    applied: u32,
    nonce: String,
    shown: Option<String>,
}

impl View {
    // Reserve the order without changing the visible conversation. The
    // renderer might already have left this page when the reply arrives.
    pub(super) fn reserve(&self) -> Option<u32> {
        let mut view = self.0.lock().ok()?;
        view.issued = view.issued.checked_add(1)?;
        Some(view.issued)
    }

    pub(super) fn update(&self, order: u32, nonce: String, key: Option<String>) -> bool {
        if !diagnostic::valid_renderer(&nonce)
            || key
                .as_ref()
                .is_some_and(|k| k.is_empty() || k.len() > 65536)
        {
            return false;
        }
        let Ok(mut view) = self.0.lock() else {
            return false;
        };
        if order == 0 || order > view.issued {
            return false;
        }
        if order < view.applied {
            return key.is_none();
        }
        let shown = key.as_deref().map(target_digest);
        if order == view.applied {
            if view.nonce != nonce {
                return false;
            }
            // A duplicate registration can only confirm the same live
            // page. A close that arrived first cannot be undone.
            if shown.is_some() {
                return view.shown == shown;
            }
        }
        view.applied = order;
        view.nonce = nonce;
        view.shown = shown;
        true
    }

    fn other(&self, nonce: &str, target: &str) -> Option<String> {
        let view = self.0.lock().ok()?;
        let shown = view.shown.as_ref()?;
        (nonce == view.nonce && shown != target).then(|| shown.clone())
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ForegroundApproval {
    view_nonce: String,
    connection_id: String,
    request_id: String,
}
#[derive(Clone, Debug)]
pub(super) struct Permit {
    proof: ForegroundApproval,
    target: String,
    revision: u64,
}
impl Permit {
    pub(super) fn new(proof: ForegroundApproval, key: &str, revision: u64) -> Option<Self> {
        if !diagnostic::valid_renderer(&proof.view_nonce)
            || [&proof.request_id, &proof.connection_id]
                .iter()
                .any(|id| id.is_empty() || id.len() > 128)
        {
            return None;
        }
        Some(Self {
            proof,
            target: target_digest(key),
            revision,
        })
    }
    pub(super) fn same_request(&self, other: &Self) -> bool {
        self.proof.request_id == other.proof.request_id
    }
    fn matches_owner(&self, owner: &serde_json::Value, connection: &str, session: &str) -> bool {
        connection == self.proof.connection_id
            && owner["connectionId"] == connection
            && owner["sessionId"] == session
            && owner["requestId"] == self.proof.request_id
    }
    pub(super) fn current(&self, app: &AppHandle) -> bool {
        let state = app.state::<DesktopNotifications>();
        let store = app.state::<MetaStore>();
        if preference_gate(
            &store,
            NoticeKind::Approval,
            self.revision,
            state.revision.load(Ordering::SeqCst),
        )
        .is_err()
        {
            return false;
        }
        let Some(shown) = state.view.other(&self.proof.view_nonce, &self.target) else {
            return false;
        };
        let lookup = |digest: &str| {
            let key = resolve_target(&store, digest)?;
            store
                .get_session(&key)
                .ok()
                .flatten()
                .filter(|r| !r.archived)
        };
        let Some(row) = lookup(&self.target) else {
            return false;
        };
        let Some(active) = lookup(&shown) else {
            return false;
        };
        if active
            .native_session_id
            .as_deref()
            .is_none_or(str::is_empty)
            || active.id == row.id
            || (active.agent_id == row.agent_id
                && active.cwd == row.cwd
                && active.native_session_id == row.native_session_id)
        {
            return false;
        }
        let Some(session) = row.native_session_id.as_deref() else {
            return false;
        };
        let manager = app.state::<AcpManager>();
        let Ok(connection) =
            manager.session_connection(&row.agent_id, Path::new(&row.cwd), session)
        else {
            return false;
        };
        let Ok(pending) = manager.pending_permissions.try_lock() else {
            return false;
        };
        pending.get(&self.proof.request_id).is_some_and(|p| {
            !p.cancelled.is_cancelled()
                && p.session_id == session
                && (p.responder.is_some() || p.local_decision.is_some())
                && !p.options.is_empty()
                && self.matches_owner(&p.owner, &connection.connection_id, session)
        }) && state.view.other(&self.proof.view_nonce, &self.target) == Some(shown)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{submission_window, tickets::Tickets};
    use super::*;
    use serde_json::json;
    const NONCE: &str = "0123456789abcdef0123456789abcdef";
    const NEXT: &str = "fedcba9876543210fedcba9876543210";
    fn permit() -> Permit {
        Permit::new(
            ForegroundApproval {
                view_nonce: NONCE.into(),
                connection_id: "c1".into(),
                request_id: "r1".into(),
            },
            "A",
            1,
        )
        .unwrap()
    }
    #[test]
    fn only_a_confirmed_different_view_is_eligible() {
        let view = View::default();
        let first = view.reserve().unwrap();
        let next = view.reserve().unwrap();
        let a = target_digest("A");
        assert!(view.other(NONCE, &a).is_none());
        assert!(!view.update(first, "bad".into(), Some("B".into())));
        assert!(view.update(first, NONCE.into(), Some("B".into())));
        assert_eq!(view.other(NONCE, &a), Some(target_digest("B")));
        assert!(view.other(NONCE, &target_digest("B")).is_none());
        assert!(view.update(next, NEXT.into(), Some("C".into())));
        assert!(view.update(first, NONCE.into(), None));
        assert!(view.other(NONCE, &a).is_none());
        assert_eq!(view.other(NEXT, &a), Some(target_digest("C")));
        assert!(view.update(next, NEXT.into(), None));
        assert!(view.other(NEXT, &a).is_none());
    }

    #[test]
    fn late_view_registration_or_clear_cannot_replace_the_new_page() {
        let view = View::default();
        let old = view.reserve().unwrap();
        let new = view.reserve().unwrap();
        let a = target_digest("A");
        let register = || view.update(new, NEXT.into(), Some("C".into()));
        assert!(register());
        assert!(register());
        assert!(!view.update(old, NONCE.into(), Some("B".into())));
        assert!(view.update(old, NONCE.into(), None));
        assert!(!view.update(new, NONCE.into(), None));
        assert!(!view.update(new, NEXT.into(), Some("B".into())));
        assert_eq!(view.other(NEXT, &a), Some(target_digest("C")));
        assert!(view.update(new, NEXT.into(), None));
        assert!(!register());
        assert!(view.other(NEXT, &a).is_none());
    }

    #[test]
    fn closing_before_registration_prevents_reopening_and_reservation_is_not_a_view() {
        let view = View::default();
        let old = view.reserve().unwrap();
        let a = target_digest("A");
        assert!(view.update(old, NONCE.into(), Some("B".into())));
        let new = view.reserve().unwrap();
        assert!(!view.update(0, NEXT.into(), None));
        assert!(!view.update(new + 1, NEXT.into(), None));
        assert!(!view.update(new, NEXT.into(), Some(String::new())));
        assert_eq!(view.other(NONCE, &a), Some(target_digest("B")));
        assert!(view.update(new, NEXT.into(), None));
        assert!(!view.update(new, NEXT.into(), Some("C".into())));
        assert!(view.other(NONCE, &a).is_none());
        assert!(view.other(NEXT, &a).is_none());
    }
    #[test]
    fn inconsistent_approval_owner_loses_the_exception() {
        let p = permit();
        let owner = json!({"sessionId":"s","connectionId":"c1","requestId":"r1"});
        assert!(p.matches_owner(&owner, "c1", "s"));
        assert!(!p.matches_owner(&owner, "c2", "s"));
        assert!(!p.matches_owner(&owner, "c1", "s2"));
        for key in ["requestId", "connectionId", "sessionId"] {
            let mut bad = owner.clone();
            bad[key] = json!("other");
            assert!(!p.matches_owner(&bad, "c1", "s"));
        }
    }
    #[test]
    fn the_foreground_exception_never_turns_unknown_focus_into_permission() {
        let foreground = |kind, proof| submission_window(kind, Some(true), Some(true), proof);
        assert!(foreground(NoticeKind::Approval, Some(true)).is_ok());
        for kind in [
            NoticeKind::Success,
            NoticeKind::Question,
            NoticeKind::Interrupted,
            NoticeKind::Approval,
        ] {
            assert!(foreground(kind, None).is_err());
            assert!(foreground(kind, Some(false)).is_err());
            if kind != NoticeKind::Approval {
                assert!(foreground(kind, Some(true)).is_err());
            }
        }
        assert!(submission_window(NoticeKind::Approval, Some(true), None, Some(true)).is_err());
        assert!(submission_window(NoticeKind::Approval, None, Some(true), Some(true)).is_err());
        assert!(
            submission_window(NoticeKind::Approval, Some(false), Some(false), Some(false)).is_err()
        );
        assert!(foreground(NoticeKind::Test, None).is_ok());
    }
    #[test]
    fn a_new_sequence_cannot_duplicate_a_live_approval() {
        let tickets = Tickets::default();
        let mut first = tickets.claim(NONCE, 1).unwrap();
        assert!(tickets.bind_approval(&mut first, permit()));
        let mut next = tickets.claim(NONCE, 2).unwrap();
        assert!(!tickets.bind_approval(&mut next, permit()));
        tickets.withdraw(NONCE, 1);
        assert!(first.dispatch(|| true).is_none());
        assert!(next.approval.is_none());
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn only_the_matching_dispatched_notice_gets_the_mac_presentation_check_once() {
        let tickets = Tickets::default();
        let mut ticket = tickets.claim(NONCE, 1).unwrap();
        assert!(tickets.bind_approval(&mut ticket, permit()));
        tickets.mark_presentation(&ticket, "exact");
        assert_eq!(ticket.dispatch(|| true), Some(true));
        assert!(tickets.take_presentation("other").is_none());
        assert!(tickets.take_presentation("exact").is_some());
        assert!(tickets.take_presentation("exact").is_none());
    }
}
