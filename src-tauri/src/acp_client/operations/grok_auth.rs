//! Grok's official cancellation is correlated with the original authentication.
use super::Operation;
use agent_client_protocol::schema::v1::{AuthenticateRequest, ErrorCode};
use agent_client_protocol::{Agent, ConnectionTo, Error, SentRequest, UntypedMessage};
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) const METHOD: &str = "grok.com";
static NEXT_SEQUENCE: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy)]
pub(super) struct Cancellation {
    sequence: u64,
}

impl Cancellation {
    pub(super) fn new() -> Self {
        Self {
            sequence: NEXT_SEQUENCE.fetch_add(1, Ordering::Relaxed),
        }
    }

    pub(super) fn bind(self, request: AuthenticateRequest) -> AuthenticateRequest {
        let mut meta = serde_json::Map::new();
        meta.insert("request_seq".into(), json!(self.sequence));
        request.meta(meta)
    }

    pub(super) async fn wait<T>(
        self,
        operation: &Operation,
        cx: &ConnectionTo<Agent>,
        request: SentRequest<T>,
    ) -> Result<T, Error> {
        let id = request.id().clone();
        let response = request.block_task();
        tokio::pin!(response);
        tokio::select! {
            biased;
            result = &mut response => return result,
            _ = operation.cancelled() => {},
        }

        let cancel =
            UntypedMessage::new("_x.ai/auth/cancel", json!({"request_seq": self.sequence}));
        if let Ok(cancel) = cancel {
            let cancelled = cx.send_request_to(Agent, cancel).block_task();
            tokio::select! {
                biased;
                result = &mut response => return result,
                result = cancelled => {
                    // Acknowledgement does not end the original request. An
                    // unsupported extension can still use normal ACP cancellation.
                    if result.is_err_and(|error| error.code == ErrorCode::MethodNotFound) {
                        let _ = cx.send_cancel_request_to(Agent, id);
                    }
                },
            }
        } else {
            let _ = cx.send_cancel_request_to(Agent, id);
        }
        response.await
    }
}

pub(super) fn confirmed(error: &Error) -> bool {
    error.code == ErrorCode::AuthRequired && error.message == "Authentication cancelled"
}
