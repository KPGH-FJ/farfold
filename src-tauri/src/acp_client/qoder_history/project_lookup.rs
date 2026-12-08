//! Metadata-only candidate selection for Qoder's default discovery page.
use super::{
    super::read::{MAX_DEFAULT_LOCATIONS, uuid},
    MAX_HISTORY, Reason, Watched, project_name,
};
use crate::file_access;
use std::{
    collections::HashMap,
    ffi::{CStr, CString, OsStr},
    fs::File,
    io,
    mem::MaybeUninit,
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{ffi::OsStrExt, fs::MetadataExt},
    },
    path::{Path, PathBuf},
};

const MAX_PROJECT_ENTRIES: usize = 512;
const MAX_BUCKET_ENTRIES: usize = 8192;
const MAX_TRANSCRIPT_ENTRIES: usize = 32_768;

struct Directory {
    path: PathBuf,
    file: File,
    stamp: file_access::Stamp,
}

impl Directory {
    fn new(path: PathBuf, file: File, uid: u32) -> Result<Self, Reason> {
        let meta = file.metadata().map_err(|_| Reason::Unavailable)?;
        if !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o022 != 0 {
            return Err(Reason::Unavailable);
        }
        let stamp = file_access::stamp(&file).map_err(|_| Reason::Unavailable)?;
        Ok(Self { path, file, stamp })
    }

    fn current(&self) -> bool {
        file_access::stamp(&self.file).ok().as_ref() == Some(&self.stamp)
            && directory_stamp(&self.path).as_ref() == Some(&self.stamp)
    }
}

fn directory_stamp(path: &Path) -> Option<file_access::Stamp> {
    file_access::open_directory(path)
        .and_then(|file| file_access::stamp(&file))
        .ok()
}

pub(super) struct Projects {
    root: Directory,
    buckets: Vec<(PathBuf, file_access::Stamp)>,
}

impl Projects {
    pub(super) fn root(&self) -> &Path {
        &self.root.path
    }

    pub(super) fn current(&self) -> bool {
        // Include buckets without a match. Changes to any directory entry can
        // invalidate uniqueness, without retaining hundreds of open descriptors.
        self.root.current()
            && self
                .buckets
                .iter()
                .all(|(path, stamp)| directory_stamp(path).as_ref() == Some(stamp))
    }
}

struct Entries(*mut libc::DIR);

impl Drop for Entries {
    fn drop(&mut self) {
        // SAFETY: `fdopendir` transferred ownership to this stream.
        unsafe { libc::closedir(self.0) };
    }
}

fn entries(directory: &File, limit: usize) -> Result<Vec<CString>, Reason> {
    // The held directory may be O_SEARCH. Reopen only `.` through that handle.
    // SAFETY: live directory descriptor and a constant NUL-terminated name.
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            c".".as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(Reason::Unavailable);
    }
    // SAFETY: valid, owned fd. Successful fdopendir takes its ownership.
    let stream = unsafe { libc::fdopendir(fd) };
    if stream.is_null() {
        // SAFETY: the failed fdopendir left fd with its original owner.
        unsafe { libc::close(fd) };
        return Err(Reason::Unavailable);
    }
    let stream = Entries(stream);
    let mut entries = Vec::new();
    loop {
        // SAFETY: live stream and the current thread's errno slot.
        let entry = unsafe {
            *libc::__error() = 0;
            libc::readdir(stream.0)
        };
        if entry.is_null() {
            return if io::Error::last_os_error().raw_os_error() == Some(0) {
                Ok(entries)
            } else {
                Err(Reason::Unavailable)
            };
        }
        // SAFETY: a successful Darwin readdir gives a terminated d_name until the next call.
        let name = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) };
        if matches!(name.to_bytes(), b"." | b"..") {
            continue;
        }
        if name.to_bytes().is_empty() || name.to_bytes().contains(&b'/') {
            return Err(Reason::Invalid);
        }
        if entries.len() >= limit {
            return Err(Reason::Limit);
        }
        entries.push(name.to_owned());
    }
}

fn metadata(parent: &File, name: &CStr) -> io::Result<Option<libc::stat>> {
    let mut value = MaybeUninit::uninit();
    // SAFETY: live parent and one terminated name, with links explicitly not followed.
    if unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            value.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } == 0
    {
        // SAFETY: successful fstatat initialized the value.
        return Ok(Some(unsafe { value.assume_init() }));
    }
    let error = io::Error::last_os_error();
    if error.raw_os_error() == Some(libc::ENOENT) {
        Ok(None)
    } else {
        Err(error)
    }
}

fn open_bucket(
    root: &Directory,
    name: &CStr,
    meta: &libc::stat,
    uid: u32,
) -> Result<Directory, Reason> {
    // SAFETY: live root and one terminated filename; ownership is transferred once to File.
    let fd = unsafe {
        libc::openat(
            root.file.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(Reason::Changed);
    }
    // SAFETY: fd is a new, owned descriptor returned by openat.
    let file = unsafe { File::from_raw_fd(fd) };
    let opened = file.metadata().map_err(|_| Reason::Unavailable)?;
    if opened.dev() != meta.st_dev as u64 || opened.ino() != meta.st_ino {
        return Err(Reason::Changed);
    }
    Directory::new(
        root.path.join(OsStr::from_bytes(name.to_bytes())),
        file,
        uid,
    )
}

struct Candidate {
    path: PathBuf,
    snapshot: libc::stat,
}

impl Candidate {
    fn watched(self, remaining: u64, uid: u32) -> Option<Watched> {
        let value = Watched::capture(self.path, remaining)?;
        let opened = value.file.metadata().ok()?;
        (opened.dev() == self.snapshot.st_dev as u64
            && opened.ino() == self.snapshot.st_ino
            && opened.len() == self.snapshot.st_size as u64
            && opened.uid() == uid
            && opened.mode() & 0o022 == 0
            && value.stamp.links == 1)
            .then_some(value)
    }
}

pub(super) fn resolve<'a>(
    profile: &Path,
    ids: impl IntoIterator<Item = &'a str>,
) -> Result<(Projects, Vec<(String, Watched)>), Reason> {
    let ids: Vec<_> = ids.into_iter().take(MAX_DEFAULT_LOCATIONS + 1).collect();
    let targets: HashMap<_, _> = ids
        .iter()
        .map(|id| (id.to_ascii_lowercase(), *id))
        .collect();
    if ids.len() > MAX_DEFAULT_LOCATIONS
        || ids.len() != targets.len()
        || ids.iter().any(|id| !uuid(id))
    {
        return Err(Reason::Invalid);
    }
    let path = profile.join("projects");
    let file = file_access::open_directory(&path).map_err(|_| Reason::Unavailable)?;
    // SAFETY: the OS getter takes no arguments and has no memory side effects.
    let uid = unsafe { libc::geteuid() };
    let root = Directory::new(path, file, uid)?;
    let mut buckets = Vec::new();
    let mut found = HashMap::new();
    let mut remaining_entries = MAX_TRANSCRIPT_ENTRIES;
    for name in entries(&root.file, MAX_PROJECT_ENTRIES)? {
        let meta = metadata(&root.file, &name)
            .map_err(|_| Reason::Unavailable)?
            .ok_or(Reason::Changed)?;
        match meta.st_mode & libc::S_IFMT {
            libc::S_IFDIR => {}
            // A redirect could conceal a second copy of any requested UUID.
            libc::S_IFLNK => return Err(Reason::Unavailable),
            _ => continue,
        }
        let bucket = open_bucket(&root, &name, &meta, uid)?;
        let names = entries(&bucket.file, remaining_entries.min(MAX_BUCKET_ENTRIES))?;
        remaining_entries -= names.len();
        for name in names {
            let leaf = name.to_bytes();
            if leaf.len() != 42 || !leaf[36..].eq_ignore_ascii_case(b".jsonl") {
                continue;
            }
            let Ok(leaf_id) = std::str::from_utf8(&leaf[..36]) else {
                continue;
            };
            let Some(id) = targets.get(&leaf_id.to_ascii_lowercase()).copied() else {
                continue;
            };
            // Examining the actual name prevents an insensitive filesystem
            // from turning another spelling into an authorized exact path.
            let candidate = if id == leaf_id && &leaf[36..] == b".jsonl" {
                metadata(&bucket.file, &name)
                    .ok()
                    .flatten()
                    .filter(|meta| {
                        meta.st_mode & libc::S_IFMT == libc::S_IFREG
                            && meta.st_mode & 0o022 == 0
                            && meta.st_uid == uid
                            && meta.st_nlink == 1
                            && u64::try_from(meta.st_size).is_ok_and(|size| size <= MAX_HISTORY)
                    })
                    .map(|snapshot| Candidate {
                        path: bucket.path.join(OsStr::from_bytes(leaf)),
                        snapshot,
                    })
            } else {
                None
            };
            // A second spelling, unsafe matching entry or uninspectable
            // candidate precludes even a valid copy in another bucket.
            found
                .entry(id)
                .and_modify(|value| *value = None)
                .or_insert(candidate);
        }
        buckets.push((bucket.path, bucket.stamp));
    }
    let projects = Projects { root, buckets };
    let mut remaining = MAX_HISTORY;
    let mut transcripts = Vec::new();
    for id in ids {
        if let Some(Some(candidate)) = found.remove(id)
            && let Some(watched) = candidate.watched(remaining, uid)
        {
            remaining -= watched.stamp.size;
            transcripts.push((id.to_owned(), watched));
        }
    }
    if !projects.current() {
        return Err(Reason::Changed);
    }
    Ok((projects, transcripts))
}

pub(super) fn cwd_matches(
    profile: &Path,
    transcripts: &[(String, Watched)],
    id: &str,
    cwd: &str,
) -> bool {
    let path = Path::new(cwd);
    if cwd.len() > 4096 || !path.is_absolute() {
        return false;
    }
    let want = profile.join("projects").join(project_name(cwd));
    // Check the exact bucket before consulting the SDK-reported filesystem location.
    transcripts
        .iter()
        .any(|(known, file)| known == id && file.path.parent() == Some(want.as_path()))
        && path.canonicalize().ok().as_deref() == Some(path)
        && file_access::open_directory(path).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    const A: &str = "3c63e3cc-347c-4eab-ad50-b8b2a4517636";
    const B: &str = "0dc1952a-37c8-49e3-b0da-9123a44bd9f7";

    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let profile = temp.path().canonicalize().unwrap();
        let cwd = profile.join("workspace");
        fs::create_dir(&cwd).unwrap();
        let bucket = profile
            .join("projects")
            .join(project_name(cwd.to_str().unwrap()));
        let sibling = profile.join("projects/second");
        fs::create_dir_all(&bucket).unwrap();
        fs::create_dir(&sibling).unwrap();
        (temp, cwd, bucket, sibling)
    }

    fn record(bucket: &Path, id: &str) -> PathBuf {
        let path = bucket.join(format!("{id}.jsonl"));
        fs::write(
            &path,
            "invalid JSON, intentionally never parsed by the scanner",
        )
        .unwrap();
        path
    }

    #[test]
    fn exact_real_bucket_maps_only_requested_ids_without_reading_records() {
        let (temp, cwd, bucket, sibling) = fixture();
        record(&bucket, A);
        record(&sibling, B);
        let profile = temp.path().canonicalize().unwrap();
        let (state, found) = resolve(&profile, [A]).unwrap();
        assert!(state.current());
        assert_eq!(found.len(), 1);
        assert!(cwd_matches(&profile, &found, A, cwd.to_str().unwrap()));
        assert!(!cwd_matches(&profile, &found, A, sibling.to_str().unwrap()));
        assert!(!cwd_matches(&profile, &found, B, cwd.to_str().unwrap()));
        record(&sibling, A);
        assert!(!state.current());
        assert!(resolve(&profile, [A]).unwrap().1.is_empty());
    }

    #[test]
    fn ambiguous_spelling_and_unsafe_exact_files_do_not_hide_other_valid_ids() {
        let (temp, _, bucket, sibling) = fixture();
        let profile = temp.path().canonicalize().unwrap();
        let source = record(&bucket, A);
        record(&bucket, B);
        record(&sibling, &A.to_ascii_uppercase());
        assert_eq!(resolve(&profile, [A, B]).unwrap().1[0].0, B);
        fs::remove_file(sibling.join(format!("{}.jsonl", A.to_ascii_uppercase()))).unwrap();
        symlink(&source, sibling.join(format!("{A}.jsonl"))).unwrap();
        let (_, found) = resolve(&profile, [A, B]).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].0, B);
        fs::remove_file(sibling.join(format!("{A}.jsonl"))).unwrap();
        fs::hard_link(&source, profile.join("record-alias")).unwrap();
        assert!(resolve(&profile, [A]).unwrap().1.is_empty());
        assert!(matches!(
            resolve(&profile, [A, &A.to_ascii_uppercase()]),
            Err(Reason::Invalid)
        ));
    }

    #[test]
    fn directory_alias_and_bounds_fail_closed() {
        let (temp, _, bucket, sibling) = fixture();
        let profile = temp.path().canonicalize().unwrap();
        let root = file_access::open_directory(&profile.join("projects")).unwrap();
        assert_eq!(entries(&root, 1), Err(Reason::Limit));
        fs::File::options()
            .write(true)
            .open(record(&bucket, A))
            .unwrap()
            .set_len(MAX_HISTORY + 1)
            .unwrap();
        assert!(resolve(&profile, [A]).unwrap().1.is_empty());
        symlink(&sibling, profile.join("projects/redirect")).unwrap();
        assert!(matches!(resolve(&profile, [A]), Err(Reason::Unavailable)));
    }
}
