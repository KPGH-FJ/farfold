//! Dedicated, revision-checked user actions. A saved service, a picker default,
//! the user's access decision and a confirmed conversation are distinct.
use super::{
    paths::{self, Snapshot},
    policy::{
        Access, AccessInput, AutomaticInput, CHANGED, GlobalInput, PauseInput, Policy, ScopeInput,
    },
    resources::{self, Request},
};
use crate::{acp_client::manager::validate_cwd, credentials::resource, meta_store::MetaStore};
use serde_json::Value;
use std::path::Path;
use tauri::{AppHandle, Manager};

pub(super) enum Change {
    Access(AccessInput),
    Automatic(AutomaticInput),
    Pause(PauseInput),
    Global(GlobalInput),
    Scope(ScopeInput),
}

impl Change {
    fn revision(&self) -> &str {
        match self {
            Self::Access(input) => &input.revision,
            Self::Automatic(input) => &input.revision,
            Self::Pause(input) => &input.revision,
            Self::Global(input) => &input.revision,
            Self::Scope(input) => &input.revision,
        }
    }
}

pub(super) fn update(
    store: &MetaStore,
    data: &Path,
    mut change: Change,
) -> Result<Snapshot, String> {
    let snapshot = paths::snapshot(store, data)?;
    if change.revision() != snapshot.revision {
        return Err(CHANGED.into());
    }
    if let Change::Scope(input) = &mut change {
        if !Path::new(&input.workspace).is_absolute() {
            return Err("请先确认工作文件夹。".into());
        }
        input.workspace = validate_cwd(&input.workspace)?
            .into_os_string()
            .into_string()
            .map_err(|_| "请先确认工作文件夹。")?;
    }
    let selected = if let Change::Access(input) = &change {
        Some(
            snapshot
                .paths
                .iter()
                .find(|path| path.path_id == input.path_id)
                .ok_or(CHANGED)?,
        )
    } else {
        None
    };
    store.with_resource_settings(
        selected.map(|path| path.agent_id.as_str()),
        |row, sdk, values, raw| {
            let mut policy = Policy::read(raw)?;
            let catalog = resource::Catalog::read(values.clone())?;
            if policy.user_revision() != snapshot.policy_revision
                || paths::service_states(&policy, &catalog) != snapshot.service_states
            {
                return Err(CHANGED.into());
            }
            policy.prune_rechecks(&catalog.services);
            match change {
                Change::Access(input) => {
                    let path = selected.ok_or(CHANGED)?;
                    let row = row.ok_or(CHANGED)?;
                    let current = paths::instance_id(&row, sdk.as_ref().and_then(Value::as_str));
                    let service = resource::selected(values, &path.service_id, &path.model)?;
                    if service.revision != path.service_revision || current != path.instance_id {
                        return Err(CHANGED.into());
                    }
                    resources::live(store, |state| {
                        let review = resources::review(
                            &policy,
                            state,
                            Request {
                                path: &path.path_id,
                                model: &path.model,
                                service: &service,
                                workspace: None,
                                automatic: true,
                                now: resources::now()?,
                            },
                        );
                        if review.revision != path.path_revision {
                            return Err(CHANGED.into());
                        }
                        if input.access == Access::Automatic
                            && review.evidence.is_none_or(|e| e.workspace_only)
                        {
                            return Err("请先在账号与服务中核实费用来源。".into());
                        }
                        let revoke = input.access == Access::Revoked;
                        policy.set_access(
                            input,
                            &path.agent_id,
                            service.revision,
                            path.source_id.clone(),
                        )?;
                        if revoke {
                            state.retire_path(&path.path_id);
                        }
                        Ok(())
                    })?;
                }
                Change::Automatic(input) => policy.set_automatic(input.enabled)?,
                Change::Pause(input) => {
                    if !snapshot
                        .service_states
                        .iter()
                        .any(|state| state.service_id == input.service_id)
                    {
                        return Err(CHANGED.into());
                    }
                    policy.set_paused(&input.service_id, input.paused)?;
                    if input.paused {
                        resources::live(store, |state| {
                            state.retire_service(&input.service_id);
                            Ok(())
                        })?;
                    }
                }
                Change::Global(input) => policy.set_global(input)?,
                Change::Scope(input) => policy.set_scope(input)?,
            }
            Ok(((), Some(policy.encode()?)))
        },
    )?;
    paths::snapshot(store, data)
}

async fn run(app: AppHandle, change: Option<Change>) -> Result<Snapshot, String> {
    let activity = change
        .as_ref()
        .map(|_| crate::managed_update::activity())
        .transpose()?;
    let data = app.path().app_data_dir().map_err(|_| "无法读取安装目录")?;
    app.state::<MetaStore>()
        .run(move |store| {
            let _activity = activity;
            match change {
                Some(change) => update(store, &data, change),
                None => paths::snapshot(store, &data),
            }
        })
        .await
}

#[tauri::command]
pub(crate) async fn compute_resources(app: AppHandle) -> Result<Snapshot, String> {
    run(app, None).await
}

#[tauri::command]
pub(crate) async fn compute_set_access(
    app: AppHandle,
    input: AccessInput,
) -> Result<Snapshot, String> {
    run(app, Some(Change::Access(input))).await
}

#[tauri::command]
pub(crate) async fn compute_set_automatic(
    app: AppHandle,
    input: AutomaticInput,
) -> Result<Snapshot, String> {
    run(app, Some(Change::Automatic(input))).await
}

#[tauri::command]
pub(crate) async fn compute_set_paused(
    app: AppHandle,
    input: PauseInput,
) -> Result<Snapshot, String> {
    run(app, Some(Change::Pause(input))).await
}

#[tauri::command]
pub(crate) async fn compute_set_global_limits(
    app: AppHandle,
    input: GlobalInput,
) -> Result<Snapshot, String> {
    run(app, Some(Change::Global(input))).await
}

#[tauri::command]
pub(crate) async fn compute_set_scope(
    app: AppHandle,
    input: ScopeInput,
) -> Result<Snapshot, String> {
    run(app, Some(Change::Scope(input))).await
}
