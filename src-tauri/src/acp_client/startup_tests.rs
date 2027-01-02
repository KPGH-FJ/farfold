//! Real controlled subprocesses; these do not execute an external Agent.
#![cfg(unix)]
use super::*;
use crate::acp_client::service_connection::{PreparedService, ServiceContext};

fn selected_fixture_service() -> PreparedService {
    PreparedService {
        environment: Default::default(),
        context: ServiceContext {
            identity: crate::credentials::ServiceIdentity {
                id: "fixture-service".into(),
                fingerprint: "fixture-fingerprint".into(),
                model: "fixture-model".into(),
            },
            revision: "fixture-revision".into(),
            model_id: "fixture-model".into(),
        },
        delivery: None,
        relay: None,
    }
}

const CANARY: &str = "fixture-sensitive-startup-canary";

fn startup_fixture(action: &str) -> Fixture {
    let fixture = Fixture::new();
    let code = PEER.replace(
        "  elif '--reject-init' in sys.argv: send({'id':m['id'],'error':{'code':-32602,'message':'incompatible fixture'}})",
        &format!("  elif '--reject-init' in sys.argv: {action}"),
    );
    assert_ne!(code, PEER);
    std::fs::write(fixture.cwd.join("peer.py"), code).unwrap();
    fixture
}

fn assert_old_target_and_safe_diagnostics(fixture: &Fixture) {
    assert_eq!(
        fixture.store.get_agent(&fixture.row.id).unwrap().unwrap(),
        fixture.row
    );
    assert!(!fixture.manager.candidate_pending(&fixture.row.id).unwrap());
    assert!(fixture.manager.status(&fixture.row.id).unwrap().is_empty());
    for path in std::fs::read_dir(fixture.cwd.join("logs")).unwrap() {
        let body = std::fs::read_to_string(path.unwrap().path()).unwrap();
        assert!(!body.contains(CANARY));
        assert!(!body.contains("sensitive-file.py"));
    }
}

async fn failed_candidate(fixture: &Fixture) -> String {
    let mut candidate = fixture.row.clone();
    candidate.args.push("--reject-init".into());
    fixture
        .manager
        .probe_launch(&candidate, &fixture.store, std::future::pending())
        .await
        .unwrap_err()
}

#[tokio::test(flavor = "multi_thread")]
async fn startup_failure_remote_error_is_safe_and_candidate_can_retry() {
    let fixture = startup_fixture(&format!(
        "send({{'id':m['id'],'error':{{'code':-32602,'message':'{CANARY}','data':{{'path':'sensitive-file.py'}}}}}})"
    ));
    assert_eq!(failed_candidate(&fixture).await, "AGENT_INITIALIZE_FAILED");
    assert_old_target_and_safe_diagnostics(&fixture);
    fixture
        .manager
        .probe_launch(&fixture.row, &fixture.store, std::future::pending())
        .await
        .unwrap();
    assert_old_target_and_safe_diagnostics(&fixture);
}

#[tokio::test(flavor = "multi_thread")]
async fn startup_failure_malformed_result_is_not_claimed_remote_rejection() {
    let fixture = startup_fixture(&format!(
        "reply(m,{{'protocolVersion':'{CANARY}','authMethods':[]}})"
    ));
    assert_eq!(failed_candidate(&fixture).await, "AGENT_INITIALIZE_FAILED");
    assert_old_target_and_safe_diagnostics(&fixture);
}

#[tokio::test(flavor = "multi_thread")]
async fn startup_failure_eof_before_response_has_safe_ended_code() {
    let fixture = startup_fixture(&format!(
        "sys.stderr.write('{CANARY}: sensitive-file.py\\n'); sys.stderr.flush(); sys.exit(3)"
    ));
    assert_eq!(failed_candidate(&fixture).await, "AGENT_CONNECTION_ENDED");
    assert_old_target_and_safe_diagnostics(&fixture);
}

#[tokio::test(flavor = "multi_thread")]
async fn selected_service_runtime_rejection_is_safe_and_keeps_existing_settings() {
    use crate::acp_client::service_config::{copilot, goose};
    for agent_id in [copilot::AGENT_ID, goose::AGENT_ID] {
        let fixture = startup_fixture(&format!(
            "reply(m,{{'protocolVersion':1,'agentCapabilities':{{'loadSession':True}},'agentInfo':{{'name':'{CANARY}','version':'sensitive-file.py'}}}})"
        ));
        let mut agent = fixture.row.clone();
        agent.id = agent_id.into();
        agent.source = "registry".into();
        agent.args.push("--reject-init".into());
        fixture.store.insert_agent(&agent).unwrap();
        let service = selected_fixture_service();
        let error = fixture
            .manager
            .connect_launch(&agent, &fixture.cwd, &fixture.store, false, Some(service))
            .await
            .unwrap_err();
        assert_eq!(error, "AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED");
        until(|| fixture.manager.status(agent_id).unwrap().is_empty()).await;
        assert_eq!(fixture.store.get_agent(agent_id).unwrap().unwrap(), agent);
        let read_logs = || {
            std::fs::read_dir(fixture.cwd.join("logs"))
                .unwrap()
                .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
                .collect::<Vec<_>>()
        };
        until(|| {
            read_logs()
                .iter()
                .any(|body| body.contains("\"startupOutcome\":\"service_runtime_unverified\""))
        })
        .await;
        let logs = read_logs();
        assert!(logs.iter().all(|body| {
            !body.contains(CANARY)
                && !body.contains("sensitive-file.py")
                && !body.contains("session/new")
                && !body.contains("session/load")
                && !body.contains("session/prompt")
        }));
        assert!(logs.iter().flat_map(|body| body.lines()).any(|line| {
            let record: Value = serde_json::from_str(line).unwrap();
            record["startupOutcome"] == "service_runtime_unverified"
                && record["failurePhase"] == "initialize"
                && record["initializeAccepted"] == true
        }));

        let existing = fixture
            .manager
            .connect_launch(&agent, &fixture.cwd, &fixture.store, false, None)
            .await
            .unwrap();
        assert_eq!(existing.state, "ready");
        fixture
            .manager
            .disconnect(agent_id, &fixture.cwd)
            .await
            .unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn startup_failure_spawn_is_classified_at_actual_spawn() {
    let fixture = Fixture::new();
    let mut candidate = fixture.row.clone();
    candidate.command = fixture.cwd.join(CANARY).to_string_lossy().into();
    let result = fixture
        .manager
        .probe_launch(&candidate, &fixture.store, std::future::pending())
        .await
        .unwrap_err();
    assert_eq!(result, "AGENT_START_FAILED");
    assert_old_target_and_safe_diagnostics(&fixture);
}

#[tokio::test(flavor = "multi_thread")]
async fn startup_failure_cancel_wins_and_late_success_does_not_select_candidate() {
    let fixture = startup_fixture(
        "signal.signal(signal.SIGTERM,signal.SIG_IGN); open(sys.argv[1]+'_waiting','w').write(str(os.getpid())); time.sleep(.2); reply(m,{'protocolVersion':1,'agentCapabilities':{},'authMethods':[]}); open(sys.argv[1]+'_late','w').write('late')",
    );
    let mut candidate = fixture.row.clone();
    candidate.args.push("--reject-init".into());
    let marker = fixture.cwd.join("listed_waiting");
    let result = fixture
        .manager
        .probe_launch(&candidate, &fixture.store, async {
            until(|| marker.exists()).await;
        })
        .await;
    assert!(result.unwrap_err().contains("取消"));
    assert!(fixture.cwd.join("listed_late").exists());
    let pid: i32 = std::fs::read_to_string(marker).unwrap().parse().unwrap();
    assert_ne!(unsafe { libc::kill(pid, 0) }, 0);
    assert_old_target_and_safe_diagnostics(&fixture);
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
#[tokio::test(flavor = "multi_thread")]
async fn goose_selected_service_requires_the_live_builtin_before_becoming_ready() {
    for (version, kind, accepted) in [
        ("1.59.1", "Preferred", true),
        ("1.59.1", "Custom", false),
        ("1.59.1", "Builtin", false),
        ("1.64.0", "Builtin", true),
        ("1.64.0", "Preferred", false),
        ("1.64.0", "missing", false),
        ("1.64.0", "error", false),
    ] {
        let f = Fixture::new();
        let code = format!(
            r#"
import json,sys
def reply(m, payload):
 print(json.dumps(dict(jsonrpc="2.0",id=m["id"],**payload)),flush=True)
for line in sys.stdin:
 m=json.loads(line)
 method=m.get("method")
 with open(sys.argv[1],"a") as log: log.write(method+"\n")
 if method=="initialize":
  reply(m,dict(result=dict(protocolVersion=1,agentInfo=dict(name="goose",version="{version}"),agentCapabilities=dict(loadSession=True))))
 elif method=="_goose/unstable/providers/list" and m.get("params")==dict(providerIds=["openai"]):
  info=dict(providerId="openai",providerType="{kind}",acp=False,configured=False,metadata="{CANARY}")
  if "{kind}"=="error": reply(m,dict(error=dict(code=-32601,message="{CANARY}")))
  else: reply(m,dict(result=dict(entries=[] if "{kind}"=="missing" else [info])))
 else: reply(m,dict(error=dict(code=-32602,message="{CANARY}")))
"#
        );
        std::fs::write(f.cwd.join("peer.py"), code).unwrap();
        let mut row = f.row.clone();
        row.id = "registry:goose".into();
        row.source = "registry".into();
        row.version = Some(version.into());
        f.store.insert_agent(&row).unwrap();
        let result = f
            .manager
            .connect_launch(
                &row,
                &f.cwd,
                &f.store,
                false,
                Some(selected_fixture_service()),
            )
            .await;
        if accepted {
            assert_eq!(result.unwrap().state, "ready");
            f.manager.disconnect(&row.id, &f.cwd).await.unwrap();
        } else {
            assert_eq!(result.unwrap_err(), "AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED");
            until(|| f.manager.status(&row.id).unwrap().is_empty()).await;
        }
        assert_eq!(
            std::fs::read_to_string(f.cwd.join("listed")).unwrap(),
            "initialize\n_goose/unstable/providers/list\n"
        );
        for path in std::fs::read_dir(f.cwd.join("logs")).unwrap() {
            let log = std::fs::read_to_string(path.unwrap().path()).unwrap();
            assert!(!log.contains(CANARY));
        }
    }
}
