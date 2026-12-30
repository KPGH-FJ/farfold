//! No storage lock spans a vault operation. No value reaches the child
//! environment until every grant and the original launch are checked again.
use super::{HashMap, MetaStore, Vault, validate_secret};
use crate::{
    compute::resources::{Existing, with_environment},
    shell_env::EnvNames,
};

pub(super) fn apply(
    store: &MetaStore,
    agent_id: &str,
    env: &mut HashMap<String, String>,
    existing: &Existing,
    vault: &dyn Vault,
    names: EnvNames,
) -> Result<(), String> {
    let grants = with_environment(store, agent_id, existing, |grants| grants)?;
    let mut destinations: Vec<&str> = Vec::new();
    for grant in grants.iter().flat_map(|item| &item.grants) {
        if (!grant.override_existing && names.contains(env, &grant.env_name))
            || destinations
                .iter()
                .any(|other| names.matches(other, &grant.env_name))
        {
            return Err("密钥变量出现新的来源冲突，请在设置中确认使用哪份密钥".into());
        }
        destinations.push(&grant.env_name);
    }

    let mut values = Vec::new();
    for item in grants {
        with_environment(store, agent_id, existing, |_| ())?;
        let key = vault
            .get(&item.secret_ref)
            .ok_or("无法读取已授权的密钥，请检查系统钥匙串后重试")?;
        validate_secret(&key)?;
        for grant in item.grants {
            values.push((grant.env_name, key.clone()));
        }
    }
    with_environment(store, agent_id, existing, |_| names.extend(env, values))
}
