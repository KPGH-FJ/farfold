//! A temporary executable implements the ACP peer. No installed Agent, registry,
//! user account, or model request is required for this path.
use super::{check_candidate, prepare_discovered};
use crate::acp_client::{manager::AcpManager, preparation};
use crate::agent_catalog::AgentCatalog;
use crate::agent_discovery::discover_paths;
use crate::meta_store::MetaStore;
use serde_json::json;
use std::{fs, sync::Arc};

const PEER: &str = r#"
import json, sys
if sys.argv[1:] == ['--version']:
    print('1.2.3')
    sys.exit(0)
assert sys.argv[1:] == ['acp']
models = [{'id': 'model', 'name': 'Model', 'type': 'select', 'category': 'model',
           'currentValue': 'existing/selected',
           'options': [{'value': 'existing/other', 'name': 'Other'},
                       {'value': 'existing/selected', 'name': 'Already selected'}]}]
for line in sys.stdin:
    message = json.loads(line)
    method = message.get('method')
    if method == 'initialize':
        result = {'protocolVersion': 1, 'agentCapabilities': {}, 'authMethods': [],
                  'agentInfo': {'name': 'OpenCode', 'version': '1.2.3'}}
    elif method == 'session/new':
        result = {'sessionId': 'local', 'configOptions': models}
    elif method == 'session/set_config_option':
        params = message['params']
        assert params['sessionId'] == 'local' and params['configId'] == 'model'
        assert params['value'] == 'existing/other'
        models[0]['currentValue'] = params['value']
        result = {'configOptions': models}
    elif 'id' not in message:
        continue
    else:
        raise AssertionError(method)
    print(json.dumps({'jsonrpc': '2.0', 'id': message['id'], 'result': result}), flush=True)
"#;

struct Connections(AcpManager);
impl Drop for Connections {
    fn drop(&mut self) {
        self.0.stop_for_shutdown();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn discovered_opencode_connects_with_existing_models_without_installation() {
    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let bin = cwd.join("已有程序 with spaces").join(".opencode/bin");
    let data = cwd.join("app-data");
    fs::create_dir_all(&bin).unwrap();
    fs::create_dir(&data).unwrap();
    let catalog = AgentCatalog::new(data.clone());
    let database = data.join("meta.sqlite3");
    let store = MetaStore::open(&database).unwrap();
    assert!(discover_paths(std::slice::from_ref(&bin)).is_empty());
    assert!(store.list_agents().unwrap().is_empty());

    // Simulate clicking Connect as soon as local paths are published,
    // before either the background version probe or a registry refresh.
    let executable = crate::platform_tests::python_peer(&bin, "opencode", PEER);
    let mut discovered = discover_paths(&[bin]);
    assert_eq!(discovered.len(), 1);
    let local = discovered.pop().unwrap();
    assert_eq!(local.agent_id, "opencode");
    assert_eq!(local.path, executable.to_str().unwrap());
    assert!(local.version.is_none());
    let probe = Connections(AcpManager::new(data.join("logs"), data.clone()));
    let lease =
        crate::install_job::begin("test-direct-choice", tauri::ipc::Channel::new(|_| Ok(())))
            .unwrap();
    catalog.publish_local(vec![local.clone()]);
    let candidate = prepare_discovered(&local.agent_id, &local.path).unwrap();
    assert!(store.get_agent(&local.agent_id).unwrap().is_none());
    check_candidate(
        (&probe.0, &store, &catalog),
        candidate,
        None,
        None,
        lease.job.clone(),
        None,
        None,
    )
    .await
    .unwrap();
    assert!(!probe.0.candidate_pending(&local.agent_id).unwrap());
    drop(lease);
    drop(probe);

    // A fresh store must recover the same external target with no registry cache.
    let store = MetaStore::open(&database).unwrap();
    let agent = store.get_agent("opencode").unwrap().unwrap();
    assert_eq!(agent.command, executable.to_str().unwrap());
    assert_eq!(agent.args, ["acp"]);
    assert_eq!(agent.source, "discovered");
    assert_eq!(agent.version.as_deref(), Some("1.2.3"));
    assert!(agent.env.is_empty());
    let preparation =
        preparation::preparation_with_catalog(&agent.id, Some(&agent), &data, &catalog).unwrap();
    assert!(preparation.dependencies.is_empty());
    preparation::require_dependencies(&agent).unwrap();

    let connections = Connections(AcpManager::new(data.join("logs"), data.clone()));
    let manager = &connections.0;
    let status = manager.connect(&agent, &cwd, &store).await.unwrap();
    assert_eq!(status.state, "ready");
    assert_eq!(status.agent_name.as_deref(), Some("OpenCode"));
    assert!(status.service_context.is_none());
    let connected = store.get_agent(&agent.id).unwrap().unwrap();
    assert_eq!(
        connected.handshake.as_ref().unwrap()["agentInfo"]["version"],
        "1.2.3"
    );

    let opened = manager
        .open_session(&connected, &cwd, None, vec![], Arc::new(|_| {}), &store)
        .await
        .unwrap();
    let options = opened.config_options.unwrap();
    assert_eq!(options[0]["currentValue"], "existing/selected");
    assert_eq!(options[0]["options"][0]["value"], "existing/other");
    let changed = manager
        .session_set_config(
            &agent.id,
            &cwd,
            &opened.session_id,
            "model",
            json!("existing/other"),
        )
        .await
        .unwrap();
    assert_eq!(
        changed["configOptions"][0]["currentValue"],
        "existing/other"
    );
    assert!(changed["service"].is_null());
    assert!(manager.disconnect(&agent.id, &cwd).await.unwrap());

    let installs = crate::installations::inventory(&store, &catalog, &agent.id).unwrap();
    assert_eq!(installs.len(), 1);
    assert_eq!(installs[0].command, agent.command);
    assert_eq!(installs[0].source, "external");
    assert!(installs[0].managed_root.is_none());
    assert!(!data.join("agent-installations").exists());
    assert!(!data.join("registry-cache.json").exists());
}

// The shell may see the link name in $0. Both the link and its target live
// beside the same marker, so either invocation is observable.
fn redirect_to_marker(program: &std::path::Path) -> std::path::PathBuf {
    use std::os::unix::fs::symlink;
    let other = program.with_file_name("other");
    fs::write(&other, "#!/bin/sh\n: > \"${0%/*}/replacement-ran\"\n").unwrap();
    crate::process_platform::set_executable(&other).unwrap();
    fs::remove_file(program).unwrap();
    symlink(other, program).unwrap();
    program.with_file_name("replacement-ran")
}

#[test]
fn changed_local_path_never_probes_or_registers_a_replacement() {
    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let store = MetaStore::open(&cwd.join("meta.sqlite3")).unwrap();
    let program = cwd.join("opencode");
    fs::write(&program, "#!/bin/sh\necho 1.2.3\n").unwrap();
    crate::process_platform::set_executable(&program).unwrap();
    let local = crate::agent_discovery::discover_paths(std::slice::from_ref(&cwd)).remove(0);
    let marker = redirect_to_marker(&program);
    let result = prepare_discovered(&local.agent_id, &local.path);
    assert!(!marker.try_exists().unwrap());
    assert_eq!(result.unwrap_err(), "AGENT_LOCAL_PROGRAM_CHANGED");
    assert!(store.get_agent(&local.agent_id).unwrap().is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn changed_local_path_after_version_check_blocks_probe_and_saved_launch() {
    for saved in [false, true] {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().canonicalize().unwrap();
        let store = MetaStore::open(&cwd.join("meta.sqlite3")).unwrap();
        let program = crate::platform_tests::python_peer(&cwd, "opencode", PEER);
        let row = prepare_discovered("opencode", program.to_str().unwrap()).unwrap();
        assert_eq!(row.version.as_deref(), Some("1.2.3"));
        if saved {
            store.insert_agent(&row).unwrap();
        }
        let manager = Connections(AcpManager::new(cwd.join("logs"), cwd.clone()));
        let marker = redirect_to_marker(&program);
        let result = if saved {
            manager.0.connect(&row, &cwd, &store).await.map(|_| ())
        } else {
            let _guard = crate::install_job::configuration_guard(&row.id).await;
            manager
                .0
                .probe_launch(&row, &store, std::future::pending())
                .await
        };
        assert!(!marker.try_exists().unwrap());
        assert_eq!(
            result.unwrap_err(),
            crate::agent_discovery::LOCAL_PROGRAM_CHANGED
        );
        assert!(!manager.0.candidate_pending(&row.id).unwrap());
        assert_eq!(store.get_agent(&row.id).unwrap(), saved.then_some(row));
    }
}

#[test]
fn changed_local_path_during_version_check_has_to_be_selected_again() {
    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let store = MetaStore::open(&cwd.join("meta.sqlite3")).unwrap();
    let program = cwd.join("opencode");
    fs::write(
        &program,
        "#!/bin/sh\nmv \"$0\" \"$0.moved\" && ln -s \"$0.moved\" \"$0\"\necho 1.2.3\n",
    )
    .unwrap();
    crate::process_platform::set_executable(&program).unwrap();
    let result = prepare_discovered("opencode", program.to_str().unwrap());
    assert!(program.is_symlink());
    assert_eq!(result.unwrap_err(), "AGENT_LOCAL_PROGRAM_CHANGED");
    assert!(store.get_agent("opencode").unwrap().is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn incompatible_first_program_leaves_another_local_choice_available() {
    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let store = MetaStore::open(&cwd.join("meta.sqlite3")).unwrap();
    let incompatible = crate::platform_tests::python_peer(
        &cwd,
        "opencode",
        "import sys\nif sys.argv[1:] == ['--version']: print('1.0.0')\nsys.exit(0)",
    );
    let other = cwd.join("other");
    fs::create_dir(&other).unwrap();
    let good = crate::platform_tests::python_peer(&other, "opencode", PEER);
    let found = crate::agent_discovery::discover_paths(&[cwd.clone(), other]);
    assert_eq!(found.len(), 2);
    assert_eq!(found[0].path, incompatible.to_str().unwrap());
    assert_eq!(found[1].path, good.to_str().unwrap());
    let probe = Connections(AcpManager::new(cwd.join("logs"), cwd.clone()));
    let lease =
        crate::install_job::begin("test-rejected-choice", tauri::ipc::Channel::new(|_| Ok(())))
            .unwrap();
    let catalog = AgentCatalog::new(cwd.clone());
    catalog.publish_local(found.clone());
    let first = check_candidate(
        (&probe.0, &store, &catalog),
        prepare_discovered("opencode", &found[0].path).unwrap(),
        None,
        None,
        lease.job.clone(),
        None,
        None,
    )
    .await;
    assert!(first.is_err());
    assert!(store.get_agent("opencode").unwrap().is_none());
    assert!(!probe.0.candidate_pending("opencode").unwrap());
    drop(lease);
    let lease =
        crate::install_job::begin("test-rejected-choice", tauri::ipc::Channel::new(|_| Ok(())))
            .unwrap();
    let second = check_candidate(
        (&probe.0, &store, &catalog),
        prepare_discovered("opencode", &found[1].path).unwrap(),
        None,
        None,
        lease.job.clone(),
        None,
        None,
    )
    .await
    .unwrap();
    assert_eq!(second.command, found[1].path);
    assert_eq!(
        store.get_agent("opencode").unwrap().unwrap().command,
        second.command
    );
    assert!(!cwd.join("agent-installations").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn local_selection_changed_at_activation_cannot_write_a_registration() {
    for (rescan, switching) in [(false, false), (true, false), (false, true)] {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().canonicalize().unwrap();
        let store = MetaStore::open(&cwd.join("meta.sqlite3")).unwrap();
        let program = crate::platform_tests::python_peer(&cwd, "opencode", PEER);
        let candidate = prepare_discovered("opencode", program.to_str().unwrap()).unwrap();
        let previous = switching.then(|| {
            let mut original = candidate.clone();
            let saved = cwd.join("saved-program");
            fs::copy(&program, &saved).unwrap();
            original.command = saved.to_str().unwrap().into();
            store.insert_agent(&original).unwrap();
            store.get_agent(&original.id).unwrap().unwrap()
        });
        let catalog = Arc::new(AgentCatalog::new(cwd.clone()));
        catalog.publish_local(discover_paths(std::slice::from_ref(&cwd)));
        let probe = Connections(AcpManager::new(cwd.join("logs"), cwd.clone()));
        let changed = catalog.clone();
        // Progress fires after the probe and the last check outside the
        // transaction. Invalidate just this selection without a timer.
        let channel = tauri::ipc::Channel::new(move |body| {
            if body.deserialize::<serde_json::Value>()?["stage"] == "activate" {
                if rescan {
                    changed.publish_local(Vec::new());
                } else {
                    redirect_to_marker(&program);
                }
            }
            Ok(())
        });
        let lease = crate::install_job::begin("test-local-activation", channel).unwrap();
        let result = check_candidate(
            (&probe.0, &store, &catalog),
            candidate,
            previous.clone(),
            None,
            lease.job.clone(),
            None,
            None,
        )
        .await;
        assert_eq!(
            result.unwrap_err(),
            crate::agent_discovery::LOCAL_PROGRAM_CHANGED
        );
        if rescan {
            assert!(catalog.discovered_cached().unwrap().is_empty());
        } else {
            assert!(cwd.join("opencode").is_symlink());
        }
        assert!(!cwd.join("replacement-ran").try_exists().unwrap());
        assert!(!probe.0.candidate_pending("opencode").unwrap());
        assert_eq!(store.get_agent("opencode").unwrap(), previous);
        assert!(
            store
                .get_setting("installPrevious.opencode")
                .unwrap()
                .is_none()
        );
        assert!(store.get_setting("installations.v1").unwrap().is_none());
    }
}

#[test]
fn redirected_program_cannot_receive_a_late_handshake() {
    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let store = MetaStore::open(&cwd.join("meta.sqlite3")).unwrap();
    let program = crate::platform_tests::python_peer(&cwd, "opencode", PEER);
    let row = prepare_discovered("opencode", program.to_str().unwrap()).unwrap();
    store.insert_agent(&row).unwrap();
    let original = json!({"protocolVersion":1});
    let validate = || crate::agent_discovery::current_discovery_path(&row.command).map(|_| ());
    store
        .set_agent_handshake_checked(&row, &original, validate)
        .unwrap();
    let late = store.set_agent_handshake_checked(&row, &json!({"late": true}), || {
        redirect_to_marker(&program);
        validate()
    });
    assert_eq!(
        late.unwrap_err(),
        crate::agent_discovery::LOCAL_PROGRAM_CHANGED
    );
    let saved = store.get_agent(&row.id).unwrap().unwrap();
    assert_eq!(saved.command, row.command);
    assert_eq!(saved.handshake, Some(original));
    assert!(!cwd.join("replacement-ran").try_exists().unwrap());
}

#[tokio::test]
async fn retained_installation_must_pass_initialize_after_remove_and_does_not_restore_authorization()
 {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().canonicalize().unwrap();
    let catalog = AgentCatalog::new(data.clone());
    let store = MetaStore::open(&data.join("store.db")).unwrap();
    let parent = crate::managed_paths::prepare_agent_parent(&data, "opencode").unwrap();
    let root = parent.join("install-retained");
    fs::create_dir(&root).unwrap();
    let program = crate::platform_tests::python_peer(&root, "opencode", PEER);
    let mut old = prepare_discovered("opencode", program.to_str().unwrap()).unwrap();
    old.source = "registry".into();
    old.env.push(("REMOVED_OPTION".into(), "old".into()));
    old.handshake = Some(json!({"stale":true}));
    store.insert_agent(&old).unwrap();
    crate::installations::record(&store, &old, &root).unwrap();
    crate::installations::remember_before_remove(&store, &catalog, "opencode").unwrap();
    crate::credentials::revoke_agent(&store, "opencode").unwrap();
    store.remove_agent("opencode").unwrap();
    let probe = Connections(AcpManager::new(data.join("logs"), data.clone()));
    let lease =
        crate::install_job::begin("test-retained-peer", tauri::ipc::Channel::new(|_| Ok(())))
            .unwrap();
    let item = crate::installations::inventory(&store, &catalog, "opencode")
        .unwrap()
        .pop()
        .unwrap();
    for usable in [false, true] {
        crate::platform_tests::python_peer(
            &root,
            "opencode",
            if usable { PEER } else { "raise SystemExit(1)" },
        );
        let (row, proof) =
            crate::installations::Retained::review(item.clone(), data.clone(), &catalog).unwrap();
        let result = check_candidate(
            (&probe.0, &store, &catalog),
            row,
            None,
            None,
            lease.job.clone(),
            None,
            Some(super::FirstChoice::Retained(Box::new(proof))),
        )
        .await;
        assert_eq!(result.is_ok(), usable, "{result:?}");
        assert_eq!(store.get_agent("opencode").unwrap().is_some(), usable);
        assert!(!probe.0.candidate_pending("opencode").unwrap());
    }
    let restored = store.get_agent("opencode").unwrap().unwrap();
    assert!(restored.env.is_empty() && restored.handshake.is_none());
    assert_eq!(restored.command, old.command);
    assert_eq!(
        crate::installations::inventory(&store, &catalog, "opencode")
            .unwrap()
            .len(),
        1
    );
}
