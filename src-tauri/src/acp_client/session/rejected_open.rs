//! Release the rejected opening only after its delivery lease has ended.
use super::{AUTH_REQUIRED_BEFORE_NEW_SESSION, ManagedConnection, OPEN_PROGRAM_PREPARATION_FAILED};

pub(super) async fn finish(
    connection: &ManagedConnection,
    error: String,
    new_session: bool,
    existing_settings_preparation: bool,
) -> String {
    let auth = error == AUTH_REQUIRED_BEFORE_NEW_SESSION;
    // A rejected SDK preparation may already have created upstream history.
    // Only stop our dedicated, idle connection. Never delete that history.
    let sdk_rejected =
        connection.copilot_sdk_origin.is_some() && error == OPEN_PROGRAM_PREPARATION_FAILED;
    if new_session && (sdk_rejected || (auth && existing_settings_preparation)) {
        let life = &connection.life;
        let closed = match life.close(false, Some(std::time::Duration::ZERO)) {
            Ok(true) => life.closed().await,
            Ok(false) => Ok(()),
            Err(error) => Err(error),
        };
        if let Err(error) = closed {
            crate::logging::warn(
                "acp_client",
                format_args!("could not confirm rejected preparation connection cleanup: {error}"),
            );
        }
    }
    if auth { "AUTH_REQUIRED".into() } else { error }
}
