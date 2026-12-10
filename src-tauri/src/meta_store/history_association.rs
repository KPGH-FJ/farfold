use super::{MetaStore, SessionRow, decode_saved_json, sqlite_receipt};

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

    /// A restore guard only needs the settings of other folders that claim
    /// this exact Agent conversation. Unreadable matching records still fail.
    pub(crate) fn history_settings_in_other_folders(
        &self,
        agent_id: &str,
        native_id: &str,
        cwd: &str,
    ) -> Result<Vec<Option<serde_json::Value>>, String> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT config_options FROM sessions
                 WHERE agent_id = ?1 AND native_session_id = ?2 AND cwd != ?3",
            )
            .map_err(sqlite_receipt)?;
        let rows = statement
            .query_map([agent_id, native_id, cwd], |row| {
                row.get::<_, Option<String>>(0)?
                    .map(|raw| decode_saved_json(&raw, 0))
                    .transpose()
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

#[cfg(test)]
mod scope_tests {
    use super::*;

    #[test]
    fn restore_checks_only_other_folders_of_the_same_agent_and_native_id() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("owned.sqlite3");
        let store = MetaStore::open(&path).unwrap();
        let fixture = rusqlite::Connection::open(&path).unwrap();
        fixture.execute_batch(
            r#"INSERT INTO sessions (id, agent_id, cwd, native_session_id, config_options, created_at, updated_at)
            VALUES ('selected', 'owner', '/owned/selected', 'same', 'invalid selected', 1, 1),
                   ('other-agent', 'foreign', '/owned/alias', 'same', 'invalid foreign', 1, 1),
                   ('other-native', 'owner', '/owned/alias', 'different', 'invalid unrelated', 1, 1),
                   ('other-folder', 'owner', '/owned/alias', 'same', '{"source":"owned"}', 1, 1);"#,
        ).unwrap();
        assert_eq!(
            store
                .history_settings_in_other_folders("owner", "same", "/owned/selected")
                .unwrap(),
            vec![Some(serde_json::json!({"source":"owned"}))]
        );
        assert!(store.get_session("selected").is_err());
        fixture.execute(
            "UPDATE sessions SET config_options = 'invalid matching source' WHERE id = 'other-folder'",
            [],
        ).unwrap();
        assert!(
            store
                .history_settings_in_other_folders("owner", "same", "/owned/selected")
                .is_err()
        );
    }
}
