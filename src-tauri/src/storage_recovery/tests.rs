use super::error::IssueKind;
use super::*;
use serde_json::json;
use std::fs;

#[test]
fn unresolved_database_replacement_intent_prevents_opening_a_readable_database() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    drop(MetaStore::open(&path).unwrap());
    let before = fs::read(&path).unwrap();
    fs::write(dir.path().join("farfold-restore.json"), b"{interrupted").unwrap();
    let state = StorageRecoveryState::new(path.clone());
    assert!(state.0.lock().unwrap().open().is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
}

#[test]
fn recovery_gate_rejects_every_existing_non_recovery_command() {
    let source = include_str!("../lib.rs");
    let commands = source
        .split("tauri::generate_handler![")
        .nth(1)
        .unwrap()
        .split("];")
        .next()
        .unwrap();
    let mut checked = 0;
    for line in commands.lines() {
        let line = line.trim().trim_end_matches(',');
        if let Some(command) = line.rsplit("::").next().filter(|_| line.contains("::")) {
            let recovery = command.starts_with("storage_recovery_");
            assert_eq!(command_allowed(false, command), recovery, "{command}");
            assert!(command_allowed(true, command));
            checked += 1;
        }
    }
    assert!(checked > 100);
    assert!(!command_allowed(false, "storage_recovery_reset"));
    assert!(!command_allowed(false, "app_drafts_ready"));
    let handler = source
        .split(".invoke_handler(|invoke|")
        .nth(1)
        .unwrap()
        .split(".build(context)")
        .next()
        .unwrap();
    let caller_check = handler.find("browser_workspace::caller_allowed").unwrap();
    let storage_dispatch = handler
        .find("dispatch_storage_command(invoke, handler)")
        .unwrap();
    assert!(caller_check < storage_dispatch);
}

#[tauri::command]
fn draft_ipc_dispatch_probe() -> bool {
    true
}

#[test]
fn draft_settings_ipc_preserves_the_saved_value_during_a_sqlite_write_lock() {
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse};
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
    use tauri::webview::InvokeRequest;

    let dir = tempfile::tempdir().unwrap();
    let path = MetaStore::default_path(dir.path());
    let key = "unsentWork.v1";
    let snapshot = |text| {
        json!({
            "version": 1,
            "composers": {"new": {"text": text, "attachments": []}},
            "choice": null,
            "feedback": {},
            "queues": {}
        })
    };
    let old = snapshot("owned saved draft");
    let new = snapshot("owned newer draft");
    MetaStore::open(&path)
        .unwrap()
        .set_setting(key, &old)
        .unwrap();

    let app = mock_builder()
        .manage(StorageRecoveryState::new(path.clone()))
        .invoke_handler(|invoke| {
            crate::dispatch_storage_command(
                invoke,
                tauri::generate_handler![
                    crate::auth::settings_get,
                    crate::auth::settings_set,
                    draft_ipc_dispatch_probe
                ],
            )
        })
        .build(mock_context(noop_assets()))
        .unwrap();
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let request = |command: &str, body| InvokeRequest {
        cmd: command.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: if cfg!(windows) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        }
        .parse()
        .unwrap(),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    };
    let invoke = |command: &str, body| {
        get_ipc_response(&window, request(command, body))
            .map(|response| response.deserialize::<serde_json::Value>().unwrap())
    };
    let dispatch_setting = |key: &str, value: &serde_json::Value| {
        let (sent, reply) = mpsc::sync_channel(1);
        window.as_ref().clone().on_message(
            request("settings_set", json!({"key": key, "value": value})),
            Box::new(move |_, _, response, _, _| {
                sent.send(response).unwrap();
            }),
        );
        reply
    };
    let get = || invoke("settings_get", json!({"key": key}));
    let set = || invoke("settings_set", json!({"key": key, "value": new}));
    let blocked = || Err(json!("本机资料尚未就绪，请先完成资料恢复"));

    assert_eq!(get(), blocked());
    assert_eq!(set(), blocked());
    let storage = app.state::<StorageRecoveryState>();
    storage.0.lock().unwrap().initialize(|store| {
        assert!(app.manage(store));
        Ok(())
    });
    assert_eq!(get(), Ok(old.clone()));
    assert_eq!(set(), blocked());
    storage.mark_editable().unwrap();

    let mut writer = rusqlite::Connection::open(&path).unwrap();
    let transaction = writer
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    assert_eq!(
        set(),
        Err(json!("FARFOLD_STORAGE:busy:无法读取或保存本机资料"))
    );
    assert_eq!(get(), Ok(old.clone()));
    transaction.rollback().unwrap();
    assert_eq!(get(), Ok(old));

    // While another writer still holds the test DB, a second command on the
    // same dispatch thread must be handled before this save can finish.
    let transaction = writer
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    let reply = dispatch_setting(key, &new);
    let second_command = invoke("draft_ipc_dispatch_probe", json!({}));
    let pending = matches!(reply.try_recv(), Err(mpsc::TryRecvError::Empty));
    transaction.rollback().unwrap();
    assert_eq!(second_command, Ok(json!(true)));
    assert!(pending, "the dispatch thread waited for the locked write");
    assert!(matches!(
        reply.recv_timeout(Duration::from_secs(5)).unwrap(),
        InvokeResponse::Ok(_)
    ));
    assert_eq!(get(), Ok(new.clone()));

    // An unrelated setting still uses its existing synchronous write path:
    // it is not among the writes the normal exit coordinator waits for.
    let transaction = writer
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    let reply = dispatch_setting("themeMode", &json!("dark"));
    let before_unlock = reply.try_recv();
    transaction.rollback().unwrap();
    if before_unlock.is_err() {
        // Let the unexpected asynchronous save finish before reporting red.
        let _ = reply.recv_timeout(Duration::from_secs(5));
    }
    assert!(
        matches!(
            before_unlock,
            Ok(InvokeResponse::Err(tauri::ipc::InvokeError(value)))
                if value == json!("FARFOLD_STORAGE:busy:无法读取或保存本机资料")
        ),
        "unrelated setting left the dispatch thread before the save receipt"
    );

    // Updates to other saved metadata can arrive during a draft save. None
    // may delay the next quit/cancel dispatch.
    let latest = snapshot("owned draft with a background write");
    let unread_key = "conversationReadState.v1";
    let unread = json!({"version": 1, "unread": ["owned-other-conversation"]});
    let setup_key = "agentSetup.v1";
    let setup = json!({"version": 1, "completed": ["owned-agent"], "pending": {}, "progress": {}, "selections": {}});
    let transaction = writer
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    let draft_reply = dispatch_setting(key, &latest);
    let unread_reply = dispatch_setting(unread_key, &unread);
    let setup_reply = dispatch_setting(setup_key, &setup);
    let quit_dispatch = invoke("draft_ipc_dispatch_probe", json!({}));
    let draft_before_unlock = draft_reply.try_recv();
    let unread_before_unlock = unread_reply.try_recv();
    let setup_before_unlock = setup_reply.try_recv();
    transaction.rollback().unwrap();
    for (before_unlock, reply) in [
        (&draft_before_unlock, draft_reply),
        (&unread_before_unlock, unread_reply),
        (&setup_before_unlock, setup_reply),
    ] {
        if matches!(before_unlock, Err(mpsc::TryRecvError::Empty)) {
            assert!(matches!(
                reply.recv_timeout(Duration::from_secs(5)).unwrap(),
                InvokeResponse::Ok(_)
            ));
        }
    }
    assert_eq!(quit_dispatch, Ok(json!(true)));
    assert!(
        matches!(setup_before_unlock, Err(mpsc::TryRecvError::Empty)),
        "Agent setup write returned before the next quit/cancel command while SQLite was locked: {setup_before_unlock:?}"
    );
    assert!(
        matches!(unread_before_unlock, Err(mpsc::TryRecvError::Empty)),
        "background unread write returned before the next quit/cancel command while SQLite was locked: {unread_before_unlock:?}"
    );
    assert!(
        matches!(draft_before_unlock, Err(mpsc::TryRecvError::Empty)),
        "draft write returned before the next quit/cancel command while SQLite was locked: {draft_before_unlock:?}"
    );
    drop(writer);
    drop(window);
    drop(app);

    let cold = MetaStore::open(&path).unwrap();
    assert_eq!(cold.get_setting(key).unwrap(), Some(latest));
    assert_eq!(cold.get_setting(unread_key).unwrap(), Some(unread));
    assert_eq!(cold.get_setting(setup_key).unwrap(), Some(setup));
}

#[test]
fn missing_previously_observed_database_is_never_recreated() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    drop(MetaStore::open(&path).unwrap());
    let state = StorageRecoveryState::new(path.clone());
    fs::rename(&path, dir.path().join("original.sqlite3")).unwrap();
    let mut recovery = state.0.lock().unwrap();
    let error = recovery.open().err().unwrap();
    assert_eq!(StorageIssue::from_receipt(&error).kind, IssueKind::Missing);
    assert!(!path.exists());
    assert!(dir.path().join("original.sqlite3").exists());
}

#[test]
fn file_created_during_a_failed_attempt_is_remembered_before_retry() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    let state = StorageRecoveryState::new(path.clone());
    // Simulates a previously unseen store with a failure in required defaults.
    let store = MetaStore::open(&path).unwrap();
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .execute(
            "INSERT INTO settings(key,value) VALUES ('lifemodel.master','{broken')",
            [],
        )
        .unwrap();
    drop(connection);
    drop(store);
    let mut recovery = state.0.lock().unwrap();
    assert!(recovery.open().is_err());
    fs::rename(&path, dir.path().join("preserved.sqlite3")).unwrap();
    assert_eq!(
        StorageIssue::from_receipt(&recovery.open().err().unwrap()).kind,
        IssueKind::Missing
    );
    assert!(!path.exists());
}

#[test]
fn corrupt_database_and_side_files_are_retained_and_exported_as_unverified() {
    let dir = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    let data = [
        (
            "farfold.sqlite3",
            b"not a database; keep original".as_slice(),
        ),
        ("farfold.sqlite3-wal", b"keep wal".as_slice()),
        ("farfold.sqlite3-shm", b"keep shm".as_slice()),
        ("farfold.sqlite3-journal", b"keep journal".as_slice()),
    ];
    for (name, bytes) in data {
        fs::write(dir.path().join(name), bytes).unwrap();
    }
    let error = MetaStore::open(&path).err().unwrap();
    assert_eq!(StorageIssue::from_receipt(&error).kind, IssueKind::Corrupt);
    let receipt = export::export(&path, None, output.path()).unwrap();
    assert_eq!(receipt.kind, "unverifiedFiles");
    for (name, bytes) in data {
        assert_eq!(fs::read(dir.path().join(name)).unwrap(), bytes);
        assert_eq!(
            fs::read(Path::new(&receipt.path).join(name)).unwrap(),
            bytes
        );
    }
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(Path::new(&receipt.path).join("recovery.json")).unwrap())
            .unwrap();
    assert_eq!(manifest["kind"], "unverifiedFiles");
    assert_eq!(manifest["files"].as_array().unwrap().len(), 4);
}

#[test]
fn a_truncated_existing_file_is_not_initialized_as_an_empty_store() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    fs::write(&path, []).unwrap();
    let error = MetaStore::open(&path).err().unwrap();
    assert_eq!(StorageIssue::from_receipt(&error).kind, IssueKind::Corrupt);
    assert_eq!(fs::read(&path).unwrap(), Vec::<u8>::new());
}

#[test]
fn online_export_includes_committed_wal_and_preserves_invalid_draft_text() {
    let dir = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    let store = MetaStore::open(&path).unwrap();
    let raw = "{invalid JSON: original draft must remain byte exact";
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .pragma_update(None, "wal_autocheckpoint", 0)
        .unwrap();
    connection
        .execute(
            "INSERT INTO settings(key,value) VALUES ('unsentWork.v1',?1)",
            [raw],
        )
        .unwrap();
    store
        .set_setting("latest", &json!({"value":"committed in WAL"}))
        .unwrap();
    assert!(
        dir.path()
            .join("farfold.sqlite3-wal")
            .metadata()
            .unwrap()
            .len()
            > 0
    );
    let receipt = export::export(&path, Some(&store), output.path()).unwrap();
    assert_eq!(receipt.kind, "snapshot");
    let copy =
        rusqlite::Connection::open(Path::new(&receipt.path).join("farfold.sqlite3")).unwrap();
    let retained: String = copy
        .query_row(
            "SELECT value FROM settings WHERE key='unsentWork.v1'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(retained, raw);
    let latest: String = copy
        .query_row("SELECT value FROM settings WHERE key='latest'", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&latest).unwrap(),
        json!({"value":"committed in WAL"})
    );
    assert!(store.get_setting("unsentWork.v1").is_err());
    assert_eq!(
        connection
            .query_row::<String, _, _>(
                "SELECT value FROM settings WHERE key='unsentWork.v1'",
                [],
                |row| row.get(0)
            )
            .unwrap(),
        raw
    );
    let second = export::export(&path, Some(&store), output.path()).unwrap();
    assert_ne!(second.path, receipt.path);
    assert!(Path::new(&receipt.path).join("recovery.json").exists());
}

#[test]
fn recovery_copy_waiting_for_sqlite_blocks_exit_without_holding_the_recovery_state() {
    use std::{
        sync::mpsc,
        time::{Duration, Instant},
    };

    let data = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let path = data.path().join("farfold.sqlite3");
    let store = MetaStore::open(&path).unwrap();
    store
        .set_setting("ownedDraft", &json!("keep draft"))
        .unwrap();
    let state = StorageRecoveryState::new(path);
    let store_for_hold = store.clone();
    let (guarded, wait_guarded) = mpsc::sync_channel(1);
    let (release, wait_release) = mpsc::sync_channel(1);

    let (receipt, storage_available, exit_blocked) = std::thread::scope(|scope| {
        let holding = scope.spawn(move || {
            store_for_hold.with_setting("ownedDraft", |value| {
                assert_eq!(value, Some(json!("keep draft")));
                guarded.send(()).unwrap();
                wait_release.recv_timeout(Duration::from_secs(10)).unwrap();
                Ok(())
            })
        });
        wait_guarded.recv_timeout(Duration::from_secs(3)).unwrap();
        let copying = scope.spawn(|| state.export_recovery(|| Some(&store), output.path()));
        let deadline = Instant::now() + Duration::from_secs(3);
        while fs::read_dir(output.path()).unwrap().next().is_none() {
            assert!(
                Instant::now() < deadline,
                "copy did not reach SQLite backup"
            );
            std::thread::sleep(Duration::from_millis(2));
        }
        let storage_available = state.0.try_lock().is_ok();
        let exit_blocked = state.admit_startup_exit(|| Ok(())).is_err();
        release.send(()).unwrap();
        holding.join().unwrap().unwrap();
        (
            copying.join().unwrap().unwrap(),
            storage_available,
            exit_blocked,
        )
    });
    assert_eq!((storage_available, exit_blocked), (true, true));
    let copy = MetaStore::open(&Path::new(&receipt.path).join("farfold.sqlite3")).unwrap();
    assert_eq!(
        copy.get_setting("ownedDraft").unwrap(),
        Some(json!("keep draft"))
    );
    assert!(state.admit_startup_exit(|| Ok(())).is_ok());
}

#[test]
fn recovery_copy_does_not_start_after_exit_has_been_admitted() {
    let data = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let path = data.path().join("farfold.sqlite3");
    fs::write(&path, b"unverified original data").unwrap();
    let state = StorageRecoveryState::new(path.clone());
    assert!(state.admit_startup_exit(|| Ok(())).is_ok());

    let failure = state.export_recovery(|| None, output.path()).unwrap_err();
    assert_eq!(failure.issue.kind, IssueKind::Busy);
    assert!(failure.partial_path.is_none());
    assert_eq!(fs::read_dir(output.path()).unwrap().count(), 0);
    assert_eq!(fs::read(path).unwrap(), b"unverified original data");
}

#[test]
fn failed_copy_never_acknowledges_a_complete_export_or_touches_the_source() {
    let dir = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    fs::write(&path, b"original").unwrap();
    fs::create_dir(dir.path().join("farfold.sqlite3-wal")).unwrap();
    let failure = export::export(&path, None, output.path()).unwrap_err();
    let partial = PathBuf::from(failure.partial_path.unwrap());
    assert_eq!(partial.parent(), Some(output.path()));
    assert!(partial.is_dir());
    assert!(!partial.join("recovery.json").exists());
    assert_eq!(fs::read(&path).unwrap(), b"original");
    for entry in fs::read_dir(output.path()).unwrap() {
        assert!(!entry.unwrap().path().join("recovery.json").exists());
    }
}

#[cfg(unix)]
#[test]
fn read_only_database_is_reported_before_initialization_changes_it() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    drop(MetaStore::open(&path).unwrap());
    let original = fs::read(&path).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
    let error = MetaStore::open(&path).err().unwrap();
    assert_eq!(StorageIssue::from_receipt(&error).kind, IssueKind::ReadOnly);
    assert_eq!(fs::read(&path).unwrap(), original);
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    assert!(MetaStore::open(&path).is_ok());
}

#[test]
fn extended_readonly_recovery_errors_do_not_claim_filesystem_permissions() {
    for (code, kind) in [
        (rusqlite::ffi::SQLITE_READONLY_DBMOVED, IssueKind::Missing),
        (rusqlite::ffi::SQLITE_READONLY_RECOVERY, IssueKind::Unknown),
        (rusqlite::ffi::SQLITE_READONLY_ROLLBACK, IssueKind::Unknown),
    ] {
        let receipt = sqlite_receipt(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(code),
            None,
        ));
        assert_eq!(StorageIssue::from_receipt(&receipt).kind, kind);
    }
}

#[test]
fn retry_failure_keeps_the_gate_closed_and_parallel_retry_installs_only_once() {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    fs::write(&path, b"broken original").unwrap();
    let state = Arc::new(StorageRecoveryState::new(path.clone()));
    let installed = Arc::new(AtomicUsize::new(0));
    state.0.lock().unwrap().initialize(|_| {
        installed.fetch_add(1, Ordering::SeqCst);
        Ok(())
    });
    assert_eq!(installed.load(Ordering::SeqCst), 0);
    assert!(!state.allows("settings_set"));
    assert_eq!(fs::read(&path).unwrap(), b"broken original");
    // This test's external repair preserves the original under a new fixture name.
    fs::rename(&path, dir.path().join("preserved-original")).unwrap();
    drop(MetaStore::open(&path).unwrap());
    let workers: Vec<_> = (0..4)
        .map(|_| {
            let state = state.clone();
            let installed = installed.clone();
            std::thread::spawn(move || {
                state.0.lock().unwrap().initialize(|_| {
                    installed.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                })
            })
        })
        .collect();
    for worker in workers {
        worker.join().unwrap();
    }
    assert_eq!(installed.load(Ordering::SeqCst), 1);
    assert!(!state.allows("settings_set"));
    state.mark_editable().unwrap();
    assert!(state.allows("settings_set"));
    assert_eq!(
        fs::read(dir.path().join("preserved-original")).unwrap(),
        b"broken original"
    );
}

#[test]
fn run_event_and_menu_paths_do_not_require_an_uninitialized_meta_store() {
    // These callbacks bypass IPC. Their required non-storage state remains
    // registered before storage initialization; native notifications start after it.
    for source in [
        include_str!("../app_menu.rs"),
        include_str!("../macos_quit.rs"),
        include_str!("../draft_exit.rs"),
        include_str!("../browser_workspace.rs"),
    ] {
        assert!(!requires_meta_store(source));
    }
    let lib = include_str!("../lib.rs");
    let initialize = lib
        .find("storage_recovery::initialize(app.handle())")
        .unwrap();
    for registered in [
        "draft_exit::DraftExit::default()",
        "file_copy_jobs::FileCopyJobs::default()",
        "worktrees::Worktrees::default()",
        "pty::PtyManager::default()",
        "AcpManager::new(",
        "AgentCatalog::new(",
        "NodeRuntimeState::new(",
    ] {
        assert!(lib.find(registered).unwrap() < initialize);
    }
}

fn requires_meta_store(source: &str) -> bool {
    let compact: String = source.chars().filter(|c| !c.is_whitespace()).collect();
    // Match the required method identifier, not the suffix of non-panicking try_state.
    [
        ".state::<MetaStore>",
        ".state::<crate::meta_store::MetaStore>",
    ]
    .iter()
    .any(|call| compact.contains(call))
}

#[test]
fn recovery_source_guard_distinguishes_optional_lookup_from_required_state() {
    for call in [
        "app.state::<MetaStore>()",
        "app\n.state::<crate::meta_store::MetaStore>()",
        "app . state :: < crate :: meta_store :: MetaStore > ()",
    ] {
        assert!(requires_meta_store(call), "must still reject {call}");
    }
    for call in [
        "app.try_state::<MetaStore>()",
        "app.try_state::<crate::meta_store::MetaStore>()",
    ] {
        assert!(
            !requires_meta_store(call),
            "optional lookup is safe: {call}"
        );
    }
}

#[test]
fn a_failed_manifest_promotion_keeps_incomplete_material_without_a_completion_file() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("farfold.sqlite3"), b"retained partial copy").unwrap();
    fs::create_dir(dir.path().join("recovery.json")).unwrap();
    let result = export::complete_manifest(dir.path(), &json!({"version":1,"kind":"snapshot"}));
    assert!(result.is_err());
    assert!(dir.path().join("recovery.incomplete.json").is_file());
    assert!(!dir.path().join("recovery.json").is_file());
    assert_eq!(
        fs::read(dir.path().join("farfold.sqlite3")).unwrap(),
        b"retained partial copy"
    );
}

#[test]
fn structural_damage_after_a_valid_sqlite_header_is_rejected_without_repairing_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    drop(MetaStore::open(&path).unwrap());
    let mut bytes = fs::read(&path).unwrap();
    // The first b-tree page begins immediately after SQLite's 100-byte header.
    bytes[100] = 0xff;
    fs::write(&path, &bytes).unwrap();
    let error = MetaStore::open(&path).err().unwrap();
    assert_eq!(StorageIssue::from_receipt(&error).kind, IssueKind::Corrupt);
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn orphaned_wal_prevents_empty_initialization_and_can_be_preserved_on_its_own() {
    let dir = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let path = dir.path().join("farfold.sqlite3");
    let wal = dir.path().join("farfold.sqlite3-wal");
    fs::write(&wal, b"last remaining recovery material").unwrap();
    let state = StorageRecoveryState::new(path.clone());
    state.0.lock().unwrap().initialize(|_| Ok(()));
    assert!(
        !state.allows("settings_set"),
        "a side file is evidence of prior storage"
    );
    assert!(
        !path.exists(),
        "must not create a blank database over retained side files"
    );
    assert_eq!(fs::read(&wal).unwrap(), b"last remaining recovery material");
    assert!(MetaStore::open(&path).is_err());
    assert!(!path.exists());
    let receipt = export::export(&path, None, output.path()).unwrap();
    assert_eq!(receipt.kind, "unverifiedFiles");
    assert!(!Path::new(&receipt.path).join("farfold.sqlite3").exists());
    assert_eq!(
        fs::read(Path::new(&receipt.path).join("farfold.sqlite3-wal")).unwrap(),
        b"last remaining recovery material"
    );
}

#[test]
fn orphaned_shm_and_journal_also_block_creation_but_similarly_named_files_do_not() {
    for suffix in ["-shm", "-journal"] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("farfold.sqlite3");
        fs::write(dir.path().join(format!("farfold.sqlite3{suffix}")), b"keep").unwrap();
        assert!(MetaStore::open(&path).is_err());
        assert!(!path.exists());
    }
    let dir = tempfile::tempdir().unwrap();
    fs::write(
        dir.path().join("farfold.sqlite3-wal-other"),
        b"unrelated user file",
    )
    .unwrap();
    let path = dir.path().join("farfold.sqlite3");
    assert!(MetaStore::open(&path).is_ok());
    assert_eq!(
        fs::read(dir.path().join("farfold.sqlite3-wal-other")).unwrap(),
        b"unrelated user file"
    );
}

#[test]
fn replacement_change_and_exit_admission_are_mutually_exclusive() {
    let directory = tempfile::tempdir().unwrap();
    let state = StorageRecoveryState::new(directory.path().join("farfold.sqlite3"));
    let change = state.begin_change().unwrap();
    assert!(state.begin_change().is_err());
    assert_eq!(
        state
            .1
            .compare_exchange(AVAILABLE, EXITING, Ordering::SeqCst, Ordering::SeqCst),
        Err(CHANGING)
    );
    change.reserve_exit().unwrap();
    drop(change);
    assert_eq!(state.1.load(Ordering::SeqCst), EXITING);
    assert!(state.begin_change().is_err());
}

#[cfg(target_os = "macos")]
#[test]
fn confirmed_drafts_survive_an_abrupt_writer_exit() {
    use std::io::Write;
    use std::os::unix::process::ExitStatusExt;
    use std::process::Command;
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
    use tauri::webview::InvokeRequest;

    const PREFIX: &str = "farfold-owned-draft-crash-";
    const ATTACHMENT: &[u8] = b"user-selected fixture bytes\n";
    let cwd = std::env::current_dir().unwrap().canonicalize().unwrap();
    let temp = std::env::temp_dir().canonicalize().unwrap();
    if cwd.parent() == Some(temp.as_path())
        && cwd
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(PREFIX)
    {
        let role = fs::read_to_string(cwd.join("role")).unwrap();
        assert!(matches!(role.as_str(), "write" | "recover"));
        let state = StorageRecoveryState::new(MetaStore::default_path(&cwd));
        let app = mock_builder()
            .manage(state)
            .invoke_handler(|invoke| {
                crate::dispatch_storage_command(
                    invoke,
                    tauri::generate_handler![crate::auth::settings_get, crate::auth::settings_set],
                )
            })
            .build(mock_context(noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let storage = app.state::<StorageRecoveryState>();
        storage.0.lock().unwrap().initialize(|store| {
            assert!(app.manage(store));
            Ok(())
        });
        assert!(storage.0.lock().unwrap().status.ready);
        let invoke = |name: &str, body| {
            let response = get_ipc_response(
                &window,
                InvokeRequest {
                    cmd: name.to_owned(),
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: InvokeBody::Json(body),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
            .unwrap();
            response.deserialize::<serde_json::Value>().unwrap()
        };
        let key = "unsentWork.v1";
        if role == "write" {
            storage.mark_editable().unwrap();
            let uri = tauri::Url::from_file_path(cwd.join("note.txt")).unwrap();
            let snapshot = json!({
                "version": 1,
                "composers": {"session:fixture-agent:/fixture:native": {
                    "text": "未发出的原文 D\n保留第二行及末尾空格 ",
                    "attachments": [{"id": "owned-file", "kind": "file", "name": "note.txt",
                                     "uri": uri, "deliveryMode": "location"}]
                }},
                "choice": {"agentId": null, "cwd": null, "service": null, "config": {}},
                "feedback": {},
                "queues": {"fixture-agent:/fixture:native": {
                    "blocks": [[{"type": "text", "text": "A · outcome unknown"}],
                               [{"type": "text", "text": "B · pending"}],
                               [{"type": "text", "text": "C · pending"}]],
                    "uncertainIndex": 0, "outcomeUnknown": true
                }}
            });
            assert_eq!(
                invoke("settings_set", json!({"key": key, "value": snapshot})),
                json!(null)
            );
            let confirmed = invoke("settings_get", json!({"key": key}));
            assert_eq!(confirmed, snapshot);
            println!("P0_WRITER {} {}", std::process::id(), confirmed);
            std::io::stdout().flush().unwrap();
            // Only this isolated test process receives the signal, with SQLite still open.
            unsafe { libc::raise(libc::SIGKILL) };
            unreachable!();
        }
        let recovered = invoke("settings_get", json!({"key": key}));
        let uri = recovered["composers"]["session:fixture-agent:/fixture:native"]["attachments"][0]
            ["uri"]
            .as_str()
            .unwrap();
        let attachment = tauri::Url::parse(uri).unwrap().to_file_path().unwrap();
        assert_eq!(attachment, cwd.join("note.txt"));
        assert_eq!(fs::read(attachment).unwrap(), ATTACHMENT);
        println!("P0_READER {} {}", std::process::id(), recovered);
        return;
    }

    let dir = tempfile::Builder::new()
        .prefix(PREFIX)
        .tempdir_in(temp)
        .unwrap();
    fs::write(dir.path().join("note.txt"), ATTACHMENT).unwrap();
    let run = |role| {
        fs::write(dir.path().join("role"), role).unwrap();
        Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "storage_recovery::tests::confirmed_drafts_survive_an_abrupt_writer_exit",
                "--nocapture",
            ])
            .current_dir(dir.path())
            .output()
            .unwrap()
    };
    let writer = run("write");
    assert_eq!(writer.status.signal(), Some(libc::SIGKILL), "{writer:?}");
    let wal_path = MetaStore::default_path(dir.path()).with_extension("sqlite3-wal");
    let wal_bytes = fs::metadata(wal_path).unwrap().len();
    assert!(wal_bytes > 32);
    let reader = run("recover");
    assert!(reader.status.success(), "{reader:?}");
    fn receipt(output: &[u8], label: &str) -> (u32, serde_json::Value) {
        let raw = std::str::from_utf8(output)
            .unwrap()
            .lines()
            .find_map(|line| line.strip_prefix(label))
            .unwrap();
        let (pid, snapshot) = raw.split_once(' ').unwrap();
        (
            pid.parse().unwrap(),
            serde_json::from_str(snapshot).unwrap(),
        )
    }
    let (writer_pid, before) = receipt(&writer.stdout, "P0_WRITER ");
    let (reader_pid, after) = receipt(&reader.stdout, "P0_READER ");
    assert_ne!(writer_pid, reader_pid);
    assert_eq!(before, after);
    println!(
        "P0_CRASH writer={writer_pid} signal=SIGKILL reader={reader_pid} wal_bytes={wal_bytes} attachment_bytes={}",
        ATTACHMENT.len()
    );
    println!("P0_CRASH_RECOVERED {after}");
}
