//! Use preparation's existing path resolution for an adapter's first installation.
use super::preparation::{DependencyDeclaration, dependencies, resolve_dependency};
use super::recipes::DependencyCommandDelivery;
use std::{collections::HashMap, path::PathBuf};

pub(crate) fn first_program_declaration(agent_id: &str) -> Option<&'static DependencyDeclaration> {
    let def = crate::agent_catalog::def_for(agent_id)?;
    dependencies(agent_id).iter().find(|declaration| {
        def.discovered_cli_env == Some(declaration.program_env)
            && def.discovery_binary == declaration.binary
            && matches!(
                declaration.command_delivery,
                DependencyCommandDelivery::AbsolutePath
            )
    })
}

fn first_program_in(
    declaration: &DependencyDeclaration,
    environment: &HashMap<String, String>,
    names: crate::shell_env::EnvNames,
    fallback: impl FnOnce() -> Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    // Never fall back to a different program for an invalid explicit choice.
    Ok(match names.get(environment, declaration.program_env)? {
        Some(value) => Some(PathBuf::from(value)),
        None => fallback(),
    })
}

pub(crate) fn first_program(
    declaration: &DependencyDeclaration,
) -> Result<Option<PathBuf>, String> {
    first_program_in(
        declaration,
        &crate::shell_env::command_env(),
        crate::shell_env::EnvNames::current(),
        || resolve_dependency(declaration, None),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell_env::EnvNames;

    #[test]
    fn first_program_only_applies_to_the_declared_companion() {
        assert!(first_program_declaration("opencode").is_none());
        assert!(first_program_declaration("codex").is_none());
        assert!(first_program_declaration("registry:pi-acp").is_none());
        let dependency = first_program_declaration("pi").unwrap();
        assert_eq!(dependency.program_env, "PI_ACP_PI_COMMAND");
        assert_eq!(dependency.binary, "pi");
    }

    #[test]
    fn first_program_matches_preparation_even_with_another_pi_on_path() {
        let root = tempfile::tempdir().unwrap();
        let dependency = first_program_declaration("pi").unwrap();
        let filename = if cfg!(windows) { "pi.exe" } else { "pi" };
        let selected = root.path().join("selected folder").join(filename);
        let other = root.path().join("path").join(filename);
        for path in [&selected, &other] {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"same version, not run").unwrap();
            crate::process_platform::set_executable(path).unwrap();
        }
        let dirs = [other.parent().unwrap().to_path_buf()];
        let key = dependency.program_env;
        let env =
            HashMap::<String, String>::from([(key.into(), selected.to_str().unwrap().into())]);
        let resolve = |env: &HashMap<String, String>, names| {
            first_program_in(dependency, env, names, || {
                crate::agent_discovery::find_binary(dependency.binary, &dirs)
            })
        };
        let prepared = Some(selected.clone());
        assert_eq!(prepared.as_ref(), Some(&selected));
        assert_eq!(resolve(&env, EnvNames::current()).unwrap(), prepared);
        assert_eq!(
            resolve(&HashMap::new(), EnvNames::current())
                .unwrap()
                .as_ref(),
            Some(&other)
        );

        // Invalid explicit choices must reach validation unchanged. No PATH fallback.
        let missing = root.path().join("missing");
        for raw in ["", "pi", "./pi", missing.to_str().unwrap()] {
            let invalid = HashMap::from([(key.into(), raw.to_owned())]);
            assert_eq!(
                resolve(&invalid, EnvNames::current()).unwrap(),
                Some(PathBuf::from(raw))
            );
        }
        let mut mixed = HashMap::from([(key.to_lowercase(), selected.to_str().unwrap().into())]);
        assert_eq!(resolve(&mixed, EnvNames::Windows).unwrap(), Some(selected));
        assert_eq!(
            resolve(&mixed, EnvNames::CaseSensitive).unwrap().as_ref(),
            Some(&other)
        );
        mixed.insert(key.into(), other.to_str().unwrap().into());
        assert!(resolve(&mixed, EnvNames::Windows).is_err());
    }
}
