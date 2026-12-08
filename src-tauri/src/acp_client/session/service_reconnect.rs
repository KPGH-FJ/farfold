use super::*;

pub(in crate::acp_client) const BUSY: &str = "AGENT_OPEN_SERVICE_CONNECTION_BUSY";

impl AcpManager {
    /// Only the exact visible conversation may hand off its current process.
    pub(crate) async fn close_session_for_reconnect(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: &str,
        connection_id: &str,
    ) -> Result<(), String> {
        let _opening = self
            .opening_sessions
            .reserve(agent_id, cwd, session_id)
            .map_err(|_| BUSY)?;
        let owner = self.session_owner(agent_id, cwd, session_id)?;
        if owner
            .as_ref()
            .is_some_and(|owner| owner.connection_id != connection_id)
        {
            return Err(BUSY.into());
        }
        let exact = self
            .lock()?
            .iter()
            .find(|(key, connection)| {
                key.agent_id == agent_id
                    && key.cwd == cwd
                    && !key.candidate
                    && connection.connection_id == connection_id
            })
            .map(|(key, connection)| (key.conversation_id.is_some(), connection.clone()));
        let Some((isolated_conversation, connection)) = exact else {
            // No close is sent without the expected process. An intervening
            // owner, or a close needing confirmation, still blocks the retry.
            return self
                .confirmed_session_absence(agent_id, cwd, session_id)
                .map_err(|_| BUSY.into());
        };
        if connection.state.load(Ordering::SeqCst) == super::super::lifecycle::CLOSING {
            return connection.life.closed().await.map_err(|_| BUSY.into());
        }
        if owner.is_none() {
            return Err(BUSY.into());
        }
        if isolated_conversation && connection.service.is_some() {
            let control = session_control(&connection, session_id).map_err(|_| BUSY)?;
            let (result, reply) = oneshot::channel();
            let wait = std::time::Duration::from_secs(5);
            control
                .send(SessionControl::RetireChangedService {
                    deadline: tokio::time::Instant::now() + wait,
                    result,
                })
                .map_err(|_| BUSY)?;
            let retired = super::super::wait::reply(reply, wait, "service reconnect")
                .await
                .map_err(|_| BUSY)?
                .map_err(|_| BUSY)?;
            if retired {
                return connection.life.closed().await.map_err(|_| BUSY.into());
            }
        }
        self.close_session(agent_id, cwd, session_id).await
    }
}
