//! A configured service belongs to one conversation process. Keep its
//! original credential revision in the existing history, never the key.
mod input;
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
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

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
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
}

impl Binding {
    fn allows(&self, permit: &Permit) -> bool {
        let same_payer = self.payer.is_some() && self.payer == permit.source_id;
        if self.revision == permit.service_revision {
            self.payer.is_none() || same_payer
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
    source: Option<String>,
}

impl Launch {
    pub(super) fn display(&self) -> DisplayBinding {
        DisplayBinding {
            revision: self.binding.revision.clone(),
            source: self.source.clone(),
        }
    }

    fn check(&self, permit: &Permit) -> Result<(), String> {
        if self.instance != permit.instance_id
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
) -> Result<(), String> {
    let Some(ServiceRecord::Configured {
        identity, binding, ..
    }) = record
    else {
        return Ok(());
    };
    let service = resource::current(store, identity)?;
    if binding.is_none() && service.rotated {
        return Err(CHANGED.into());
    }
    let selected = selection.as_mut().ok_or(CHANGED)?;
    selected.revision = Some(service.revision);
    let active = resources::authorize(store, row, selected, cwd, false, "history")?;
    if binding
        .as_ref()
        .is_some_and(|original| !original.allows(&active))
    {
        return Err(CHANGED.into());
    }
    Ok(())
}

pub(super) fn before_launch(
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    selection: &mut Option<ServiceSelection>,
) -> Result<Option<Launch>, String> {
    let Some(selected) = selection else {
        return Ok(None);
    };
    let review = resources::authorize(store, row, selected, cwd, false, "open")?;
    // The subsequent secret lookup must match this very review.
    selected.revision = Some(review.service_revision.clone());
    Ok(Some(Launch {
        service_id: selected.id.clone(),
        binding: Binding {
            revision: review.service_revision,
            payer: review.source_id,
        },
        instance: review.instance_id,
        path: review.path_id,
        source: review.display,
    }))
}

pub(super) fn bind_record(
    store: &MetaStore,
    connection: &ManagedConnection,
    mut record: Option<ServiceRecord>,
) -> Result<Option<ServiceRecord>, String> {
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

pub(super) struct Submission<'a> {
    pub agent: &'a str,
    pub cwd: &'a Path,
    pub session: &'a str,
    pub current: &'a Value,
    pub token: &'a str,
    pub content: &'a Value,
    pub draft: Option<Value>,
    pub connection: Option<&'a str>,
}
pub(super) fn check(
    manager: &super::manager::AcpManager,
    store: &MetaStore,
    input: Submission<'_>,
) -> Result<Option<Box<Permit>>, String> {
    let Submission {
        agent,
        cwd,
        session,
        current,
        token,
        content,
        draft,
        connection,
    } = input;
    if !draft.is_some_and(|draft| input::matches(draft, content)) {
        return Err(CHANGED.into());
    }
    let actual = manager.session_connection(agent, cwd, session)?;
    if connection != Some(actual.connection_id.as_str()) {
        return Err(CHANGED.into());
    }
    Ok(prompt(store, &actual, agent, cwd, current, token)?.map(Box::new))
}

fn prompt(
    store: &MetaStore,
    connection: &ManagedConnection,
    agent: &str,
    cwd: &Path,
    current: &Value,
    token: &str,
) -> Result<Option<Permit>, String> {
    let Some(service) = &connection.service else {
        resources::with_existing(store, cwd, || ())?;
        return Ok(None);
    };
    let launch = connection.life.resource.get().ok_or(CHANGED)?;
    let selected = selection(service, launch.binding.revision.clone(), current)?;
    let row = store.get_agent(agent)?.ok_or(CHANGED)?;
    let permit = resources::authorize(store, &row, &selected, cwd, false, token)?;
    launch.check(&permit)?;
    Ok(Some(permit))
}

pub(super) fn observe_settings(
    store: &MetaStore,
    connection: &ManagedConnection,
    check: &super::model_guard::ConfigCheck,
) {
    let Some(resource) = connection.life.resource.get() else {
        return;
    };
    let Some(service) = &connection.service else {
        return;
    };
    let Some(payer) = &resource.binding.payer else {
        return;
    };
    if check.status != "ready" {
        return;
    }
    let Ok(selected) = selection(service, resource.binding.revision.clone(), &check.current) else {
        return;
    };
    if selected.model == service.identity.model {
        let _ = resources::confirm_settings(
            store,
            &resource.path,
            &resource.binding.revision,
            payer,
            &credentials::digest(&check.current),
        );
    }
}

#[cfg(test)]
mod tests;
