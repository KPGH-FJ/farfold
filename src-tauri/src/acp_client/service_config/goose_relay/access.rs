//! The process token identifies a connection, not permission to spend.
//! Only the currently offered turn can authorize outbound inference.
use super::{Arc, AtomicBool, Denial, Ordering};
use crate::compute::resources::{self, Permit};
use std::sync::{Mutex, atomic::AtomicUsize};

pub(in crate::acp_client) struct Gate {
    failed: Arc<AtomicBool>,
    current: Mutex<Option<Arc<Issued>>>,
    opencode: bool,
}

pub(super) struct Issued {
    pub(super) permit: Permit,
    forwarded: AtomicBool,
    pub(super) pending: AtomicUsize,
    pub(super) completed: AtomicBool,
}

pub(in crate::acp_client) struct Turn {
    gate: Arc<Gate>,
    issued: Arc<Issued>,
}

impl Gate {
    pub(in crate::acp_client) fn new(failed: Arc<AtomicBool>, opencode: bool) -> Arc<Self> {
        Arc::new(Self {
            failed,
            current: Mutex::default(),
            opencode,
        })
    }

    pub(in crate::acp_client) fn failed(&self) -> bool {
        self.failed.load(Ordering::Acquire)
    }

    pub(in crate::acp_client) fn start(self: &Arc<Self>, permit: &Permit) -> Option<Turn> {
        let Ok(mut current) = self.current.lock() else {
            self.failed.store(true, Ordering::Release);
            return None;
        };
        if current.is_some() || self.failed() {
            self.failed.store(true, Ordering::Release);
            return None;
        }
        let issued = Arc::new(Issued {
            permit: permit.clone(),
            forwarded: AtomicBool::new(false),
            pending: AtomicUsize::new(0),
            completed: AtomicBool::new(false),
        });
        *current = Some(issued.clone());
        Some(Turn {
            gate: self.clone(),
            issued,
        })
    }

    pub(in crate::acp_client) fn stop(&self) {
        // OpenCode can wake background work after cancellation. A new
        // request from the old process could otherwise spend the next turn.
        if self.opencode {
            self.failed.store(true, Ordering::Release);
        }
        if let Ok(mut current) = self.current.lock() {
            current.take();
        }
    }

    pub(super) fn capture(&self) -> Option<Arc<Issued>> {
        self.current.lock().ok()?.clone()
    }
}

impl Turn {
    #[cfg(test)]
    pub(super) fn finish(self) -> bool {
        self.finish_with_status(true)
    }

    pub(in crate::acp_client) fn finish_with_status(self, clean_end: bool) -> bool {
        self.close(clean_end)
    }

    fn close(&self, clean_end: bool) -> bool {
        if let Ok(mut current) = self.gate.current.lock()
            && current
                .as_ref()
                .is_some_and(|p| Arc::ptr_eq(p, &self.issued))
        {
            let confirmed = self.issued.completed.load(Ordering::Acquire);
            if self.gate.opencode
                && (!clean_end || !confirmed || self.issued.pending.load(Ordering::Acquire) != 0)
            {
                self.gate.failed.store(true, Ordering::Release);
            }
            current.take();
            return confirmed && !self.gate.failed();
        }
        false
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.close(false);
    }
}

impl Denial {
    pub(super) fn accepts(&self, issued: &Arc<Issued>, model: &str) -> bool {
        // Same lock order as prompt admission. Neither the metadata nor the
        // grant lock spans a socket read, HTTP request or tool operation.
        issued.permit.model == model
            && resources::with_issued_permit(
                &self.store,
                &self.service,
                &self.revision,
                &issued.permit,
                |bounded| {
                    let Ok(active) = self.gate.current.lock() else {
                        return false;
                    };
                    if self.gate.failed() || active.as_ref().is_none_or(|p| !Arc::ptr_eq(p, issued))
                    {
                        return false;
                    }
                    // A bounded allowance cannot cover unmeasured extra requests.
                    // An explicitly unrestricted turn may also run tools or a title.
                    !issued.forwarded.swap(true, Ordering::AcqRel) || !bounded
                },
            )
            .unwrap_or(false)
    }
}
