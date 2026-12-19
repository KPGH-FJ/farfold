//! Preserve the platform environment; Windows has no Unix login-shell probe.
mod overrides;
pub(crate) use overrides::EnvNames;
#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub use unix::{cached_command_env, command_env, login_shell_env};
#[cfg(windows)]
pub fn login_shell_env() -> std::collections::HashMap<String, String> {
    let mut env: std::collections::HashMap<_, _> = std::env::vars().collect();
    // Windows names are case-insensitive. Consumers use one canonical PATH key.
    if let Some(name) = env
        .keys()
        .find(|key| key.eq_ignore_ascii_case("PATH"))
        .cloned()
        && let Some(value) = env.remove(&name)
    {
        env.insert("PATH".into(), value);
    }
    normalize_companion_keys(&mut env);
    env
}

// Existing consumers read the declared key exactly. Keep conflicting values
// visible to the case-insensitive reviewer so a choice cannot be guessed.
#[cfg(any(windows, test))]
fn normalize_companion_keys(env: &mut std::collections::HashMap<String, String>) {
    for def in crate::agent_catalog::builtin_defs() {
        if let Some(declaration) = crate::acp_client::companion::first_program_declaration(def.id) {
            let key = declaration.program_env;
            if let Ok(Some(value)) = EnvNames::Windows.get(env, key) {
                let value = value.clone();
                EnvNames::Windows.insert(env, key.into(), value);
            }
        }
    }
}

#[cfg(windows)]
pub fn command_env() -> std::collections::HashMap<String, String> {
    login_shell_env()
}

/// Read only the already available platform environment; never launch a probe.
#[cfg(windows)]
pub fn cached_command_env() -> Option<std::collections::HashMap<String, String>> {
    Some(command_env())
}

#[cfg(test)]
#[test]
fn windows_companion_key_is_consistent_for_preparation_and_first_install() {
    use std::collections::HashMap;
    let mut environment = HashMap::from([
        ("Pi_Acp_Pi_Command".into(), "example.exe".into()),
        ("unrelated".into(), "keep".into()),
    ]);
    normalize_companion_keys(&mut environment);
    assert_eq!(environment["PI_ACP_PI_COMMAND"], "example.exe");
    assert_eq!(environment["unrelated"], "keep");
    assert_eq!(environment.len(), 2);
    environment.insert("pi_acp_pi_command".into(), "other.exe".into());
    normalize_companion_keys(&mut environment);
    assert!(
        EnvNames::Windows
            .get(&environment, "PI_ACP_PI_COMMAND")
            .is_err()
    );
}
