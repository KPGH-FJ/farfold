use super::*;

#[test]
fn refreshing_transport_can_only_shorten_or_discard_previous_proof() {
    let mut original = Transport::new("original", 10, 100);
    original.text_workspace = Some("one".into());
    original.last_text_ms = 15;
    for settings in ["", "original"] {
        let short = Transport::refresh(Some(&original), settings, 20, 80, 21).unwrap();
        let long = Transport::refresh(Some(&short), settings, 40, 120, 41).unwrap();
        assert!(Arc::ptr_eq(&long.settings, &original.settings));
        assert_eq!(long.text_workspace, original.text_workspace);
        assert_eq!(long.last_text_ms, 15);
        assert_eq!(long.observed_at_ms, 10);
        assert!(long.current(79) && !long.current(80));
        assert!(Transport::refresh(Some(&long), "", 80, 120, 80).is_none());
    }
    let other = Transport::refresh(Some(&original), "other", 16, 110, 17).unwrap();
    assert!(!Arc::ptr_eq(&other.settings, &original.settings));
    assert!(other.text_workspace.is_none() && other.last_text_ms == 0);
    assert!(Transport::refresh(None, "", 20, 30, 20).is_none());
}

fn reading(f: &Fixture, age: u64) -> SourceFact {
    let mut fact = f.fact(AGENT_A, "X");
    fact.settings.clear();
    fact.observed_at_ms -= age;
    fact.usage.as_mut().unwrap().observed_at_ms = fact.observed_at_ms;
    fact
}

fn confirm(f: &Fixture, settings: &str) -> Result<(), String> {
    let path = f.get(AGENT_A, "X");
    confirm_settings(
        &f.store,
        &path.path_id,
        &path.service_revision,
        path.source_id.as_ref().unwrap(),
        settings,
        None,
    )
}

fn successful(f: &Fixture) -> Permit {
    let permit = f.permit(AGENT_A, "X", false, "manual").unwrap();
    text_outcome(&f.store, &permit, now().unwrap(), true);
    assert!(f.get(AGENT_A, "X").text_confirmed);
    permit
}

#[test]
fn a_billing_refresh_preserves_only_current_settings_and_text_until_the_original_deadline() {
    let f = Fixture::new();
    let first = reading(&f, 10_000);
    let deadline = first.expires_at_ms;
    observe(&f.store, first).unwrap();
    confirm(&f, "reasoning").unwrap();
    successful(&f);
    f.grant(AGENT_A, "X", Access::Automatic);
    f.enable(true);
    let prepared = f.permit(AGENT_A, "X", true, "prepared").unwrap();
    for count in [1, 2] {
        let mut fresh = reading(&f, 0);
        fresh.expires_at_ms += 60_000;
        fresh.usage.as_mut().unwrap().minor += count;
        observe(&f.store, fresh).unwrap();
        let path = f.get(AGENT_A, "X");
        assert_eq!(path.usage.unwrap().minor, 500 + count);
        assert!(path.automatic_eligible && path.text_confirmed);
        assert_eq!(path.settings, "reasoning");
        assert!(!f.get(AGENT_B, "X").text_confirmed);
        assert!(!f.get(AGENT_A, "Y").text_confirmed);
        let elsewhere = paths::snapshot_for(&f.store, &f.cwd, &f.cwd.join("elsewhere")).unwrap();
        assert!(elsewhere.paths.iter().all(|path| !path.text_confirmed));
    }
    assert!(!f.commit(&prepared, "X"));
    let fresh = f.permit(AGENT_A, "X", true, "fresh").unwrap();
    confirm(&f, "reasoning").unwrap();
    let service = resource::selected(f.store.get_setting(SETTING).unwrap(), "X", MODEL).unwrap();
    let policy = Policy::read(f.store.get_setting(MetaStore::RESOURCE_POLICY).unwrap()).unwrap();
    live(&f.store, |state| {
        let at = |now| {
            review(
                &policy,
                state,
                Request {
                    path: &fresh.path_id,
                    model: MODEL,
                    service: &service,
                    workspace: Some(&f.cwd),
                    automatic: true,
                    now,
                },
            )
        };
        let before = at(deadline - 1);
        assert!(before.text_confirmed && before.allowed.is_ok());
        assert_eq!(before.revision, fresh.path_revision);
        let after = at(deadline);
        assert!(after.evidence.is_some());
        assert!(after.allowed.is_err() && !after.text_confirmed && after.settings.is_none());
        assert_ne!(after.revision, before.revision);
        Ok(())
    })
    .unwrap();
}

#[test]
fn a_later_failure_survives_a_billing_refresh_and_supersedes_older_success() {
    let f = Fixture::new();
    let mut fact = reading(&f, 20_000);
    fact.settings = "reasoning".into();
    let start = fact.observed_at_ms;
    observe(&f.store, fact).unwrap();
    let permit = f.permit(AGENT_A, "X", false, "in-flight").unwrap();
    text_outcome(&f.store, &permit, start + 1, true);
    observe(&f.store, reading(&f, 5_000)).unwrap();
    assert!(f.get(AGENT_A, "X").text_confirmed);
    text_outcome(&f.store, &permit, start + 3, false);
    observe(&f.store, reading(&f, 0)).unwrap();
    text_outcome(&f.store, &permit, start + 2, true);
    let path = f.get(AGENT_A, "X");
    assert!(!path.text_confirmed);
    assert_eq!(path.settings, "reasoning");
}

#[test]
fn invalidation_expiration_and_reauthorization_never_recover_an_old_reply() {
    for reason in [
        "invalidate",
        "expire",
        "settings",
        "revoke",
        "pause",
        "contradiction",
        "remove",
    ] {
        let f = Fixture::new();
        observe(&f.store, reading(&f, 10_000)).unwrap();
        confirm(&f, "reasoning").unwrap();
        let permit = successful(&f);
        let path = f.get(AGENT_A, "X");
        let retire = |source: &str| {
            retire_settings(&f.store, &path.path_id, &path.service_revision, source).unwrap()
        };
        retire("different");
        assert!(f.get(AGENT_A, "X").text_confirmed);
        match reason {
            "invalidate" => invalidate(&f.store, "X", &path.service_revision).unwrap(),
            "expire" => live(&f.store, |state| {
                state.sources.get_mut(&path.path_id).unwrap().expires_at_ms = now()?;
                Ok(())
            })
            .unwrap(),
            "settings" => confirm(&f, "different").unwrap(),
            "revoke" => {
                f.grant(AGENT_A, "X", Access::Revoked);
                assert!(confirm(&f, "reasoning").is_err());
                f.grant(AGENT_A, "X", Access::Manual);
            }
            "pause" => {
                f.pause("X", true);
                assert!(confirm(&f, "reasoning").is_err());
                f.pause("X", false);
            }
            "contradiction" => retire(path.source_id.as_ref().unwrap()),
            "remove" => forget_agent(&f.store, AGENT_A).unwrap(),
            _ => unreachable!(),
        }
        observe(&f.store, reading(&f, 0)).unwrap();
        let latest = f.get(AGENT_A, "X");
        assert!(!latest.text_confirmed, "{reason}");
        assert_ne!(latest.settings, "reasoning", "{reason}");
        confirm(&f, "reasoning").unwrap();
        text_outcome(&f.store, &permit, now().unwrap(), true);
        assert!(!f.get(AGENT_A, "X").text_confirmed, "{reason}");
        assert!(!f.commit(&permit, "X"));
        successful(&f);
    }
}

#[test]
fn matching_names_cannot_carry_transport_across_sources_terms_instances_or_keys() {
    for reason in ["subject", "terms", "project", "instance", "key"] {
        let f = Fixture::new();
        observe(&f.store, reading(&f, 10_000)).unwrap();
        confirm(&f, "reasoning").unwrap();
        let original = successful(&f);
        if reason == "key" {
            f.saved(|saved| saved[0]["secretRef"] = json!("changed-reference"));
        }
        if reason == "instance" {
            let mut other = f.row(AGENT_A);
            other.args.push("other".into());
            f.store.replace_agent_launch(&other).unwrap();
        }
        let mut fresh = reading(&f, 0);
        match reason {
            "subject" => fresh.subject = "different".into(),
            "terms" => fresh.entitlement = "different".into(),
            "project" => fresh.billing_project = "different".into(),
            _ => {}
        }
        observe(&f.store, fresh).unwrap();
        text_outcome(&f.store, &original, now().unwrap(), true);
        let result = f.get(AGENT_A, "X");
        assert!(
            result.settings.is_empty() && !result.text_confirmed,
            "{reason}"
        );
    }
}

#[test]
fn usage_only_refresh_keeps_inflight_holds_but_requires_a_fresh_preparation() {
    let f = Fixture::new();
    let mut first = reading(&f, 10_000);
    let time = first.observed_at_ms;
    let mut window = Limit {
        pool: "shared".into(),
        window: "day".into(),
        unit: "request".into(),
        revision: 1,
        observed_at_ms: time,
        expires_at_ms: time + 60_000,
        reset_at_ms: time + 120_000,
        remaining: Some(30),
        limit: None,
        used: None,
        reserve: 10,
        bound: Some(8),
        enforced: true,
        reconciled: true,
    };
    first.windows.push(window.clone());
    observe(&f.store, first).unwrap();
    confirm(&f, "reasoning").unwrap();
    let sent = successful(&f);
    assert!(f.permit(AGENT_B, "X", false, "same-billing").is_err());
    assert!(f.commit(&f.permit(AGENT_A, "X", false, "sent").unwrap(), "X"));
    let pending = f.permit(AGENT_A, "X", false, "waiting").unwrap();
    let mut fresh = reading(&f, 0);
    window.revision += 1;
    window.observed_at_ms = fresh.observed_at_ms;
    fresh.windows.push(window);
    observe(&f.store, fresh).unwrap();
    assert!(!f.commit(&pending, "X"));
    assert_eq!(f.get(AGENT_A, "X").quota[0].remaining, Some(12));
    assert!(f.get(AGENT_A, "X").text_confirmed);
    f.pause("X", true);
    f.pause("X", false);
    assert!(!f.commit(&sent, "X"));
    assert_eq!(f.get(AGENT_A, "X").quota[0].remaining, Some(12));
    assert!(f.commit(&f.permit(AGENT_A, "X", false, "waiting").unwrap(), "X"));
    assert_eq!(f.get(AGENT_A, "X").quota[0].remaining, Some(4));
}

#[test]
fn a_single_service_charge_cannot_grant_access_change_a_balance_or_cross_a_regrant() {
    let f = Fixture::new();
    observe(&f.store, reading(&f, 0)).unwrap();
    confirm(&f, "original").unwrap();
    let permit = f.permit(AGENT_A, "X", false, "one").unwrap();
    inference_charge(&f.store, &permit, 10);
    assert!(f.get(AGENT_A, "X").last_inference.is_none());
    assert!(f.commit(&permit, "X"));
    inference_charge(&f.store, &permit, 37756000);
    let a = f.get(AGENT_A, "X");
    assert_eq!(a.last_inference.as_ref().unwrap().usd_ticks, "37756000");
    assert_eq!(a.usage.unwrap().minor, 500);
    assert!(!a.text_confirmed && a.maximum.is_none() && !a.automatic_eligible);
    assert!(f.get(AGENT_B, "X").last_inference.is_none());
    assert!(f.get(AGENT_A, "Y").last_inference.is_none());
    inference_charge(&f.store, &permit, u64::MAX);
    let latest = serde_json::to_value(f.get(AGENT_A, "X")).unwrap();
    assert_eq!(latest["lastInference"]["usdTicks"], u64::MAX.to_string());
    f.grant(AGENT_A, "X", Access::Revoked);
    f.grant(AGENT_A, "X", Access::Manual);
    confirm(&f, "original").unwrap();
    inference_charge(&f.store, &permit, 0);
    assert!(f.get(AGENT_A, "X").last_inference.is_none());
}
