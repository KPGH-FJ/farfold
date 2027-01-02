//! Use the real service catalog, local policy, pure selector, one-shot
//! preparation and queue handoff with isolated observations and no vault.
use super::super::{Launch, Reply, before_launch, commit, text_for_delivery};
use super::*;
use crate::compute::{
    policy::{Access, Rule},
    resources::tests::Fixture,
};
use serde_json::{Value, json};

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod origins;

const A: &str = "opencode";
const B: &str = "registry:goose";
const TEXT: &str = "写一封邮件";
fn current() -> Value {
    settings_for("same-model")
}
fn settings_for(model: &str) -> Value {
    json!({"choices":[{"category":"model","id":"model","type":"select","value":model}]})
}
fn wire(text: &str) -> Value {
    json!([{"type":"text","text":text}])
}
fn blocks(text: &str) -> Vec<Block> {
    serde_json::from_value(wire(text)).unwrap()
}
fn draft(f: &Fixture, reference: &str) -> Draft {
    Draft {
        id: format!("synthetic-intent-{reference}"),
        attempt: 1,
        cwd: f.cwd.to_string_lossy().into_owned(),
        blocks: blocks(TEXT),
        manual: None,
    }
}
fn manager(f: &Fixture) -> AcpManager {
    AcpManager::new(f.cwd.join("logs"), f.cwd.clone())
}
fn owner(m: &AcpManager, reference: &str) -> Owner {
    m.history_admission
        .fixture_owner("main", reference, "compute")
}
fn prepare_one(f: &Fixture, m: &AcpManager, reference: &str) -> Response {
    prepare(
        &f.store,
        m,
        draft(f, reference),
        reference.into(),
        owner(m, reference),
    )
    .unwrap()
}
fn get(f: &Fixture, m: &AcpManager, reference: &str) -> Arc<Prepared> {
    let response = prepare_one(f, m, reference);
    let payload = serde_json::to_string(&response).unwrap();
    for private in [
        "private-",
        TEXT,
        "settings",
        "rank",
        "score",
        "reason",
        "candidates",
        "endpoint",
    ] {
        assert!(!payload.contains(private));
    }
    assert!(matches!(response, Response::Prepared { .. }), "{payload}");
    m.preparations
        .current(reference, &owner(m, reference))
        .unwrap()
}
fn observed(f: &Fixture, agent: &str, service: &str, rank: u16) {
    let mut data = f.fact(agent, service);
    data.settings = digest(&current());
    resources::observe(&f.store, data).unwrap();
    f.rank(agent, service, rank);
    let permit = f.permit(agent, service, false, "manual").unwrap();
    resources::text_outcome(&f.store, &permit, resources::now().unwrap(), true);
}
fn waiting(f: &Fixture, p: &Arc<Prepared>) -> (Launch, Permit) {
    let row = f.row(&p.agent);
    let s = &p.service;
    let current = || settings_for(&s.model);
    p.open(&f.store, &row, &f.cwd, s).unwrap();
    assert!(p.open(&f.store, &row, &f.cwd, s).is_err());
    let launch = before_launch(
        &f.store,
        &row,
        &f.cwd,
        &mut Some(s.clone()),
        Some(p.clone()),
    )
    .unwrap()
    .unwrap();
    let permit = p.authorize(&f.store, &row, &f.cwd, s).unwrap();
    launch.check(&permit).unwrap();
    for (key, body, config) in [
        (None, wire(TEXT), current()),
        (Some("someone-else"), wire(TEXT), current()),
        (Some(p.reference.as_str()), wire("different"), current()),
        (Some(&p.reference), wire(TEXT), json!({"choices":[]})),
    ] {
        assert!(p.prompt(key, &body, &config, &permit).is_err());
    }
    p.prompt(Some(&p.reference), &wire(TEXT), &current(), &permit)
        .unwrap();
    assert!(
        p.prompt(Some(&p.reference), &wire(TEXT), &current(), &permit)
            .is_err()
    );
    (launch, permit)
}
fn handoff(f: &Fixture, launch: &Launch, permit: &Permit, offered: &mut Vec<String>) -> bool {
    let (identity, revision) = f.launch_model(&launch.service_id, &permit.model);
    matches!(
        resources::with_permit(&f.store, permit, &identity, &revision, || commit(
            Some(launch),
            Some(permit),
            launch.prepared.as_deref(),
            || {
                offered.push(launch.service_id.clone());
                Ok(())
            }
        )),
        Ok(Some(Ok(())))
    )
}

#[tokio::test]
async fn source_order_alone_never_selects_a_different_execution_combination() {
    let f = Fixture::new();
    let m = manager(&f);
    observed(&f, A, "X", 2);
    observed(&f, B, "X", 1);
    f.enable(true);
    for (first, second) in [(1, 2), (2, 1), (1, 1)] {
        f.source_order(A, "X", first);
        f.source_order(B, "X", second);
        let id = format!("source-only-{first}-{second}");
        assert!(
            matches!(prepare_one(&f, &m, &id), Response::Hold { .. }),
            "{id}"
        );
        assert!(m.preparations.current(&id, &owner(&m, &id)).is_err());
    }
    f.source_order(A, "X", 1);
    f.rank(B, "X", 2);
    let selected = get(&f, &m, "explicit-combination");
    assert_eq!(selected.agent, B);
    assert!(selected.cancel());
    f.rank(A, "X", 2);
    assert!(matches!(
        prepare_one(&f, &m, "still-tied"),
        Response::Hold { .. }
    ));
}

#[tokio::test]
async fn a_saved_combination_default_does_not_follow_the_payer_to_another_service() {
    let f = Fixture::new();
    let m = manager(&f);
    observed(&f, A, "X", 1);
    observed(&f, B, "X", 2);
    // Same account and entitlement but a separate wire format and grant.
    let mut other = f.fact(A, "Y");
    other.billing_project = f.fact(A, "X").billing_project;
    other.settings = digest(&current());
    resources::observe(&f.store, other).unwrap();
    f.rank(A, "Y", 3);
    let permit = f.permit(A, "Y", false, "manual").unwrap();
    resources::text_outcome(&f.store, &permit, resources::now().unwrap(), true);
    f.enable(true);
    let first = get(&f, &m, "original-service");
    assert_eq!((&*first.agent, &*first.service.id), (A, "X"));
    assert!(first.cancel());
    f.grant(A, "X", Access::Revoked);
    let next = get(&f, &m, "remaining-grants");
    assert_eq!((&*next.agent, &*next.service.id), (B, "X"));
}

#[tokio::test]
async fn selection_through_the_real_catalog_fixes_one_target_and_one_offer() {
    let f = Fixture::new();
    let m = manager(&f);
    assert!(matches!(
        prepare_one(&f, &m, "closed"),
        Response::Hold { .. }
    ));
    observed(&f, A, "X", 3);
    f.enable(true);
    let only = get(&f, &m, "first");
    assert_eq!(only.agent, A);
    assert!(only.cancel());
    assert!(
        only.open(&f.store, &f.row(A), &f.cwd, &only.service)
            .is_err()
    );
    observed(&f, B, "X", 1);
    observed(&f, A, "Y", 2);
    let p = get(&f, &m, "second");
    assert_eq!(p.agent, B);
    assert_eq!(p.service.id, "X");
    assert!(matches!(
        prepare_one(&f, &m, "second"),
        Response::CheckOriginal
    ));
    let other = m
        .history_admission
        .fixture_owner("other", "second", "compute");
    assert!(m.preparations.current("second", &other).is_err());
    assert!(p.open(&f.store, &f.row(A), &f.cwd, &p.service).is_err());
    assert!(
        p.open(&f.store, &f.row(B), &f.cwd, &f.selection(A, "Y"))
            .is_err()
    );
    let (launch, permit) = waiting(&f, &p);
    let mut offered = Vec::new();
    assert!(handoff(&f, &launch, &permit, &mut offered));
    assert!(p.offered());
    assert!(!p.cancel());
    assert!(!handoff(&f, &launch, &permit, &mut offered));
    assert_eq!(offered, ["X"]);
    f.rank(A, "Y", 1);
    f.rank(B, "X", 2);
    let p = get(&f, &m, "third");
    assert_eq!(p.agent, A);
    assert_eq!(p.service.id, "Y");
    f.pause("Y", true);
    assert!(p.open(&f.store, &f.row(A), &f.cwd, &p.service).is_err());
    assert_eq!(offered, ["X"]);
}

#[tokio::test]
async fn same_target_drafts_have_separate_withdrawals_and_revocation_precedes_escrow() {
    let f = Fixture::new();
    let m = manager(&f);
    observed(&f, A, "X", 1);
    f.enable(true);
    let mut sent = Vec::new();
    let a = get(&f, &m, "a");
    let b = get(&f, &m, "b");
    let (la, pa) = waiting(&f, &a);
    let (lb, pb) = waiting(&f, &b);
    assert!(a.cancel());
    assert!(!handoff(&f, &la, &pa, &mut sent));
    assert!(handoff(&f, &lb, &pb, &mut sent));
    let c = get(&f, &m, "c");
    let (lc, pc) = waiting(&f, &c);
    f.grant(A, "X", Access::Revoked);
    assert!(!handoff(&f, &lc, &pc, &mut sent));
    assert_eq!(sent, ["X"]);
    assert!(matches!(prepare_one(&f, &m, "d"), Response::Hold { .. }));
}

#[tokio::test]
async fn a_scoped_confirmation_cannot_outlive_the_input_policy_or_automatic_switch() {
    let f = Fixture::new();
    let m = manager(&f);
    observed(&f, A, "X", 1);
    f.enable(true);
    for (paid, external, ask) in [
        (Rule::Ask, Rule::Allow, Consent::Payment),
        (Rule::Allow, Rule::Ask, Consent::External),
    ] {
        f.access(A, "X", Access::Automatic, paid, external).unwrap();
        let p = get(&f, &m, if paid == Rule::Ask { "pay" } else { "share" });
        assert_eq!(p.ask, Some(ask));
        assert!(p.open(&f.store, &f.row(A), &f.cwd, &p.service).is_err());
        assert!(!p.confirm(&f.store, &blocks("different")).unwrap());
        assert!(p.confirm(&f.store, &blocks(TEXT)).unwrap());
        assert!(p.confirm(&f.store, &blocks(TEXT)).is_err());
        let (l, permit) = waiting(&f, &p);
        f.enable(false);
        f.enable(true);
        assert!(!handoff(&f, &l, &permit, &mut Vec::new()));
        assert!(p.cancel());
    }
}

fn observe_text(launch: &Launch, session: &str, params: &Value) {
    if let Some(text) = text_for_delivery(launch, session, params) {
        text.delivered();
    }
}

#[tokio::test]
async fn an_earlier_message_never_establishes_new_text_eligibility() {
    let f = Fixture::new();
    let m = manager(&f);
    let mut data = f.fact(A, "X");
    data.settings = digest(&current());
    resources::observe(&f.store, data).unwrap();
    f.rank(A, "X", 1);
    f.enable(true);
    let launch = before_launch(
        &f.store,
        &f.row(A),
        &f.cwd,
        &mut Some(f.selection(A, "X")),
        None,
    )
    .unwrap()
    .unwrap();
    let chunk = |id: Value| {
        json!({"sessionId":"own","update":{
            "sessionUpdate":"agent_message_chunk","messageId":id,
            "content":{"type":"text","text":"A response"}
        }})
    };
    observe_text(&launch, "own", &chunk(json!("replayed")));
    observe_text(&launch, "another", &chunk(json!("fresh")));
    let turn = |ids: Vec<Value>, complete| {
        let permit = f.permit(A, "X", false, "manual").unwrap();
        let reply = Reply::start(
            Some(&launch),
            "own",
            &f.store,
            Some(Box::new(permit)),
            &current(),
        )
        .unwrap();
        for id in ids {
            let mut value = chunk(id.clone());
            if let Some(whitespace) = id.get("blank") {
                value["update"]["messageId"] = whitespace.clone();
                value["update"]["content"]["text"] = json!("  ");
            }
            observe_text(&launch, "own", &value);
        }
        reply.finish(complete);
        f.get(A, "X").text_confirmed
    };
    assert!(!turn(vec![json!({"blank":"prior-blank"})], false));
    assert!(!turn(vec![json!("prior-blank")], true));
    assert!(turn(
        vec![json!({"blank":"own-blank"}), json!("own-blank")],
        true
    ));
    assert!(!turn(vec![json!("replayed")], true));
    assert!(!turn(vec![json!("cancelled")], false));
    assert!(!turn(vec![json!("cancelled")], true));
    assert!(matches!(
        prepare_one(&f, &m, "stale"),
        Response::Hold { .. }
    ));
    assert!(!turn(vec![json!(false), json!(" ")], true));
    assert!(turn(
        vec![json!("cancelled"), json!("fresh"), json!("fresh")],
        true
    ));
    assert!(!turn(vec![json!("fresh"), json!("cancelled")], true));
    assert!(turn(vec![Value::Null], true));
}

#[tokio::test]
async fn eligibility_needs_a_positive_matching_reply_with_the_exact_settings_and_location() {
    let f = Fixture::new();
    let m = manager(&f);
    let mut data = f.fact(A, "X");
    data.settings = digest(&current());
    resources::observe(&f.store, data).unwrap();
    f.rank(A, "X", 1);
    f.enable(true);
    assert!(matches!(
        prepare_one(&f, &m, "no-reply"),
        Response::Hold { .. }
    ));
    let l = before_launch(
        &f.store,
        &f.row(A),
        &f.cwd,
        &mut Some(f.selection(A, "X")),
        None,
    )
    .unwrap()
    .unwrap();
    use crate::acp_client::session_routes::Routes;
    use agent_client_protocol::{Dispatch, UntypedMessage};
    let routes = Arc::new(Routes::default());
    let turn = |session: &str, kind: &str, text: &str, success: bool| {
        let permit = f.permit(A, "X", false, "manual").unwrap();
        let reply = Reply::start(
            Some(&l),
            "own",
            &f.store,
            Some(Box::new(permit)),
            &current(),
        )
        .unwrap();
        let update = UntypedMessage::new(
            "session/update",
            json!({"sessionId":session,"update":{"sessionUpdate":kind,"content":{"type":"text","text":text}}}),
        ).unwrap();
        let _ = routes
            .dispatch_with_resource(Dispatch::Notification(update), Some(&l))
            .unwrap();
        reply.finish(success);
        f.get(A, "X").text_confirmed
    };
    let register = |id: &str, abandoned: bool| {
        let (sender, inbox) = routes.channel();
        let guard = routes
            .register(
                id,
                sender,
                Arc::new(std::sync::atomic::AtomicBool::new(abandoned)),
                Arc::new(|_| {}),
            )
            .unwrap();
        (guard, inbox)
    };
    assert!(!turn("own", "agent_message_chunk", "unclaimed", true));
    {
        let (_guard, _inbox) = register("own", true);
        assert!(!turn("own", "agent_message_chunk", "abandoned", true));
    }
    {
        let (_guard, inbox) = register("own", false);
        drop(inbox);
        assert!(!turn("own", "agent_message_chunk", "closed", true));
    }
    let (_own, _inbox) = register("own", false);
    let (_other, _other_inbox) = register("other", false);
    assert!(!turn(
        "other",
        "agent_message_chunk",
        "from another session",
        true
    ));
    assert!(!turn("own", "agent_thought_chunk", "reasoning", true));
    assert!(!turn("own", "agent_message_chunk", " ", true));
    assert!(!turn("own", "agent_message_chunk", "partial", false));
    assert!(turn("own", "agent_message_chunk", "answer", true));
    let p = get(&f, &m, "text");
    let mut with_image = draft(&f, "media");
    with_image.blocks.push(Block::Image {
        data: "YQ==".into(),
        mime_type: "image/png".into(),
        uri: None,
    });
    assert!(matches!(
        prepare(&f.store, &m, with_image, "media".into(), owner(&m, "media")).unwrap(),
        Response::Hold { .. }
    ));
    let other = tempfile::tempdir().unwrap();
    let mut moved = draft(&f, "other");
    moved.cwd = other
        .path()
        .canonicalize()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    assert!(matches!(
        prepare(&f.store, &m, moved, "other".into(), owner(&m, "other")).unwrap(),
        Response::Hold { .. }
    ));
    assert!(!turn("own", "agent_message_chunk", "incomplete", false));
    assert!(p.open(&f.store, &f.row(A), &f.cwd, &p.service).is_err());
    assert!(matches!(
        prepare_one(&f, &m, "no-longer-known"),
        Response::Hold { .. }
    ));
}

#[tokio::test]
async fn manual_confirmation_reuses_the_original_queue_without_automatic_or_a_new_connection() {
    let f = Fixture::new();
    let m = manager(&f);
    observed(&f, A, "X", 1);
    f.access(A, "X", Access::Manual, Rule::Deny, Rule::Ask)
        .unwrap();
    let row = f.row(A);
    let service = f.selection(A, "X");
    let launch = before_launch(&f.store, &row, &f.cwd, &mut Some(service.clone()), None)
        .unwrap()
        .unwrap();
    assert!(launch.display().confirm);
    assert!(launch.prepared.is_none());
    let (identity, revision) = f.launch("X");
    let mut offered = 0;
    for label in ["withdrawn", "sent", "revoked"] {
        let read = resources::connection(&f.store, &row, &service, &f.cwd).unwrap();
        let target = Selected {
            ask: read.confirmation(),
            path_id: read.path_id,
            path_revision: read.queue_revision,
            agent_id: A.into(),
            service_id: "X".into(),
            service_revision: read.service_revision,
            model: read.model,
            source: read.display,
            maximum: read.maximum,
            decision: None,
            manual: Some(digest(&("native", "original", current()))),
        };
        let response = register(
            &m,
            draft(&f, label),
            label.into(),
            owner(&m, label),
            f.cwd.clone(),
            target,
        )
        .unwrap();
        let response = serde_json::to_value(&response).unwrap();
        assert_eq!(response["confirm"]["manual"], true);
        assert_eq!(response["confirm"]["permission"], "external");
        let guard = m.preparations.current(label, &owner(&m, label)).unwrap();
        assert!(guard.bind_manual("native", "original", &current()).is_err());
        assert!(!guard.confirm(&f.store, &blocks("changed")).unwrap());
        assert!(guard.confirm(&f.store, &blocks(TEXT)).unwrap());
        assert!(guard.open(&f.store, &row, &f.cwd, &service).is_err());
        assert!(
            guard
                .bind_manual("native", "replacement", &current())
                .is_err()
        );
        assert!(guard.bind_manual("other", "original", &current()).is_err());
        assert!(guard.bind_manual("native", "original", &json!({})).is_err());
        guard.bind_manual("native", "original", &current()).unwrap();
        assert!(guard.bind_manual("native", "original", &current()).is_err());
        let permit = guard.authorize(&f.store, &row, &f.cwd, &service).unwrap();
        assert!(!permit.automatic());
        assert!(
            guard
                .prompt(Some(label), &wire("other"), &current(), &permit)
                .is_err()
        );
        guard
            .prompt(Some(label), &wire(TEXT), &current(), &permit)
            .unwrap();
        if label == "withdrawn" {
            assert!(guard.cancel());
        }
        if label == "revoked" {
            f.pause("X", true);
        }
        let result = resources::with_permit(&f.store, &permit, &identity, &revision, || {
            commit(Some(&launch), Some(&permit), Some(&guard), || {
                offered += 1;
                Ok(())
            })
        });
        assert_eq!(matches!(result, Ok(Some(Ok(())))), label == "sent");
        assert_eq!(guard.offered(), label == "sent");
    }
    assert_eq!(offered, 1);
}

mod peer;

#[tokio::test]
async fn changed_competition_stops_the_original_selection_without_redirecting() {
    for after_queue in [true, false] {
        let f = Fixture::new();
        let m = manager(&f);
        observed(&f, A, "X", 2);
        observed(&f, B, "X", 3);
        f.enable(true);
        let first = get(&f, &m, "ordering");
        assert_eq!(first.agent, A);
        if after_queue {
            let (launch, permit) = waiting(&f, &first);
            f.rank(B, "X", 1);
            let mut sent = Vec::new();
            assert!(!handoff(&f, &launch, &permit, &mut sent));
            assert!(sent.is_empty());
        } else {
            f.rank(B, "X", 1);
            assert!(
                first
                    .open(&f.store, &f.row(A), &f.cwd, &first.service)
                    .is_err()
            );
        }
        assert!(!first.offered());
        assert_eq!(get(&f, &m, "next").agent, B);
    }
}
#[tokio::test]
async fn newly_observed_competitor_is_checked_but_other_services_do_not_cancel_the_winner() {
    let f = Fixture::new();
    let m = manager(&f);
    observed(&f, A, "X", 2);
    f.enable(true);
    let plan = get(&f, &m, "before");
    observed(&f, B, "X", 1);
    assert!(
        plan.open(&f.store, &f.row(A), &f.cwd, &plan.service)
            .is_err()
    );
    let next = get(&f, &m, "after");
    assert_eq!(next.agent, B);
    f.pause("Y", true);
    let (launch, permit) = waiting(&f, &next);
    f.pause("Y", false);
    let mut sent = Vec::new();
    assert!(handoff(&f, &launch, &permit, &mut sent));
    assert_eq!(sent, ["X"]);
}
