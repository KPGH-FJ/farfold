//! A visible page retains only the exact connection it is displaying.
use super::AcpManager;
use crate::acp_client::lifecycle::PreparationView;
use std::path::Path;
use tauri::{AppHandle, Manager as _, Window};

impl AcpManager {
    async fn abandon_preparation_view(
        &self,
        agent_id: &str,
        view: &PreparationView,
    ) -> Result<(), String> {
        let _configuration = crate::install_job::configuration_guard(agent_id).await;
        let retired = {
            let connections = self.lock()?;
            let mut retired = Vec::new();
            for (key, connection) in connections.iter() {
                if key.agent_id == agent_id
                    && !key.candidate
                    && key.conversation_id.is_none()
                    && connection.life.abandon_preparation(view)?
                {
                    retired.push(connection.life.clone());
                }
            }
            retired
        };
        for life in retired {
            life.closed().await?;
        }
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn hold_connection(
        &self,
        agent_id: &str,
        cwd: &Path,
        service_context: Option<&str>,
        window: &str,
        owner: &str,
        retain: bool,
    ) -> Result<bool, String> {
        self.hold_connection_exact(agent_id, cwd, service_context, None, window, owner, retain)
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn hold_connection_exact(
        &self,
        agent_id: &str,
        cwd: &Path,
        service_context: Option<&str>,
        connection_id: Option<&str>,
        window: &str,
        owner: &str,
        retain: bool,
    ) -> Result<bool, String> {
        let connections = self.lock()?;
        let Some((_, connection)) = connections.iter().find(|(key, connection)| {
            key.agent_id == agent_id
                && key.cwd == cwd
                && !key.candidate
                && key.service.as_deref() == service_context
                && connection_id.map_or(key.conversation_id.is_none(), |id| {
                    connection.connection_id == id
                })
        }) else {
            return Ok(false);
        };
        connection.life.hold_view(window, owner, retain)
    }

    pub fn release_window_holds(&self, window: &str) -> Result<(), String> {
        // Closing the real window and cancelling pure waiters precede the
        // connection-map guard; queue wakes never run under that map lock.
        self.history_admission
            .close_window(window)
            .map_err(super::super::cold_history_open::error)?;
        self.delivery_observations
            .retire_invalid(&self.history_admission);
        self.prompt_admission
            .close_window(window)
            .map_err(super::super::active_prompt::failure)?;
        for connection in self.lock()?.values() {
            connection.life.release_views(window)?;
        }
        Ok(())
    }
}

pub(super) fn preparation_view(window: &str, owner: String) -> Result<PreparationView, String> {
    if owner.is_empty() || owner.len() > 128 {
        return Err("无法识别当前页面，请重新打开".into());
    }
    Ok((window.to_owned(), owner))
}

#[tauri::command]
pub async fn agent_abandon_preparation(
    app: AppHandle,
    window: Window,
    agent_id: String,
    owner: String,
) -> Result<(), String> {
    let view = preparation_view(window.label(), owner)?;
    app.state::<AcpManager>()
        .abandon_preparation_view(&agent_id, &view)
        .await
}

/// Holds neither credentials nor messages and never establishes a connection.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn agent_connection_hold(
    app: AppHandle,
    window: Window,
    agent_id: String,
    cwd: String,
    service_context: Option<String>,
    connection_id: Option<String>,
    owner: String,
    retain: bool,
) -> Result<bool, String> {
    // Status supplies the exact, already canonical directory. It may disappear
    // while the page is open; releasing its existing owner must still work.
    let cwd = Path::new(&cwd);
    if !cwd.is_absolute() {
        return Err("无法识别工作文件夹，请重新打开页面".into());
    }
    app.state::<AcpManager>().hold_connection_exact(
        &agent_id,
        cwd,
        service_context.as_deref(),
        connection_id.as_deref(),
        window.label(),
        &owner,
        retain,
    )
}

#[cfg(test)]
mod tests {
    use crate::acp_client::lifecycle::ConnectionLife;

    #[test]
    fn abandon_retires_only_a_connection_started_by_this_page() {
        let owner = ("window".into(), "setup".into());
        let life = ConnectionLife::for_preparation(Some(owner.clone()));
        life.ready().unwrap();
        life.hold_view("window", "setup", true).unwrap();

        assert!(
            !life
                .abandon_preparation(&("other".into(), "setup".into()))
                .unwrap()
        );
        assert!(!*life.stop_receiver().borrow());
        assert!(life.abandon_preparation(&owner).unwrap());
        assert!(*life.stop_receiver().borrow());
    }

    #[test]
    fn abandon_preserves_borrowed_connections_and_other_views() {
        let owner = ("window".into(), "setup".into());
        let other = ("other".into(), "setup".into());
        let borrowed = ConnectionLife::for_preparation(Some(owner.clone()));
        borrowed.ready().unwrap();
        borrowed.share_preparation(Some(&other)).unwrap();
        assert!(!borrowed.abandon_preparation(&owner).unwrap());
        assert!(!borrowed.abandon_preparation(&other).unwrap());

        let viewed = ConnectionLife::for_preparation(Some(owner.clone()));
        viewed.ready().unwrap();
        viewed.hold_view("window", "setup", true).unwrap();
        viewed.hold_view("other", "review", true).unwrap();
        assert!(!viewed.abandon_preparation(&owner).unwrap());
        assert!(!*viewed.stop_receiver().borrow());
        viewed.hold_view("other", "review", false).unwrap();
        assert!(!viewed.abandon_preparation(&owner).unwrap());
    }

    #[test]
    fn abandon_preserves_an_unconfirmed_open() {
        use crate::acp_client::lifecycle::OpenReservations;
        use std::path::Path;

        let owner = ("window".into(), "setup".into());
        let life = ConnectionLife::for_preparation(Some(owner.clone()));
        life.ready().unwrap();
        let openings = OpenReservations::default();
        life.retain_opening(
            openings
                .reserve("fixture", Path::new("/fixture"), "id")
                .unwrap(),
        );
        assert!(!life.abandon_preparation(&owner).unwrap());
        assert!(!*life.stop_receiver().borrow());
    }
}
