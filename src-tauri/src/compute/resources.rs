//! These checks do not connect, obtain credentials, or grant prompt authority.
//! Metadata lock -> transient resource lock -> existing prompt escrow. Never
//! acquire storage from inside a resource or escrow callback.
use super::{
    paths::{ResourcePath, instance_id, path_id},
    policy::{Access, CHANGED, Effective, Policy, Rule},
    quota::{Limit, Quota, Receipt},
};
use crate::{
    credentials::{
        ServiceIdentity, ServiceSelection, digest,
        resource::{self, Service},
    },
    meta_store::{AgentRow, MetaStore},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};

const VERIFY: &str = "请在账号与服务中核实所选服务的费用来源。";
const RESTRICTED: &str = "费用或对外发送受限，请在账号与服务中核实使用范围。";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Usage {
    pub currency: String,
    pub minor: u64,
    pub remaining_minor: Option<u64>,
    pub observed_at_ms: u64,
}

#[derive(Clone, Serialize)]
pub(crate) struct Charge {
    pub currency: String,
    pub minor: u64,
}

/// Internal only. An official account/project receipt must already be tied
/// to the exact service and path. No renderer-deserializable equivalent.
pub(crate) struct SourceFact {
    pub agent_id: String,
    pub service_id: String,
    pub model: String,
    pub path_id: String,
    pub service_revision: String,
    pub issuer: String,
    // An intermediary can identify a workspace without controlling which
    // provider key (and therefore which payer) will fund the next request.
    pub workspace_only: bool,
    pub subject: String,
    pub tenant: String,
    pub billing_project: String,
    pub entitlement: String,
    pub delivery_policy: Option<String>,
    pub settings: String,
    pub observed_at_ms: u64,
    pub expires_at_ms: u64,
    pub maximum: Option<Charge>,
    pub windows: Vec<Limit>,
    pub usage: Option<Usage>,
}

impl SourceFact {
    fn ownership(&self) -> (String, String, String) {
        let billing = digest(&(&self.issuer, &self.tenant, &self.billing_project));
        let payer = digest(&(&billing, &self.subject));
        let source = if self.workspace_only {
            // Bind manual work to this project and exact credential only.
            // Matching workspace readings can never authorize rotation.
            digest(&(
                "workspace",
                &billing,
                &self.subject,
                &self.entitlement,
                &self.service_revision,
            ))
        } else {
            digest(&(&billing, &self.subject, &self.entitlement))
        };
        (billing, payer, source)
    }
}

/// A billing refresh cannot attest to a live connection. Keep its original
/// deadline and identity even if a newer account reading lasts longer.
#[derive(Clone)]
struct Transport {
    settings: Arc<str>,
    observed_at_ms: u64,
    expires_at_ms: u64,
    text_workspace: Option<PathBuf>,
    last_text_ms: u64,
    last_inference: Option<InferenceCost>,
    equivalence: Option<String>,
}

impl Transport {
    fn new(settings: &str, observed_at_ms: u64, expires_at_ms: u64) -> Self {
        Self {
            settings: settings.into(),
            observed_at_ms,
            expires_at_ms,
            text_workspace: None,
            last_text_ms: 0,
            last_inference: None,
            equivalence: None,
        }
    }

    fn current(&self, now: u64) -> bool {
        self.observed_at_ms <= now && now < self.expires_at_ms
    }

    // A usage-only reading has no settings. It may shorten the lifetime
    // of matching evidence but cannot extend it or revive expired evidence.
    fn refresh(
        previous: Option<&Self>,
        settings: &str,
        observed_at_ms: u64,
        expires_at_ms: u64,
        now: u64,
    ) -> Option<Self> {
        if let Some(previous) = previous
            && previous.current(now)
            && (settings.is_empty() || previous.settings.as_ref() == settings)
        {
            let mut proof = previous.clone();
            proof.expires_at_ms = previous.expires_at_ms.min(expires_at_ms);
            return Some(proof);
        }
        (!settings.is_empty()).then(|| Self::new(settings, observed_at_ms, expires_at_ms))
    }
}

#[derive(Clone)]
pub(super) struct Evidence {
    pub source_id: String,
    payer: String,
    pub display: String,
    pub workspace_only: bool,
    transport: Option<Transport>,
    delivery: Option<String>,
    model: String,
    pub maximum: Option<Charge>,
    pub usage: Option<Usage>,
    pub billing: String,
    pub windows: Vec<Limit>,
    pub reading: String,
    pub revision: String,
    agent_id: String,
    service_id: String,
    service_revision: String,
    pub observed_at_ms: u64,
    pub expires_at_ms: u64,
}

#[derive(Clone)]
pub(super) struct Live {
    owner: Weak<AtomicU64>,
    sources: BTreeMap<String, Evidence>,
    pub quota: Quota,
}

impl Live {
    fn check_read(
        &self,
        service: &Service,
        source_id: Option<&str>,
        observed_at_ms: u64,
        expires_at_ms: u64,
        now: u64,
    ) -> Result<(), String> {
        if observed_at_ms > now
            || expires_at_ms <= now
            || self.sources.values().any(|old| {
                old.service_id == service.id
                    && old.service_revision == service.revision
                    && (old.observed_at_ms > observed_at_ms
                        || (old.observed_at_ms == observed_at_ms
                            && source_id.is_some_and(|id| old.source_id != id)))
            })
        {
            return Err(VERIFY.into());
        }
        Ok(())
    }

    pub fn evidence(&self, path: &str, revision: &str, now: u64) -> Option<&Evidence> {
        self.sources.get(path).filter(|fact| {
            fact.service_revision == revision
                && fact.observed_at_ms <= now
                && now < fact.expires_at_ms
        })
    }

    /// Only live text paths in this workspace can change the current
    /// comparison. A rename, an unrelated grant, or an unverified model
    /// cannot invalidate a reservation. Reuse the same review as the picker.
    pub(super) fn competition(
        &self,
        policy: &Policy,
        services: &[Service],
        workspace: &Path,
        now: u64,
    ) -> String {
        let eligible = self
            .sources
            .iter()
            .filter_map(|(path, evidence)| {
                let service = services.iter().find(|s| {
                    s.id == evidence.service_id && s.revision == evidence.service_revision
                })?;
                let candidate = review(
                    policy,
                    self,
                    Request {
                        path,
                        model: &evidence.model,
                        service,
                        workspace: Some(workspace),
                        automatic: true,
                        now,
                    },
                );
                (candidate.text_confirmed && (candidate.allowed.is_ok() || candidate.ask.is_some()))
                    .then_some((
                        path,
                        candidate.revision,
                        candidate.ask,
                        candidate.access.priority,
                        candidate.access.combination_priority,
                    ))
            })
            .collect::<Vec<_>>();
        digest(&eligible)
    }

    pub fn retire_path(&mut self, path: &str) {
        if let Some(source) = self.sources.get_mut(path) {
            source.transport = None;
        }
    }

    pub fn retire_service(&mut self, service: &str) {
        for source in self
            .sources
            .values_mut()
            .filter(|s| s.service_id == service)
        {
            source.transport = None;
        }
    }
}

pub(crate) fn now() -> Result<u64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "请检查系统时间。".into())
        .map(|duration| duration.as_millis() as u64)
}

pub(super) fn live<T>(
    store: &MetaStore,
    read: impl FnOnce(&mut Live) -> Result<T, String>,
) -> Result<T, String> {
    static CURRENT: Mutex<Vec<Live>> = Mutex::new(Vec::new());
    let owner = store.resource_lifetime();
    let mut all = CURRENT.lock().map_err(|_| "请重新核实本次可用的服务。")?;
    all.retain(|state| state.owner.strong_count() != 0);
    if let Some(state) = all.iter_mut().find(|state| state.owner.ptr_eq(&owner)) {
        return read(state);
    }
    all.push(Live {
        owner,
        sources: BTreeMap::new(),
        quota: Quota::default(),
    });
    read(all.last_mut().expect("newly inserted resource state"))
}

fn valid_currency(currency: &str) -> bool {
    currency.len() == 3 && currency.bytes().all(|byte| byte.is_ascii_uppercase())
}

/// Tighten all affected models in one settings write before publishing any
/// path. An interruption between paths must not leave a second model open.
pub(super) fn restrict_read(
    store: &MetaStore,
    fact: &SourceFact,
    limit_id: &str,
    scope: Option<super::policy::BudgetScope>,
    limited: impl Fn(&str) -> bool,
) -> Result<(), String> {
    let (billing, payer, _) = fact.ownership();
    store.with_resource_settings(None, |_, _, values, raw| {
        let service = resource::services(values)?
            .into_iter()
            .find(|s| s.id == fact.service_id && s.limit_id == limit_id)
            .ok_or(CHANGED)?;
        let mut policy = Policy::read(raw)?;
        // An outdated permission form cannot grant or clear anything, but
        // it cannot suppress a restriction confirmed for this same key.
        live(store, |state| {
            state.check_read(
                &service,
                None,
                fact.observed_at_ms,
                fact.expires_at_ms,
                now()?,
            )
        })?;
        let mut changed =
            fact.workspace_only && policy.note_budget(&service, &billing, &payer, scope);
        for model in &service.models {
            if limited(model) {
                changed |= policy.restrict(&service, model, &payer);
            }
        }
        Ok(((), changed.then(|| policy.encode()).transpose()?))
    })
}

pub(crate) fn observe(store: &MetaStore, fact: SourceFact) -> Result<(), String> {
    observe_reconciled(store, fact, &[])
}

pub(crate) fn observe_reconciled(
    store: &MetaStore,
    fact: SourceFact,
    receipts: &[Receipt<'_>],
) -> Result<(), String> {
    if [
        &fact.issuer,
        &fact.subject,
        &fact.tenant,
        &fact.billing_project,
        &fact.entitlement,
    ]
    .into_iter()
    .any(|value| {
        value.trim().is_empty() || value.len() > 512 || value.chars().any(char::is_control)
    }) || (fact.workspace_only && fact.maximum.is_some())
        || fact.settings.len() > 1024
        || (!fact.settings.is_empty() && fact.settings.trim().is_empty())
        || fact.settings.chars().any(char::is_control)
        || fact
            .maximum
            .as_ref()
            .is_some_and(|value| !valid_currency(&value.currency))
        || fact.usage.as_ref().is_some_and(|usage| {
            !valid_currency(&usage.currency) || usage.observed_at_ms > fact.observed_at_ms
        })
    {
        return Err(VERIFY.into());
    }
    let (billing, payer, source_id) = fact.ownership();
    let revision = digest(&(
        &source_id,
        &fact.service_revision,
        &fact.settings,
        &fact.delivery_policy,
        fact.observed_at_ms,
        fact.expires_at_ms,
        &fact.maximum,
        &fact.windows,
        &fact.usage,
    ));
    store.with_resource_settings(Some(&fact.agent_id), |row, sdk, values, raw| {
        let row = row.ok_or(CHANGED)?;
        let service = resource::selected(values, &fact.service_id, &fact.model)?;
        let path = path_id(
            &instance_id(&row, sdk.as_ref().and_then(Value::as_str)),
            &service.id,
            &fact.model,
        );
        if path != fact.path_id || service.revision != fact.service_revision {
            return Err(CHANGED.into());
        }
        // Deliberately omit only the billing project. Distinct payer
        // permissions, usage and reservations remain bound to each path.
        let delivery = fact
            .delivery_policy
            .as_ref()
            .filter(|_| !fact.workspace_only && service.api_type == "responses")
            .map(|policy| {
                digest(&(
                    &fact.issuer,
                    &fact.tenant,
                    &fact.subject,
                    &fact.entitlement,
                    &service.fingerprint,
                    policy,
                ))
            });
        let mut policy = Policy::read(raw)?;
        let access = policy.effective(
            &path,
            &service.id,
            &service.revision,
            Some(&source_id),
            false,
        );
        let update = (!fact.windows.is_empty() && policy.restrict(&service, &fact.model, &payer))
            .then(|| policy.encode())
            .transpose()?;
        live(store, |state| {
            let now = now()?;
            state.check_read(
                &service,
                Some(&source_id),
                fact.observed_at_ms,
                fact.expires_at_ms,
                now,
            )?;
            state
                .quota
                .observe(&billing, &fact.windows, receipts, now)?;
            // Only the same live instance, model, credential and entitlement
            // can retain transport observations, including a later failure.
            let transport = if access.paused || access.access == Access::Revoked {
                None
            } else {
                let previous = state
                    .evidence(&path, &service.revision, now)
                    .filter(|old| {
                        old.service_id == service.id
                            && old.source_id == source_id
                            && old.delivery == delivery
                    })
                    .and_then(|old| old.transport.as_ref());
                Transport::refresh(
                    previous,
                    &fact.settings,
                    fact.observed_at_ms,
                    fact.expires_at_ms,
                    now,
                )
            };
            // One configuration cannot simultaneously attest two payers.
            // Never extend the proof to another path by matching a label.
            state.sources.retain(|_, previous| {
                previous.service_id != service.id
                    || (previous.service_revision == service.revision
                        && previous.source_id == source_id)
            });
            state.sources.insert(
                path,
                Evidence {
                    display: format!("{} · {}", fact.issuer, &billing[..8]),
                    workspace_only: fact.workspace_only,
                    source_id,
                    payer,
                    delivery,
                    transport,
                    model: fact.model,
                    maximum: fact.maximum,
                    usage: fact.usage,
                    billing,
                    windows: fact.windows,
                    reading: revision.clone(),
                    revision,
                    agent_id: row.id,
                    service_id: service.id,
                    service_revision: service.revision,
                    observed_at_ms: fact.observed_at_ms,
                    expires_at_ms: fact.expires_at_ms,
                },
            );
            Ok(((), update))
        })
    })
}

/// Only a complete issuer response may remove a known restriction. A
/// missing path, another payer or a failed read cannot open a manual route.
pub(super) fn finish_read(
    store: &MetaStore,
    paths: &[&ResourcePath],
    user_revision: &str,
) -> Result<bool, String> {
    let first = paths.first().ok_or(CHANGED)?;
    store.with_resource_settings(None, |_, _, values, raw| {
        let services = resource::services(values)?;
        let service = services
            .iter()
            .find(|s| s.id == first.service_id && s.revision == first.service_revision)
            .ok_or(CHANGED)?;
        let mut policy = Policy::read(raw)?;
        if policy.user_revision() != user_revision {
            return Err(CHANGED.into());
        }
        let mut changed = policy.prune_rechecks(&services);
        live(store, |state| {
            let now = now()?;
            for path in paths {
                let source = state
                    .evidence(&path.path_id, &service.revision, now)
                    .ok_or(VERIFY)?;
                if source.service_id != service.id
                    || path.source_id.as_ref() != Some(&source.source_id)
                    || !service.models.contains(&path.model)
                {
                    return Err(CHANGED.into());
                }
                if source.windows.is_empty() {
                    changed |= policy.clear_restriction(service, &path.model, &source.payer);
                }
            }
            Ok((changed, changed.then(|| policy.encode()).transpose()?))
        })
    })
}

/// A live model/settings response does not renew a credential, issuer,
/// project, balance, or expiration date.
pub(crate) fn confirm_settings(
    store: &MetaStore,
    path_id: &str,
    service_revision: &str,
    source_id: &str,
    settings: &str,
    verified_text_installation: Option<(&str, &str)>,
) -> Result<(), String> {
    if settings.trim().is_empty() || settings.len() > 1024 || settings.chars().any(char::is_control)
    {
        return Err(CHANGED.into());
    }
    let agent = verified_text_installation.map(|(agent, _)| agent);
    store.with_resource_settings(agent, |row, sdk, values, raw| {
        let services = resource::services(values)?;
        let policy = Policy::read(raw)?;
        live(store, |state| {
            let now = now()?;
            let source = state.sources.get_mut(path_id).ok_or(VERIFY)?;
            let access = policy.effective(
                path_id,
                &source.service_id,
                service_revision,
                Some(source_id),
                false,
            );
            if access.paused
                || access.access == Access::Revoked
                || source.service_revision != service_revision
                || source.source_id != source_id
                || source.expires_at_ms <= now
                || source.observed_at_ms > now
                || !services
                    .iter()
                    .any(|item| item.id == source.service_id && item.revision == service_revision)
            {
                return Err(VERIFY.into());
            }
            if let Some((agent, installation)) = verified_text_installation
                && (installation.is_empty()
                    || source.agent_id != agent
                    || sdk.as_ref().and_then(Value::as_str) != Some(installation)
                    || row.is_none_or(|row| {
                        path_id
                            != super::paths::path_id(
                                &instance_id(&row, Some(installation)),
                                &source.service_id,
                                &source.model,
                            )
                    }))
            {
                source.transport = None;
                return Err(VERIFY.into());
            }
            let equivalence = source
                .delivery
                .as_ref()
                .zip(verified_text_installation)
                .map(|scope| digest(&scope));
            if !source.transport.as_ref().is_some_and(|proof| {
                proof.current(now)
                    && proof.settings.as_ref() == settings
                    && proof.equivalence == equivalence
            }) {
                source.revision = digest(&(&source.revision, settings, &equivalence, now));
                let mut proof = Transport::new(settings, now, source.expires_at_ms);
                proof.equivalence = equivalence;
                source.transport = Some(proof);
            }
            Ok(((), None))
        })
    })
}

/// A conflicting model or settings response retires only this connection's
/// evidence, leaving a different payer, credential and all charges untouched.
pub(crate) fn retire_settings(
    store: &MetaStore,
    path_id: &str,
    service_revision: &str,
    source_id: &str,
) -> Result<(), String> {
    live(store, |state| {
        if let Some(source) = state.sources.get_mut(path_id)
            && source.service_revision == service_revision
            && source.source_id == source_id
        {
            source.transport = None;
        }
        Ok(())
    })
}

// One current reading per verified connection setting, without any task
// identifier or history. Never add it to cumulative usage or settle a hold.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct InferenceCost {
    pub usd_ticks: String,
    pub observed_at_ms: u64,
}

impl Evidence {
    pub(super) fn last_inference(&self, now: u64) -> Option<InferenceCost> {
        let proof = self.transport.as_ref().filter(|t| t.current(now))?;
        proof
            .last_inference
            .clone()
            .filter(|charge| charge.observed_at_ms <= now)
    }
}

pub(crate) fn inference_charge(store: &MetaStore, permit: &Permit, ticks: u64) {
    if !permit.owner.ptr_eq(&store.resource_lifetime()) || !permit.consumed.load(Ordering::Acquire)
    {
        return;
    }
    let _ = live(store, |state| {
        let time = now()?;
        let Some(source) = state.sources.get_mut(&permit.path_id) else {
            return Ok(());
        };
        if source.workspace_only
            || Some(&source.source_id) != permit.source_id.as_ref()
            || source.service_revision != permit.service_revision
            || time < source.observed_at_ms
            || time >= source.expires_at_ms
        {
            return Ok(());
        }
        if let Some(proof) = source.transport.as_mut()
            && proof.current(time)
            && permit.matches_settings(Some(&proof.settings))
            && proof
                .last_inference
                .as_ref()
                .is_none_or(|prior| prior.observed_at_ms <= time)
        {
            proof.last_inference = Some(InferenceCost {
                usd_ticks: ticks.to_string(),
                observed_at_ms: time,
            });
        }
        Ok(())
    });
}

/// A successful reply proves only the text transport just observed, under
/// these settings, in this workspace. It cannot prove file delivery or tools.
pub(crate) fn text_outcome(store: &MetaStore, permit: &Permit, started: u64, complete: bool) {
    let _ = live(store, |state| {
        let Some(source) = state.sources.get_mut(&permit.path_id) else {
            return Ok(());
        };
        let Some(proof) = source.transport.as_mut() else {
            return Ok(());
        };
        let now = now()?;
        if Some(&source.source_id) != permit.source_id.as_ref()
            || source.service_revision != permit.service_revision
            || !permit.matches_settings(Some(&proof.settings))
            || started > now
            || started < proof.observed_at_ms
            || started < proof.last_text_ms
            || !proof.current(now)
            || now < source.observed_at_ms
            || now >= source.expires_at_ms
        {
            return Ok(());
        }
        proof.last_text_ms = started;
        let text_workspace = complete.then(|| permit.workspace.clone());
        if proof.text_workspace != text_workspace {
            source.revision = digest(&(&source.revision, &text_workspace, started));
            proof.text_workspace = text_workspace;
        }
        Ok(())
    });
}

pub(crate) fn invalidate(
    store: &MetaStore,
    service_id: &str,
    service_revision: &str,
) -> Result<(), String> {
    live(store, |state| {
        state.sources.retain(|_, value| {
            if value.service_id != service_id || value.service_revision != service_revision {
                return true;
            }
            // Losing a reading never turns a restricted window into an
            // unrestricted route. A new authoritative reading is required.
            value.expires_at_ms = 0;
            value.transport = None;
            !value.windows.is_empty()
        });
        Ok(())
    })
}

/// Only a status returned by the original upstream can suspend that service.
/// A late reply must not pause a replacement key or clear pending charges.
pub(crate) fn suspend(
    store: &MetaStore,
    service_id: &str,
    service_revision: &str,
) -> Result<(), String> {
    store.with_resource_settings(None, |_, _, values, raw| {
        invalidate(store, service_id, service_revision)?;
        if resource::Catalog::read(values)?.denial_revision(service_id) != Some(service_revision) {
            return Ok(((), None));
        }
        let mut policy = Policy::read(raw)?;
        policy.set_paused(service_id, true)?;
        Ok(((), Some(policy.encode()?)))
    })
}

pub(crate) fn forget_agent(store: &MetaStore, agent_id: &str) -> Result<(), String> {
    store.with_resource_settings(None, |_, _, _, raw| {
        let mut policy = Policy::read(raw)?;
        let update = policy
            .remove_agent(agent_id)?
            .then(|| policy.encode())
            .transpose()?;
        live(store, |state| {
            for source in state
                .sources
                .values_mut()
                .filter(|s| s.agent_id == agent_id)
            {
                source.transport = None;
            }
            Ok(())
        })?;
        Ok(((), update))
    })
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Consent {
    Payment,
    External,
}

pub(super) struct Review<'a> {
    issued_revision: String,
    pub ask: Option<Consent>,
    pub access: Effective,
    pub evidence: Option<&'a Evidence>,
    pub settings: Option<&'a Arc<str>>,
    pub text_confirmed: bool,
    pub equivalence: Option<&'a str>,
    pub revision: String,
    pub allowed: Result<(), String>,
}

impl Review<'_> {
    fn require(&self, once: Option<Consent>) -> Result<(), String> {
        if self.ask == once && (once.is_some() || self.allowed.is_ok()) {
            return Ok(());
        }
        Err(self
            .allowed
            .as_ref()
            .err()
            .cloned()
            .unwrap_or_else(|| CHANGED.into()))
    }
}
pub(super) struct Request<'a> {
    pub path: &'a str,
    pub model: &'a str,
    pub service: &'a Service,
    pub workspace: Option<&'a Path>,
    pub automatic: bool,
    pub now: u64,
}

pub(super) fn review<'a>(policy: &Policy, state: &'a Live, request: Request<'_>) -> Review<'a> {
    review_intent(policy, state, request, None)
}

fn review_intent<'a>(
    policy: &Policy,
    state: &'a Live,
    request: Request<'_>,
    issued: Option<&str>,
) -> Review<'a> {
    let Request {
        path,
        model,
        service,
        workspace,
        automatic,
        now,
    } = request;
    let evidence = state.evidence(path, &service.revision, now);
    let restricted = policy.requires_reading(service, model);
    let transport = evidence
        .and_then(|e| e.transport.as_ref())
        .filter(|proof| proof.current(now));
    let settings = transport.map(|proof| &proof.settings);
    let text_confirmed = workspace.is_some_and(|cwd| {
        transport.and_then(|proof| proof.text_workspace.as_deref()) == Some(cwd)
    });
    let source = evidence.map(|e| e.source_id.as_str());
    let access = policy.effective(path, &service.id, &service.revision, source, automatic);
    let scope = workspace.map(|cwd| policy.for_workspace(cwd));
    let revision = digest(&(
        path,
        &service.revision,
        &access.revision,
        restricted,
        evidence.map(|e| &e.revision),
        transport.map(|proof| {
            (
                proof.settings.as_ref(),
                proof.observed_at_ms,
                proof.expires_at_ms,
                &proof.text_workspace,
                &proof.equivalence,
            )
        }),
        &scope,
    ));
    let free = evidence
        .and_then(|e| e.maximum.as_ref())
        .is_some_and(|cost| cost.minor == 0);
    let mut ask = None;
    let allowed = (|| {
        if access.paused || access.access == Access::Revoked {
            return Err("所选服务已暂停或授权已改变，请在账号与服务中核实。".into());
        }
        let (mut paid, mut external) = scope
            .as_ref()
            .map_or((Rule::Allow, Rule::Allow), |(paid, external, _)| {
                (*paid, *external)
            });
        if !super::source::fixed_model(&service.endpoint, model) {
            return Err("请选择具体模型，不能让服务另选模型或附加收费功能。".into());
        }
        let payer = evidence.filter(|e| !e.workspace_only);
        if automatic {
            payer.ok_or(VERIFY)?;
            // The switch controls new admissions only. A tool continuation
            // still needs the exact executor grant and payment authority.
            if (issued.is_none() && !policy.automatic())
                || access.access != Access::Automatic
                || settings.is_none()
            {
                return Err("请先核实自动使用的范围和费用。".into());
            }
            paid = paid.min(access.paid);
        }
        // A user's explicit manual service choice is independent of automatic
        // payment. Neither choice can relax a folder or a data restriction.
        if access.access != Access::Unconfirmed {
            external = external.min(access.external);
        }
        if free {
            paid = Rule::Allow;
        }
        let missing = match (paid, external) {
            (Rule::Allow, Rule::Allow) => None,
            (Rule::Ask, Rule::Allow) => Some(Consent::Payment),
            (Rule::Allow, Rule::Ask) => Some(Consent::External),
            _ => return Err(RESTRICTED.into()),
        };
        if restricted && evidence.is_none_or(|source| source.windows.is_empty()) {
            return Err(VERIFY.into());
        }
        if let Some(source) = evidence {
            if let Some(intent) = issued {
                if !state
                    .quota
                    .held(&source.billing, &source.windows, intent, now)
                {
                    return Err(VERIFY.into());
                }
            } else {
                state.quota.check(&source.billing, &source.windows, now)?;
            }
        } else if state.sources.get(path).is_some_and(|source| {
            source.service_revision == service.revision && !source.windows.is_empty()
        }) {
            return Err(VERIFY.into());
        }
        if missing.is_some() {
            // A one-use confirmation cannot stand in for the separate
            // executor grant or establish an unverified payment identity.
            if payer.is_none() || access.access == Access::Unconfirmed {
                return Err(VERIFY.into());
            }
            ask = missing;
            return Err(RESTRICTED.into());
        }
        Ok(())
    })();
    // A reply or a refresh of an unchanged balance must not invalidate
    // the next user message. Authorizations and cost bounds must not drift.
    let issued_revision = digest(&(
        path,
        &service.revision,
        source,
        &access.grant_revision,
        &scope,
        restricted,
        ask,
        evidence.and_then(|e| e.maximum.as_ref()),
        evidence.and_then(|e| e.delivery.as_ref()),
    ));
    Review {
        issued_revision,
        ask,
        access,
        evidence,
        settings,
        text_confirmed,
        equivalence: transport
            .filter(|_| text_confirmed)
            .and_then(|p| p.equivalence.as_deref()),
        revision,
        allowed,
    }
}

#[derive(Clone)]
pub(crate) struct Permit {
    pub queue_revision: String,
    issued_revision: String,
    pub path_revision: String,
    pub path_id: String,
    pub instance_id: String,
    pub service_revision: String,
    pub source_id: Option<String>,
    pub display: Option<String>,
    pub settings: String,
    // A reply issued before revocation cannot revive identical settings
    // observed after a fresh grant, even within the same millisecond.
    transport: Option<Weak<str>>,
    pub maximum: Option<Charge>,
    pub explicit: bool,
    pub model: String,
    pub workspace: PathBuf,
    agent_id: String,
    automatic: bool,
    pub competition: Option<String>,
    connection_only: bool,
    consent: Option<Consent>,
    intent: String,
    owner: Weak<AtomicU64>,
    consumed: Arc<AtomicBool>,
}

impl Permit {
    fn matches_settings(&self, settings: Option<&Arc<str>>) -> bool {
        match (&self.transport, settings) {
            (Some(original), Some(current)) => {
                original.ptr_eq(&Arc::downgrade(current)) && current.as_ref() == self.settings
            }
            (None, None) => self.settings.is_empty(),
            _ => false,
        }
    }

    pub(crate) fn confirmation(&self) -> Option<Consent> {
        self.consent
    }

    pub(crate) fn automatic(&self) -> bool {
        self.automatic
    }

    pub(crate) fn retained_bytes(&self) -> usize {
        [
            &self.path_revision,
            &self.queue_revision,
            &self.path_id,
            &self.instance_id,
            &self.service_revision,
            &self.settings,
            &self.model,
            &self.agent_id,
            &self.intent,
        ]
        .iter()
        .map(|s| s.len())
        .chain(
            self.source_id
                .iter()
                .chain(&self.display)
                .chain(&self.competition)
                .map(String::len),
        )
        .chain(self.maximum.iter().map(|cost| cost.currency.len()))
        .chain([
            self.workspace.as_os_str().len(),
            std::mem::size_of::<Self>(),
        ])
        .fold(0, usize::saturating_add)
    }
}

pub(crate) fn authorize(
    store: &MetaStore,
    agent: &AgentRow,
    selection: &ServiceSelection,
    workspace: &Path,
    automatic: bool,
    intent_id: &str,
) -> Result<Permit, String> {
    authorize_with_consent(
        store, agent, selection, workspace, automatic, intent_id, None,
    )
}

pub(crate) fn authorize_with_consent(
    store: &MetaStore,
    agent: &AgentRow,
    selection: &ServiceSelection,
    workspace: &Path,
    automatic: bool,
    intent_id: &str,
    consent: Option<Consent>,
) -> Result<Permit, String> {
    authorize_stage(
        store,
        agent,
        selection,
        workspace,
        automatic,
        Some((intent_id, consent)),
    )
}

/// The already permitted connection can confirm settings. This token can
/// never release a task or consume a quota, even with a matching prompt.
pub(crate) fn connection(
    store: &MetaStore,
    agent: &AgentRow,
    selection: &ServiceSelection,
    workspace: &Path,
) -> Result<Permit, String> {
    authorize_stage(store, agent, selection, workspace, false, None)
}

fn authorize_stage(
    store: &MetaStore,
    agent: &AgentRow,
    selection: &ServiceSelection,
    workspace: &Path,
    automatic: bool,
    task: Option<(&str, Option<Consent>)>,
) -> Result<Permit, String> {
    if task.is_some_and(|(id, _)| id.trim().is_empty())
        || !workspace.is_absolute()
        || workspace.to_str().is_none()
    {
        return Err(CHANGED.into());
    }
    store.with_resource_settings(Some(&agent.id), |row, sdk, values, raw| {
        let row = row.ok_or(CHANGED)?;
        let sdk = sdk.as_ref().and_then(Value::as_str);
        let instance = instance_id(&row, sdk);
        if instance != instance_id(agent, sdk) {
            return Err(CHANGED.into());
        }
        let candidates = automatic
            .then(|| resource::services(values.clone()))
            .transpose()?;
        let service = resource::selected(values, &selection.id, &selection.model)?;
        crate::acp_client::service_config::require_isolated_service(&row, &service.api_type)?;
        if selection
            .revision
            .as_ref()
            .is_some_and(|rev| *rev != service.revision)
            || (selection.revision.is_none() && (service.rotated || automatic))
        {
            return Err(CHANGED.into());
        }
        let path = path_id(&instance, &service.id, &selection.model);
        let policy = Policy::read(raw)?;
        live(store, |state| {
            let now = now()?;
            let review = review(
                &policy,
                state,
                Request {
                    path: &path,
                    model: &selection.model,
                    service: &service,
                    workspace: Some(workspace),
                    automatic,
                    now,
                },
            );
            let (intent_id, consent) = task.unwrap_or(("connection", review.ask));
            review.require(consent)?;
            Ok((
                Permit {
                    queue_revision: digest(&(&review.issued_revision, &review.access.revision)),
                    issued_revision: review.issued_revision,
                    path_revision: review.revision,
                    path_id: path,
                    instance_id: instance,
                    service_revision: service.revision,
                    display: review
                        .evidence
                        .filter(|source| !source.workspace_only)
                        .map(|source| source.display.clone()),
                    source_id: review.evidence.map(|source| source.source_id.clone()),
                    settings: review
                        .settings
                        .map_or_else(String::new, ToString::to_string),
                    transport: review.settings.map(Arc::downgrade),
                    maximum: review.evidence.and_then(|e| e.maximum.clone()),
                    explicit: matches!(review.access.access, Access::Manual | Access::Automatic),
                    model: selection.model.clone(),
                    workspace: workspace.to_path_buf(),
                    agent_id: agent.id.clone(),
                    automatic,
                    competition: candidates
                        .as_ref()
                        .map(|services| state.competition(&policy, services, workspace, now)),
                    connection_only: task.is_none(),
                    consent,
                    intent: digest(&intent_id),
                    owner: store.resource_lifetime(),
                    consumed: Arc::new(AtomicBool::new(false)),
                },
                None,
            ))
        })
    })
}

/// No network, keychain or nested settings calls here. Escrow rejection is
/// the only synchronous outcome proving that no transfer took place.
pub(crate) fn with_permit<T, E>(
    store: &MetaStore,
    permit: &Permit,
    identity: &ServiceIdentity,
    launch_revision: &str,
    commit: impl FnOnce() -> Result<T, E>,
) -> Result<Option<Result<T, E>>, String> {
    if permit.connection_only || !permit.owner.ptr_eq(&store.resource_lifetime()) {
        return Err(CHANGED.into());
    }
    store.with_resource_settings(Some(&permit.agent_id), |row, sdk, values, raw| {
        let row = row.ok_or(CHANGED)?;
        let candidates = permit
            .automatic
            .then(|| resource::services(values.clone()))
            .transpose()?;
        let service = resource::selected(values, &identity.id, &identity.model)?;
        if !service.matches(identity, launch_revision) {
            return Ok((None, None));
        }
        let instance = instance_id(&row, sdk.as_ref().and_then(Value::as_str));
        let path = path_id(&instance, &identity.id, &permit.model);
        // The process revision includes the launch model. A later, explicitly
        // applied model must also belong to the service and have its own grant.
        if path != permit.path_id || !service.models.contains(&permit.model) {
            return Err(CHANGED.into());
        }
        let policy = Policy::read(raw)?;
        live(store, |state| {
            let now = now()?;
            if let Some(services) = candidates
                && permit.competition.as_ref()
                    != Some(&state.competition(&policy, &services, &permit.workspace, now))
            {
                return Err(CHANGED.into());
            }
            let review = review(
                &policy,
                state,
                Request {
                    path: &path,
                    model: &permit.model,
                    service: &service,
                    workspace: Some(&permit.workspace),
                    automatic: permit.automatic,
                    now,
                },
            );
            review.require(permit.consent)?;
            if review.revision != permit.path_revision
                || !permit.matches_settings(review.settings)
                || permit.consumed.swap(true, Ordering::AcqRel)
            {
                return Err(CHANGED.into());
            }
            let result = if let Some(source) = review.evidence {
                let billing = source.billing.clone();
                let limits = source.windows.clone();
                state
                    .quota
                    .offer(&billing, &limits, &permit.intent, now, commit)?
            } else {
                commit()
            };
            Ok((Some(result), None))
        })
    })
}

/// The local adapter may ask for a tool continuation after the queue handed
/// off the turn. Recheck the same scope and its existing hold at the last
/// local boundary. Never mint a new grant or re-run routing here.
pub(crate) fn with_issued_permit(
    store: &MetaStore,
    service_id: &str,
    revision: &str,
    permit: &Permit,
    accept: impl FnOnce(bool) -> bool,
) -> Result<bool, String> {
    if permit.connection_only
        || !permit.consumed.load(Ordering::Acquire)
        || !permit.owner.ptr_eq(&store.resource_lifetime())
        || permit.service_revision != revision
    {
        return Err(CHANGED.into());
    }
    store.with_resource_settings(Some(&permit.agent_id), |row, sdk, values, raw| {
        let row = row.ok_or(CHANGED)?;
        let instance = instance_id(&row, sdk.as_ref().and_then(Value::as_str));
        let service = resource::selected(values, service_id, &permit.model)?;
        let path = path_id(&instance, service_id, &permit.model);
        if instance != permit.instance_id || path != permit.path_id || service.revision != revision
        {
            return Err(CHANGED.into());
        }
        let policy = Policy::read(raw)?;
        live(store, |state| {
            let review = review_intent(
                &policy,
                state,
                Request {
                    path: &path,
                    model: &permit.model,
                    service: &service,
                    workspace: Some(&permit.workspace),
                    automatic: permit.automatic,
                    now: now()?,
                },
                Some(&permit.intent),
            );
            review.require(permit.consent)?;
            if review.issued_revision != permit.issued_revision
                || !permit.matches_settings(review.settings)
            {
                return Err(CHANGED.into());
            }
            let bounded = review
                .evidence
                .is_some_and(|source| !source.windows.is_empty() || source.maximum.is_some());
            Ok((accept(bounded), None))
        })
    })
}

mod existing;
pub(crate) use existing::{Existing, existing, with_environment, with_existing};

#[cfg(test)]
pub(crate) mod tests;
