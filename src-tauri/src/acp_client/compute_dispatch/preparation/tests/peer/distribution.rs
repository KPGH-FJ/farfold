//! Two synthetic ACP identities exercise the two catalog configuration formats.
//! Only the loopback provider and the local fixture supply synthetic receipts.
use super::*;
use crate::{
    acp_client::service_config,
    credentials::{resource::test_vault::TestVault, selected_service_revision},
};

mod goose_peer;
mod team;

// The program gets its Agent role, never a requested service or session ID.
// Decode the actual per-process configuration before acknowledging a model.
const CONFIGURED: &str = r#"
import os
role=sys.argv[1]
record("start "+role)
assert role=="A"
cfg=json.loads(os.environ["OPENCODE_CONFIG_CONTENT"])
model=cfg["model"]
provider,raw=model.split("/",1)
assert cfg["enabled_providers"]==[provider]
assert not cfg["automations"] and not cfg["warming"] and "-opencode.warming" in cfg["plugins"]
assert all(cfg["agents"][name]["disabled"] for name in ("title","summary","compaction"))
assert not cfg["compaction"]["auto"] and not cfg["compaction"]["background"]
assert cfg["policies"][-1]==dict(action="integration.use",resource=provider,effect="allow")
entry=cfg["provider"][provider]
url=entry["options"]["baseURL"]
variable=entry["options"]["apiKey"][5:-1]
team=raw.startswith("grok-")
assert url.startswith("http://127.0.0.1:") and not os.environ[variable].startswith("synthetic-")
target={"grok-4.3":"X","grok-4.20":"Y"}[raw] if team else {"@ai-sdk/openai-compatible":"X","@ai-sdk/openai":"Y"}[entry["npm"]]
expected={"X":"grok-4.3","Y":"grok-4.20"}[target] if team else "same-model"
if raw!=expected:
 raise ValueError("wrong model or synthetic credential")
def initialize():
 suffix="-"+str(len(Path("seen").read_text(encoding="utf-8").splitlines())) if team else ""
 return role+"-"+target+suffix
"#;

fn setup(f: &Fixture, known_payer: bool) {
    register(f, A, "A", CONFIGURED);
    let mut pool = f
        .store
        .get_setting(crate::credentials::SETTING)
        .unwrap()
        .unwrap();
    pool[1]["endpoint"] = json!("https://second.fixture.test/v1");
    f.store
        .set_setting(crate::credentials::SETTING, &pool)
        .unwrap();
    for (agent, service) in [(A, "X"), (B, "X"), (A, "Y")] {
        if known_payer {
            let mut fact = f.fact(agent, service);
            fact.settings.clear();
            resources::observe(&f.store, fact).unwrap();
        }
        f.grant(agent, service, Access::Manual);
    }
    assert!(
        !crate::compute::paths::snapshot(&f.store, &f.cwd)
            .unwrap()
            .automatic
    );
}

async fn connect(
    f: &Fixture,
    m: &AcpManager,
    vault: &TestVault,
    pair: (&str, &str),
    previous: Option<(&str, Value)>,
) -> Result<(String, Arc<Ended>), String> {
    connect_guarded(f, m, vault, pair, previous, None).await
}

async fn connect_guarded(
    f: &Fixture,
    m: &AcpManager,
    vault: &TestVault,
    pair: (&str, &str),
    previous: Option<(&str, Value)>,
    guard: Option<Arc<Prepared>>,
) -> Result<(String, Arc<Ended>), String> {
    open_selected(
        f,
        m,
        pair,
        guard,
        previous,
        |row, selection, expected, relay| {
            let snapshot = vault.snapshot(&f.store, selection, expected);
            assert_eq!(snapshot.secret, format!("synthetic-{}", selection.id));
            let revision =
                selected_service_revision(&snapshot.identity, &snapshot.connection_revision);
            let model = &snapshot.identity.model;
            if model.starts_with("grok-") {
                assert_eq!(snapshot.endpoint, "https://api.grok.com/v1");
            } else {
                assert_eq!(
                    snapshot.endpoint,
                    if selection.id == "X" {
                        "https://service.fixture.test/v1"
                    } else {
                        "https://second.fixture.test/v1"
                    }
                );
            }
            let (environment, model_id) = if pair.0 == B {
                assert_eq!(snapshot.api_type, "chat-completions");
                assert_eq!(snapshot.secret, "synthetic-X");
                assert!(matches!(model.as_str(), "grok-4.3" | "same-model"));
                let mut env = Default::default();
                service_config::goose::prepare_environment(&mut env, relay, model).unwrap();
                (env, model.clone())
            } else {
                let config =
                    service_config::compile_opencode(row, &snapshot, &Default::default(), relay)
                        .unwrap();
                assert!(config.delivery.is_none());
                (config.env_overrides.into_iter().collect(), config.model_id)
            };
            PreparedService {
                environment,
                context: ServiceContext {
                    identity: snapshot.identity,
                    revision,
                    model_id,
                },
                delivery: None,
                relay: None,
            }
        },
    )
    .await
}

fn review(f: &Fixture, m: &AcpManager, agent: &str, session: &str, text: &str) -> String {
    let Response::Current { authorization } = manual_review(f, m, agent, session, text).unwrap()
    else {
        panic!("missing manual authorization")
    };
    authorization
}

fn saved(f: &Fixture, agent: &str, session: &str, service: &str) -> Value {
    let mut matches =
        f.store.list_sessions().unwrap().into_iter().filter(|row| {
            row.agent_id == agent && row.native_session_id.as_deref() == Some(session)
        });
    let config = matches.next().unwrap().config_options.unwrap();
    assert!(matches.next().is_none());
    let source = &config["_farfoldService"];
    let path = f.get(agent, service);
    assert_eq!(source["identity"], json!(f.launch(service).0));
    assert_eq!(source["binding"]["revision"], path.service_revision);
    assert_eq!(
        source["binding"]
            .get("payer")
            .map(|value| value.as_str().unwrap()),
        path.source_id.as_deref()
    );
    assert!(!config.to_string().contains("synthetic-"));
    assert!(!config.to_string().contains("private-"));
    config
}

#[tokio::test(flavor = "multi_thread")]
async fn three_manual_pairs_resume_the_original_after_switching_and_revoke_only_one_agent() {
    exercise_manual_pairs(true).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn explicit_manual_use_with_unknown_payer_can_resume_but_cannot_enable_automatic_or_rotate() {
    exercise_manual_pairs(false).await;
}

async fn exercise_manual_pairs(known_payer: bool) {
    let mut f = goose_peer::fixture();
    setup(&f, known_payer);
    let mut m = manager(&f);
    let vault = TestVault::default();
    let mut reads = Vec::new();
    let mut seen = Vec::new();
    for (agent, service, expected, text) in [
        (A, "X", "A-X", "first"),
        (B, "X", "B-X", "shared"),
        (A, "Y", "A-Y", "other"),
    ] {
        let (session, ended) = connect(&f, &m, &vault, (agent, service), None)
            .await
            .unwrap();
        assert_eq!(session, expected);
        reads.push(service);
        seen.push(format!("start {}", &expected[..1]));
        if agent == B {
            seen.push("check provider".into());
        }
        let stamp = review(&f, &m, agent, &session, text);
        assert_eq!(*vault.reads.borrow(), reads);
        assert_eq!(
            std::fs::read_to_string(f.cwd.join("seen"))
                .unwrap()
                .lines()
                .collect::<Vec<_>>(),
            seen
        );
        offer(&f, &m, agent, &session, (None, Some(&stamp)), text, || ())
            .await
            .unwrap();
        until_end(&ended, 1).await;
        seen.push(format!("{session} {text}"));
        if expected == "A-X" {
            m.disconnect(A, &f.cwd).await.unwrap();
        }
    }

    let original = saved(&f, A, "A-X", "X");
    let shared = saved(&f, B, "B-X", "X");
    let other = saved(&f, A, "A-Y", "Y");
    assert_eq!(original["_farfoldService"], shared["_farfoldService"]);
    assert_ne!(
        original["_farfoldService"]["binding"]["revision"],
        other["_farfoldService"]["binding"]["revision"]
    );
    if known_payer {
        assert_ne!(
            original["_farfoldService"]["binding"]["payer"],
            other["_farfoldService"]["binding"]["payer"]
        );
        assert!(f.get(A, "X").text_confirmed && f.get(A, "Y").text_confirmed);
        assert!(f.get(B, "X").text_confirmed);
    } else {
        for (agent, service) in [(A, "X"), (B, "X"), (A, "Y")] {
            let path = f.get(agent, service);
            assert!(path.available && path.access == Access::Manual);
            assert!(!path.source_verified && path.source_id.is_none());
            assert!(!path.automatic_eligible);
            assert!(
                f.access(agent, service, Access::Automatic, Rule::Allow, Rule::Allow)
                    .is_err()
            );
        }
    }

    // Revoke after the initial submission check, before admission. Neither
    // this pending prompt nor new work can use B's old authority.
    let pending = review(&f, &m, B, "B-X", "waiting");
    assert!(
        offer(&f, &m, B, "B-X", (None, Some(&pending)), "waiting", || {
            f.grant(B, "X", Access::Revoked);
        })
        .await
        .is_err()
    );
    assert_eq!(f.get(B, "X").access, Access::Revoked);
    assert!(manual_review(&f, &m, B, "B-X", "new").is_err());
    assert!(connect(&f, &m, &vault, (B, "X"), None).await.is_err());
    assert_eq!(*vault.reads.borrow(), reads);

    // Check a switch while Y stays connected, and an actual store reopen
    // without any live payer information or remembered connection.
    if !known_payer {
        for agent in [A, B] {
            m.disconnect(agent, &f.cwd).await.unwrap();
        }
        drop(m);
        f.store = crate::meta_store::MetaStore::open(&f.cwd.join("metadata.db")).unwrap();
        m = manager(&f);
        assert_eq!(f.get(B, "X").access, Access::Revoked);
        assert_eq!(saved(&f, A, "A-X", "X"), original);
        assert!(!f.get(A, "X").source_verified);
    }
    let (resumed, ended) = connect(&f, &m, &vault, (A, "X"), Some(("A-X", original.clone())))
        .await
        .unwrap();
    assert_eq!(resumed, "A-X");
    submit(&f, &m, &resumed, None, "follow up", false)
        .await
        .unwrap();
    until_end(&ended, 1).await;
    assert_eq!(
        saved(&f, A, &resumed, "X")["_farfoldService"],
        original["_farfoldService"]
    );
    if known_payer {
        assert!(m.session_connection(A, &f.cwd, "A-Y").is_ok());
        m.disconnect(B, &f.cwd).await.unwrap();
    }
    m.disconnect(A, &f.cwd).await.unwrap();
    if !known_payer {
        rotate_x(&f);
        f.grant(A, "X", Access::Manual);
        // Even explicit approval of the new key cannot prove the old payer.
        assert!(
            connect(&f, &m, &vault, (A, "X"), Some(("A-X", original)))
                .await
                .is_err()
        );
    }
    assert_eq!(vault.reads.into_inner(), ["X", "X", "Y", "X"]);
    seen.extend(["start A", "loaded A-X", "A-X follow up"].map(str::to_string));
    assert_eq!(
        std::fs::read_to_string(f.cwd.join("seen"))
            .unwrap()
            .lines()
            .collect::<Vec<_>>(),
        seen
    );
}

// Recreate both owners. Only the SQLite history and service permissions
// survive. Neither the live cost reading nor a prior reply is copied.
#[tokio::test(flavor = "multi_thread")]
async fn reopening_the_store_requires_the_original_payer_before_loading_or_sending() {
    let mut f = Fixture::new();
    setup(&f, true);
    let vault = TestVault::default();
    let original = {
        let m = manager(&f);
        let (session, ended) = connect(&f, &m, &vault, (A, "X"), None).await.unwrap();
        assert_eq!(session, "A-X");
        submit(&f, &m, &session, None, "first", false)
            .await
            .unwrap();
        until_end(&ended, 1).await;
        m.disconnect(A, &f.cwd).await.unwrap();
        assert!(f.get(A, "X").text_confirmed);
        saved(&f, A, &session, "X")
    };
    f.store = crate::meta_store::MetaStore::open(&f.cwd.join("metadata.db")).unwrap();
    let m = manager(&f);
    let history = || {
        let row = f
            .store
            .list_sessions()
            .unwrap()
            .into_iter()
            .find(|row| row.agent_id == A && row.native_session_id.as_deref() == Some("A-X"))
            .unwrap();
        row.config_options.unwrap()
    };
    let seen = || {
        std::fs::read_to_string(f.cwd.join("seen"))
            .unwrap()
            .lines()
            .map(str::to_owned)
            .collect::<Vec<_>>()
    };
    let before = seen();
    assert_eq!(before, ["start A", "A-X first"]);
    assert!(!f.get(A, "X").source_verified);
    assert!(!f.get(A, "X").text_confirmed);
    for other_payer in [false, true] {
        if other_payer {
            let mut wrong = f.fact(A, "X");
            wrong.settings.clear();
            wrong.billing_project = "different-project".into();
            resources::observe(&f.store, wrong).unwrap();
            // Even a fresh manual grant for this other project is not
            // authority to rebind this conversation.
            f.grant(A, "X", Access::Manual);
            assert!(f.get(A, "X").available);
        }
        assert_eq!(history(), original);
        assert!(
            connect(&f, &m, &vault, (A, "X"), Some(("A-X", history())))
                .await
                .is_err()
        );
        assert_eq!(seen(), before);
        assert_eq!(*vault.reads.borrow(), ["X"]);
        assert_eq!(history(), original);
    }
    let mut fresh = f.fact(A, "X");
    fresh.settings.clear();
    resources::observe(&f.store, fresh).unwrap();
    f.grant(A, "X", Access::Manual);
    assert!(f.get(A, "X").source_verified);
    assert!(!f.get(A, "X").text_confirmed);
    let (resumed, ended) = connect(&f, &m, &vault, (A, "X"), Some(("A-X", history())))
        .await
        .unwrap();
    assert_eq!(resumed, "A-X");
    assert!(!f.get(A, "X").text_confirmed);
    submit(&f, &m, &resumed, None, "next", false).await.unwrap();
    until_end(&ended, 1).await;
    m.disconnect(A, &f.cwd).await.unwrap();
    assert!(f.get(A, "X").text_confirmed);
    assert_eq!(
        saved(&f, A, &resumed, "X")["_farfoldService"],
        original["_farfoldService"]
    );
    assert_eq!(vault.reads.into_inner(), ["X", "X"]);
    assert_eq!(
        seen(),
        ["start A", "A-X first", "start A", "loaded A-X", "A-X next"]
    );
}
