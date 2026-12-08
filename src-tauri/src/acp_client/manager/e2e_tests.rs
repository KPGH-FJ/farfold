use super::*;
use crate::acp_client::pump::SessionSink;

fn opencode_row() -> AgentRow {
    AgentRow {
        id: "opencode".to_string(),
        name: "OpenCode".to_string(),
        source: "test".to_string(),
        command: crate::agent_discovery::find_binary(
            "opencode",
            &crate::agent_discovery::candidate_dirs(),
        )
        .expect("This manual test requires an installed OpenCode executable")
        .to_string_lossy()
        .into_owned(),
        args: vec!["acp".to_string()],
        env: vec![],
        version: None,
        handshake: None,
        created_at: 0,
        updated_at: 0,
    }
}

/// The app's own resume path end-to-end: connect → session/new →
/// session/load on the same native id, with pid registration +
/// supervised shutdown around it.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a real agent binary; run manually"]
async fn e2e_connect_new_and_resume_session() {
    let dir = tempfile::tempdir().expect("tempdir");
    let store = MetaStore::open(&dir.path().join("farfold.sqlite3")).expect("store");
    let data_dir = dir.path().join("data");
    std::fs::create_dir_all(&data_dir).expect("data dir");
    let manager = AcpManager::new(dir.path().join("logs"), data_dir.clone());
    let cwd = Path::new("/private/tmp");
    let events: SessionSink = Arc::new(|_| {});
    let row = opencode_row();
    store.insert_agent(&row).unwrap();

    let opened = manager
        .open_session(&row, cwd, None, vec![], events.clone(), &store)
        .await
        .expect("session/new");

    // Resume happens on a fresh connection (restart shape): drop the
    // connection, then open by native id → session/load on a new
    // agent process.
    manager
        .disconnect("opencode", cwd)
        .await
        .expect("disconnect");
    std::thread::sleep(std::time::Duration::from_millis(500));
    let resumed = manager
        .open_session(
            &row,
            cwd,
            Some(opened.session_id.clone()),
            vec![],
            events,
            &store,
        )
        .await
        .expect("session/load");
    assert_eq!(resumed.session_id, opened.session_id);

    // The spawned agent was registered in pids.json.
    let pids = std::fs::read_to_string(data_dir.join("pids.json")).expect("pids.json");
    assert!(pids.contains("\"pid\""), "{pids}");
    manager.stop_for_shutdown();
}

/// Fidelity check: a real prompt that writes a file must surface
/// `tool_call` updates with `diff` content (the artifact pane's source
/// now that client fs/terminal capabilities are off), permissions are
/// auto-answered like the UI would, and `session/load` must replay
/// transcript updates on a fresh connection.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires a real agent binary; run manually"]
async fn e2e_prompt_tool_diff_and_replay() {
    use agent_client_protocol::schema::v1::{ContentBlock, TextContent};

    let dir = tempfile::tempdir().expect("tempdir");
    let work = dir.path().join("work");
    std::fs::create_dir_all(&work).expect("workdir");
    // Edit an existing file: `write` (create) carries no oldString so
    // agents emit no diff for it; `edit` does — that is what the
    // artifact pane renders.
    std::fs::write(work.join("e2e_probe.txt"), "old content").unwrap();
    let store = MetaStore::open(&dir.path().join("farfold.sqlite3")).expect("store");
    let manager = AcpManager::new(dir.path().join("logs"), dir.path().join("data"));
    let seen = Arc::new(Mutex::new(Vec::<serde_json::Value>::new()));
    let seen_for_sink = seen.clone();
    let events: SessionSink = Arc::new(move |value| seen_for_sink.lock().unwrap().push(value));
    let row = opencode_row();
    store.insert_agent(&row).unwrap();

    let opened = manager
        .open_session(&row, &work, None, vec![], events.clone(), &store)
        .await
        .expect("session/new");
    manager
        .session_prompt(
            "opencode",
            &work,
            &opened.session_id,
            vec![ContentBlock::Text(TextContent::new(
                "Use your file read and edit tools to replace old content in \
                 e2e_probe.txt with exactly \"hello\". Do not use shell or terminal \
                 tools. Do not modify other files. Then reply with just: done",
            ))],
        )
        .await
        .expect("prompt sent");

    // Wait for turnEnd while auto-answering permission requests the
    // way the approval UI would (first allow* option).
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(180);
    let mut answered: std::collections::HashSet<String> = Default::default();
    let mut turn_ended = false;
    while std::time::Instant::now() < deadline && !turn_ended {
        let pending: Vec<(String, String)> = seen
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| {
                if e.get("kind")?.as_str()? != "permissionRequest" {
                    return None;
                }
                let request_id = e.get("requestId")?.as_str()?.to_string();
                let option = e
                    .get("options")?
                    .as_array()?
                    .iter()
                    .find(|o| {
                        o.get("kind")
                            .and_then(serde_json::Value::as_str)
                            .is_some_and(|k| k.starts_with("allow"))
                    })?
                    .get("optionId")?
                    .as_str()?
                    .to_string();
                Some((request_id, option))
            })
            .collect();
        for (request_id, option_id) in pending {
            if answered.insert(request_id.clone()) {
                let _ = manager.permission_respond(&request_id, &option_id, &opened.session_id);
            }
        }
        turn_ended = seen
            .lock()
            .unwrap()
            .iter()
            .any(|e| e.get("kind").and_then(serde_json::Value::as_str) == Some("turnEnd"));
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    assert!(turn_ended, "no turnEnd within 180s");
    assert!(
        work.join("e2e_probe.txt").exists(),
        "agent did not create the probe file"
    );
    assert_eq!(
        std::fs::read_to_string(work.join("e2e_probe.txt"))
            .unwrap()
            .trim(),
        "hello"
    );
    {
        let updates = seen.lock().unwrap();
        // The artifact pane renders file writes from `type:"diff"` content
        // or, for agents that don't emit diff blocks, from an `edit`-kind
        // call whose rawInput carries filePath + new content.
        let saw_write_evidence = updates.iter().any(|e| {
            let u = match e.get("update") {
                Some(u) => u,
                None => return false,
            };
            let diff_content = u
                .get("content")
                .and_then(serde_json::Value::as_array)
                .is_some_and(|content| {
                    content
                        .iter()
                        .any(|c| c.get("type").and_then(serde_json::Value::as_str) == Some("diff"))
                });
            let edit_input = u.get("kind").and_then(serde_json::Value::as_str) == Some("edit")
                && u.pointer("/rawInput/filePath").is_some()
                && (u.pointer("/rawInput/content").is_some()
                    || u.pointer("/rawInput/newString").is_some());
            diff_content || edit_input
        });
        if !saw_write_evidence {
            eprintln!(
                "event stream: {}",
                serde_json::to_string_pretty(&*updates).unwrap_or_default()
            );
        }
        assert!(
            saw_write_evidence,
            "no diff content or edit rawInput in event stream"
        );
    }

    // Resume on a fresh connection: session/load must replay updates.
    manager
        .disconnect("opencode", &work)
        .await
        .expect("disconnect");
    std::thread::sleep(std::time::Duration::from_millis(500));
    seen.lock().unwrap().clear();
    let resumed = manager
        .open_session(
            &row,
            &work,
            Some(opened.session_id.clone()),
            vec![],
            events,
            &store,
        )
        .await
        .expect("session/load");
    assert_eq!(resumed.session_id, opened.session_id);
    let replayed = seen.lock().unwrap().iter().any(|e| {
        matches!(
            e.pointer("/update/sessionUpdate")
                .and_then(serde_json::Value::as_str),
            Some("user_message_chunk" | "agent_message_chunk" | "tool_call")
        )
    });
    assert!(replayed, "session/load replayed no transcript updates");
    manager.stop_for_shutdown();
}
