//! A connection's relay for one selected model service and wire format.
use std::{
    collections::{HashSet, VecDeque},
    convert::Infallible,
    io,
    net::Ipv4Addr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use http_body_util::{BodyExt, Full, Limited, StreamBody, combinators::UnsyncBoxBody};
use hyper::{
    HeaderMap, Method, Request, Response, StatusCode,
    body::{Body, Bytes, Frame, Incoming},
    header::{ACCEPT, AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE, HOST, HeaderName, HeaderValue},
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{Value, json};
use subtle::ConstantTimeEq;
use tokio::{
    net::TcpListener,
    task::{JoinHandle, JoinSet},
    time::timeout,
};

const CONNECTIONS: usize = 8;
const HEADER_LIMIT: usize = 32 * 1024;
const REQUEST_LIMIT: usize = 8 * 1024 * 1024;
const RESPONSE_LIMIT: usize = 32 * 1024 * 1024;
const EVENT_LIMIT: usize = 1024 * 1024;
const HEAD_TIMEOUT: Duration = Duration::from_secs(5);
const BODY_TIMEOUT: Duration = Duration::from_secs(10);
const UPSTREAM_TIMEOUT: Duration = Duration::from_secs(300);
const CONNECTION_TIMEOUT: Duration = Duration::from_secs(320);
const START_ERROR: &str = "无法准备所选 API 服务，请检查配置后重试";

type RelayBody = UnsyncBoxBody<Bytes, io::Error>;

mod access;
mod receipt;
mod requester;
pub(in crate::acp_client) use access::Gate;
use requester::{Caller, Scope};

struct Denial {
    gate: Arc<Gate>,
    store: crate::meta_store::MetaStore,
    service: String,
    revision: String,
}
type DenialObserver = Arc<std::sync::OnceLock<Denial>>;

pub(crate) struct Relay {
    failed: Arc<AtomicBool>,
    denial: DenialObserver,
    caller: Scope,
    base_url: String,
    #[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
    port: u16,
    token: String,
    server: JoinHandle<()>,
}

impl Relay {
    /// Observe only the selected provider's HTTP response. The local
    /// connection token and Agent error text are never provider evidence.
    pub(in crate::acp_client) fn observe_denial(
        &self,
        store: &crate::meta_store::MetaStore,
        service: &str,
        revision: &str,
    ) -> Result<Arc<Gate>, String> {
        let gate = Gate::new(self.failed.clone());
        self.denial
            .set(Denial {
                gate: gate.clone(),
                store: store.clone(),
                service: service.into(),
                revision: revision.into(),
            })
            .map_err(|_| START_ERROR)?;
        Ok(gate)
    }
    #[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
    pub(crate) fn port(&self) -> u16 {
        self.port
    }

    pub(crate) fn base_url(&self) -> &str {
        &self.base_url
    }

    pub(crate) fn token(&self) -> &str {
        &self.token
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        // Dropping the listener task's JoinSet cancels every accepted request,
        // including the corresponding upstream future or response stream.
        self.server.abort();
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum WireApi {
    ChatCompletions,
    Responses,
}

// No Debug or serialization. Only the local credential crosses into the Agent.
struct Route {
    active: ActiveInputs,
    denial: DenialObserver,
    caller: Scope,
    failed: Arc<AtomicBool>,
    host: String,
    authorization: String,
    model: String,
    upstream: reqwest::Url,
    upstream_authorization: HeaderValue,
    client: reqwest::Client,
    wire_api: WireApi,
}

pub(crate) async fn start(endpoint: String, model: String, key: String) -> Result<Relay, String> {
    let base = crate::credentials::validate_endpoint(&endpoint)?;
    let upstream =
        reqwest::Url::parse(&format!("{base}/chat/completions")).map_err(|_| START_ERROR)?;
    spawn(
        upstream,
        model,
        key,
        client(true)?,
        WireApi::ChatCompletions,
    )
    .await
}

pub(crate) async fn start_responses(
    endpoint: String,
    model: String,
    key: String,
) -> Result<Relay, String> {
    let base = crate::credentials::validate_endpoint(&endpoint)?;
    let upstream = reqwest::Url::parse(&format!("{base}/responses")).map_err(|_| START_ERROR)?;
    spawn(upstream, model, key, client(true)?, WireApi::Responses).await
}

fn client(https_only: bool) -> Result<reqwest::Client, String> {
    crate::transport_security::ensure_rustls_crypto_provider();
    reqwest::Client::builder()
        .https_only(https_only)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(60))
        .timeout(UPSTREAM_TIMEOUT)
        .pool_max_idle_per_host(0)
        .build()
        .map_err(|_| START_ERROR.into())
}

async fn spawn(
    upstream: reqwest::Url,
    model: String,
    key: String,
    client: reqwest::Client,
    wire_api: WireApi,
) -> Result<Relay, String> {
    if !crate::credentials::valid_model(&model) || key.trim().is_empty() || key.len() > 16384 {
        return Err(START_ERROR.into());
    }
    let mut upstream_authorization =
        HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| START_ERROR)?;
    upstream_authorization.set_sensitive(true);
    let mut random = [0_u8; 32];
    getrandom::fill(&mut random).map_err(|_| START_ERROR)?;
    let token = URL_SAFE_NO_PAD.encode(random);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|_| START_ERROR)?;
    let address = listener.local_addr().map_err(|_| START_ERROR)?;
    let route = Arc::new(Route {
        active: Default::default(),
        denial: Default::default(),
        caller: Default::default(),
        failed: Default::default(),
        host: address.to_string(),
        authorization: format!("Bearer {token}"),
        model,
        upstream,
        upstream_authorization,
        client,
        wire_api,
    });
    Ok(Relay {
        failed: route.failed.clone(),
        denial: route.denial.clone(),
        caller: route.caller.clone(),
        base_url: format!("http://{address}/v1"),
        #[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
        port: address.port(),
        token,
        server: tokio::spawn(serve(listener, route)),
    })
}

async fn serve(listener: TcpListener, route: Arc<Route>) {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            biased;
            _ = connections.join_next(), if !connections.is_empty() => {}
            incoming = listener.accept() => {
                let Ok((socket, peer)) = incoming else { break };
                if !peer.ip().is_loopback() || connections.len() >= CONNECTIONS {
                    continue;
                }
                let Ok(caller)=Caller::capture(&route.caller,&socket) else {continue};
                let route = route.clone();
                let issued = route.denial.get().and_then(|guard|guard.gate.capture());
                connections.spawn(async move {
                    let service = service_fn(move |request| {
                        let route = route.clone();
                        let issued = issued.clone();
                        let caller=caller.clone();
                        async move { Ok::<_, Infallible>(dispatch(request, &route, issued,caller).await) }
                    });
                    let mut http = http1::Builder::new();
                    http.keep_alive(false)
                        .max_headers(32)
                        .max_buf_size(HEADER_LIMIT)
                        .timer(TokioTimer::new())
                        .header_read_timeout(HEAD_TIMEOUT);
                    let connection = http.serve_connection(TokioIo::new(socket), service);
                    let _ = timeout(CONNECTION_TIMEOUT, connection).await;
                });
            }
        }
    }
}

fn one_header(headers: &HeaderMap, name: HeaderName) -> Option<&HeaderValue> {
    let values = headers.get_all(name);
    let mut iter = values.iter();
    let value = iter.next()?;
    iter.next().is_none().then_some(value)
}

async fn dispatch(
    request: Request<Incoming>,
    route: &Route,
    issued: Option<Arc<access::Issued>>,
    caller: Option<Caller>,
) -> Response<RelayBody> {
    if request.uri().authority().is_some()
        || request.uri().scheme().is_some()
        || one_header(request.headers(), HOST).map(HeaderValue::as_bytes)
            != Some(route.host.as_bytes())
    {
        return error(StatusCode::BAD_REQUEST, "地址无效");
    }
    if !one_header(request.headers(), AUTHORIZATION).is_some_and(|supplied| {
        bool::from(supplied.as_bytes().ct_eq(route.authorization.as_bytes()))
    }) {
        return error(StatusCode::UNAUTHORIZED, "当前连接未获授权");
    }
    if !Caller::allowed(&route.caller, caller.as_ref()).await {
        return error(StatusCode::FORBIDDEN, "当前程序未获授权");
    }
    match (
        route.wire_api,
        request.method(),
        request.uri().path_and_query().map(|uri| uri.as_str()),
    ) {
        (WireApi::ChatCompletions, &Method::GET, Some("/v1/models"))
            if request.body().is_end_stream() =>
        {
            // The user already picked this model. A vendor model list is
            // optional and does not verify that the user's key can run it.
            json_response(
                StatusCode::OK,
                json!({
                    "object": "list",
                    "data": [{ "id": &route.model, "object": "model" }]
                }),
            )
        }
        (WireApi::ChatCompletions, &Method::POST, Some("/v1/chat/completions"))
        | (WireApi::Responses, &Method::POST, Some("/v1/responses")) => {
            let Some(issued) = issued else {
                return error(StatusCode::FORBIDDEN, "此连接没有进行中的任务");
            };
            inference(request, route, issued, caller).await
        }
        _ => error(StatusCode::NOT_FOUND, "当前连接未提供此操作"),
    }
}

// Some peers retry by issuing a fresh POST, even if our HTTP client never
// retries. An interrupted upstream exchange must not authorize such a retry.
// Keep the result on this connection only, without retaining the request.
// Only inputs currently being forwarded on this connection. An independent
// title or tool continuation may run alongside the main response.
type ActiveInputs = Arc<std::sync::Mutex<HashSet<String>>>;

struct Forward {
    failed: Arc<AtomicBool>,
    active: ActiveInputs,
    input: String,
    issued: Arc<access::Issued>,
    receipt: Option<(receipt::Receipt, crate::meta_store::MetaStore)>,
    mimo: bool,
    complete: bool,
}

impl Forward {
    fn begin(route: &Route, body: &Value, issued: Arc<access::Issued>) -> Option<Self> {
        // Changing a transport flag does not change the input being sent.
        let input =
            crate::credentials::digest(&(&body["messages"], &body["input"], &body["instructions"]));
        let mut active = route.active.lock().ok()?;
        if route.failed.load(Ordering::Acquire) || !active.insert(input.clone()) {
            return None;
        }
        Some(Self {
            failed: route.failed.clone(),
            active: route.active.clone(),
            input,
            mimo: route.upstream.as_str() == "https://api.xiaomimimo.com/v1/chat/completions",
            receipt: if crate::compute::source::grok_inference(&route.upstream) {
                Some((
                    receipt::Receipt::default(),
                    route.denial.get()?.store.clone(),
                ))
            } else {
                None
            },
            issued,
            complete: false,
        })
    }

    fn verify(&mut self, data: &[u8], wire: WireApi, event: bool) -> Option<()> {
        if self.mimo {
            receipt::mimo_model(data, &self.issued.permit.model)?;
        }
        if let Some((receipt, _)) = &mut self.receipt {
            receipt.verify(data, wire, &self.issued.permit.model, event)?;
        }
        Some(())
    }

    fn confirm(&mut self) {
        self.complete = true;
        if let Some((receipt, store)) = &mut self.receipt {
            if !receipt.matched() {
                // A previous successful tool step cannot attest the model of
                // this result. Never authorize another POST on this connection.
                self.failed.store(true, Ordering::Release);
                return;
            }
            if let Some(ticks) = receipt.charge() {
                crate::compute::resources::inference_charge(store, &self.issued.permit, ticks);
            }
        }
        self.issued.completed.store(true, Ordering::Release);
    }
}

impl Drop for Forward {
    fn drop(&mut self) {
        if !self.complete {
            self.failed.store(true, Ordering::Release);
        }
        if let Ok(mut active) = self.active.lock() {
            active.remove(&self.input);
        }
    }
}

async fn inference(
    request: Request<Incoming>,
    route: &Route,
    issued: Arc<access::Issued>,
    caller: Option<Caller>,
) -> Response<RelayBody> {
    if !has_mime(request.headers(), "application/json") {
        return error(StatusCode::BAD_REQUEST, "模型请求格式无效");
    }
    if request.body().size_hint().lower() > REQUEST_LIMIT as u64 {
        return error(StatusCode::PAYLOAD_TOO_LARGE, "模型请求内容过大");
    }
    let input = match timeout(
        BODY_TIMEOUT,
        Limited::new(request.into_body(), REQUEST_LIMIT).collect(),
    )
    .await
    {
        Ok(Ok(body)) => body.to_bytes(),
        Ok(Err(cause)) if cause.is::<http_body_util::LengthLimitError>() => {
            return error(StatusCode::PAYLOAD_TOO_LARGE, "模型请求内容过大");
        }
        Ok(Err(_)) => return error(StatusCode::BAD_REQUEST, "无法读取模型请求"),
        Err(_) => return error(StatusCode::REQUEST_TIMEOUT, "读取模型请求超时"),
    };
    let Ok(mut body) = serde_json::from_slice::<Value>(&input) else {
        return error(StatusCode::BAD_REQUEST, "模型请求格式无效");
    };
    if body.get("model").and_then(Value::as_str) != Some(route.model.as_str())
        || body.get("models").is_some()
        || !crate::compute::source::allows_body(&route.upstream, &route.model, &body)
        || !receipt::include_usage(&route.upstream, &mut body)
        || !match route.wire_api {
            WireApi::ChatCompletions => body.get("messages").and_then(Value::as_array).is_some(),
            WireApi::Responses => responses_text_body(&body),
        }
    {
        return error(StatusCode::BAD_REQUEST, "模型请求与所选 API 服务不符");
    }
    let streaming = match body.get("stream") {
        None => false,
        Some(Value::Bool(value)) => *value,
        _ => return error(StatusCode::BAD_REQUEST, "模型请求格式无效"),
    };
    let content_type = if streaming {
        "text/event-stream"
    } else {
        "application/json"
    };
    if !Caller::allowed(&route.caller, caller.as_ref()).await {
        return error(StatusCode::FORBIDDEN, "当前程序未获授权");
    }
    let Some(mut forward) = Forward::begin(route, &body, issued) else {
        return error(StatusCode::CONFLICT, "上次请求未完成，请核对结果后重新连接");
    };
    if route
        .denial
        .get()
        .is_none_or(|guard| !guard.accepts(&forward.issued, &route.model))
    {
        // An old, slow local body cannot borrow permission from a later turn.
        // No upstream request was offered, and an earlier stream is unaffected.
        forward.complete = true;
        return error(
            StatusCode::FORBIDDEN,
            "任务已结束或授权已改变，请核对所选服务",
        );
    }
    // Re-encode validated JSON so duplicate input keys cannot be interpreted
    // differently by this relay and the selected service. No client headers
    // or client URL participate in this outbound request.
    let response = route
        .client
        .post(route.upstream.clone())
        .header(AUTHORIZATION, route.upstream_authorization.clone())
        .header(ACCEPT, content_type)
        .json(&body)
        .send()
        .await;
    let mut response = match response {
        Ok(response) => response,
        Err(cause) if cause.is_timeout() => {
            return error(StatusCode::GATEWAY_TIMEOUT, "连接模型服务超时");
        }
        Err(_) => return error(StatusCode::BAD_GATEWAY, "无法连接所选模型服务"),
    };
    if !response.status().is_success() {
        // Refuse further local retries before reading an optional budget body.
        route.failed.store(true, Ordering::Release);
        if let Some(denial) = route.denial.get()
            && crate::compute::source::service_refused(&mut response).await
        {
            if crate::compute::resources::suspend(&denial.store, &denial.service, &denial.revision)
                .is_err()
            {
                return error(StatusCode::FORBIDDEN, "请在账号与服务中重新核实所选服务");
            }
            if response.status() == StatusCode::FORBIDDEN {
                return error(
                    StatusCode::FORBIDDEN,
                    "所选服务额度已用尽，请在账号与服务中核实",
                );
            }
        }
        return upstream_error(response.status());
    }
    if !has_mime(response.headers(), content_type)
        || response
            .content_length()
            .is_some_and(|len| len > RESPONSE_LIMIT as u64)
    {
        return error(StatusCode::BAD_GATEWAY, "模型服务返回了无效内容");
    }
    if streaming {
        return respond(
            StatusCode::OK,
            content_type,
            stream(response, route.wire_api, forward),
        );
    }
    let result = non_streaming(response, route.wire_api, &mut forward).await;
    if result.status().is_success() {
        forward.confirm();
    }
    result
}

fn responses_text_body(body: &Value) -> bool {
    let input = &body["input"];
    body.get("messages").is_none()
        && body
            .get("tools")
            .is_none_or(|v| v.as_array().is_some_and(Vec::is_empty))
        && body
            .get("background")
            .is_none_or(|v| v.as_bool() == Some(false))
        && ["conversation", "previous_response_id", "prompt"]
            .iter()
            .all(|field| body[*field].is_null())
        && (input.is_string()
            || input
                .as_array()
                .is_some_and(|items| items.iter().all(text_message)))
}

fn text_message(message: &Value) -> bool {
    let content = &message["content"];
    message.get("type").is_none_or(|kind| kind == "message")
        && matches!(
            message["role"].as_str(),
            Some("user" | "assistant" | "system" | "developer")
        )
        && (content.is_string()
            || content.as_array().is_some_and(|parts| {
                parts.iter().all(|part| match part["type"].as_str() {
                    Some("input_text" | "output_text") => part["text"].is_string(),
                    Some("refusal") => part["refusal"].is_string(),
                    _ => false,
                })
            }))
}

fn has_mime(headers: &HeaderMap, expected: &str) -> bool {
    one_header(headers, CONTENT_TYPE)
        .and_then(|header| header.to_str().ok()?.split(';').next())
        .is_some_and(|mime| mime.trim().eq_ignore_ascii_case(expected))
}

fn stream(response: reqwest::Response, wire_api: WireApi, forward: Forward) -> RelayBody {
    let source = Sse {
        forward,
        output: false,
        response,
        pending: VecDeque::new(),
        remaining: RESPONSE_LIMIT,
        cursor: 0,
        line_start: 0,
        wire_api,
    };
    let chunks = futures_lite::stream::try_unfold(source, |mut source| async move {
        match source.next_event().await {
            Ok(event) => Ok(event.map(|bytes| (Frame::data(bytes), source))),
            Err(error) => {
                source.forward.failed.store(true, Ordering::Release);
                Err(error)
            }
        }
    });
    StreamBody::new(chunks).boxed_unsync()
}

struct Sse {
    forward: Forward,
    output: bool,
    response: reqwest::Response,
    pending: VecDeque<u8>,
    remaining: usize,
    cursor: usize,
    line_start: usize,
    wire_api: WireApi,
}

impl Sse {
    async fn next_event(&mut self) -> Result<Option<Bytes>, io::Error> {
        let mut end_of_body = false;
        loop {
            if let Some(end) = self.event_end(end_of_body) {
                if end > EVENT_LIMIT {
                    return Err(response_interrupted());
                }
                let bytes: Vec<_> = self.pending.drain(..end).collect();
                self.cursor = 0;
                self.line_start = 0;
                let complete = inspect_event(
                    &bytes,
                    self.wire_api,
                    &mut self.output,
                    Some(&mut self.forward),
                )
                .ok_or_else(response_interrupted)?;
                // Usage may follow the last choice in its own SSE frame.
                if complete || self.forward.complete {
                    self.forward.confirm();
                }
                return Ok(Some(Bytes::from(bytes)));
            }
            if self.pending.len() > EVENT_LIMIT {
                return Err(response_interrupted());
            }
            if end_of_body {
                return if self.pending.is_empty() && self.forward.complete {
                    Ok(None)
                } else {
                    Err(response_interrupted())
                };
            }
            match self
                .response
                .chunk()
                .await
                .map_err(|_| response_interrupted())?
            {
                Some(chunk) => {
                    self.remaining = self
                        .remaining
                        .checked_sub(chunk.len())
                        .ok_or_else(response_interrupted)?;
                    self.pending.extend(chunk.iter().copied());
                }
                None => end_of_body = true,
            }
        }
    }

    fn event_end(&mut self, end_of_body: bool) -> Option<usize> {
        while let Some(byte) = self.pending.get(self.cursor) {
            let end = match *byte {
                b'\n' => self.cursor + 1,
                b'\r' => match self.pending.get(self.cursor + 1) {
                    Some(b'\n') => self.cursor + 2,
                    Some(_) => self.cursor + 1,
                    None if end_of_body => self.cursor + 1,
                    None => return None,
                },
                _ => {
                    self.cursor += 1;
                    continue;
                }
            };
            if self.line_start == self.cursor {
                return Some(end);
            }
            self.cursor = end;
            self.line_start = end;
        }
        None
    }
}

// Keep just the presence of visible text or a tool request. An empty
// answer (including reasoning or usage alone) can cause an automatic retry.
fn chat_output(message: &Value) -> bool {
    message["content"]
        .as_str()
        .is_some_and(|text| !text.trim().is_empty())
        || message["tool_calls"].as_array().is_some_and(|calls| {
            calls.iter().any(|item| {
                item["function"]["name"]
                    .as_str()
                    .is_some_and(|name| !name.trim().is_empty())
            })
        })
}

fn chat_choices(value: &Value) -> Option<&[Value]> {
    if value["object"] == "error"
        || value.get("choices").is_none()
            && ["detail", "statusCode", "message"]
                .iter()
                .any(|name| value.get(name).is_some_and(|v| !v.is_null()))
    {
        return None;
    }
    let choices = match value.get("choices") {
        Some(items) => items.as_array()?.as_slice(),
        None if value.get("usage").is_some_and(Value::is_object) => &[],
        _ => return None,
    };
    choices
        .iter()
        .all(|choice| usable_json(choice) && choice["finish_reason"] != "error")
        .then_some(choices)
}

// Some clients stop reading immediately at the terminal event.
fn inspect_event(
    bytes: &[u8],
    wire_api: WireApi,
    output: &mut bool,
    forward: Option<&mut Forward>,
) -> Option<bool> {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return None;
    };
    let mut data = String::new();
    for line in text.split_terminator(['\r', '\n']) {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.strip_prefix(' ').unwrap_or(value);
        match name {
            "event"
                if value.trim().eq_ignore_ascii_case("error")
                    || (wire_api == WireApi::Responses && failed_responses_event(value.trim())) =>
            {
                return None;
            }
            "data" => {
                data.push_str(value);
                data.push('\n');
            }
            _ => {}
        }
    }
    let data = data.trim();
    if data.is_empty() {
        return Some(false);
    }
    if data == "[DONE]" {
        return if wire_api == WireApi::ChatCompletions {
            output.then_some(true)
        } else {
            Some(false)
        };
    }
    if let Some(forward) = forward {
        forward.verify(data.as_bytes(), wire_api, true)?;
    }
    let value = serde_json::from_str::<Value>(data).ok()?;
    if !usable_json(&value) {
        return None;
    }
    if wire_api == WireApi::ChatCompletions {
        let choices = chat_choices(&value)?;
        *output |= choices.iter().any(|choice| chat_output(&choice["delta"]));
        let finished = !choices.is_empty()
            && choices
                .iter()
                .all(|c| c["finish_reason"].as_str().is_some_and(|r| !r.is_empty()));
        return (!finished || *output).then_some(finished);
    }
    let kind = value["type"].as_str()?;
    if !kind.starts_with("response.")
        || failed_responses_event(kind)
        || value.get("response").is_some_and(|response| {
            !usable_json(response)
                || !response["incomplete_details"].is_null()
                || matches!(
                    response["status"].as_str(),
                    Some("failed" | "incomplete" | "cancelled")
                )
        })
    {
        return None;
    }
    *output |= match kind {
        "response.output_text.delta" => visible(&value["delta"]),
        "response.output_text.done" => visible(&value["text"]),
        _ => false,
    };
    if kind != "response.completed" {
        return Some(false);
    }
    let response = &value["response"];
    (response["status"] == "completed" && (*output || responses_output(response))).then_some(true)
}

fn visible(value: &Value) -> bool {
    value.as_str().is_some_and(|text| !text.trim().is_empty())
}

fn responses_output(response: &Value) -> bool {
    response["output"].as_array().is_some_and(|items| {
        items.iter().any(|item| {
            item["type"] == "message"
                && item["role"] == "assistant"
                && item["content"].as_array().is_some_and(|content| {
                    content
                        .iter()
                        .any(|part| part["type"] == "output_text" && visible(&part["text"]))
                })
        })
    })
}

fn failed_responses_event(kind: &str) -> bool {
    matches!(
        kind,
        "response.failed" | "response.incomplete" | "response.cancelled" | "response.error"
    )
}

fn usable_json(value: &Value) -> bool {
    value.is_object()
        && value.get("error").is_none_or(Value::is_null)
        && value.get("type").and_then(Value::as_str) != Some("error")
}

fn response_interrupted() -> io::Error {
    io::Error::other("无法继续读取模型服务的响应")
}

async fn non_streaming(
    mut response: reqwest::Response,
    wire_api: WireApi,
    forward: &mut Forward,
) -> Response<RelayBody> {
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if body.len() + chunk.len() <= RESPONSE_LIMIT => {
                body.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            _ => return error(StatusCode::BAD_GATEWAY, "无法读取模型服务的响应"),
        }
    }
    match serde_json::from_slice::<Value>(&body) {
        Ok(value)
            if usable_json(&value)
                && forward.verify(&body, wire_api, false).is_some()
                && match wire_api {
                    WireApi::ChatCompletions => chat_choices(&value).is_some_and(|choices| {
                        choices.iter().any(|item| chat_output(&item["message"]))
                    }),
                    WireApi::Responses => {
                        value["object"] == "response"
                            && value["status"] == "completed"
                            && value["incomplete_details"].is_null()
                            && responses_output(&value)
                    }
                } =>
        {
            respond(StatusCode::OK, "application/json", full(Bytes::from(body)))
        }
        _ => error(StatusCode::BAD_GATEWAY, "模型服务返回了无效内容"),
    }
}

fn upstream_error(status: StatusCode) -> Response<RelayBody> {
    let (status, message) = match status {
        status if status.is_redirection() => (
            StatusCode::BAD_REQUEST,
            "模型服务返回跳转，请检查 API 基础地址",
        ),
        StatusCode::UNAUTHORIZED => (status, "所选 API 未接受密钥，请检查密钥"),
        StatusCode::PAYMENT_REQUIRED => (status, "所选服务本次可用额度不足，请在账号与服务中核实"),
        StatusCode::FORBIDDEN => (status, "模型服务拒绝访问，请检查账号与模型权限"),
        StatusCode::NOT_FOUND => (status, "模型服务未找到所选接口或模型"),
        StatusCode::TOO_MANY_REQUESTS => (status, "模型服务已限流或额度不足"),
        StatusCode::REQUEST_TIMEOUT | StatusCode::GATEWAY_TIMEOUT => (status, "模型服务响应超时"),
        status if status.is_client_error() => (StatusCode::BAD_REQUEST, "模型服务未接受请求"),
        _ => (StatusCode::BAD_GATEWAY, "模型服务暂时不可用"),
    };
    error(status, message)
}

fn error(status: StatusCode, message: &'static str) -> Response<RelayBody> {
    json_response(
        status,
        json!({ "error": {
            "message": message,
            "type": "api_error",
            "code": status.as_u16(),
        }}),
    )
}

fn json_response(status: StatusCode, body: Value) -> Response<RelayBody> {
    respond(
        status,
        "application/json",
        full(Bytes::from(body.to_string())),
    )
}

fn full(bytes: Bytes) -> RelayBody {
    Full::new(bytes)
        .map_err(|never| match never {})
        .boxed_unsync()
}

fn respond(status: StatusCode, content_type: &'static str, body: RelayBody) -> Response<RelayBody> {
    let mut response = Response::new(body);
    *response.status_mut() = status;
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static(content_type));
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[cfg(test)]
mod tests {
    mod mimo;
    mod overlap;
    mod requester;
    #[cfg(any(
        all(target_os = "macos", target_arch = "aarch64"),
        all(windows, target_arch = "x86_64")
    ))]
    mod upstream;
    use super::*;
    use hyper::header::LOCATION;
    use tokio::sync::{mpsc, oneshot};

    fn event_complete(bytes: &[u8], wire_api: WireApi, output: &mut bool) -> Option<bool> {
        inspect_event(bytes, wire_api, output, None)
    }

    fn usable_event(bytes: &[u8], wire_api: WireApi) -> bool {
        event_complete(bytes, wire_api, &mut true).is_some()
    }

    const MODEL: &str = "same-model";
    const KEY: &str = "synthetic-upstream-key";
    const PRIVATE_ERROR: &str = "secret upstream error canary";

    struct Observation {
        path: String,
        headers: HeaderMap,
        body: Bytes,
    }

    async fn mocked_upstream(
        reply: impl Fn(&Observation) -> Response<RelayBody> + Send + Sync + 'static,
    ) -> (String, mpsc::UnboundedReceiver<Observation>, JoinHandle<()>) {
        let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let base = format!("http://{}/selected", socket.local_addr().unwrap());
        let (seen, received) = mpsc::unbounded_channel();
        let reply = Arc::new(reply);
        let task = tokio::spawn(async move {
            let mut connections = JoinSet::new();
            loop {
                tokio::select! {
                    _ = connections.join_next(), if !connections.is_empty() => {}
                    accepted = socket.accept() => {
                        let (socket, _) = accepted.unwrap();
                        let reply = reply.clone();
                        let seen = seen.clone();
                        connections.spawn(async move {
                            let service = service_fn(move |request: Request<Incoming>| {
                                let reply = reply.clone();
                                let seen = seen.clone();
                                async move {
                                    let (parts, body) = request.into_parts();
                                    let observation = Observation {
                                        path: parts.uri.to_string(),
                                        headers: parts.headers,
                                        body: body.collect().await.unwrap().to_bytes(),
                                    };
                                    let response = reply(&observation);
                                    let _ = seen.send(observation);
                                    Ok::<_, Infallible>(response)
                                }
                            });
                            let _ = http1::Builder::new()
                                .serve_connection(TokioIo::new(socket), service).await;
                        });
                    }
                }
            }
        });
        (base, received, task)
    }

    async fn start_for_fixture(base: &str) -> Relay {
        spawn(
            reqwest::Url::parse(&format!("{base}/chat/completions")).unwrap(),
            MODEL.into(),
            KEY.into(),
            client(false).unwrap(),
            WireApi::ChatCompletions,
        )
        .await
        .unwrap()
    }

    fn post(relay: &Relay, body: &Value) -> reqwest::RequestBuilder {
        client(false)
            .unwrap()
            .post(format!("{}/chat/completions", relay.base_url()))
            .bearer_auth(relay.token())
            .json(body)
    }

    fn prompt(model: &str, streaming: bool) -> Value {
        json!({
            "model": model,
            "stream": streaming,
            "messages": [{ "role": "user", "content": "synthetic prompt" }],
        })
    }

    #[tokio::test]
    async fn only_the_selected_request_reaches_the_fixed_endpoint() {
        let (upstream, mut received, fixture) = mocked_upstream(|_| {
            json_response(
                StatusCode::OK,
                json!({"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}),
            )
        })
        .await;
        let relay = start_for_fixture(&upstream).await;
        let _running = overlap::activate(&relay, "Y");
        let local = client(false).unwrap();
        let list = format!("{}/models", relay.base_url());
        let models: Value = local
            .get(&list)
            .bearer_auth(relay.token())
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(models["data"], json!([{ "id": MODEL, "object": "model" }]));
        for request in [
            local.get(&list).bearer_auth("another-local-token"),
            local
                .get(format!("{list}?unexpected"))
                .bearer_auth(relay.token()),
            local
                .get(&list)
                .bearer_auth(relay.token())
                .header(HOST, "unselected.test"),
            post(&relay, &prompt("unselected", false)),
            post(
                &relay,
                &json!({"model":MODEL,"models":["unselected"],"messages":[]}),
            ),
        ] {
            assert!(!request.send().await.unwrap().status().is_success());
        }
        assert!(received.try_recv().is_err());
        let reply = post(&relay, &prompt(MODEL, false))
            .header("x-client-private", "local secret")
            .send()
            .await
            .unwrap();
        assert_eq!(reply.status(), StatusCode::OK);
        let wire = received.recv().await.unwrap();
        assert_eq!(wire.path, "/selected/chat/completions");
        assert_eq!(wire.headers[AUTHORIZATION], format!("Bearer {KEY}"));
        assert!(!wire.headers.contains_key("x-client-private"));
        assert_eq!(
            serde_json::from_slice::<Value>(&wire.body).unwrap(),
            prompt(MODEL, false)
        );
        assert!(received.try_recv().is_err());
        fixture.abort();
    }

    #[tokio::test]
    async fn responses_relay_accepts_only_selected_text_and_sanitizes_failed_replies() {
        let (upstream, mut received, fixture) = mocked_upstream(|request| {
            let input: Value = serde_json::from_slice(&request.body).unwrap();
            let body = if input["input"] == "fail" {
                json!({"object":"response","status":"failed","error":{"message":PRIVATE_ERROR}})
            } else {
                json!({"object":"response","status":"completed","model":MODEL,
                    "output":[{"type":"message","role":"assistant",
                    "content":[{"type":"output_text","text":"Answer"}]}]})
            };
            json_response(StatusCode::OK, body)
        })
        .await;
        let relay = spawn(
            reqwest::Url::parse(&format!("{upstream}/v1/responses")).unwrap(),
            MODEL.into(),
            KEY.into(),
            client(false).unwrap(),
            WireApi::Responses,
        )
        .await
        .unwrap();
        let _running = overlap::activate(&relay, "X");
        let local = client(false).unwrap();
        let send = |path, body: &Value| {
            local
                .post(format!("{}/{path}", relay.base_url()))
                .bearer_auth(relay.token())
                .json(body)
        };
        let valid = json!({"model":MODEL,"input":[{"role":"user","content":[{"type":"input_text","text":"exact request"}]}]});
        for request in [
            send("chat/completions", &valid),
            send("responses?other", &valid),
            send("responses", &prompt(MODEL, false)),
            send("responses", &json!({"model":"other","input":"text"})),
            send(
                "responses",
                &json!({"model":MODEL,"input":"text","tools":[{"type":"web_search"}]}),
            ),
            send(
                "responses",
                &json!({"model":MODEL,"input":"text","previous_response_id":"other"}),
            ),
            local
                .get(format!("{}/models", relay.base_url()))
                .bearer_auth(relay.token()),
        ] {
            assert!(request.send().await.unwrap().status().is_client_error());
        }
        assert!(received.try_recv().is_err());
        let response = send("responses", &valid).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.json::<Value>().await.unwrap()["status"],
            "completed"
        );
        let wire = received.recv().await.unwrap();
        assert_eq!(wire.path, "/selected/v1/responses");
        assert_eq!(wire.headers[AUTHORIZATION], format!("Bearer {KEY}"));
        assert_eq!(serde_json::from_slice::<Value>(&wire.body).unwrap(), valid);

        let response = send("responses", &json!({"model":MODEL,"input":"fail"}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
        assert!(!response.text().await.unwrap().contains(PRIVATE_ERROR));
        assert!(received.try_recv().is_ok());
        assert!(received.try_recv().is_err());
        fixture.abort();
    }

    #[tokio::test]
    async fn never_follows_redirects_or_returns_private_error_content() {
        let (other, mut escaped, other_fixture) =
            mocked_upstream(|_| json_response(StatusCode::OK, json!({ "choices": [] }))).await;
        let destination = HeaderValue::from_str(&format!("{other}/unexpected")).unwrap();
        let (upstream, mut received, fixture) = mocked_upstream(move |request| {
            let body: Value = serde_json::from_slice(&request.body).unwrap();
            let status = if body["stream"] == true {
                StatusCode::TEMPORARY_REDIRECT
            } else {
                StatusCode::UNAUTHORIZED
            };
            let mut response = json_response(status, json!({ "error": PRIVATE_ERROR }));
            response.headers_mut().insert(LOCATION, destination.clone());
            response
                .headers_mut()
                .insert("x-private-error", HeaderValue::from_static(PRIVATE_ERROR));
            response
        })
        .await;
        for (streaming, expected) in [
            (true, StatusCode::BAD_REQUEST),
            (false, StatusCode::UNAUTHORIZED),
        ] {
            let relay = start_for_fixture(&upstream).await;
            let _running = overlap::activate(&relay, "Y");
            let response = post(&relay, &prompt(MODEL, streaming))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), expected);
            assert!(!response.headers().contains_key(LOCATION));
            assert!(!response.headers().contains_key("x-private-error"));
            assert!(!response.text().await.unwrap().contains(PRIVATE_ERROR));
            received.recv().await.unwrap();
        }
        assert!(received.try_recv().is_err());
        assert!(escaped.try_recv().is_err());
        fixture.abort();
        other_fixture.abort();
    }

    #[tokio::test]
    async fn payment_required_stops_peer_retries_on_the_same_connection() {
        let (upstream, mut received, fixture) = mocked_upstream(|_| {
            json_response(StatusCode::PAYMENT_REQUIRED, json!({"error":PRIVATE_ERROR}))
        })
        .await;
        let relay = start_for_fixture(&upstream).await;
        let (_turn, f, _gate) = overlap::activate(&relay, "Y");
        for streaming in [false, true] {
            let response = post(&relay, &prompt(MODEL, streaming))
                .send()
                .await
                .unwrap();
            if !streaming {
                assert_eq!(response.status(), StatusCode::PAYMENT_REQUIRED);
            }
            assert!(response.status().is_client_error());
            assert!(!response.text().await.unwrap().contains(PRIVATE_ERROR));
            assert!(f.get("opencode", "Y").paused);
            assert!(!f.get("opencode", "X").paused);
        }
        assert!(received.try_recv().is_ok());
        assert!(received.try_recv().is_err());
        fixture.abort();
    }

    #[tokio::test]
    async fn retryable_status_does_not_forward_a_second_charge_to_the_provider() {
        for status in [
            StatusCode::TOO_MANY_REQUESTS,
            StatusCode::SERVICE_UNAVAILABLE,
            StatusCode::GATEWAY_TIMEOUT,
        ] {
            let (upstream, mut received, fixture) =
                mocked_upstream(move |_| json_response(status, json!({"error":PRIVATE_ERROR})))
                    .await;
            let relay = start_for_fixture(&upstream).await;
            let _running = overlap::activate(&relay, "Y");
            for _ in 0..2 {
                let reply = post(&relay, &prompt(MODEL, false)).send().await.unwrap();
                assert!(!reply.status().is_success());
                assert!(!reply.text().await.unwrap().contains(PRIVATE_ERROR));
            }
            assert!(received.try_recv().is_ok());
            assert!(received.try_recv().is_err(), "second call after {status}");
            fixture.abort();
        }
    }

    #[tokio::test]
    async fn a_complete_reply_allows_the_next_round_on_the_same_connection() {
        let (upstream, mut received, fixture) = mocked_upstream(|request| {
            let input: Value = serde_json::from_slice(&request.body).unwrap();
            if input["stream"] == true {
                let reply =
                    "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
                respond(
                    StatusCode::OK,
                    "text/event-stream",
                    full(Bytes::from_static(reply.as_bytes())),
                )
            } else {
                json_response(
                    StatusCode::OK,
                    json!({"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}),
                )
            }
        })
        .await;
        let relay = start_for_fixture(&upstream).await;
        let _running = overlap::activate(&relay, "Y");
        for streaming in [false, true, false] {
            let reply = post(&relay, &prompt(MODEL, streaming))
                .send()
                .await
                .unwrap();
            assert!(reply.status().is_success());
            assert!(!reply.bytes().await.unwrap().is_empty());
            assert!(received.try_recv().is_ok());
        }
        fixture.abort();
    }

    #[tokio::test]
    async fn a_truncated_or_failed_stream_does_not_allow_silent_resubmission() {
        for raw in [
            "data: {\"choices\":[{\"delta\":{\"content\":\"started\"}}]}\n\n",
            "data: {\"error\":{\"message\":\"private diagnostic\"}}\n\n",
        ] {
            let (upstream, mut received, fixture) = mocked_upstream(move |_| {
                respond(
                    StatusCode::OK,
                    "text/event-stream",
                    full(Bytes::from_static(raw.as_bytes())),
                )
            })
            .await;
            let relay = start_for_fixture(&upstream).await;
            let _running = overlap::activate(&relay, "Y");
            if let Ok(reply) = post(&relay, &prompt(MODEL, true)).send().await {
                assert!(reply.bytes().await.is_err());
            }
            assert!(received.try_recv().is_ok());
            let denied = post(&relay, &prompt(MODEL, true)).send().await.unwrap();
            assert_eq!(denied.status(), StatusCode::CONFLICT);
            assert!(received.try_recv().is_err());
            fixture.abort();
        }
    }

    #[tokio::test]
    async fn empty_completions_do_not_authorize_a_second_inference() {
        for response in [
            "data: [DONE]\n\n",
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"only\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n",
            "data: {\"object\":\"error\",\"message\":\"private\"}\n\ndata: [DONE]\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\ndata: {\"usage\":",
        ] {
            let (upstream, mut received, fixture) = mocked_upstream(move |_| {
                respond(
                    StatusCode::OK,
                    "text/event-stream",
                    full(Bytes::from_static(response.as_bytes())),
                )
            })
            .await;
            let relay = start_for_fixture(&upstream).await;
            let _running = overlap::activate(&relay, "Y");
            if let Ok(reply) = post(&relay, &prompt(MODEL, true)).send().await {
                assert!(reply.bytes().await.is_err());
            }
            assert!(received.try_recv().is_ok());
            let next = post(&relay, &prompt(MODEL, false)).send().await.unwrap();
            assert!(next.status().is_client_error());
            assert!(received.try_recv().is_err());
            fixture.abort();
        }
    }

    #[tokio::test]
    async fn chat_error_envelopes_do_not_escape_or_enable_retries() {
        for outside in [
            json!({"object":"error","message":PRIVATE_ERROR}),
            json!({"detail":PRIVATE_ERROR}),
            json!({"statusCode":429,"message":PRIVATE_ERROR}),
            json!({"choices":[{"message":{"content":PRIVATE_ERROR},"finish_reason":"error"}]}),
            json!({"choices":[]}),
        ] {
            let frame = format!("data: {outside}\n\n");
            if !outside.get("choices").is_some_and(|c| c == &json!([])) {
                assert!(!usable_event(frame.as_bytes(), WireApi::ChatCompletions));
            }
            let (upstream, mut received, fixture) =
                mocked_upstream(move |_| json_response(StatusCode::OK, outside.clone())).await;
            let relay = start_for_fixture(&upstream).await;
            let _running = overlap::activate(&relay, "Y");
            for _ in 0..2 {
                let reply = post(&relay, &prompt(MODEL, false)).send().await.unwrap();
                assert!(!reply.status().is_success());
                assert!(!reply.text().await.unwrap().contains(PRIVATE_ERROR));
            }
            assert!(received.try_recv().is_ok());
            assert!(received.try_recv().is_err());
            fixture.abort();
        }
    }

    #[test]
    fn normal_tool_and_usage_frames_preserve_only_the_output_flag() {
        let mut output = false;
        for (line, finished, seen) in [
            (r#"{"choices":[],"usage":{"total_tokens":5}}"#, false, false),
            (
                r#"{"choices":[{"delta":{"tool_calls":[{"function":{"name":"read"}}]}}]}"#,
                false,
                true,
            ),
            (
                r#"{"choices":[{"delta":{},"finish_reason":"tool_calls"}]}"#,
                true,
                true,
            ),
            (r#"{"usage":{"total_tokens":6}}"#, false, true),
            ("[DONE]", true, true),
        ] {
            let frame = format!("data: {line}\n\n");
            assert_eq!(
                event_complete(frame.as_bytes(), WireApi::ChatCompletions, &mut output),
                Some(finished)
            );
            assert_eq!(output, seen);
        }
    }

    struct StreamWitness(Option<oneshot::Sender<()>>);

    impl Drop for StreamWitness {
        fn drop(&mut self) {
            if let Some(signal) = self.0.take() {
                let _ = signal.send(());
            }
        }
    }

    #[test]
    fn rejects_explicit_and_json_stream_errors_before_forwarding_the_event() {
        assert!(usable_event(
            b"data: {\"choices\":[]}\r\n\r\n",
            WireApi::ChatCompletions
        ));
        assert!(usable_event(b"data: [DONE]\n\n", WireApi::ChatCompletions));
        assert!(!usable_event(
            b"event: error\r\ndata: {\"message\":\"private diagnostic\"}\r\n\r\n",
            WireApi::ChatCompletions
        ));
        assert!(!usable_event(
            b"data: {\"error\":\ndata: {\"message\":\"private diagnostic\"}}\n\n",
            WireApi::ChatCompletions
        ));
    }

    #[test]
    fn responses_stream_only_forwards_responses_events_without_failure_diagnostics() {
        let wire = WireApi::Responses;
        assert!(usable_event(b"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"text\"}\n\n", wire));
        assert!(usable_event(b"data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"error\":null}}\n\n", wire));
        for frame in [
            "event: response.failed\ndata: {\"message\":\"private\"}\n\n",
            "data: {\"type\":\"response.incomplete\",\"response\":{\"incomplete_details\":{\"reason\":\"private\"}}}\n\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"error\":{\"message\":\"private\"}}}\n\n",
            "data: {\"choices\":[]}\n\n",
        ] {
            assert!(!usable_event(frame.as_bytes(), wire));
        }
    }

    async fn verify_stream_disconnect(drop_listener: bool) {
        let (signal, closed) = oneshot::channel();
        let signal = std::sync::Mutex::new(Some(signal));
        let first = "data: {\"choices\":[]}\n\n";
        let (upstream, _, fixture) = mocked_upstream(move |_| {
            let witness = StreamWitness(signal.lock().unwrap().take());
            let frames =
                futures_lite::stream::unfold((witness, false), move |(witness, sent)| async move {
                    if sent {
                        std::future::pending().await
                    } else {
                        Some((
                            Ok(Frame::data(Bytes::from_static(first.as_bytes()))),
                            (witness, true),
                        ))
                    }
                });
            respond(
                StatusCode::OK,
                "text/event-stream",
                StreamBody::new(frames).boxed_unsync(),
            )
        })
        .await;
        let relay = start_for_fixture(&upstream).await;
        let _running = overlap::activate(&relay, "Y");
        let closed_exchange = relay.failed.clone();
        let address = reqwest::Url::parse(relay.base_url())
            .unwrap()
            .socket_addrs(|| None)
            .unwrap()[0];
        let mut response = post(&relay, &prompt(MODEL, true)).send().await.unwrap();
        let chunk = timeout(Duration::from_secs(3), response.chunk())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert_eq!(chunk, first);
        if drop_listener {
            drop(relay);
            let rest = timeout(Duration::from_secs(3), response.chunk())
                .await
                .unwrap();
            assert!(matches!(rest, Ok(None) | Err(_)));
            assert!(tokio::net::TcpStream::connect(address).await.is_err());
        } else {
            drop(response);
            assert!(tokio::net::TcpStream::connect(address).await.is_ok());
        }
        timeout(Duration::from_secs(3), closed)
            .await
            .unwrap()
            .unwrap();
        assert!(closed_exchange.load(Ordering::Acquire));
        fixture.abort();
    }

    #[tokio::test]
    async fn streams_before_upstream_completion_and_drop_cancels_open_connections() {
        verify_stream_disconnect(true).await;
    }

    #[tokio::test]
    async fn client_cancel_closes_upstream_with_the_relay_still_available() {
        verify_stream_disconnect(false).await;
    }
}
