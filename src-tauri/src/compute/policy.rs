//! User policy lives in settings. A revision belongs to the path, resource,
//! automatic mode or canonical folder it actually changed.
use crate::credentials::{digest, resource::Service};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

pub(super) const CHANGED: &str = "账号、服务或使用范围已改变，请重新核实。";
const INVALID: &str = "无法读取账号与服务的使用范围，原设置已保留。";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Access {
    Unconfirmed,
    Manual,
    Automatic,
    Revoked,
}

#[derive(Clone, Copy, Debug, PartialOrd, Ord, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Rule {
    Deny,
    Ask,
    Allow,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Scope {
    pub workspace: String,
    pub paid: Rule,
    pub external: Rule,
}

#[derive(Clone, Copy, Serialize)]
pub(crate) struct Limits {
    pub paid: Rule,
    pub external: Rule,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct GlobalInput {
    pub revision: String,
    pub paid: Rule,
    pub external: Rule,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Restrictions {
    revision: u64,
    paid: Rule,
    external: Rule,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Switch {
    revision: u64,
    enabled: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Grant {
    revision: u64,
    agent: String,
    service_revision: String,
    source: Option<String>,
    pub access: Access,
    pub paid: Rule,
    pub external: Rule,
    pub priority: Option<u16>,
    // Older grants exposed only "source order". They never select an execution combination.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub combination_priority: Option<u16>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Policy {
    version: u8,
    serial: u64,
    automatic: Switch,
    pauses: BTreeMap<String, Switch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    global: Option<Restrictions>,
    scopes: BTreeMap<String, Restrictions>,
    grants: BTreeMap<String, Grant>,
    // Guard the saved key and any separately limited model. No account
    // names, balances, requests or grants are stored with these marks.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    budget_peers: BTreeMap<String, [String; 2]>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    rechecks: BTreeMap<String, String>,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum BudgetScope {
    Key,
    Member,
    Workspace,
}

pub(super) struct Effective {
    pub access: Access,
    pub paid: Rule,
    pub external: Rule,
    pub priority: Option<u16>,
    pub combination_priority: Option<u16>,
    pub paused: bool,
    pub revision: String,
    pub grant_revision: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AccessInput {
    pub revision: String,
    pub path_id: String,
    pub access: Access,
    pub paid: Rule,
    pub external: Rule,
    pub priority: Option<u16>,
    pub combination_priority: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AutomaticInput {
    pub revision: String,
    pub enabled: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PauseInput {
    pub revision: String,
    pub service_id: String,
    pub paused: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ScopeInput {
    pub revision: String,
    pub workspace: String,
    pub paid: Rule,
    pub external: Rule,
}

impl Policy {
    pub fn read(raw: Option<Value>) -> Result<Self, String> {
        let Some(value) = raw else {
            return Ok(Self {
                version: 1,
                serial: 0,
                automatic: Switch::default(),
                pauses: BTreeMap::new(),
                global: None,
                scopes: BTreeMap::new(),
                grants: BTreeMap::new(),
                rechecks: BTreeMap::new(),
                budget_peers: BTreeMap::new(),
            });
        };
        let policy: Self = serde_json::from_value(value).map_err(|_| INVALID)?;
        if policy.version != 1
            || policy
                .rechecks
                .keys()
                .chain(policy.rechecks.values())
                .chain(policy.budget_peers.keys())
                .chain(policy.budget_peers.values().flatten())
                .any(|id| {
                    id.len() != 64
                        || !id
                            .bytes()
                            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                })
            || policy
                .global
                .as_ref()
                .is_some_and(|g| g.revision > policy.serial)
            || policy.automatic.revision > policy.serial
            || policy.grants.values().any(|grant| {
                grant.revision > policy.serial
                    || grant.priority == Some(0)
                    || grant.combination_priority == Some(0)
                    || (grant.combination_priority.is_some() && grant.access != Access::Automatic)
                    || grant.access == Access::Unconfirmed
            })
            || policy
                .scopes
                .iter()
                .any(|(key, scope)| !Path::new(key).is_absolute() || scope.revision > policy.serial)
            || policy
                .pauses
                .values()
                .any(|pause| pause.revision > policy.serial)
        {
            return Err(INVALID.into());
        }
        Ok(policy)
    }

    pub fn encode(&self) -> Result<Value, String> {
        serde_json::to_value(self).map_err(|_| INVALID.into())
    }

    // Receiving a reading changes path eligibility, never the user's
    // decision. The source command checks the latter across the whole read.
    pub fn user_revision(&self) -> String {
        digest(&(
            self.version,
            self.serial,
            &self.automatic,
            &self.pauses,
            &self.global,
            &self.scopes,
            &self.grants,
        ))
    }

    fn key(service: &Service, model: &str) -> String {
        digest(&(&service.limit_id, model))
    }

    pub fn requires_reading(&self, service: &Service, model: &str) -> bool {
        if self.budget_peers.contains_key(&service.limit_id)
            && super::source::tier_counter(&service.endpoint, model)
        {
            return true;
        }
        !self.rechecks.is_empty()
            && (self.rechecks.contains_key(&service.limit_id)
                || self.rechecks.contains_key(&Self::key(service, model))
                || self
                    .rechecks
                    .contains_key(&digest(&(&service.id, &service.revision, model))))
    }

    pub fn restrict(&mut self, service: &Service, model: &str, payer: &str) -> bool {
        let key = Self::key(service, model);
        let proof = digest(&(&key, payer));
        self.mark(&key, &proof)
    }

    fn mark(&mut self, key: &str, proof: &str) -> bool {
        if self.rechecks.get(key).is_some_and(|value| value == proof) {
            return false;
        }
        self.rechecks.insert(key.into(), proof.into());
        true
    }

    // Remember only opaque, credential-specific comparisons. A match can
    // tighten a different service, never grant, clear or transfer a balance.
    pub fn note_budget(
        &mut self,
        service: &Service,
        workspace: &str,
        payer: &str,
        scope: Option<BudgetScope>,
    ) -> bool {
        let id = &service.limit_id;
        let peer = [digest(&(id, workspace)), digest(&(id, payer))];
        let mut changed = self.budget_peers.get(id) != Some(&peer);
        if changed {
            self.budget_peers.insert(id.clone(), peer);
        }
        if let Some(scope) = scope {
            for (key, [group, member]) in &self.budget_peers {
                let applies = key == id
                    || match scope {
                        BudgetScope::Key => false,
                        BudgetScope::Member => member == &digest(&(key, payer)),
                        BudgetScope::Workspace => group == &digest(&(key, workspace)),
                    };
                if applies && self.rechecks.get(key) != Some(member) {
                    self.rechecks.insert(key.clone(), member.clone());
                    changed = true;
                }
            }
        }
        changed
    }

    pub fn clear_restriction(&mut self, service: &Service, model: &str, payer: &str) -> bool {
        let mut changed = false;
        for key in [
            Self::key(service, model),
            // Accept a matching pre-upgrade mark only on its exact revision.
            digest(&(&service.id, &service.revision, model)),
            service.limit_id.clone(),
        ] {
            if self.rechecks.get(&key) == Some(&digest(&(&key, payer))) {
                self.rechecks.remove(&key);
                changed = true;
            }
        }
        changed
    }

    pub fn prune_rechecks(&mut self, services: &[Service]) -> bool {
        if self.rechecks.is_empty() && self.budget_peers.is_empty() {
            return false;
        }
        let before = (self.rechecks.len(), self.budget_peers.len());
        let mut current: BTreeSet<_> = services.iter().map(|s| s.limit_id.clone()).collect();
        self.budget_peers.retain(|key, _| current.contains(key));
        for service in services {
            for model in &service.models {
                current.insert(Self::key(service, model));
                current.insert(digest(&(&service.id, &service.revision, model)));
            }
        }
        self.rechecks.retain(|key, _| current.contains(key));
        before != (self.rechecks.len(), self.budget_peers.len())
    }

    pub fn automatic(&self) -> bool {
        self.automatic.enabled
    }

    pub fn scopes(&self) -> Vec<Scope> {
        self.scopes
            .iter()
            .filter(|(_, scope)| scope.paid != Rule::Allow || scope.external != Rule::Allow)
            .map(|(workspace, scope)| Scope {
                workspace: workspace.clone(),
                paid: scope.paid,
                external: scope.external,
            })
            .collect()
    }

    fn bump(&mut self) -> Result<u64, String> {
        self.serial = self.serial.checked_add(1).ok_or(INVALID)?;
        Ok(self.serial)
    }

    pub fn set_access(
        &mut self,
        input: AccessInput,
        agent: &str,
        service_revision: String,
        source: Option<String>,
    ) -> Result<(), String> {
        if input.access == Access::Unconfirmed
            || input.priority == Some(0)
            || input.combination_priority == Some(0)
            || (input.combination_priority.is_some() && input.access != Access::Automatic)
        {
            return Err("请选择使用范围并检查组合与来源顺序。".into());
        }
        let revision = self.bump()?;
        self.grants.insert(
            input.path_id,
            Grant {
                revision,
                agent: digest(&agent),
                service_revision,
                source,
                access: input.access,
                paid: input.paid,
                external: input.external,
                priority: input.priority,
                combination_priority: input.combination_priority,
            },
        );
        Ok(())
    }

    pub fn remove_agent(&mut self, agent: &str) -> Result<bool, String> {
        let agent = digest(&agent);
        let size = self.grants.len();
        self.grants.retain(|_, grant| grant.agent != agent);
        let changed = self.grants.len() != size;
        if changed {
            self.bump()?;
        }
        Ok(changed)
    }

    pub fn set_automatic(&mut self, enabled: bool) -> Result<(), String> {
        if self.automatic.enabled != enabled {
            self.automatic = Switch {
                revision: self.bump()?,
                enabled,
            };
        }
        Ok(())
    }

    pub fn set_paused(&mut self, service: &str, paused: bool) -> Result<(), String> {
        let revision = self.bump()?;
        self.pauses.insert(
            digest(&service),
            Switch {
                revision,
                enabled: paused,
            },
        );
        Ok(())
    }

    fn pause(&self, service: &str) -> Option<&Switch> {
        self.pauses.get(&digest(&service))
    }

    pub fn paused(&self, service: &str) -> bool {
        self.pause(service).is_some_and(|pause| pause.enabled)
    }

    pub fn environment_revision(&self, service: &str) -> Result<u64, String> {
        match self.pause(service) {
            Some(pause) if pause.enabled => Err("所选服务已暂停，请核实后再恢复。".into()),
            Some(pause) => Ok(pause.revision),
            None => Ok(0),
        }
    }

    pub fn global(&self) -> Limits {
        self.global.as_ref().map_or(
            Limits {
                paid: Rule::Allow,
                external: Rule::Allow,
            },
            |g| Limits {
                paid: g.paid,
                external: g.external,
            },
        )
    }

    pub fn set_global(&mut self, input: GlobalInput) -> Result<(), String> {
        let current = self.global();
        if current.paid != input.paid || current.external != input.external {
            self.global = Some(Restrictions {
                revision: self.bump()?,
                paid: input.paid,
                external: input.external,
            });
        }
        Ok(())
    }

    pub fn set_scope(&mut self, input: ScopeInput) -> Result<(), String> {
        let revision = self.bump()?;
        // Keep the revision when lifting a restriction. A queued attempt
        // invalidated by a pause must not revive if the user later resumes.
        self.scopes.insert(
            input.workspace,
            Restrictions {
                revision,
                paid: input.paid,
                external: input.external,
            },
        );
        Ok(())
    }

    pub fn for_workspace(&self, workspace: &Path) -> (Rule, Rule, String) {
        let Limits {
            mut paid,
            mut external,
        } = self.global();
        // A lifted restriction cannot silently re-enable a queued message.
        let mut revisions: Vec<_> = self.global.iter().map(|g| g.revision).collect();
        for path in workspace.ancestors() {
            if let Some(scope) = path.to_str().and_then(|key| self.scopes.get(key)) {
                paid = paid.min(scope.paid);
                external = external.min(scope.external);
                revisions.push(scope.revision);
            }
        }
        (paid, external, digest(&revisions))
    }

    pub fn effective(
        &self,
        path: &str,
        service: &str,
        revision: &str,
        source: Option<&str>,
        automatic: bool,
    ) -> Effective {
        let pause = self.pause(service);
        let grant = self.grants.get(path);
        let access = match grant {
            None => Access::Unconfirmed,
            Some(g)
                if g.service_revision != revision
                    || g.source.as_deref().is_some_and(|id| Some(id) != source) =>
            {
                Access::Revoked
            }
            Some(g) if automatic && g.source.is_none() => Access::Unconfirmed,
            Some(g) => g.access,
        };
        let grant_revision = digest(&(grant, pause));
        Effective {
            access,
            paid: grant.map_or(Rule::Deny, |grant| grant.paid),
            external: grant.map_or(Rule::Ask, |grant| grant.external),
            priority: grant.and_then(|grant| grant.priority),
            combination_priority: grant.and_then(|grant| grant.combination_priority),
            paused: pause.is_some_and(|pause| pause.enabled),
            revision: digest(&(&grant_revision, automatic.then_some(&self.automatic))),
            grant_revision,
        }
    }
}

// An explicit model test sends a fixed prompt, not a user draft. Its
// own confirmation never overrides a prohibition or resumes a service.
pub(crate) fn model_test_revision(
    raw: Option<Value>,
    service: Option<&str>,
    saved: Option<(&Service, &str)>,
) -> Result<(u64, u64), String> {
    let policy = Policy::read(raw)?;
    let limits = policy.global();
    if limits.paid == Rule::Deny || limits.external == Rule::Deny {
        return Err("未发送测试。请在账号与服务中核对所有任务的限制。".into());
    }
    // The fixed diagnostic prompt has no enforceable charge bound or
    // reservation. An unsaved model cannot bypass a known key-wide limit.
    if let Some((entry, model)) = saved
        && (policy.requires_reading(entry, model)
            || (!entry.models.iter().any(|m| m == model)
                && entry
                    .models
                    .iter()
                    .any(|m| policy.requires_reading(entry, m))))
    {
        return Err("未发送测试。无法确认本次测试是否在服务额度内，请在账号与服务中核实。".into());
    }
    Ok((
        policy.global.as_ref().map_or(0, |g| g.revision),
        service.map_or(Ok(0), |id| policy.environment_revision(id))?,
    ))
}
