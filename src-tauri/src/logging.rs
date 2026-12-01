//! Structured app log in the resolved per-user log directory. macOS preserves
//! `~/Library/Logs/Farfold`; Windows uses Tauri's app_log_dir for this identifier.
//!
//! One line per event: timestamp, level, known component and message size or
//! a fixed diagnostic classification. The file rotates
//! once it exceeds 5 MB, keeping the current file plus two backups
//! (`.1`, `.2`). Diagnostics only — never read back at runtime.
//!
//! `init` is called once from `setup` with the real log dir; writers that
//! fire earlier use the legacy macOS directory. Windows waits for setup's path.

#[cfg(target_os = "macos")]
use std::fmt::Write as _;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

static LOG_DIRECTORY: OnceLock<PathBuf> = OnceLock::new();

/// Rotate when the current file exceeds this many bytes.
const LOG_FILE_CAP: u64 = 5 * 1024 * 1024;
/// Backups kept next to the current file: `app-v1-<date>.log.1` and `.2`.
const LOG_BACKUPS: usize = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Level {
    Info,
    Warn,
    Error,
}

impl Level {
    fn label(self) -> &'static str {
        match self {
            Self::Info => "INFO",
            Self::Warn => "WARN",
            Self::Error => "ERROR",
        }
    }
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BrowserScreenshotFailure {
    BeforePageStructure,
    ClosedRootInspectionUnavailable,
    SystemCaptureFailed,
    ImageLimit,
    EncodingFailed,
    AfterPageStructure,
}

#[cfg(target_os = "macos")]
impl BrowserScreenshotFailure {
    fn labels(self) -> (&'static str, &'static str) {
        match self {
            Self::BeforePageStructure => ("before_capture", "page_structure"),
            Self::ClosedRootInspectionUnavailable => {
                ("before_capture", "closed_root_inspection_unavailable")
            }
            Self::SystemCaptureFailed => ("capture", "system_capture_failed"),
            Self::ImageLimit => ("capture", "image_limit"),
            Self::EncodingFailed => ("capture", "encoding_failed"),
            Self::AfterPageStructure => ("after_capture", "page_structure"),
        }
    }
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy)]
pub(crate) enum CodexTunnelRoute {
    Direct,
    LocalSystemProxy,
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy)]
pub(crate) struct CodexTunnelIo {
    pub(crate) elapsed_ms: u32,
    pub(crate) ordinal: u8,
    pub(crate) operation: &'static str,
    pub(crate) kind: std::io::ErrorKind,
}

#[cfg(target_os = "macos")]
pub(crate) struct CodexTunnelDiagnostic {
    pub(crate) route: CodexTunnelRoute,
    pub(crate) first_io: Option<CodexTunnelIo>,
}

enum LogFields<'a> {
    Message {
        module: &'a str,
        bytes: usize,
    },
    #[cfg(target_os = "macos")]
    BrowserScreenshotFailure(BrowserScreenshotFailure),
    #[cfg(target_os = "macos")]
    CodexConversationCheck {
        stage: &'static str,
        code: crate::acp_client::extension_inventory::Code,
        frame: Option<&'static str>,
        error_notice: Option<(&'static str, Option<u16>, bool)>,
        tunnels: Option<(u8, u8, u8, u8)>,
        tunnel_trace: Option<&'a [(u32, u8, &'static str)]>,
        tunnel_diagnostic: Option<CodexTunnelDiagnostic>,
    },
}

#[cfg(target_os = "macos")]
fn allowed_codex_tunnel_io_operation(operation: &str) -> bool {
    matches!(
        operation,
        "connect_io"
            | "ack_io"
            | "to_origin_read_io"
            | "to_origin_write_io"
            | "to_origin_shutdown_io"
            | "from_origin_read_io"
            | "from_origin_write_io"
            | "from_origin_shutdown_io"
    )
}

#[cfg(target_os = "macos")]
fn codex_tunnel_diagnostic(diagnostic: CodexTunnelDiagnostic) -> String {
    use std::io::ErrorKind;

    let route = match diagnostic.route {
        CodexTunnelRoute::Direct => "direct",
        CodexTunnelRoute::LocalSystemProxy => "local_system_proxy",
    };
    let mut output = format!(" tunnel_route={route}");
    if let Some(first) = diagnostic.first_io
        && (1..=8).contains(&first.ordinal)
        && allowed_codex_tunnel_io_operation(first.operation)
    {
        let kind = match first.kind {
            ErrorKind::ConnectionReset => "connection_reset",
            ErrorKind::ConnectionAborted => "connection_aborted",
            ErrorKind::BrokenPipe => "broken_pipe",
            ErrorKind::NotConnected => "not_connected",
            ErrorKind::TimedOut => "timed_out",
            ErrorKind::UnexpectedEof => "unexpected_eof",
            ErrorKind::ConnectionRefused => "connection_refused",
            _ => "other",
        };
        let _ = write!(
            output,
            " tunnel_first_io={}:{}:{}:{kind}",
            first.elapsed_ms, first.ordinal, first.operation
        );
    }
    output
}

#[cfg(target_os = "macos")]
fn codex_tunnel_trace(trace: &[(u32, u8, &'static str)]) -> String {
    let mut output = String::new();
    for &(elapsed, ordinal, event) in trace.iter().take(48) {
        let allowed = match ordinal {
            0 => matches!(
                event,
                "accept_budget_exhausted"
                    | "relay_window_elapsed"
                    | "relay_closed"
                    | "official_notice"
                    | "process_termination_started"
            ),
            1..=8 => {
                allowed_codex_tunnel_io_operation(event)
                    || matches!(
                        event,
                        "admitted"
                            | "connected"
                            | "request_refused"
                            | "concurrency_refused"
                            | "connect_timeout"
                            | "to_origin_eof"
                            | "from_origin_eof"
                            | "to_origin_byte_limit"
                            | "from_origin_byte_limit"
                    )
            }
            _ => false,
        };
        if !allowed {
            continue;
        }
        let separator = if output.is_empty() {
            " tunnel_trace="
        } else {
            ","
        };
        let _ = write!(output, "{separator}{elapsed}:{ordinal}:{event}");
    }
    output
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or_default()
}

/// `(days since epoch, seconds into the day)` from unix millis.
fn unix_parts(millis: i64) -> (i64, i64) {
    let days = millis.div_euclid(86_400_000);
    let secs = millis.rem_euclid(86_400_000) / 1000;
    (days, secs)
}

/// Civil `(year, month, day)` from days since epoch (Howard Hinnant).
pub(crate) fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

fn date_stamp(millis: i64) -> String {
    let (days, _) = unix_parts(millis);
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}")
}

fn timestamp(millis: i64) -> String {
    let (days, secs) = unix_parts(millis);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60,
        millis.rem_euclid(1000)
    )
}

pub(crate) fn default_log_dir() -> PathBuf {
    if let Some(dir) = LOG_DIRECTORY.get() {
        return dir.clone();
    }
    #[cfg(windows)]
    return std::env::temp_dir().join("ai.farfold.desktop/logs");
    #[cfg(not(windows))]
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Library/Logs/Farfold")
}

struct AppLog {
    dir: PathBuf,
    /// Date stamp of the open file; a new day opens a new file.
    date: String,
    file: std::io::BufWriter<std::fs::File>,
    written: u64,
}

impl AppLog {
    fn open(dir: &Path) -> Option<Self> {
        std::fs::create_dir_all(dir).ok()?;
        let date = date_stamp(now_millis());
        let (file, written) = Self::open_file(dir, &date)?;
        Some(Self {
            dir: dir.to_path_buf(),
            date,
            file,
            written,
        })
    }

    fn path_for(dir: &Path, date: &str) -> PathBuf {
        dir.join(format!("app-v1-{date}.log"))
    }

    fn open_file(dir: &Path, date: &str) -> Option<(std::io::BufWriter<std::fs::File>, u64)> {
        let path = Self::path_for(dir, date);
        let written = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .ok()?;
        Some((std::io::BufWriter::new(file), written))
    }

    /// Rename the current file to `.1`, shifting older backups (`.2` is
    /// dropped beyond the keep count), then open a fresh file.
    fn rotate(&mut self) {
        let base = Self::path_for(&self.dir, &self.date);
        let _ = self.file.flush();
        for index in (1..=LOG_BACKUPS).rev() {
            let from = if index == 1 {
                base.clone()
            } else {
                base.with_extension(format!("log.{}", index - 1))
            };
            let to = base.with_extension(format!("log.{index}"));
            if index == LOG_BACKUPS {
                let _ = std::fs::remove_file(&to);
            }
            if from.exists() {
                let _ = std::fs::rename(&from, &to);
            }
        }
        if let Some((file, written)) = Self::open_file(&self.dir, &self.date) {
            self.file = file;
            self.written = written;
        }
    }

    fn write(&mut self, level: Level, module: &str, message: &str) {
        self.write_fields(
            level,
            LogFields::Message {
                module,
                bytes: message.len(),
            },
        );
    }

    fn write_fields(&mut self, level: Level, fields: LogFields<'_>) {
        let now = now_millis();
        let today = date_stamp(now);
        if today != self.date {
            if let Some((file, written)) = Self::open_file(&self.dir, &today) {
                self.file = file;
                self.written = written;
            }
            self.date = today;
        }
        if self.written >= LOG_FILE_CAP {
            self.rotate();
        }
        let timestamp = timestamp(now);
        let level = level.label();
        let line = match fields {
            LogFields::Message { module, bytes } => {
                let module = match module {
                    "app" | "auth" | "diagnostics" | "supervisor" | "acp_client" | "pty" => module,
                    _ => "other",
                };
                format!("[{timestamp}] [{level}] [{module}] bytes={bytes}\n")
            }
            #[cfg(target_os = "macos")]
            LogFields::BrowserScreenshotFailure(failure) => {
                let (stage, category) = failure.labels();
                format!(
                    "[{timestamp}] [{level}] [browser_screenshot] stage={stage} category={category}\n"
                )
            }
            #[cfg(target_os = "macos")]
            LogFields::CodexConversationCheck {
                stage,
                code,
                frame,
                error_notice,
                tunnels,
                tunnel_trace,
                tunnel_diagnostic,
            } => {
                let frame = frame.unwrap_or("none");
                let notice = error_notice.map_or_else(String::new, |(category, status, retry)| {
                    let status =
                        status.map_or_else(|| "none".to_owned(), |status| status.to_string());
                    format!(" error_category={category} http_status={status} will_retry={retry}")
                });
                let tunnels = tunnels.map_or_else(String::new, |(admitted, connected, limit, request)| {
                    format!(" tunnels_admitted={admitted} tunnels_connected={connected} tunnels_refused_limit={limit} tunnels_refused_request={request}")
                });
                let trace = tunnel_trace.map_or_else(String::new, codex_tunnel_trace);
                let diagnostic =
                    tunnel_diagnostic.map_or_else(String::new, codex_tunnel_diagnostic);
                format!(
                    "[{timestamp}] [{level}] [codex_conversation_check] stage={stage} code={code:?} frame={frame}{notice}{tunnels}{trace}{diagnostic}\n"
                )
            }
        };
        // Flush every line: the logger lives in a `static` that never
        // drops at process exit, so buffered bytes would be lost.
        if self.file.write_all(line.as_bytes()).is_ok() && self.file.flush().is_ok() {
            self.written += line.len() as u64;
        }
    }
}

fn slot() -> &'static Mutex<Option<AppLog>> {
    static SLOT: OnceLock<Mutex<Option<AppLog>>> = OnceLock::new();
    SLOT.get_or_init(|| {
        // Windows setup resolves the official per-user app log directory.
        // Early calls must not create a macOS-shaped path in the working tree.
        #[cfg(windows)]
        let log = LOG_DIRECTORY.get().and_then(|dir| AppLog::open(dir));
        #[cfg(not(windows))]
        let log = AppLog::open(&default_log_dir());
        Mutex::new(log)
    })
}

/// Point the app log at `dir` (called once from setup with the resolved
/// log directory). A previously opened file keeps receiving lines — the
/// fallback and the real dir are the same in practice.
pub(crate) fn init(dir: &Path) {
    let _ = LOG_DIRECTORY.set(dir.to_path_buf());
    if let Ok(mut guard) = slot().lock()
        && guard.is_none()
    {
        *guard = AppLog::open(dir);
    }
}

pub(crate) fn log(level: Level, module: &str, message: impl std::fmt::Display) {
    if let Ok(mut guard) = slot().lock()
        && let Some(log) = guard.as_mut()
    {
        log.write(level, module, &message.to_string());
    }
}

pub(crate) fn info(module: &str, message: impl std::fmt::Display) {
    log(Level::Info, module, message);
}

pub(crate) fn warn(module: &str, message: impl std::fmt::Display) {
    log(Level::Warn, module, message);
}

#[cfg(target_os = "macos")]
pub(crate) fn record_browser_screenshot_failure(failure: BrowserScreenshotFailure) {
    if let Ok(mut guard) = slot().lock()
        && let Some(log) = guard.as_mut()
    {
        log.write_fields(Level::Warn, LogFields::BrowserScreenshotFailure(failure));
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn record_codex_conversation_failure(
    stage: &'static str,
    code: crate::acp_client::extension_inventory::Code,
    frame: Option<&'static str>,
    error_notice: Option<(&'static str, Option<u16>, bool)>,
    tunnels: Option<(u8, u8, u8, u8)>,
    tunnel_trace: Option<&[(u32, u8, &'static str)]>,
    tunnel_diagnostic: Option<CodexTunnelDiagnostic>,
) {
    if let Ok(mut guard) = slot().lock()
        && let Some(log) = guard.as_mut()
    {
        log.write_fields(
            Level::Warn,
            LogFields::CodexConversationCheck {
                stage,
                code,
                frame,
                error_notice,
                tunnels,
                tunnel_trace,
                tunnel_diagnostic,
            },
        );
    }
}

pub(crate) fn error(module: &str, message: impl std::fmt::Display) {
    log(Level::Error, module, message);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn codex_first_io_logs_only_bounded_classification_and_route() {
        use std::io::{Error, ErrorKind};

        let private_error = Error::new(ErrorKind::ConnectionReset, "fixture-secret");
        let first = CodexTunnelIo {
            elapsed_ms: 10,
            ordinal: 2,
            operation: "to_origin_read_io",
            kind: private_error.kind(),
        };
        assert_eq!(
            codex_tunnel_diagnostic(CodexTunnelDiagnostic {
                route: CodexTunnelRoute::LocalSystemProxy,
                first_io: Some(first),
            }),
            " tunnel_route=local_system_proxy tunnel_first_io=10:2:to_origin_read_io:connection_reset"
        );
        assert_eq!(
            codex_tunnel_diagnostic(CodexTunnelDiagnostic {
                route: CodexTunnelRoute::Direct,
                first_io: Some(CodexTunnelIo {
                    kind: ErrorKind::PermissionDenied,
                    ..first
                }),
            }),
            " tunnel_route=direct tunnel_first_io=10:2:to_origin_read_io:other"
        );
        for invalid in [
            CodexTunnelIo {
                operation: "to_origin_read_io fixture-secret",
                ..first
            },
            CodexTunnelIo {
                ordinal: 9,
                ..first
            },
        ] {
            assert_eq!(
                codex_tunnel_diagnostic(CodexTunnelDiagnostic {
                    route: CodexTunnelRoute::Direct,
                    first_io: Some(invalid),
                }),
                " tunnel_route=direct"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn codex_tunnel_trace_logs_only_bounded_known_events() {
        let mut trace = vec![
            (4, 0, "official_notice"),
            (5, 0, "process_termination_started"),
            (6, 2, "from_origin_eof"),
            (6, 2, "to_origin_read_io"),
            (6, 2, "from_origin_write_io"),
            (7, 2, "from_origin_shutdown_io"),
            (6, 0, "connected"),
            (7, 9, "from_origin_eof"),
            (8, 1, "untrusted body=fixture-secret"),
        ];
        assert_eq!(
            codex_tunnel_trace(&trace),
            concat!(
                " tunnel_trace=4:0:official_notice,5:0:process_termination_started,6:2:from_origin_eof,",
                "6:2:to_origin_read_io,6:2:from_origin_write_io,7:2:from_origin_shutdown_io",
            )
        );
        trace.resize(49, (9, 1, "connected"));
        let output = codex_tunnel_trace(&trace);
        assert_eq!(output.split(',').count(), 45);
        assert!(!output.contains("fixture-secret"));
    }

    #[test]
    fn civil_round_trip_and_stamp() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(date_stamp(0), "1970-01-01");
        assert_eq!(date_stamp(1_789_813_230_000), "2026-09-19");
        assert_eq!(timestamp(1_789_813_230_000), "2026-09-19T10:20:30.000");
    }

    #[test]
    fn writes_and_rotates() {
        let dir = tempfile::tempdir().expect("tempdir");
        let today = date_stamp(now_millis());
        let legacy = dir.path().join(format!("app-{today}.log"));
        std::fs::write(&legacy, "legacy log kept locally").unwrap();
        let (file, _) = AppLog::open_file(dir.path(), &today).expect("open");
        let mut log = AppLog {
            dir: dir.path().to_path_buf(),
            date: today.clone(),
            file,
            written: LOG_FILE_CAP,
        };
        log.write(Level::Info, "test", "hello");
        // Rotation renamed the capped file to .1 and started fresh.
        assert!(dir.path().join(format!("app-v1-{today}.log.1")).exists());
        log.write(Level::Error, "secret-module", "secret-canary");
        let _ = log.file.flush();
        let current =
            std::fs::read_to_string(dir.path().join(format!("app-v1-{today}.log"))).unwrap();
        assert!(current.contains("[ERROR] [other] bytes="));
        assert!(!current.contains("secret-canary"));
        assert!(!current.contains("secret-module"));
        assert!(current.contains(&format!("[{today}T")));
        assert_eq!(
            std::fs::read_to_string(legacy).unwrap(),
            "legacy log kept locally"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn screenshot_diagnostics_write_fixed_fields_to_the_existing_log() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = AppLog::open(dir.path()).unwrap();
        log.write(
            Level::Warn,
            "browser_screenshot",
            "P27_TEST_UNTRUSTED_WEBKIT_ERROR",
        );
        log.write_fields(
            Level::Warn,
            LogFields::BrowserScreenshotFailure(BrowserScreenshotFailure::SystemCaptureFailed),
        );
        let path = AppLog::path_for(dir.path(), &log.date);
        let current = std::fs::read_to_string(path).unwrap();
        let mut lines = current.lines().map(|line| line.split_once("] ").unwrap().1);
        assert_eq!(lines.next(), Some("[WARN] [other] bytes=31"));
        assert_eq!(
            lines.next(),
            Some("[WARN] [browser_screenshot] stage=capture category=system_capture_failed")
        );
        assert_eq!(lines.next(), None);
    }
}
