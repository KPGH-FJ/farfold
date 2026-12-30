use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;
use std::sync::{Arc, Weak, atomic::AtomicU64};

use super::{AgentRow, MetaStore, mcp_pending, row_to_agent, sqlite_receipt};

pub(super) fn resource_agent(
    connection: &Connection,
    id: &str,
) -> Result<(Option<AgentRow>, Option<Value>), String> {
    let row = connection
        .query_row(
            "SELECT id, name, source, command, args, env, version, handshake,
                 created_at, updated_at FROM agents WHERE id = ?1",
            [id],
            row_to_agent,
        )
        .optional()
        .map_err(sqlite_receipt)?;
    let sdk = setting(connection, &format!("conversation.sdkInstallation.v1:{id}"))?;
    Ok((row, sdk))
}

pub(super) fn setting(connection: &Connection, key: &str) -> Result<Option<Value>, String> {
    connection
        .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
            row.get::<_, String>(0)
        })
        .optional()
        .map_err(sqlite_receipt)?
        .map(|raw| {
            serde_json::from_str(&raw)
                .map_err(|error| format!("setting {key} is not JSON: {error}"))
        })
        .transpose()
}

fn save(connection: &Connection, key: &str, value: &Value) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value.to_string()],
        )
        .map_err(sqlite_receipt)?;
    Ok(())
}

impl MetaStore {
    // Never expose vault references or accept a renderer-supplied grant as a
    // settings document. The dedicated commands return only their own public view.
    pub(crate) fn public_preference(key: &str) -> Result<(), String> {
        if key == crate::credentials::SETTING
            || key.starts_with("compute.")
            || key.starts_with("codexAppServer.owner:")
        {
            return Err("请在账号与服务中查看或修改此设置".into());
        }
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<serde_json::Value>, String> {
        self.with_setting(key, Ok)
    }

    /// Permit a short, synchronous decision against the exact visible setting.
    pub(crate) fn with_setting<T>(
        &self,
        key: &str,
        decide: impl FnOnce(Option<serde_json::Value>) -> Result<T, String>,
    ) -> Result<T, String> {
        let connection = self.lock()?;
        decide(setting(&connection, key)?)
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> Result<(), String> {
        if key.starts_with(mcp_pending::PREFIX) {
            return Err("请通过工具变更核对入口更新此记录".into());
        }
        if key.starts_with("compute.") {
            return Err("请在账号与服务中修改此设置".into());
        }
        let connection = self.lock()?;
        self.ensure_worktree_write_available()?;
        save(&connection, key, value)
    }

    // Reopening a store cannot carry over an in-memory entitlement or budget.
    pub(crate) fn resource_lifetime(&self) -> Weak<AtomicU64> {
        Arc::downgrade(&self.maintenance)
    }

    /// A single linearization point for source edits, policy changes and
    /// prompt escrow. The callback must not re-enter storage or do any I/O.
    pub(crate) fn with_resource_settings<T>(
        &self,
        agent: Option<&str>,
        decide: impl FnOnce(
            Option<AgentRow>,
            Option<Value>,
            Option<Value>,
            Option<Value>,
        ) -> Result<(T, Option<Value>), String>,
    ) -> Result<T, String> {
        let connection = self.lock()?;
        let (row, sdk) = match agent {
            Some(id) => resource_agent(&connection, id)?,
            None => (None, None),
        };
        let (result, update) = decide(
            row,
            sdk,
            setting(&connection, crate::credentials::SETTING)?,
            setting(&connection, Self::RESOURCE_POLICY)?,
        )?;
        if let Some(value) = update {
            self.ensure_worktree_write_available()?;
            save(&connection, Self::RESOURCE_POLICY, &value)?;
        }
        Ok(result)
    }

    pub(crate) const RESOURCE_POLICY: &'static str = "compute.policy.v1";

    pub fn list_settings(&self) -> Result<Vec<(String, serde_json::Value)>, String> {
        self.read_settings("SELECT key, value FROM settings ORDER BY key")
    }

    pub(crate) fn list_legacy_work_settings(
        &self,
    ) -> Result<Vec<(String, serde_json::Value)>, String> {
        self.read_settings(
            "SELECT key, value FROM settings WHERE key GLOB 'agent.*.work' ORDER BY key",
        )
    }

    fn read_settings(&self, query: &str) -> Result<Vec<(String, serde_json::Value)>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(query)
            .map_err(|error| format!("cannot list settings: {error}"))?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|error| format!("cannot list settings: {error}"))?;
        let mut settings = Vec::new();
        for row in rows {
            let (key, raw) = row.map_err(|error| format!("cannot list settings: {error}"))?;
            let value = serde_json::from_str(&raw)
                .map_err(|error| format!("setting {key} is not JSON: {error}"))?;
            settings.push((key, value));
        }
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::MetaStore;
    use serde_json::json;

    #[test]
    fn public_preferences_exclude_vault_resource_and_verified_conversation_documents() {
        for key in [
            "credentials.v1",
            "compute.policy.v1",
            "compute.future",
            "codexAppServer.owner:existing",
        ] {
            assert!(MetaStore::public_preference(key).is_err());
        }
        for key in ["unsentWork.v1", "conversationReadState.v1", "agentSetup.v1"] {
            assert!(crate::auth::settings_write_awaited_on_exit(key));
            assert!(MetaStore::public_preference(key).is_ok());
        }
        assert!(MetaStore::public_preference("agentWorkPolicy.v1").is_ok());
    }

    #[test]
    fn compute_permissions_require_dedicated_commands() {
        let root = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&root.path().join("settings.db")).unwrap();
        let forged = json!({"automatic":true});
        assert!(store.set_setting("compute.policy.v1", &forged).is_err());
        assert!(store.get_setting("compute.policy.v1").unwrap().is_none());
        store.set_setting("agentSetup.v1", &json!({})).unwrap();
        assert_eq!(store.get_setting("agentSetup.v1").unwrap(), Some(json!({})));
    }
}
