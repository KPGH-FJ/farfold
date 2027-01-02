use crate::{acp_client::browser_process::Identity, supervisor::pid_exe_path};
use std::{
    net::TcpStream,
    os::fd::AsRawFd,
    path::{Path, PathBuf},
};

unsafe extern "C" {
    fn farfold_owned_model_connection(pid: libc::pid_t, accepted: libc::c_int) -> libc::c_int;
}

pub(super) struct Worker {
    parent: (u32, Identity),
    client: (u32, Identity),
    image: PathBuf,
}

fn image_path(pid: u32) -> Option<PathBuf> {
    pid_exe_path(pid)?.canonicalize().ok()
}

impl Worker {
    pub(super) fn capture(pid: u32, root: Identity, image: &Path, separate: bool) -> Option<Self> {
        if pid == 0 || !image.is_absolute() || Identity::capture(pid)? != root {
            return None;
        }
        let image = image.canonicalize().ok()?;
        if image_path(pid)? != image {
            return None;
        }
        let client = if separate {
            // The standalone stdio service may have its own process group.
            // Inspect only direct children of our actual ACP process at init.
            let mut children = [0i32; 64];
            // SAFETY: proc_listchildpids receives the exact byte length of
            // this writable i32 array and returns an element count.
            let count = unsafe {
                libc::proc_listchildpids(
                    pid as _,
                    children.as_mut_ptr().cast(),
                    std::mem::size_of_val(&children) as _,
                )
            };
            let count = usize::try_from(count).ok()?;
            if count >= children.len() {
                return None;
            }
            let mut selected = None;
            for &child in &children[..count] {
                let child = u32::try_from(child).ok()?;
                if image_path(child)? != image {
                    continue;
                }
                if selected.is_some() || !root.direct_child(child) {
                    return None;
                }
                selected = Some((child, Identity::capture(child)?));
            }
            selected?
        } else {
            (pid, root)
        };
        let worker = Self {
            parent: (pid, root),
            client,
            image,
        };
        worker.live().then_some(worker)
    }

    fn live(&self) -> bool {
        let (root, parent) = self.parent;
        let (pid, client) = self.client;
        parent.alive()
            && image_path(root).as_ref() == Some(&self.image)
            && (root == pid
                || (parent.direct_child(pid) && image_path(pid).as_ref() == Some(&self.image)))
            && client.alive()
    }

    pub(super) fn owns(&self, socket: &TcpStream) -> bool {
        // SAFETY: the borrowed accepted socket stays open throughout this
        // read-only check. The native function never takes ownership of it.
        self.live()
            && unsafe {
                farfold_owned_model_connection(self.client.0 as _, socket.as_raw_fd()) == 1
            }
            && self.live()
    }
}
