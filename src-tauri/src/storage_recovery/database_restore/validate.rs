use super::{Counts, Failure};
use crate::meta_store::schema::{self, SchemaShape};
use rusqlite::{Connection, OpenFlags};
use std::path::Path;

fn invalid(_: rusqlite::Error) -> Failure {
    Failure::new("unsupported")
}
pub(super) fn captured_database(path: &Path) -> Result<Counts, Failure> {
    let copy = tempfile::tempdir().map_err(super::files::storage)?;
    let snapshot = copy
        .path()
        .canonicalize()
        .map_err(super::files::storage)?
        .join("verify.sqlite3");
    super::candidate::snapshot_file(path, &snapshot)?;
    database(&snapshot)
}
pub(super) fn database(path: &Path) -> Result<Counts, Failure> {
    let connection = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(invalid)?;
    connection
        .execute_batch("PRAGMA trusted_schema=OFF;")
        .map_err(invalid)?;
    // Exact schema objects matter as well as columns, including constraints and triggers.
    if schema::detect(&connection).map_err(invalid)? != Some(SchemaShape::Current) {
        return Err(Failure::new("unsupported"));
    }
    let integrity: String = connection
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(invalid)?;
    if integrity != "ok" {
        return Err(Failure::new("unsupported"));
    }
    for key in ["lifemodel.master", "lifemodel.contribute", "lifemodel.use"] {
        use rusqlite::OptionalExtension;
        let raw: Option<String> = connection
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()
            .map_err(invalid)?;
        if raw.is_some_and(|value| serde_json::from_str::<serde_json::Value>(&value).is_err()) {
            return Err(Failure::new("unsupported"));
        }
    }
    let count = |table: &str| {
        connection
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| {
                r.get::<_, i64>(0)
            })
            .map_err(invalid)
            .and_then(|value| u64::try_from(value).map_err(|_| Failure::new("unsupported")))
    };
    Ok(Counts {
        agents: count("agents")?,
        sessions: count("sessions")?,
        settings: count("settings")?,
        dismissed_sessions: count("dismissed_sessions")?,
    })
}
