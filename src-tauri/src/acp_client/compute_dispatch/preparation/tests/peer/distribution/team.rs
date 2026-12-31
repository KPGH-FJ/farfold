//! Exercise the production issuer schema without a real credential, network
//! client or external Agent. Each local peer verifies its own process input.
use super::*;
use crate::compute::source::tests::team::verify;

fn prepare(f: &Fixture) {
    register(f, A, "A", CONFIGURED);
    let mut pool = f
        .store
        .get_setting(crate::credentials::SETTING)
        .unwrap()
        .unwrap();
    for item in pool.as_array_mut().unwrap() {
        item["endpoint"] = json!("https://api.grok.com/v1");
        item["models"] = if item["id"] == "X" {
            json!(["grok-4.3"])
        } else {
            json!(["grok-4.20"])
        };
    }
    f.store
        .set_setting(crate::credentials::SETTING, &pool)
        .unwrap();
    verify(&f.store, &f.cwd, "X", 1);
    verify(&f.store, &f.cwd, "Y", 2);
    let shared = f.get(A, "X");
    assert!(shared.source_verified && shared.usage.is_none() && shared.maximum.is_none());
    assert_eq!(shared.source_id, f.get(B, "X").source_id);
    assert_ne!(shared.source_id, f.get(A, "Y").source_id);
    for (agent, service, rank) in [(A, "X", 1), (B, "X", 2), (A, "Y", 3)] {
        f.rank(agent, service, rank);
    }
    f.enable(true);
}

#[tokio::test(flavor = "multi_thread")]
async fn verified_teams_still_require_permission_a_live_reply_and_one_unique_dispatch() {
    let f = goose_peer::fixture();
    prepare(&f);
    let m = manager(&f);
    let vault = TestVault::default();
    let events = || std::fs::read_to_string(f.cwd.join("seen")).unwrap();
    assert!(matches!(
        prepare_one(&f, &m, "no-text-proof"),
        Response::Hold { .. }
    ));
    assert!(vault.reads.borrow().is_empty() && !f.cwd.join("seen").exists());
    let mut expected = String::new();
    for (agent, service, role) in [(A, "X", "A"), (B, "X", "B"), (A, "Y", "A")] {
        let (session, ended) = connect(&f, &m, &vault, (agent, service), None)
            .await
            .unwrap();
        if (agent, service) == (A, "X") {
            ended.hold_view.store(true, Ordering::Release);
        }
        let token = review(&f, &m, agent, &session, "check");
        offer(
            &f,
            &m,
            agent,
            &session,
            (None, Some(&token)),
            "check",
            || (),
        )
        .await
        .unwrap();
        until_end(&ended, 1).await;
        assert!(f.get(agent, service).text_confirmed, "{agent} {service}");
        m.disconnect(agent, &f.cwd).await.unwrap();
        expected.push_str(&format!("start {role}\n"));
        if agent == B {
            expected.push_str("check provider\n");
        }
        expected.push_str(&format!("{session} check\n"));
        assert_eq!(events(), expected);
    }
    assert_eq!(*vault.reads.borrow(), ["X", "X", "Y"]);
    f.global(Rule::Deny, Rule::Allow);
    assert!(matches!(
        prepare_one(&f, &m, "no-price-bound"),
        Response::Hold { .. }
    ));
    f.global(Rule::Allow, Rule::Allow);
    assert_eq!(events(), expected);
    assert!(f.get(A, "X").automatic_eligible && f.get(A, "Y").automatic_eligible);
    assert!(f.get(B, "X").automatic_eligible);
    for (index, (agent, service, role)) in [(A, "X", "A"), (B, "X", "B"), (A, "Y", "A")]
        .into_iter()
        .enumerate()
    {
        let reference = format!("choice-{index}");
        let plan = get(&f, &m, &reference);
        assert_eq!((&*plan.agent, &*plan.service.id), (agent, service));
        assert_eq!(vault.reads.borrow().len(), 3 + index);
        assert_eq!(events(), expected);
        let (session, ended) =
            connect_guarded(&f, &m, &vault, (agent, service), None, Some(plan.clone()))
                .await
                .unwrap();
        offer(
            &f,
            &m,
            agent,
            &session,
            (Some(&reference), None),
            TEXT,
            || (),
        )
        .await
        .unwrap();
        until_end(&ended, 1).await;
        assert!(plan.offered());
        assert!(
            offer(
                &f,
                &m,
                agent,
                &session,
                (Some(&reference), None),
                TEXT,
                || ()
            )
            .await
            .is_err()
        );
        m.disconnect(agent, &f.cwd).await.unwrap();
        expected.push_str(&format!("start {role}\n"));
        if agent == B {
            expected.push_str("check provider\n");
        }
        expected.push_str(&format!("{session} {TEXT}\n"));
        assert_eq!(events(), expected);
        f.grant(agent, service, Access::Revoked);
    }
    assert!(matches!(
        prepare_one(&f, &m, "no-grant"),
        Response::Hold { .. }
    ));
    assert_eq!(*vault.reads.borrow(), ["X", "X", "Y", "X", "X", "Y"]);
    assert_eq!(events(), expected);
}
