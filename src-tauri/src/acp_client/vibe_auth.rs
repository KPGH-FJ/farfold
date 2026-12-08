//! The official Vibe browser-auth handoff before and after credential exchange.
use agent_client_protocol::schema::v1::{AuthenticateRequest, AuthenticateResponse};
use agent_client_protocol::{Agent, ConnectionTo};
use serde_json::{Map, Value, json};
use std::{future::Future, pin::Pin, sync::Arc, time::Duration};
use tauri::Url;

use super::{
    elicitation::{ConnectionElicitations, safe_url},
    operations::{Operation, authentication_error},
    pump::SessionSink,
    session_index::{iso8601_millis, now_millis},
};

pub(crate) const METHOD: &str = "browser-auth-delegated";
pub(super) const AGENT_ID: &str = "registry:mistral-vibe";
const PUBLIC_ACCOUNT_ORIGIN: &str = "https://console.mistral.ai";
const CANCELLED_BEFORE_COMPLETE: &str = "AUTH_CANCELLED_BEFORE_COMPLETE";
const COMPLETION_UNCONFIRMED: &str = "AUTH_COMPLETION_UNCONFIRMED";
const EXPIRED: &str = "登录链接已过期，请重新操作";
const REQUEST_WAIT: Duration = Duration::from_secs(60);

/// The caller owns the same local auth attempt and its confirmation UI.
/// The URL includes transient sign-in material and belongs only in the browser.
pub(crate) type ConfirmPublicSignIn =
    Box<dyn FnOnce(Url) -> Pin<Box<dyn Future<Output = Result<bool, ()>> + Send>> + Send>;

pub(super) fn start_request() -> AuthenticateRequest {
    AuthenticateRequest::new(METHOD).meta(Map::from_iter([
        ("action".into(), json!("start")),
        ("signInTarget".into(), json!("mistral")),
    ]))
}

// Kept by the initiating connection only. Neither the attempt ID nor the
// sign-in URL belongs in diagnostics, saved settings, or an account receipt.
pub(super) struct Attempt {
    id: String,
    sign_in_url: Url,
    expires_at_ms: i64,
}

impl Attempt {
    /// `account_origin` comes from the user's verified account selection.
    pub(super) fn from_start(
        response: &AuthenticateResponse,
        account_origin: &Url,
        now_ms: i64,
    ) -> Option<Self> {
        let response = response_metadata(response)?;
        let id = response.get("attemptId")?.as_str()?;
        let expires_at = response.get("expiresAt")?.as_str()?;
        let raw_sign_in_url = response.get("signInUrl")?.as_str()?;
        if expires_at.len() > 30 || !expires_at.is_ascii() || !expires_at.ends_with('Z') {
            return None;
        }
        let expires_at_ms = iso8601_millis(expires_at)?;
        if id.is_empty()
            || id.trim() != id
            || id.chars().any(char::is_control)
            || expires_at_ms <= now_ms
            || !safe_url(raw_sign_in_url)
        {
            return None;
        }
        let sign_in_url = Url::parse(raw_sign_in_url).ok()?;
        (sign_in_url.origin() == account_origin.origin()).then(|| Self {
            id: id.to_owned(),
            sign_in_url,
            expires_at_ms,
        })
    }

    pub(super) fn sign_in_url(&self) -> &Url {
        &self.sign_in_url
    }

    /// Only an explicit confirmation consumes the live attempt. Dropping it
    /// before this point never requests credential exchange or provider revocation.
    pub(super) fn into_completion(
        self,
        now_ms: i64,
    ) -> Option<(AuthenticateRequest, ExpectedCompletion)> {
        if self.expires_at_ms <= now_ms {
            return None;
        }
        let request = AuthenticateRequest::new(METHOD).meta(Map::from_iter([
            ("action".into(), json!("complete")),
            ("attemptId".into(), json!(&self.id)),
        ]));
        Some((request, ExpectedCompletion { id: self.id }))
    }
}

pub(super) struct ExpectedCompletion {
    id: String,
}

impl ExpectedCompletion {
    /// A missing or mismatched receipt leaves the outcome unconfirmed.
    pub(super) fn confirms(self, response: &AuthenticateResponse) -> bool {
        response_metadata(response).is_some_and(|meta| {
            meta.get("attemptId").and_then(Value::as_str) == Some(self.id.as_str())
                && meta.get("status").and_then(Value::as_str) == Some("completed")
        })
    }
}

fn response_metadata(response: &AuthenticateResponse) -> Option<&Value> {
    response.meta.as_ref()?.get(METHOD)
}

async fn retain_after_wait<T>(
    future: impl Future<Output = T>,
    on_unknown: &(dyn Fn() + Send + Sync),
) -> T {
    tokio::pin!(future);
    tokio::select! {
        biased;
        outcome = &mut future => outcome,
        _ = tokio::time::sleep(REQUEST_WAIT) => {
            on_unknown();
            future.await
        }
    }
}

async fn await_browser_confirmation(
    attempt: &Attempt,
    operation: &Operation,
    confirm: ConfirmPublicSignIn,
) -> Result<(), String> {
    let remaining_ms = attempt.expires_at_ms.saturating_sub(now_millis());
    if remaining_ms <= 0 {
        return Err(EXPIRED.into());
    }
    tokio::select! {
        biased;
        _ = operation.cancelled() => Err(CANCELLED_BEFORE_COMPLETE.into()),
        _ = tokio::time::sleep(Duration::from_millis(remaining_ms as u64)) => Err(EXPIRED.into()),
        response = async { confirm(attempt.sign_in_url().clone()).await } => match response {
            Ok(true) if operation.interested() => Ok(()),
            Ok(_) => Err(CANCELLED_BEFORE_COMPLETE.into()),
            Err(()) if !operation.interested() => Err(CANCELLED_BEFORE_COMPLETE.into()),
            Err(()) => Err("无法完成网页登录，请重新检查".into()),
        },
    }
}

pub(super) async fn run(
    cx: &ConnectionTo<Agent>,
    inquiries: &ConnectionElicitations,
    operation: &Operation,
    events: SessionSink,
    on_unknown: Arc<dyn Fn() + Send + Sync>,
    confirm: ConfirmPublicSignIn,
) -> Result<(), String> {
    let account_origin = Url::parse(PUBLIC_ACCOUNT_ORIGIN).expect("fixed account origin");
    if !operation.interested() {
        return Err(CANCELLED_BEFORE_COMPLETE.into());
    }
    let start = retain_after_wait(
        inquiries.request_if(
            operation,
            cx,
            || operation.dispatch_while_interested(|| cx.send_request(start_request())),
            events.clone(),
        ),
        on_unknown.as_ref(),
    )
    .await;
    if !operation.interested() {
        // The original start has settled and complete was never dispatched.
        // A vendor-side challenge can still live until its own expiry.
        return Err(CANCELLED_BEFORE_COMPLETE.into());
    }
    let start = start
        .map_err(authentication_error)?
        .ok_or(CANCELLED_BEFORE_COMPLETE)?;
    let attempt = Attempt::from_start(&start, &account_origin, now_millis())
        .ok_or("无法确认登录页面，请重新检查")?;
    await_browser_confirmation(&attempt, operation, confirm).await?;
    let (request, expected) = attempt.into_completion(now_millis()).ok_or(EXPIRED)?;
    if !operation.interested() {
        return Err(CANCELLED_BEFORE_COMPLETE.into());
    }
    let response = retain_after_wait(
        inquiries.request_if(
            operation,
            cx,
            || operation.dispatch_while_interested(|| cx.send_request(request)),
            events,
        ),
        on_unknown.as_ref(),
    )
    .await
    .map_err(|error| {
        if error.code == agent_client_protocol::Error::request_cancelled().code
            || agent_client_protocol::is_incoming_transport_closed(&error)
        {
            COMPLETION_UNCONFIRMED.into()
        } else {
            authentication_error(error)
        }
    })?
    .ok_or(CANCELLED_BEFORE_COMPLETE)?;
    if !expected.confirms(&response) {
        return Err(COMPLETION_UNCONFIRMED.into());
    }
    Ok(())
}

#[cfg(test)]
mod wire_tests;

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: &str = "https://console.mistral.ai";
    const NOW: i64 = 1_700_000_000_000;
    const EXPIRY: &str = "2026-04-23T12:00:00Z";
    const ID: &str = "process-123";
    const URL: &str = "https://console.mistral.ai/vibe/sign-in/process-123";

    fn response(metadata: Value) -> AuthenticateResponse {
        serde_json::from_value(json!({"_meta": {(METHOD): metadata}})).unwrap()
    }

    fn start_response(url: &str, id: &str, expiry: &str) -> AuthenticateResponse {
        response(json!({"attemptId": id, "expiresAt": expiry, "signInUrl": url}))
    }

    fn attempt() -> Attempt {
        Attempt::from_start(
            &start_response(URL, ID, EXPIRY),
            &Url::parse(ORIGIN).unwrap(),
            NOW,
        )
        .unwrap()
    }

    #[test]
    fn authentication_requires_start_and_matching_completion() {
        assert_eq!(
            serde_json::to_value(start_request()).unwrap(),
            json!({"methodId": METHOD, "_meta": {"action": "start", "signInTarget": "mistral"}})
        );
        let attempt = attempt();
        assert_eq!(attempt.sign_in_url().as_str(), URL);
        let (request, expected) = attempt.into_completion(NOW).unwrap();
        assert_eq!(
            serde_json::to_value(request).unwrap(),
            json!({"methodId": METHOD, "_meta": {"action": "complete", "attemptId": ID}})
        );
        assert!(expected.confirms(&response(json!({"attemptId": ID, "status": "completed"}))));
    }

    #[test]
    fn upstream_utc_microseconds_are_accepted_and_expiry_is_enforced() {
        let origin = Url::parse(ORIGIN).unwrap();
        let expires = "2026-04-23T12:00:00.123456Z";
        let now = iso8601_millis("2026-04-23T12:00:00.122Z").unwrap();
        let attempt = Attempt::from_start(&start_response(URL, ID, expires), &origin, now).unwrap();
        assert!(attempt.into_completion(now + 1).is_none());
    }

    #[test]
    fn unexpected_sign_in_destinations_and_invalid_or_expired_attempts_are_rejected() {
        let origin = Url::parse(ORIGIN).unwrap();
        for (url, id, expiry) in [
            (
                "https://console.mistral.ai.attacker.test/sign-in",
                ID,
                EXPIRY,
            ),
            ("https://name@console.mistral.ai/sign-in", ID, EXPIRY),
            ("https://console.mistral.ai:444/sign-in", ID, EXPIRY),
            ("http://console.mistral.ai/sign-in", ID, EXPIRY),
            (URL, "", EXPIRY),
            (URL, ID, "2026-04-23T12:00:00"),
            (URL, ID, "2026-04-23T12:00:00🚫Z"),
            (URL, ID, "2020-04-23T12:00:00Z"),
        ] {
            assert!(Attempt::from_start(&start_response(url, id, expiry), &origin, NOW).is_none());
        }

        let attempt = attempt();
        let expiry = attempt.expires_at_ms;
        assert!(attempt.into_completion(expiry).is_none());
    }

    #[test]
    fn mismatched_or_nonterminal_completion_never_confirms_sign_in() {
        for receipt in [
            response(json!({"attemptId": "a-different-attempt", "status": "completed"})),
            response(json!({"attemptId": ID, "status": "pending"})),
            response(json!({"attemptId": ID})),
            AuthenticateResponse::default(),
        ] {
            let (_, expected) = attempt().into_completion(NOW).unwrap();
            assert!(!expected.confirms(&receipt));
        }
    }

    #[test]
    fn public_route_requires_both_the_exact_offer_and_a_unique_official_declaration() {
        use super::super::handshake::Handshake;

        let offer = json!({"id": METHOD, "name": "AI Studio"});
        let handshake = |auth_methods| {
            Handshake::decode(json!({"protocolVersion": 1, "authMethods": auth_methods})).unwrap()
        };
        assert!(!handshake(vec![offer.clone()]).vibe_public_auth());
        assert!(
            handshake(vec![offer.clone()])
                .with_vibe_public_auth(true)
                .vibe_public_auth()
        );
        assert!(
            !handshake(vec![offer.clone(), offer])
                .with_vibe_public_auth(true)
                .vibe_public_auth()
        );
    }

    #[tokio::test]
    async fn an_already_cancelled_attempt_never_invokes_browser_confirmation() {
        let origin = Url::parse(ORIGIN).unwrap();
        let attempt = Attempt::from_start(
            &start_response(URL, ID, "2099-04-23T12:00:00Z"),
            &origin,
            now_millis(),
        )
        .unwrap();
        let operation = Operation::new();
        operation.abandon();
        let confirm: ConfirmPublicSignIn = Box::new(|_| panic!("cancelled browser callback"));
        assert_eq!(
            await_browser_confirmation(&attempt, &operation, confirm).await,
            Err(CANCELLED_BEFORE_COMPLETE.into())
        );
    }

    #[tokio::test]
    async fn cancelling_while_the_browser_is_pending_releases_the_local_confirmation_wait() {
        let origin = Url::parse(ORIGIN).unwrap();
        let attempt = Attempt::from_start(
            &start_response(URL, ID, "2099-04-23T12:00:00Z"),
            &origin,
            now_millis(),
        )
        .unwrap();
        let operation = Operation::new();
        let (opened, opening) = tokio::sync::oneshot::channel();
        let confirm: ConfirmPublicSignIn = Box::new(move |url| {
            opened.send(url).unwrap();
            Box::pin(std::future::pending())
        });
        let waiting = tokio::spawn({
            let operation = operation.clone();
            async move { await_browser_confirmation(&attempt, &operation, confirm).await }
        });
        assert_eq!(opening.await.unwrap().as_str(), URL);
        operation.abandon();
        assert_eq!(
            waiting.await.unwrap(),
            Err(CANCELLED_BEFORE_COMPLETE.into())
        );
    }
}
