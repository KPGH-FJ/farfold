use super::MetaStore;
#[cfg(any(target_os = "macos", test))]
use super::SessionRow;
#[cfg(any(target_os = "macos", test))]
use rusqlite::TransactionBehavior;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, PartialEq, Eq, Serialize)]
pub(crate) struct Owner {
    pub model: String,
    pub effort: String,
    pub account_digest: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub workspace_write: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub read_only_work: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_text: Option<FirstText>,
}

#[derive(Clone, Deserialize, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub(crate) enum FirstText {
    Pending { attempt: String },
    Completed { turn_id: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WorkScope {
    WorkspaceWrite,
    ReadOnly,
}

impl Owner {
    // Legacy records without either flag are checks, never working sessions.
    pub(crate) fn work_scope(&self) -> Option<WorkScope> {
        match (self.workspace_write, self.read_only_work) {
            (true, false) => Some(WorkScope::WorkspaceWrite),
            (false, true) => Some(WorkScope::ReadOnly),
            _ => None,
        }
    }

    fn valid(&self) -> bool {
        (!self.workspace_write && !self.read_only_work)
            || (self.work_scope().is_some() && self.first_text.is_none())
    }

    fn read(encoded: &str) -> Result<Self, String> {
        serde_json::from_str::<Self>(encoded)
            .ok()
            .filter(Self::valid)
            .ok_or_else(|| "无法确认对话来源".into())
    }
}

#[test]
fn restored_work_scope_never_promotes_legacy_checks_or_conflicting_records() {
    let mut saved =
        serde_json::json!({"model":"chosen","effort":"high","account_digest":"fixture"});
    let parse = |saved: &serde_json::Value| Owner::read(&saved.to_string());
    assert_eq!(parse(&saved).unwrap().work_scope(), None);
    saved["workspace_write"] = true.into();
    assert_eq!(
        parse(&saved).unwrap().work_scope(),
        Some(WorkScope::WorkspaceWrite)
    );
    saved["read_only_work"] = true.into();
    assert!(parse(&saved).is_err());
    saved["workspace_write"] = false.into();
    let owner = parse(&saved).unwrap();
    assert_eq!(owner.work_scope(), Some(WorkScope::ReadOnly));
    assert_eq!(serde_json::to_value(owner).unwrap()["read_only_work"], true);
    saved["first_text"] = serde_json::json!({"state":"pending","attempt":"fixture"});
    assert!(parse(&saved).is_err());
}

fn key(index_id: &str) -> String {
    format!("codexAppServer.owner:{index_id}")
}

fn require_unambiguous_source(db: &rusqlite::Connection, index_id: &str) -> Result<(), String> {
    let Some(old) = super::session_identity::legacy_candidate(index_id) else {
        return Ok(());
    };
    let old_source: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM settings WHERE key=?1)",
            [key(&old)],
            |row| row.get(0),
        )
        .map_err(|_| "无法确认对话来源")?;
    if old_source {
        return Err("无法确认旧对话的来源，原记录已保留".into());
    }
    Ok(())
}

impl MetaStore {
    #[cfg(any(target_os = "macos", test))]
    pub(crate) fn has_codex_app_server_session(&self, agent_id: &str) -> Result<bool, String> {
        self.lock()?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sessions JOIN settings
                 ON settings.key='codexAppServer.owner:' || sessions.id WHERE sessions.agent_id=?1)",
                [agent_id],
                |row| row.get(0),
            )
            .map_err(|_| "无法确认对话来源".into())
    }

    #[cfg(any(target_os = "macos", test))]
    pub(crate) fn update_codex_first_text(
        &self,
        index_id: &str,
        expected: &Owner,
        next: Option<FirstText>,
    ) -> Result<Owner, String> {
        let failure = "无法保存发送状态，请检查原对话";
        let mut connection = self.lock()?;
        let txn = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| failure)?;
        let key = key(index_id);
        let stored: String = txn
            .query_row(
                "SELECT settings.value FROM settings JOIN sessions ON sessions.id=?1 WHERE settings.key=?2",
                params![index_id, key],
                |row| row.get(0),
            )
            .map_err(|_| failure)?;
        let mut actual = Owner::read(&stored)?;
        if &actual != expected || actual.work_scope().is_some() {
            return Err("发送状态已改变，请查看原对话".into());
        }
        actual.first_text = next;
        let encoded = serde_json::to_string(&actual).map_err(|_| failure)?;
        let changed = txn
            .execute(
                "UPDATE settings SET value=?1 WHERE key=?2 AND value=?3",
                params![encoded, key, stored],
            )
            .map_err(|_| failure)?;
        if changed != 1 {
            return Err(failure.into());
        }
        txn.commit().map_err(|_| failure.to_string())?;
        Ok(actual)
    }

    pub(crate) fn codex_app_server_owner_for(
        &self,
        agent_id: &str,
        native_id: &str,
        cwd: &str,
    ) -> Result<Option<Owner>, String> {
        let db = self.lock()?;
        let failure = "无法确认对话来源";
        let mut statement = db
            .prepare(
                "SELECT sessions.cwd, settings.value FROM sessions JOIN settings
               ON settings.key='codexAppServer.owner:' || sessions.id
             WHERE sessions.agent_id=?1 AND sessions.native_session_id=?2 LIMIT 2",
            )
            .map_err(|_| failure)?;
        let mut matches = statement
            .query(params![agent_id, native_id])
            .map_err(|_| failure)?;
        let Some(found) = matches.next().map_err(|_| failure)? else {
            require_unambiguous_source(&db, &MetaStore::dismissed_id(agent_id, cwd, native_id))?;
            return Ok(None);
        };
        let directory: String = found.get(0).map_err(|_| failure)?;
        let owner: String = found.get(1).map_err(|_| failure)?;
        if directory != cwd || matches.next().map_err(|_| failure)?.is_some() {
            return Err(failure.into());
        }
        Owner::read(&owner).map(Some)
    }

    pub(crate) fn codex_app_server_owner(&self, index_id: &str) -> Result<Option<Owner>, String> {
        let db = self.lock()?;
        let owner: Option<String> = db
            .query_row(
                "SELECT value FROM settings WHERE key=?1",
                [key(index_id)],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| "无法确认对话来源")?;
        if owner.is_none() {
            require_unambiguous_source(&db, index_id)?;
        }
        owner.as_deref().map(Owner::read).transpose()
    }

    #[cfg(any(target_os = "macos", test))]
    pub(crate) fn insert_codex_app_server_session(
        &self,
        row: &SessionRow,
        owner: &Owner,
    ) -> Result<(), String> {
        let failure = "未能保存已创建的对话，请检查对话记录";
        if !owner.valid() {
            return Err(failure.into());
        }
        let owner = serde_json::to_string(owner).map_err(|_| failure)?;
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| failure)?;
        let inserted = transaction
            .execute(
                "INSERT INTO sessions (id,agent_id,cwd,native_session_id,title,config_options,pinned,archived,created_at,updated_at)
                 SELECT ?1,?2,?3,?4,?5,?6,0,0,?7,?7
                 WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE agent_id=?2 AND native_session_id=?4)
                   AND NOT EXISTS (SELECT 1 FROM dismissed_sessions WHERE id=?1)",
                params![row.id,row.agent_id,row.cwd,row.native_session_id,row.title,
                    row.config_options.as_ref().map(serde_json::Value::to_string),row.created_at],
            )
            .map_err(|_| failure)?;
        if inserted != 1 {
            return Err("已存在同一段对话，请从对话列表打开".into());
        }
        transaction
            .execute(
                "INSERT INTO settings (key,value) VALUES (?1,?2)",
                params![key(&row.id), owner],
            )
            .map_err(|_| failure)?;
        transaction.commit().map_err(|_| failure.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_dedicated_codex_session_does_not_replace_an_acp_session_or_change_folder() {
        let directory = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&directory.path().join("test.sqlite3")).unwrap();
        let mut row = SessionRow {
            id: "codex:/work:native".into(),
            agent_id: "codex".into(),
            cwd: "/work".into(),
            native_session_id: Some("native".into()),
            title: Some("Untitled".into()),
            config_options: Some(json!({"model":"selected"})),
            pinned: false,
            archived: false,
            created_at: 1,
            updated_at: 1,
        };
        let owner = Owner {
            model: "selected".into(),
            effort: "high".into(),
            account_digest: "synthetic".into(),
            workspace_write: false,
            read_only_work: false,
            first_text: None,
        };
        store.upsert_session(&row).unwrap();
        assert!(!store.has_codex_app_server_session("codex").unwrap());
        assert!(
            store
                .codex_app_server_owner_for("codex", "native", "/work")
                .unwrap()
                .is_none()
        );
        assert!(store.insert_codex_app_server_session(&row, &owner).is_err());
        assert_eq!(store.get_session(&row.id).unwrap(), Some(row.clone()));
        row.id = "codex:/work:owned".into();
        row.native_session_id = Some("owned".into());
        store.insert_codex_app_server_session(&row, &owner).unwrap();
        assert!(store.has_codex_app_server_session("codex").unwrap());
        assert!(!store.has_codex_app_server_session("copilot").unwrap());
        assert_eq!(store.get_session(&row.id).unwrap(), Some(row));
        assert!(
            store
                .codex_app_server_owner_for("codex", "owned", "/incorrect")
                .is_err()
        );
        assert!(
            store
                .codex_app_server_owner_for("copilot", "owned", "/work")
                .unwrap()
                .is_none()
        );
        assert_eq!(
            store
                .codex_app_server_owner_for("codex", "owned", "/work")
                .unwrap()
                .unwrap()
                .model,
            "selected"
        );
        let index = "codex:/work:owned";
        let claimed = store
            .update_codex_first_text(
                index,
                &owner,
                Some(FirstText::Pending {
                    attempt: "one".into(),
                }),
            )
            .unwrap();
        assert!(store.update_codex_first_text(index, &owner, None).is_err());
        let done = store
            .update_codex_first_text(
                index,
                &claimed,
                Some(FirstText::Completed {
                    turn_id: "vendor-turn".into(),
                }),
            )
            .unwrap();
        assert!(matches!(done.first_text, Some(FirstText::Completed { .. })));
        assert!(
            store
                .update_codex_first_text(index, &claimed, None)
                .is_err()
        );
    }
}
