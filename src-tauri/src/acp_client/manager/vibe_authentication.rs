use super::{
    AccountScope, AcpManager, Arc, AuthenticationOperation, ConfirmPublicSignIn, Handshake,
    ManagerCommand, Path, oneshot, vibe_auth,
};

impl AcpManager {
    /// Both official calls belong to the same protected preparation connection.
    pub(crate) async fn authenticate_vibe_public(
        &self,
        agent_id: &str,
        cwd: &Path,
        scope: &AccountScope,
        operation: AuthenticationOperation,
        on_unknown: Arc<dyn Fn() + Send + Sync>,
        confirm: ConfirmPublicSignIn,
    ) -> Result<(), String> {
        let selected = self.live_connection(agent_id, cwd)?;
        if agent_id != vibe_auth::AGENT_ID
            || !scope.protects(&selected)
            || !selected
                .handshake
                .get()
                .is_some_and(Handshake::vibe_public_auth)
        {
            return Err("此目录未提供此登录方式，请重新检查账号设置".into());
        }
        let (result, reply) = oneshot::channel();
        selected.send(ManagerCommand::AuthenticateVibePublic {
            operation,
            on_unknown,
            confirm,
            result,
        })?;
        match reply.await {
            Ok(Err(error)) if error == "AUTH_CONNECTION_CLOSED" => {
                selected.life.terminated().await;
                Err("登录连接已结束，请重新检查账号状态".into())
            }
            Ok(outcome) => outcome,
            Err(_) => {
                selected.life.terminated().await;
                Err("登录连接已结束，请重新检查账号状态".into())
            }
        }
    }
}
