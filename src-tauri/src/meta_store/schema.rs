//! Current metadata schema and the original schema supported at startup.
use rusqlite::Connection;

pub(crate) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS agents (
                     id          TEXT PRIMARY KEY,
                     name        TEXT NOT NULL,
                     source      TEXT NOT NULL,
                     command     TEXT NOT NULL,
                     args        TEXT NOT NULL DEFAULT '[]',
                     env         TEXT NOT NULL DEFAULT '{}',
                     version     TEXT,
                     handshake   TEXT,
                     created_at  INTEGER NOT NULL,
                     updated_at  INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS sessions (
                     id                TEXT PRIMARY KEY,
                     agent_id          TEXT NOT NULL,
                     cwd               TEXT NOT NULL,
                     native_session_id TEXT,
                     title             TEXT,
                     config_options    TEXT,
                     pinned            INTEGER NOT NULL DEFAULT 0,
                     archived          INTEGER NOT NULL DEFAULT 0,
                     created_at        INTEGER NOT NULL,
                     updated_at        INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS settings (
                     key   TEXT PRIMARY KEY,
                     value TEXT NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS dismissed_sessions (
                     id          TEXT PRIMARY KEY,
                     created_at  INTEGER NOT NULL
                 );";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SchemaShape {
    Empty,
    BeforeDismissedSessions,
    Current,
}

fn normalize(sql: String) -> String {
    let mut quoted = None;
    sql.chars()
        .filter_map(|character| {
            if let Some(quote) = quoted {
                if character == quote {
                    quoted = None;
                }
                Some(character)
            } else if ['\'', '"', '`'].contains(&character) {
                quoted = Some(character);
                Some(character)
            } else if character.is_whitespace() {
                None
            } else {
                Some(character.to_ascii_lowercase())
            }
        })
        .collect()
}

type SchemaObject = (String, String, String, Option<String>);

fn objects(connection: &Connection) -> rusqlite::Result<Vec<SchemaObject>> {
    let mut statement = connection
        .prepare("SELECT type,name,tbl_name,sql FROM main.sqlite_schema ORDER BY type,name")?;
    statement
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get::<_, Option<String>>(3)?.map(normalize),
            ))
        })?
        .collect()
}

pub(crate) fn detect(connection: &Connection) -> rusqlite::Result<Option<SchemaShape>> {
    for key in ["user_version", "application_id"] {
        let value: i64 = connection.pragma_query_value(Some("main"), key, |row| row.get(0))?;
        if value != 0 {
            return Ok(None);
        }
    }
    let actual = objects(connection)?;
    if actual.is_empty() {
        return Ok(Some(SchemaShape::Empty));
    }
    let reference = Connection::open_in_memory()?;
    reference.execute_batch(SCHEMA)?;
    let mut expected = objects(&reference)?;
    if actual == expected {
        return Ok(Some(SchemaShape::Current));
    }
    // The initial metadata schema differed only in its absent tombstone table.
    expected.retain(|(_, _, table, _)| table != "dismissed_sessions");
    Ok((actual == expected).then_some(SchemaShape::BeforeDismissedSessions))
}
