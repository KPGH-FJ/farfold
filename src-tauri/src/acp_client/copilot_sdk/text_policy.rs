//! Scope the vendor process to its history and one selected text relay.
use std::{collections::BTreeSet, io::ErrorKind, num::NonZeroU16, path::Path};

use crate::acp_client::{
    extension_inventory::{Code, Result},
    official_preflight::offline::quote,
};

pub(super) struct Paths<'a> {
    pub program: &'a Path,
    pub vendor_home: &'a Path,
    pub cache: &'a Path,
    pub temp: &'a Path,
    pub cwd: &'a Path,
}

pub(super) enum Access {
    Reader,
    WarmCache,
    Writer { inference_port: NonZeroU16 },
}

pub(super) fn policy(paths: &Paths<'_>, access: Access) -> Result<String> {
    let canonical = |path: &Path| {
        path.is_absolute() && path.canonicalize().is_ok_and(|current| current == path)
    };
    let directory = |path: &Path| canonical(path) && path.parent().is_some() && path.is_dir();
    let package = paths.program.parent().ok_or(Code::EntryUnverified)?;
    let history = paths.vendor_home.join("session-state");
    let history_available = match history.symlink_metadata() {
        Ok(_) => directory(&history),
        Err(error) => error.kind() == ErrorKind::NotFound,
    };
    if !canonical(paths.program)
        || !paths.program.is_file()
        || ![package, paths.vendor_home, paths.cache, paths.temp]
            .into_iter()
            .all(directory)
        || !canonical(paths.cwd)
        || !paths.cwd.is_dir()
        || !history_available
        || [package, paths.vendor_home, paths.cache]
            .into_iter()
            .any(|path| path.starts_with(paths.temp) || paths.temp.starts_with(path))
        || [package, paths.cache]
            .into_iter()
            .any(|path| path.starts_with(&history) || history.starts_with(path))
    {
        return Err(Code::EntryUnverified.into());
    }

    let mut rules = vec![
        "(version 1)".into(),
        "(deny default)".into(),
        "(allow process-fork sysctl-read)".into(),
        "(allow signal (target children) (target same-sandbox))".into(),
        "(deny mach-lookup (global-name \"com.apple.securityd.xpc\") (global-name \"com.apple.SecurityServer\"))".into(),
        "(allow file-read* (require-all (subpath \"/System\") (require-not (subpath \"/System/Volumes\"))) (subpath \"/usr/lib\") (subpath \"/usr/share\") (subpath \"/private/etc\") (subpath \"/private/var/db/timezone\") (literal \"/dev/null\") (literal \"/dev/random\") (literal \"/dev/urandom\"))".into(),
        "(allow file-read-data (literal \"/\"))".into(),
        format!("(allow process-exec (literal {}))", quote(paths.program)?),
    ];
    for path in [package, paths.cache, paths.temp, history.as_path()] {
        rules.push(format!("(allow file-read* (subpath {}))", quote(path)?));
    }
    let ancestor_metadata: BTreeSet<_> = [package, paths.cache, paths.temp, paths.cwd, &history]
        .into_iter()
        .flat_map(Path::ancestors)
        .collect();
    for path in ancestor_metadata {
        rules.push(format!(
            "(allow file-read-metadata (literal {}))",
            quote(path)?
        ));
    }
    rules.push(format!(
        "(allow file-write* (subpath {}))",
        quote(paths.temp)?
    ));
    rules.push(format!(
        "(allow file-map-executable (subpath {}))",
        quote(paths.cache)?
    ));
    match access {
        Access::Reader => {}
        Access::WarmCache => {
            rules.push(format!(
                "(allow file-write* (subpath {}))",
                quote(paths.cache)?
            ));
        }
        Access::Writer { inference_port } => {
            rules.push(format!(
                "(allow file-write* (subpath {}))",
                quote(&history)?
            ));
            rules.push(format!(
                "(allow network-outbound (remote tcp \"localhost:{inference_port}\"))"
            ));
        }
    }
    Ok(rules.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn reader_writes_only_scratch_and_writer_reaches_one_loopback_port() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        for name in ["official", "vendor", "cache", "scratch", "work"] {
            fs::create_dir(root.join(name)).unwrap();
        }
        let program = root.join("official/copilot");
        fs::write(&program, b"fixture").unwrap();
        let home = root.join("vendor");
        let temp = root.join("scratch");
        let paths = Paths {
            program: &program,
            vendor_home: &home,
            cache: &root.join("cache"),
            temp: &temp,
            cwd: &root.join("work"),
        };
        let reader = policy(&paths, Access::Reader).unwrap();
        assert!(!reader.contains("network-outbound"));
        assert_eq!(reader.matches("allow file-write").count(), 1);
        let warm = policy(&paths, Access::WarmCache).unwrap();
        assert_eq!(
            warm,
            format!(
                "{reader}\n(allow file-write* (subpath {}))",
                quote(paths.cache).unwrap()
            )
        );
        assert!(reader.contains(&format!(
            "(allow file-write* (subpath {}))",
            quote(&temp).unwrap()
        )));
        let writer = policy(
            &paths,
            Access::Writer {
                inference_port: NonZeroU16::new(51234).unwrap(),
            },
        )
        .unwrap();
        assert_eq!(writer.matches("network-outbound").count(), 1);
        assert!(writer.contains("(remote tcp \"localhost:51234\")"));
        assert!(writer.contains(&format!(
            "(allow file-write* (subpath {}))",
            quote(&home.join("session-state")).unwrap()
        )));
        let unsafe_scope = Paths {
            temp: &home,
            ..paths
        };
        assert!(policy(&unsafe_scope, Access::Reader).is_err());
    }
}
