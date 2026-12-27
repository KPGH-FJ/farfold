//! Real manager/stdio load handoff plus simulated renderer retirement.
//! The test window is synthetic; no Tauri GUI, Agent/account or RSS claim.
use super::*;
use crate::acp_client::{
    history_admission::{Admission, Policy},
    history_admission_commands::{HistoryAdmissionState, HistoryRequest},
};
use std::sync::Mutex;

#[tokio::test(flavor = "multi_thread")]
async fn service_reconnect_preserves_a_new_owner_between_close_and_open() {
    let f = Fixture::new();
    let opened = f
        .manager
        .open_session(&f.row, &f.cwd, None, vec![], Arc::new(|_| {}), &f.store)
        .await
        .unwrap();
    let native = opened.session_id;
    let original = f
        .manager
        .session_connection(&f.row.id, &f.cwd, &native)
        .unwrap();
    original.life.close(true, None).unwrap();
    f.manager
        .close_session_for_reconnect(&f.row.id, &f.cwd, &native, &original.connection_id)
        .await
        .unwrap();
    assert!(original.life.finished());

    let incoming = f
        .manager
        .open_session(
            &f.row,
            &f.cwd,
            Some(native.clone()),
            vec![],
            Arc::new(|_| {}),
            &f.store,
        )
        .await
        .unwrap();
    assert_ne!(incoming.connection_id, original.connection_id);
    let history = f
        .manager
        .admit_cold_history_for_test(&f.row, &f.cwd, &native, &[], &f.store, None)
        .await
        .unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = events.clone();
    let result = f
        .manager
        .open_session_admitted_with_mcp(
            &f.row,
            &f.cwd,
            Some(native.clone()),
            vec![],
            Arc::new(move |event| sink.lock().unwrap().push(event)),
            &f.store,
            None,
            None,
            None,
            Some(history),
            None,
            None,
            crate::acp_client::session::SessionOpenIntent::ServiceReconnect,
        )
        .await;
    let busy = "AGENT_OPEN_SERVICE_CONNECTION_BUSY";
    assert_eq!(result.err().as_deref(), Some(busy));
    assert!(events.lock().unwrap().is_empty());
    assert_eq!(
        f.manager
            .close_session_for_reconnect(&f.row.id, &f.cwd, &native, &original.connection_id)
            .await,
        Err(busy.into())
    );
    let owner = f
        .manager
        .session_connection(&f.row.id, &f.cwd, &native)
        .unwrap();
    assert_eq!(owner.connection_id, incoming.connection_id);
}

#[tokio::test(flavor = "multi_thread")]
async fn session_open_preflight_failures_notify_only_their_owner_before_loading_history() {
    use crate::acp_client::session_commands::{SessionOpenTarget, validate_session_open_target};
    let mut f = Fixture::new();
    Arc::get_mut(&mut f.manager).unwrap().history_admission = Admission::new(Policy {
        active: 2,
        pending: 4,
        bytes: 8 * 1024 * 1024,
    })
    .unwrap();
    f.connect().await;
    let gate = f.manager.history_admission.clone();
    let unrelated = gate.fixture_owner("window", "unrelated-read", &f.row.id);
    let retained = gate
        .enqueue(unrelated.clone(), 1)
        .unwrap()
        .acquire()
        .await
        .unwrap();
    let unrelated_receipt = gate.arm_renderer(&unrelated).unwrap();
    drop(retained);
    assert_eq!(gate.counts(), (1, 0, 1));

    let notices = Arc::new(Mutex::new(Vec::new()));
    let make_request = |token: &str, agent: &str| {
        let owner = gate.fixture_owner("window", token, agent);
        let original = owner.clone();
        let gate = gate.clone();
        let notices = notices.clone();
        let token = token.to_owned();
        let request = HistoryRequest {
            owner: owner.clone(),
            preparation_bytes: 0,
            requested_cwd: None,
            progress: Arc::new(move |phase| {
                let receipt = match phase {
                    HistoryAdmissionState::Starting => Some(gate.arm_renderer(&original).unwrap()),
                    HistoryAdmissionState::NotStarted => gate.existing_renderer(&original).unwrap(),
                    HistoryAdmissionState::Waiting => None,
                };
                notices
                    .lock()
                    .unwrap()
                    .push((token.clone(), phase, receipt));
                Ok(())
            }),
        };
        (owner, request)
    };
    let absent = f.cwd.join("missing-directory");
    for (token, agent, path, options, error) in [
        (
            "bad-directory",
            f.row.id.as_str(),
            absent.as_path(),
            None,
            "AGENT_WORK_DIRECTORY_UNAVAILABLE",
        ),
        (
            "bad-registration",
            "missing-agent",
            f.cwd.as_path(),
            None,
            "找不到此 Agent",
        ),
        (
            "bad-options",
            f.row.id.as_str(),
            f.cwd.as_path(),
            Some(Value::Array(vec![])),
            "configOptions must be an object of {configId: value}",
        ),
    ] {
        let (_, request) = make_request(token, agent);
        let stored_agent = f
            .store
            .get_agent(agent)
            .unwrap()
            .ok_or_else(|| "找不到此 Agent".into());
        let result = validate_session_open_target(
            std::future::ready(stored_agent),
            path.to_str().unwrap(),
            options,
            Some(&request),
        )
        .await;
        assert_eq!(result.err().as_deref(), Some(error));
        let taken = std::mem::take(&mut *notices.lock().unwrap());
        assert_eq!(taken.len(), 1);
        assert_eq!(taken[0].0, token);
        assert_eq!(taken[0].1, HistoryAdmissionState::NotStarted);
        assert!(taken[0].2.is_none());
        assert_eq!(gate.counts(), (1, 0, 1));
    }

    let (owner, request) = make_request("healthy-read", &f.row.id);
    let SessionOpenTarget {
        row,
        cwd,
        config,
        mut preparation,
    } = validate_session_open_target(
        std::future::ready(Ok(f.row.clone())),
        f.cwd.to_str().unwrap(),
        None,
        Some(&request),
    )
    .await
    .unwrap();
    let (history, ()) = tokio::time::timeout(
        Duration::from_secs(5),
        f.manager.prepare_history_open(
            &row,
            &cwd,
            Some("healthy"),
            &config,
            &f.store,
            None,
            Some(request),
            || {
                preparation.as_mut().unwrap().ready();
            },
        ),
    )
    .await
    .unwrap()
    .unwrap();
    let opened = f
        .manager
        .open_session_admitted_with_mcp(
            &row,
            &cwd,
            Some("healthy".into()),
            config,
            Arc::new(|_| {}),
            &f.store,
            None,
            None,
            None,
            history,
            Some("healthy-read".into()),
            None,
            crate::acp_client::session::SessionOpenIntent::Regular,
        )
        .await
        .unwrap();
    assert_eq!(opened.session_id, "healthy");
    let taken = std::mem::take(&mut *notices.lock().unwrap());
    assert_eq!(taken.len(), 1);
    assert_eq!(taken[0].1, HistoryAdmissionState::Starting);
    let receipt = taken[0].2.as_ref().unwrap();
    assert_eq!(receipt.open_token, "healthy-read");
    assert_eq!(gate.counts().0, 2);
    drop(opened);
    gate.acknowledge_renderer(&owner, receipt.receipt_id)
        .unwrap();
    until(|| gate.counts() == (1, 0, 1)).await;
    gate.acknowledge_renderer(&unrelated, unrelated_receipt.receipt_id)
        .unwrap();
    assert_eq!(gate.counts(), (0, 0, 0));
}

#[cfg(target_os = "macos")]
#[tokio::test(flavor = "multi_thread")]
async fn official_cold_history_retires_only_its_native_and_renderer_owners() {
    use crate::acp_client::session_commands::prepare_official_history;
    let f = Fixture::new();
    let gate = f.manager.history_admission.clone();
    for renderer_first in [false, true] {
        let owner = gate.fixture_owner("checked-window", "checked-thread", &f.row.id);
        let delivery_owner = owner.clone();
        let admission = gate.clone();
        let receipt = Arc::new(Mutex::new(None));
        let delivered = receipt.clone();
        let request = HistoryRequest {
            owner: owner.clone(),
            preparation_bytes: 0,
            requested_cwd: None,
            progress: Arc::new(move |phase| {
                assert_eq!(phase, HistoryAdmissionState::Starting);
                let mut delivered = delivered.lock().unwrap();
                assert!(delivered.is_none());
                *delivered = Some(admission.arm_renderer(&delivery_owner).unwrap());
                Ok(())
            }),
        };
        let native = prepare_official_history(
            &f.manager,
            &f.row,
            &f.cwd,
            "checked-thread",
            &[],
            &f.store,
            request,
        )
        .await
        .unwrap();
        let receipt = receipt.lock().unwrap().take().unwrap();
        assert_eq!(receipt.open_token, "checked-thread");
        let stale = gate.fixture_owner("checked-window", "different-open", &f.row.id);
        assert!(
            gate.acknowledge_renderer(&stale, receipt.receipt_id)
                .is_err()
        );
        if renderer_first {
            gate.acknowledge_renderer(&owner, receipt.receipt_id)
                .unwrap();
            assert_eq!(gate.counts().0, 1);
            drop(native);
        } else {
            drop(native);
            assert_eq!(gate.counts().0, 1);
            gate.acknowledge_renderer(&owner, receipt.receipt_id)
                .unwrap();
        }
        assert_eq!(gate.counts(), (0, 0, 0));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn actual_manager_load_returns_but_the_next_load_waits_for_original_renderer_ack() {
    let mut f = Fixture::new();
    Arc::get_mut(&mut f.manager).unwrap().history_admission = Admission::new(Policy {
        active: 1,
        pending: 4,
        bytes: 8 * 1024 * 1024,
    })
    .unwrap();
    let gate = f.manager.history_admission.clone();
    let receipts = Arc::new(Mutex::new(Vec::new()));
    let request = |token: &str| {
        let owner = gate.fixture_owner("controlled-window", token, &f.row.id);
        let original = owner.clone();
        let admission = gate.clone();
        let received = receipts.clone();
        let progress = Arc::new(move |phase| {
            if phase == HistoryAdmissionState::Starting {
                received
                    .lock()
                    .unwrap()
                    .push(admission.arm_renderer(&original).unwrap());
            }
            Ok(())
        });
        (
            owner.clone(),
            HistoryRequest {
                owner,
                progress,
                preparation_bytes: 0,
                requested_cwd: None,
            },
        )
    };
    let (first_owner, first) = request("first");
    let permit = f
        .manager
        .admit_cold_history(&f.row, &f.cwd, "first", &[], &f.store, None, first)
        .await
        .unwrap();
    let values = Arc::new(Mutex::new(Vec::<Value>::new()));
    let sink = values.clone();
    let opened = f
        .manager
        .open_session_admitted_with_mcp(
            &f.row,
            &f.cwd,
            Some("first".into()),
            vec![],
            Arc::new(move |event| sink.lock().unwrap().push(event)),
            &f.store,
            None,
            None,
            None,
            Some(permit),
            None,
            None,
            crate::acp_client::session::SessionOpenIntent::Regular,
        )
        .await
        .unwrap();
    assert!(
        values
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["update"]["content"]["text"] == "old-load")
    );
    drop(opened);
    assert_eq!(gate.counts().0, 1);
    let (_second_owner, second) = request("second");
    let manager = f.manager.clone();
    let row = f.row.clone();
    let cwd = f.cwd.clone();
    let store = f.store.clone();
    let pending = tokio::spawn(async move {
        manager
            .admit_cold_history(&row, &cwd, "second", &[], &store, None, second)
            .await
    });
    until(|| gate.counts().1 == 1).await;
    assert!(!pending.is_finished());
    assert_eq!(gate.counts().0, 1);
    let receipt_id = receipts.lock().unwrap()[0].receipt_id;
    gate.acknowledge_renderer(&first_owner, receipt_id).unwrap();
    let second = tokio::time::timeout(Duration::from_secs(5), pending)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let second_owner = gate.fixture_owner("controlled-window", "second", &f.row.id);
    let second_receipt = receipts.lock().unwrap()[1].receipt_id;
    drop(second);
    gate.acknowledge_renderer(&second_owner, second_receipt)
        .unwrap();
    assert_eq!(gate.counts(), (0, 0, 0));
}

#[tokio::test]
async fn original_queued_metadata_failure_notifies_before_transport_but_still_requires_its_renderer_fact()
 {
    use crate::acp_client::history_admission_commands::HistoryPreparation;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let mut f = Fixture::new();
    Arc::get_mut(&mut f.manager).unwrap().history_admission = Admission::new(Policy {
        active: 1,
        pending: 4,
        bytes: 8 * 1024 * 1024,
    })
    .unwrap();
    let gate = f.manager.history_admission.clone();
    let hold = gate
        .enqueue(gate.fixture_owner("other", "hold", "other"), 1)
        .unwrap()
        .acquire()
        .await
        .unwrap();
    let owner = gate.fixture_owner("window", "stale-metadata", &f.row.id);
    let observed_owner = owner.clone();
    let admission = gate.clone();
    let phases = Arc::new(Mutex::new(Vec::new()));
    let receipts = Arc::new(Mutex::new(Vec::new()));
    let observed = phases.clone();
    let delivered = receipts.clone();
    let request = HistoryRequest {
        owner: owner.clone(),
        preparation_bytes: 0,
        requested_cwd: None,
        progress: Arc::new(move |phase| {
            observed.lock().unwrap().push(phase);
            match phase {
                HistoryAdmissionState::Starting => delivered
                    .lock()
                    .unwrap()
                    .push(admission.arm_renderer(&observed_owner).unwrap().receipt_id),
                HistoryAdmissionState::NotStarted => {
                    if let Some(receipt) = admission.existing_renderer(&observed_owner).unwrap() {
                        delivered.lock().unwrap().push(receipt.receipt_id);
                    }
                }
                HistoryAdmissionState::Waiting => {}
            }
            Ok(())
        }),
    };
    let mut preparation = HistoryPreparation::new(request.progress.clone());
    let prepared = AtomicUsize::new(0);
    let mut opening = Box::pin(f.manager.prepare_history_open(
        &f.row,
        &f.cwd,
        Some("stale"),
        &[],
        &f.store,
        None,
        Some(request),
        || {
            preparation.ready(); // the exact same pre-transport disarm seam
            prepared.fetch_add(1, Ordering::SeqCst);
        },
    ));
    tokio::select! { result=&mut opening=>panic!("unexpected pregrant result: {}",result.is_ok()), _=until(|| gate.counts().1 == 1)=>{} }
    let mut changed = f.row.clone();
    changed.args.push("--changed-before-grant".into());
    f.store.replace_agent_launch(&changed).unwrap();
    drop(hold);
    assert!(opening.await.err().unwrap().contains("设置已变化"));
    drop(preparation);
    assert_eq!(prepared.load(Ordering::SeqCst), 0);
    assert!(f.manager.lock().unwrap().is_empty());
    assert_eq!(
        *phases.lock().unwrap(),
        vec![
            HistoryAdmissionState::Waiting,
            HistoryAdmissionState::Starting,
            HistoryAdmissionState::NotStarted
        ]
    );
    let receipts = receipts.lock().unwrap().clone();
    assert_eq!(receipts.len(), 2);
    assert_eq!(receipts[0], receipts[1]);
    assert_eq!(gate.counts().0, 1);
    gate.acknowledge_renderer(&owner, receipts[0]).unwrap();
    assert_eq!(gate.counts(), (0, 0, 0));
}

#[tokio::test]
async fn actual_preview_ack_does_not_consume_its_exact_native_close_receipt_or_make_it_a_normal_thread()
 {
    use crate::acp_client::history_admission_commands::HistoryPreparation;
    let f = Fixture::new();
    let gate = f.manager.history_admission.clone();
    let owner = gate.fixture_owner("window", "preview-read", &f.row.id);
    let original = owner.clone();
    let admission = gate.clone();
    let ids = Arc::new(Mutex::new(Vec::new()));
    let seen = ids.clone();
    let request = HistoryRequest {
        owner: owner.clone(),
        preparation_bytes: 0,
        requested_cwd: None,
        progress: Arc::new(move |phase| {
            if phase == HistoryAdmissionState::Starting {
                seen.lock()
                    .unwrap()
                    .push(admission.arm_renderer(&original).unwrap().receipt_id);
            }
            Ok(())
        }),
    };
    let mut preparation = HistoryPreparation::new(request.progress.clone());
    let permit = f
        .manager
        .admit_cold_history(&f.row, &f.cwd, "preview", &[], &f.store, None, request)
        .await
        .unwrap();
    preparation.ready();
    let received = Arc::new(Mutex::new(Vec::<Value>::new()));
    let events = received.clone();
    let channel = tauri::ipc::Channel::new(move |body| {
        events.lock().unwrap().push(body.deserialize::<Value>()?);
        Ok(())
    });
    let preview = crate::acp_client::session_discovery::open_import_preview(
        &f.manager,
        &f.store,
        &f.row,
        &f.cwd,
        "preview".into(),
        "native-preview-close".into(),
        "owned-preview-open",
        channel,
        Some(permit),
    )
    .await
    .unwrap();
    assert_eq!(preview.preview_token, "native-preview-close");
    assert!(
        received
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["kind"] == "history_preview_complete"
                && event["previewToken"] == "native-preview-close"
                && event["openToken"] == "owned-preview-open")
    );
    gate.acknowledge_renderer(&owner, ids.lock().unwrap()[0])
        .unwrap();
    assert_eq!(gate.counts(), (0, 0, 0));
    let connection = f
        .manager
        .session_connection(&f.row.id, &f.cwd, "preview")
        .unwrap();
    assert_eq!(
        connection
            .sessions
            .lock()
            .unwrap()
            .get("preview")
            .unwrap()
            .preview_token
            .as_deref(),
        Some("native-preview-close")
    );
    assert!(
        f.manager
            .close_session_owned(&f.row.id, &f.cwd, "preview", Some("wrong-token"))
            .await
            .is_err()
    );
    assert!(
        f.manager
            .session_connection(&f.row.id, &f.cwd, "preview")
            .is_ok()
    );
    f.manager
        .close_session_owned(&f.row.id, &f.cwd, "preview", Some(&preview.preview_token))
        .await
        .unwrap();
}
