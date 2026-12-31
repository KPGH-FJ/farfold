//! The lowest common open rejects an MCP offer before starting any peer.
use super::*;
use crate::acp_client::{
    open_purpose::OpenPurpose,
    transient_mcp::{SessionMcpOwner, TransientMcpOpen},
};
use agent_client_protocol::schema::v1::McpServerStdio;
use std::sync::atomic::AtomicBool;

#[derive(Default)]
struct Owner(AtomicBool);
impl SessionMcpOwner for Owner {
    fn bind_session(&self, _: &str) -> Result<(), String> {
        Ok(())
    }
    fn set_prompt_active(&self, _: bool) {}
    fn fork_admissible(&self) -> bool {
        true
    }
    fn revoke(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

#[tokio::test]
async fn search_read_preview_lowest_mcp_admission_never_starts_a_peer() {
    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let script = cwd.join("peer.py");
    std::fs::write(&script, r#"
import sys,json,os
open(os.path.join(os.path.dirname(__file__),'unexpected-start'),'w').write('started')
for line in sys.stdin:
 m=json.loads(line)
 if 'id' in m:
  result={'protocolVersion':1,'agentCapabilities':{'loadSession':True},'authMethods':[]} if m.get('method')=='initialize' else {'configOptions':[]}
  print(json.dumps({'jsonrpc':'2.0','id':m['id'],'result':result}),flush=True)
"#).unwrap();
    let store = MetaStore::open(&cwd.join("meta.db")).unwrap();
    let agent = AgentRow {
        id: "readonly-mcp-fixture".into(),
        name: "Fixture".into(),
        source: "custom".into(),
        command: crate::platform_tests::python(),
        args: vec!["-u".into(), script.to_string_lossy().into()],
        env: vec![],
        version: None,
        handshake: None,
        created_at: 0,
        updated_at: 0,
    };
    store.insert_agent(&agent).unwrap();
    let manager = AcpManager::new(cwd.join("logs"), cwd.clone());
    let owner = Arc::new(Owner::default());
    let offer = TransientMcpOpen::new(
        McpServerStdio::new("controlled-read-reject", "/controlled-not-executed-mcp"),
        owner.clone(),
    );
    let opened = manager
        .open_session_owned_with_mcp(
            &agent,
            &cwd,
            Some("history".into()),
            vec![],
            Arc::new(|_| {}),
            &store,
            None,
            Some("read-mcp-token".into()),
            OpenPurpose::SearchReadOnly,
            Some(crate::acp_client::browser_capability::OpenOffer::Prepared(
                offer,
            )),
            None,
            None,
            None,
            None,
            None,
            crate::acp_client::session::SessionOpenIntent::Regular,
        )
        .await;
    manager.stop_for_shutdown();
    assert!(opened.is_err());
    assert!(
        manager.lock().unwrap().is_empty(),
        "invalid read must not create a connection"
    );
    assert!(!cwd.join("unexpected-start").exists());
    assert!(
        owner.0.load(Ordering::SeqCst),
        "the rejected offer is revoked without binding"
    );
    assert!(store.list_sessions().unwrap().is_empty());
}

#[tokio::test]
async fn saved_codex_work_source_enters_original_account_check_without_starting_a_peer() {
    use crate::meta_store::codex_app_server::Owner as WorkOwner;
    use serde_json::json;

    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let store = MetaStore::open(&cwd.join("meta.db")).unwrap();
    let agent = AgentRow {
        id: "work-restore-fixture".into(),
        name: "Fixture".into(),
        source: "custom".into(),
        command: cwd.join("must-not-start").to_string_lossy().into_owned(),
        args: vec![],
        env: vec![],
        version: None,
        handshake: None,
        created_at: 0,
        updated_at: 0,
    };
    store.insert_agent(&agent).unwrap();
    let manager = AcpManager::new(cwd.join("logs"), cwd.clone());
    let owner = WorkOwner {
        model: "fixture-model".into(),
        effort: "high".into(),
        account_digest: "synthetic".into(),
        workspace_write: false,
        read_only_work: true,
        first_text: None,
    };
    let work_account_error = "AGENT_OPEN_ACCOUNT_UNCONFIRMED";
    #[cfg(windows)]
    {
        let result = crate::acp_client::codex_work::connect(
            &manager,
            &agent,
            &cwd,
            &store,
            None,
            &[],
            crate::meta_store::codex_app_server::WorkScope::WorkspaceWrite,
            None,
        )
        .await;
        assert_eq!(
            result.err().as_deref(),
            Some("未能确认官方账号、模型和工作文件夹权限，请重新检查")
        );
        assert!(manager.lock().unwrap().is_empty());
    }
    let existing = json!({"_farfoldService":{"kind":"existing"}});
    let configured = json!({"_farfoldService":{
        "kind":"configured",
        "identity":{"id":"fixture-source","fingerprint":"fixture","model":"fixture-model"}
    }});
    let selection = crate::credentials::ServiceSelection {
        id: "alternate-source".into(),
        model: "fixture-model".into(),
        revision: None,
    };
    for (native, saved, chosen, error) in [
        ("existing", Some(existing.clone()), None, work_account_error),
        ("legacy", None, None, work_account_error),
        (
            "other",
            Some(configured),
            None,
            "无法确认这段对话的账号来源",
        ),
        (
            "override",
            Some(existing),
            Some(selection),
            "无法确认这段对话的账号来源",
        ),
    ] {
        let row = crate::meta_store::SessionRow {
            id: crate::acp_client::session_index::session_row_id(
                &agent.id,
                &cwd.to_string_lossy(),
                native,
            ),
            agent_id: agent.id.clone(),
            cwd: cwd.to_string_lossy().into_owned(),
            native_session_id: Some(native.into()),
            title: None,
            config_options: saved,
            pinned: false,
            archived: false,
            created_at: 0,
            updated_at: 0,
        };
        store.insert_codex_app_server_session(&row, &owner).unwrap();
        let result = manager
            .open_session_owned_with_mcp(
                &agent,
                &cwd,
                Some(native.into()),
                vec![],
                Arc::new(|_| {}),
                &store,
                chosen,
                None,
                OpenPurpose::Conversation,
                None,
                None,
                None,
                None,
                None,
                None,
                SessionOpenIntent::OfficialWork(
                    crate::meta_store::codex_app_server::WorkScope::ReadOnly,
                ),
            )
            .await;
        assert_eq!(result.err().as_deref(), Some(error), "{native}");
        assert!(manager.lock().unwrap().is_empty());
    }
}
