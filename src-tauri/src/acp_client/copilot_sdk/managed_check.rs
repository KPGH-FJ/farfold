use super::ProgramReport;
use super::status::{Exchange, MAX_OUTPUT};
use crate::acp_client::{
    auth_route,
    extension_inventory::{self, Code, process},
    official_preflight::offline,
};
use crate::meta_store::MetaStore;
use std::{
    fs,
    os::unix::fs::MetadataExt,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};

const UNAVAILABLE: &str = "无法确认所选安装支持官方 SDK，请重新检查程序";

pub(super) fn run(
    store: &MetaStore,
    data: &Path,
    agent_id: &str,
    installation_id: &str,
) -> Result<ProgramReport, String> {
    let _permit = extension_inventory::execution::acquire()
        .map_err(|_| "已有程序检查正在运行，请稍后再试")?;
    let selected_program = || -> Result<_, String> {
        let row = store.get_agent(agent_id)?.ok_or(UNAVAILABLE)?;
        auth_route::copilot_sdk_program(&row, store, data, installation_id)
            .ok_or_else(|| UNAVAILABLE.into())
    };
    let program = selected_program()?;
    if !offline::available() {
        return Err("当前系统无法隔离程序检查".into());
    }
    let before = stamp(&program).ok_or(UNAVAILABLE)?;
    let scratch = tempfile::Builder::new()
        .prefix("farfold-sdk-check-")
        .tempdir()
        .map_err(|_| "无法准备临时程序检查目录")?;
    let root = scratch.path().canonicalize().map_err(|_| UNAVAILABLE)?;
    let config = root.join("configuration");
    let cache = root.join("cache");
    let tmp = root.join("tmp");
    for directory in [&config, &cache, &tmp] {
        fs::create_dir(directory).map_err(|_| "无法准备临时程序检查目录")?;
    }
    let policy = policy(&program, &root).map_err(|_| UNAVAILABLE)?;
    let mut command = Command::new(offline::SANDBOX_EXEC);
    command
        .args(["-p", &policy])
        .arg(&program)
        .args(["--headless", "--no-auto-update", "--stdio"])
        .current_dir(&root);
    // The check has no selected service and must not read app Keychain values
    // or vendor config. Keep HOME intact. Scratch only contains vendor-created
    // launch assets and is deleted after the owned process is reaped.
    for (name, _) in std::env::vars_os() {
        if remove_inherited(&name.to_string_lossy()) {
            command.env_remove(name);
        }
    }
    command
        .env("COPILOT_HOME", config)
        .env("COPILOT_CACHE_HOME", cache)
        .env("COPILOT_AUTO_UPDATE", "false")
        .env("COPILOT_TELEMETRY_DISABLED", "true")
        .env("PATH", "/usr/bin:/bin")
        .env("TMPDIR", tmp);
    offline::prevent_inherited_connections(&mut command).map_err(|_| UNAVAILABLE)?;
    let mut exchange = Exchange::default();
    let output = process::run_owned(
        command,
        &Control(Instant::now() + Duration::from_secs(30)),
        Some(&mut exchange),
        MAX_OUTPUT,
    );
    let result = output.and_then(|mut bytes| {
        bytes.fill(0);
        exchange.finish()
    });
    if selected_program()? != program || stamp(&program) != Some(before) {
        return Err("程序已变化，请重新检查。原设置已保留。".into());
    }
    result.map_err(|failure| {
        match failure.code {
            Code::TimedOut => "官方 SDK 的程序检查超时，请重试",
            _ => UNAVAILABLE,
        }
        .to_owned()
    })
}

fn remove_inherited(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    ["COPILOT_", "GITHUB_", "GH_", "NODE_", "DYLD_", "LD_"]
        .iter()
        .any(|prefix| name.starts_with(prefix))
        || [
            "TOKEN",
            "SECRET",
            "API_KEY",
            "PASSWORD",
            "CREDENTIAL",
            "PROXY",
        ]
        .iter()
        .any(|part| name.contains(part))
}

fn stamp(path: &Path) -> Option<(u64, u64, i64, i64, u64)> {
    let m = fs::symlink_metadata(path).ok()?;
    m.is_file()
        .then(|| (m.dev(), m.ino(), m.mtime(), m.mtime_nsec(), m.len()))
}

fn policy(program: &Path, root: &Path) -> extension_inventory::Result<String> {
    let quote = offline::quote;
    let package = program.parent().ok_or(Code::EntryUnverified)?;
    let scratch = quote(root)?;
    let mut lines = vec![
        "(version 1)".into(), "(deny default)".into(),
        "(allow process-fork sysctl-read)".into(),
        "(allow signal (target children) (target same-sandbox))".into(),
        "(allow file-read* (require-all (subpath \"/System\") (require-not (subpath \"/System/Volumes\"))) (subpath \"/usr/lib\") (subpath \"/usr/share\") (subpath \"/private/etc\") (subpath \"/private/var/db/timezone\") (literal \"/dev/null\") (literal \"/dev/random\") (literal \"/dev/urandom\"))".into(),
        format!("(allow process-exec (literal {}))", quote(program)?),
        format!("(allow file-read* (subpath {}) (subpath {scratch}))", quote(package)?),
        format!("(allow file-write* file-map-executable (subpath {scratch}))"),
    ];
    for path in program.ancestors().skip(1).chain(root.ancestors().skip(1)) {
        lines.push(format!(
            "(allow file-read-metadata (literal {}))",
            quote(path)?
        ));
    }
    lines.push("(allow file-read-data (literal \"/\"))".into());
    Ok(lines.join("\n"))
}

struct Control(Instant);
impl process::Control for Control {
    fn interested(&self) -> bool {
        true
    }
    fn deadline(&self) -> Instant {
        self.0
    }
    fn pending_cleanup(&self) {}
}
