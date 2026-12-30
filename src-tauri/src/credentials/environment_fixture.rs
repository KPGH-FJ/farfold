use super::*;
use crate::{compute::resources, shell_env::EnvNames};

pub(super) fn apply_with(
    store: &MetaStore,
    agent_id: &str,
    env: &mut HashMap<String, String>,
    vault: &dyn Vault,
) -> Result<(), String> {
    apply_with_names(store, agent_id, env, vault, EnvNames::current())
}

pub(super) fn apply_with_names(
    store: &MetaStore,
    agent_id: &str,
    env: &mut HashMap<String, String>,
    vault: &dyn Vault,
    names: EnvNames,
) -> Result<(), String> {
    let row = store.get_agent(agent_id)?.expect("fixture agent");
    let cwd = std::env::current_dir().unwrap();
    let existing = resources::existing(store, &row, &cwd, true)?;
    environment::apply(store, agent_id, env, &existing, vault, names)
}
