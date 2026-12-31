//! Only authenticated jobs started by this process are eligible. Capture
//! at initialize, retain the process objects, and never rediscover a worker
//! from an incoming connection or from a PID provided by the Agent.
#[path = "service_peer/query.rs"]
mod query;
use super::{Handle, Job, current_members, groups};
use query::Query;
use std::{
    ffi::OsString,
    net::{Ipv4Addr, TcpStream},
    os::windows::{ffi::OsStringExt, io::AsRawSocket},
    path::{Path, PathBuf},
    sync::{Weak, atomic::Ordering},
};
use windows::{
    Win32::{
        Foundation::{HLOCAL, LocalFree},
        UI::Shell::CommandLineToArgvW,
    },
    core::{BSTR, PCWSTR},
};
use windows_sys::Win32::{
    Foundation::{FILETIME, WAIT_TIMEOUT},
    Networking::WinSock::{SIO_TCP_INFO, TCP_INFO_v0, TCPSTATE_ESTABLISHED, WSAIoctl},
    System::Threading::{GetProcessTimes, QueryFullProcessImageNameW, WaitForSingleObject},
};

struct Member {
    pid: u32,
    process: Handle,
}
pub(crate) struct Worker {
    job: Weak<Job>,
    agent: Member,
    service: Option<Member>,
}

fn alive(handle: &Handle) -> bool {
    // SAFETY: the original process object stays open throughout the query.
    unsafe { WaitForSingleObject(handle.0, 0) == WAIT_TIMEOUT }
}

fn created(handle: &Handle) -> Option<u64> {
    let mut creation = FILETIME::default();
    let mut exit = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    // SAFETY: the four output values are independent writable FILETIMEs.
    let ok = unsafe { GetProcessTimes(handle.0, &mut creation, &mut exit, &mut kernel, &mut user) };
    (ok != 0).then_some(((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64)
}

fn image_path(handle: &Handle) -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let mut size = buffer.len() as u32;
    // SAFETY: capacity is in WCHARs, not bytes.
    if unsafe { QueryFullProcessImageNameW(handle.0, 0, buffer.as_mut_ptr(), &mut size) } == 0 {
        return None;
    }
    PathBuf::from(OsString::from_wide(buffer.get(..size as usize)?))
        .canonicalize()
        .ok()
}

fn standalone(line: &BSTR) -> bool {
    if line.is_empty() || line.contains(&0) {
        return false;
    }
    let mut count = 0;
    // SAFETY: BSTR is null terminated. CommandLineToArgvW returns one
    // LocalFree-owned allocation for all pointers and strings.
    unsafe {
        let args = CommandLineToArgvW(PCWSTR(line.as_ptr()), &mut count);
        if args.is_null() {
            return false;
        }
        let matches = count == 5
            && ["serve", "--stdio", "--port", "0"]
                .into_iter()
                .enumerate()
                .all(|(idx, expected)| {
                    (*args.add(idx + 1))
                        .as_wide()
                        .iter()
                        .copied()
                        .eq(expected.encode_utf16())
                });
        let _ = LocalFree(Some(HLOCAL(args.cast())));
        matches
    }
}

fn established(socket: &TcpStream) -> bool {
    let version = 0u32;
    let mut data = TCP_INFO_v0::default();
    let mut returned = 0;
    let size = std::mem::size_of_val(&data) as u32;
    // SAFETY: synchronous read of this retained socket. Both buffers and
    // the returned byte count live until WSAIoctl returns.
    let result = unsafe {
        WSAIoctl(
            socket.as_raw_socket() as _,
            SIO_TCP_INFO,
            (&raw const version).cast(),
            4,
            (&raw mut data).cast(),
            size,
            &mut returned,
            std::ptr::null_mut(),
            None,
        )
    };
    result == 0 && returned == size && data.State == TCPSTATE_ESTABLISHED
}

impl Worker {
    pub(crate) fn capture(helper: u32, image: &Path, separate: bool) -> Option<Self> {
        if helper == 0 || !image.is_absolute() {
            return None;
        }
        let job = groups().lock().ok()?.get(&helper)?.upgrade()?;
        let leader = job.leader.get()?;
        if leader.pid != helper || !alive(&leader.handle) {
            return None;
        }
        let image = image.canonicalize().ok()?;
        let query = Query::processes()?;
        let mut candidates = Vec::new();
        for (pid, process) in current_members::service_members(job.handle.0)? {
            if pid != helper && image_path(&process)? == image {
                candidates.push((query.parent(pid)?, Member { pid, process }));
            }
        }
        let mut child = |parent: u32, origin: &Handle| -> Option<Member> {
            let mut matches = candidates
                .iter()
                .enumerate()
                .filter(|(_, item)| item.0 == parent);
            let (index, (_, member)) = matches.next()?;
            if matches.next().is_some() || created(&member.process)? < created(origin)? {
                return None;
            }
            Some(candidates.swap_remove(index).1)
        };
        let agent = child(helper, &leader.handle)?;
        let service = if separate {
            let selected = child(agent.pid, &agent.process)?;
            if !standalone(&query.command(selected.pid, agent.pid)?) {
                return None;
            }
            Some(selected)
        } else {
            None
        };
        let worker = Self {
            job: std::sync::Arc::downgrade(&job),
            agent,
            service,
        };
        worker.live().then_some(worker)
    }

    fn live(&self) -> bool {
        self.job.upgrade().is_some_and(|job| {
            !job.stopping.load(Ordering::Acquire)
                && job.leader.get().is_some_and(|l| alive(&l.handle))
        }) && alive(&self.agent.process)
            && self.service.as_ref().is_none_or(|s| alive(&s.process))
    }

    pub(crate) fn owns(&self, socket: &TcpStream) -> bool {
        let (Ok(peer), Ok(local)) = (socket.peer_addr(), socket.local_addr()) else {
            return false;
        };
        if peer.ip() != Ipv4Addr::LOCALHOST || local.ip() != Ipv4Addr::LOCALHOST {
            return false;
        }
        let pid = self.service.as_ref().unwrap_or(&self.agent).pid;
        self.live()
            && established(socket)
            && Query::tcp().is_some_and(|query| query.matches(pid, peer.port(), local.port()))
            && established(socket)
            && self.live()
    }
}
