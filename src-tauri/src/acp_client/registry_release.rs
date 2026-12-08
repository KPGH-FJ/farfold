//! Release-channel checks for official registry distributions that need them.

use std::io::Read;
use std::time::Duration;

use crate::agent_catalog::{AgentLaunch, RegistryAgent};

const GROK_REGISTRATION: &str = "registry:grok-build";
const GROK_STABLE: &str = "https://x.ai/cli/stable";
const MAX_STABLE_RESPONSE: usize = 64;
const UNAVAILABLE: &str = "暂时无法核对 Grok Build 官方稳定版，请稍后重试。";
const INVALID_DISTRIBUTION: &str = "无法核对目录中的 Grok Build 安装方式，请查看官方说明。";

pub(crate) fn requires_stable_review(agent_id: &str) -> bool {
    agent_id == GROK_REGISTRATION
}

pub(crate) fn verify(
    agent_id: &str,
    entry: &RegistryAgent,
    launch: &AgentLaunch,
) -> Result<(), String> {
    verify_with(agent_id, entry, launch, fetch_grok_stable)
}

fn parse_stable_version(bytes: &[u8]) -> Option<semver::Version> {
    if bytes.len() > MAX_STABLE_RESPONSE {
        return None;
    }
    let version = semver::Version::parse(std::str::from_utf8(bytes).ok()?.trim_ascii()).ok()?;
    (version.pre.is_empty() && version.build.is_empty()).then_some(version)
}

fn verify_with(
    agent_id: &str,
    entry: &RegistryAgent,
    launch: &AgentLaunch,
    fetch_stable: impl FnOnce() -> Result<Vec<u8>, ()>,
) -> Result<(), String> {
    if !requires_stable_review(agent_id) {
        return Ok(());
    }
    let candidate = parse_stable_version(entry.version.as_bytes()).ok_or(INVALID_DISTRIBUTION)?;
    let expected_package = format!("@xai-official/grok@{candidate}");
    let Some(distribution) = &entry.distribution.npx else {
        return Err(INVALID_DISTRIBUTION.into());
    };
    if entry.id != "grok-build"
        || distribution.package != expected_package
        || distribution.args != ["agent", "stdio"]
        || !matches!(launch, AgentLaunch::Npx { package, args }
            if package == &distribution.package && args == &distribution.args)
    {
        return Err(INVALID_DISTRIBUTION.into());
    }
    let response = fetch_stable().map_err(|_| UNAVAILABLE)?;
    let stable = parse_stable_version(&response).ok_or(UNAVAILABLE)?;
    if candidate != stable {
        return Err(format!(
            "AGENT_INSTALL_STABLE_VERSION_MISMATCH:{candidate}:{stable}"
        ));
    }
    Ok(())
}

fn fetch_grok_stable() -> Result<Vec<u8>, ()> {
    let client = reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| ())?;
    let response = client
        .get(GROK_STABLE)
        .header(reqwest::header::ACCEPT, "text/plain")
        .header(reqwest::header::CACHE_CONTROL, "no-cache")
        .send()
        .map_err(|_| ())?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(());
    }
    let mut bytes = Vec::new();
    response
        .take((MAX_STABLE_RESPONSE + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn official_candidate(version: &str) -> (RegistryAgent, AgentLaunch) {
        let entry: RegistryAgent = serde_json::from_value(json!({
            "id":"grok-build", "version": version,
            "distribution":{"npx":{
                "package":format!("@xai-official/grok@{version}"),
                "args":["agent", "stdio"]
            }}
        }))
        .unwrap();
        let launch = crate::agent_catalog::registry_launch(&entry).unwrap();
        (entry, launch)
    }

    #[test]
    fn grok_registry_release_requires_the_current_official_stable_version() {
        let (entry, launch) = official_candidate("1.0.100");
        let error = verify_with(GROK_REGISTRATION, &entry, &launch, || {
            Ok(b"1.0.98\r\n".to_vec())
        })
        .unwrap_err();
        assert_eq!(
            error,
            "AGENT_INSTALL_STABLE_VERSION_MISMATCH:1.0.100:1.0.98"
        );
        assert!(
            verify_with(GROK_REGISTRATION, &entry, &launch, || {
                Ok(b"1.0.100\n".to_vec())
            })
            .is_ok()
        );
    }

    #[test]
    fn grok_registry_release_rejects_unavailable_or_unusable_pointer() {
        let (entry, launch) = official_candidate("1.0.98");
        for reply in [
            Err(()),
            Ok(b"1.0.98-alpha.1".to_vec()),
            Ok(b"1.0.98\n1.0.100\n".to_vec()),
            Ok(vec![b' '; MAX_STABLE_RESPONSE + 1]),
        ] {
            assert_eq!(
                verify_with(GROK_REGISTRATION, &entry, &launch, || reply),
                Err(UNAVAILABLE.into())
            );
        }
    }

    #[test]
    fn grok_registry_release_checks_the_exact_install_route_before_fetching() {
        let (mut entry, launch) = official_candidate("1.0.98");
        let other = verify_with("custom:grok", &entry, &launch, || {
            panic!("unexpected fetch")
        });
        assert!(other.is_ok());
        entry.distribution.npx.as_mut().unwrap().package = "@xai-official/grok@latest".into();
        assert_eq!(
            verify_with(GROK_REGISTRATION, &entry, &launch, || panic!(
                "unexpected fetch"
            )),
            Err(INVALID_DISTRIBUTION.into())
        );
    }
}
