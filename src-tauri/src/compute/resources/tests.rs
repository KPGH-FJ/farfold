//! Isolated metadata, synthetic references and billing observations only.
use super::*;
use crate::compute::{
    commands::{Change, update},
    paths::{self, ResourcePath, Snapshot},
    policy::{AccessInput, AutomaticInput, GlobalInput, PauseInput, ScopeInput},
};
use crate::credentials::{SETTING, selected_service_revision};
use serde_json::json;
use std::{fs, sync::Barrier};

mod evidence;
mod existing_access;
mod service_states;

const AGENT_A: &str = "opencode";
const AGENT_B: &str = "registry:goose";
const MODEL: &str = "same-model";

pub(crate) struct Fixture {
    pub(crate) store: MetaStore,
    root: tempfile::TempDir,
    pub(crate) cwd: PathBuf,
}

impl Fixture {
    pub(crate) fn new() -> Self {
        Self::with_goose(None)
    }

    pub(crate) fn with_goose(code: Option<&str>) -> Self {
        let root = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&root.path().join("metadata.db")).unwrap();
        let cwd = root.path().canonicalize().unwrap();
        for id in [AGENT_A, "codex", "pi"] {
            store
                .insert_agent(&AgentRow {
                    id: id.into(),
                    name: id.into(),
                    source: "registry".into(),
                    command: std::env::current_exe()
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                    args: vec![],
                    env: vec![],
                    version: Some("1.0.0".into()),
                    handshake: None,
                    created_at: 12,
                    updated_at: 15,
                })
                .unwrap();
        }
        let saved = |id: &str, api: &str| {
            json!({
                "id":id, "label":"same-name", "provider":"synthetic",
                "endpoint":"https://service.fixture.test/v1", "apiType":api,
                "models":[MODEL], "secretRef":format!("private-reference-{id}"),
                "retired":[], "grants":[], "deleting":false,
            })
        };
        store
            .set_setting(
                SETTING,
                &json!([saved("X", "chat-completions"), saved("Y", "responses")]),
            )
            .unwrap();
        let fixture = Self { store, root, cwd };
        fixture.add_goose(code);
        fixture
    }

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    pub(crate) fn text_services(model: &str) -> Self {
        let (store, root, cwd) = crate::auth::copilot_tests::text_installation();
        let saved = |id: &str| {
            json!({
                "id":id,"label":"synthetic","provider":"synthetic",
                "endpoint":"https://openrouter.ai/api/v1","apiType":"responses",
                "models":[model],"secretRef":format!("private-reference-{id}"),
                "retired":[],"grants":[],"deleting":false,
            })
        };
        store
            .set_setting(SETTING, &json!([saved("X"), saved("Y")]))
            .unwrap();
        Self { store, root, cwd }
    }

    fn all(&self) -> Snapshot {
        paths::snapshot(&self.store, &self.cwd).unwrap()
    }

    pub(crate) fn get(&self, agent: &str, service: &str) -> ResourcePath {
        paths::snapshot_for(&self.store, &self.cwd, &self.cwd)
            .unwrap()
            .paths
            .into_iter()
            .find(|path| path.agent_id == agent && path.service_id == service)
            .unwrap()
    }

    fn apply(&self, change: Change) -> Result<Snapshot, String> {
        update(&self.store, &self.cwd, change)
    }

    pub(crate) fn access(
        &self,
        agent: &str,
        service: &str,
        access: Access,
        paid: Rule,
        external: Rule,
    ) -> Result<Snapshot, String> {
        self.apply(Change::Access(AccessInput {
            revision: self.all().revision,
            path_id: self.get(agent, service).path_id,
            access,
            paid,
            external,
            priority: Some(1),
            combination_priority: None,
        }))
    }

    pub(crate) fn rank(&self, agent: &str, service: &str, rank: u16) {
        self.order(agent, service, None, Some(rank))
    }

    pub(crate) fn source_order(&self, agent: &str, service: &str, rank: u16) {
        self.order(agent, service, Some(rank), None)
    }

    fn order(
        &self,
        agent: &str,
        service: &str,
        priority: Option<u16>,
        combination_priority: Option<u16>,
    ) {
        self.apply(Change::Access(AccessInput {
            revision: self.all().revision,
            path_id: self.get(agent, service).path_id,
            access: Access::Automatic,
            paid: Rule::Allow,
            external: Rule::Allow,
            priority,
            combination_priority,
        }))
        .unwrap();
    }

    pub(crate) fn grant(&self, agent: &str, service: &str, access: Access) {
        self.access(agent, service, access, Rule::Allow, Rule::Allow)
            .unwrap();
    }

    pub(crate) fn enable(&self, enabled: bool) {
        self.apply(Change::Automatic(AutomaticInput {
            revision: self.all().revision,
            enabled,
        }))
        .unwrap();
    }

    pub(crate) fn pause(&self, service_id: &str, paused: bool) {
        self.apply(Change::Pause(PauseInput {
            revision: self.all().revision,
            service_id: service_id.into(),
            paused,
        }))
        .unwrap();
    }

    pub(crate) fn global(&self, paid: Rule, external: Rule) {
        self.apply(Change::Global(GlobalInput {
            revision: self.all().revision,
            paid,
            external,
        }))
        .unwrap();
    }

    pub(crate) fn scope(&self, folder: &Path, paid: Rule, external: Rule) {
        self.apply(Change::Scope(ScopeInput {
            revision: self.all().revision,
            workspace: folder.to_str().unwrap().into(),
            paid,
            external,
        }))
        .unwrap();
    }

    pub(crate) fn selection(&self, agent: &str, service: &str) -> ServiceSelection {
        let path = self.get(agent, service);
        ServiceSelection {
            id: path.service_id,
            revision: Some(path.service_revision),
            model: path.model,
        }
    }

    pub(crate) fn row(&self, name: &str) -> AgentRow {
        self.store.get_agent(name).unwrap().unwrap()
    }

    pub(crate) fn permit(
        &self,
        agent: &str,
        service: &str,
        automatic: bool,
        intent: &str,
    ) -> Result<Permit, String> {
        authorize(
            &self.store,
            &self.row(agent),
            &self.selection(agent, service),
            &self.cwd,
            automatic,
            intent,
        )
    }

    pub(crate) fn launch(&self, service: &str) -> (ServiceIdentity, String) {
        self.launch_model(service, MODEL)
    }

    pub(crate) fn launch_model(&self, service: &str, model: &str) -> (ServiceIdentity, String) {
        let current =
            resource::selected(self.store.get_setting(SETTING).unwrap(), service, model).unwrap();
        let identity = current.identity(model);
        let revision = selected_service_revision(&identity, &current.revision);
        (identity, revision)
    }

    fn commit(&self, permit: &Permit, service: &str) -> bool {
        let (identity, launch) = self.launch(service);
        matches!(
            with_permit(&self.store, permit, &identity, &launch, || Ok::<_, ()>(())),
            Ok(Some(Ok(())))
        )
    }

    pub(crate) fn fact(&self, agent: &str, service: &str) -> SourceFact {
        let path = self.get(agent, service);
        let observed_at_ms = now().unwrap();
        SourceFact {
            agent_id: agent.into(),
            service_id: service.into(),
            model: MODEL.into(),
            path_id: path.path_id,
            service_revision: path.service_revision,
            issuer: "Synthetic".into(),
            workspace_only: false,
            subject: "private-subject".into(),
            tenant: "private-tenant".into(),
            billing_project: format!("private-project-{service}"),
            entitlement: "private-entitlement".into(),
            delivery_policy: None,
            settings: "verified-settings".into(),
            observed_at_ms,
            expires_at_ms: observed_at_ms + 60_000,
            maximum: None,
            windows: vec![],
            usage: Some(Usage {
                currency: "USD".into(),
                minor: 500,
                remaining_minor: None,
                observed_at_ms,
            }),
        }
    }

    fn saved(&self, edit: impl FnOnce(&mut Value)) {
        let mut raw = self.store.get_setting(SETTING).unwrap().unwrap();
        edit(&mut raw);
        self.store.set_setting(SETTING, &raw).unwrap();
    }
}

#[test]
fn one_intersection_both_directions_no_probe_or_implicit_permission() {
    let f = Fixture::new();
    let before = f.store.list_settings().unwrap();
    let s = f.all();
    assert!(!s.automatic);
    assert_eq!(s.paths.len(), 3);
    assert_eq!(s.paths.iter().filter(|p| p.agent_id == AGENT_A).count(), 2);
    assert_eq!(s.paths.iter().filter(|p| p.service_id == "X").count(), 2);
    assert!(s.paths.iter().all(|p| !p.source_verified
        && p.access == Access::Unconfirmed
        && !p.automatic_eligible
        && p.available
        && p.usage.is_none()));
    assert_ne!(f.get(AGENT_A, "X").path_id, f.get(AGENT_B, "X").path_id);
    let view = serde_json::to_string(&s).unwrap();
    for private in ["private-reference", "secretRef", "https://", "agentSetup"] {
        assert!(!view.contains(private));
    }
    assert!(
        f.access(AGENT_A, "X", Access::Automatic, Rule::Allow, Rule::Allow)
            .is_err()
    );
    assert!(f.permit(AGENT_A, "X", true, "none").is_err());
    assert!(f.permit(AGENT_A, "X", false, "explicit").is_ok());
    assert_eq!(f.store.list_settings().unwrap(), before);
}

#[test]
fn official_verification_never_follows_a_lookalike_destination() {
    assert!(paths::verification("https://openrouter.ai/api/v1/", "chat-completions").is_some());
    for other in [
        "https://openrouter.ai.other.test/api/v1",
        "http://openrouter.ai/api/v1",
        "https://openrouter.ai/api/v1?query=1",
        "https://openrouter.ai/api/v1/new",
        "https://other@openrouter.ai/api/v1",
        "https://openrouter.ai:8443/api/v1",
    ] {
        assert!(paths::verification(other, "chat-completions").is_none());
    }
}

#[test]
fn authorization_is_bound_to_installed_instance_source_and_exact_service_revision() {
    let f = Fixture::new();
    f.grant(AGENT_A, "X", Access::Manual);
    f.grant(AGENT_B, "X", Access::Manual);
    let a = f.permit(AGENT_A, "X", false, "a").unwrap();
    let b = f.permit(AGENT_B, "X", false, "b").unwrap();
    let original = f.all().revision;
    f.grant(AGENT_B, "X", Access::Revoked);
    assert!(!f.commit(&b, "X"));
    assert!(f.permit(AGENT_B, "X", false, "another").is_err());
    assert_eq!(f.get(AGENT_A, "X").access, Access::Manual);
    assert_eq!(f.get(AGENT_B, "X").access, Access::Revoked);
    assert!(
        f.apply(Change::Automatic(AutomaticInput {
            revision: original,
            enabled: true
        }))
        .is_err()
    );
    f.saved(|raw| raw[0]["label"] = json!("new display name"));
    assert!(!f.commit(&a, "Y"));
    assert!(f.commit(&a, "X"));
    assert!(!f.commit(&a.clone(), "X"));
    let y = f.permit(AGENT_A, "Y", false, "y").unwrap();
    let old = f.permit(AGENT_A, "X", false, "before rotation").unwrap();
    let (identity, launch) = f.launch("X");
    let old_fact = f.fact(AGENT_A, "X");
    f.saved(|raw| {
        raw[0]["retired"] = json!(["private-reference-X"]);
        raw[0]["secretRef"] = json!("private-reference-changed");
    });
    assert!(observe(&f.store, old_fact).is_err());
    assert!(matches!(
        with_permit(&f.store, &old, &identity, &launch, || -> Result<(), ()> {
            panic!("stale launch committed")
        }),
        Ok(None)
    ));
    assert!(!f.commit(&old, "X"));
    assert_eq!(identity, f.launch("X").0);
    assert!(f.permit(AGENT_A, "X", false, "after rotation").is_err());
    assert!(f.commit(&y, "Y"));
    f.grant(AGENT_A, "X", Access::Manual);
    let mut history = f.selection(AGENT_A, "X");
    history.revision = None;
    assert!(
        authorize(
            &f.store,
            &f.row(AGENT_A),
            &history,
            &f.cwd,
            false,
            "history"
        )
        .is_err()
    );
    let permit = f.permit(AGENT_A, "X", false, "before replacement").unwrap();
    let mut replacement = f.row(AGENT_A);
    replacement.args.push("another-installation".into());
    f.store.replace_agent_launch(&replacement).unwrap();
    assert!(!f.commit(&permit, "X"));
    assert_eq!(f.get(AGENT_A, "X").access, Access::Unconfirmed);
}

#[test]
fn policy_survives_reopening_but_live_billing_and_unknown_charges_are_not_recreated() {
    let f = Fixture::new();
    observe(&f.store, f.fact(AGENT_A, "X")).unwrap();
    f.grant(AGENT_A, "X", Access::Automatic);
    f.enable(true);
    let old = f.permit(AGENT_A, "X", true, "original").unwrap();
    let reopened = MetaStore::open(&f.root.path().join("metadata.db")).unwrap();
    let s = paths::snapshot(&reopened, &f.cwd).unwrap();
    assert!(s.automatic);
    assert!(
        s.paths
            .iter()
            .all(|p| !p.source_verified && !p.automatic_eligible)
    );
    let (identity, launch) = f.launch("X");
    assert!(with_permit(&reopened, &old, &identity, &launch, || Ok::<_, ()>(())).is_err());
    assert!(
        authorize(
            &reopened,
            &f.row(AGENT_A),
            &f.selection(AGENT_A, "X"),
            &f.cwd,
            true,
            "new"
        )
        .is_err()
    );
}

#[test]
fn scope_cannot_relax_an_ancestor_and_resuming_does_not_revive_a_queued_attempt() {
    let f = Fixture::new();
    let parent = f.cwd.join("private");
    let child = parent.join("nested");
    fs::create_dir_all(&child).unwrap();
    let row = f.row(AGENT_A);
    let selection = f.selection(AGENT_A, "X");
    let queued = authorize(&f.store, &row, &selection, &child, false, "one").unwrap();
    f.scope(&parent.join("."), Rule::Allow, Rule::Deny);
    f.scope(&child, Rule::Allow, Rule::Allow);
    assert!(authorize(&f.store, &row, &selection, &child, false, "two").is_err());
    let restricted = existing(&f.store, &row, &child, false).unwrap();
    assert!(with_existing(&f.store, AGENT_A, &child, &restricted, || ()).is_err());
    let other = existing(&f.store, &row, &f.cwd, false).unwrap();
    assert!(with_existing(&f.store, AGENT_A, &f.cwd, &other, || ()).is_ok());
    assert!(f.permit(AGENT_A, "X", false, "unrelated").is_ok());
    f.scope(&parent, Rule::Allow, Rule::Allow);
    assert!(!f.commit(&queued, "X"));
    assert!(authorize(&f.store, &row, &selection, &child, false, "three").is_ok());
    let x = f.permit(AGENT_A, "X", false, "x").unwrap();
    let y = f.permit(AGENT_A, "Y", false, "y").unwrap();
    f.pause("X", true);
    assert!(f.permit(AGENT_B, "X", false, "b").is_err());
    f.pause("X", false);
    assert!(!f.commit(&x, "X"));
    assert!(f.commit(&y, "Y"));
}

#[test]
fn paid_automatic_requires_a_current_source_one_approval_and_verified_settings() {
    let f = Fixture::new();
    let mut fact = f.fact(AGENT_A, "X");
    fact.settings.clear();
    observe(&f.store, fact).unwrap();
    f.grant(AGENT_A, "X", Access::Automatic);
    f.enable(true);
    assert!(f.permit(AGENT_A, "X", true, "unknown-settings").is_err());
    observe(&f.store, f.fact(AGENT_A, "X")).unwrap();
    let path = f.get(AGENT_A, "X");
    assert!(path.source_verified && path.automatic_eligible);
    assert!(path.maximum.is_none());
    assert_eq!(path.settings, "verified-settings");
    assert!(path.source.as_deref().unwrap().starts_with("Synthetic · "));
    let view = serde_json::to_string(&path).unwrap();
    assert!(!view.contains("private-"));
    assert!(!view.contains("verified-settings"));
    assert!(!view.contains("sourceId"));
    assert!(view.contains("remainingMinor"));
    assert!(
        !serde_json::to_string(
            &f.store
                .list_settings()
                .unwrap()
                .into_iter()
                .filter(|(key, _)| key.starts_with("compute."))
                .collect::<Vec<_>>()
        )
        .unwrap()
        .contains("private-")
    );
    let automatic = f.permit(AGENT_A, "X", true, "auto").unwrap();
    assert_eq!(automatic.path_revision, path.path_revision);
    let manual = f.permit(AGENT_A, "X", false, "manual").unwrap();
    f.enable(false);
    assert!(!f.commit(&automatic, "X"));
    assert!(f.commit(&manual, "X"));
    f.enable(true);
    assert!(!f.commit(&automatic, "X"));
    f.access(AGENT_A, "X", Access::Automatic, Rule::Deny, Rule::Allow)
        .unwrap();
    assert!(f.permit(AGENT_A, "X", true, "unknown-cost").is_err());
    assert!(f.permit(AGENT_A, "X", false, "manual-new").is_ok());
    f.scope(&f.cwd, Rule::Deny, Rule::Allow);
    assert!(f.permit(AGENT_A, "X", false, "folder-denied").is_err());
    let mut free = f.fact(AGENT_A, "X");
    free.maximum = Some(Charge {
        currency: "USD".into(),
        minor: 0,
    });
    observe(&f.store, free).unwrap();
    let ready = f.permit(AGENT_A, "X", true, "proved-free").unwrap();
    invalidate(&f.store, "X", &path.service_revision).unwrap();
    assert!(!f.commit(&ready, "X"));
    assert!(f.permit(AGENT_A, "X", true, "lost").is_err());
    assert!(f.permit(AGENT_A, "X", false, "lost-manual").is_err());
    let mut different = f.fact(AGENT_A, "X");
    different.billing_project = "another-billing-project".into();
    different.maximum = Some(Charge {
        currency: "USD".into(),
        minor: 0,
    });
    observe(&f.store, different).unwrap();
    assert!(f.permit(AGENT_A, "X", true, "changed").is_err());
}

#[test]
fn one_atomic_offer_for_two_agents_on_one_pool_and_escrow_refusal_releases_it() {
    let f = Fixture::new();
    let time = now().unwrap();
    for agent in [AGENT_A, AGENT_B] {
        let mut fact = f.fact(agent, "X");
        fact.windows.push(Limit {
            pool: "same".into(),
            window: "daily".into(),
            unit: "request".into(),
            revision: 1,
            observed_at_ms: time,
            expires_at_ms: time + 60_000,
            reset_at_ms: time + 120_000,
            remaining: Some(30),
            limit: None,
            used: None,
            reserve: 20,
            bound: Some(8),
            enforced: true,
            reconciled: true,
        });
        observe(&f.store, fact).unwrap();
        f.grant(agent, "X", Access::Automatic);
    }
    f.enable(true);
    let (identity, launch) = f.launch("X");
    let refused = f.permit(AGENT_A, "X", true, "cancelled").unwrap();
    assert_eq!(
        with_permit(&f.store, &refused, &identity, &launch, || Err::<(), _>(
            "unsent"
        ))
        .unwrap(),
        Some(Err("unsent"))
    );
    let a = f.permit(AGENT_A, "X", true, "a").unwrap();
    let b = f.permit(AGENT_B, "X", true, "b").unwrap();
    let start = Barrier::new(2);
    let offer = |permit| {
        start.wait();
        f.commit(permit, "X")
    };
    let (first, second) = std::thread::scope(|scope| {
        let first = scope.spawn(|| offer(&a));
        (offer(&b), first.join().unwrap())
    });
    assert_ne!(first, second);
    for agent in [AGENT_A, AGENT_B] {
        let path = f.get(agent, "X");
        assert_eq!(path.quota[0].remaining, Some(2));
        assert!(!path.automatic_eligible);
        assert!(f.permit(agent, "X", true, "too large").is_err());
    }
    assert!(f.permit(AGENT_A, "Y", false, "independent").is_ok());
}

#[test]
fn history_source_is_verified_without_reinterpreting_a_same_model_service() {
    let f = Fixture::new();
    let (identity, _) = f.launch("X");
    let original = resource::current(&f.store, &identity).unwrap();
    f.saved(|saved| saved[0]["secretRef"] = json!("different-reference"));
    assert_ne!(
        original.revision,
        resource::current(&f.store, &identity).unwrap().revision
    );
    f.saved(|saved| saved[0]["endpoint"] = json!("https://changed.fixture.test/v1"));
    assert!(resource::current(&f.store, &identity).is_err());
}

#[test]
fn trusted_settings_require_the_same_billing_source_service_and_live_reading() {
    let f = Fixture::new();
    let mut fact = f.fact(AGENT_A, "X");
    fact.settings.clear();
    observe(&f.store, fact).unwrap();
    let path = f.get(AGENT_A, "X");
    let source = path.source_id.as_ref().unwrap();
    let update = |version: &str, payer: &str, settings: &str| {
        confirm_settings(&f.store, &path.path_id, version, payer, settings, None)
    };
    assert!(update(&path.service_revision, source, "").is_err());
    assert!(update(&path.service_revision, "different", "reasoning").is_err());
    assert!(update("older", source, "reasoning").is_err());
    update(&path.service_revision, source, "confirmed-model").unwrap();
    let updated = f.get(AGENT_A, "X");
    assert_eq!(updated.settings, "confirmed-model");
    assert_ne!(path.path_revision, updated.path_revision);
    invalidate(&f.store, "X", &path.service_revision).unwrap();
    assert!(update(&path.service_revision, source, "reasoning").is_err());
}

#[test]
fn upstream_denial_retires_a_pending_permission_without_disabling_a_replacement() {
    let f = Fixture::new();
    let path = f.get(AGENT_A, "X");
    let open = f.permit(AGENT_A, "X", false, "pending").unwrap();
    suspend(&f.store, "X", &path.service_revision).unwrap();
    assert!(f.get(AGENT_A, "X").paused);
    assert!(f.get(AGENT_B, "X").paused);
    assert!(!f.get(AGENT_A, "Y").paused);
    f.pause("X", false);
    assert!(!f.commit(&open, "X"));
    f.saved(|services| services[0]["secretRef"] = json!("replacement-reference"));
    suspend(&f.store, "X", &path.service_revision).unwrap();
    assert!(!f.get(AGENT_A, "X").paused);
}

#[test]
fn manual_consent_is_single_use_and_cannot_expand_to_other_terms() {
    let f = Fixture::new();
    observe(&f.store, f.fact(AGENT_A, "X")).unwrap();
    f.access(AGENT_A, "X", Access::Manual, Rule::Deny, Rule::Ask)
        .unwrap();
    assert!(!f.all().automatic);
    let authorize_once = |consent| {
        authorize_with_consent(
            &f.store,
            &f.row(AGENT_A),
            &f.selection(AGENT_A, "X"),
            &f.cwd,
            false,
            "once",
            Some(consent),
        )
    };
    assert!(f.permit(AGENT_A, "X", false, "ordinary").is_err());
    assert!(authorize_once(Consent::Payment).is_err());
    let setup = connection(
        &f.store,
        &f.row(AGENT_A),
        &f.selection(AGENT_A, "X"),
        &f.cwd,
    )
    .unwrap();
    assert_eq!(setup.confirmation(), Some(Consent::External));
    assert!(!f.commit(&setup, "X"));
    let external = authorize_once(Consent::External).unwrap();
    assert!(f.commit(&external, "X"));
    assert!(!f.commit(&external, "X"));
    let before = authorize_once(Consent::External).unwrap();
    f.scope(&f.cwd, Rule::Ask, Rule::Allow);
    assert!(!f.commit(&before, "X"));
    assert!(authorize_once(Consent::Payment).is_err());
    assert!(authorize_once(Consent::External).is_err());
    f.access(AGENT_A, "X", Access::Manual, Rule::Deny, Rule::Allow)
        .unwrap();
    let approved = authorize_once(Consent::Payment).unwrap();
    f.scope(&f.cwd, Rule::Deny, Rule::Allow);
    assert!(!f.commit(&approved, "X"));
    assert!(authorize_once(Consent::Payment).is_err());
}

#[test]
fn global_limits_bind_every_service_and_survive_reopening_and_lifting() {
    let f = Fixture::new();
    let legacy = Policy::read(None).unwrap().encode().unwrap();
    assert!(legacy.get("global").is_none());
    assert!(Policy::read(Some(legacy)).is_ok());
    observe(&f.store, f.fact(AGENT_A, "X")).unwrap();
    f.grant(AGENT_A, "X", Access::Automatic);
    f.enable(true);
    let auto = f.permit(AGENT_A, "X", true, "auto").unwrap();
    let manual = f.permit(AGENT_B, "X", false, "manual").unwrap();
    let existing_connection = existing(&f.store, &f.row(AGENT_B), &f.cwd, false).unwrap();
    let before = f.all().revision;
    f.global(Rule::Allow, Rule::Deny);
    assert!(
        f.apply(Change::Global(GlobalInput {
            revision: before,
            paid: Rule::Allow,
            external: Rule::Allow,
        }))
        .is_err()
    );
    f.scope(&f.cwd, Rule::Allow, Rule::Allow);
    assert!(!f.get(AGENT_A, "X").automatic_eligible);
    assert!(f.permit(AGENT_A, "X", false, "manual").is_err());
    assert!(f.permit(AGENT_B, "X", false, "other").is_err());
    assert!(f.permit(AGENT_A, "Y", false, "secondary").is_err());
    assert!(
        with_existing(&f.store, AGENT_B, &f.cwd, &existing_connection, || panic!(
            "blocked"
        ))
        .is_err()
    );
    let history = existing(&f.store, &f.row(AGENT_B), &f.cwd, false).unwrap();
    assert!(with_existing(&f.store, AGENT_B, &f.cwd, &history, || panic!("blocked")).is_err());
    let other = tempfile::tempdir().unwrap();
    let folder = other.path().canonicalize().unwrap();
    let reopened = MetaStore::open(&f.root.path().join("metadata.db")).unwrap();
    let snap = paths::snapshot_for(&reopened, &f.cwd, &folder).unwrap();
    assert!(snap.global.external == Rule::Deny);
    assert!(snap.automatic && snap.paths.iter().all(|p| !p.available));
    f.global(Rule::Allow, Rule::Allow);
    assert!(!f.commit(&auto, "X"));
    assert!(!f.commit(&manual, "X"));
    assert!(
        with_existing(&f.store, AGENT_B, &f.cwd, &existing_connection, || panic!(
            "stale"
        ))
        .is_err()
    );
    assert!(f.permit(AGENT_A, "X", true, "fresh").is_ok());
    assert!(f.permit(AGENT_B, "X", false, "new manual").is_ok());
}

#[test]
fn global_payment_cannot_be_relaxed_by_a_folder_or_one_time_grant() {
    let f = Fixture::new();
    observe(&f.store, f.fact(AGENT_A, "X")).unwrap();
    f.grant(AGENT_A, "X", Access::Automatic);
    f.enable(true);
    f.scope(&f.cwd, Rule::Allow, Rule::Allow);
    let approve = |automatic| {
        authorize_with_consent(
            &f.store,
            &f.row(AGENT_A),
            &f.selection(AGENT_A, "X"),
            &f.cwd,
            automatic,
            "asked",
            Some(Consent::Payment),
        )
    };
    f.global(Rule::Ask, Rule::Allow);
    assert!(f.permit(AGENT_A, "X", false, "ordinary").is_err());
    assert!(f.permit(AGENT_A, "X", true, "automatic").is_err());
    assert!(approve(true).is_ok());
    let once = approve(false).unwrap();
    f.global(Rule::Deny, Rule::Allow);
    assert!(!f.commit(&once, "X"));
    assert!(approve(true).is_err() && approve(false).is_err());
    assert!(f.permit(AGENT_B, "X", false, "unknown").is_err());
    let mut free = f.fact(AGENT_A, "X");
    free.maximum = Some(Charge {
        currency: "USD".into(),
        minor: 0,
    });
    observe(&f.store, free).unwrap();
    assert!(f.permit(AGENT_A, "X", false, "proved").is_ok());
    f.scope(&f.cwd, Rule::Allow, Rule::Deny);
    f.global(Rule::Allow, Rule::Allow);
    assert!(f.permit(AGENT_A, "X", false, "folder").is_err());
}

#[test]
fn ordinary_codex_cannot_qualify_a_saved_service_for_launch_or_restore() {
    let f = Fixture::new();
    let before = f.store.list_settings().unwrap();
    assert!(f.all().paths.iter().all(|path| path.agent_id != "codex"));
    let selection = f.selection(AGENT_A, "Y");
    assert!(
        authorize(
            &f.store,
            &f.row("codex"),
            &selection,
            &f.cwd,
            false,
            "no-access"
        )
        .is_err()
    );
    assert!(connection(&f.store, &f.row("codex"), &selection, &f.cwd).is_err());
    assert_eq!(f.store.list_settings().unwrap(), before);
}

#[test]
fn a_saved_messages_route_cannot_bypass_the_picker_on_open_or_restore() {
    let f = Fixture::new();
    f.saved(|raw| raw[1]["apiType"] = json!("messages"));
    let before = f.store.list_settings().unwrap();
    let selection = ServiceSelection {
        id: "Y".into(),
        revision: None,
        model: MODEL.into(),
    };
    assert!(f.all().paths.iter().all(|path| path.service_id != "Y"));
    let row = f.row(AGENT_A);
    for problem in [
        authorize(&f.store, &row, &selection, &f.cwd, false, "no-access").err(),
        connection(&f.store, &row, &selection, &f.cwd).err(),
    ] {
        assert!(problem.is_some_and(|reason| reason.contains("OpenCode")));
    }
    assert_eq!(f.store.list_settings().unwrap(), before);
}
