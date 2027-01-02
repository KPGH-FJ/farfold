use super::*;

#[test]
fn unpooled_history_can_be_opened_but_not_submitted_inside_a_restricted_folder() {
    let f = Fixture::new();
    let row = f.row(AGENT_A);
    let child = f.cwd.join("child");
    let applied = existing(&f.store, &row, &child, false).unwrap();
    let check = |binding: &Existing| {
        binding.check_unpooled(
            &row,
            None,
            &child,
            f.store.get_setting(MetaStore::RESOURCE_POLICY).unwrap(),
        )
    };
    assert!(check(&applied).is_ok());
    let pooled = existing(&f.store, &row, &child, true).unwrap();
    assert!(check(&pooled).is_err());
    assert!(with_environment(&f.store, AGENT_A, &applied, |_| ()).is_err());
    assert!(with_existing(&f.store, AGENT_B, &child, &applied, || ()).is_err());
    assert!(with_existing(&f.store, AGENT_A, &f.cwd, &applied, || ()).is_err());
    assert!(
        applied
            .check_unpooled(&f.row(AGENT_B), None, &child, None)
            .is_err()
    );
    assert!(
        applied
            .check_unpooled(&row, Some(json!("changed")), &child, None)
            .is_err()
    );
    f.scope(&f.cwd, Rule::Allow, Rule::Deny);
    let history = existing(&f.store, &row, &child, false).unwrap();
    assert!(check(&history).is_err());
    assert!(with_existing(&f.store, AGENT_A, &child, &history, || panic!("blocked")).is_err());
    f.scope(&f.cwd, Rule::Allow, Rule::Allow);
    assert!(check(&applied).is_err());
    assert!(check(&existing(&f.store, &row, &child, false).unwrap()).is_ok());
}

#[test]
fn an_environment_key_cannot_bypass_folder_restrictions_identity_changes_or_caps() {
    let f = Fixture::new();
    let row = f.row(AGENT_A);
    f.saved(|pool| {
        pool[0]["grants"] = json!([{
            "agentId":AGENT_A,"envName":"TOKEN","overrideExisting":true
        }])
    });
    let launch = || existing(&f.store, &row, &f.cwd, true);
    let check = |binding: &Existing| with_existing(&f.store, AGENT_A, &f.cwd, binding, || ());
    let first = launch().unwrap();
    f.scope(&f.cwd, Rule::Allow, Rule::Deny);
    assert!(launch().is_err());
    assert!(check(&first).is_err());
    f.scope(&f.cwd, Rule::Allow, Rule::Allow);
    assert!(check(&first).is_err());
    let mut fact = f.fact(AGENT_A, "X");
    fact.observed_at_ms -= 2_000;
    fact.usage.as_mut().unwrap().observed_at_ms = fact.observed_at_ms;
    observe(&f.store, fact).unwrap();
    let known = launch().unwrap();
    let mut changed = f.fact(AGENT_A, "X");
    changed.billing_project = "other".into();
    observe(&f.store, changed).unwrap();
    assert!(check(&known).is_err());
    let current = launch().unwrap();
    let mut limited = f.fact(AGENT_A, "X");
    limited.billing_project = "other".into();
    let now = limited.observed_at_ms;
    limited.windows.push(Limit {
        pool: "daily".into(),
        window: "one".into(),
        unit: "request".into(),
        revision: 1,
        observed_at_ms: now,
        expires_at_ms: now + 30_000,
        reset_at_ms: now + 60_000,
        remaining: Some(10),
        limit: None,
        used: None,
        reserve: 0,
        bound: None,
        enforced: true,
        reconciled: false,
    });
    observe(&f.store, limited).unwrap();
    assert!(check(&current).is_err());
    assert!(launch().is_err());
    let reopened = MetaStore::open(&f.root.path().join("metadata.db")).unwrap();
    assert!(existing(&reopened, &row, &f.cwd, true).is_err());
    assert!(existing(&reopened, &row, &f.cwd, false).is_ok());
}
