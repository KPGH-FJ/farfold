use super::*;
use std::io::Read;

const UNSUPPORTED: &str = "FARFOLD_STORAGE:unsupported:这份资料与当前版本不兼容";

impl MetaStore {
    /// SQLite's backup includes committed WAL pages while serializing this
    /// process's writes. Raw settings strings (including invalid JSON) survive.
    pub(crate) fn export_snapshot(&self, destination: &Path) -> Result<(), String> {
        if destination.exists() {
            return Err("保存位置已有文件，请选择新的位置".into());
        }
        let connection = self.lock()?;
        connection
            .backup(rusqlite::MAIN_DB, destination, None)
            .map_err(sqlite_receipt)?;
        // Verify SQLite structure, not application fields: an unreadable draft
        // must be retained verbatim for later recovery.
        let copy =
            Connection::open_with_flags(destination, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(sqlite_receipt)?;
        let result: String = copy
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .map_err(sqlite_receipt)?;
        if result != "ok" {
            return Err("恢复副本尚未通过完整性检查".into());
        }
        std::fs::OpenOptions::new()
            .write(true)
            .open(destination)
            .and_then(|file| file.sync_all())
            .map_err(crate::storage_recovery::io_receipt)
    }
}

/// An existing DB must be readable and structurally intact before setup writes.
/// Semantic draft validation is separate and never rewrites saved strings.
pub(super) fn check_existing(path: &Path) -> Result<bool, String> {
    let metadata = match path.symlink_metadata() {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if !crate::storage_recovery::existing_material(path)?.is_empty() {
                return Err("FARFOLD_STORAGE:missing:主资料文件缺失，仍保留恢复材料".into());
            }
            return Ok(false);
        }
        Err(error) => return Err(crate::storage_recovery::io_receipt(error)),
    };
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("FARFOLD_STORAGE:unknown:资料位置不是普通文件".into());
    }
    let mut header = [0u8; 16];
    let mut file = std::fs::File::open(path).map_err(io_receipt)?;
    if metadata.len() < 100 {
        return Err("FARFOLD_STORAGE:corrupt:资料文件无法读取".into());
    }
    file.read_exact(&mut header).map_err(io_receipt)?;
    if header != *b"SQLite format 3\0" {
        return Err("FARFOLD_STORAGE:corrupt:资料文件无法读取".into());
    }
    if metadata.permissions().readonly() {
        return Err("FARFOLD_STORAGE:readOnly:资料位置处于只读状态".into());
    }
    let connection = Connection::open_with_flags(
        sqlite_path(path)?,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(sqlite_receipt)?;
    connection
        .execute_batch("PRAGMA trusted_schema=OFF;")
        .map_err(sqlite_receipt)?;
    let result: String = connection
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(sqlite_receipt)?;
    if result != "ok" {
        return Err("FARFOLD_STORAGE:corrupt:资料文件未通过完整性检查".into());
    }
    if !matches!(
        schema::detect(&connection).map_err(sqlite_receipt)?,
        Some(schema::SchemaShape::Current | schema::SchemaShape::BeforeDismissedSessions)
    ) {
        return Err(UNSUPPORTED.into());
    }
    Ok(true)
}

pub(super) fn open_connection(path: &Path, existing: bool) -> Result<Connection, String> {
    let mut flags = rusqlite::OpenFlags::default() | rusqlite::OpenFlags::SQLITE_OPEN_NOFOLLOW;
    if existing {
        flags.remove(rusqlite::OpenFlags::SQLITE_OPEN_CREATE);
    }
    Connection::open_with_flags(sqlite_path(path)?, flags).map_err(sqlite_receipt)
}

fn sqlite_path(path: &Path) -> Result<PathBuf, String> {
    let name = path.file_name().ok_or(UNSUPPORTED)?;
    let directory = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    // macOS frequently presents the same directory as /var and /private/var.
    // Resolve that directory while keeping the database filename under NOFOLLOW.
    Ok(directory.canonicalize().map_err(io_receipt)?.join(name))
}

pub(super) fn initialize_schema(connection: &mut Connection, existing: bool) -> Result<(), String> {
    use schema::SchemaShape;

    connection
        .execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")
        .map_err(sqlite_receipt)?;
    // Check the same opened database under the write lock before changing it.
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sqlite_receipt)?;
    match schema::detect(&transaction).map_err(sqlite_receipt)? {
        Some(SchemaShape::Current) => {}
        Some(SchemaShape::BeforeDismissedSessions) => {
            transaction
                .execute_batch(schema::SCHEMA)
                .map_err(sqlite_receipt)?;
        }
        Some(SchemaShape::Empty) if !existing => {
            transaction
                .execute_batch(schema::SCHEMA)
                .map_err(sqlite_receipt)?;
        }
        _ => return Err(UNSUPPORTED.into()),
    }
    transaction.commit().map_err(sqlite_receipt)?;
    connection
        .execute_batch("PRAGMA journal_mode=WAL;")
        .map_err(sqlite_receipt)
}
