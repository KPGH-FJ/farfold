use std::{collections::HashMap, path::Path};

use crate::{
    acp_client::{
        dependency_environment, preparation, service_config::goose_relay::Relay,
        service_connection::PreparedService, service_delivery::ServiceDelivery,
    },
    meta_store::{AgentRow, MetaStore},
};

pub(super) type Environment = (
    HashMap<String, String>,
    Option<ServiceDelivery>,
    Option<Relay>,
);

pub(super) async fn resolve(
    agent: &AgentRow,
    cwd: &Path,
    store: &MetaStore,
    prepared: Option<PreparedService>,
    pi_sdk: bool,
    existing: Option<crate::compute::resources::Existing>,
) -> Result<Environment, String> {
    let mut environment_agent = agent.clone();
    if !pi_sdk {
        preparation::apply_dependency_env(&mut environment_agent);
    }
    let dependency_environment: Vec<_> = preparation::dependencies(&agent.id)
        .iter()
        .filter_map(|declaration| {
            environment_agent
                .env
                .iter()
                .find(|(name, _)| name == declaration.program_env)
                .cloned()
        })
        .collect();
    let (mut environment, service_delivery, service_relay) = match prepared {
        Some(prepared) => (prepared.environment, prepared.delivery, prepared.relay),
        None if pi_sdk || existing.is_none() => {
            let mut environment = crate::shell_env::command_env();
            crate::shell_env::EnvNames::current().extend(
                &mut environment,
                crate::auth::resolve_agent_env(&environment_agent.id, &environment_agent.env)?,
            );
            (environment, None, None)
        }
        None => {
            let environment = store
                .run(move |store| {
                    crate::credentials::environment_for_launch(
                        store,
                        &environment_agent,
                        existing.as_ref().ok_or("缺少原连接权限")?,
                    )
                })
                .await?;
            (environment, None, None)
        }
    };
    for (name, value) in dependency_environment {
        let names = crate::shell_env::EnvNames::current();
        if !names.contains(&environment, &name) {
            names.insert(&mut environment, name, value);
        }
    }
    // This is deliberately last: prepared service and explicit row values
    // must not overwrite the selected program's process-local delivery.
    if pi_sdk {
        // The reviewed worker and its absolute SDK import own this launch.
        // Node preload flags and implicit import paths can replace that boundary.
        for name in ["NODE_OPTIONS", "NODE_PATH", "DYLD_INSERT_LIBRARIES"] {
            environment.insert(name.into(), String::new());
        }
    } else {
        #[cfg(target_os = "macos")]
        if agent.source == "discovered"
            && !agent.env.iter().any(|(name, _)| name == "PATH")
            && crate::agent_catalog::def_for(&agent.id)
                .is_some_and(|def| def.binary_args.as_ref() == Some(&agent.args))
        {
            environment = crate::agent_discovery::nvm::for_local_program(
                Path::new(&agent.command),
                environment,
            )?;
        }
        dependency_environment::apply(agent, cwd, &mut environment)?;
    }
    Ok((environment, service_delivery, service_relay))
}
