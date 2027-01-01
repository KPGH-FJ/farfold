//! The single caller for a selected OpenCode service is fixed between
//! initialize and the first session. A bearer token alone never identifies it.
//! Process and socket observations are local to this connection and never saved.
use super::super::opencode::foreground::Foreground;
use super::Relay;
use crate::acp_client::{handshake::Handshake, process::ProcessControl};
use std::{
    net::TcpStream,
    path::PathBuf,
    sync::{Arc, OnceLock, atomic::Ordering},
    time::Duration,
};

#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
use crate::windows_process::service_peer::Worker;
#[cfg(target_os = "macos")]
use macos::Worker;

#[derive(Clone)]
pub(in crate::acp_client) struct Owner {
    worker: Arc<OnceLock<Worker>>,
    pub(in crate::acp_client) foreground: Arc<Foreground>,
}

pub(super) type Scope = Arc<OnceLock<Owner>>;

impl Relay {
    // Called before starting the Agent or exposing a turn. If binding fails
    // the connection stays closed to all model requests, including retries.
    pub(in crate::acp_client) fn require_opencode(
        relay: Option<&Self>,
    ) -> Result<Owner, &'static str> {
        let relay = relay.ok_or(super::super::opencode::UNAVAILABLE)?;
        if let Some(owner) = relay.caller.get() {
            return Ok(owner.clone());
        }
        let foreground = Arc::new(Foreground::new()?);
        Ok(relay
            .caller
            .get_or_init(|| Owner {
                worker: Arc::default(),
                foreground,
            })
            .clone())
    }
}

impl Owner {
    pub(in crate::acp_client) async fn bind(
        &self,
        control: &ProcessControl,
        command: &str,
        init: &Handshake,
    ) -> bool {
        let Some(info) = init.typed.agent_info.as_ref() else {
            return false;
        };
        if !info.name.eq_ignore_ascii_case("opencode") {
            return false;
        }
        // v1 serves in the ACP process. v2 starts its own private stdio
        // service. Never fall back to the parent when the service is absent.
        let separate = match info.version.split('.').next() {
            Some("1") => false,
            Some("2") => true,
            _ => return false,
        };
        let pid = control.pid.load(Ordering::SeqCst);
        let image = PathBuf::from(command);
        #[cfg(target_os = "macos")]
        let identity = control.identity.get().copied();
        let capture = tokio::task::spawn_blocking(move || {
            #[cfg(target_os = "macos")]
            return Worker::capture(pid, identity?, &image, separate);
            #[cfg(windows)]
            return Worker::capture(pid, &image, separate);
        });
        let Ok(Ok(Some(worker))) = tokio::time::timeout(Duration::from_secs(5), capture).await
        else {
            return false;
        };
        self.worker.set(worker).is_ok()
    }
}

#[derive(Clone)]
pub(super) struct Caller {
    owner: Owner,
    accepted: Arc<TcpStream>,
}

impl Caller {
    pub(super) fn capture(
        scope: &Scope,
        socket: &tokio::net::TcpStream,
    ) -> std::io::Result<Option<Self>> {
        let Some(owner) = scope.get() else {
            return Ok(None);
        };
        #[cfg(target_os = "macos")]
        let accepted = std::os::fd::AsFd::as_fd(socket)
            .try_clone_to_owned()?
            .into();
        #[cfg(windows)]
        let accepted = std::os::windows::io::AsSocket::as_socket(socket)
            .try_clone_to_owned()?
            .into();
        Ok(Some(Self {
            owner: owner.clone(),
            accepted: Arc::new(accepted),
        }))
    }

    pub(super) async fn allowed(scope: &Scope, caller: Option<&Self>) -> bool {
        let Some(owner) = scope.get() else {
            return caller.is_none();
        };
        let Some(caller) = caller.filter(|c| Arc::ptr_eq(&owner.worker, &c.owner.worker)) else {
            return false;
        };
        let this = caller.clone();
        let check = tokio::task::spawn_blocking(move || {
            this.owner
                .worker
                .get()
                .is_some_and(|worker| worker.owns(&this.accepted))
        });
        matches!(
            tokio::time::timeout(Duration::from_secs(3), check).await,
            Ok(Ok(true))
        )
    }
}
