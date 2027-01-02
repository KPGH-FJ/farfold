//! Actual stdio peers exercise process ownership; no installed Agent is launched.
use super::*;
use crate::acp_client::manager::ConnectionPurpose;
use std::sync::atomic::Ordering;

fn distinct_sessions(f: &Fixture) {
    std::fs::write(
        f.cwd.join("peer.py"),
        PEER.replace(
            "os.environ.get('FIXTURE_SESSION','fixture')",
            "str(os.getpid())",
        ),
    )
    .unwrap();
}

async fn open(f: &Fixture) -> (String, Arc<std::sync::Mutex<Vec<Value>>>) {
    let events = Arc::new(std::sync::Mutex::new(Vec::new()));
    let captured = events.clone();
    let opened = f
        .manager
        .open_session(
            &f.row,
            &f.cwd,
            None,
            vec![],
            Arc::new(move |value| captured.lock().unwrap().push(value)),
            &f.store,
        )
        .await
        .unwrap();
    (opened.session_id, events)
}

#[tokio::test(flavor = "multi_thread")]
async fn same_agent_directory_and_source_isolate_processes_stop_and_preparation() {
    let f = Fixture::new();
    distinct_sessions(&f);
    f.connect().await;
    let preparation = f.manager.live_connection(&f.row.id, &f.cwd).unwrap();
    let (a, events_a) = open(&f).await;
    let (b, events_b) = open(&f).await;
    let first = f.manager.session_connection(&f.row.id, &f.cwd, &a).unwrap();
    let second = f.manager.session_connection(&f.row.id, &f.cwd, &b).unwrap();
    assert_ne!(first.connection_id, second.connection_id);
    assert_ne!(
        first.child_pid.load(Ordering::SeqCst),
        second.child_pid.load(Ordering::SeqCst)
    );
    assert_ne!(first.connection_id, preparation.connection_id);
    let statuses = f.manager.status(&f.row.id).unwrap();
    assert_eq!(statuses.len(), 3);
    assert_eq!(
        statuses
            .iter()
            .filter(|status| status.purpose == ConnectionPurpose::Conversation)
            .count(),
        2
    );
    for (id, events) in [(&a, &events_a), (&b, &events_b)] {
        f.manager
            .session_prompt(
                &f.row.id,
                &f.cwd,
                id,
                serde_json::from_value(json!([{"type":"text","text":"ask"}])).unwrap(),
            )
            .await
            .unwrap();
        until(|| {
            events
                .lock()
                .unwrap()
                .iter()
                .filter(|event| event["kind"] == "elicitation")
                .count()
                == 2
        })
        .await;
    }
    assert_eq!(f.manager.pending_elicitations.lock().unwrap().len(), 4);
    assert!(
        f.manager
            .disconnect_selected(&f.row.id, None, None)
            .await
            .is_err()
    );
    // Refreshing account information only replaces the preparation process.
    f.manager
        .recheck_authentication(&f.row.id, &f.cwd, &f.store)
        .await
        .unwrap();
    assert_ne!(
        crate::platform_tests::process_check(preparation.child_pid.load(Ordering::SeqCst) as i32),
        0
    );
    for connection in [&first, &second] {
        assert_eq!(
            connection.state.load(Ordering::SeqCst),
            crate::acp_client::manager::STATE_READY
        );
        assert_eq!(connection.life.work.load(Ordering::SeqCst), 3);
    }
    f.manager
        .session_cancel(&f.row.id, &f.cwd, &a)
        .await
        .unwrap();
    until(|| {
        events_a
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["kind"] == "turnEnd")
    })
    .await;
    assert!(
        !events_b
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["kind"] == "turnEnd")
    );
    assert_eq!(f.manager.pending_elicitations.lock().unwrap().len(), 2);
    assert!(
        f.manager
            .disconnect_selected(&f.row.id, None, Some(&first.connection_id))
            .await
            .unwrap()
    );
    assert_eq!(
        crate::platform_tests::process_check(second.child_pid.load(Ordering::SeqCst) as i32),
        0
    );
    assert!(f.manager.live_connection(&f.row.id, &f.cwd).is_ok());
    f.manager
        .session_cancel(&f.row.id, &f.cwd, &b)
        .await
        .unwrap();
    until(|| {
        events_b
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["kind"] == "turnEnd")
    })
    .await;
    assert!(
        f.manager
            .disconnect_selected(&f.row.id, None, None)
            .await
            .unwrap()
    );
    assert!(f.manager.status(&f.row.id).unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn independent_profile_cannot_be_tested_through_a_preparation_peer() {
    use crate::acp_client::session::SessionOpenIntent;
    for (before_read, intent) in [
        (true, SessionOpenIntent::Preparation),
        (false, SessionOpenIntent::Preparation),
        (false, SessionOpenIntent::Regular),
    ] {
        let mut f = Fixture::new();
        f.row.id = "registry:codex-acp".into();
        f.row.source = "registry".into();
        f.store.insert_agent(&f.row).unwrap();
        let profile = f.cwd.join("codex-app-server");
        if before_read {
            std::fs::create_dir(&profile).unwrap();
        }
        let opened = f
            .manager
            .open_session_admitted_with_mcp(
                &f.row,
                &f.cwd,
                None,
                vec![],
                Arc::new(|_| {}),
                &f.store,
                None,
                None,
                None,
                None,
                None,
                None,
                intent,
            )
            .await
            .expect("the original connection can still read model options");
        if !before_read {
            std::fs::create_dir(&profile).unwrap();
        }
        let result = f
            .manager
            .session_prompt(
                &f.row.id,
                &f.cwd,
                &opened.session_id,
                serde_json::from_value(json!([{"type":"text","text":"test"}])).unwrap(),
            )
            .await;
        assert_eq!(
            result.unwrap_err(),
            "FAILED: 请在新对话中核对独立登录和权限后再发送"
        );
        assert!(f.store.list_sessions().unwrap().is_empty());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_existing_conversation_keeps_its_peer_after_independent_profile_setup() {
    let mut f = Fixture::new();
    f.row.id = "registry:codex-acp".into();
    f.row.source = "registry".into();
    f.store.insert_agent(&f.row).unwrap();
    std::fs::write(
        f.cwd.join("peer.py"),
        PEER.replace(
            "  prompt=m",
            "  reply(m,{'stopReason':'end_turn'})\n  continue",
        ),
    )
    .unwrap();
    let (id, events) = open(&f).await;
    for turn in 1..=2 {
        if turn == 2 {
            std::fs::create_dir(f.cwd.join("codex-app-server")).unwrap();
        }
        f.manager
            .session_prompt(
                &f.row.id,
                &f.cwd,
                &id,
                serde_json::from_value(json!([{"type":"text","text":"follow up"}])).unwrap(),
            )
            .await
            .unwrap();
        until(|| {
            events
                .lock()
                .unwrap()
                .iter()
                .filter(|event| event["kind"] == "turnEnd" && event["stopReason"] == "end_turn")
                .count()
                == turn
        })
        .await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn profile_change_reserves_both_registrations_and_keeps_the_original_idle_peer() {
    let mut f = Fixture::new();
    f.row.id = "registry:codex-acp".into();
    f.row.source = "registry".into();
    f.store.insert_agent(&f.row).unwrap();
    let (id, _) = open(&f).await;
    let peer = f
        .manager
        .session_connection(&f.row.id, &f.cwd, &id)
        .unwrap();
    let mut other = f.row.clone();
    other.id = "codex".into();
    other.command = f.cwd.join("other").to_string_lossy().into_owned();
    other.args.clear();
    let reserve = || {
        f.manager
            .reserve_preparation_action(&other, &other.command, &["logout".into()])
    };
    let active = peer.life.work().unwrap();
    assert!(reserve().is_err());
    drop(active);
    let scope = reserve().unwrap();
    assert!(peer.life.work().is_err());
    assert!(f.manager.reserve_account_change(&f.row.id).is_err());
    scope.retire_profile_copies().await.unwrap();
    drop(scope);
    assert!(peer.life.work().is_ok());
    assert_eq!(
        f.manager
            .session_connection(&f.row.id, &f.cwd, &id)
            .unwrap()
            .connection_id,
        peer.connection_id
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn rejected_existing_settings_preparation_reaps_only_its_new_process() {
    use crate::acp_client::session::SessionOpenIntent;

    let f = Fixture::new();
    f.connect().await;
    let preparation = f.manager.live_connection(&f.row.id, &f.cwd).unwrap();
    let open_with_intent = |intent| {
        f.manager.open_session_admitted_with_mcp(
            &f.row,
            &f.cwd,
            None,
            vec![],
            Arc::new(|_| {}),
            &f.store,
            None,
            None,
            None,
            None,
            None,
            None,
            intent,
        )
    };
    let existing_id = open_with_intent(SessionOpenIntent::Preparation)
        .await
        .unwrap()
        .session_id;
    let existing = f
        .manager
        .session_connection(&f.row.id, &f.cwd, &existing_id)
        .unwrap();

    let script = PEER.replace(
        "elif method=='session/new': reply(m,{'sessionId':os.environ.get('FIXTURE_SESSION','fixture'),'configOptions':[]})",
        "elif method=='session/new':\n  with open(sys.argv[1]+'_rejected_pid','w') as output: output.write(str(os.getpid())+' '+str(os.getppid()))\n  with open(sys.argv[1]+'_error_code') as value: code=int(value.read())\n  send({'id':m['id'],'error':{'code':code,'message':'AUTH_REQUIRED'}})",
    );
    std::fs::write(f.cwd.join("peer.py"), script).unwrap();

    let registered_roots = || {
        let mut roots: Vec<i32> = f
            .manager
            .lock()
            .unwrap()
            .values()
            .map(|connection| connection.child_pid.load(Ordering::SeqCst) as i32)
            .collect();
        roots.sort_unstable();
        roots
    };
    for (intent, code, expected_error, reaped) in [
        (
            SessionOpenIntent::Preparation,
            -32000,
            "AUTH_REQUIRED",
            true,
        ),
        (SessionOpenIntent::Regular, -32000, "AUTH_REQUIRED", false),
        (
            SessionOpenIntent::Preparation,
            -32603,
            "会话未能打开，请重试",
            false,
        ),
    ] {
        let earlier_roots = registered_roots();
        std::fs::write(f.cwd.join("listed_error_code"), code.to_string()).unwrap();
        let attempt = open_with_intent(intent).await;
        assert_eq!(attempt.err().as_deref(), Some(expected_error));
        let witness = std::fs::read_to_string(f.cwd.join("listed_rejected_pid")).unwrap();
        let (pid, parent) = witness.split_once(' ').unwrap();
        let rejected_pid: i32 = pid.parse().unwrap();
        let peer_parent: i32 = parent.parse().unwrap();
        let exited = crate::platform_tests::process_check(rejected_pid) != 0;
        // A Windows Python redirector may be the process launched by the manager.
        // A direct interpreter reports the test process as its parent.
        let launch_root = if cfg!(windows) && peer_parent != std::process::id() as i32 {
            peer_parent
        } else {
            rejected_pid
        };
        assert!(!earlier_roots.contains(&launch_root));
        let root_exited = crate::platform_tests::process_check(launch_root) != 0;
        let registered = registered_roots();
        eprintln!(
            "FARFOLD_RETURN_CASE {}",
            serde_json::json!({
                "intent": if intent == SessionOpenIntent::Preparation { "preparation" } else { "regular" },
                "responseCode": code, "expectedError": expected_error, "expectedReaped": reaped,
                "peerPid": rejected_pid, "peerParentPid": peer_parent,
                "peerExited": exited, "launchRootPid": launch_root, "rootExited": root_exited,
                "registeredRootPids": registered
            })
        );
        assert_eq!(exited, reaped);
        assert_eq!(root_exited, reaped);
        assert_eq!(registered.contains(&launch_root), !reaped);
        assert!(earlier_roots.iter().all(|pid| registered.contains(pid)));
    }

    for connection in [preparation, existing] {
        assert_eq!(
            crate::platform_tests::process_check(connection.child_pid.load(Ordering::SeqCst) as i32),
            0,
        );
    }
    f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn pending_new_retains_its_process_and_blocks_another_new_until_response() {
    let f = Fixture::new();
    distinct_sessions(&f);
    let script = std::fs::read_to_string(f.cwd.join("peer.py")).unwrap().replace(
        "elif method=='session/new': reply(m,",
        "elif method=='session/new':\n  with open(sys.argv[1]+'_new.tmp','w') as published: published.write(str(os.getpid()))\n  os.replace(sys.argv[1]+'_new.tmp', sys.argv[1]+'_new')\n  while not os.path.exists(sys.argv[1]+'_release'): time.sleep(.005)\n  reply(m,",
    );
    std::fs::write(f.cwd.join("peer.py"), script).unwrap();
    let mut opening =
        Box::pin(
            f.manager
                .open_session(&f.row, &f.cwd, None, vec![], Arc::new(|_| {}), &f.store),
        );
    tokio::select! {
        result = &mut opening => panic!("unexpected completion: {}", result.is_ok()),
        _ = until(|| f.cwd.join("listed_new").exists()) => {}
    }
    drop(opening);
    let pid: i32 = std::fs::read_to_string(f.cwd.join("listed_new"))
        .unwrap()
        .parse()
        .unwrap();
    let connection = f.manager.lock().unwrap().values().next().unwrap().clone();
    assert!(!connection.life.close(false, Some(Duration::ZERO)).unwrap());
    assert!(
        f.manager
            .open_session(&f.row, &f.cwd, None, vec![], Arc::new(|_| {}), &f.store)
            .await
            .is_err()
    );
    assert_eq!(f.manager.status(&f.row.id).unwrap().len(), 1);
    assert_eq!(crate::platform_tests::process_check(pid), 0);
    std::fs::write(f.cwd.join("listed_release"), "release").unwrap();
    until(|| {
        f.manager
            .opening_sessions
            .reserve_open(&f.row.id, &f.cwd, None)
            .is_ok()
    })
    .await;
    // The abandoned successful creation remains owned until explicit shutdown.
    assert!(!connection.life.close(false, Some(Duration::ZERO)).unwrap());
    assert!(
        f.manager
            .open_session(
                &f.row,
                &f.cwd,
                Some(pid.to_string()),
                vec![],
                Arc::new(|_| {}),
                &f.store,
            )
            .await
            .is_err()
    );
    let (next, _) = open(&f).await;
    assert_ne!(next, pid.to_string());
    f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
    assert_ne!(crate::platform_tests::process_check(pid), 0);
    let restored = f
        .manager
        .open_session(
            &f.row,
            &f.cwd,
            Some(pid.to_string()),
            vec![],
            Arc::new(|_| {}),
            &f.store,
        )
        .await
        .unwrap();
    assert_eq!(restored.session_id, pid.to_string());
    f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn colliding_native_id_cannot_replace_existing_route_or_index() {
    let f = Fixture::new();
    let (id, _) = open(&f).await;
    let first = f
        .manager
        .session_connection(&f.row.id, &f.cwd, &id)
        .unwrap();
    let row_id =
        crate::acp_client::session_index::session_row_id(&f.row.id, &f.cwd.to_string_lossy(), &id);
    let before = f.store.get_session(&row_id).unwrap();
    let failure = f
        .manager
        .open_session(&f.row, &f.cwd, None, vec![], Arc::new(|_| {}), &f.store)
        .await;
    assert!(failure.err().unwrap().contains("标识已被使用"));
    assert_eq!(f.store.get_session(&row_id).unwrap(), before);
    assert_eq!(
        f.manager
            .session_connection(&f.row.id, &f.cwd, &id)
            .unwrap()
            .connection_id,
        first.connection_id
    );
    let owners: Vec<_> = f.manager.lock().unwrap().values().cloned().collect();
    assert_eq!(owners.len(), 2);
    for owner in &owners {
        assert!(!owner.life.close(false, Some(Duration::ZERO)).unwrap());
    }
    f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn cold_new_collision_preserves_history_and_keeps_remote_creation_owned() {
    let f = Fixture::new();
    let (id, _) = open(&f).await;
    let row_id =
        crate::acp_client::session_index::session_row_id(&f.row.id, &f.cwd.to_string_lossy(), &id);
    crate::acp_client::session_index::touch_session_row(
        &f.store,
        &f.row.id,
        &f.cwd.to_string_lossy(),
        &id,
        Some("preserved history"),
        None,
    )
    .unwrap();
    let before = f.store.get_session(&row_id).unwrap();
    f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
    assert!(f.manager.status(&f.row.id).unwrap().is_empty());
    let failure = f
        .manager
        .open_session(&f.row, &f.cwd, None, vec![], Arc::new(|_| {}), &f.store)
        .await
        .err()
        .unwrap();
    assert!(failure.contains("已有历史记录"));
    assert_eq!(f.store.get_session(&row_id).unwrap(), before);
    assert!(
        f.manager
            .session_owner(&f.row.id, &f.cwd, &id)
            .unwrap()
            .is_none()
    );
    let connection = f.manager.lock().unwrap().values().next().unwrap().clone();
    let pid = connection.child_pid.load(Ordering::SeqCst);
    assert!(!connection.life.close(false, Some(Duration::ZERO)).unwrap());
    assert_eq!(crate::platform_tests::process_check(pid as i32), 0);
    f.manager
        .disconnect_selected(&f.row.id, None, Some(&connection.connection_id))
        .await
        .unwrap();
    assert_ne!(crate::platform_tests::process_check(pid as i32), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn failed_new_validation_keeps_known_identity_until_exact_process_reaping() {
    let f = Fixture::new();
    f.connect().await;
    let connection = f.manager.live_connection(&f.row.id, &f.cwd).unwrap();
    let (result, receive) = tokio::sync::oneshot::channel();
    connection
        .send_reserved(
            crate::acp_client::manager::ManagerCommand::OpenSession {
                fork_owned: false,
                purpose: crate::acp_client::open_purpose::OpenPurpose::Conversation,
                native_session_id: None,
                preview_token: None,
                opening_token: None,
                recorded_config: None,
                config_store: Box::new(crate::acp_client::model_guard::ConfigStore {
                    store: f.store.clone(),
                    agent_id: f.row.id.clone(),
                    cwd: f.cwd.to_string_lossy().into(),
                    service_record: None,
                    expected_model: None,
                    verified_permission_option: true,
                }),
                config_options: vec![],
                mcp: None,
                browser_unavailable: None,
                events: Arc::new(|_| {}),
                result,
            },
            Some(
                f.manager
                    .opening_sessions
                    .reserve_open(&f.row.id, &f.cwd, None)
                    .unwrap(),
            ),
        )
        .unwrap();
    let failure = receive.await.unwrap().unwrap().accept();
    assert!(failure.is_err());
    assert!(
        f.manager
            .session_owner(&f.row.id, &f.cwd, "fixture")
            .unwrap()
            .is_none()
    );
    let mut alias = f.row.clone();
    alias.id = "failed-open-alias".into();
    f.store.insert_agent(&alias).unwrap();
    f.manager.connect(&alias, &f.cwd, &f.store).await.unwrap();
    assert!(f.manager.reserve_account_change(&alias.id).is_err());
    let before = f.manager.status(&f.row.id).unwrap();
    assert_eq!(before.len(), 1);
    assert!(
        f.manager
            .open_session(
                &f.row,
                &f.cwd,
                Some("fixture".into()),
                vec![],
                Arc::new(|_| {}),
                &f.store,
            )
            .await
            .is_err()
    );
    assert_eq!(f.manager.status(&f.row.id).unwrap(), before);
    f.manager
        .disconnect_selected(&f.row.id, None, Some(&before[0].connection_id))
        .await
        .unwrap();
    assert!(f.manager.reserve_account_change(&alias.id).is_ok());
    let restored = f
        .manager
        .open_session(
            &f.row,
            &f.cwd,
            Some("fixture".into()),
            vec![],
            Arc::new(|_| {}),
            &f.store,
        )
        .await
        .unwrap();
    assert_eq!(restored.session_id, "fixture");
    f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn precise_view_hold_and_restore_keep_connection_purposes_separate() {
    let f = Fixture::new();
    distinct_sessions(&f);
    f.connect().await;
    let preparation = f.manager.live_connection(&f.row.id, &f.cwd).unwrap();
    let (id, _) = open(&f).await;
    let original = f
        .manager
        .session_connection(&f.row.id, &f.cwd, &id)
        .unwrap();
    assert!(
        f.manager
            .hold_connection_exact(
                &f.row.id,
                &f.cwd,
                None,
                Some(&original.connection_id),
                "main",
                "thread",
                true
            )
            .unwrap()
    );
    f.manager
        .close_session(&f.row.id, &f.cwd, &id)
        .await
        .unwrap();
    assert!(!original.life.close(false, Some(Duration::ZERO)).unwrap());
    assert!(
        f.manager
            .hold_connection(&f.row.id, &f.cwd, None, "main", "setup", true)
            .unwrap()
    );
    assert!(
        !f.manager
            .hold_connection_exact(
                &f.row.id,
                &f.cwd,
                Some("wrong-source"),
                Some(&original.connection_id),
                "main",
                "thread",
                false
            )
            .unwrap()
    );
    assert!(
        f.manager
            .hold_connection_exact(
                &f.row.id,
                &f.cwd,
                None,
                Some(&original.connection_id),
                "main",
                "thread",
                false
            )
            .unwrap()
    );
    assert!(original.life.close(false, Some(Duration::ZERO)).unwrap());
    original.life.closed().await.unwrap();
    assert!(!preparation.life.close(false, Some(Duration::ZERO)).unwrap());
    let restored = f
        .manager
        .open_session(
            &f.row,
            &f.cwd,
            Some(id.clone()),
            vec![],
            Arc::new(|_| {}),
            &f.store,
        )
        .await
        .unwrap();
    assert_eq!(restored.session_id, id);
    let owner = f
        .manager
        .session_connection(&f.row.id, &f.cwd, &id)
        .unwrap();
    assert_ne!(owner.connection_id, original.connection_id);
    assert_ne!(owner.connection_id, preparation.connection_id);
    f.manager.disconnect(&f.row.id, &f.cwd).await.unwrap();
}
