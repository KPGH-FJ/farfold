use super::*;
use crate::worktrees::tests::{OP, Repo, git, input, op, store};

const OTHER: &str = "22345678-1234-4123-8123-123456789abc";
fn prepared(m: &Worktrees, s: &MetaStore, r: &Repo) -> Create {
    let args = input(
        m,
        s,
        r,
        Branch::New {
            name: "owned-new".into(),
            start_oid: git(&r.root, &["rev-parse", "HEAD"]),
        },
        "owned-new",
    );
    assert_eq!(
        op(m.prepare(s, OP, args.clone()).unwrap()).state,
        "prepared"
    );
    args
}
#[test]
fn same_id_with_changed_input_and_cross_operation_never_reuses_authority() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    let args = prepared(&m, &s, &r);
    let mut changed = args.clone();
    changed.directory_name = "other".into();
    assert_eq!(
        m.prepare(&s, OP, changed).unwrap_err().code,
        "operationConflict"
    );
    assert_eq!(
        m.adopt(&s, OP, &args.inspection_id, r.root.to_str().unwrap())
            .unwrap_err()
            .code,
        "operationConflict"
    );
    assert_eq!(op(m.prepare(&s, OP, args).unwrap()).state, "prepared");
    assert!(!r._dir.path().join("owned-new").exists());
    m.cancel(&s, OP).unwrap();
    let inspection = m.inspect(&s, r.root.to_str().unwrap()).unwrap();
    assert_eq!(
        op(
            m.adopt(&s, OTHER, &inspection.inspection_id, &inspection.root)
                .unwrap()
        )
        .state,
        "ready"
    );
    let create = input(
        &m,
        &s,
        &r,
        Branch::New {
            name: "another".into(),
            start_oid: inspection.head.oid.unwrap(),
        },
        "another",
    );
    assert_eq!(
        m.prepare(&s, OTHER, create).unwrap_err().code,
        "operationConflict"
    );
}
#[test]
fn cold_unknown_can_be_reviewed_without_claiming_outcome_and_keeps_material_after_new_intent() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    let args = prepared(&m, &s, &r);
    drop(m);
    let cold = Worktrees::default();
    let unknown = cold.list(&s).unwrap().operation.unwrap();
    assert_eq!(unknown.state, "unknown");
    assert!(unknown.settled);
    assert!(!unknown.reviewed);
    assert_eq!(
        cold.seal_exit(Some(&s), false).err().unwrap(),
        "EXIT_CONFIRMATION_REQUIRED"
    );
    let acknowledged = op(cold.acknowledge(&s, OP).unwrap());
    assert_eq!(acknowledged.state, "unknown");
    assert!(acknowledged.reviewed);
    let expected_target = std::path::Path::new(&args.parent_path).join(&args.directory_name);
    assert_eq!(
        acknowledged.target_path.as_deref(),
        expected_target.to_str()
    );
    assert!(acknowledged.location.is_none());
    let next = input(
        &cold,
        &s,
        &r,
        Branch::New {
            name: "second".into(),
            start_oid: git(&r.root, &["rev-parse", "HEAD"]),
        },
        "second",
    );
    assert_eq!(op(cold.prepare(&s, OTHER, next).unwrap()).state, "prepared");
    let list = cold.list(&s).unwrap();
    assert_eq!(list.materials.len(), 1);
    assert_eq!(list.materials[0].operation_id, OP);
    assert!(list.locations.is_empty());
    assert!(!r._dir.path().join("owned-new").exists());
    let reloaded = Worktrees::default().list(&s).unwrap();
    assert_eq!(reloaded.materials[0].path, list.materials[0].path);
    assert!(matches!(cold.start(&s, OP).unwrap(), Reply::Unknown { .. }));
}
fn conflict_store(m: &Worktrees, s: &MetaStore) {
    let expected = s.worktree_raw().unwrap();
    let mut actual: Document = serde_json::from_str(expected.as_deref().unwrap()).unwrap();
    actual.operation.as_mut().unwrap().status.cancel_requested = true;
    assert!(
        s.worktree_compare_write(
            expected.as_deref(),
            &serde_json::to_string(&actual).unwrap()
        )
        .unwrap()
    );
    let mut inner = m.lock().unwrap();
    let next = inner.doc.clone();
    assert_eq!(inner.save(s, next).unwrap_err().code, "storageConflict");
}
#[test]
fn storage_failure_after_work_has_ended_allows_only_explicit_risk_confirmed_exit() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    prepared(&m, &s, &r);
    conflict_store(&m, &s);
    let result = op(m.status(&s, OP).unwrap());
    assert_eq!(result.state, "unknown");
    assert!(result.settled);
    assert!(result.location.is_none());
    assert_eq!(
        m.seal_exit(Some(&s), false).err().unwrap(),
        "EXIT_CONFIRMATION_REQUIRED"
    );
    let exit = m
        .seal_exit(Some(&s), true)
        .expect("settled storage uncertainty must not require force quit");
    assert!(m.0.admission.activity().is_err());
    drop(exit);
    assert_eq!(m.recheck(&s, OP).unwrap_err().code, "storageConflict");
    assert!(!r._dir.path().join("owned-new").exists());
    assert!(s.worktree_raw().unwrap().unwrap().contains("owned-new"));
}
#[test]
fn storage_failure_while_owned_work_is_in_flight_cannot_be_acknowledged_or_confirmed_away() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    prepared(&m, &s, &r);
    // This is the production admission/owner state; no claim of an actual OS child here.
    let permit = m.0.admission.activity().unwrap();
    m.lock().unwrap().working = Some(Working::new(OP, Arc::new(AtomicBool::new(false))));
    conflict_store(&m, &s);
    assert!(!op(m.status(&s, OP).unwrap()).settled);
    assert_eq!(
        m.seal_exit(Some(&s), true).err().unwrap(),
        "WORKTREE_EXIT_BLOCKED"
    );
    assert_eq!(m.acknowledge(&s, OP).unwrap_err().code, "busy");
    drop(permit);
    assert_eq!(
        m.seal_exit(Some(&s), true).err().unwrap(),
        "WORKTREE_EXIT_BLOCKED"
    );
    m.lock().unwrap().working = None;
    assert!(m.seal_exit(Some(&s), true).is_ok());
}
#[test]
fn explicit_storage_recovery_retries_only_metadata_and_never_creates_a_directory() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    prepared(&m, &s, &r);
    let expected = s.worktree_raw().unwrap();
    conflict_store(&m, &s);
    let modified = s.worktree_raw().unwrap();
    assert!(
        s.worktree_compare_write(modified.as_deref(), expected.as_deref().unwrap())
            .unwrap()
    );
    let checked = op(m.recheck(&s, OP).unwrap());
    assert_eq!(checked.state, "unknown");
    assert!(checked.settled);
    assert!(!r._dir.path().join("owned-new").exists());
    assert!(op(m.acknowledge(&s, OP).unwrap()).reviewed);
}
#[test]
fn cold_old_location_and_material_ids_cannot_start_new_filesystem_work() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    let first = m.inspect(&s, r.root.to_str().unwrap()).unwrap();
    m.adopt(&s, OP, &first.inspection_id, &first.root).unwrap();
    // Save a different current intent, leaving A only in location metadata.
    let next = input(
        &m,
        &s,
        &r,
        Branch::New {
            name: "second".into(),
            start_oid: git(&r.root, &["rev-parse", "HEAD"]),
        },
        "second",
    );
    m.prepare(&s, OTHER, next).unwrap();
    m.start(&s, OTHER).unwrap();
    let until = Instant::now() + Duration::from_secs(if cfg!(windows) { 60 } else { 15 });
    loop {
        let value = op(m.status(&s, OTHER).unwrap());
        if value.settled {
            assert_eq!(value.state, "ready", "{value:?}");
            break;
        }
        assert!(Instant::now() < until);
        std::thread::sleep(Duration::from_millis(10));
    }
    drop(m);
    let cold = Worktrees::default();
    cold.list(&s).unwrap();
    let reused = input(
        &cold,
        &s,
        &r,
        Branch::New {
            name: "illegal-reuse".into(),
            start_oid: git(&r.root, &["rev-parse", "HEAD"]),
        },
        "illegal-reuse",
    );
    let reply = cold.prepare(&s, OP, reused).unwrap();
    assert!(
        matches!(reply, Reply::Unknown { .. }),
        "old location ID must be retired before any new prepare: {reply:?}"
    );
    assert!(!r._dir.path().join("illegal-reuse").exists());
    // A retained unresolved path is authority to retire its ID, never to replay creation.
    let mut raw = storage::read(&s).unwrap().1;
    raw.materials.push(Material {
        operation_id: "32345678-1234-4123-8123-123456789abc".into(),
        path: r
            ._dir
            .path()
            .canonicalize()
            .unwrap()
            .join("unknown-material")
            .to_str()
            .unwrap()
            .into(),
        repository_root: r.root.canonicalize().unwrap().to_str().unwrap().into(),
    });
    let old = s.worktree_raw().unwrap();
    storage::save(&s, &old, &raw).unwrap();
    let again = Worktrees::default();
    again.list(&s).unwrap();
    let reused = input(
        &again,
        &s,
        &r,
        Branch::New {
            name: "illegal-material".into(),
            start_oid: git(&r.root, &["rev-parse", "HEAD"]),
        },
        "illegal-material",
    );
    assert!(matches!(
        again
            .prepare(&s, "32345678-1234-4123-8123-123456789abc", reused)
            .unwrap(),
        Reply::Unknown { .. }
    ));
    assert!(!r._dir.path().join("illegal-material").exists());
}
#[test]
fn stale_recheck_cannot_replace_acknowledgement_or_reconstruct_a_lost_link() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    let view = m.inspect(&s, r.root.to_str().unwrap()).unwrap();
    m.adopt(&s, OP, &view.inspection_id, &view.root).unwrap();
    let cold = Worktrees::default();
    let prior = cold.list(&s).unwrap().operation.unwrap();
    let reviewed = op(cold.acknowledge(&s, OP).unwrap());
    let before = s.worktree_raw().unwrap();
    assert_eq!(
        cold.refresh_location(&s, OP, Some((&prior, None)))
            .unwrap_err()
            .code,
        "changed"
    );
    assert_eq!(s.worktree_raw().unwrap(), before);
    assert_eq!(op(cold.status(&s, OP).unwrap()), reviewed);

    // Old versions could clear the operation link but leave a valid listing.
    let (raw, mut doc) = storage::read(&s).unwrap();
    doc.operation.as_mut().unwrap().status.location = None;
    let unlinked = storage::save(&s, &raw, &doc).unwrap();
    let reopened = Worktrees::default();
    let still_unknown = op(reopened.recheck(&s, OP).unwrap());
    assert_eq!(still_unknown.state, "unknown");
    assert!(still_unknown.location.is_none());
    assert_eq!(s.worktree_raw().unwrap(), Some(unlinked));
}
#[test]
fn cancellation_before_prepare_retires_the_exact_fresh_id_with_a_confirmed_no_start_receipt() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    let args = input(
        &m,
        &s,
        &r,
        Branch::New {
            name: "cancel-first".into(),
            start_oid: git(&r.root, &["rev-parse", "HEAD"]),
        },
        "cancel-first",
    );
    let result = m.cancel(&s, OP).unwrap();
    assert!(
        matches!(&result,Reply::Operation(o) if o.state=="cancelled" && o.settled),
        "fresh ID cancel must have an exact known result: {result:?}"
    );
    assert_eq!(op(m.prepare(&s, OP, args).unwrap()).state, "cancelled");
    assert_eq!(op(m.start(&s, OP).unwrap()).state, "cancelled");
    assert!(!r._dir.path().join("cancel-first").exists());
}
#[test]
fn real_git_completion_followed_by_storage_failure_keeps_files_and_can_recover_metadata_only() {
    let r = Repo::new();
    let db = r._dir.path().join("owned-state.sqlite3");
    let s = MetaStore::open(&db).unwrap();
    let m = Worktrees::default();
    prepared(&m, &s, &r);
    let sql = rusqlite::Connection::open(&db).unwrap();
    sql.execute_batch("CREATE TRIGGER reject_ready BEFORE UPDATE ON settings WHEN NEW.key='worktreeLocations.v1' AND NEW.value LIKE '%\"state\":\"ready\"%' BEGIN SELECT RAISE(ABORT,'controlled final receipt failure'); END;").unwrap();
    m.start(&s, OP).unwrap();
    let result = crate::worktrees::tests::wait(&m, &s);
    assert_eq!(result.state, "unknown");
    assert!(result.settled);
    assert_eq!(result.code.as_deref(), Some("storageUnknown"));
    let target = r._dir.path().canonicalize().unwrap().join("owned-new");
    assert_eq!(std::fs::read(target.join("a.txt")).unwrap(), b"fixture");
    assert_eq!(git(&target, &["status", "--porcelain"]), "");
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match m.seal_exit(Some(&s), false) {
            Err(e) if e == "WORKTREE_EXIT_BLOCKED" => {
                assert!(Instant::now() < deadline);
                std::thread::yield_now();
            }
            Err(e) => {
                assert_eq!(e, "EXIT_CONFIRMATION_REQUIRED");
                break;
            }
            Ok(_) => panic!("storage failure needs explicit review"),
        }
    }
    assert!(m.seal_exit(Some(&s), true).is_ok());
    let persisted = s.worktree_raw().unwrap().unwrap();
    assert!(persisted.contains("owned-new"));
    assert!(persisted.contains("\"dispatched\":true"));
    assert!(
        m.recheck(&s, OP).is_err(),
        "the trigger remains active, so metadata recovery is not success"
    );
    sql.execute_batch("DROP TRIGGER reject_ready;").unwrap();
    assert_eq!(op(m.recheck(&s, OP).unwrap()).state, "ready");
    assert_eq!(op(m.start(&s, OP).unwrap()).state, "ready");
    assert_eq!(
        git(&r.root, &["worktree", "list", "--porcelain"])
            .matches("worktree ")
            .count(),
        2
    );
}

fn cold_pending(store: &MetaStore) -> Worktrees {
    let cold = Worktrees::default();
    let op = cold.list(store).unwrap().operation.expect("pending review");
    assert!(op.settled && !op.reviewed);
    assert_eq!(op.state, "unknown");
    assert_eq!(
        cold.seal_exit(Some(store), false).err().as_deref(),
        Some("EXIT_CONFIRMATION_REQUIRED")
    );
    cold
}

#[test]
fn only_an_explicitly_rechecked_creation_can_leave_the_cold_review_queue() {
    let r = Repo::new();
    let s = store();
    let m = Worktrees::default();
    let input = prepared(&m, &s, &r);
    m.start(&s, OP).unwrap();
    let result = crate::worktrees::tests::wait(&m, &s);
    assert_eq!(result.state, "ready");
    assert_eq!(result.location.unwrap().revision, 0);
    assert_eq!(m.check_location(&s, OP).unwrap().revision, 1);
    drop(m);

    // A normal location check does not establish the original operation's outcome.
    let initial = cold_pending(&s);
    assert_eq!(initial.check_location(&s, OP).unwrap().revision, 2);
    drop(initial);
    let first = cold_pending(&s);
    let verified = op(first.recheck(&s, OP).unwrap());
    assert_eq!(verified.state, "ready");
    assert_eq!(verified.location.as_ref().unwrap().revision, 3);
    assert_eq!(op(first.start(&s, OP).unwrap()), verified);
    assert!(Worktrees::default().list(&s).unwrap().operation.is_none());
    // Using the same location again should not resurrect a resolved review.
    let used = first.check_location(&s, OP).unwrap();
    assert_eq!(used.revision, 4);
    let raw = s.worktree_raw().unwrap().unwrap();

    let db = store();
    assert!(db.worktree_compare_write(None, &raw).unwrap());
    let cold = Worktrees::default();
    let listing = cold.list(&db).unwrap();
    assert!(listing.operation.is_none());
    assert_eq!(listing.locations.len(), 1);
    assert_eq!(listing.locations[0].availability, "unknown");
    assert_eq!(listing.locations[0].id, OP);
    assert!(cold.seal_exit(Some(&db), false).is_ok());
    assert!(matches!(
        cold.start(&db, OP).unwrap(),
        Reply::Unknown { .. }
    ));
    assert!(matches!(
        cold.prepare(&db, OP, input).unwrap(),
        Reply::Unknown { .. }
    ));
    assert_eq!(db.worktree_raw().unwrap().as_ref(), Some(&raw));

    // A historical review never authorizes another use of a replaced directory.
    let target = Path::new(&listing.locations[0].path);
    std::fs::rename(target, target.with_extension("kept")).unwrap();
    std::fs::create_dir(target).unwrap();
    assert!(cold.check_location(&db, OP).is_err());
    assert_ne!(
        cold.list(&db).unwrap().locations[0].availability,
        "verified"
    );
    // The same check in the original process must not carry a successful
    // receipt forward across a changed identity.
    assert!(first.check_location(&s, OP).is_err());
    cold_pending(&s);
    drop(first);

    let good: Document = serde_json::from_str(&raw).unwrap();
    let damages: &[fn(&mut SavedOperation)] = &[
        |v| v.completed = false,
        |v| v.intent = None,
        |v| v.intent.as_mut().unwrap().dispatched = false,
        |v| v.intent.as_mut().unwrap().target_stamp = None,
        |v| v.intent.as_mut().unwrap().input.directory_name.push('x'),
        |v| v.status.location = None,
        |v| v.status.operation_id = OTHER.into(),
        |v| v.status.location.as_mut().unwrap().revision += 1,
        |v| v.status.cancel_requested = true,
        |v| v.status.code = Some("storageUnknown".into()),
        |v| v.status.settled = false,
        |v| v.status.state = "unknown".into(),
        |v| v.status.target_path = None,
        |v| v.intent.as_mut().unwrap().source.common_dir.push('x'),
        |v| v.intent.as_mut().unwrap().source.repository_root.push('x'),
        |v| {
            v.intent.as_mut().unwrap().target_stamp =
                Some(v.intent.as_ref().unwrap().parent_stamp.clone())
        },
    ];
    for damage in damages {
        let db = store();
        let mut doc = good.clone();
        damage(doc.operation.as_mut().unwrap());
        storage::save(&db, &None, &doc).unwrap();
        cold_pending(&db);
    }
    // Earlier formats may not carry the same evidence. Never promote them on load.
    let mut legacy: serde_json::Value = serde_json::from_str(&raw).unwrap();
    legacy["version"] = 2.into();
    legacy.as_object_mut().unwrap().remove("recoveries");
    for key in ["removal", "recovery"] {
        legacy["operation"].as_object_mut().unwrap().remove(key);
    }
    let db = store();
    assert!(
        db.worktree_compare_write(None, &legacy.to_string())
            .unwrap()
    );
    cold_pending(&db);
}
