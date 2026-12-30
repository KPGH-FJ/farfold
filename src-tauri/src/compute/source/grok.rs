//! Ordinary inference key metadata, requested only from the saved Grok host.
//! The team is billed. This response supplies no balance, per-turn ceiling,
//! invoice cap, or guarantee of prepaid-only execution.
use super::{Read, ReadError, Report, ResourcePath, UNVERIFIED};
use crate::{compute::resources::SourceFact, credentials::digest};
use serde::Deserialize;
use serde_json::Value;

pub(super) const BASE: &str = "https://api.grok.com/v1";
pub(super) const ENDPOINT: &str = "https://api.grok.com/v1/api-key";

pub(super) fn fixed_model(model: &str) -> bool {
    !model.is_empty()
        && model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_'))
        && !model.split(['-', '.', '_']).any(|s| {
            s.is_empty()
                || ["auto", "router", "latest"]
                    .iter()
                    .any(|word| s.eq_ignore_ascii_case(word))
        })
}

pub(super) fn fixed_request(body: &Value) -> bool {
    [
        "service_tier",
        "search_parameters",
        "web_search_options",
        "models",
        "plugins",
        "collections",
        "mcp",
    ]
    .iter()
    .all(|key| body.get(key).is_none())
        && body.get("tools").is_none_or(|tools| {
            tools
                .as_array()
                .is_some_and(|tools| tools.iter().all(|tool| tool["type"] == "function"))
        })
}

// Ignore key names, redactions and audit fields. Typed decoding also rejects
// duplicates of any field that could change which account the response means.
#[derive(Deserialize)]
struct Key {
    team_id: String,
    user_id: String,
    api_key_id: String,
    acls: Vec<String>,
    team_blocked: bool,
    api_key_blocked: bool,
    api_key_disabled: bool,
    error: Option<serde::de::IgnoredAny>,
}

pub(super) struct Team {
    team: String,
    member: String,
    entitlement: String,
    observed: u64,
    expires: u64,
}

fn canonical(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit() && !b.is_ascii_uppercase(),
        })
        && id.bytes().any(|b| !matches!(b, b'0' | b'-'))
}

pub(super) fn parse(body: &[u8], observed: u64) -> Read {
    let unknown = || ReadError::Unverified(UNVERIFIED.into());
    let key: Key = serde_json::from_slice(body).map_err(|_| unknown())?;
    if key.team_blocked || key.api_key_blocked || key.api_key_disabled {
        return Err(ReadError::Refused);
    }
    if key.error.is_some()
        || ![&key.team_id, &key.user_id, &key.api_key_id]
            .iter()
            .all(|id| canonical(id))
    {
        return Err(unknown());
    }
    // A more restricted ACL cannot be treated as a universal model grant.
    // Leave it for explicit, independently checked use.
    let mut scopes = key
        .acls
        .iter()
        .filter_map(|entry| entry.strip_prefix("api-key:"))
        .collect::<Vec<_>>();
    scopes.sort_unstable();
    if key.acls.len() != 2 || scopes != ["endpoint:*", "model:*"] {
        return Err(unknown());
    }
    Ok(Report::Grok(Team {
        team: digest(&("team", key.team_id)),
        member: digest(&("member", key.user_id)),
        entitlement: digest(&("team-inference", scopes)),
        observed,
        expires: observed.checked_add(5 * 60 * 1000).ok_or_else(unknown)?,
    }))
}

impl Team {
    pub(super) fn fact(&self, path: &ResourcePath) -> SourceFact {
        SourceFact {
            agent_id: path.agent_id.clone(),
            service_id: path.service_id.clone(),
            model: path.model.clone(),
            path_id: path.path_id.clone(),
            service_revision: path.service_revision.clone(),
            issuer: super::Provider::Grok.name().into(),
            workspace_only: false,
            subject: self.member.clone(),
            tenant: self.team.clone(),
            billing_project: self.team.clone(),
            entitlement: self.entitlement.clone(),
            delivery_policy: None,
            settings: String::new(),
            observed_at_ms: self.observed,
            expires_at_ms: self.expires,
            maximum: None,
            windows: Vec::new(),
            usage: None,
        }
    }
}
