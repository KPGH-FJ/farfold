//! GET /api/v1/key (OpenRouter's current-key schema). Its usage is cumulative
//! for this key, limit_remaining is a per-key window, and neither is a task
//! price, an account balance or proof that a given model may be used.
use super::ResourcePath;
use crate::{
    acp_client::session_index::iso8601_millis,
    compute::{
        policy::BudgetScope,
        quota::Limit,
        resources::{SourceFact, Usage},
    },
    credentials::digest,
};
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeSet;

pub(super) const BASE: &str = "https://openrouter.ai/api/v1";

pub(super) fn fixed_model(model: &str) -> bool {
    let base = model.strip_suffix(":free").unwrap_or(model);
    // Jev and its author-scoped aliases choose a model and effort for
    // each request, with or without a routing plugin.
    !base.is_empty()
        && !base.eq_ignore_ascii_case("typesafe/jev-router")
        && !base
            .rsplit('/')
            .next()
            .is_some_and(|name| name.eq_ignore_ascii_case("auto"))
        && base.split('/').count() <= 2
        && !base
            .split('/')
            .any(|part| part.is_empty() || part.eq_ignore_ascii_case("openrouter"))
        && base
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'/' | b'_' | b'.'))
}

const MAX_AGE: u64 = 5 * 60 * 1000;
const DAY: u64 = 86_400_000;
const SAFE_INTEGER: u64 = (1 << 53) - 1;

// A 403 can also mean a regional or content restriction. Only the exact
// upstream budget discriminator is authoritative. A duplicate field or
// conflicting code fails deserialization or does not count as a denial.
pub(super) fn budget_denied(body: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct Response {
        error: Error,
    }
    #[derive(Deserialize)]
    struct Error {
        code: u16,
        metadata: Metadata,
    }
    #[derive(Deserialize)]
    struct Metadata {
        limit_source: String,
    }
    serde_json::from_slice::<Response>(body).is_ok_and(|reply| {
        reply.error.code == 403
            && matches!(
                reply.error.metadata.limit_source.as_str(),
                "openrouter_guardrail_budget"
                    | "openrouter_workspace_budget"
                    | "openrouter_key_limit"
            )
    })
}

struct Budget {
    window: Limit,
    scope: BudgetScope,
}

// Only opaque references survive parsing. In particular neither the label
// (which may contain parts of a key) nor any user-supplied labels are read.
pub(super) struct Report {
    subject: String,
    tenant: String,
    project: String,
    entitlement: String,
    delivery_policy: Option<String>,
    expires: u64,
    usage: Usage,
    budgets: Vec<Budget>,
    free_requests: Limit,
}

impl Report {
    pub(super) fn budget_scope(&self) -> Option<BudgetScope> {
        self.budgets.iter().map(|b| b.scope).max()
    }

    pub(super) fn has_windows(&self, model: &str) -> bool {
        !self.budgets.is_empty() || super::tier_counter(BASE, model)
    }

    pub(super) fn fact(&self, path: &ResourcePath) -> SourceFact {
        let mut windows: Vec<_> = self
            .budgets
            .iter()
            .map(|budget| {
                let mut window = budget.window.clone();
                if budget.scope == BudgetScope::Key {
                    // Key-scoped readings belong to this saved credential revision.
                    // Sharing it across Agents does not create a second allowance.
                    // A local revision is not evidence of a different entitlement.
                    window.pool = digest(&(&window.pool, &path.service_id, &path.service_revision));
                }
                window
            })
            .collect();
        if super::tier_counter(BASE, &path.model) {
            windows.push(self.free_requests.clone());
        }
        let expires_at_ms = windows
            .iter()
            .fold(self.expires, |expiry, w| expiry.min(w.reset_at_ms));
        SourceFact {
            agent_id: path.agent_id.clone(),
            service_id: path.service_id.clone(),
            model: path.model.clone(),
            path_id: path.path_id.clone(),
            service_revision: path.service_revision.clone(),
            issuer: super::Provider::OpenRouter.name().into(),
            workspace_only: true,
            subject: self.subject.clone(),
            tenant: self.tenant.clone(),
            billing_project: self.project.clone(),
            entitlement: self.entitlement.clone(),
            delivery_policy: self
                .delivery_policy
                .clone()
                .filter(|_| dated_model(&path.model)),
            settings: String::new(),
            observed_at_ms: self.usage.observed_at_ms,
            expires_at_ms,
            maximum: None,
            windows,
            usage: Some(self.usage.clone()),
        }
    }
}

fn identifier(raw: &Value) -> Option<&str> {
    let id = raw.as_str()?;
    (!id.is_empty()
        && id.len() <= 256
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
    .then_some(id)
}

fn ownership(key: &Value) -> Option<(String, String, String)> {
    let workspace = identifier(key.get("workspace_id")?)?;
    let organization = key.get("organization_id")?;
    let creator = key.get("creator_user_id")?;
    // A null creator denotes a workspace-owned organization key. It is
    // never an identity for an individual account.
    let (subject, tenant) = if organization.is_null() {
        let owner = digest(&("individual", identifier(creator)?));
        (owner.clone(), owner)
    } else {
        let tenant = digest(&("organization", identifier(organization)?));
        let subject = if creator.is_null() {
            digest(&("workspace-owner", &tenant, workspace))
        } else {
            digest(&("member", &tenant, identifier(creator)?))
        };
        (subject, tenant)
    };
    Some((subject, tenant, digest(&("workspace", workspace))))
}

// Floor display values to whole USD cents. Parsing the decimal avoids
// turning e.g. 0.29 into 28 cents. Never use a display amount as a bound.
fn minor(value: &Value) -> Option<u64> {
    let amount = value.as_number()?.to_string();
    let (base, power) = match amount.split_once(['e', 'E']) {
        Some((base, exponent)) => (base, exponent.parse::<i32>().ok()?),
        None => (amount.as_str(), 0),
    };
    let (whole, fraction) = base.split_once('.').unwrap_or((base, ""));
    let units = format!("{whole}{fraction}").parse::<u64>().ok()?;
    let shift = power + 2 - fraction.len() as i32;
    let cents = if shift >= 0 {
        units.checked_mul(10_u64.checked_pow(shift as u32)?)?
    } else {
        10_u64
            .checked_pow(shift.unsigned_abs())
            .map_or(0, |factor| units / factor)
    };
    (cents <= SAFE_INTEGER).then_some(cents)
}

// The shared session parser also accepts local dates and rollover days.
// A budget or expiration needs a valid, unambiguous UTC instant.
fn utc(raw: &Value) -> Option<u64> {
    let text = raw.as_str()?;
    let stem = text
        .strip_suffix('Z')
        .or_else(|| text.strip_suffix("+00:00"))?;
    if !stem.is_ascii() || !(19..=29).contains(&stem.len()) {
        return None;
    }
    for (index, ch) in stem.bytes().enumerate() {
        let valid = match index {
            4 | 7 => ch == b'-',
            10 => ch == b'T',
            13 | 16 => ch == b':',
            19 => ch == b'.',
            _ => ch.is_ascii_digit(),
        };
        if !valid {
            return None;
        }
    }
    let year = stem[..4].parse::<u32>().ok()?;
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let max_day = match &stem[5..7] {
        "02" if leap => 29,
        "02" => 28,
        "04" | "06" | "09" | "11" => 30,
        _ => 31,
    };
    if stem[8..10].parse::<u32>().ok()? > max_day || &stem[17..19] >= "60" {
        return None;
    }
    u64::try_from(iso8601_millis(text)?).ok()
}

fn reading(pool: String, unit: &str, now: u64, expires: u64, reset: u64) -> Limit {
    Limit {
        pool,
        unit: unit.into(),
        window: reset.to_string(),
        revision: now,
        observed_at_ms: now,
        expires_at_ms: expires.min(reset),
        reset_at_ms: reset,
        limit: None,
        remaining: None,
        used: None,
        reserve: 0,
        // A vendor limit can be exceeded by an in-flight task. The key
        // endpoint supplies neither a task ceiling nor unsettled receipts.
        bound: None,
        enforced: true,
        reconciled: false,
    }
}

fn free_requests(key: &Value, now: u64, expires: u64) -> Option<Limit> {
    let data = key.get("free_model_daily_requests")?;
    let limit = data.get("limit")?.as_u64()?;
    let remaining = data.get("remaining")?.as_u64()?;
    let used = data.get("used")?.as_u64()?;
    if limit > SAFE_INTEGER || used > SAFE_INTEGER || remaining != limit.saturating_sub(used) {
        return None;
    }
    let reset = (now / DAY + 1).checked_mul(DAY)?;
    let mut window = reading("free-model".into(), "次", now, expires, reset);
    window.limit = Some(limit);
    window.remaining = Some(remaining);
    window.used = Some(used);
    // This tier counter may not apply to exempt accounts.
    window.enforced = false;
    Some(window)
}

fn budget(layer: &Value, subject: &str, now: u64, expires: u64) -> Option<(Budget, String)> {
    let scope = layer.get("scope")?.as_str()?;
    let guard = layer.get("guardrail_id")?;
    let budget = layer.get("budget_id")?;
    let owner = match scope {
        "workspace" if guard.is_null() => identifier(budget)?,
        "key_limit" if guard.is_null() && budget.is_null() => "",
        "member" | "workspace_default_member" if budget.is_null() => subject,
        "api_key" | "workspace_default_key" if budget.is_null() => "",
        _ => return None,
    };
    let guard = if matches!(scope, "workspace" | "key_limit") {
        None
    } else {
        Some(identifier(guard)?)
    };
    let interval = layer.get("reset_interval")?;
    let at = layer.get("resets_at")?;
    let reset = match interval.as_str() {
        Some("daily" | "weekly" | "monthly") => utc(at)?,
        None if interval.is_null() && at.is_null() => u64::MAX,
        _ => return None,
    };
    if reset <= now {
        return None;
    }
    let pool = digest(&(scope, owner, guard, interval));
    let mut window = reading(pool, "USD cent", now, expires, reset);
    let limit = layer.get("limit_usd")?;
    let used = layer.get("spend_usd")?;
    let remaining = layer.get("remaining_usd")?;
    window.limit = Some(minor(limit)?);
    window.used = Some(minor(used)?);
    window.remaining = Some(if remaining.as_f64()? < 0.0 {
        0
    } else {
        minor(remaining)?
    });
    if (limit.as_f64()? - used.as_f64()? - remaining.as_f64()?).abs() > 0.000001 {
        return None;
    }
    let rule = digest(&(&window.pool, limit, layer.get("include_byok")?.as_bool()?));
    Some((
        Budget {
            window,
            scope: match scope {
                "workspace" => BudgetScope::Workspace,
                "member" | "workspace_default_member" => BudgetScope::Member,
                _ => BudgetScope::Key,
            },
        },
        rule,
    ))
}

// A short name, automatic router, preset or modifier cannot establish
// an identical execution model across separately billed workspaces.
fn dated_model(model: &str) -> bool {
    let Some((provider, name)) = model.split_once('/') else {
        return false;
    };
    let plain = |part: &str| {
        !part.is_empty()
            && part.bytes().all(|b| {
                b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'.' | b'_')
            })
    };
    if !plain(provider) || provider == "openrouter" || !plain(name) || name.len() <= 11 {
        return false;
    }
    let (base, suffix) = name.split_at(name.len() - 11);
    let Some(date) = suffix.strip_prefix('-') else {
        return false;
    };
    !base
        .split(['.', '-', '_'])
        .any(|s| matches!(s, "auto" | "latest" | "router" | "preview"))
        && utc(&Value::String(format!("{date}T00:00:00Z"))).is_some()
}

pub(super) fn restricted(key: &Value) -> bool {
    !global(key)
        || ["is_management_key", "is_provisioning_key", "disabled"]
            .iter()
            .any(|name| key.get(name).is_some_and(|v| v.as_bool() != Some(false)))
        || key
            .get("byok_usage")
            .is_some_and(|v| v.as_f64() != Some(0.0))
        || [
            "limit",
            "limit_remaining",
            "limit_reset",
            "effective_budget",
        ]
        .iter()
        .any(|name| key.get(name).is_some_and(|v| !v.is_null()))
        || key
            .get("budgets")
            .is_some_and(|v| v.as_array().is_none_or(|a| !a.is_empty()))
}

fn global(key: &Value) -> bool {
    let Some(regions) = key.get("allowed_data_regions").and_then(Value::as_array) else {
        return false;
    };
    let mut seen = BTreeSet::new();
    regions.len() <= 3
        && regions.iter().all(|r| {
            r.as_str().is_some_and(|value| {
                matches!(value, "global" | "europe" | "us") && seen.insert(value)
            })
        })
        && seen.contains("global")
}

// Only comparable receipts can share an execution group. A missing field
// does not invalidate an otherwise useful reading of the payer and balance.
fn delivery_policy(key: &Value) -> Option<String> {
    let regions = key.get("allowed_data_regions")?.as_array()?;
    let policy = key.get("data_policy")?;
    policy.get("free_model_training_disabled")?.as_bool()?;
    policy.get("paid_model_training_disabled")?.as_bool()?;
    let retention = policy.get("zdr_required")?;
    for provider in ["anthropic", "google", "openai", "other", "xai"] {
        retention.get(provider)?.as_bool()?;
    }
    Some(digest(&(regions, policy)))
}

pub(super) fn report(response: &Value, now: u64) -> Option<super::Report> {
    if response.get("error").is_some() {
        return None;
    }
    let key = response.get("data")?;
    if !global(key)
        || key.get("is_management_key")?.as_bool()?
        || key.get("is_provisioning_key")?.as_bool()?
        || key
            .get("disabled")
            .is_some_and(|v| v.as_bool() != Some(false))
        || key.get("byok_usage")?.as_f64()? != 0.0
    {
        return None;
    }
    let (subject, tenant, project) = ownership(key)?;
    let mut expires = now.checked_add(MAX_AGE)?;
    let expiry = key.get("expires_at")?;
    if !expiry.is_null() {
        expires = expires.min(utc(expiry)?);
    }
    if expires <= now {
        return None;
    }

    let limit = key.get("limit")?;
    let remaining = key.get("limit_remaining")?;
    let interval = key.get("limit_reset")?;
    let byok = key.get("include_byok_in_limit")?.as_bool()?;
    let mut key_limit = false;
    let layers = key.get("budgets")?.as_array()?;
    let effective = key.get("effective_budget")?;
    if layers.len() > 128
        || (if layers.is_empty() {
            !effective.is_null()
        } else {
            !layers.contains(effective)
        })
    {
        return None;
    }
    let mut budgets = Vec::new();
    let mut rules = BTreeSet::new();
    for layer in layers {
        let (budget, rule) = budget(layer, &subject, now, expires)?;
        if layer.get("scope")? == "key_limit" {
            if key_limit
                || layer.get("limit_usd")?.as_f64()? != limit.as_f64()?
                || layer.get("reset_interval")? != interval
                || layer.get("include_byok")?.as_bool()? != byok
                || budget.window.remaining != Some(minor(remaining)?)
            {
                return None;
            }
            key_limit = true;
        }
        if !rules.insert(rule) {
            return None;
        }
        budgets.push(budget);
    }
    if !(key_limit || (limit.is_null() && remaining.is_null() && interval.is_null())) {
        return None;
    }
    let usage = Usage {
        currency: "USD".into(),
        minor: minor(key.get("usage")?)?,
        remaining_minor: if key_limit {
            Some(minor(remaining)?)
        } else {
            None
        },
        observed_at_ms: now,
    };
    Some(super::Report::OpenRouter(Box::new(Report {
        subject,
        tenant,
        project,
        delivery_policy: delivery_policy(key),
        entitlement: digest(&(
            "openrouter-workspace",
            key.get("is_free_tier")?.as_bool()?,
            byok,
            rules,
        )),
        expires,
        usage,
        budgets,
        free_requests: free_requests(key, now, expires)?,
    })))
}
