//! A managed argv-forwarding entrypoint, never an Agent loop or config proxy.
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use crate::acp_client::{
    preparation::fresh_program_version,
    versions::{RequirementState, requirement_state},
};
use crate::npm_release::ProgramRelease;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NodeLaunch {
    pub node: String,
    pub entrypoint: String,
    pub node_version: String,
}

#[cfg(unix)]
fn quoted(path: &Path) -> Result<String, String> {
    let text = path.to_str().ok_or("程序位置无法识别")?;
    if !path.is_absolute() || text.contains(['\n', '\r', '\0']) {
        return Err("程序位置无效".into());
    }
    Ok(format!("'{}'", text.replace('\'', "'\\''")))
}

const LAUNCHER_NAME: &str = if cfg!(windows) {
    "launch-program.exe"
} else {
    "launch-program"
};
fn launcher_bytes(node: &Path, entry: &Path) -> Result<Vec<u8>, String> {
    #[cfg(unix)]
    {
        Ok(format!(
            "#!/bin/sh\nexec {} {} \"$@\"\n",
            quoted(node)?,
            quoted(entry)?
        )
        .into_bytes())
    }
    #[cfg(windows)]
    {
        let paths = [node, entry].map(|path| {
            let text = path.to_str().ok_or("程序位置无法识别")?;
            if !path.is_absolute()
                || text.is_empty()
                || text.len() > 32768
                || text.contains(['\n', '\r', '\0'])
            {
                return Err("程序位置无效");
            }
            Ok(text.as_bytes())
        });
        let node = paths[0].as_ref().map_err(|error| error.to_string())?;
        let entry = paths[1].as_ref().map_err(|error| error.to_string())?;
        let mut bytes =
            include_bytes!(concat!(env!("OUT_DIR"), "/launch-program-template.exe")).to_vec();
        bytes.extend_from_slice(node);
        bytes.extend_from_slice(entry);
        bytes.extend_from_slice(&(node.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&(entry.len() as u32).to_le_bytes());
        bytes.extend_from_slice(b"FFNODE01");
        Ok(bytes)
    }
}

pub(crate) fn create(
    root: &Path,
    node: &Path,
    entry: &Path,
    version: &str,
) -> Result<(PathBuf, NodeLaunch), String> {
    let node = crate::agent_discovery::validate_executable_path(&node.display().to_string())?;
    let entry = entry.canonicalize().map_err(|_| "无法确认程序入口")?;
    if !entry.starts_with(root.canonicalize().map_err(|_| "无法确认安装位置")?) || !entry.is_file()
    {
        return Err("程序入口不在本次安装目录中".into());
    }
    let argument = entry.as_path();
    #[cfg(windows)]
    let argument = Path::new(crate::node_runtime::script_argument(argument, None)?);
    let bytes = launcher_bytes(&node, argument)?;
    let launcher = root.join(LAUNCHER_NAME);
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&launcher)
        .map_err(|_| "无法创建程序启动文件")?;
    file.write_all(&bytes).map_err(|_| "无法保存程序启动文件")?;
    file.sync_all().map_err(|_| "无法完成程序保存")?;
    crate::process_platform::set_executable(&launcher).map_err(|_| "无法设置程序执行权限")?;
    Ok((
        launcher,
        NodeLaunch {
            node: node.display().to_string(),
            entrypoint: entry.display().to_string(),
            node_version: version.into(),
        },
    ))
}

pub(crate) fn validate(
    root: &Path,
    launcher: &Path,
    launch: &NodeLaunch,
    release: &ProgramRelease,
    check: impl Fn() -> Result<(), String>,
) -> Result<String, String> {
    check()?;
    let (launcher, node, _) = verified_launch_files(root, launcher, launch, release, None)?;
    let actual_node = fresh_program_version(&node, &check)?;
    if requirement_state(actual_node.as_deref(), &release.node_engine)
        != RequirementState::Satisfied
    {
        return Err("此程序所需的 Node 版本未满足或无法核对，请重新检查；原选择保持不变".into());
    }
    let actual =
        fresh_program_version(&launcher, &check)?.ok_or("程序版本暂时无法核对，请重新检查")?;
    if actual != release.version {
        return Err("程序版本与安装记录不同，请重新检查；原选择保持不变".into());
    }
    check()?;
    Ok(actual)
}

fn read_bounded(path: &Path, limit: usize) -> std::io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn verified_launch_files(
    root: &Path,
    launcher: &Path,
    launch: &NodeLaunch,
    release: &ProgramRelease,
    manifest_limit: Option<usize>,
) -> Result<(PathBuf, PathBuf, serde_json::Value), String> {
    let root = root.canonicalize().map_err(|_| "无法确认安装位置")?;
    let launcher =
        crate::agent_discovery::validate_executable_path(&launcher.display().to_string())?;
    if launcher != root.join(LAUNCHER_NAME) || !launcher.starts_with(&root) {
        return Err("程序启动位置已改变，原选择保持不变".into());
    }
    let node = crate::agent_discovery::validate_executable_path(&launch.node)?;
    let entry = Path::new(&launch.entrypoint)
        .canonicalize()
        .map_err(|_| "程序入口已不存在，请重新安装")?;
    let package = root.join("node_modules").join(&release.package);
    let canonical_package = package.canonicalize().map_err(|_| "无法确认程序安装包")?;
    if !canonical_package.starts_with(&root)
        || !entry.starts_with(&root)
        || !entry.is_file()
        || !entry.starts_with(&canonical_package)
    {
        return Err("程序入口不属于本次安装包".into());
    }
    let manifest_path = package.join("package.json");
    let manifest = match manifest_limit {
        Some(limit) => read_bounded(&manifest_path, limit),
        None => std::fs::read(manifest_path),
    }
    .map_err(|_| "无法读取程序安装信息")?;
    if manifest_limit.is_some_and(|limit| manifest.len() > limit) {
        return Err("程序安装信息无效".into());
    }
    let manifest: serde_json::Value =
        serde_json::from_slice(&manifest).map_err(|_| "程序安装信息无效")?;
    let bin = match &manifest["bin"] {
        serde_json::Value::String(bin) => Some(bin.as_str()),
        serde_json::Value::Object(bins) => {
            bins.get(&release.bin).and_then(serde_json::Value::as_str)
        }
        _ => None,
    }
    .ok_or("官方程序入口已变化，请重新安装")?;
    if manifest["name"].as_str() != Some(&release.package)
        || manifest["version"].as_str() != Some(&release.version)
        || manifest["engines"]["node"].as_str() != Some(&release.node_engine)
        || package.join(bin).canonicalize().ok().as_ref() != Some(&entry)
    {
        return Err("程序安装内容已变化，请重新检查；原选择保持不变".into());
    }
    // Old Windows launchers embedded the canonical script path. It is the
    // longer of the two exact encodings, so the bounded read catches suffixes
    // on either one. Never rewrite an existing launcher or its receipt.
    let canonical = launcher_bytes(&node, &entry)?;
    let actual = read_bounded(&launcher, canonical.len()).map_err(|_| "无法读取程序启动文件")?;
    let matches = actual == canonical;
    #[cfg(windows)]
    let matches = matches
        || (entry.as_os_str() == std::ffi::OsStr::new(&launch.entrypoint)
            && node.as_os_str() == std::ffi::OsStr::new(&launch.node)
            && actual
                == launcher_bytes(
                    &node,
                    Path::new(crate::node_runtime::script_argument(&entry, None)?),
                )?);
    if !matches {
        return Err("程序启动文件已变化，请重新安装；原选择保持不变".into());
    }
    Ok((launcher, node, manifest))
}

fn owned_regular_file(root: &Path, file: &Path) -> Option<()> {
    let mut parts = file.strip_prefix(root).ok()?.components().peekable();
    let mut path = root.to_path_buf();
    while let Some(part) = parts.next() {
        let Component::Normal(part) = part else {
            return None;
        };
        path.push(part);
        let metadata = path.symlink_metadata().ok()?;
        if parts.peek().is_none() {
            return (metadata.is_file() && path.canonicalize().ok()? == path).then_some(());
        }
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return None;
        }
    }
    None
}

/// Diagnostic for the reviewed public ESM shape. It never imports the package
/// or starts Node, and cannot admit a session. `root` is the owned receipt root.
pub(crate) fn public_sdk_import(
    root: &Path,
    launcher: &Path,
    launch: &NodeLaunch,
    release: &ProgramRelease,
) -> Option<String> {
    let package = root.join("node_modules").join(&release.package);
    let node = Path::new(&launch.node);
    if !node.is_absolute()
        || node.canonicalize().ok()? != node
        || requirement_state(Some(&launch.node_version), &release.node_engine)
            != RequirementState::Satisfied
    {
        return None;
    }
    owned_regular_file(root, &package.join("package.json"))?;
    owned_regular_file(root, launcher)?;
    owned_regular_file(&package, Path::new(&launch.entrypoint))?;
    const MANIFEST_LIMIT: usize = 1024 * 1024;
    let (_, _, manifest) =
        verified_launch_files(root, launcher, launch, release, Some(MANIFEST_LIMIT)).ok()?;
    let exports = manifest["exports"].as_object()?;
    if exports
        .keys()
        .any(|key| key != "." && !key.starts_with("./"))
    {
        return None;
    }
    let export = exports.get(".")?.as_object()?;
    if export.keys().any(|key| key != "import" && key != "types") {
        return None;
    }
    let specifier = export.get("import")?.as_str()?;
    let relative = specifier.strip_prefix("./")?;
    if relative.contains(['\\', ':', '%', '?', '#'])
        || relative.chars().any(char::is_control)
        || relative
            .split('/')
            .any(|part| matches!(part, "" | "." | ".." | "node_modules"))
    {
        return None;
    }
    let module = package.join(relative);
    if module == Path::new(&launch.entrypoint) {
        return None;
    }
    match module.extension()?.to_str()? {
        "mjs" => {}
        "js" if manifest["type"] == "module" => {}
        _ => return None,
    }
    owned_regular_file(&package, &module)?;
    Some(specifier.to_owned())
}

#[cfg(all(test, windows))]
mod windows_tests;

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn launcher_quotes_paths_and_forwards_arguments_cwd_and_environment() {
        use std::os::unix::fs::PermissionsExt;
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("managed ' program");
        std::fs::create_dir(&root).unwrap();
        let node = temp.path().join("node ' fixture");
        std::fs::write(&node, "#!/bin/sh\nexec /bin/sh \"$@\"\n").unwrap();
        std::fs::set_permissions(&node, std::fs::Permissions::from_mode(0o755)).unwrap();
        let entry = root.join("entry ' fixture");
        std::fs::write(
            &entry,
            "printf '%s\\n' \"$1\" \"$2\" \"$PWD\" \"$FARFOLD_TEST_INPUT\"\n",
        )
        .unwrap();
        let (launcher, _) = create(&root, &node, &entry, "22.20.0").unwrap();
        let output = std::process::Command::new(&launcher)
            .args(["one ' argument", "two $ literal"])
            .current_dir(&root)
            .env("FARFOLD_TEST_INPUT", "fixture-only")
            .output()
            .unwrap();
        assert!(output.status.success());
        let lines = String::from_utf8(output.stdout).unwrap();
        assert!(lines.starts_with("one ' argument\ntwo $ literal\n"));
        assert!(lines.ends_with("fixture-only\n"));
        assert!(lines.contains(&format!("{}\n", root.display())));
        assert!(create(&root, &node, &entry, "22.20.0").is_err());
    }
}
