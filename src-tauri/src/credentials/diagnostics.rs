use super::{
    Keychain, MUTATION, MetaStore, SaveInput, Vault, credential_revision, read, service_revision,
    validate_api_type, validate_endpoint, validate_models, validate_secret,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ApiSource {
    Saved {
        id: String,
        revision: String,
    },
    Draft {
        input: SaveInput,
        revision: Option<String>,
    },
}

// Test requests may read a credential without selecting an Agent or granting it access.
pub(crate) struct ApiConfiguration {
    pub endpoint: String,
    pub api_type: String,
    pub secret: String,
    /// Only a credential resolved from the vault can identify a saved service.
    /// Neither a draft ID nor a key pasted into the editor establishes that.
    pub saved: Option<(String, String)>,
}

impl ApiSource {
    pub(crate) fn configuration(&self, store: &MetaStore) -> Result<ApiConfiguration, String> {
        let _lock = MUTATION.lock().map_err(|_| "API 配置暂时不可用")?;
        self.configuration_with(store, &Keychain)
    }

    pub(super) fn configuration_with(
        &self,
        store: &MetaStore,
        vault: &dyn Vault,
    ) -> Result<ApiConfiguration, String> {
        let (id, revision, draft) = match self {
            Self::Saved { id, revision } => (Some(id.as_str()), Some(revision.as_str()), None),
            Self::Draft { input, revision } => {
                (input.id.as_deref(), revision.as_deref(), Some(input))
            }
        };
        let pool = read(store)?;
        let item = id
            .map(|id| {
                pool.iter()
                    .find(|c| c.id == id && !c.deleting)
                    .ok_or("此 API 配置已移除")
            })
            .transpose()?;
        let (endpoint, api_type, provided_key) = match draft {
            Some(draft) => (
                validate_endpoint(&draft.endpoint)?,
                draft.api_type.clone(),
                draft.key.as_str(),
            ),
            None => {
                let item = item.ok_or("请选择 API 配置")?;
                (
                    validate_endpoint(&item.endpoint)?,
                    item.api_type.clone(),
                    "",
                )
            }
        };
        validate_api_type(&api_type)?;
        let (secret, saved) = if provided_key.is_empty() {
            let item = item.ok_or("请输入 API Key")?;
            if validate_endpoint(&item.endpoint)? != endpoint || item.api_type != api_type {
                return Err("服务地址或接口已改变，请重新输入 API Key".into());
            }
            if revision != Some(credential_revision(item).as_str()) {
                return Err("此服务的配置已改变，请重新打开测试并核对后再试".into());
            }
            let secret = vault
                .get(&item.secret_ref)
                .ok_or("无法读取 API Key，请检查系统钥匙串后重试")?;
            // Launch normalizes legacy duplicates and whitespace in model
            // lists. An incomplete legacy entry has no dispatchable service.
            let saved = validate_models(&item.models, true).ok().map(|models| {
                let revision = service_revision(&endpoint, &api_type, &models, &item.secret_ref);
                (item.id.clone(), revision)
            });
            (secret, saved)
        } else {
            (provided_key.to_string(), None)
        };
        validate_secret(&secret)?;
        Ok(ApiConfiguration {
            endpoint,
            api_type,
            secret,
            saved,
        })
    }
}
