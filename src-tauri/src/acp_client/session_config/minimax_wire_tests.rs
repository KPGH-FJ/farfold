//! The synthetic ACP peer never reads user files or launches a real Agent.
use crate::{
    acp_client::{manager::AcpManager, pump::SessionSink, session_index},
    meta_store::{AgentRow, MetaStore},
};
use serde_json::{Value, json};
use std::{fs, path::Path, sync::Arc, time::Duration};
use tokio::{sync::mpsc, time::timeout};

const PEER: &str = r#"
const fs = require("node:fs");
const release = require("./package.json").version;
const expected = release === "0.9.4" ? ["acp","--no-ptc"] : ["acp"];
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(expected)) process.exit(13);
const input = require("node:readline").createInterface({ input: process.stdin });
const send = x => console.log(JSON.stringify({jsonrpc:"2.0", ...x}));
const model = {id:"model", name:"Model", type:"select",category:"model",
  currentValue:"fixture",options:[{name:"Fixture",value:"fixture"}]};
const configOptions = [{id:"permissionMode", name:"Permission mode", type:"select",
  category:"_permission", currentValue:"auto",options:[{name:"Auto",value:"auto"}]}, model];
input.on("line", line => {
  const {id,method,params} = JSON.parse(line);
  if(id == null) return;
  if(process.env.MAVIS_LOCAL_RUNTIME_DISABLE_TOOLS !== "1") process.exit(12);
  fs.appendFileSync("operations",method+"\n");
  let result={};
  if (method==="initialize") result={protocolVersion:1,agentInfo:{name:"minimax-code",version:"0.8.1"},
    agentCapabilities:{loadSession:true, promptCapabilities:{image:true}}};
  if (method==="session/new") result={sessionId:"sample",configOptions};
  if (method==="session/load") {
    result={configOptions};
    for (const role of ["user","agent"]) send({method:"session/update",params:{sessionId:params.sessionId,
      update:{sessionUpdate:role+"_message_chunk",content:{type:"text",text:"sample"}}}});
  }
  if (method==="session/set_config_option") result={configOptions};
  if (method==="session/prompt") {
    send({method:"session/update",params:{sessionId:params.sessionId,
      update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"reply"}}}});
    result={stopReason:"end_turn"};
  }
  send({id,result});
});
"#;

fn fixture(root: &Path) -> AgentRow {
    release_fixture(root, "0.8.1", "0.8.1")
}

fn release_fixture(root: &Path, version: &str, actual: &str) -> AgentRow {
    let package = root.join("node_modules/@minimax-ai/code-acp");
    fs::create_dir_all(&package).unwrap();
    fs::write(
        package.join("package.json"),
        json!({"name":"@minimax-ai/code-acp","version":version,"bin":{"code-acp":"acp.js"}})
            .to_string(),
    )
    .unwrap();
    let script = package.join("acp.js");
    fs::write(&script, PEER.replace("0.8.1", actual)).unwrap();
    #[cfg(windows)]
    let script = Path::new(crate::node_runtime::script_argument(&script, None).unwrap());
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|dir| dir.join(format!("node{}", std::env::consts::EXE_SUFFIX)))
        .find(|exe| exe.is_file())
        .expect("test Node executable")
        .canonicalize()
        .unwrap();
    AgentRow {
        id: "registry:minimax-code".into(),
        name: "Fixture".into(),
        source: "registry".into(),
        command: node.to_string_lossy().into_owned(),
        args: vec![script.to_string_lossy().into_owned(), "acp".into()],
        env: vec![("MAVIS_LOCAL_RUNTIME_DISABLE_TOOLS".into(), "0".into())],
        version: Some(version.into()),
        handshake: None,
        created_at: 0,
        updated_at: 0,
    }
}

#[test]
fn minimax_protection_checks_the_launch_and_preserves_other_processes() {
    use super::Dialect;
    use super::minimax::protect;
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path().canonicalize().unwrap();
    let mut row = fixture(&root);
    let command = || {
        let mut command = std::process::Command::new(&row.command);
        command.args(&row.args);
        command
    };
    assert_eq!(Dialect::minimax_launch(&row).unwrap(), Some("0.8.1"));
    assert!(protect(command().env("MCODE_ACP_TARGET_VERSION", "other"), "0.8.1").is_err());
    assert!(protect(command().arg("other"), "0.8.1").is_err());
    assert!(protect(&mut command(), "0.8.1").is_ok());
    fs::write(
        root.join("node_modules/@minimax-ai/code-acp/package.json"),
        "{}",
    )
    .unwrap();
    assert!(protect(&mut command(), "0.8.1").is_err());
    row.version = None;
    row.source = "custom".into();
    assert!(Dialect::minimax_launch(&row).is_err());
    row.id = "other".into();
    assert_eq!(Dialect::minimax_launch(&row).unwrap(), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn minimax_guarded_process_supports_cold_text_and_never_loads_old_work() {
    guarded_roundtrip("0.8.1").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn minimax_ptc_release_disables_both_tools_and_inline_programs_after_restart() {
    guarded_roundtrip("0.9.4").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn minimax_mixed_reviewed_versions_never_open_a_session() {
    for (selection, manifest, actual, starts) in [
        ("0.8.1", "0.9.4", "0.9.4", false),
        ("0.9.4", "0.8.1", "0.8.1", false),
        ("0.8.1", "0.8.1", "0.9.4", true),
        ("0.9.4", "0.9.4", "0.8.1", true),
    ] {
        let folder = tempfile::tempdir().unwrap();
        let cwd = folder.path().canonicalize().unwrap();
        let store = MetaStore::open(&cwd.join("index.db")).unwrap();
        let mut row = release_fixture(&cwd, manifest, actual);
        row.version = Some(selection.into());
        store.insert_agent(&row).unwrap();
        let manager = AcpManager::new(cwd.join("logs"), cwd.clone());
        assert!(
            manager
                .open_session(&row, &cwd, None, vec![], Arc::new(|_| {}), &store)
                .await
                .is_err()
        );
        let ops = fs::read_to_string(cwd.join("operations")).unwrap_or_default();
        assert_eq!(
            ops,
            if starts { "initialize\n" } else { "" },
            "{selection} / {manifest} / {actual}"
        );
        manager.stop_for_shutdown();
    }
}

async fn guarded_roundtrip(version: &str) {
    let folder = tempfile::tempdir().unwrap();
    let cwd = folder.path().canonicalize().unwrap();
    let store = MetaStore::open(&cwd.join("index.db")).unwrap();
    let row = release_fixture(&cwd, version, version);
    store.insert_agent(&row).unwrap();
    let manager = AcpManager::new(cwd.join("logs"), cwd.clone());
    let (tx, mut rx) = mpsc::unbounded_channel();
    let events: SessionSink = Arc::new(move |e| {
        let _ = tx.send(e);
    });
    let calls = || fs::read_to_string(cwd.join("operations")).unwrap();
    for id in [None, Some("sample".to_string())] {
        let session = manager
            .open_session(&row, &cwd, id.clone(), vec![], events.clone(), &store)
            .await
            .unwrap();
        assert_eq!(session.session_id, "sample");
        let block = |b: Value| serde_json::from_value(json!([b])).unwrap();
        assert!(
            manager
                .session_prompt(
                    &row.id,
                    &cwd,
                    "sample",
                    block(json!({"type":"image","data":"YQ==","mimeType":"image/png"}))
                )
                .await
                .is_err()
        );
        manager
            .session_prompt(
                &row.id,
                &cwd,
                "sample",
                block(json!({"type":"text","text":"sample"})),
            )
            .await
            .unwrap_or_else(|error| panic!("text on {id:?}: {error} after {}", calls()));
        timeout(Duration::from_secs(10), async {
            loop {
                let e = rx.recv().await.unwrap();
                if e["kind"] == "turnEnd" {
                    assert_eq!(e["stopReason"], "end_turn");
                    break;
                }
            }
        })
        .await
        .unwrap();
        manager.disconnect(&row.id, &cwd).await.unwrap();
    }
    assert_eq!(
        calls().lines().filter(|s| *s == "session/prompt").count(),
        2
    );
    assert_eq!(calls().lines().filter(|s| *s == "session/load").count(), 1);
    let saved = session_index::session_row_id(&row.id, &cwd.to_string_lossy(), "sample");
    let mut config = store
        .get_session(&saved)
        .unwrap()
        .unwrap()
        .config_options
        .unwrap();
    assert_eq!(
        config
            .as_object_mut()
            .unwrap()
            .remove(super::minimax::TEXT_ONLY),
        Some(json!(true))
    );
    session_index::touch_session_row(
        &store,
        &row.id,
        &cwd.to_string_lossy(),
        "legacy",
        None,
        Some(config),
    )
    .unwrap();
    let old = manager
        .open_session(&row, &cwd, Some("legacy".into()), vec![], events, &store)
        .await;
    assert!(old.is_err_and(|e| e.contains("后台工作")));
    assert_eq!(calls().lines().filter(|s| *s == "session/load").count(), 1);
    manager.stop_for_shutdown();
}
