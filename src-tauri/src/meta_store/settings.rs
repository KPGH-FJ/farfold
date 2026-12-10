use rusqlite::params;

use super::{MetaStore, mcp_pending, sqlite_receipt};

impl MetaStore {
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
        let mut statement = connection
            .prepare("SELECT value FROM settings WHERE key = ?1")
            .map_err(sqlite_receipt)?;
        let mut rows = statement
            .query_map(params![key], |row| row.get::<_, String>(0))
            .map_err(sqlite_receipt)?;
        let value = match rows.next() {
            None => Ok(None),
            Some(Err(error)) => Err(sqlite_receipt(error)),
            Some(Ok(raw)) => serde_json::from_str(&raw)
                .map(Some)
                .map_err(|error| format!("setting {key} is not JSON: {error}")),
        }?;
        decide(value)
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> Result<(), String> {
        if key.starts_with(mcp_pending::PREFIX) {
            return Err("请通过工具变更核对入口更新此记录".into());
        }
        let connection = self.lock()?;
        self.ensure_worktree_write_available()?;
        connection
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value.to_string()],
            )
            .map_err(sqlite_receipt)?;
        Ok(())
    }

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
