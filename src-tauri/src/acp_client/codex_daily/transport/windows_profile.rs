//! Inspect only the dedicated working profile. A child junction or hard link
//! can otherwise redirect the official client's own writes into original data.
//! Enumeration uses held parents, never follows a link or opens file contents.
use crate::file_access::{self, PinnedPath};
use std::{ffi::OsString, os::windows::ffi::OsStringExt, sync::atomic::AtomicBool};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
};

const MAX_DEPTH: usize = 16;
const MAX_DIRECTORIES: usize = 2048;
const MAX_ENTRIES: u64 = 32768;

pub(super) fn verify(directory: &PinnedPath) -> Option<Vec<PinnedPath>> {
    let mut directories = Vec::new();
    let mut remaining = MAX_ENTRIES;
    inspect(directory, &mut directories, 0, &mut remaining)?;
    Some(directories)
}

fn inspect(
    parent: &PinnedPath,
    directories: &mut Vec<PinnedPath>,
    depth: usize,
    remaining: &mut u64,
) -> Option<()> {
    if depth > MAX_DEPTH {
        return None;
    }
    let before = file_access::stamp(parent.file()).ok()?;
    file_access::private_owner(parent.file()).ok()?;
    let children =
        file_access::directory_entries(parent, *remaining, &AtomicBool::new(false)).ok()?;
    *remaining = remaining.checked_sub(children.len() as u64)?;
    for (raw, entry) in children {
        if entry.reparse_tag.is_some() || entry.attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return None;
        }
        if entry.attributes & FILE_ATTRIBUTE_DIRECTORY != 0 {
            if directories.len() + depth >= MAX_DIRECTORIES {
                return None;
            }
            let directory = parent.child(&raw, true).ok()?;
            if *directory.identity() != entry.identity {
                return None;
            }
            inspect(&directory, directories, depth + 1, remaining)?;
            directories.push(directory);
        } else {
            let name = OsString::from_wide(&raw);
            let file = file_access::private_metadata(parent.file(), &name).ok()??;
            if file.identity != entry.identity {
                return None;
            }
        }
    }
    parent.verify().ok()?;
    (file_access::stamp(parent.file()).ok()? == before).then_some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn private_history_must_not_alias_original_files_or_directories() {
        let root = super::super::offline::private_fixture(
            &["profile", "profile/sessions", "profile/sessions/2026"],
            &["profile/sessions/2026/rollout.jsonl", "original"],
        );
        let profile = root.path().join("profile");
        let nested = profile.join("sessions").join("2026");
        let history = nested.join("rollout.jsonl");
        fs::write(&history, "synthetic").unwrap();
        let pin = PinnedPath::directory(&profile).unwrap();
        let held = verify(&pin).unwrap();
        assert_eq!(held.len(), 2);
        assert!(fs::rename(&nested, profile.join("retired")).is_err());
        drop(held);
        let original = root.path().join("original");
        fs::write(&original, "untouched").unwrap();
        fs::hard_link(&original, nested.join("alias")).unwrap();
        assert!(verify(&pin).is_none());
        fs::remove_file(nested.join("alias")).unwrap();
        assert_eq!(fs::read(&original).unwrap(), b"untouched");
        assert!(verify(&pin).is_some());
        let mut remaining = 2;
        assert!(inspect(&pin, &mut Vec::new(), 0, &mut remaining).is_none());
        let mut entries = MAX_ENTRIES;
        assert!(inspect(&pin, &mut Vec::new(), MAX_DEPTH, &mut entries).is_none());
    }

    #[test]
    fn launch_files_are_checked_on_each_admission() {
        let root = crate::test_support::tempdir().unwrap();
        let pin = PinnedPath::directory(root.path()).unwrap();
        let safe = || super::super::no_overrides(&pin);
        assert!(safe());
        for name in [".Env", "environments.toml"] {
            let path = root.path().join(name);
            fs::write(&path, b"controlled").unwrap();
            assert!(!safe());
            fs::remove_file(path).unwrap();
            assert!(safe());
        }
    }
}
