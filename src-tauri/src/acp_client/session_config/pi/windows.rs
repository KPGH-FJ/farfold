//! Pi derives a directory name from cwd, replacing separators and colons.
//! A verbatim drive prefix leaves a literal '?' in that name on Windows.
use crate::file_access::PinnedPath;
use std::path::Path;

pub(in crate::acp_client::session_config) fn verified_drive(cwd: &Path) -> Option<&Path> {
    let text = cwd.to_str()?;
    let plain = Path::new(text.strip_prefix(r"\\?\").unwrap_or(text));
    let selected = PinnedPath::directory(cwd).ok()?;
    // Reject alternate spellings (including aliases, reserved names, UNC
    // and normalization changes) instead of trying another working folder.
    if selected.path.strip_prefix(r"\\?\")? != plain.to_str()?
        || plain.canonicalize().ok()?.as_os_str() != std::ffi::OsStr::new(&selected.path)
    {
        return None;
    }
    let reopened = PinnedPath::directory(plain).ok()?;
    if reopened.guid_path != selected.guid_path || reopened.identity() != selected.identity() {
        return None;
    }
    selected.verify().ok()?;
    Some(plain)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acp_client::{session_config::Dialect, transient_mcp::session_params};

    #[test]
    fn original_directory_for_new_load_and_exact_history_filter() {
        let root = crate::test_support::tempdir().unwrap();
        let plain = root.path().join("中文 sample");
        std::fs::create_dir(&plain).unwrap();
        let canonical = plain.canonicalize().unwrap();
        let pi = Dialect::PiAcp;
        let wire = pi.wire_cwd(&canonical).unwrap();
        assert_eq!(wire, plain);
        assert_eq!(pi.wire_cwd(&plain).unwrap(), wire);
        assert_eq!(wire.canonicalize().unwrap(), canonical);
        assert_eq!(Dialect::Standard.wire_cwd(&canonical).unwrap(), canonical);
        for id in [None, Some("original")] {
            let params = session_params(wire, id, None);
            assert_eq!(params["cwd"].as_str(), plain.to_str());
            assert_eq!(params["sessionId"].as_str(), id);
            assert_eq!(params["mcpServers"], serde_json::json!([]));
        }

        // Simulate the directory naming rule without starting a real Agent.
        let name = |path: &Path| {
            let text = path.to_str().unwrap();
            let tail = text.strip_prefix('\\').unwrap_or(text);
            format!("--{}--", tail.replace(['\\', '/', ':'], "-"))
        };
        assert!(name(&canonical).contains('?'));
        assert!(std::fs::create_dir(root.path().join(name(&canonical))).is_err());
        std::fs::create_dir(root.path().join(name(wire))).unwrap();
    }

    #[test]
    fn refuses_unverified_pi_locations_without_changing_other_agents() {
        let root = crate::test_support::tempdir().unwrap();
        let file = root.path().join("file");
        std::fs::write(&file, "test").unwrap();
        for invalid in [
            file,
            root.path().join("absent"),
            root.path().join("trailing."),
            root.path().join("NUL"),
            root.path().join("data:stream"),
            Path::new(r"\\?\UNC\host\share").to_owned(),
            Path::new(r"C:relative").to_owned(),
        ] {
            assert!(Dialect::PiAcp.wire_cwd(&invalid).is_err());
            assert_eq!(Dialect::Standard.wire_cwd(&invalid).unwrap(), invalid);
        }
    }
}
