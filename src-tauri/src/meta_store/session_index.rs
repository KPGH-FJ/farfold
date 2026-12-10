use rusqlite::Row;
use serde::Serialize;

use super::{MetaStore, SessionRow, read_session_configuration, read_session_row, sqlite_receipt};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionIndexRow {
    #[serde(flatten)]
    row: SessionRow,
    #[serde(skip_serializing_if = "Option::is_none")]
    configuration_unavailable: Option<bool>,
}

impl MetaStore {
    /// Presentation can still identify a conversation whose saved configuration
    /// cannot be read. Restoring or writing it continues to use the strict row.
    pub(crate) fn list_session_index(&self) -> Result<Vec<SessionIndexRow>, String> {
        self.read_session_rows(read_index_row)
    }

    pub(crate) fn list_session_ids(&self) -> Result<Vec<String>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare("SELECT id FROM sessions")
            .map_err(sqlite_receipt)?;
        let rows = statement
            .query_map([], |row| row.get(0))
            .map_err(sqlite_receipt)?;
        rows.collect::<rusqlite::Result<_>>()
            .map_err(sqlite_receipt)
    }
}

fn read_index_row(row: &Row<'_>) -> rusqlite::Result<SessionIndexRow> {
    let configuration = read_session_configuration(row);
    Ok(SessionIndexRow {
        configuration_unavailable: configuration.is_err().then_some(true),
        row: read_session_row(row, configuration.ok().flatten())?,
    })
}
