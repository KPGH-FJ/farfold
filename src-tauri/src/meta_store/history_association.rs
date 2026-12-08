use super::{MetaStore, SessionRow, sqlite_receipt};

pub(crate) struct HistoryAssociation {
    id: String,
    cwd: String,
    native_session_id: String,
}

impl MetaStore {
    /// Discovery needs only the existing association, even when another
    /// conversation's saved settings cannot be read.
    pub(crate) fn list_history_associations(
        &self,
        agent_id: &str,
    ) -> Result<Vec<HistoryAssociation>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT id, cwd, native_session_id FROM sessions
                 WHERE agent_id = ?1 AND native_session_id IS NOT NULL",
            )
            .map_err(sqlite_receipt)?;
        let rows = statement
            .query_map([agent_id], |row| {
                Ok(HistoryAssociation {
                    id: row.get(0)?,
                    cwd: row.get(1)?,
                    native_session_id: row.get(2)?,
                })
            })
            .map_err(sqlite_receipt)?;
        rows.collect::<rusqlite::Result<_>>()
            .map_err(sqlite_receipt)
    }
}

impl HistoryAssociation {
    pub(crate) fn find<'a>(
        index: &'a [Self],
        native_id: &str,
        cwd: &str,
    ) -> Result<Option<&'a str>, &'static str> {
        let matches = index
            .iter()
            .filter(|row| row.native_session_id == native_id)
            .map(|row| (row.cwd.as_str(), row.id.as_str()));
        unique_history_owner(matches, cwd)
    }
}

/// One saved identity may outlive a change in the folder reported by its Agent.
/// When several owners share the native ID, only the exact folder distinguishes
/// them. The selected row is still read strictly before import or restore.
pub(crate) fn saved_history_row<'a>(
    index: &'a [SessionRow],
    agent_id: &str,
    native_id: &str,
    cwd: &str,
) -> Result<Option<&'a SessionRow>, &'static str> {
    let matches = index
        .iter()
        .filter(|row| {
            row.agent_id == agent_id && row.native_session_id.as_deref() == Some(native_id)
        })
        .map(|row| (row.cwd.as_str(), row));
    unique_history_owner(matches, cwd)
}

fn unique_history_owner<'a, T>(
    matches: impl Iterator<Item = (&'a str, T)>,
    cwd: &str,
) -> Result<Option<T>, &'static str> {
    let mut matches = matches.peekable();
    let Some(first) = matches.next() else {
        return Ok(None);
    };
    if matches.peek().is_none() {
        return Ok(Some(first.1));
    }
    let mut exact = std::iter::once(first)
        .chain(matches)
        .filter(|(folder, _)| *folder == cwd);
    match (exact.next(), exact.next()) {
        (Some((_, row)), None) => Ok(Some(row)),
        _ => Err("有多个已加入的对话使用同一标识，请核对原文件夹。"),
    }
}
