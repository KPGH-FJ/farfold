//! Two separate billing projects and one installed text worker. Synthetic
//! local receipts only. No program launch, secrets or external requests.
use super::*;
use crate::{
    acp_client::{
        compute_dispatch::record_settings,
        copilot_sdk::origin::Origin,
        model_guard::ConfigCheck,
        pi_sdk,
        service_config::{copilot::AGENT_ID, copilot_sdk_route::TextInference},
        service_connection::ServiceContext,
    },
    compute::source::tests::text_fact,
};

const MODEL: &str = "example/text-2026-10-12";

fn ready(f: &Fixture, service: &str, region: &str, rank: u16) {
    let path = f.get(AGENT_ID, service);
    let fact = text_fact(&path, region);
    resources::observe(&f.store, fact).unwrap();
    f.source_order(AGENT_ID, service, rank);
    let path = f.get(AGENT_ID, service);
    let current = settings_for(&path.model);
    let launch = before_launch(
        &f.store,
        &f.row(AGENT_ID),
        &f.cwd,
        &mut Some(f.selection(AGENT_ID, service)),
        None,
    )
    .unwrap()
    .unwrap();
    let (identity, revision) = f.launch_model(service, &path.model);
    let context = ServiceContext {
        revision,
        identity,
        model_id: path.model.clone(),
    };
    let synthetic = String::from("fixture-only");
    let route = TextInference::from_snapshot(
        &context,
        crate::credentials::ServiceSnapshot {
            identity: context.identity.clone(),
            endpoint: "https://openrouter.ai/api/v1".into(),
            api_type: "responses".into(),
            models: vec![path.model.clone()],
            secret: synthetic,
            connection_revision: path.service_revision.clone(),
        },
    )
    .unwrap()
    .route;
    let id = pi_sdk::selected(&f.store, AGENT_ID).unwrap().unwrap();
    let program = Origin::from_verified_route(&id, &route).unwrap();
    let check = ConfigCheck {
        status: "ready",
        issues: vec![],
        current,
        protected_ids: vec![],
        explicit_model_apply: false,
    };
    record_settings(
        &f.store,
        AGENT_ID,
        &launch,
        &route.service,
        Some(&program),
        &check,
    );
    let permit = f.permit(AGENT_ID, service, false, "manual").unwrap();
    resources::text_outcome(&f.store, &permit, resources::now().unwrap(), true);
    let path = f.get(AGENT_ID, service);
    assert!(path.text_confirmed);
    let visible = serde_json::to_string(&path).unwrap();
    assert!(!visible.contains("equivalence"));
    assert!(!visible.contains(path.equivalence.as_ref().unwrap()));
    let elsewhere =
        crate::compute::paths::snapshot_for(&f.store, &f.cwd, &f.cwd.join("other")).unwrap();
    assert!(elsewhere.paths.iter().all(|p| p.equivalence.is_none()));
}

#[tokio::test]
async fn independent_sources_use_order_only_after_equivalent_text_is_proved() {
    let f = Fixture::text_services(MODEL);
    let m = manager(&f);
    ready(&f, "X", "global", 1);
    ready(&f, "Y", "global", 2);
    f.enable(true);
    assert_ne!(
        f.get(AGENT_ID, "X").source_id,
        f.get(AGENT_ID, "Y").source_id
    );
    let first = get(&f, &m, "first-project");
    assert_eq!(first.service.id, "X");
    let (launch, chosen) = waiting(&f, &first);
    let mut offers = vec![];
    assert!(handoff(&f, &launch, &chosen, &mut offers));
    assert!(!handoff(&f, &launch, &chosen, &mut offers));
    assert_eq!(offers, ["X"]);
    f.source_order(AGENT_ID, "Y", 1);
    assert!(matches!(prepare_one(&f, &m, "tied"), Response::Hold { .. }));
    f.source_order(AGENT_ID, "X", 2);
    let second = get(&f, &m, "second-project");
    assert_eq!(second.service.id, "Y");
    // The selected source is unchanged, but another participant is no
    // longer equivalent. Its original reply must not survive the change.
    let (other, pending) = waiting(&f, &second);
    let changed = text_fact(&f.get(AGENT_ID, "X"), "us");
    resources::observe(&f.store, changed).unwrap();
    assert!(!f.get(AGENT_ID, "X").text_confirmed);
    ready(&f, "X", "us", 2);
    assert!(!handoff(&f, &other, &pending, &mut offers));
    assert_eq!(offers, ["X"]);
    assert!(matches!(
        prepare_one(&f, &m, "different-policy"),
        Response::Hold { .. }
    ));
    f.grant(AGENT_ID, "Y", Access::Revoked);
    let remaining = get(&f, &m, "after-revoke");
    assert_eq!(remaining.service.id, "X");
}

#[tokio::test]
async fn unselected_installation_cannot_supply_any_automatic_text_proof() {
    let f = Fixture::text_services(MODEL);
    ready(&f, "X", "global", 1);
    let path = f.get(AGENT_ID, "X");
    let source = path.source_id.as_deref().unwrap();
    let permit = f.permit(AGENT_ID, "X", false, "earlier").unwrap();
    let started = resources::now().unwrap();
    assert!(
        resources::confirm_settings(
            &f.store,
            &path.path_id,
            &path.service_revision,
            source,
            &path.settings,
            Some((AGENT_ID, "an-earlier-installation"))
        )
        .is_err()
    );
    resources::text_outcome(&f.store, &permit, started, true);
    let after = f.get(AGENT_ID, "X");
    assert!(after.equivalence.is_none() && after.settings.is_empty() && !after.text_confirmed);
    assert_eq!(after.source_id, path.source_id);
}
