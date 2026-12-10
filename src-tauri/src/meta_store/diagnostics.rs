use super::MetaStore;
use crate::storage_recovery::sqlite_receipt;

pub(crate) struct DiagnosticAgent {
    pub(crate) source: String,
    pub(crate) configured: bool,
    pub(crate) has_handshake: bool,
}

impl MetaStore {
    pub(crate) fn diagnostic_agents(&self) -> Result<Vec<DiagnosticAgent>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT source, command != '', COALESCE(json_valid(handshake), 0)
                 FROM agents ORDER BY name, id",
            )
            .map_err(sqlite_receipt)?;
        let rows = statement
            .query_map([], |row| {
                Ok(DiagnosticAgent {
                    source: row.get(0)?,
                    configured: row.get(1)?,
                    has_handshake: row.get(2)?,
                })
            })
            .map_err(sqlite_receipt)?;
        rows.collect::<rusqlite::Result<_>>()
            .map_err(sqlite_receipt)
    }

    pub(crate) fn diagnostic_session_counts(&self) -> Result<(i64, i64), String> {
        self.lock()?
            .query_row(
                "SELECT COUNT(*), COUNT(CASE WHEN archived != 0 THEN 1 END) FROM sessions",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(sqlite_receipt)
    }
}
