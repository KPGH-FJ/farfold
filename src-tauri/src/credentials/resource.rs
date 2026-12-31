//! Validated metadata for the resource picker and the final no-vault check.
//! The vault reference is consumed inside this module, never handed to routing.
use super::{
    Credential, Grant, ServiceIdentity, credential_revision, decode_pool,
    selected_service_revision, service_fingerprint, service_revision, validate_api_type,
    validate_endpoint, validate_models,
};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

#[cfg(test)]
pub(crate) mod test_vault;

pub(super) fn saved_api(item: &Credential) -> bool {
    !item.deleting && !item.id.is_empty() && !item.secret_ref.is_empty() && item.purpose.is_none()
}

/// Metadata for an explicitly saved environment grant. Only credential
/// delivery can see the vault reference. It never enters a launch token.
pub(crate) struct EnvironmentGrant {
    pub id: String,
    pub revision: String,
    pub service: Option<Service>,
    pub grants: Vec<Grant>,
    pub(super) secret_ref: String,
}

pub(crate) fn environment_grants(
    value: Option<Value>,
    agent_id: &str,
) -> Result<Vec<EnvironmentGrant>, String> {
    let pool = decode_pool(value)?;
    let mut grants = Vec::new();
    for item in &pool {
        let selected: Vec<_> = item
            .grants
            .iter()
            .filter(|g| g.agent_id == agent_id)
            .cloned()
            .collect();
        if selected.is_empty() {
            continue;
        }
        if !saved_api(item)
            || pool.iter().any(|other| {
                !std::ptr::eq(other, item)
                    && (other.id == item.id || other.secret_ref == item.secret_ref)
            })
        {
            return Err("无法确认已授权的密钥，请在账号与服务中核实。".into());
        }
        grants.push(EnvironmentGrant {
            id: item.id.clone(),
            revision: credential_revision(item),
            // Legacy entries can predate endpoints and model lists.
            service: Service::from_saved(item.clone()).ok(),
            grants: selected,
            secret_ref: item.secret_ref.clone(),
        });
    }
    grants.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(grants)
}

pub(crate) struct Service {
    pub id: String,
    pub endpoint: String,
    pub api_type: String,
    pub models: Vec<String>,
    pub revision: String,
    pub fingerprint: String,
    // Opaque scope for spending restrictions only. A model edit changes
    // dispatch authority, never the identity of the saved credential.
    pub limit_id: String,
    pub rotated: bool,
}

impl Service {
    fn from_saved(item: Credential) -> Result<Self, String> {
        if !saved_api(&item) {
            return Err("此对话使用的 API 配置已移除".into());
        }
        let endpoint = validate_endpoint(&item.endpoint)?;
        validate_api_type(&item.api_type)?;
        let models = validate_models(&item.models, true)?;
        Ok(Self {
            revision: service_revision(&endpoint, &item.api_type, &models, &item.secret_ref),
            fingerprint: service_fingerprint(&endpoint, &item.api_type),
            limit_id: super::digest(&(
                "service-limit",
                &item.id,
                &endpoint,
                &item.api_type,
                &item.secret_ref,
            )),
            id: item.id,
            endpoint,
            api_type: item.api_type,
            models,
            rotated: !item.retired.is_empty(),
        })
    }

    pub fn identity(&self, model: &str) -> ServiceIdentity {
        ServiceIdentity {
            id: self.id.clone(),
            fingerprint: self.fingerprint.clone(),
            model: model.into(),
        }
    }

    pub fn matches(&self, identity: &ServiceIdentity, launch_revision: &str) -> bool {
        identity.id == self.id
            && identity.fingerprint == self.fingerprint
            && self.models.contains(&identity.model)
            && selected_service_revision(identity, &self.revision) == launch_revision
    }
}

fn unique_pool(value: Option<Value>) -> Result<Vec<Credential>, String> {
    let pool = decode_pool(value)?;
    let mut ids = HashSet::new();
    if pool.iter().any(|item| !ids.insert(&item.id)) {
        return Err("有重复的 API 配置，请在账号与服务中核实".into());
    }
    Ok(pool)
}

fn dispatchable(pool: Vec<Credential>) -> Vec<Service> {
    pool.into_iter()
        .filter_map(|item| Service::from_saved(item).ok())
        .collect()
}

pub(crate) fn services(value: Option<Value>) -> Result<Vec<Service>, String> {
    Ok(dispatchable(unique_pool(value)?))
}

/// A saved API can grant environment access before it has any models.
/// Editing uses the credential list's original revision. Dispatch still
/// requires a complete service and uses its normalized model list.
pub(crate) struct Catalog {
    pub revisions: BTreeMap<String, String>,
    pub services: Vec<Service>,
}

impl Catalog {
    pub fn read(value: Option<Value>) -> Result<Self, String> {
        let pool = unique_pool(value)?;
        let revisions = pool
            .iter()
            .filter(|item| saved_api(item))
            .map(|item| (item.id.clone(), credential_revision(item)))
            .collect();
        Ok(Self {
            revisions,
            services: dispatchable(pool),
        })
    }

    pub fn denial_revision(&self, id: &str) -> Option<&str> {
        self.services
            .iter()
            .find(|service| service.id == id)
            .map(|service| service.revision.as_str())
            .or_else(|| self.revisions.get(id).map(String::as_str))
    }
}

pub(crate) fn selected(value: Option<Value>, id: &str, model: &str) -> Result<Service, String> {
    let mut matches = decode_pool(value)?.into_iter().filter(|item| item.id == id);
    let item = matches.next().ok_or("此对话使用的 API 配置已移除")?;
    if matches.next().is_some() {
        return Err("无法确认所选 API 配置".into());
    }
    let service = Service::from_saved(item)?;
    if !service.models.iter().any(|saved| saved == model) {
        return Err("此模型已不在 API 配置中，请检查设置".into());
    }
    Ok(service)
}

/// The history owner can compare an original fingerprint and model with the
/// current configuration before supplying a revision to the credential reader.
pub(crate) fn current(
    store: &super::MetaStore,
    identity: &ServiceIdentity,
) -> Result<Service, String> {
    let service = selected(
        store.get_setting(super::SETTING)?,
        &identity.id,
        &identity.model,
    )?;
    if service.identity(&identity.model) != *identity {
        return Err("此对话的 API 来源已改变，无法继续使用原设置".into());
    }
    Ok(service)
}
