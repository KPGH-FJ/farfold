//! A configured service belongs to one conversation process. Keep its
//! original credential revision in the existing history, never the key.
pub(crate) mod input;
pub(crate) mod preparation;
mod selection;
use super::service_config::goose_relay::Gate;
use super::{
    manager::ManagedConnection,
    model_guard::Snapshot,
    service_connection::{ServiceContext, ServiceRecord},
};
use crate::{
    compute::resources::{self, Permit},
    credentials::{self, ServiceSelection, resource},
    meta_store::{AgentRow, MetaStore},
};
use preparation::Prepared;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::{
    Arc, Mutex, Weak,
    atomic::{AtomicBool, Ordering},
};

const CHANGED: &str = "无法核实原对话的费用来源，请检查账号与服务。原内容已保留。";

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Binding {
    pub revision: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    payer: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DisplayBinding {
    revision: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    confirm: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
}

impl Binding {
    fn allows(&self, permit: &Permit) -> bool {
        let same_payer = self.payer.is_some() && self.payer == permit.source_id;
        if self.revision == permit.service_revision {
            self.payer == permit.source_id
        } else {
            // A new key needs positive entitlement proof and a fresh grant.
            same_payer && permit.explicit
        }
    }
}

pub(super) struct Launch {
    pub binding: Binding,
    pub service_id: String,
    instance: String,
    path: String,
    path_revision: String,
    source: Option<String>,
    confirm: bool,
    prepared: Option<Arc<Prepared>>,
    text: Mutex<TextEvidence>,
    pub(super) relay: std::sync::OnceLock<Arc<Gate>>,
}

impl Launch {
    pub(super) fn watch_relay(&self, gate: Arc<Gate>) -> Result<(), String> {
        self.relay.set(gate).map_err(|_| CHANGED.into())
    }

    pub(super) fn needs_reconnect(&self) -> bool {
        self.relay.get().is_some_and(|gate| gate.failed())
    }

    pub(super) fn display(&self) -> DisplayBinding {
        DisplayBinding {
            revision: self.binding.revision.clone(),
            source: self.source.clone(),
            confirm: self.confirm,
        }
    }

    // Credentials and process launch may be separated by waits for the
    // installed program, keychain or original owner. The authorization
    // just checked must still be for the exact plan that started the open.
    pub(super) fn recheck(
        &self,
        store: &MetaStore,
        row: &AgentRow,
        cwd: &Path,
        selected: &ServiceSelection,
    ) -> Result<(), String> {
        let permit = require_launch(store, row, cwd, selected, self.prepared.as_deref())?;
        if selected.id != self.service_id
            || self.path != permit.path_id
            || self.path_revision != permit.path_revision
        {
            return Err(CHANGED.into());
        }
        self.check(&permit)
    }

    pub(super) fn before_start(
        &self,
        store: &MetaStore,
        row: &AgentRow,
        cwd: &Path,
        context: Option<&ServiceContext>,
    ) -> Result<(), String> {
        let context = context.ok_or(CHANGED)?;
        if context.revision
            != credentials::selected_service_revision(&context.identity, &self.binding.revision)
        {
            return Err(CHANGED.into());
        }
        self.recheck(
            store,
            row,
            cwd,
            &ServiceSelection {
                id: context.identity.id.clone(),
                model: context.identity.model.clone(),
                revision: Some(self.binding.revision.clone()),
            },
        )
    }

    fn check(&self, permit: &Permit) -> Result<(), String> {
        if self.needs_reconnect()
            || self.instance != permit.instance_id
            || !self.binding.allows(permit)
            || self.binding.revision != permit.service_revision
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

/// Recovery may renew a revision only for the same proven and reauthorized
/// payer. Never accept a renderer-supplied revision as historical evidence.
pub(super) fn restore(
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    record: Option<&ServiceRecord>,
    selection: &mut Option<ServiceSelection>,
) -> Result<Option<Binding>, String> {
    let Some(ServiceRecord::Configured {
        identity, binding, ..
    }) = record
    else {
        return Ok(None);
    };
    let service = resource::current(store, identity)?;
    if binding.is_none() && service.rotated {
        return Err(CHANGED.into());
    }
    let selected = selection.as_mut().ok_or(CHANGED)?;
    selected.revision = Some(service.revision);
    let active = resources::connection(store, row, selected, cwd)?;
    // A new reading cannot retroactively attribute a historical request
    // to today's project. An unchanged legacy service stays unattributed.
    if binding
        .as_ref()
        .map_or(active.source_id.is_some(), |original| {
            !original.allows(&active)
        })
    {
        return Err(CHANGED.into());
    }
    Ok(Some(Binding {
        revision: active.service_revision,
        payer: active.source_id,
    }))
}

fn require_launch(
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    selected: &ServiceSelection,
    prepared: Option<&Prepared>,
) -> Result<Permit, String> {
    if let Some(prepared) = prepared {
        let permit = prepared.authorize(store, row, cwd, selected)?;
        if !prepared.launching() {
            return Err(CHANGED.into());
        }
        return Ok(permit);
    }
    resources::connection(store, row, selected, cwd)
}

pub(super) fn before_launch(
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    selection: &mut Option<ServiceSelection>,
    prepared: Option<Arc<Prepared>>,
) -> Result<Option<Launch>, String> {
    let Some(selected) = selection else {
        if prepared.is_some() {
            return Err(CHANGED.into());
        }
        return Ok(None);
    };
    let review = require_launch(store, row, cwd, selected, prepared.as_deref())?;
    // The subsequent secret lookup must match this very review.
    selected.revision = Some(review.service_revision.clone());
    Ok(Some(Launch {
        service_id: selected.id.clone(),
        confirm: review.confirmation().is_some(),
        binding: Binding {
            revision: review.service_revision,
            payer: review.source_id,
        },
        instance: review.instance_id,
        path: review.path_id,
        path_revision: review.path_revision,
        source: review.display,
        prepared,
        text: Default::default(),
        relay: Default::default(),
    }))
}

pub(super) fn bind_record(
    store: &MetaStore,
    connection: &ManagedConnection,
    mut record: Option<ServiceRecord>,
    recorded_config: Option<&mut Value>,
) -> Result<Option<ServiceRecord>, String> {
    if recorded_config.is_some()
        && super::service_connection::recorded_service(recorded_config.as_deref())? != record
    {
        return Err(CHANGED.into());
    }
    if let Some(ServiceRecord::Configured {
        identity, binding, ..
    }) = record.as_mut()
        && let Some(launch) = connection.life.resource.get()
    {
        let service = connection.service.as_ref().ok_or(CHANGED)?;
        if credentials::with_current_service_connection(store, identity, &service.revision, || ())?
            .is_none()
            || identity != &service.identity
            || credentials::selected_service_revision(identity, &launch.binding.revision)
                != service.revision
            || binding
                .as_ref()
                .and_then(|old| old.payer.as_ref())
                .is_some_and(|payer| Some(payer) != launch.binding.payer.as_ref())
        {
            return Err(CHANGED.into());
        }
        // Plan::new compares the full in-memory source. A version 2
        // record can predate bindings, or carry the old revision after
        // a proved same-payer rotation. Keep every other field untouched.
        // This is a local copy. Opening alone never overwrites the index.
        if let Some(value) = recorded_config
            && value["_farfoldConfig"] == 2
        {
            if binding.as_ref().and_then(|old| old.payer.as_ref()) != launch.binding.payer.as_ref()
            {
                return Err(CHANGED.into());
            }
            value["_farfoldService"]["binding"] =
                serde_json::to_value(&launch.binding).map_err(|_| CHANGED)?;
        }
        *binding = Some(launch.binding.clone());
    }
    Ok(record)
}

/// Use the actual model confirmed by the live ACP connection. A source can
/// have several differently authorized models behind the same credential.
fn selection(
    launch: &ServiceContext,
    revision: String,
    current: &Value,
) -> Result<ServiceSelection, String> {
    let snapshot: Snapshot = serde_json::from_value(current.clone()).map_err(|_| CHANGED)?;
    let mut models = snapshot
        .choices
        .iter()
        .filter(|choice| choice.category == "model");
    let model = models.next().ok_or(CHANGED)?;
    let prefix = launch
        .model_id
        .strip_suffix(&launch.identity.model)
        .ok_or(CHANGED)?;
    let actual = model
        .value
        .strip_prefix(prefix)
        .filter(|s| !s.is_empty())
        .ok_or(CHANGED)?;
    if models.next().is_some() || model.kind != "select" {
        return Err(CHANGED.into());
    }
    Ok(ServiceSelection {
        id: launch.identity.id.clone(),
        model: actual.to_owned(),
        revision: Some(revision),
    })
}

#[cfg(any(target_os = "macos", test))]
pub(super) fn check_first_text(
    store: &MetaStore,
    agent: &str,
    folder: &Path,
    model: &str,
    text: &str,
    token: &str,
) -> Result<(), String> {
    let path = crate::compute::routing::Candidate {
        agent_id: agent.into(),
        path_ref: agent.into(),
        model: model.into(),
        external: Some(true),
        ..Default::default()
    };
    selection::fixed(
        store,
        &[input::Block::Text { text: text.into() }],
        folder,
        token,
        path,
        None,
    )
}

pub(super) const LIMITS: &str = "PROMPT_COMPUTE_LIMITS";
pub(super) const REVIEW: &str = "PROMPT_COMPUTE_REVIEW";
pub(super) const RECONNECT: &str = "SERVICE_UNAVAILABLE";

// A stale connection cannot be renewed by reviewing the same message.
// Both manual review and queue admission must expose the reconnect action.
fn check_service(store: &MetaStore, service: &ServiceContext) -> Result<(), String> {
    if !matches!(
        credentials::with_current_service_connection(
            store,
            &service.identity,
            &service.revision,
            || ()
        ),
        Ok(Some(()))
    ) {
        return Err(RECONNECT.into());
    }
    Ok(())
}

/// Queue entries keep only an opaque digest. Content, model, folder, grant
/// and connection are all checked again. This value never grants permission.
fn manual_authorization(
    revision: &str,
    session: &str,
    connection: &str,
    current: &Value,
    blocks: &[input::Block],
) -> String {
    credentials::digest(&(revision, session, connection, current, blocks))
}

pub(super) struct Submission<'a> {
    pub agent: &'a str,
    pub cwd: &'a Path,
    pub session: &'a str,
    pub current: &'a Value,
    pub token: &'a str,
    pub content: &'a Value,
    pub draft: Option<Value>,
    pub authorization: Option<&'a str>,
    pub reference: Option<&'a str>,
    pub caller: Option<super::history_admission::Owner>,
    pub connection: Option<&'a str>,
}
pub(super) struct Authorized {
    pub(super) permit: Box<Permit>,
    pub(super) prepared: Option<Arc<Prepared>>,
}

pub(super) fn check(
    manager: &super::manager::AcpManager,
    store: &MetaStore,
    input: Submission<'_>,
) -> Result<Option<Authorized>, String> {
    let actual = manager.session_connection(input.agent, input.cwd, input.session)?;
    if input.connection != Some(actual.connection_id.as_str()) {
        return Err(CHANGED.into());
    }
    let launch = actual.life.resource.get();
    let automatic = launch
        .and_then(|r| r.prepared.as_ref())
        .filter(|p| !p.offered());
    let pending = match (automatic, input.reference) {
        (Some(guard), _) => Some(guard.clone()),
        (None, Some(reference)) => Some(preparation::manual_guard(
            manager,
            input.caller.as_ref().ok_or(CHANGED)?,
            reference,
            input.session,
            &actual.connection_id,
            input.current,
        )?),
        (None, None) => None,
    };
    if pending.as_ref().is_some_and(|p| {
        !input
            .caller
            .as_ref()
            .is_some_and(|owner| p.same_owner(owner))
    }) {
        return Err(CHANGED.into());
    }
    let permit = match &actual.service {
        Some(service) => {
            let launch = launch.ok_or(CHANGED)?;
            check_service(store, service)?;
            let selected = selection(service, launch.binding.revision.clone(), input.current)?;
            let row = store.get_agent(input.agent)?.ok_or(CHANGED)?;
            let permit = if let Some(guard) = &pending {
                guard.authorize(store, &row, input.cwd, &selected)?
            } else {
                resources::authorize(store, &row, &selected, input.cwd, false, input.token)?
            };
            launch.check(&permit).map_err(|_| RECONNECT)?;
            if permit.automatic()
                && !proves_provider(input.agent, service, actual.copilot_sdk_origin.is_some())
            {
                return Err(CHANGED.into());
            }
            Some(permit)
        }
        None => {
            if launch.is_some() {
                return Err(CHANGED.into());
            }
            resources::with_existing(
                store,
                input.agent,
                input.cwd,
                actual.life.existing.get().ok_or(RECONNECT)?,
                || (),
            )
            .map_err(|_| RECONNECT)?;
            None
        }
    };
    if let Some(guard) = &pending {
        if input.draft.is_some() || input.authorization.is_some() {
            return Err(CHANGED.into());
        }
        guard.prompt(
            input.reference,
            input.content,
            input.current,
            permit.as_ref().ok_or(CHANGED)?,
        )?;
    } else {
        if input.reference.is_some() {
            return Err(CHANGED.into());
        }
        let blocks: Vec<input::Block> =
            serde_json::from_value(input.draft.ok_or(CHANGED)?).map_err(|_| CHANGED)?;
        let expected = permit.as_ref().map(|permit| {
            manual_authorization(
                &permit.queue_revision,
                input.session,
                &actual.connection_id,
                input.current,
                &blocks,
            )
        });
        if expected.as_deref() != input.authorization {
            return Err(REVIEW.into());
        }
        let path = selection::fixed_candidate(input.agent, input.current, permit.as_ref());
        selection::fixed(
            store,
            &blocks,
            input.cwd,
            input.token,
            path,
            permit.as_ref(),
        )?;
        if input::projection(blocks).ok_or(CHANGED)? != input::fingerprint(input.content.clone()) {
            return Err(CHANGED.into());
        }
    }
    Ok(permit.map(|permit| Authorized {
        permit: Box::new(permit),
        prepared: pending,
    }))
}

pub(super) fn commit<T>(
    launch: Option<&Launch>,
    permit: Option<&Permit>,
    guard: Option<&Prepared>,
    send: impl FnOnce() -> Result<T, super::history_admission::Failure>,
) -> Result<T, super::history_admission::Failure> {
    use super::history_admission::Failure;
    if launch.is_some_and(Launch::needs_reconnect) {
        return Err(Failure::Cancelled);
    }
    let prepared = launch.and_then(|launch| launch.prepared.as_deref());
    if permit.is_some_and(Permit::automatic) {
        let original = prepared.ok_or(Failure::Cancelled)?;
        if !guard.is_some_and(|p| std::ptr::eq(p, original)) {
            return Err(Failure::Cancelled);
        }
        return original.commit(send);
    }
    if prepared.is_some_and(|p| !p.offered()) {
        return Err(Failure::Cancelled);
    }
    if permit.is_some_and(|p| p.confirmation().is_some()) {
        return guard.ok_or(Failure::Cancelled)?.commit(send);
    }
    if guard.is_some() {
        return Err(Failure::Cancelled);
    }
    send()
}

pub(super) struct TextObservation {
    session: String,
    received: AtomicBool,
}

impl TextObservation {
    pub(super) fn delivered(&self) {
        self.received.store(true, Ordering::Release);
    }
}

/// Scoped to this configured process. Remember only opaque identities, never
/// the reply body. Replays and cancelled replies also retire their IDs.
#[derive(Default)]
struct TextEvidence {
    active: Weak<TextObservation>,
    seen: std::collections::HashMap<String, Weak<TextObservation>>,
}

pub(super) fn text_for_delivery(
    launch: &Launch,
    session: &str,
    params: &Value,
) -> Option<Arc<TextObservation>> {
    if params.get("sessionId").and_then(Value::as_str) != Some(session)
        || params
            .pointer("/update/sessionUpdate")
            .and_then(Value::as_str)
            != Some("agent_message_chunk")
    {
        return None;
    }
    let mut evidence = launch.text.lock().ok()?;
    // ACP v1 allows omitted/null IDs. At capacity, never evict a retired
    // identity to admit a duplicate as evidence for a later automatic task.
    match params.pointer("/update/messageId") {
        None | Some(Value::Null) => {}
        Some(Value::String(id))
            if id.len() <= 1024 && !id.trim().is_empty() && !id.chars().any(char::is_control) =>
        {
            // Even an empty first fragment owns its ID. Later fragments
            // may contribute text only within that same live observation.
            let id = credentials::digest(&(session, id));
            if let Some(original) = evidence.seen.get(&id) {
                if !original.ptr_eq(&evidence.active) {
                    return None;
                }
            } else if evidence.seen.len() < 4096 {
                let active = evidence.active.clone();
                evidence.seen.insert(id, active);
            } else {
                return None;
            }
        }
        _ => return None,
    }
    if let Some(text) = evidence.active.upgrade()
        && text.session == session
        && params
            .pointer("/update/content/type")
            .and_then(Value::as_str)
            == Some("text")
        && params
            .pointer("/update/content/text")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.trim().is_empty())
    {
        return Some(text);
    }
    None
}

pub(super) struct Reply {
    text: Arc<TextObservation>,
    store: MetaStore,
    permit: Box<Permit>,
    started: u64,
    confirmed: bool,
}

impl Reply {
    pub(super) fn start(
        launch: Option<&Launch>,
        session: &str,
        store: &MetaStore,
        permit: Option<Box<Permit>>,
        current: &Value,
    ) -> Option<Self> {
        let permit = permit?;
        if permit.settings.is_empty() || credentials::digest(current) != permit.settings {
            return None;
        }
        let text = Arc::new(TextObservation {
            session: session.into(),
            received: AtomicBool::new(false),
        });
        launch?.text.lock().ok()?.active = Arc::downgrade(&text);
        Some(Self {
            text,
            store: store.clone(),
            permit,
            started: resources::now().ok()?,
            confirmed: false,
        })
    }

    pub(super) fn finish(mut self, confirmed: bool) {
        self.confirmed = confirmed && self.text.received.load(Ordering::Acquire);
    }
}

impl Drop for Reply {
    fn drop(&mut self) {
        resources::text_outcome(&self.store, &self.permit, self.started, self.confirmed);
    }
}

// A bare model ID can be echoed by multiple providers. Only the
// qualified OpenCode model, or a scoped transport with an independent
// provider guard, can establish a route for automatic text selection.
fn proves_provider(agent: &str, service: &ServiceContext, sdk: bool) -> bool {
    use super::service_config::{copilot, goose, provider_id};
    match agent {
        "opencode" => {
            service.model_id
                == format!(
                    "{}/{}",
                    provider_id(&service.identity),
                    service.identity.model
                )
        }
        // The relay and its fixed provider are checked on open and again
        // immediately before handoff. The CLI has no SDK origin.
        goose::AGENT_ID => service.model_id == service.identity.model,
        copilot::AGENT_ID => sdk && service.model_id == service.identity.model,
        _ => false,
    }
}

pub(super) fn observe_settings(
    store: &MetaStore,
    agent: &str,
    connection: &ManagedConnection,
    check: &super::model_guard::ConfigCheck,
) {
    let Some(resource) = connection.life.resource.get() else {
        return;
    };
    let Some(service) = &connection.service else {
        return;
    };
    record_settings(
        store,
        agent,
        resource,
        service,
        connection.copilot_sdk_origin.as_ref().map(|o| &o.program),
        check,
    );
}

fn record_settings(
    store: &MetaStore,
    agent: &str,
    resource: &Launch,
    service: &ServiceContext,
    program: Option<&super::copilot_sdk::origin::Origin>,
    check: &super::model_guard::ConfigCheck,
) {
    let Some(payer) = &resource.binding.payer else {
        return;
    };
    // This worker verifies the registered model and an empty tool set on
    // the live connection. Ordinary CLI settings cannot make that assertion.
    use super::service_config::copilot;
    let installation = program
        .filter(|origin| {
            agent == copilot::AGENT_ID
                && service.identity.id == resource.service_id
                && service.revision
                    == credentials::selected_service_revision(
                        &service.identity,
                        &resource.binding.revision,
                    )
                && origin.registered_model() == copilot::registered_text_model(&service.identity)
        })
        .map(|origin| (agent, origin.installation_id()));
    if check.status == "ready"
        && proves_provider(agent, service, installation.is_some())
        && selection(service, resource.binding.revision.clone(), &check.current)
            .is_ok_and(|selected| selected.model == service.identity.model)
    {
        let _ = resources::confirm_settings(
            store,
            &resource.path,
            &resource.binding.revision,
            payer,
            &credentials::digest(&check.current),
            installation,
        );
    } else {
        let _ =
            resources::retire_settings(store, &resource.path, &resource.binding.revision, payer);
    }
}

#[cfg(test)]
mod tests;
