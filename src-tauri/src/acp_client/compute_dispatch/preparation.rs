//! Short-lived preparation references live alongside draft-open admission.
//! They contain no user text, attachment bytes, account data or credentials.
//! Lock order at handoff: settings -> quota -> this draft -> existing escrow.
use super::{
    CHANGED,
    input::{self, Block},
    selection::{self, Choice},
};
use crate::{
    acp_client::{
        history_admission::{Failure, Owner},
        manager::{AcpManager, validate_cwd},
    },
    compute::{
        paths::ResourcePath,
        resources::{self, Charge, Consent, Permit},
        routing::Action,
    },
    credentials::{ServiceSelection, digest},
    meta_store::{AgentRow, MetaStore},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Webview, Window};

const TTL: Duration = Duration::from_secs(120);
const MAX_ACTIVE: usize = 32;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Draft {
    id: String,
    attempt: u32,
    cwd: String,
    blocks: Vec<Block>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Confirmation {
    permission: Consent,
    path_id: String,
    service_revision: String,
    source: String,
    service_id: String,
    agent_id: String,
    model: String,
    cwd: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    cost: Option<Charge>,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Response {
    Hold {
        action: &'static str,
    },
    CheckOriginal,
    Prepared {
        reference: String,
        agent_id: String,
        cwd: String,
        service: ServiceSelection,
        #[serde(skip_serializing_if = "Option::is_none")]
        confirm: Option<Box<Confirmation>>,
    },
}

#[derive(PartialEq, Eq, Debug)]
enum Phase {
    Asking,
    Ready,
    Opening,
    Waiting,
    Offered,
    Cancelled,
}

pub(in crate::acp_client) struct Prepared {
    id: String,
    reference: String,
    owner: Owner,
    expires: Instant,
    raw: String,
    projection: String,
    path: String,
    revision: String,
    folder: PathBuf,
    agent: String,
    service: ServiceSelection,
    ask: Option<Consent>,
    phase: Mutex<Phase>,
}

impl Prepared {
    fn transition(&self, from: Phase, to: Phase) -> Result<(), String> {
        let mut phase = self.phase.lock().map_err(|_| CHANGED)?;
        if *phase != from || Instant::now() >= self.expires {
            return Err(CHANGED.into());
        }
        *phase = to;
        Ok(())
    }

    pub(super) fn same_owner(&self, manager: &AcpManager, window: &Window) -> bool {
        owner(manager, window, &self.reference).is_ok_and(|caller| caller == self.owner)
    }

    fn confirm(&self, store: &MetaStore, blocks: &[Block]) -> Result<bool, String> {
        if self.ask.is_none() || self.raw != digest(&blocks) {
            return Ok(false);
        }
        let row = store.get_agent(&self.agent)?.ok_or(CHANGED)?;
        self.authorize(store, &row, &self.folder, &self.service)?;
        self.transition(Phase::Asking, Phase::Ready)?;
        Ok(true)
    }

    fn cancel(&self) -> bool {
        let Ok(mut phase) = self.phase.lock() else {
            return false;
        };
        if *phase == Phase::Offered {
            return false;
        }
        *phase = Phase::Cancelled;
        true
    }

    pub(super) fn authorize(
        &self,
        store: &MetaStore,
        row: &AgentRow,
        cwd: &Path,
        service: &ServiceSelection,
    ) -> Result<Permit, String> {
        if self.agent != row.id
            || self.folder != cwd
            || self.service.id != service.id
            || self.service.model != service.model
            || self.service.revision != service.revision
            || Instant::now() >= self.expires
        {
            return Err(CHANGED.into());
        }
        let permit =
            resources::authorize_with_consent(store, row, service, cwd, true, &self.id, self.ask)?;
        if self.path != permit.path_id || self.revision != permit.path_revision {
            return Err(CHANGED.into());
        }
        Ok(permit)
    }

    fn open(
        &self,
        store: &MetaStore,
        row: &AgentRow,
        cwd: &Path,
        service: &ServiceSelection,
    ) -> Result<(), String> {
        self.authorize(store, row, cwd, service)?;
        self.transition(Phase::Ready, Phase::Opening)
    }

    pub(super) fn launching(&self) -> bool {
        Instant::now() < self.expires
            && self
                .phase
                .lock()
                .is_ok_and(|phase| *phase == Phase::Opening)
    }

    pub(super) fn prompt(
        &self,
        reference: Option<&str>,
        content: &serde_json::Value,
        current: &serde_json::Value,
        permit: &Permit,
    ) -> Result<(), String> {
        if Some(self.reference.as_str()) != reference
            || input::fingerprint(content.clone()) != self.projection
            || digest(current) != permit.settings
        {
            return Err(CHANGED.into());
        }
        self.transition(Phase::Opening, Phase::Waiting)
    }

    pub(super) fn offered(&self) -> bool {
        self.phase
            .lock()
            .is_ok_and(|phase| *phase == Phase::Offered)
    }

    pub(in crate::acp_client) fn commit<T>(
        &self,
        commit: impl FnOnce() -> Result<T, Failure>,
    ) -> Result<T, Failure> {
        let mut phase = self.phase.lock().map_err(|_| Failure::Unavailable)?;
        if *phase != Phase::Waiting || Instant::now() >= self.expires {
            return Err(Failure::Cancelled);
        }
        let result = commit();
        *phase = if result.is_ok() {
            Phase::Offered
        } else {
            Phase::Cancelled
        };
        result
    }
}

#[derive(Default)]
pub(in crate::acp_client) struct Pool(Mutex<HashMap<String, Arc<Prepared>>>);

impl Pool {
    fn current(&self, reference: &str, owner: &Owner) -> Result<Arc<Prepared>, String> {
        self.0
            .lock()
            .map_err(|_| CHANGED)?
            .get(reference)
            .filter(|entry| entry.owner == *owner)
            .cloned()
            .ok_or_else(|| CHANGED.into())
    }

    // An obsolete or duplicate click can never create a second worker.
    fn store(&self, entry: Prepared) -> Result<bool, String> {
        let mut active = self.0.lock().map_err(|_| CHANGED)?;
        active.retain(|_, other| other.expires > Instant::now());
        if active.values().any(|other| other.id == entry.id) {
            return Ok(false);
        }
        if active.len() >= MAX_ACTIVE || active.contains_key(&entry.reference) {
            return Err(CHANGED.into());
        }
        active.insert(entry.reference.clone(), Arc::new(entry));
        Ok(true)
    }
}

fn owner(manager: &AcpManager, window: &Window, reference: &str) -> Result<Owner, String> {
    manager
        .history_admission
        .owner(window, reference, "compute")
        .map_err(|_| CHANGED.into())
}

fn prepare(
    store: &MetaStore,
    manager: &AcpManager,
    input: Draft,
    reference: String,
    owner: Owner,
) -> Result<Response, String> {
    if input.attempt != 1
        || !(16..=128).contains(&input.id.len())
        || !input
            .id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || !Path::new(&input.cwd).is_absolute()
        || input.blocks.is_empty()
    {
        return Err(CHANGED.into());
    }
    let folder = validate_cwd(&input.cwd)?;
    let cwd = folder.to_str().ok_or(CHANGED)?.to_owned();
    if input.cwd != cwd {
        return Err(CHANGED.into());
    }
    let path = match selection::select(
        store,
        manager.data_directory(),
        &folder,
        &input.blocks,
        &input.id,
    )? {
        Choice::Original => return Ok(Response::CheckOriginal),
        Choice::Hold(action) => {
            return Ok(Response::Hold {
                action: match action {
                    Action::CheckMaterials | Action::AddSheet | Action::AddTemplate => "material",
                    Action::RestoreOriginal | Action::SourceChoice => "access",
                    _ => "manual",
                },
            });
        }
        Choice::Ready(path) => path,
    };
    let ResourcePath {
        path_id,
        path_revision,
        agent_id,
        service_id,
        service_revision,
        model,
        ask,
        source,
        maximum,
        ..
    } = *path;
    let raw = digest(&input.blocks);
    let projection = input::projection(input.blocks).ok_or(CHANGED)?;
    let service = ServiceSelection {
        id: service_id.clone(),
        model: model.clone(),
        revision: Some(service_revision.clone()),
    };
    let confirm = if let Some(permission) = ask {
        Some(Box::new(Confirmation {
            permission,
            path_id: path_id.clone(),
            service_revision,
            source: source.ok_or(CHANGED)?,
            service_id,
            agent_id: agent_id.clone(),
            model,
            cwd: cwd.clone(),
            cost: maximum,
        }))
    } else {
        None
    };
    let selected = Prepared {
        id: input.id,
        reference: reference.clone(),
        expires: Instant::now() + TTL,
        owner,
        raw,
        projection,
        path: path_id,
        revision: path_revision,
        folder,
        agent: agent_id.clone(),
        service: service.clone(),
        ask,
        phase: Mutex::new(if ask.is_some() {
            Phase::Asking
        } else {
            Phase::Ready
        }),
    };
    if !manager.preparations.store(selected)? {
        return Ok(Response::CheckOriginal);
    }
    Ok(Response::Prepared {
        reference,
        agent_id,
        cwd,
        service,
        confirm,
    })
}

pub(in crate::acp_client) fn claim(
    manager: &AcpManager,
    store: &MetaStore,
    window: &Window,
    reference: &str,
    row: &AgentRow,
    cwd: &Path,
    selected: Option<&ServiceSelection>,
) -> Result<Arc<Prepared>, String> {
    let guard = manager
        .preparations
        .current(reference, &owner(manager, window, reference)?)?;
    guard.open(store, row, cwd, selected.ok_or(CHANGED)?)?;
    Ok(guard)
}

#[tauri::command]
pub(crate) async fn compute_prepare(
    app: AppHandle,
    webview: Webview,
    window: Window,
    input: Draft,
) -> Result<Response, String> {
    if !crate::browser_workspace::caller_allowed(&webview) {
        return Err(CHANGED.into());
    }
    let manager = app.state::<AcpManager>().inner().clone();
    let mut nonce = [0; 24];
    getrandom::fill(&mut nonce).map_err(|_| CHANGED)?;
    let reference = URL_SAFE_NO_PAD.encode(nonce);
    let origin = owner(&manager, &window, &reference)?;
    app.state::<MetaStore>()
        .run(move |store| prepare(store, &manager, input, reference, origin))
        .await
}

#[tauri::command]
pub(crate) async fn compute_confirm_preparation(
    app: AppHandle,
    webview: Webview,
    window: Window,
    reference: String,
    blocks: Vec<Block>,
) -> Result<bool, String> {
    if !crate::browser_workspace::caller_allowed(&webview) {
        return Err(CHANGED.into());
    }
    let manager = app.state::<AcpManager>();
    let guard = manager
        .preparations
        .current(&reference, &owner(&manager, &window, &reference)?)?;
    app.state::<MetaStore>()
        .run(move |store| guard.confirm(store, &blocks))
        .await
}

#[tauri::command]
pub(crate) fn compute_cancel_preparation(
    app: AppHandle,
    webview: Webview,
    window: Window,
    reference: String,
) -> Result<bool, String> {
    if !crate::browser_workspace::caller_allowed(&webview) {
        return Err(CHANGED.into());
    }
    let manager = app.state::<AcpManager>();
    let guard = manager
        .preparations
        .current(&reference, &owner(&manager, &window, &reference)?)?;
    Ok(guard.cancel())
}

#[cfg(test)]
mod tests;
