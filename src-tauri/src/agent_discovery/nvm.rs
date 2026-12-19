//! Guard Node lookup for discovered scripts, and supply a matching nvm
//! installation only when Finder's PATH has no existing Node.
use std::{
    collections::HashMap,
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};

fn uses_env_node(program: &Path) -> bool {
    if !program.is_absolute() || !super::is_executable(program) {
        return false;
    }
    let mut header = [0; 512];
    let Ok(n) = File::open(program).and_then(|mut file| file.read(&mut header)) else {
        return false;
    };
    let Some(end) = header[..n].iter().position(|byte| *byte == b'\n') else {
        return false;
    };
    std::str::from_utf8(&header[..end])
        .ok()
        .and_then(|line| line.strip_prefix("#!"))
        .is_some_and(|command| {
            command
                .split_ascii_whitespace()
                .eq(["/usr/bin/env", "node"])
        })
}

/// The canonical script must also be the executable linked by this exact
/// nvm installation. Never search the project or borrow a different Node.
fn matching_bin(home: &Path, program: &Path) -> Option<PathBuf> {
    if !home.is_absolute() || !program.is_absolute() {
        return None;
    }
    let root = home.canonicalize().ok()?.join(".nvm/versions/node");
    let script = program.canonicalize().ok()?;
    let mut relative = script.strip_prefix(&root).ok()?.iter();
    let version = relative.next()?.to_str()?;
    semver::Version::parse(version.strip_prefix('v').unwrap_or(version)).ok()?;
    if !relative.as_path().starts_with("lib/node_modules") || !super::is_executable(&script) {
        return None;
    }
    let bin = root.join(version).join("bin");
    let node = bin.join("node");
    if node.canonicalize().ok()? != node || !super::is_executable(&node) {
        return None;
    }
    let linked = super::builtin_defs().into_iter().any(|def| {
        def.binary_args.is_some()
            && bin.join(def.discovery_binary).canonicalize().ok().as_ref() == Some(&script)
    });
    linked.then_some(bin)
}

fn augmented_path(home: &Path, program: &Path, search: &str) -> Result<Option<String>, String> {
    let mut dirs: Vec<_> = std::env::split_paths(search).collect();
    let under_nvm = program.iter().any(|part| part == ".nvm");
    // The common case outside nvm needs neither a header read nor a Node probe.
    if (!under_nvm && dirs.iter().all(|dir| dir.is_absolute())) || !uses_env_node(program) {
        return Ok(None);
    }
    for dir in &dirs {
        // /usr/bin/env would resolve a relative entry in the project instead
        // of the directory used for the version probe. Do not run either.
        if !dir.is_absolute() {
            return Err("无法确认本机程序使用的 Node 位置，请检查命令搜索路径。".into());
        }
        if super::is_executable(&dir.join("node")) {
            return Ok(None);
        }
    }
    let Some(bin) = matching_bin(home, program) else {
        return Ok(None);
    };
    // Keep every existing command ahead of this installation's tools.
    dirs.push(bin);
    Ok(std::env::join_paths(dirs)
        .ok()
        .and_then(|path| path.into_string().ok()))
}

pub(crate) fn for_local_program(
    program: &Path,
    mut environment: HashMap<String, String>,
) -> Result<HashMap<String, String>, String> {
    // Command inherits the parent PATH when the login shell didn't supply one.
    let inherited = if environment.contains_key("PATH") {
        None
    } else {
        std::env::var("PATH").ok()
    };
    if let Some(path) = environment.get("PATH").or(inherited.as_ref())
        && let Some(augmented) =
            augmented_path(&super::home_dir().unwrap_or_default(), program, path)?
    {
        environment.insert("PATH".into(), augmented);
    }
    Ok(environment)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink, process::Command};

    fn executable(path: &Path, body: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
        crate::process_platform::set_executable(path).unwrap();
    }

    fn install(home: &Path, version: &str) -> (PathBuf, PathBuf) {
        let installation = home.join(".nvm/versions/node").join(version);
        let bin = installation.join("bin");
        let script = installation.join("lib/node_modules/opencode-ai/bin/opencode");
        executable(&script, "#!/usr/bin/env node\n");
        executable(&bin.join("node"), "#!/bin/sh\nprintf 'fixture %s' \"$2\"\n");
        symlink(&script, bin.join("opencode")).unwrap();
        (bin, script)
    }

    #[test]
    fn minimal_finder_path_runs_version_and_acp_from_the_matching_installation() {
        let home = tempfile::tempdir().unwrap();
        let home_path = home.path().canonicalize().unwrap().join("Home With Spaces");
        let (bin, program) = install(&home_path, "v22.0.0");
        let (other, _) = install(&home_path, "v24.0.0");
        let minimal = "/usr/bin:/bin:/usr/sbin:/sbin";
        let path = augmented_path(&home_path, &program, minimal)
            .unwrap()
            .unwrap();
        assert_eq!(path, format!("{minimal}:{}", bin.display()));
        for arg in ["--version", "acp"] {
            let output = Command::new(&program)
                .env("PATH", &path)
                .arg(arg)
                .output()
                .unwrap();
            assert!(output.status.success());
            assert_eq!(output.stdout, format!("fixture {arg}").as_bytes());
        }
        let through_link = augmented_path(&home_path, &bin.join("opencode"), minimal).unwrap();
        assert_eq!(through_link.as_ref(), Some(&path));
        assert_eq!(
            augmented_path(&home_path, &program, other.to_str().unwrap()).unwrap(),
            None
        );
    }

    #[test]
    fn local_script_must_not_resolve_node_from_the_project() {
        let home = tempfile::tempdir().unwrap();
        let home_path = home.path().canonicalize().unwrap();
        let (bin, program) = install(&home_path, "v22.0.0");
        for original in ["", ".", "/usr/bin::/bin", &format!(".:{}", bin.display())] {
            assert!(augmented_path(&home_path, &program, original).is_err());
        }
        let trusted_first = format!("{}:.", bin.display());
        assert_eq!(
            augmented_path(&home_path, &program, &trusted_first).unwrap(),
            None
        );
    }

    #[test]
    fn relative_node_lookup_is_blocked_outside_nvm_without_changing_safe_paths() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().canonicalize().unwrap();
        let script = home.join(".local/bin/opencode");
        let tools = home.join("existing tools");
        executable(&tools.join("node"), "#!/bin/sh\nexit 0\n");
        let env = |path: &str| {
            HashMap::from([
                ("PATH".to_owned(), path.to_owned()),
                ("UNCHANGED".to_owned(), "fixture".to_owned()),
            ])
        };
        for header in ["#!/usr/bin/env node\n", "#! /usr/bin/env\tnode\n"] {
            executable(&script, header);
            for path in ["", ".", "relative/bin", "/bin::/usr/bin"] {
                assert!(for_local_program(&script, env(path)).is_err());
            }
            for path in [format!("{}:.", tools.display()), "/usr/bin:/bin".into()] {
                let original = env(&path);
                assert_eq!(
                    for_local_program(&script, original.clone()).unwrap(),
                    original
                );
            }
        }
        for header in [
            "#!/bin/sh\n",
            "#!/usr/bin/env node-other\n",
            "#!/opt/bin/node\n",
        ] {
            executable(&script, header);
            assert_eq!(for_local_program(&script, env(".")).unwrap(), env("."));
        }
    }

    #[test]
    fn missing_or_redirected_nvm_node_does_not_enable_relative_lookup() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().canonicalize().unwrap();
        let (bin, program) = install(&home, "v22.0.0");
        let (other, _) = install(&home, "v24.0.0");
        fs::remove_file(bin.join("node")).unwrap();
        assert!(augmented_path(&home, &program, ".:/bin").is_err());
        symlink(other.join("node"), bin.join("node")).unwrap();
        assert!(augmented_path(&home, &program, ":/bin").is_err());
        assert_eq!(augmented_path(&home, &program, "/bin").unwrap(), None);
    }

    #[test]
    fn ignores_unrelated_programs_redirected_runtimes_and_untrusted_locations() {
        let home = tempfile::tempdir().unwrap();
        let home_path = home.path().canonicalize().unwrap();
        let (bin, program) = install(&home_path, "v22.0.0");
        let (_, project) = install(&home_path.join("project"), "v22.0.0");
        let (_, invalid) = install(&home_path, "unrecognized");
        let (other, _) = install(&home_path, "v24.0.0");
        let unrelated = program.with_file_name("other");
        executable(&unrelated, "#!/usr/bin/env node\n");
        for path in [&project, &invalid, &unrelated] {
            assert!(matching_bin(&home_path, path).is_none());
        }
        executable(&program, "#!/bin/sh\nexit 0\n");
        assert_eq!(augmented_path(&home_path, &program, "/bin").unwrap(), None);
        executable(&program, "#!/usr/bin/env node\n");
        fs::remove_file(bin.join("node")).unwrap();
        assert!(matching_bin(&home_path, &program).is_none());
        symlink(other.join("node"), bin.join("node")).unwrap();
        assert!(matching_bin(&home_path, &program).is_none());
    }
}
