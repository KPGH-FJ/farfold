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

#[cfg(any(target_os = "macos", test))]
pub(crate) enum FirstTextChange<'a> {
    Claim {
        attempt: String,
        access: &'a crate::compute::resources::Existing,
    },
    Complete {
        turn_id: String,
    },
    Unsent,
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
        change: FirstTextChange<'_>,
    ) -> Result<Owner, String> {
        let failure = "无法保存发送状态，请检查原对话";
        let mut connection = self.lock()?;
        let txn = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| failure)?;
        let key = key(index_id);
        let (stored,agent,cwd): (String,String,String) = txn
            .query_row(
                "SELECT settings.value, sessions.agent_id, sessions.cwd FROM settings JOIN sessions ON sessions.id=?1 WHERE settings.key=?2",
                params![index_id, key],
                |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)),
            )
            .map_err(|_| failure)?;
        let mut actual = Owner::read(&stored)?;
        if &actual != expected || actual.work_scope().is_some() {
            return Err("发送状态已改变，请查看原对话".into());
        }
        // Keep pending and the last authorization check in one transaction.
        // A later withdrawal must not destroy a receipt for a previous offer.
        actual.first_text = match (&actual.first_text, change) {
            (None, FirstTextChange::Claim { attempt, access }) if !attempt.is_empty() => {
                let (row, sdk) = super::settings::resource_agent(&txn, &agent)?;
                let policy = super::settings::setting(&txn, Self::RESOURCE_POLICY)?;
                access.check_unpooled(
                    &row.ok_or(failure)?,
                    sdk,
                    std::path::Path::new(&cwd),
                    policy,
                )?;
                Some(FirstText::Pending { attempt })
            }
            (Some(FirstText::Pending { .. }), FirstTextChange::Complete { turn_id })
                if !turn_id.is_empty() =>
            {
                Some(FirstText::Completed { turn_id })
            }
            (Some(FirstText::Pending { .. }), FirstTextChange::Unsent) => None,
            _ => return Err(failure.into()),
        };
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
        let f = crate::compute::resources::tests::Fixture::new();
        let store = &f.store;
        let cwd = f.cwd.to_str().unwrap();
        let mut row = SessionRow {
            id: "codex:/work:native".into(),
            agent_id: "codex".into(),
            cwd: cwd.into(),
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
                .codex_app_server_owner_for("codex", "native", cwd)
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
                .codex_app_server_owner_for("copilot", "owned", cwd)
                .unwrap()
                .is_none()
        );
        assert_eq!(
            store
                .codex_app_server_owner_for("codex", "owned", cwd)
                .unwrap()
                .unwrap()
                .model,
            "selected"
        );
        let index = "codex:/work:owned";
        let access =
            crate::compute::resources::existing(store, &f.row("codex"), &f.cwd, false).unwrap();
        let claimed = store
            .update_codex_first_text(
                index,
                &owner,
                FirstTextChange::Claim {
                    attempt: "one".into(),
                    access: &access,
                },
            )
            .unwrap();
        assert!(
            store
                .update_codex_first_text(index, &owner, FirstTextChange::Unsent)
                .is_err()
        );
        let done = store
            .update_codex_first_text(
                index,
                &claimed,
                FirstTextChange::Complete {
                    turn_id: "vendor-turn".into(),
                },
            )
            .unwrap();
        assert!(matches!(done.first_text, Some(FirstText::Completed { .. })));
        assert!(
            store
                .update_codex_first_text(index, &claimed, FirstTextChange::Unsent)
                .is_err()
        );
    }

    #[test]
    fn first_text_cannot_claim_delivery_after_revocation_or_borrow_another_folder() {
        use crate::compute::{
            policy::Rule,
            resources::{self, tests::Fixture},
        };
        let f = Fixture::new();
        let row = SessionRow {
            id: "official".into(),
            agent_id: "codex".into(),
            cwd: f.cwd.to_string_lossy().into_owned(),
            native_session_id: Some("original".into()),
            title: None,
            config_options: None,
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
        let store = &f.store;
        store.insert_codex_app_server_session(&row, &owner).unwrap();
        let agent = f.row("codex");
        let previous = resources::existing(store, &agent, &f.cwd, false).unwrap();
        let claim = |access: &resources::Existing| {
            store.update_codex_first_text(
                &row.id,
                &owner,
                FirstTextChange::Claim {
                    access,
                    attempt: "new".into(),
                },
            )
        };
        f.scope(&f.cwd, Rule::Allow, Rule::Deny);
        assert!(claim(&previous).is_err());
        f.scope(&f.cwd, Rule::Allow, Rule::Allow);
        assert!(claim(&previous).is_err());
        assert!(
            claim(&resources::existing(store, &agent, &f.cwd.join("child"), false).unwrap())
                .is_err()
        );
        assert!(
            store
                .codex_app_server_owner(&row.id)
                .unwrap()
                .unwrap()
                .first_text
                .is_none()
        );
        let current = resources::existing(store, &agent, &f.cwd, false).unwrap();
        let pending = claim(&current).unwrap();
        assert!(claim(&current).is_err());
        f.scope(&f.cwd, Rule::Deny, Rule::Deny);
        let done = store
            .update_codex_first_text(
                &row.id,
                &pending,
                FirstTextChange::Complete {
                    turn_id: "original-receipt".into(),
                },
            )
            .unwrap();
        assert!(matches!(done.first_text, Some(FirstText::Completed { .. })));
    }
}
