use super::{ExpectedService, MetaStore, Vault, read, write};

pub(super) fn remove(
    store: &MetaStore,
    vault: &dyn Vault,
    id: &str,
    expected: &ExpectedService,
) -> Result<(), String> {
    store.require_mcp_service_ready(id)?;
    let mut pool = read(store)?;
    let item = pool
        .iter_mut()
        .find(|c| c.id == id)
        .ok_or("CREDENTIAL_DELETE_CHANGED")?;
    if !expected.matches(item) {
        return Err("CREDENTIAL_DELETE_CHANGED".into());
    }
    for grant in &item.grants {
        store.require_mcp_agent_ready(&grant.agent_id)?;
    }
    item.grants.clear();
    item.deleting = true;
    let refs = std::iter::once(item.secret_ref.clone())
        .chain(item.retired.clone())
        .collect::<Vec<_>>();
    write(store, &pool)?;
    for reference in refs {
        vault.delete(&reference)?;
    }
    pool.retain(|c| c.id != id);
    write(store, &pool)
}

// These fixtures exercise independent deletion barriers and an original cleanup retry.
#[cfg(test)]
pub(super) fn remove_current_for_test(
    store: &MetaStore,
    vault: &dyn Vault,
    id: &str,
) -> Result<(), String> {
    let item = read(store)?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or("missing fixture")?;
    let expected = ExpectedService {
        revision: super::credential_revision(&item),
        label: item.label,
        provider: item.provider,
    };
    remove(store, vault, id, &expected)
}
