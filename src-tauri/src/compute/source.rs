//! The only online resource read is a main-window request for one saved
//! service. Opening settings, preparing a route and restoring history stay local.
use super::{
    paths::{self, ResourcePath, Snapshot},
    policy::CHANGED,
    resources,
};
use crate::{
    api_test, browser_workspace,
    credentials::{self, ServiceSelection},
    meta_store::MetaStore,
};
use serde::Deserialize;
use std::{collections::BTreeMap, path::Path};
use tauri::{AppHandle, Manager, Webview};

mod grok;
mod openrouter;

const UNVERIFIED: &str = "无法核实此服务的费用来源或使用限制，请检查账号与服务。";
const PAUSED: &str = "所选服务已暂停，请核实后再恢复。";
const OPENROUTER: &str = "https://openrouter.ai/api/v1/key";

#[derive(Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub(crate) enum Provider {
    OpenRouter,
    Grok,
}

impl Provider {
    pub(super) fn for_service(endpoint: &str, api: &str) -> Option<Self> {
        match (credentials::validate_endpoint(endpoint).ok()?.as_str(), api) {
            (openrouter::BASE, "chat-completions" | "responses" | "messages") => {
                Some(Self::OpenRouter)
            }
            (grok::BASE, "chat-completions" | "responses") => Some(Self::Grok),
            _ => None,
        }
    }

    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::OpenRouter => "OpenRouter",
            Self::Grok => "Grok",
        }
    }

    fn url(self) -> &'static str {
        match self {
            Self::OpenRouter => OPENROUTER,
            Self::Grok => grok::ENDPOINT,
        }
    }
}

/// An explicit service choice cannot delegate model selection to a preset
/// or add a separate paid operation. Interpret modifiers only on the relevant API.
pub(crate) fn fixed_model(endpoint: &str, model: &str) -> bool {
    match endpoint {
        openrouter::BASE => openrouter::fixed_model(model),
        grok::BASE => grok::fixed_model(model),
        _ => true,
    }
}

// A confirmed key reading covers the issuer's free-model tier, including
// other eligible models added to that saved key after the reading.
pub(super) fn tier_counter(endpoint: &str, model: &str) -> bool {
    endpoint == openrouter::BASE && model.ends_with(":free")
}

pub(crate) fn allows_body(upstream: &reqwest::Url, model: &str, body: &serde_json::Value) -> bool {
    // The local Agent may describe callable functions. Hosted search,
    // inference fanout or a different service tier need separate approval.
    // Apply this even on compatible servers without a usage endpoint.
    if !body.is_object()
        || body.get("model").is_some_and(|value| value != model)
        || body.get("n").is_some_and(|n| n.as_u64() != Some(1))
        || body.get("tools").is_some_and(|tools| {
            tools.as_array().is_none_or(|list| {
                list.iter()
                    .any(|tool| tool["type"] != "function" || !tool["function"].is_object())
            })
        })
        || body.get("tool_choice").is_some_and(|choice| {
            !(matches!(choice.as_str(), Some("auto" | "none" | "required"))
                || (choice["type"] == "function" && choice["function"].is_object()))
        })
        || [
            "service_tier",
            "best_of",
            "provider",
            "preset",
            "route",
            "models",
            "transforms",
            "plugins",
            "web_search_options",
            "search_parameters",
            "auto_router",
            "user_routing",
            "modalities",
            "collections",
            "mcp",
            "web_search",
            "enable_search",
        ]
        .iter()
        .any(|name| body.get(name).is_some())
    {
        return false;
    }
    [openrouter::BASE, grok::BASE].into_iter().all(|base| {
        !matches!(
            upstream.as_str().strip_prefix(base),
            Some("/chat/completions" | "/responses" | "/messages")
        ) || fixed_model(base, model)
    })
}

pub(crate) fn openrouter_inference(url: &reqwest::Url) -> bool {
    matches!(
        url.as_str().strip_prefix(openrouter::BASE),
        Some("/chat/completions" | "/responses")
    )
}

pub(crate) fn grok_inference(url: &reqwest::Url) -> bool {
    matches!(
        url.as_str().strip_prefix(grok::BASE),
        Some("/chat/completions" | "/responses")
    )
}

// Do not let two reads of a shared account overtake each other. A second
// click while busy never queues another request. No storage lock spans I/O.
static READING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct VerifyInput {
    revision: String,
    service_id: String,
}

struct Target {
    provider: Provider,
    selection: ServiceSelection,
    revision: String,
    policy_revision: String,
    service_revision: String,
    first: ResourcePath,
    paths: BTreeMap<String, Option<String>>,
}

impl Target {
    fn select(input: VerifyInput, snapshot: Snapshot) -> Result<Self, String> {
        if input.revision != snapshot.revision {
            return Err(CHANGED.into());
        }
        let id = input.service_id;
        let service_revision = snapshot.services.get(&id).ok_or(CHANGED)?.clone();
        let mut paths = BTreeMap::new();
        let mut first = None;
        let mut provider = None;
        for path in snapshot.paths.into_iter().filter(|p| p.service_id == id) {
            if path.paused {
                return Err(PAUSED.into());
            }
            let current = path.verification.as_ref().ok_or(UNVERIFIED)?.provider;
            if path.service_revision != service_revision
                || provider.is_some_and(|previous| previous != current)
            {
                return Err(UNVERIFIED.into());
            }
            provider = Some(current);
            paths.insert(path.path_id.clone(), path.reading.clone());
            first.get_or_insert(path);
        }
        let first = first.ok_or(UNVERIFIED)?;
        Ok(Self {
            provider: provider.ok_or(UNVERIFIED)?,
            selection: ServiceSelection {
                id,
                model: first.model.clone(),
                revision: Some(service_revision.clone()),
            },
            revision: input.revision,
            policy_revision: snapshot.policy_revision,
            service_revision,
            first,
            paths,
        })
    }

    fn check<'a>(
        &self,
        snapshot: &'a Snapshot,
        published: bool,
    ) -> Result<Vec<&'a ResourcePath>, String> {
        let paths: Vec<_> = snapshot
            .paths
            .iter()
            .filter(|path| path.service_id == self.selection.id)
            .collect();
        if self.policy_revision != snapshot.policy_revision
            || snapshot.services.get(&self.selection.id) != Some(&self.service_revision)
            || paths.len() != self.paths.len()
            || paths.iter().any(|path| {
                !self.paths.contains_key(&path.path_id)
                    || path.service_revision != self.service_revision
                    || path
                        .verification
                        .as_ref()
                        .is_none_or(|v| v.provider != self.provider)
                    || path.paused
                    || (published && path.reading.is_none())
            })
        {
            return Err(CHANGED.into());
        }
        Ok(paths)
    }

    fn invalidate(&self, store: &MetaStore) -> Result<(), String> {
        resources::invalidate(store, &self.selection.id, &self.service_revision)
    }

    fn restrict(
        &self,
        store: &MetaStore,
        report: &Report,
        first: &ResourcePath,
    ) -> Result<(), String> {
        let scope = match report {
            Report::OpenRouter(data) => data.budget_scope(),
            Report::Grok(_) => None,
        };
        resources::restrict_read(
            store,
            &report.fact(first),
            &first.limit_id,
            scope,
            |model| report.has_windows(model),
        )
    }

    fn request(&self, store: &MetaStore) -> Result<reqwest::RequestBuilder, String> {
        // The picker already verified the allowlist on this exact revision.
        // The credential reader checks it again before asking the system vault.
        let service = credentials::service_snapshot(store, &self.selection, None)?;
        request_for(
            &service.endpoint,
            &service.api_type,
            self.provider,
            service.secret,
        )
    }

    fn finish(
        &self,
        store: &MetaStore,
        data: &Path,
        result: Read,
        active: Result<(), String>,
    ) -> Result<Snapshot, String> {
        let before = paths::snapshot(store, data);
        // A later issuer receipt or replacement key wins. A settings update
        // or a reply from a conversation is not a new billing observation.
        if let Ok(current) = &before
            && (current.services.get(&self.selection.id) != Some(&self.service_revision)
                || current.paths.iter().any(|path| {
                    path.service_id == self.selection.id
                        && path.reading.is_some()
                        && self.paths.get(&path.path_id) != Some(&path.reading)
                }))
        {
            // A model-list edit invalidates every positive observation.
            // It must not erase a definitive limit just read on the same key.
            if current.services.get(&self.selection.id) != Some(&self.service_revision)
                && let Ok(report) = &result
                && report.provider() == self.provider
            {
                self.restrict(store, report, &self.first)?;
            }
            return Err(CHANGED.into());
        }
        if let Err(ReadError::Refused) = result {
            resources::suspend(store, &self.selection.id, &self.service_revision)?;
            return Err(PAUSED.into());
        }
        let publish = || {
            let report = result.map_err(|error| match error {
                ReadError::Unverified(message) => message,
                ReadError::Refused => PAUSED.into(),
            })?;
            if report.provider() != self.provider {
                return Err(UNVERIFIED.into());
            }
            // The issuer attests this configuration, never a model selection
            // or an Agent grant. Each path is checked again by the resource owner.
            self.restrict(store, &report, &self.first)?;
            active?;
            let before = before?;
            let selected = self.check(&before, false)?;
            for path in selected {
                resources::observe(store, report.fact(path))?;
            }
            let after = paths::snapshot(store, data)?;
            let selected = self.check(&after, true)?;
            if resources::finish_read(store, &selected, &self.policy_revision)? {
                let updated = paths::snapshot(store, data)?;
                self.check(&updated, true)?;
                return Ok(updated);
            }
            Ok(after)
        };
        let result = publish();
        if result.is_err() {
            self.invalidate(store)?;
        }
        result
    }
}

fn request_for(
    endpoint: &str,
    api: &str,
    expected: Provider,
    secret: String,
) -> Result<reqwest::RequestBuilder, String> {
    if Provider::for_service(endpoint, api) != Some(expected) {
        return Err(CHANGED.into());
    }
    Ok(api_test::client()?
        .get(expected.url())
        .header(reqwest::header::CACHE_CONTROL, "no-cache, no-store")
        .bearer_auth(secret))
}

enum Report {
    OpenRouter(Box<openrouter::Report>),
    Grok(grok::Team),
}

impl Report {
    fn provider(&self) -> Provider {
        match self {
            Self::OpenRouter(_) => Provider::OpenRouter,
            Self::Grok(_) => Provider::Grok,
        }
    }

    fn fact(&self, path: &ResourcePath) -> resources::SourceFact {
        match self {
            Self::OpenRouter(report) => report.fact(path),
            Self::Grok(report) => report.fact(path),
        }
    }

    fn has_windows(&self, model: &str) -> bool {
        match self {
            Self::OpenRouter(report) => report.has_windows(model),
            Self::Grok(_) => false,
        }
    }
}

type Read = Result<Report, ReadError>;

enum ReadError {
    Refused,
    Unverified(String),
}

// Use the direct HTTP response only. Do not parse peer text or chase a
// redirect. A definitive status takes effect before any body read.
pub(crate) async fn service_refused(response: &mut reqwest::Response) -> bool {
    match response.status().as_u16() {
        401 | 402 | 429 => true,
        403 if matches!(
            response
                .url()
                .as_str()
                .strip_prefix("https://openrouter.ai/api/v1/"),
            Some("chat/completions" | "responses" | "messages" | "models")
        ) =>
        {
            api_test::response_bytes(response, 32 * 1024)
                .await
                .is_ok_and(|body| openrouter::budget_denied(&body))
        }
        _ => false,
    }
}

fn status(code: u16) -> Result<(), ReadError> {
    match code {
        401 | 402 | 403 | 429 => Err(ReadError::Refused),
        200 => Ok(()),
        _ => Err(ReadError::Unverified(UNVERIFIED.into())),
    }
}

async fn read(request: reqwest::RequestBuilder, observed: u64) -> Read {
    let mut response = request
        .send()
        .await
        .map_err(api_test::network_error)
        .map_err(ReadError::Unverified)?;
    status(response.status().as_u16())?;
    match response.url().as_str() {
        grok::ENDPOINT => {
            let bytes = api_test::response_bytes(&mut response, 32 * 1024)
                .await
                .map_err(ReadError::Unverified)?;
            return grok::parse(&bytes, observed);
        }
        OPENROUTER => {}
        _ => return Err(ReadError::Unverified(UNVERIFIED.into())),
    }
    let body = api_test::response_json(response)
        .await
        .map_err(ReadError::Unverified)?;
    openrouter_read(&body, observed)
}

fn openrouter_read(body: &serde_json::Value, observed: u64) -> Read {
    if let Some(report) = openrouter::report(body, observed) {
        return Ok(report);
    }
    // A concrete restriction must survive even when the response cannot
    // establish an identity or describe the complete limit.
    if body.get("data").is_some_and(openrouter::restricted) {
        return Err(ReadError::Refused);
    }
    Err(ReadError::Unverified(UNVERIFIED.into()))
}

fn caller(webview: &Webview) -> Result<(), String> {
    if browser_workspace::caller_allowed(webview) {
        Ok(())
    } else {
        Err("请从主窗口核实费用来源。".into())
    }
}

#[tauri::command]
pub(crate) async fn compute_verify_source(
    app: AppHandle,
    webview: Webview,
    input: VerifyInput,
) -> Result<Snapshot, String> {
    caller(&webview)?;
    let slot = READING
        .try_acquire()
        .map_err(|_| "正在核实费用来源，请稍候。")?;
    let activity = crate::managed_update::activity()?;
    let store = app.state::<MetaStore>();
    let data = app.path().app_data_dir().map_err(|_| "无法读取安装目录")?;
    let root = data.clone();
    let window = webview.clone();
    let (target, request, slot, activity) = store
        .run(move |store| {
            let target = Target::select(input, paths::snapshot(store, &root)?)?;
            caller(&window)?;
            let request = match target.request(store) {
                Ok(request) => request,
                Err(error) => {
                    target.invalidate(store)?;
                    return Err(error);
                }
            };
            // The vault may have blocked on a system prompt.
            let current = paths::snapshot(store, &root)?;
            if target.revision != current.revision {
                return Err(CHANGED.into());
            }
            target.check(&current, false)?;
            Ok((target, request, slot, activity))
        })
        .await?;
    caller(&webview)?;
    let result = read(request, resources::now()?).await;
    store
        .run(move |store| {
            let (_slot, _activity) = (slot, activity);
            target.finish(store, &data, result, caller(&webview))
        })
        .await
}

#[cfg(test)]
pub(crate) mod tests;
