//! An Agent using its own settings may also have old, explicit environment
//! grants. Bind exactly what the existing launch can receive, without
//! treating this as a proved model, payment ceiling or automatic grant.
use super::*;
use crate::credentials::resource::EnvironmentGrant;

#[derive(Clone)]
pub(crate) struct Existing {
    owner: Weak<AtomicU64>,
    instance: String,
    workspace: PathBuf,
    scope: (Rule, Rule, String),
    environment: Option<String>,
}

impl Existing {
    pub(crate) fn revision(&self) -> String {
        digest(&(
            &self.instance,
            &self.workspace,
            &self.scope,
            &self.environment,
        ))
    }

    fn allowed(&self) -> Result<(), String> {
        if self.scope.0 != Rule::Allow || self.scope.1 != Rule::Allow {
            return Err(RESTRICTED.into());
        }
        Ok(())
    }

    fn matches(&self, current: &Self) -> Result<(), String> {
        if !self.owner.ptr_eq(&current.owner)
            || self.instance != current.instance
            || self.workspace != current.workspace
            || self.scope != current.scope
            || self.environment != current.environment
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }

    /// The caller already holds the original metadata transaction. No
    /// environment credential or nested storage access is allowed here.
    #[cfg(any(target_os = "macos", test))]
    pub(crate) fn check_unpooled(
        &self,
        row: &AgentRow,
        sdk: Option<Value>,
        workspace: &Path,
        policy: Option<Value>,
    ) -> Result<(), String> {
        if self.environment.is_some()
            || self.instance != instance_id(row, sdk.as_ref().and_then(Value::as_str))
            || self.workspace != workspace
            || self.scope != Policy::read(policy)?.for_workspace(workspace)
        {
            return Err(CHANGED.into());
        }
        self.allowed()
    }
}

fn environment_revision(
    instance: &str,
    grants: &[EnvironmentGrant],
    policy: &Policy,
    state: &Live,
    now: u64,
) -> Result<String, String> {
    let mut revisions = Vec::new();
    for entry in grants {
        let pause = policy.environment_revision(&entry.id)?;
        let mut paths = Vec::new();
        if let Some(service) = &entry.service {
            for model in &service.models {
                let path = path_id(instance, &entry.id, model);
                let source = state.evidence(&path, &service.revision, now);
                let payer = source.map(|proof| proof.source_id.as_str());
                let access = policy.effective(&path, &entry.id, &service.revision, payer, false);
                // The environment grants a key, not a model selector. It
                // cannot isolate one restricted model or enforce its cap.
                if access.access == Access::Revoked
                    || (access.access != Access::Unconfirmed && access.external != Rule::Allow)
                    || !crate::compute::source::fixed_model(&service.endpoint, model)
                    || policy.requires_reading(service, model)
                    || source.is_some_and(|s| !s.windows.is_empty())
                {
                    return Err(RESTRICTED.into());
                }
                paths.push((access.revision, payer));
            }
        }
        revisions.push((&entry.id, &entry.revision, &entry.grants, pause, paths));
    }
    Ok(digest(&revisions))
}

/// Keep the same lock order as configured services. The callback can
/// release an escrow or copy metadata, never open the system vault.
fn inspect<T>(
    store: &MetaStore,
    agent_id: &str,
    workspace: &Path,
    pooled: bool,
    inspect: impl FnOnce(Existing, Vec<EnvironmentGrant>, Option<&str>) -> Result<T, String>,
) -> Result<T, String> {
    if !workspace.is_absolute() || workspace.to_str().is_none() {
        return Err(RESTRICTED.into());
    }
    store.with_resource_settings(Some(agent_id), |row, sdk, values, raw| {
        let sdk = sdk.as_ref().and_then(Value::as_str);
        let instance = instance_id(&row.ok_or(CHANGED)?, sdk);
        let policy = Policy::read(raw)?;
        let scope = policy.for_workspace(workspace);
        let grants = if pooled {
            resource::environment_grants(values, agent_id)?
        } else {
            Vec::new()
        };
        live(store, |state| {
            let environment = pooled
                .then(|| environment_revision(&instance, &grants, &policy, state, now()?))
                .transpose()?;
            let current = Existing {
                owner: store.resource_lifetime(),
                instance,
                workspace: workspace.to_owned(),
                scope,
                environment,
            };
            if !grants.is_empty() {
                current.allowed()?;
            }
            Ok((inspect(current, grants, sdk)?, None))
        })
    })
}

pub(crate) fn existing(
    store: &MetaStore,
    row: &AgentRow,
    workspace: &Path,
    pooled: bool,
) -> Result<Existing, String> {
    inspect(store, &row.id, workspace, pooled, |current, _, sdk| {
        if current.instance != instance_id(row, sdk) {
            return Err(CHANGED.into());
        }
        Ok(current)
    })
}

pub(crate) fn with_environment<T>(
    store: &MetaStore,
    agent_id: &str,
    expected: &Existing,
    read: impl FnOnce(Vec<EnvironmentGrant>) -> T,
) -> Result<T, String> {
    if expected.environment.is_none() {
        return Err(CHANGED.into());
    }
    inspect(
        store,
        agent_id,
        &expected.workspace,
        true,
        |current, grants, _| {
            expected.matches(&current)?;
            Ok(read(grants))
        },
    )
}

pub(crate) fn with_existing<T>(
    store: &MetaStore,
    agent_id: &str,
    workspace: &Path,
    expected: &Existing,
    commit: impl FnOnce() -> T,
) -> Result<T, String> {
    inspect(
        store,
        agent_id,
        workspace,
        expected.environment.is_some(),
        |current, _, _| {
            expected.matches(&current)?;
            current.allowed()?;
            Ok(commit())
        },
    )
}
