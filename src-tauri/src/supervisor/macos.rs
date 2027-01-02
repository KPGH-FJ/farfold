//! Process supervision for agent connections.
//!
//! `app_data/pids.json` is a recovery hint for exact process identities.
//! Birth time, executable path and uid must still match before signaling.
//! Legacy entries never authorize termination. Normal connections retain their
//! actual Child through wait/reap; this file only covers interrupted app runs.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::logging;
pub(crate) const KILL: i32 = libc::SIGKILL;
pub(crate) const TERM: i32 = libc::SIGTERM;
pub(crate) const HANGUP: i32 = libc::SIGHUP;

/// Grace between SIGTERM and SIGKILL for leftover processes.
const TERM_GRACE: Duration = Duration::from_secs(2);
const STARTUP_REAP_BATCH: usize = 4;
const PROC_PGRP_ONLY: u32 = 2;
/// Serialize every `pids.json` read-modify-write.
static PIDS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProcessIdentity {
    started_sec: u64,
    started_usec: u64,
    executable: PathBuf,
    uid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PidEntry {
    pub pid: u32,
    pub agent_id: String,
    pub cwd: String,
    /// Informational launch command; never authorizes a signal.
    #[serde(default)]
    pub command: String,
    pub started_at: i64,
    /// Old records cannot authorize a signal. Never infer this from command names.
    #[serde(default)]
    pub identity: Option<ProcessIdentity>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or_default()
}

fn pids_path(data_dir: &Path) -> PathBuf {
    data_dir.join("pids.json")
}

fn read_pids(data_dir: &Path) -> std::io::Result<Vec<PidEntry>> {
    match std::fs::read(pids_path(data_dir)) {
        Ok(raw) => Ok(serde_json::from_slice(&raw)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error),
    }
}

fn write_pids(data_dir: &Path, entries: &[PidEntry]) -> std::io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(data_dir)?;
    serde_json::to_writer(file.as_file_mut(), entries)?;
    file.as_file().sync_all()?;
    file.persist(pids_path(data_dir))?;
    Ok(())
}

/// Register a spawned agent process. Called once per successful connect.
pub(crate) fn register_pid(
    data_dir: &Path,
    agent_id: &str,
    cwd: &str,
    command: &str,
    pid: u32,
) -> Result<PidEntry, String> {
    let identity = process_identity(pid).ok_or("无法确认连接进程的身份")?;
    let _guard = PIDS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut entries = read_pids(data_dir).map_err(|_| "无法读取已有连接进程记录")?;
    entries.retain(|entry| entry.pid != pid);
    let entry = PidEntry {
        pid,
        agent_id: agent_id.to_string(),
        cwd: cwd.to_string(),
        command: command.to_string(),
        started_at: now_millis(),
        identity: Some(identity),
    };
    entries.push(entry.clone());
    std::fs::create_dir_all(data_dir).map_err(|_| "无法保存连接进程")?;
    write_pids(data_dir, &entries).map_err(|_| "无法保存连接进程")?;
    Ok(entry)
}

/// Remove a process registration (connection dead/disconnected).
pub(crate) fn unregister_pid(data_dir: &Path, owned: &PidEntry) {
    let _guard = PIDS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let Ok(entries) = read_pids(data_dir) else {
        logging::warn(
            "supervisor",
            format_args!("retained unreadable process records"),
        );
        return;
    };
    let entries: Vec<PidEntry> = entries
        .into_iter()
        .filter(|entry| entry.pid != owned.pid || entry.identity != owned.identity)
        .collect();
    if write_pids(data_dir, &entries).is_err() {
        logging::warn(
            "supervisor",
            format_args!("could not update process records"),
        );
    }
}

fn process_identity(pid: u32) -> Option<ProcessIdentity> {
    process_identity_and_group(pid).map(|(identity, _)| identity)
}

fn process_identity_and_group(pid: u32) -> Option<(ProcessIdentity, u32)> {
    unsafe {
        let mut info: libc::proc_bsdinfo = std::mem::zeroed();
        let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
        let written = libc::proc_pidinfo(
            pid as i32,
            libc::PROC_PIDTBSDINFO,
            0,
            &mut info as *mut _ as *mut libc::c_void,
            size,
        );
        if written != size {
            return None;
        }
        Some((
            ProcessIdentity {
                started_sec: info.pbi_start_tvsec,
                started_usec: info.pbi_start_tvusec,
                executable: pid_exe_path(pid)?,
                uid: info.pbi_uid,
            },
            info.pbi_pgid,
        ))
    }
}

/// `(ppid, pgid)` for a live process, `None` when it is gone.
fn pid_info(pid: u32) -> Option<(u32, u32)> {
    unsafe {
        let mut info: libc::proc_bsdshortinfo = std::mem::zeroed();
        let size = std::mem::size_of::<libc::proc_bsdshortinfo>() as i32;
        let written = libc::proc_pidinfo(
            pid as i32,
            libc::PROC_PIDT_SHORTBSDINFO,
            0,
            &mut info as *mut _ as *mut libc::c_void,
            size,
        );
        (written == size).then_some((info.pbsi_ppid, info.pbsi_pgid))
    }
}

/// Executable path of `pid` via `proc_pidpath`, `None` when the process
/// is gone or the lookup fails.
pub(crate) fn pid_exe_path(pid: u32) -> Option<PathBuf> {
    unsafe {
        let mut buffer = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        let written = libc::proc_pidpath(
            pid as i32,
            buffer.as_mut_ptr() as *mut libc::c_void,
            buffer.len() as u32,
        );
        if written <= 0 {
            return None;
        }
        let end = buffer[..written as usize]
            .iter()
            .position(|byte| *byte == 0)
            .unwrap_or(written as usize);
        Some(PathBuf::from(
            String::from_utf8_lossy(&buffer[..end]).into_owned(),
        ))
    }
}

/// Full process identity prevents same-binary PID reuse from authorizing a kill.
fn identity_matches(entry: &PidEntry) -> bool {
    entry
        .identity
        .as_ref()
        .is_some_and(|expected| process_identity(entry.pid).as_ref() == Some(expected))
}

fn pid_alive(pid: u32) -> bool {
    unsafe {
        if libc::kill(pid as i32, 0) == 0 {
            return true;
        }
        *libc::__error() == libc::EPERM
    }
}

/// Signal the process group when `pid` is a group leader (all our agent
/// spawns are), else the single process.
fn signal_target(pid: u32, signal: i32, group: bool) {
    unsafe {
        if group {
            libc::kill(-(pid as i32), signal);
        } else {
            libc::kill(pid as i32, signal);
        }
    }
}

/// Only a live process owner may call these with the Child's exact process group.
pub(crate) fn signal_owned_group(pid: u32, signal: i32) {
    signal_target(pid, signal, true);
}
pub(crate) fn owned_group_alive(pid: u32) -> bool {
    unsafe { libc::kill(-(pid as i32), 0) == 0 || *libc::__error() == libc::EPERM }
}

/// Observe the exact Child without permitting reuse of its PID.
pub(crate) fn unreaped_child_status(pid: u32) -> std::io::Result<Option<std::process::ExitStatus>> {
    use std::os::unix::process::ExitStatusExt;

    let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
    let result = unsafe {
        libc::waitid(
            libc::P_PID,
            pid,
            &mut info,
            libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
        )
    };
    if result < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let observed = unsafe { info.si_pid() };
    if observed == 0 {
        return Ok(None);
    }
    if observed != pid as libc::pid_t {
        return Err(std::io::Error::other("unexpected child identity"));
    }
    let status = unsafe { info.si_status() };
    let raw = match info.si_code {
        libc::CLD_EXITED => status << 8,
        libc::CLD_KILLED => status,
        libc::CLD_DUMPED => status | 0x80,
        _ => return Err(std::io::Error::other("unexpected child wait status")),
    };
    Ok(Some(std::process::ExitStatus::from_raw(raw)))
}

/// Used only while holding the unreaped group leader. A partial or unavailable
/// observation cannot prove that the leader is the last member.
pub(crate) fn only_owned_group_leader(pid: u32) -> bool {
    let mut members = [0 as libc::pid_t; 2];
    let written = unsafe {
        libc::proc_listpids(
            PROC_PGRP_ONLY,
            pid,
            members.as_mut_ptr().cast(),
            std::mem::size_of_val(&members) as libc::c_int,
        )
    };
    written as usize == std::mem::size_of::<libc::pid_t>() && members[0] == pid as libc::pid_t
}

fn group_members(group: u32) -> Vec<(u32, ProcessIdentity)> {
    // Query only this group while its recorded leader still anchors it.
    let capacity = unsafe { libc::proc_listpids(PROC_PGRP_ONLY, group, std::ptr::null_mut(), 0) };
    if capacity <= 0 {
        return Vec::new();
    }
    let slot_size = std::mem::size_of::<libc::pid_t>();
    let mut pids = vec![0 as libc::pid_t; capacity as usize / slot_size];
    let buffer_size = std::mem::size_of_val(pids.as_slice()) as libc::c_int;
    let written = unsafe {
        libc::proc_listpids(PROC_PGRP_ONLY, group, pids.as_mut_ptr().cast(), buffer_size)
    };
    if written <= 0 {
        return Vec::new();
    }
    pids.truncate(written as usize / slot_size);
    pids.into_iter()
        .filter(|&pid| pid > 0 && pid as u32 != group)
        .filter_map(|pid| {
            let pid = pid as u32;
            let (identity, pgid) = process_identity_and_group(pid)?;
            (pgid == group).then_some((pid, identity))
        })
        .collect()
}

/// Recovery signals are authorized by the saved full identity, never a name.
fn terminate(entry: &PidEntry, group: bool, grace: Duration) {
    let leader_matches = || {
        process_identity_and_group(entry.pid).is_some_and(|(identity, pgid)| {
            entry.identity.as_ref() == Some(&identity) && (!group || pgid == entry.pid)
        })
    };
    if !leader_matches() {
        return;
    }
    let members = if group {
        let members = group_members(entry.pid);
        if !leader_matches() {
            return;
        }
        members
    } else {
        Vec::new()
    };
    signal_target(entry.pid, libc::SIGTERM, group);
    let started = std::time::Instant::now();
    let member_matches = |pid, expected: &ProcessIdentity| {
        process_identity_and_group(pid)
            .is_some_and(|(identity, pgid)| &identity == expected && pgid == entry.pid)
    };
    let alive = || {
        leader_matches()
            || members
                .iter()
                .any(|(pid, identity)| member_matches(*pid, identity))
    };
    while alive() && started.elapsed() < grace {
        std::thread::sleep(Duration::from_millis(25));
    }
    if leader_matches() {
        signal_target(entry.pid, libc::SIGKILL, group);
    } else {
        // The old numeric group alone cannot authorize another group signal.
        // Retire only still-identical members observed under the original leader.
        for (pid, identity) in &members {
            if member_matches(*pid, identity) {
                signal_target(*pid, libc::SIGKILL, false);
            }
        }
    }
    while alive() && started.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(25));
    }
}

/// A full identity must match, and this must be a leftover from an earlier app.
fn is_leftover(entry: &PidEntry, own_pid: u32) -> Option<bool> {
    let (ppid, pgid) = pid_info(entry.pid)?;
    if ppid == own_pid || !identity_matches(entry) {
        return Some(false);
    }
    Some(ppid == 1 || pgid == entry.pid)
}

fn reap_leftover(entry: &PidEntry, group: bool) {
    logging::warn(
        "supervisor",
        format_args!(
            "reaping leftover agent process {} ({} {})",
            entry.pid, entry.agent_id, entry.cwd
        ),
    );
    terminate(entry, group, TERM_GRACE);
}

/// Startup sweep only removes dead records. Unverifiable live records remain untouched.
pub(crate) fn startup_cleanup(data_dir: &Path) {
    let own_pid = std::process::id();
    let Ok(entries) = read_pids(data_dir) else {
        logging::warn(
            "supervisor",
            format_args!("skipped unreadable process records"),
        );
        return;
    };
    let mut group_ids = HashSet::new();
    let mut groups = Vec::new();
    let mut individuals = Vec::new();
    for entry in &entries {
        if is_leftover(entry, own_pid) != Some(true) {
            continue;
        }
        if pid_info(entry.pid).is_some_and(|(_, pgid)| pgid == entry.pid) {
            if group_ids.insert(entry.pid) {
                groups.push(entry);
            }
        } else {
            individuals.push(entry);
        }
    }
    // Each concurrent job has a distinct, re-verified group leader. An
    // individual may be a member of one of those groups; handle those later.
    for batch in groups.chunks(STARTUP_REAP_BATCH) {
        if let [entry] = batch {
            reap_leftover(entry, true);
            continue;
        }
        std::thread::scope(|scope| {
            for &entry in batch {
                if std::thread::Builder::new()
                    .spawn_scoped(scope, move || reap_leftover(entry, true))
                    .is_err()
                {
                    reap_leftover(entry, true);
                }
            }
        });
    }
    for entry in individuals {
        if is_leftover(entry, own_pid) == Some(true)
            && let Some((_, pgid)) = pid_info(entry.pid)
        {
            reap_leftover(entry, pgid == entry.pid);
        }
    }
    // Keep unverifiable live records as evidence; never promote legacy data to authority.
    let dead: Vec<_> = entries
        .into_iter()
        .filter(|entry| !pid_alive(entry.pid) && !owned_group_alive(entry.pid))
        .collect();
    if dead.is_empty() {
        return;
    }
    let _guard = PIDS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let Ok(mut current) = read_pids(data_dir) else {
        return;
    };
    current.retain(|entry| !dead.contains(entry));
    if write_pids(data_dir, &current).is_err() {
        logging::warn(
            "supervisor",
            format_args!("could not update process records"),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unreadable_records_survive_startup_registration_and_release() {
        let dir = tempfile::tempdir().unwrap();
        let pid = std::process::id();
        let entry = register_pid(dir.path(), "fixture", "/tmp", "/unused", pid).unwrap();
        let path = pids_path(dir.path());
        let partial = b"[{\"pid\":";
        std::fs::write(&path, partial).unwrap();
        startup_cleanup(dir.path());
        assert_eq!(std::fs::read(&path).unwrap(), partial);
        assert!(register_pid(dir.path(), "fixture", "/tmp", "/unused", pid).is_err());
        unregister_pid(dir.path(), &entry);
        assert_eq!(std::fs::read(path).unwrap(), partial);
    }

    #[test]
    fn register_and_unregister_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let pid = std::process::id();
        let owned = register_pid(dir.path(), "fixture", "/tmp", "/unused/launcher", pid).unwrap();
        assert!(identity_matches(&owned));
        assert_eq!(read_pids(dir.path()).unwrap().len(), 1);
        let mut wrong = owned.clone();
        wrong.identity.as_mut().unwrap().started_usec += 1;
        assert!(!identity_matches(&wrong));
        unregister_pid(dir.path(), &wrong);
        assert_eq!(read_pids(dir.path()).unwrap().len(), 1);
        unregister_pid(dir.path(), &owned);
        assert!(read_pids(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn pid_table_helpers() {
        let own = std::process::id();
        assert!(pid_alive(own));
        assert_eq!(pid_info(own).map(|(ppid, _)| ppid > 0), Some(true));
        assert!(!pid_alive(u32::MAX - 1));
    }

    #[test]
    fn leftover_detection() {
        let own = std::process::id();
        let dead = PidEntry {
            pid: u32::MAX - 1,
            agent_id: "a".to_string(),
            cwd: "/tmp".to_string(),
            command: String::new(),
            started_at: 0,
            identity: None,
        };
        assert_eq!(is_leftover(&dead, own), None);

        // A live legacy record remains untrusted even with the exact executable.
        let mut legacy = dead.clone();
        legacy.pid = own;
        legacy.command = pid_exe_path(own).unwrap().to_string_lossy().into_owned();
        assert_eq!(is_leftover(&legacy, own), Some(false));
        assert!(!identity_matches(&legacy));
    }

    #[test]
    fn exe_path_lookup_works() {
        // Our own exe resolves (test binary); a dead pid resolves None.
        assert!(pid_exe_path(std::process::id()).is_some());
        assert!(pid_exe_path(u32::MAX - 1).is_none());
        let identity = process_identity(std::process::id()).unwrap();
        assert_eq!(
            identity.executable,
            pid_exe_path(std::process::id()).unwrap()
        );
    }

    #[test]
    fn recovery_skips_live_legacy_and_same_binary_reused_identity() {
        let dir = tempfile::tempdir().unwrap();
        let pid = std::process::id();
        let mut stale = register_pid(dir.path(), "fixture", "/tmp", "fixture", pid).unwrap();
        stale.identity.as_mut().unwrap().started_usec += 1;
        write_pids(dir.path(), std::slice::from_ref(&stale)).unwrap();
        startup_cleanup(dir.path());
        assert!(pid_alive(pid));
        assert_eq!(read_pids(dir.path()).unwrap(), vec![stale.clone()]);
        stale.identity = None;
        write_pids(dir.path(), std::slice::from_ref(&stale)).unwrap();
        startup_cleanup(dir.path());
        assert_eq!(read_pids(dir.path()).unwrap(), vec![stale]);
    }

    #[test]
    fn recovery_skips_force_after_group_leader_identity_changes() {
        use std::os::unix::process::CommandExt;

        struct Fixture(std::process::Child);
        impl Drop for Fixture {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let ready = dir.path().join("ready");
        let mut fixture = Fixture(
            std::process::Command::new("/usr/bin/python3")
                .args([
                    "-c",
                    "import os, signal, sys, time\ndef replace(*_):\n os.execv('/bin/sleep', ['sleep', '60'])\nsignal.signal(signal.SIGTERM, replace)\nopen(sys.argv[1], 'w').close()\ntime.sleep(60)",
                ])
                .arg(&ready)
                .process_group(0)
                .spawn()
                .unwrap(),
        );
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while !ready.exists() {
            assert!(std::time::Instant::now() < deadline, "fixture not ready");
            std::thread::sleep(Duration::from_millis(5));
        }
        let pid = fixture.0.id();
        let entry = register_pid(dir.path(), "fixture", "/tmp", "/usr/bin/python3", pid).unwrap();

        terminate(&entry, true, Duration::from_millis(500));

        assert!(
            fixture.0.try_wait().unwrap().is_none(),
            "forced cleanup terminated a process after its saved identity changed"
        );
        assert_eq!(pid_info(pid).map(|(_, pgid)| pgid), Some(pid));
        assert_eq!(pid_exe_path(pid).as_deref(), Some(Path::new("/bin/sleep")));
        assert!(!identity_matches(&entry));
    }

    #[test]
    fn recovery_reaps_descendant_after_leader_exits_on_term() {
        use std::os::unix::process::{CommandExt, ExitStatusExt};
        struct Group {
            leader: std::process::Child,
            member: Option<(u32, ProcessIdentity)>,
        }
        impl Drop for Group {
            fn drop(&mut self) {
                if let Some((pid, identity)) = &self.member
                    && process_identity(*pid).as_ref() == Some(identity)
                {
                    signal_target(*pid, libc::SIGKILL, false);
                }
                if matches!(self.leader.try_wait(), Ok(None)) {
                    signal_owned_group(self.leader.id(), libc::SIGKILL);
                }
                let _ = self.leader.wait();
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let child_file = dir.path().join("child");
        let mut command = std::process::Command::new("/usr/bin/python3");
        command.args(["-c", "import os,sys,time,signal\npid=os.fork()\nif pid==0:\n signal.signal(signal.SIGTERM,signal.SIG_IGN)\n open(sys.argv[1],'w').write(str(os.getpid()))\ntime.sleep(60)"])
            .arg(&child_file).process_group(0);
        let mut group = Group {
            leader: command.spawn().unwrap(),
            member: None,
        };
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        let child = loop {
            if let Ok(raw) = std::fs::read_to_string(&child_file)
                && let Ok(pid) = raw.parse::<u32>()
                && pid > 0
            {
                break pid;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "child did not publish a complete PID"
            );
            std::thread::sleep(Duration::from_millis(5));
        };
        let leader = group.leader.id();
        let (identity, pgid) = process_identity_and_group(child).unwrap();
        assert_eq!(pgid, leader);
        group.member = Some((child, identity));
        let entry =
            register_pid(dir.path(), "fixture", "/tmp", "/usr/bin/python3", leader).unwrap();
        std::thread::scope(|scope| {
            scope.spawn(|| terminate(&entry, true, TERM_GRACE));
            let deadline = std::time::Instant::now() + TERM_GRACE;
            loop {
                if let Some(status) = group.leader.try_wait().unwrap() {
                    assert_eq!(status.signal(), Some(libc::SIGTERM));
                    assert!(pid_info(leader).is_none(), "leader was reaped");
                    assert!(
                        pid_info(child).is_some(),
                        "original child outlived the leader"
                    );
                    break;
                }
                assert!(std::time::Instant::now() < deadline, "leader did not exit");
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        // A terminated process can retain its PID until it is reaped.
        assert!(
            pid_info(child).is_none(),
            "owned descendant still running after recovery"
        );
    }

    #[test]
    fn independent_startup_groups_get_a_graceful_signal_before_waiting() {
        use std::io::{BufRead, BufReader};
        use std::process::{Child, Command, Stdio};

        const FIXTURE: &str = r#"
import pathlib, signal, subprocess, sys, time
work = pathlib.Path(sys.argv[1])
if len(sys.argv) > 2:
    label = sys.argv[2]
    def on_term(*_):
        (work / ("stop-" + label)).touch()
    signal.signal(signal.SIGTERM, on_term)
    print("ready", flush=True)
    deadline = time.monotonic() + 9
    while time.monotonic() < deadline:
        if (work / "stop-0").exists() and (work / "stop-1").exists():
            sys.exit(0)
        time.sleep(0.01)
    sys.exit(9)
children = [
    subprocess.Popen([sys.executable, __file__, str(work), str(index)],
        start_new_session=True, text=True, stdout=subprocess.PIPE)
    for index in range(2)
]
for child in children:
    assert child.stdout.readline().strip() == "ready"
print(" ".join(str(child.pid) for child in children), flush=True)
print(" ".join(str(child.wait()) for child in children), flush=True)
"#;
        let directory = tempfile::tempdir().unwrap();
        let script = directory.path().join("leftover_fixture.py");
        std::fs::write(&script, FIXTURE).unwrap();

        struct FixtureParent(Child);
        impl Drop for FixtureParent {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let mut fixture = FixtureParent(
            Command::new("/usr/bin/env")
                .arg("python3")
                .arg(&script)
                .arg(directory.path())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap(),
        );
        let mut stdout = BufReader::new(fixture.0.stdout.take().unwrap());
        let mut recorded = String::new();
        stdout.read_line(&mut recorded).unwrap();
        let pids: Vec<u32> = recorded
            .split_whitespace()
            .map(|pid| pid.parse().unwrap())
            .collect();
        assert_eq!(pids.len(), 2);
        for pid in pids {
            register_pid(directory.path(), "fixture", "/tmp", "fixture", pid).unwrap();
        }

        startup_cleanup(directory.path());
        let mut result = String::new();
        stdout.read_line(&mut result).unwrap();
        assert_eq!(result.trim(), "0 0");
        assert!(read_pids(directory.path()).unwrap().is_empty());
        assert!(fixture.0.wait().unwrap().success());
    }

    #[test]
    fn tmp_cleanup_preserves_unowned_farfold_entries() {
        let dir = tempfile::tempdir().expect("tempdir");
        let stale = dir.path().join("farfold-old");
        let fresh = dir.path().join("farfold-new");
        let other = dir.path().join("other-dir");
        std::fs::create_dir_all(&stale).unwrap();
        std::fs::create_dir_all(&fresh).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        // Age the stale dir beyond the cutoff via `touch -t`.
        let old = SystemTime::now() - Duration::from_secs(7200);
        let stamp = {
            let t = old.duration_since(UNIX_EPOCH).unwrap().as_secs() as i64;
            let days = t.div_euclid(86_400);
            let secs_of_day = t.rem_euclid(86_400);
            let (y, m, d) = crate::logging::civil_from_days(days);
            format!(
                "{y:04}{m:02}{d:02}{:02}{:02}.{:02}",
                secs_of_day / 3600,
                (secs_of_day % 3600) / 60,
                secs_of_day % 60
            )
        };
        let status = std::process::Command::new("touch")
            .arg("-t")
            .arg(stamp)
            .arg(&stale)
            .status()
            .expect("touch");
        assert!(status.success());
        startup_cleanup(dir.path());
        assert!(stale.exists());
        assert!(fresh.exists());
        assert!(other.exists());
    }
}
