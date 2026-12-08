//! The session index, browser actions, and persisted drafts share these keys.
use rusqlite::{Connection, TransactionBehavior, params};

fn legacy_agent(agent: &str) -> bool {
    if let Some(slug) = agent.strip_prefix("registry:") {
        return !slug.is_empty()
            && slug
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    }
    agent != "registry" && !agent.contains(':')
}

fn legacy_directory(cwd: &str) -> bool {
    let path = cwd.strip_prefix(r"\\?\").unwrap_or(cwd);
    match path.as_bytes() {
        [drive, b':', b'/' | b'\\', rest @ ..] if drive.is_ascii_alphabetic() => {
            !rest.contains(&b':')
        }
        _ => !cwd.contains(':'),
    }
}

pub(super) fn legacy_key(agent: &str, cwd: &str, native: &str) -> String {
    format!("{agent}:{cwd}:{native}")
}

pub(crate) fn key(agent: &str, cwd: &str, native: &str) -> String {
    if legacy_agent(agent) && legacy_directory(cwd) && !native.contains(':') {
        return legacy_key(agent, cwd, native);
    }
    // Existing composite keys contain colons; the escaped representation never does.
    let escape = |part: &str| {
        part.replace('%', "%25")
            .replace('|', "%7C")
            .replace(':', "%3A")
    };
    format!("v2.{}|{}|{}", escape(agent), escape(cwd), escape(native))
}

/// Candidate key for unresolved old work. It is a blocker only, never an owner.
pub(super) fn legacy_candidate(current: &str) -> Option<String> {
    let (agent, cwd, native) = decode_key(current)?;
    Some(legacy_key(&agent, &cwd, &native))
}

fn decode_key(current: &str) -> Option<(String, String, String)> {
    let encoded = current.strip_prefix("v2.")?;
    let mut parts = encoded.split('|').map(|part| {
        part.replace("%3A", ":")
            .replace("%7C", "|")
            .replace("%25", "%")
    });
    let (agent, cwd, native) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || key(&agent, &cwd, &native) != current {
        return None;
    }
    Some((agent, cwd, native))
}

/// An existing native ID may be reported again from a different work folder.
/// An old joined dismissal is only evidence of a possible collision.
pub(super) fn possible_dismissal(
    connection: &Connection,
    row_id: &str,
    agent: &str,
    native: &str,
) -> rusqlite::Result<bool> {
    let prefix = format!("{agent}:");
    let suffix = format!(":{native}");
    let mut select = connection.prepare(
        "SELECT id FROM dismissed_sessions
         WHERE id=?1 OR (substr(id,1,length(?2))=?2 AND substr(id,-length(?3))=?3)
            OR substr(id,1,3)='v2.'",
    )?;
    let mut ids = select.query(params![row_id, prefix, suffix])?;
    while let Some(row) = ids.next()? {
        let id: String = row.get(0)?;
        if id == row_id
            || (id.starts_with(&prefix) && id.ends_with(&suffix))
            || decode_key(&id)
                .is_some_and(|(owner, _, original)| owner == agent && original == native)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(super) fn migrate(connection: &mut Connection) -> rusqlite::Result<()> {
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let candidates = {
        let mut select = transaction.prepare(
            "SELECT id,agent_id,cwd,native_session_id,created_at FROM sessions
             WHERE id=agent_id||':'||cwd||':'||native_session_id
               AND (instr(agent_id, ':')>0 OR instr(cwd, ':')>0
                    OR instr(native_session_id, ':')>0 OR agent_id='registry')",
        )?;
        select
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, i64>(4)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?
    };
    for (old, agent, cwd, native, created) in candidates {
        let next = key(&agent, &cwd, &native);
        if next == old {
            continue;
        }
        transaction.execute("UPDATE sessions SET id=?1 WHERE id=?2", params![next, old])?;
        // These records already verify the saved creation time against the index.
        // Content with only the old joined id has no independent ownership proof.
        for (source, target) in [
            (
                super::mcp_pending::key(&old),
                super::mcp_pending::key(&next),
            ),
            (
                super::remembered_pages::key(&old),
                super::remembered_pages::key(&next),
            ),
        ] {
            transaction.execute(
                "UPDATE settings SET key=?1 WHERE key=?2
                   AND CASE WHEN json_valid(value) THEN json_extract(value,'$.createdAt') = ?3 END",
                params![target, source, created],
            )?;
        }
    }
    transaction.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meta_store::MetaStore;
    use serde_json::json;

    #[test]
    fn legacy_identity_migration_preserves_ownership_and_unresolved_content() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("meta.db");
        let agent = "registry:goose";
        let old = legacy_key(agent, "/work:copy", "a");
        assert_eq!(old, legacy_key(agent, "/work", "copy:a"));
        let canonical = key(agent, "/work:copy", "a");
        let sibling = key(agent, "/work", "copy:a");
        let safe = legacy_key(agent, "/other", "ready");
        assert_eq!(canonical, "v2.registry%3Agoose|/work%3Acopy|a");
        assert_eq!(sibling, "v2.registry%3Agoose|/work|copy%3Aa");
        assert_eq!(legacy_candidate(&canonical), Some(old.clone()));
        assert_eq!(legacy_candidate(&sibling), Some(old.clone()));
        assert_eq!(key(agent, "/other", "ready"), safe);
        assert_eq!(legacy_candidate(&safe), None);
        assert_eq!(
            key(agent, r"\\?\C:\work", "a"),
            r"registry:goose:\\?\C:\work:a"
        );
        assert_eq!(key("agent", "/%|中", "id:a"), "v2.agent|/%25%7C中|id%3Aa");

        let snapshot = json!({
            "version": 1,
            "composers": {format!("session:{old}"): {"text":"kept", "attachments": []}},
            "feedback": {},
            "queues": {&old: {
                "blocks": [[{"type":"text", "text":"first"}], [{"type":"text", "text":"second"}]],
                "uncertainIndex": null,
                "outcomeUnknown": true
            }},
        });
        let store = MetaStore::open(&path).unwrap();
        store.lock().unwrap().execute(
            "INSERT INTO sessions (id,agent_id,cwd,native_session_id,title,config_options,pinned,archived,created_at,updated_at)
             VALUES (?1,?2,'/work:copy','a','original','{}',1,1,12,34)",
            params![old, agent],
        ).unwrap();
        store
            .import_session(agent, "/other", "ready", None)
            .unwrap();
        store.set_setting("unsentWork.v1", &snapshot).unwrap();
        store.dismiss_session(&old).unwrap();
        store
            .set_setting(
                &super::super::remembered_pages::key(&old),
                &json!({"createdAt":12}),
            )
            .unwrap();
        drop(store);

        let store = MetaStore::open(&path).unwrap();
        assert!(store.get_session(&old).unwrap().is_none());
        let row = store.get_session(&canonical).unwrap().unwrap();
        assert!(store.get_session(&safe).unwrap().is_some());
        assert_eq!(
            (
                row.agent_id.as_str(),
                row.cwd.as_str(),
                row.native_session_id.as_deref()
            ),
            (agent, "/work:copy", Some("a"))
        );
        assert_eq!(row.title.as_deref(), Some("original"));
        assert!(row.pinned && row.archived);
        assert_eq!(store.get_setting("unsentWork.v1").unwrap(), Some(snapshot));
        assert_eq!(store.list_dismissed().unwrap(), [old.clone()].into());
        assert!(
            store
                .get_setting(&super::super::remembered_pages::key(&old))
                .unwrap()
                .is_none()
        );
        assert!(
            store
                .get_setting(&super::super::remembered_pages::key(&canonical))
                .unwrap()
                .is_some()
        );
        assert!(store.require_delete_ready(&canonical).is_err());
        assert!(store.require_delete_ready(&sibling).is_err());
        assert!(
            store
                .history_has_possible_send(agent, "/work:copy", "a")
                .unwrap()
        );
        assert!(
            store
                .history_has_possible_send(agent, "/work", "copy:a")
                .unwrap()
        );
        assert!(
            store
                .history_has_possible_send(agent, "/alternate", "a")
                .unwrap()
        );

        let added = store
            .import_session(agent, "/work", "copy:a", Some("sibling"))
            .unwrap();
        assert_eq!(added.id, sibling);
        assert_eq!(store.get_session(&canonical).unwrap(), Some(row));
        assert_eq!(store.list_dismissed().unwrap(), [old].into());
        drop(store);
        assert_eq!(
            MetaStore::open(&path)
                .unwrap()
                .list_sessions()
                .unwrap()
                .len(),
            3
        );
    }

    #[test]
    fn legacy_owners_with_no_independent_identity_are_only_blockers() {
        let dir = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&dir.path().join("meta.db")).unwrap();
        let agent = "registry:codex";
        let old = legacy_key(agent, "/work:a", "b");
        let owner_key = format!("codexAppServer.owner:{old}");
        let owner = json!({"model":"old", "effort":"high", "account_digest":"fixture"});
        store.set_setting(&owner_key, &owner).unwrap();
        let pending_key = super::super::mcp_pending::key(&old);
        let pending = json!({"createdAt":12});
        // Seed a legacy row in this disposable database. The current settings
        // command deliberately refuses to write MCP change receipts directly.
        store
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)",
                params![pending_key, pending.to_string()],
            )
            .unwrap();

        for (cwd, native) in [("/work:a", "b"), ("/work", "a:b")] {
            let index_id = key(agent, cwd, native);
            assert!(
                store
                    .codex_app_server_owner_for(agent, native, cwd)
                    .is_err()
            );
            assert!(store.codex_app_server_owner(&index_id).is_err());
            assert!(store.require_delete_ready(&index_id).is_err());
        }
        assert_eq!(store.get_setting(&owner_key).unwrap(), Some(owner));
        assert_eq!(store.get_setting(&pending_key).unwrap(), Some(pending));
    }
}
