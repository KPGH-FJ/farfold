//! One compatibility relation for both picker directions and the router.
//! Capability resolution is metadata-only. No keychain access or probe.
use super::{
    policy::{Access, Limits, Policy, Rule, Scope},
    quota::Balance,
    resources::{self, Charge, Request, Usage},
};
use crate::{
    acp_client::{pi_sdk, service_connection::new_service_capability},
    credentials::{digest, resource},
    meta_store::{AgentRow, MetaStore},
};
use serde::Serialize;
use std::{collections::BTreeMap, path::Path};

#[derive(Clone, Serialize)]
pub(crate) struct Verification {
    pub provider: super::source::Provider,
}

pub(crate) fn verification(endpoint: &str, api: &str) -> Option<Verification> {
    super::source::Provider::for_service(endpoint, api).map(|provider| Verification { provider })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResourcePath {
    pub path_id: String,
    pub path_revision: String,
    pub agent_id: String,
    pub instance_id: String,
    pub service_id: String,
    pub service_revision: String,
    #[serde(skip)]
    pub(super) limit_id: String,
    pub model: String,
    pub access: Access,
    pub paid: Rule,
    pub external: Rule,
    pub priority: Option<u16>,
    pub combination_priority: Option<u16>,
    pub paused: bool,
    pub source_verified: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_observed_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_expires_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub billing_workspace: Option<String>,
    pub source: Option<String>,
    pub verification: Option<Verification>,
    pub available: bool,
    pub usage: Option<Usage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) last_inference: Option<resources::InferenceCost>,
    pub quota: Vec<Balance>,
    #[serde(skip)]
    pub source_id: Option<String>,
    #[serde(skip)]
    pub(super) reading: Option<String>,
    #[serde(skip)]
    pub maximum: Option<Charge>,
    #[serde(skip)]
    pub settings: String,
    #[serde(skip)]
    pub automatic_eligible: bool,
    #[serde(skip)]
    pub ask: Option<resources::Consent>,
    #[serde(skip)]
    pub text_confirmed: bool,
    #[serde(skip)]
    pub equivalence: Option<String>,
}

#[derive(PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ServiceState {
    pub service_id: String,
    service_revision: String,
    // The editor retains the raw list. Only a legacy launch may have
    // trimmed or deduplicated models from this same saved credential.
    #[serde(skip_serializing_if = "Option::is_none")]
    normalized_revision: Option<String>,
    paused: bool,
}

pub(super) fn service_states(policy: &Policy, catalog: &resource::Catalog) -> Vec<ServiceState> {
    let dispatch: BTreeMap<_, _> = catalog
        .services
        .iter()
        .map(|item| (&item.id, &item.revision))
        .collect();
    catalog
        .revisions
        .iter()
        .map(|(service_id, service_revision)| ServiceState {
            paused: policy.paused(service_id),
            normalized_revision: dispatch
                .get(service_id)
                .copied()
                .filter(|revision| *revision != service_revision)
                .cloned(),
            service_id: service_id.clone(),
            service_revision: service_revision.clone(),
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    pub revision: String,
    pub automatic: bool,
    pub paths: Vec<ResourcePath>,
    pub(super) service_states: Vec<ServiceState>,
    pub global: Limits,
    pub scopes: Vec<Scope>,
    #[serde(skip)]
    pub(super) policy_revision: String,
    #[serde(skip)]
    pub competition: Option<String>,
    #[serde(skip)]
    pub(super) services: BTreeMap<String, String>,
}

pub(super) fn instance_id(row: &AgentRow, sdk: Option<&str>) -> String {
    let env: BTreeMap<_, _> = row.env.iter().map(|(key, value)| (key, value)).collect();
    digest(&(
        std::env::consts::OS,
        std::env::consts::ARCH,
        &row.id,
        &row.source,
        row.created_at,
        &row.command,
        &row.args,
        env,
        &row.version,
        sdk,
    ))
}

pub(super) fn path_id(instance: &str, service: &str, model: &str) -> String {
    digest(&(instance, service, model))
}

pub(crate) fn snapshot(store: &MetaStore, data: &Path) -> Result<Snapshot, String> {
    collect(store, data, None)
}

pub(crate) fn snapshot_for(
    store: &MetaStore,
    data: &Path,
    workspace: &Path,
) -> Result<Snapshot, String> {
    if !workspace.is_absolute() || workspace.to_str().is_none() {
        return Err("请先确认工作文件夹。".into());
    }
    collect(store, data, Some(workspace))
}

fn collect(store: &MetaStore, data: &Path, workspace: Option<&Path>) -> Result<Snapshot, String> {
    let (policy, catalog) = store.with_resource_settings(None, |_, _, values, raw| {
        Ok(((Policy::read(raw)?, resource::Catalog::read(values)?), None))
    })?;
    let service_states = service_states(&policy, &catalog);
    let services = catalog.services;
    let policy_revision = policy.user_revision();
    let mut agents = Vec::new();
    for row in store.list_agents()? {
        let capability = new_service_capability(&row, store, data)?;
        if capability.api_types.is_empty() {
            continue;
        }
        let sdk = pi_sdk::selected(store, &row.id)?;
        let instance = instance_id(&row, sdk.as_deref());
        let command = Path::new(&row.command);
        let installed = !row.command.is_empty() && (!command.is_absolute() || command.is_file());
        agents.push((row, capability, instance, installed));
    }
    let mut paths = Vec::new();
    let state = resources::live(store, |current| Ok(current.clone()))?;
    let now = resources::now()?;
    for service in &services {
        for (row, capability, instance, installed) in &agents {
            if !capability.supports(&service.api_type, &service.endpoint) {
                continue;
            }
            for model in &service.models {
                let path_id = path_id(instance, &service.id, model);
                let path = {
                    let request = |automatic| Request {
                        path: &path_id,
                        model,
                        service,
                        workspace,
                        automatic,
                        now,
                    };
                    let manual = resources::review(&policy, &state, request(false));
                    let auto = resources::review(&policy, &state, request(true));
                    let known = manual.evidence;
                    let access = manual.access;
                    ResourcePath {
                        path_id: path_id.clone(),
                        path_revision: auto.revision,
                        agent_id: row.id.clone(),
                        instance_id: instance.clone(),
                        service_id: service.id.clone(),
                        service_revision: service.revision.clone(),
                        limit_id: service.limit_id.clone(),
                        model: model.clone(),
                        access: access.access,
                        paid: access.paid,
                        external: access.external,
                        priority: access.priority,
                        combination_priority: access.combination_priority,
                        paused: access.paused,
                        source_verified: known.is_some_and(|e| !e.workspace_only),
                        source_observed_at_ms: known.map(|e| e.observed_at_ms),
                        source_expires_at_ms: known.map(|e| e.expires_at_ms),
                        billing_workspace: known
                            .filter(|e| e.workspace_only)
                            .map(|e| e.display.clone()),
                        source: known
                            .filter(|e| !e.workspace_only)
                            .map(|e| e.display.clone()),
                        verification: verification(&service.endpoint, &service.api_type),
                        available: *installed && manual.allowed.is_ok(),
                        usage: known.and_then(|e| e.usage.clone()),
                        last_inference: known.and_then(|e| e.last_inference(now)),
                        quota: known.map_or_else(Vec::new, |e| {
                            state.quota.balances(&e.billing, &e.windows, now)
                        }),
                        source_id: known.map(|e| e.source_id.clone()),
                        reading: known.map(|e| e.reading.clone()),
                        maximum: known.and_then(|e| e.maximum.clone()),
                        settings: manual
                            .settings
                            .map_or_else(String::new, ToString::to_string),
                        automatic_eligible: *installed && auto.allowed.is_ok(),
                        ask: auto.ask.filter(|_| *installed),
                        text_confirmed: manual.text_confirmed,
                        equivalence: manual.equivalence.map(str::to_owned),
                    }
                };
                paths.push(path);
            }
        }
    }
    paths.sort_unstable_by(|left, right| left.path_id.cmp(&right.path_id));
    let competition = workspace
        .filter(|_| policy.automatic())
        .map(|cwd| state.competition(&policy, &services, cwd, now));
    let services = services
        .into_iter()
        .map(|service| (service.id, service.revision))
        .collect::<BTreeMap<_, _>>();
    // A global edit token protects a stale settings form. Execution uses the
    // narrower path revision above, so unrelated edits cannot cancel work.
    let revision = digest(&(&policy_revision, &services, &service_states, &paths));
    Ok(Snapshot {
        revision,
        automatic: policy.automatic(),
        paths,
        service_states,
        global: policy.global(),
        scopes: policy.scopes(),
        policy_revision,
        competition,
        services,
    })
}
