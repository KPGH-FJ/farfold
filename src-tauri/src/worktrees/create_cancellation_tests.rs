//! Issue a real manager cancellation between Git children on the caller's
//! test thread. No wall-clock race, extra executable, or change to Git output.
use super::*;
use crate::worktrees::tests::{OP, Repo, git, input, op, store};
use std::{cell::RefCell, process::Command};

struct Stop {
    after: &'static str,
    reserved: Option<std::path::PathBuf>,
    request: Option<Box<dyn FnOnce()>>,
    later: usize,
}
thread_local! {
    static STOP: RefCell<Option<Stop>> = const { RefCell::new(None) };
}

pub(in crate::worktrees) fn matches(cmd: &Command) -> bool {
    STOP.with_borrow(|watch| {
        watch.as_ref().is_some_and(|s| {
            s.request.is_some()
                && cmd.get_args().any(|arg| arg == s.after)
                && s.reserved.as_ref().is_none_or(|path| path.is_dir())
        })
    })
}

pub(in crate::worktrees) fn dispatched() {
    STOP.with_borrow_mut(|watch| {
        if let Some(stop) = watch
            && stop.request.is_none()
        {
            stop.later += 1;
        }
    });
}

pub(in crate::worktrees) fn settled() {
    let cancel = STOP.with_borrow_mut(|watch| watch.as_mut().unwrap().request.take().unwrap());
    cancel();
}

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Prepare,
    Start,
    TargetAppears,
    Reserved,
}

fn stop_at(after: &'static str, phase: Phase) {
    let repo = Repo::new();
    let manager = Worktrees::default();
    let store = store();
    let args = input(
        &manager,
        &store,
        &repo,
        Branch::New {
            name: "stop-recheck".into(),
            start_oid: git(&repo.root, &["rev-parse", "HEAD"]),
        },
        "stop-recheck",
    );
    let target = Path::new(&args.parent_path).join(&args.directory_name);
    let cancel = Arc::new(AtomicBool::new(false));
    let worker = (phase != Phase::Prepare).then(|| {
        assert_eq!(
            op(manager.prepare(&store, OP, args.clone()).unwrap()).state,
            "prepared"
        );
        let mut inner = manager.lock().unwrap();
        let mut next = inner.doc.clone();
        let saved = next.operation.as_mut().unwrap();
        let intent = saved.intent.clone().unwrap();
        saved.status = operation(OP, "running", None);
        inner.save(&store, next).unwrap();
        let owner = Working::new(OP, cancel.clone());
        inner.working = Some(owner.clone());
        (owner, intent)
    });
    let m = manager.clone();
    let s = store.clone();
    let other_target = target.clone();
    STOP.set(Some(Stop {
        after,
        reserved: (phase == Phase::Reserved).then(|| target.clone()),
        request: Some(Box::new(move || {
            if phase == Phase::TargetAppears {
                std::fs::create_dir(&other_target).unwrap();
                std::fs::write(other_target.join("note"), b"keep").unwrap();
            }
            for reply in [
                m.cancel(&s, OP).unwrap(),
                m.status(&s, OP).unwrap(),
                m.cancel(&s, OP).unwrap(),
            ] {
                let reply = op(reply);
                assert!(reply.cancel_requested && !reply.settled);
                assert_eq!(reply.state, "cancelling");
            }
            assert!(m.lock().unwrap().idle().is_err());
        })),
        later: 0,
    }));
    if let Some((owner, intent)) = worker {
        let _scope = owner.scope();
        manager.run(&store, OP, intent, cancel);
    } else {
        assert_eq!(
            op(manager.prepare(&store, OP, args).unwrap()).state,
            "cancelled"
        );
    }
    let observed = STOP.take().unwrap();
    assert!(observed.request.is_none(), "not reached: {after}");
    let status = op(manager.status(&store, OP).unwrap());
    assert!(status.settled && status.cancel_requested);
    assert_eq!(op(manager.start(&store, OP).unwrap()).state, status.state);
    if phase == Phase::Reserved {
        assert_eq!(status.state, "unknown");
        assert!(!status.reviewed && manager.lock().unwrap().idle().is_err());
        assert!(std::fs::read_dir(&target).unwrap().next().is_none());
        let inner = manager.lock().unwrap();
        let saved = inner
            .doc
            .operation
            .as_ref()
            .unwrap()
            .intent
            .as_ref()
            .unwrap();
        assert!(saved.dispatched && saved.target_stamp.is_some());
    } else if phase == Phase::TargetAppears {
        assert_eq!(status.state, "unknown");
        assert!(!status.reviewed && manager.lock().unwrap().idle().is_err());
        assert_eq!(std::fs::read(target.join("note")).unwrap(), b"keep");
    } else {
        assert_eq!(status.state, "cancelled");
        assert!(manager.lock().unwrap().idle().is_ok());
        assert!(!target.exists());
    }
    assert_eq!(std::fs::read(repo.root.join("a.txt")).unwrap(), b"fixture");
    assert!(git(&repo.root, &["branch", "--list", "stop-recheck"]).is_empty());
    assert_eq!(observed.later, 0, "extra Git children after {after}");
}

#[test]
fn stop_during_initial_preparation() {
    stop_at("check-ref-format", Phase::Prepare);
}

#[test]
fn stop_during_start_snapshot() {
    stop_at("--is-bare-repository", Phase::Start);
}

#[test]
fn stop_during_start_before_branch_validation() {
    stop_at("--porcelain", Phase::Start);
}

#[test]
fn stop_during_start_before_checkout() {
    stop_at("for-each-ref", Phase::Start);
}

#[test]
fn stop_during_start_inside_checkout() {
    stop_at("--show-object-format", Phase::Start);
}

#[test]
fn competing_target_after_stop_stays_unknown_and_untouched() {
    stop_at("--verify", Phase::TargetAppears);
}

#[cfg(windows)]
#[test]
fn stop_after_the_windows_layout_settings_check() {
    stop_at("^core[.](worktree|bare)$", Phase::Start);
}

#[cfg(windows)]
#[test]
fn stop_during_windows_registration_snapshot_keeps_reserved_directory() {
    stop_at("^core[.](worktree|bare)$", Phase::Reserved);
}

#[cfg(windows)]
#[test]
fn stop_before_windows_registration_context_keeps_reserved_directory() {
    stop_at("--porcelain", Phase::Reserved);
}

#[test]
fn cancelling_another_request_does_not_cancel_the_current_read() {
    let repo = Repo::new();
    let manager = Worktrees::default();
    let store = store();
    let args = input(
        &manager,
        &store,
        &repo,
        Branch::New {
            name: "keep-reading".into(),
            start_oid: git(&repo.root, &["rev-parse", "HEAD"]),
        },
        "keep-reading",
    );
    let m = manager.clone();
    let s = store.clone();
    STOP.set(Some(Stop {
        after: "--porcelain",
        reserved: None,
        request: Some(Box::new(move || {
            let other = "22222222-1234-4123-8123-123456789abc";
            assert_eq!(op(m.cancel(&s, other).unwrap()).state, "cancelled");
        })),
        later: 0,
    }));
    let status = op(manager.prepare(&store, OP, args).unwrap());
    let observed = STOP.take().unwrap();
    assert!(observed.request.is_none() && observed.later > 0);
    assert_eq!(status.state, "prepared");
    assert!(!status.cancel_requested);
    assert_eq!(op(manager.cancel(&store, OP).unwrap()).state, "cancelled");
    assert!(!repo._dir.path().join("keep-reading").exists());
}
