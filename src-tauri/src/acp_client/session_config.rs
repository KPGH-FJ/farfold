//! One configuration view for current config options and the older model surface.
//! The original Agent envelopes are still forwarded unchanged by the pump.
use agent_client_protocol::schema::v1::SetSessionConfigOptionRequest;
use agent_client_protocol::{Agent, ConnectionTo, Dispatch, UntypedMessage};
use serde_json::{Value, json};

use super::{
    model_guard::ModelGuard,
    operations::Operation,
    pump::{describe_acp_error, parse_config_value},
};

pub(crate) const LEGACY_MODEL_ID: &str = "__farfold_legacy_model";
pub(super) mod autohand;
mod deferred;
pub(super) mod minimax;
#[cfg(test)]
mod minimax_wire_tests;
pub(super) mod pi;
mod vibe;
pub(crate) use deferred::Deferred;
pub(super) use vibe::THINKING_ID;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Dialect {
    #[default]
    Standard,
    #[cfg(windows)]
    PiAcp,
    Cline,
    CodeBuddy,
    OpenCodeService,
    MiniMax,
    Vibe,
    UnverifiedVibe,
}

impl Dialect {
    // Only the protocol spelling changes. Local keys, history ownership
    // and the cwd reported back to the application stay canonical.
    pub(in crate::acp_client) fn wire_cwd(
        self,
        cwd: &std::path::Path,
    ) -> Result<&std::path::Path, String> {
        #[cfg(windows)]
        if self == Self::PiAcp {
            return pi::windows::verified_drive(cwd)
                .ok_or_else(|| "AGENT_WORK_DIRECTORY_UNAVAILABLE".to_owned());
        }
        Ok(cwd)
    }

    /// A catalogue default need not be the model applied to this session.
    pub(crate) fn requires_explicit_model(self) -> bool {
        matches!(self, Self::CodeBuddy | Self::OpenCodeService)
    }

    fn options(self, options: Value) -> Value {
        match self {
            Self::MiniMax => minimax::options(options),
            _ => self.vibe_options(options),
        }
    }
}

pub(super) fn registered_cline(agent: &crate::meta_store::AgentRow) -> bool {
    agent.source == "registry" && agent.id == "registry:cline"
}

pub(super) fn ordinary_codebuddy_launch(
    environment: &std::collections::HashMap<String, String>,
) -> bool {
    // CodeBuddy's job mode persists respawn options. The ordinary ACP setter
    // synchronizes only the default in this dedicated conversation process.
    const JOB_ID: &str = "CODEBUDDY_JOB_ID";
    let inherited_is_empty =
        || std::env::var_os(JOB_ID).is_none_or(|value| value.to_string_lossy().trim().is_empty());
    crate::shell_env::EnvNames::current()
        .get(environment, JOB_ID)
        .is_ok_and(|value| value.map_or_else(inherited_is_empty, |value| value.trim().is_empty()))
}

const UNCONFIRMED: &str = "Agent 未确认所选模型，请检查后重试";

#[derive(Clone, Default)]
enum ClineModel {
    #[default]
    BeforeFirstPrompt,
    UnverifiedLoad,
    Active(String),
}

#[derive(Clone, Default)]
pub(crate) struct SessionConfig {
    dialect: Dialect,
    options: Option<Value>,
    models: Option<Value>,
    revision: u64,
    options_revision: u64,
    invalid_options_revision: u64,
    model_update: Option<(u64, Option<String>)>,
    applied_model: Option<String>,
    cline_model: ClineModel,
    catalogue: Option<super::service_config::opencode::Catalogue>,
}

#[derive(Clone)]
pub(crate) struct ConfigRequest {
    id: String,
    value: Value,
    legacy: bool,
    revision: u64,
    saw_protected_change: bool,
}

fn allows_legacy(options: Option<&Value>) -> bool {
    options.is_none_or(|options| {
        options.as_array().is_some_and(|entries| {
            !entries.iter().any(|option| {
                option["category"] == "model"
                    || option["id"] == LEGACY_MODEL_ID
                    || (option.get("category").is_none_or(Value::is_null)
                        && option["id"] == "model")
            })
        })
    })
}

impl SessionConfig {
    #[cfg(test)]
    pub(crate) fn from_response(response: &Value) -> Self {
        Self::from_connection(response, Dialect::default())
    }

    pub(crate) fn from_connection(response: &Value, dialect: Dialect) -> Self {
        Self {
            options: response
                .get("configOptions")
                .cloned()
                .map(|options| dialect.options(options)),
            models: response.get("models").cloned(),
            dialect,
            ..Self::default()
        }
    }

    fn legacy_option(&self) -> Option<Value> {
        if !allows_legacy(self.options.as_ref()) {
            return None;
        }
        let models = self.models.as_ref()?;
        let entries = models.get("availableModels")?.as_array()?;
        if entries.is_empty() {
            return None;
        }
        let mut ids = std::collections::BTreeSet::new();
        let choices = entries
            .iter()
            .map(|entry| {
                let id = entry.get("modelId")?.as_str().filter(|id| !id.is_empty())?;
                if !ids.insert(id) {
                    return None;
                }
                let name = entry.get("name")?.as_str()?;
                Some(json!({"value":id, "name":name, "description":entry.get("description")}))
            })
            .collect::<Option<Vec<_>>>()?;
        Some(
            json!({"id":LEGACY_MODEL_ID, "name":"模型", "category":"model", "type":"select", "currentValue":models.get("currentModelId"), "options":choices}),
        )
    }

    pub(crate) fn options(&self) -> Option<Value> {
        if self.has_invalid_options() {
            return self.options.clone();
        }
        let legacy = self.legacy_option();
        if self.options.is_none() && legacy.is_none() {
            return None;
        }
        let mut options = self
            .options
            .as_ref()
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if let Some(legacy) = legacy {
            options.push(legacy);
        }
        Some(Value::Array(options))
    }

    pub(super) async fn bind_models(
        &mut self,
        owner: &super::model_guard::ConfigStore,
    ) -> Result<(), String> {
        if self.dialect == Dialect::OpenCodeService {
            self.catalogue = Some(super::service_config::opencode::Catalogue::load(owner).await?);
            if self.has_invalid_options() {
                return Err(UNCONFIRMED.into());
            }
        }
        Ok(())
    }

    pub(crate) fn has_invalid_options(&self) -> bool {
        if let Some(catalogue) = &self.catalogue {
            // A later matching default cannot erase a conflicting live
            // catalogue. Re-open the connection before trusting it again.
            return self.invalid_options_revision != 0
                || self
                    .options
                    .as_ref()
                    .is_none_or(|options| !catalogue.accepts(options));
        }
        self.options
            .as_ref()
            .is_some_and(|options| !options.is_array())
    }

    /// Preserve the actual declaration: an old models view is not modern config.
    pub(crate) fn modern_options(&self) -> Option<&Value> {
        self.options.as_ref()
    }

    pub(crate) fn model_applied(&self, model: Option<&str>) -> bool {
        if self.dialect == Dialect::OpenCodeService
            && (self.catalogue.is_none() || self.has_invalid_options())
        {
            return false;
        }
        if self.dialect == Dialect::Cline {
            return match &self.cline_model {
                ClineModel::BeforeFirstPrompt => model.is_some(),
                ClineModel::UnverifiedLoad => false,
                ClineModel::Active(active) => model == Some(active.as_str()),
            };
        }
        !self.dialect.requires_explicit_model()
            || model.is_some_and(|value| self.applied_model.as_deref() == Some(value))
    }

    pub(super) fn mark_loaded(&mut self) {
        if self.dialect == Dialect::Cline {
            self.cline_model = ClineModel::UnverifiedLoad;
        }
    }

    pub(super) fn mark_prompt_sent(&mut self, model: Option<&str>) {
        if self.dialect == Dialect::Cline
            && matches!(&self.cline_model, ClineModel::BeforeFirstPrompt)
            && let Some(model) = model
        {
            self.cline_model = ClineModel::Active(model.to_owned());
        }
    }

    fn declared_model(options: &Value) -> Option<&str> {
        let mut matching = options
            .as_array()?
            .iter()
            .filter(|option| option["id"] == "model");
        let option = matching.next()?;
        if matching.next().is_some() || option["category"] != "model" || option["type"] != "select"
        {
            return None;
        }
        option["currentValue"].as_str()
    }

    pub(crate) fn prepare(&self, id: &str, value: &Value) -> Result<ConfigRequest, String> {
        if self.has_invalid_options() {
            return Err(UNCONFIRMED.into());
        }
        let legacy = id == LEGACY_MODEL_ID;
        if let Some(catalogue) = &self.catalogue
            && (legacy || id == "model")
        {
            if legacy {
                return Err(UNCONFIRMED.into());
            }
            catalogue.check_choice(self.options.as_ref().ok_or(UNCONFIRMED)?, value)?;
        }
        // The current Cline Hub can acknowledge an ACP model setter without
        // changing the already initialized inference process.
        if self.dialect == Dialect::Cline
            && !matches!(&self.cline_model, ClineModel::BeforeFirstPrompt)
            && (id == "model"
                || legacy
                || self
                    .modern_options()
                    .and_then(Value::as_array)
                    .is_some_and(|options| {
                        options
                            .iter()
                            .any(|option| option["id"] == id && option["category"] == "model")
                    }))
        {
            return Err("此对话暂时无法切换模型。当前设置和原记录已保留。".into());
        }
        if legacy {
            let option = self.legacy_option().ok_or(UNCONFIRMED)?;
            if !value.is_string()
                || !option["options"]
                    .as_array()
                    .is_some_and(|choices| choices.iter().any(|choice| choice["value"] == *value))
            {
                return Err(UNCONFIRMED.into());
            }
        } else {
            if self.dialect.is_vibe_thinking(id)
                && !self
                    .modern_options()
                    .and_then(Value::as_array)
                    .is_some_and(|entries| {
                        entries.iter().any(|entry| {
                            entry["id"] == id
                                && entry["options"].as_array().is_some_and(|options| {
                                    options.iter().any(|option| option["value"] == *value)
                                })
                        })
                    })
            {
                return Err(UNCONFIRMED.into());
            }
            parse_config_value(value)?;
        }
        Ok(ConfigRequest {
            id: id.to_owned(),
            value: value.clone(),
            legacy,
            revision: self.revision,
            saw_protected_change: false,
        })
    }

    /// Only the selected wire method determines its receipt contract. A failed
    /// modern setter is never retried as an older setter.
    pub(crate) fn complete(
        &mut self,
        request: &ConfigRequest,
        reply: Value,
    ) -> Result<Value, String> {
        // An absent initial declaration is allowed. A notification declaring a
        // missing/null/non-array full list is not an empty list, even if another
        // notification arrives before the setter acknowledgement.
        if self.has_invalid_options() || self.invalid_options_revision > request.revision {
            return Err(UNCONFIRMED.into());
        }
        if request.legacy {
            // The official older SetSessionModelResponse is an object with only
            // optional _meta (SDK 0.14.1). Its {} acknowledgement is meaningful;
            // a modern setter missing configOptions has a different contract.
            if !reply.is_object() || self.legacy_option().is_none() {
                return Err(UNCONFIRMED.into());
            }
            if self.options_revision <= request.revision
                && self
                    .options
                    .as_ref()
                    .and_then(Value::as_array)
                    .is_some_and(|options| {
                        options.iter().any(|option| {
                            option["category"] == "thought_level"
                                || (option.get("category").is_none_or(Value::is_null)
                                    && matches!(
                                        option["id"].as_str(),
                                        Some("thought_level" | "reasoning_effort")
                                    ))
                        })
                    })
            {
                return Err("Agent 未返回切换模型后的思考选择，请重新检查此对话".into());
            }
            if self.model_update.as_ref().is_some_and(|(revision, model)| {
                *revision > request.revision && model.as_deref() != request.value.as_str()
            }) {
                return Err(UNCONFIRMED.into());
            }
            self.models.as_mut().ok_or(UNCONFIRMED)?["currentModelId"] = request.value.clone();
        } else {
            if !reply.is_array() {
                return Err(UNCONFIRMED.into());
            }
            if self.dialect == Dialect::OpenCodeService
                && request.id == "model"
                && let Some(original) = self.modern_options()
                && Self::declared_model(original) == request.value.as_str()
                && !super::service_config::opencode::keeps_choices(original, &reply)
            {
                self.applied_model = None;
                return Err(UNCONFIRMED.into());
            }
            self.options = Some(self.dialect.options(reply));
            if self.has_invalid_options() {
                return Err(UNCONFIRMED.into());
            }
        }
        let options = self.options().ok_or(UNCONFIRMED)?;
        if self.dialect.requires_explicit_model() && request.id == "model" {
            let model = Self::declared_model(&options)
                .filter(|model| Some(*model) == request.value.as_str())
                .ok_or(UNCONFIRMED)?;
            self.applied_model = Some(model.to_owned());
        } else {
            self.invalidate_model_if_changed(&options);
        }
        Ok(options)
    }

    /// An already observed protected change may contradict this full reply.
    /// Check before replacing the current options or permitting a local save.
    pub(crate) fn complete_choice(
        &mut self,
        request: &ConfigRequest,
        reply: Value,
        prior: &ModelGuard,
        observed: &ModelGuard,
    ) -> Result<Value, String> {
        if !request.saw_protected_change {
            return self.complete(request, reply);
        }
        let current = observed.current_value();
        let mut candidate = self.clone();
        let options = candidate.complete(request, reply)?;
        let mut reported = prior.clone();
        reported.observe(&options);
        if reported.current_value() != current {
            return Err("设置结果尚未确认，请重新检查此对话".into());
        }
        *self = candidate;
        Ok(options)
    }

    fn configuration_update(dispatch: &Dispatch) -> Option<&Value> {
        let Dispatch::Notification(message) = dispatch else {
            return None;
        };
        if message.method() != "session/update" {
            return None;
        }
        let update = message.params().get("update")?;
        matches!(
            update.get("sessionUpdate").and_then(Value::as_str),
            Some("config_option_update" | "current_model_update")
        )
        .then_some(update)
    }

    pub(crate) fn observe(&mut self, dispatch: &Dispatch) -> Option<Value> {
        let update = Self::configuration_update(dispatch)?;
        match update.get("sessionUpdate").and_then(Value::as_str) {
            Some("config_option_update") => {
                self.options = Some(
                    self.dialect
                        .options(update.get("configOptions").cloned().unwrap_or(Value::Null)),
                );
                if self.has_invalid_options() {
                    self.invalid_options_revision = self.revision + 1;
                } else {
                    self.options_revision = self.revision + 1;
                }
            }
            // A known implementation extension; never an acknowledgement or a
            // license to change a recorded model by itself.
            Some("current_model_update") if self.legacy_option().is_some() => {
                let model = update
                    .get("currentModelId")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                self.model_update = Some((self.revision + 1, model.clone()));
                self.models.as_mut()?["currentModelId"] =
                    model.map(Value::String).unwrap_or(Value::Null);
            }
            _ => return None,
        }
        self.revision += 1;
        let options = self.options()?;
        self.invalidate_model_if_changed(&options);
        Some(options)
    }

    fn invalidate_model_if_changed(&mut self, options: &Value) {
        if self.applied_model.is_some()
            && self.applied_model.as_deref() != Self::declared_model(options)
        {
            self.applied_model = None;
        }
    }
}

impl ConfigRequest {
    /// Keep this fact for the lifetime of the one pending request, including
    /// when a later observation returns to the original protected values.
    pub(crate) fn observe_choices(&mut self, prior: &ModelGuard, current: &ModelGuard) {
        if !self.legacy && !self.saw_protected_change {
            self.saw_protected_change = current.current_value() != prior.current_value();
        }
    }

    pub(crate) fn send(
        &self,
        cx: &ConnectionTo<Agent>,
        session_id: &str,
        operation: &Operation,
    ) -> impl std::future::Future<Output = Result<Value, String>> + Send + 'static {
        let (request, cx, session_id, operation) = (
            self.clone(),
            cx.clone(),
            session_id.to_owned(),
            operation.clone(),
        );
        async move {
            if request.legacy {
                let message = UntypedMessage::new(
                    "session/set_model",
                    json!({"sessionId":session_id, "modelId":request.value}),
                )
                .map_err(describe_acp_error)?;
                operation
                    .request(&cx, cx.send_request_to(Agent, message))
                    .await
                    .map_err(describe_acp_error)
            } else {
                let message = SetSessionConfigOptionRequest::new(
                    session_id,
                    request.id,
                    parse_config_value(&request.value)?,
                );
                let reply = operation
                    .request(&cx, cx.send_request_to(Agent, message))
                    .await
                    .map_err(describe_acp_error)?;
                serde_json::to_value(reply.config_options).map_err(|_| UNCONFIRMED.into())
            }
        }
    }
}

pub(crate) fn projection(options: Value, modern: bool) -> Value {
    json!({"kind":"configOptions", "options":options, "modern":modern})
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod transport_tests;
