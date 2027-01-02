//! Host-bound transport for the official client. TLS remains end to end.
use crate::acp_client::extension_inventory::{Code, Result};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::future::Future;
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener as BoundListener};
#[cfg(unix)]
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::pin::Pin;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::task::{Context, Poll};
use std::time::Duration;
#[cfg(test)]
use std::time::Instant;
use subtle::ConstantTimeEq;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Semaphore, oneshot};
use tokio::task::JoinSet;

#[cfg(target_os = "macos")]
#[path = "official_vpn.rs"]
mod official_vpn;

const HOST: &str = "chatgpt.com";
const AUTHORITY: &str = "chatgpt.com:443";
const USER: &str = "farfold";
#[cfg(test)]
const ACCEPT_LIMIT: u8 = 8;
const CONCURRENT_TUNNEL_LIMIT: u8 = 4;
const HEADER_MAX: usize = 4096;
#[cfg(test)]
const BYTE_LIMIT: u64 = 1_048_576;
const HEADER_TIMEOUT: Duration = Duration::from_secs(2);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
#[cfg(test)]
const USE_WINDOW: Duration = Duration::from_secs(120);
const ACTIVATE_TIMEOUT: Duration = Duration::from_secs(2);
#[cfg(test)]
const TRACE_LIMIT: usize = 48;

#[derive(Clone, Copy)]
struct RelayLimits {
    accepts: u8,
    concurrent: u8,
    direction_bytes: u64,
    lifetime: Option<Duration>,
    allow_work_vpn: bool,
}

impl RelayLimits {
    #[cfg(test)]
    const SHORT_TEXT: Self = Self {
        accepts: ACCEPT_LIMIT,
        concurrent: CONCURRENT_TUNNEL_LIMIT,
        direction_bytes: BYTE_LIMIT,
        lifetime: Some(USE_WINDOW),
        allow_work_vpn: false,
    };

    const WORK: Self = Self {
        accepts: 192,
        concurrent: CONCURRENT_TUNNEL_LIMIT,
        direction_bytes: 32 * 1024 * 1024,
        lifetime: None,
        allow_work_vpn: true,
    };
}

struct Relay {
    activation: Option<oneshot::Sender<mpsc::SyncSender<()>>>,
    worker: tauri::async_runtime::JoinHandle<()>,
    _reserved_ipv4: BoundListener,
    _reserved_ipv6: BoundListener,
}

impl Drop for Relay {
    fn drop(&mut self) {
        self.worker.abort();
    }
}

#[derive(Clone)]
pub(crate) struct WorkNetwork {
    relay: Arc<Mutex<Option<Relay>>>,
    #[cfg(test)]
    counts: Arc<TunnelCounts>,
    port: u16,
    password: Arc<str>,
}

#[derive(Default)]
struct TunnelCounts {
    admitted: AtomicU8,
    connected: AtomicU8,
    refused_limit: AtomicU8,
    refused_request: AtomicU8,
    trace: TunnelTrace,
}

#[cfg(not(test))]
#[derive(Default)]
struct TunnelTrace;

#[cfg(not(test))]
impl TunnelTrace {
    fn mark(&self, _ordinal: u8, _category: &'static str) {}
    fn mark_io(&self, _ordinal: u8, _operation: &'static str, _error: &io::Error) {}
}

#[cfg(test)]
struct TunnelIo {
    elapsed_ms: u32,
    ordinal: u8,
    operation: &'static str,
    kind: io::ErrorKind,
}

#[cfg(test)]
/// The relay never inspects tunneled bytes for diagnostics. Ordinal zero is
/// reserved for attempt-wide events. Reserve space for the official notice,
/// process termination and relay close even when socket events fill the trace.
struct TunnelTrace {
    start: Instant,
    marks: Mutex<TunnelTraceMarks>,
}

#[cfg(test)]
struct TunnelTraceMarks {
    events: Vec<(Instant, u8, &'static str)>,
    first_io: Option<(Instant, u8, &'static str, io::ErrorKind)>,
    sealed: bool,
}

#[cfg(test)]
impl Default for TunnelTrace {
    fn default() -> Self {
        Self {
            start: Instant::now(),
            marks: Mutex::new(TunnelTraceMarks {
                events: Vec::with_capacity(TRACE_LIMIT - 2),
                first_io: None,
                sealed: false,
            }),
        }
    }
}

#[cfg(test)]
impl TunnelTrace {
    fn mark(&self, ordinal: u8, category: &'static str) {
        self.record(Instant::now(), ordinal, category, None);
    }

    fn mark_io(&self, ordinal: u8, operation: &'static str, error: &io::Error) {
        self.record(Instant::now(), ordinal, operation, Some(error.kind()));
    }

    fn record(
        &self,
        at: Instant,
        ordinal: u8,
        category: &'static str,
        io_kind: Option<io::ErrorKind>,
    ) {
        if let Ok(mut marks) = self.marks.lock()
            && !marks.sealed
        {
            if marks.events.len() < TRACE_LIMIT - 3 {
                marks.events.push((at, ordinal, category));
            }
            // Capture time precedes lock acquisition. Keep the earliest
            // observation even if another connection records it out of order.
            if let Some(kind) = io_kind
                && marks.first_io.is_none_or(|(first, _, _, _)| at < first)
            {
                marks.first_io = Some((at, ordinal, category, kind));
            }
        }
    }

    fn elapsed_ms(&self, at: Instant) -> u32 {
        u32::try_from(at.saturating_duration_since(self.start).as_millis()).unwrap_or(u32::MAX)
    }

    fn first_io(&self) -> Option<TunnelIo> {
        let (at, ordinal, operation, kind) = self.marks.lock().ok()?.first_io?;
        Some(TunnelIo {
            elapsed_ms: self.elapsed_ms(at),
            ordinal,
            operation,
            kind,
        })
    }

    fn seal(&self) {
        if let Ok(mut marks) = self.marks.lock()
            && !marks.sealed
        {
            // This is explicit owner cleanup, not a socket-originated close.
            // Ignore any worker observations racing with cancellation afterward.
            marks.events.push((Instant::now(), 0, "relay_closed"));
            marks.sealed = true;
        }
    }

    fn snapshot(
        &self,
        official_notice_at: Option<Instant>,
        process_termination_started_at: Option<Instant>,
    ) -> Vec<(u32, u8, &'static str)> {
        let mut marks = self
            .marks
            .lock()
            .map_or_else(|_| Vec::new(), |marks| marks.events.clone());
        if let Some(at) = official_notice_at {
            marks.push((at, 0, "official_notice"));
        }
        if let Some(at) = process_termination_started_at {
            marks.push((at, 0, "process_termination_started"));
        }
        // At the same clock tick the owner receives the notice and starts
        // termination before sealing the trace. Keep that order on ties.
        marks.sort_by_key(|(at, _, category)| (*at, *category == "relay_closed"));
        marks
            .into_iter()
            .map(|(at, ordinal, category)| (self.elapsed_ms(at), ordinal, category))
            .collect()
    }
}

struct Direction {
    eof: &'static str,
    read_io: &'static str,
    write_io: &'static str,
    shutdown_io: &'static str,
    byte_limit: &'static str,
}

const TO_ORIGIN: Direction = Direction {
    eof: "to_origin_eof",
    read_io: "to_origin_read_io",
    write_io: "to_origin_write_io",
    shutdown_io: "to_origin_shutdown_io",
    byte_limit: "to_origin_byte_limit",
};
const FROM_ORIGIN: Direction = Direction {
    eof: "from_origin_eof",
    read_io: "from_origin_read_io",
    write_io: "from_origin_write_io",
    shutdown_io: "from_origin_shutdown_io",
    byte_limit: "from_origin_byte_limit",
};

impl WorkNetwork {
    pub(super) fn hold() -> Result<Self> {
        let route = system_proxy::route().map_err(|_| Code::Unavailable)?;
        Self::hold_route(route, RelayLimits::WORK)
    }

    fn hold_route(route: Route, limits: RelayLimits) -> Result<Self> {
        let ipv4 = bind_without_listening((Ipv4Addr::LOCALHOST, 0).into())
            .map_err(|_| Code::Unavailable)?;
        let port = ipv4.local_addr().map_err(|_| Code::Unavailable)?.port();
        if matches!(route, Route::LocalProxy(address) if address.port() == port) {
            return Err(Code::Unavailable.into());
        }
        // A seatbelt localhost rule covers both address families. Keep the
        // IPv6 port reserved without enabling it for the entire process life.
        let ipv6 = bind_without_listening((Ipv6Addr::LOCALHOST, port).into())
            .map_err(|_| Code::Unavailable)?;
        let mut entropy = [0_u8; 32];
        getrandom::fill(&mut entropy).map_err(|_| Code::Unavailable)?;
        let password: Arc<str> = entropy
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
            .into();
        let listener = ipv4.try_clone().map_err(|_| Code::Unavailable)?;
        let expected = format!("Basic {}", STANDARD.encode(format!("{USER}:{password}")));
        let (activation, wait) = oneshot::channel::<mpsc::SyncSender<()>>();
        let counts = Arc::new(TunnelCounts::default());
        let worker_counts = counts.clone();
        let worker = tauri::async_runtime::spawn(async move {
            let Ok(acknowledge) = wait.await else {
                return;
            };
            // Until approval both sockets are only bound, so no earlier
            // handshake can leave a connection queued for this relay.
            let backlog = i32::from(limits.accepts.min(32));
            #[cfg(unix)]
            let listening = unsafe { libc::listen(listener.as_raw_fd(), backlog) } == 0;
            #[cfg(windows)]
            let listening = socket2::SockRef::from(&listener).listen(backlog).is_ok();
            if !listening {
                return;
            }
            let Ok(listener) = TcpListener::from_std(listener) else {
                return;
            };
            if acknowledge.send(()).is_err() {
                return;
            }
            let serving = relay(
                listener,
                &expected,
                limits,
                worker_counts.clone(),
                move || route.connect(limits.allow_work_vpn),
            );
            if let Some(lifetime) = limits.lifetime {
                if tokio::time::timeout(lifetime, serving).await.is_err() {
                    worker_counts.trace.mark(0, "relay_window_elapsed");
                }
            } else {
                // The work owner drops the relay when its official process ends.
                let _ = serving.await;
            }
        });
        Ok(Self {
            relay: Arc::new(Mutex::new(Some(Relay {
                activation: Some(activation),
                worker,
                _reserved_ipv4: ipv4,
                _reserved_ipv6: ipv6,
            }))),
            #[cfg(test)]
            counts,
            port,
            password,
        })
    }

    #[cfg(test)]
    pub(super) fn port(&self) -> u16 {
        self.port
    }

    pub(super) fn proxy_url(&self) -> String {
        format!("http://{USER}:{}@127.0.0.1:{}", self.password, self.port)
    }

    /// Called only by the captured owner after verifying the official receipt.
    pub(crate) fn enable(&self) -> Result<()> {
        let activation = self
            .relay
            .lock()
            .map_err(|_| Code::Unavailable)?
            .as_mut()
            .and_then(|relay| relay.activation.take())
            .ok_or(Code::RequestConflict)?;
        let (acknowledge, acknowledged) = mpsc::sync_channel(1);
        if activation.send(acknowledge).is_err()
            || acknowledged.recv_timeout(ACTIVATE_TIMEOUT).is_err()
        {
            self.close();
            return Err(Code::Unavailable.into());
        }
        Ok(())
    }

    pub(crate) fn close(&self) {
        if let Ok(mut relay) = self.relay.lock()
            && relay.is_some()
        {
            #[cfg(test)]
            self.counts.trace.seal();
            drop(relay.take());
        }
    }
}

#[cfg(windows)]
use system_proxy::bind_without_listening;

#[cfg(unix)]
fn bind_without_listening(address: SocketAddr) -> io::Result<BoundListener> {
    let family = if address.is_ipv4() {
        libc::AF_INET
    } else {
        libc::AF_INET6
    };
    let socket = unsafe { libc::socket(family, libc::SOCK_STREAM, 0) };
    if socket < 0 {
        return Err(io::Error::last_os_error());
    }
    // From here failure and cancellation also close the reserved descriptor.
    let socket = unsafe { OwnedFd::from_raw_fd(socket) };
    if unsafe { libc::fcntl(socket.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let bind_result = match address {
        SocketAddr::V4(address) => {
            let native = libc::sockaddr_in {
                sin_len: size_of::<libc::sockaddr_in>() as u8,
                sin_family: libc::AF_INET as libc::sa_family_t,
                sin_port: address.port().to_be(),
                sin_addr: libc::in_addr {
                    s_addr: u32::from_ne_bytes(address.ip().octets()),
                },
                sin_zero: [0; 8],
            };
            unsafe {
                libc::bind(
                    socket.as_raw_fd(),
                    (&native as *const libc::sockaddr_in).cast(),
                    libc::socklen_t::from(native.sin_len),
                )
            }
        }
        SocketAddr::V6(address) => {
            let native = libc::sockaddr_in6 {
                sin6_len: size_of::<libc::sockaddr_in6>() as u8,
                sin6_family: libc::AF_INET6 as libc::sa_family_t,
                sin6_port: address.port().to_be(),
                sin6_flowinfo: address.flowinfo(),
                sin6_addr: libc::in6_addr {
                    s6_addr: address.ip().octets(),
                },
                sin6_scope_id: address.scope_id(),
            };
            unsafe {
                libc::bind(
                    socket.as_raw_fd(),
                    (&native as *const libc::sockaddr_in6).cast(),
                    libc::socklen_t::from(native.sin6_len),
                )
            }
        }
    };
    if bind_result != 0 {
        return Err(io::Error::last_os_error());
    }
    let listener = BoundListener::from(socket);
    listener.set_nonblocking(true)?;
    Ok(listener)
}

fn allowed_header(header: &[u8], expected: &str) -> bool {
    let Some(header) = header.strip_suffix(b"\r\n\r\n") else {
        return false;
    };
    let Ok(header) = std::str::from_utf8(header) else {
        return false;
    };
    let mut lines = header.split("\r\n");
    let Some(line) = lines.next() else {
        return false;
    };
    let mut request = line.split(' ');
    if request.next() != Some("CONNECT")
        || request.next() != Some(AUTHORITY)
        || !matches!(request.next(), Some("HTTP/1.1" | "HTTP/1.0"))
        || request.next().is_some()
    {
        return false;
    }
    let mut credentials = None;
    let mut host = None;
    for line in lines {
        let Some((key, value)) = line.split_once(':') else {
            return false;
        };
        if key.is_empty()
            || !key
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            || !value
                .bytes()
                .all(|byte| byte.is_ascii_graphic() || byte == b' ' || byte == b'\t')
        {
            return false;
        }
        let value = value.trim();
        match key.to_ascii_lowercase().as_str() {
            "proxy-authorization" if credentials.is_none() => credentials = Some(value),
            "host" if host.is_none() => host = Some(value),
            "proxy-authorization" | "host" | "content-length" | "transfer-encoding" => {
                return false;
            }
            _ => {}
        }
    }
    host.is_none_or(|value| value == AUTHORITY || value == HOST)
        && credentials.is_some_and(|value| bool::from(value.as_bytes().ct_eq(expected.as_bytes())))
}

async fn read_header(client: &mut TcpStream) -> io::Result<Vec<u8>> {
    let mut bytes = [0_u8; HEADER_MAX];
    let mut size = 0;
    while size < bytes.len() {
        let received = client.read(&mut bytes[size..]).await?;
        if received == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        size += received;
        if bytes[..size].windows(4).any(|suffix| suffix == b"\r\n\r\n") {
            return Ok(bytes[..size].to_vec());
        }
    }
    Err(io::ErrorKind::InvalidData.into())
}

fn public_address(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !matches!(
                (a, b, c),
                (0 | 10 | 127 | 224..=255, _, _)
                    | (100, 64..=127, _)
                    | (169, 254, _)
                    | (172, 16..=31, _)
                    | (192, 0, 0 | 2)
                    | (192, 168, _)
                    | (198, 18 | 19, _)
                    | (198, 51, 100)
                    | (203, 0, 113)
            )
        }
        IpAddr::V6(ip) => {
            let [first, second, ..] = ip.segments();
            (0x2000..0x4000).contains(&first) && (first, second) != (0x2001, 0x0db8)
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Route {
    Direct,
    LocalProxy(SocketAddr),
}

impl Route {
    async fn connect(self, allow_work_vpn: bool) -> io::Result<TcpStream> {
        match self {
            Self::Direct => {
                let addresses: Vec<_> = tokio::net::lookup_host((HOST, 443)).await?.collect();
                let targets: Vec<_> = addresses
                    .iter()
                    .copied()
                    .filter(|target| public_address(target.ip()))
                    .take(8)
                    .collect();
                #[cfg(windows)]
                let _ = allow_work_vpn;
                #[cfg(target_os = "macos")]
                if targets.is_empty() && allow_work_vpn {
                    return official_vpn::connect(&addresses).await;
                }
                TcpStream::connect(targets.as_slice()).await
            }
            Self::LocalProxy(address) => connect_proxy(address).await,
        }
    }
}

fn numeric_loopback(host: &str, port: i32) -> io::Result<SocketAddr> {
    let ip: IpAddr = host.parse().map_err(|_| io::ErrorKind::Unsupported)?;
    let port = u16::try_from(port).map_err(|_| io::ErrorKind::Unsupported)?;
    if !ip.is_loopback() || port == 0 {
        return Err(io::ErrorKind::Unsupported.into());
    }
    Ok(SocketAddr::new(ip, port))
}

async fn connect_proxy(address: SocketAddr) -> io::Result<TcpStream> {
    let mut server = TcpStream::connect(address).await?;
    server
        .write_all(format!("CONNECT {AUTHORITY} HTTP/1.1\r\nHost: {AUTHORITY}\r\n\r\n").as_bytes())
        .await?;
    let header = read_header(&mut server).await?;
    let status = header
        .split(|byte| *byte == b'\r')
        .next()
        .unwrap_or_default();
    let mut status = status.splitn(3, |byte| *byte == b' ');
    if header.windows(4).position(|bytes| bytes == b"\r\n\r\n") != Some(header.len() - 4)
        || !matches!(status.next(), Some(b"HTTP/1.1" | b"HTTP/1.0"))
        || status.next() != Some(b"200")
    {
        return Err(io::ErrorKind::ConnectionRefused.into());
    }
    Ok(server)
}

async fn relay<F: Future<Output = io::Result<TcpStream>> + Send + 'static>(
    listener: TcpListener,
    expected: &str,
    limits: RelayLimits,
    counts: Arc<TunnelCounts>,
    connect: impl Fn() -> F,
) -> io::Result<()> {
    let mut tunnels = JoinSet::new();
    let slots = Arc::new(Semaphore::new(limits.concurrent.into()));
    for ordinal in 1..=limits.accepts {
        let (mut client, _) = listener.accept().await?;
        while tunnels.try_join_next().is_some() {}
        let slot = match slots.clone().try_acquire_owned() {
            Ok(slot)
                if matches!(
                    tokio::time::timeout(HEADER_TIMEOUT, read_header(&mut client)).await,
                    Ok(Ok(header)) if allowed_header(&header, expected)
                ) =>
            {
                Some(slot)
            }
            Ok(_) => {
                counts.refused_request.fetch_add(1, Ordering::SeqCst);
                counts.trace.mark(ordinal, "request_refused");
                None
            }
            Err(_) => {
                counts.refused_limit.fetch_add(1, Ordering::SeqCst);
                counts.trace.mark(ordinal, "concurrency_refused");
                None
            }
        };
        let Some(slot) = slot else {
            let _ = client
                .write_all(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
                .await;
            continue;
        };
        counts.admitted.fetch_add(1, Ordering::SeqCst);
        counts.trace.mark(ordinal, "admitted");
        let pending = connect();
        let tunnel_counts = counts.clone();
        tunnels.spawn(async move {
            // Count dialing and forwarding alike. Slots are returned even on
            // failed connects or cancellation; the accept loop bounds total work.
            let _slot = slot;
            tunnel(
                client,
                pending,
                tunnel_counts,
                ordinal,
                limits.direction_bytes,
            )
            .await
        });
    }
    counts.trace.mark(0, "accept_budget_exhausted");
    while tunnels.join_next().await.is_some() {}
    Ok(())
}

async fn tunnel(
    mut client: TcpStream,
    connect: impl Future<Output = io::Result<TcpStream>>,
    counts: Arc<TunnelCounts>,
    ordinal: u8,
    direction_bytes: u64,
) -> io::Result<()> {
    let mut server = match tokio::time::timeout(CONNECT_TIMEOUT, connect).await {
        Ok(Ok(server)) => server,
        Ok(Err(error)) => {
            counts.trace.mark_io(ordinal, "connect_io", &error);
            return Err(error);
        }
        Err(error) => {
            counts.trace.mark(ordinal, "connect_timeout");
            return Err(error.into());
        }
    };
    if let Err(error) = client
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .await
    {
        counts.trace.mark_io(ordinal, "ack_io", &error);
        return Err(error);
    }
    counts.connected.fetch_add(1, Ordering::SeqCst);
    counts.trace.mark(ordinal, "connected");
    let (read_client, write_client) = client.split();
    let (read_server, write_server) = server.split();
    tokio::try_join!(
        copy_tunnel_direction(
            read_client,
            write_server,
            &counts.trace,
            ordinal,
            &TO_ORIGIN,
            direction_bytes,
        ),
        copy_tunnel_direction(
            read_server,
            write_client,
            &counts.trace,
            ordinal,
            &FROM_ORIGIN,
            direction_bytes,
        ),
    )?;
    Ok(())
}

/// Retain Tokio's bounded copy and identify whether its error originated on the read side.
struct ReadProbe<'a, Reader> {
    inner: Reader,
    failed: &'a mut bool,
}

impl<Reader: AsyncRead + Unpin> AsyncRead for ReadProbe<'_, Reader> {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let probe = self.get_mut();
        let result = Pin::new(&mut probe.inner).poll_read(cx, buffer);
        if matches!(result, Poll::Ready(Err(_))) {
            *probe.failed = true;
        }
        result
    }
}

async fn copy_tunnel_direction(
    read: impl AsyncRead + Unpin,
    mut write: impl AsyncWrite + Unpin,
    trace: &TunnelTrace,
    ordinal: u8,
    direction: &Direction,
    byte_limit: u64,
) -> io::Result<()> {
    let mut read_failed = false;
    let reader = ReadProbe {
        inner: read,
        failed: &mut read_failed,
    };
    let result = tokio::io::copy(&mut reader.take(byte_limit), &mut write).await;
    let copied = result.inspect_err(|error| {
        let event = if read_failed {
            direction.read_io
        } else {
            direction.write_io
        };
        trace.mark_io(ordinal, event, error);
    })?;
    if copied == byte_limit {
        trace.mark(ordinal, direction.byte_limit);
        return Err(io::ErrorKind::InvalidData.into());
    }
    // EOF ends this direction only. A peer can still send its final bytes.
    trace.mark(ordinal, direction.eof);
    write
        .shutdown()
        .await
        .inspect_err(|error| trace.mark_io(ordinal, direction.shutdown_io, error))
}

#[cfg(windows)]
#[path = "windows_route.rs"]
mod system_proxy;

#[cfg(target_os = "macos")]
mod system_proxy {
    use super::{Route, io, numeric_loopback};
    use std::ffi::{CStr, c_char, c_void};
    use std::ptr;

    type Object = *const c_void;
    const UTF8: u32 = 0x0800_0100;
    const SINT32: isize = 3;

    #[link(name = "CFNetwork", kind = "framework")]
    unsafe extern "C" {
        fn CFNetworkCopySystemProxySettings() -> Object;
        fn CFNetworkCopyProxiesForURL(url: Object, settings: Object) -> Object;
        static kCFProxyTypeKey: Object;
        static kCFProxyTypeNone: Object;
        static kCFProxyTypeHTTP: Object;
        static kCFProxyTypeHTTPS: Object;
        static kCFProxyHostNameKey: Object;
        static kCFProxyPortNumberKey: Object;
        static kCFProxyUsernameKey: Object;
        static kCFProxyPasswordKey: Object;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFRelease(object: Object);
        fn CFEqual(first: Object, second: Object) -> u8;
        fn CFGetTypeID(object: Object) -> usize;
        fn CFArrayGetCount(array: Object) -> isize;
        fn CFArrayGetValueAtIndex(array: Object, index: isize) -> Object;
        fn CFDictionaryGetValue(dict: Object, key: Object) -> Object;
        fn CFStringGetTypeID() -> usize;
        fn CFStringGetCString(
            string: Object,
            buffer: *mut c_char,
            size: isize,
            encoding: u32,
        ) -> u8;
        fn CFNumberGetTypeID() -> usize;
        fn CFNumberGetValue(number: Object, kind: isize, result: *mut c_void) -> u8;
        fn CFURLCreateWithBytes(
            alloc: Object,
            bytes: *const u8,
            len: isize,
            encoding: u32,
            base: Object,
        ) -> Object;
    }

    struct Owned(Object);

    impl Owned {
        fn new(value: Object) -> io::Result<Self> {
            if value.is_null() {
                return Err(io::ErrorKind::Unsupported.into());
            }
            Ok(Self(value))
        }
    }

    impl Drop for Owned {
        fn drop(&mut self) {
            // Each owned value comes from a Core Foundation Create or Copy.
            unsafe { CFRelease(self.0) };
        }
    }

    pub(super) fn route() -> io::Result<Route> {
        const URL: &[u8] = b"https://chatgpt.com/backend-api/codex";
        // These functions read local settings and return typed Core Foundation
        // objects. Proxy auto-configuration is returned as a descriptor only.
        // We never run a PAC, use a second route, or read proxy credentials.
        unsafe {
            let settings = Owned::new(CFNetworkCopySystemProxySettings())?;
            let url = Owned::new(CFURLCreateWithBytes(
                ptr::null(),
                URL.as_ptr(),
                URL.len() as isize,
                UTF8,
                ptr::null(),
            ))?;
            let proxies = Owned::new(CFNetworkCopyProxiesForURL(url.0, settings.0))?;
            if CFArrayGetCount(proxies.0) == 0 {
                return Err(io::ErrorKind::Unsupported.into());
            }
            let proxy = CFArrayGetValueAtIndex(proxies.0, 0);
            let kind = CFDictionaryGetValue(proxy, kCFProxyTypeKey);
            if kind.is_null() {
                return Err(io::ErrorKind::Unsupported.into());
            }
            if CFEqual(kind, kCFProxyTypeNone) != 0 {
                return Ok(Route::Direct);
            }
            if (CFEqual(kind, kCFProxyTypeHTTP) == 0 && CFEqual(kind, kCFProxyTypeHTTPS) == 0)
                || !CFDictionaryGetValue(proxy, kCFProxyUsernameKey).is_null()
                || !CFDictionaryGetValue(proxy, kCFProxyPasswordKey).is_null()
            {
                return Err(io::ErrorKind::Unsupported.into());
            }
            let host = CFDictionaryGetValue(proxy, kCFProxyHostNameKey);
            let port = CFDictionaryGetValue(proxy, kCFProxyPortNumberKey);
            let mut host_text = [0; 64];
            let mut port_number = 0_i32;
            if host.is_null()
                || port.is_null()
                || CFGetTypeID(host) != CFStringGetTypeID()
                || CFGetTypeID(port) != CFNumberGetTypeID()
                || CFStringGetCString(host, host_text.as_mut_ptr(), host_text.len() as isize, UTF8)
                    == 0
                || CFNumberGetValue(port, SINT32, (&mut port_number as *mut i32).cast()) == 0
            {
                return Err(io::ErrorKind::Unsupported.into());
            }
            let host = CStr::from_ptr(host_text.as_ptr())
                .to_str()
                .map_err(|_| io::ErrorKind::Unsupported)?;
            numeric_loopback(host, port_number).map(Route::LocalProxy)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn both_ports_are_reserved_without_listening_before_admission() {
        let network = WorkNetwork::hold_route(Route::Direct, RelayLimits::SHORT_TEXT).unwrap();
        let local = (Ipv4Addr::LOCALHOST, network.port()).into();
        let ipv6 = (Ipv6Addr::LOCALHOST, network.port()).into();
        let short_wait = Duration::from_millis(100);
        assert!(bind_without_listening(local).is_err());
        assert!(bind_without_listening(ipv6).is_err());
        assert!(std::net::TcpStream::connect_timeout(&local, short_wait).is_err());
        assert!(std::net::TcpStream::connect_timeout(&ipv6, short_wait).is_err());
        network.clone().enable().unwrap();
        assert!(network.enable().is_err());
        assert!(std::net::TcpStream::connect_timeout(&ipv6, short_wait).is_err());
        assert!(bind_without_listening(ipv6).is_err());
        let mut client = std::net::TcpStream::connect(local).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        client
            .write_all(b"CONNECT example.com:443 HTTP/1.1\r\n\r\n")
            .unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 403"));
        network.close();
        assert!(network.enable().is_err());
    }

    #[test]
    fn admission_rejects_other_hosts_credentials_and_proxied_requests() {
        let expected = "Basic c2FmZQ==";
        let valid = format!(
            "CONNECT {AUTHORITY} HTTP/1.1\r\nHost: {AUTHORITY}\r\nProxy-Authorization: {expected}\r\n\r\n"
        );
        assert!(allowed_header(valid.as_bytes(), expected));
        assert!(allowed_header(
            valid
                .replace("Host: chatgpt.com:443", "Host: chatgpt.com")
                .as_bytes(),
            expected
        ));
        assert!(!allowed_header(valid.as_bytes(), "Basic d3Jvbmc="));
        for rejected in [
            valid.replace("CONNECT", "GET"),
            valid.replace(AUTHORITY, "chatgpt.com.evil:443"),
            valid.replace("Host: chatgpt.com:443", "Host: other.example:443"),
            valid.replace("Host: chatgpt.com:443", "Content-Length: 0"),
            valid.replace(
                "\r\n\r\n",
                "\r\nProxy-Authorization: Basic c2FmZQ==\r\n\r\n",
            ),
            valid.clone() + "unsolicited content",
        ] {
            assert!(!allowed_header(rejected.as_bytes(), expected));
        }
    }

    #[test]
    fn provider_dns_must_not_point_back_inside_local_networks() {
        for address in [
            "0.0.0.0",
            "127.0.0.1",
            "10.1.1.1",
            "169.254.1.1",
            "100.64.0.3",
            "198.18.0.12",
            "198.19.0.12",
            "::1",
            "fc00::3",
            "::ffff:127.0.0.1",
        ] {
            assert!(!public_address(address.parse().unwrap()));
        }
        for address in ["1.1.1.1", "2606:4700:4700::1111"] {
            assert!(public_address(address.parse().unwrap()));
        }
    }

    #[test]
    fn system_route_requires_numeric_loopback_and_valid_port() {
        for host in [
            "localhost",
            "1.1.1.1",
            "10.1.1.1",
            "fc00::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(numeric_loopback(host, 8080).is_err());
        }
        for port in [0, -1, 65536] {
            assert!(numeric_loopback("127.0.0.1", port).is_err());
        }
        assert_eq!(numeric_loopback("127.0.0.1", 8080).unwrap().port(), 8080);
        assert_eq!(numeric_loopback("::1", 8080).unwrap().port(), 8080);
    }

    #[tokio::test]
    async fn system_proxy_only_receives_the_official_connect_and_requires_success() {
        let proxy = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let proxy_address = proxy.local_addr().unwrap();
        let fixture = tokio::spawn(async move {
            for (response, accepted) in [
                (
                    b"HTTP/1.1 407 Proxy Authentication Required\r\n\r\n".as_slice(),
                    false,
                ),
                (
                    b"HTTP/1.1 200 Connection Established\r\n\r\n".as_slice(),
                    true,
                ),
            ] {
                let (mut from_relay, _) = proxy.accept().await.unwrap();
                assert_eq!(
                    read_header(&mut from_relay).await.unwrap(),
                    b"CONNECT chatgpt.com:443 HTTP/1.1\r\nHost: chatgpt.com:443\r\n\r\n",
                );
                from_relay.write_all(response).await.unwrap();
                if accepted {
                    assert_eq!(from_relay.read_u8().await.unwrap(), 0x16);
                }
            }
        });
        assert!(connect_proxy(proxy_address).await.is_err());
        let mut raw_tunnel = connect_proxy(proxy_address).await.unwrap();
        raw_tunnel.write_u8(0x16).await.unwrap();
        fixture.await.unwrap();
    }

    async fn local_fixture(test: impl Future<Output = ()>) {
        tokio::time::timeout(Duration::from_secs(5), test)
            .await
            .expect("loopback fixture did not finish");
    }

    #[tokio::test]
    async fn bounded_authorized_tunnels_forward_encrypted_bytes_without_parsing() {
        local_fixture(async {
            const AUTHORIZATION: &str = "Basic c2FmZQ==";
            let origin = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let origin_address = origin.local_addr().unwrap();
            let gate = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let gate_address = gate.local_addr().unwrap();
            let counts = Arc::new(TunnelCounts::default());
            let relay = tokio::spawn(relay(
                gate,
                AUTHORIZATION,
                RelayLimits::SHORT_TEXT,
                counts.clone(),
                move || TcpStream::connect(origin_address),
            ));

            let receipt = b"HTTP/1.1 200 Connection Established\r\n\r\n";
            let denied = b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n";
            let header = format!(
                "CONNECT {AUTHORITY} HTTP/1.0\r\nProxy-Authorization: {AUTHORIZATION}\r\n\r\n"
            );
            let mut invalid = TcpStream::connect(gate_address).await.unwrap();
            invalid
                .write_all(header.replace(AUTHORITY, "example.com:443").as_bytes())
                .await
                .unwrap();
            assert_eq!(read_header(&mut invalid).await.unwrap(), denied);
            assert_eq!(counts.admitted.load(Ordering::SeqCst), 0);
            assert_eq!(counts.connected.load(Ordering::SeqCst), 0);
            assert_eq!(counts.refused_limit.load(Ordering::SeqCst), 0);
            assert_eq!(counts.refused_request.load(Ordering::SeqCst), 1);

            let mut admitted = Vec::new();
            for _ in 0..CONCURRENT_TUNNEL_LIMIT {
                let mut client = TcpStream::connect(gate_address).await.unwrap();
                client.write_all(header.as_bytes()).await.unwrap();
                let (upstream, _) = origin.accept().await.unwrap();
                let mut received = vec![0; receipt.len()];
                client.read_exact(&mut received).await.unwrap();
                assert_eq!(&received, receipt);
                admitted.push((client, upstream));
            }
            let mut blocked = TcpStream::connect(gate_address).await.unwrap();
            // A full relay refuses before inspecting the new request.
            assert_eq!(read_header(&mut blocked).await.unwrap(), denied);

            let (mut disconnected, mut peer) = admitted.pop().unwrap();
            peer.shutdown().await.unwrap();
            let mut end = [0];
            assert_eq!(disconnected.read(&mut end).await.unwrap(), 0);
            disconnected.shutdown().await.unwrap();
            assert_eq!(peer.read(&mut end).await.unwrap(), 0);

            let mut replacement = TcpStream::connect(gate_address).await.unwrap();
            replacement.write_all(header.as_bytes()).await.unwrap();
            assert_eq!(read_header(&mut replacement).await.unwrap(), receipt);
            admitted.push((replacement, origin.accept().await.unwrap().0));

            let mut still_full = TcpStream::connect(gate_address).await.unwrap();
            assert_eq!(read_header(&mut still_full).await.unwrap(), denied);
            assert!(
                tokio::time::timeout(Duration::from_millis(100), origin.accept())
                    .await
                    .is_err()
            );

            let (mut client, mut upstream) = admitted.pop().unwrap();
            let data = [0x16, 0x03, 0x01, 0x00, 0x00];
            client.write_all(&data).await.unwrap();
            let mut forwarded = [0_u8; 5];
            upstream.read_exact(&mut forwarded).await.unwrap();
            assert_eq!(forwarded, data);
            upstream.write_all(&data).await.unwrap();
            client.read_exact(&mut forwarded).await.unwrap();
            assert_eq!(forwarded, data);
            drop(client);
            drop(upstream);
            drop(admitted);
            relay.await.unwrap().unwrap();
            assert_eq!(
                counts.admitted.load(Ordering::SeqCst),
                CONCURRENT_TUNNEL_LIMIT + 1
            );
            assert_eq!(
                counts.connected.load(Ordering::SeqCst),
                CONCURRENT_TUNNEL_LIMIT + 1
            );
            assert_eq!(
                counts.refused_limit.load(Ordering::SeqCst),
                ACCEPT_LIMIT - CONCURRENT_TUNNEL_LIMIT - 2
            );
            assert_eq!(counts.refused_request.load(Ordering::SeqCst), 1);
        })
        .await;
    }

    #[tokio::test]
    async fn closed_setup_tunnels_do_not_block_the_first_work_tunnel() {
        local_fixture(async {
            const AUTHORIZATION: &str = "Basic c2FmZQ==";
            let origin = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let origin_address = origin.local_addr().unwrap();
            let gate = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let gate_address = gate.local_addr().unwrap();
            let counts = Arc::new(TunnelCounts::default());
            let relay = tokio::spawn(relay(
                gate,
                AUTHORIZATION,
                RelayLimits::SHORT_TEXT,
                counts.clone(),
                move || TcpStream::connect(origin_address),
            ));
            let header = format!(
                "CONNECT {AUTHORITY} HTTP/1.1\r\nProxy-Authorization: {AUTHORIZATION}\r\n\r\n"
            );
            let mut extra = None;
            for attempt in 1..=ACCEPT_LIMIT {
                let mut client = TcpStream::connect(gate_address).await.unwrap();
                let _ = client.write_all(header.as_bytes()).await;
                assert_eq!(
                    tokio::time::timeout(HEADER_TIMEOUT, read_header(&mut client))
                        .await
                        .unwrap()
                        .unwrap(),
                    b"HTTP/1.1 200 Connection Established\r\n\r\n",
                    "closed tunnels must not deny connection {attempt}",
                );
                let (mut upstream, _) = origin.accept().await.unwrap();
                if attempt == ACCEPT_LIMIT {
                    let mut queued = TcpStream::connect(gate_address).await.unwrap();
                    queued.write_all(header.as_bytes()).await.unwrap();
                    assert!(
                        tokio::time::timeout(Duration::from_millis(100), origin.accept())
                            .await
                            .is_err(),
                        "the socket after the accept limit must not dial upstream",
                    );
                    upstream.write_u8(0x16).await.unwrap();
                    assert_eq!(client.read_u8().await.unwrap(), 0x16);
                    extra = Some(queued);
                }
                client.shutdown().await.unwrap();
                upstream.shutdown().await.unwrap();
                let mut end = [0];
                assert_eq!(client.read(&mut end).await.unwrap(), 0);
                assert_eq!(upstream.read(&mut end).await.unwrap(), 0);
            }
            relay.await.unwrap().unwrap();
            let mut extra = extra.unwrap();
            assert!(matches!(
                extra.read_u8().await,
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::UnexpectedEof | io::ErrorKind::ConnectionReset
                    )
            ));
            assert_eq!(counts.admitted.load(Ordering::SeqCst), ACCEPT_LIMIT);
            assert_eq!(counts.connected.load(Ordering::SeqCst), ACCEPT_LIMIT);
            assert_eq!(counts.refused_limit.load(Ordering::SeqCst), 0);
            assert_eq!(counts.refused_request.load(Ordering::SeqCst), 0);
        })
        .await;
    }

    #[tokio::test]
    async fn work_relay_admits_later_connections_and_larger_streams() {
        local_fixture(async {
            const AUTHORIZATION: &str = "Basic c2FmZQ==";
            let origin = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let origin_address = origin.local_addr().unwrap();
            let gate = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let gate_address = gate.local_addr().unwrap();
            let counts = Arc::new(TunnelCounts::default());
            let worker = tokio::spawn(relay(
                gate,
                AUTHORIZATION,
                RelayLimits::WORK,
                counts.clone(),
                move || TcpStream::connect(origin_address),
            ));
            let header = format!(
                "CONNECT {AUTHORITY} HTTP/1.1\r\nProxy-Authorization: {AUTHORIZATION}\r\n\r\n"
            );
            for _ in 0..ACCEPT_LIMIT + 1 {
                let mut client = TcpStream::connect(gate_address).await.unwrap();
                client.write_all(header.as_bytes()).await.unwrap();
                assert_eq!(
                    read_header(&mut client).await.unwrap(),
                    b"HTTP/1.1 200 Connection Established\r\n\r\n",
                );
                let (mut upstream, _) = origin.accept().await.unwrap();
                client.shutdown().await.unwrap();
                assert_eq!(upstream.read(&mut [0]).await.unwrap(), 0);
                let data = vec![0x16; BYTE_LIMIT as usize + 1];
                let mut delivered = Vec::new();
                tokio::try_join!(
                    async {
                        upstream.write_all(&data).await?;
                        upstream.shutdown().await
                    },
                    client.read_to_end(&mut delivered),
                )
                .unwrap();
                assert_eq!(delivered, data);
            }
            assert_eq!(counts.connected.load(Ordering::SeqCst), ACCEPT_LIMIT + 1);
            worker.abort();
            assert!(worker.await.unwrap_err().is_cancelled());
        })
        .await;
    }

    #[tokio::test]
    async fn downstream_write_eof_keeps_the_reverse_stream_open() {
        local_fixture(async {
            let origin = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let origin_address = origin.local_addr().unwrap();
            let gate = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let mut client = TcpStream::connect(gate.local_addr().unwrap())
                .await
                .unwrap();
            let (accepted, _) = gate.accept().await.unwrap();
            let counts = Arc::new(TunnelCounts::default());
            let relay = tokio::spawn(tunnel(
                accepted,
                TcpStream::connect(origin_address),
                counts.clone(),
                1,
                BYTE_LIMIT,
            ));
            let (mut upstream, _) = origin.accept().await.unwrap();
            assert_eq!(
                read_header(&mut client).await.unwrap(),
                b"HTTP/1.1 200 Connection Established\r\n\r\n",
            );
            client.write_all(b"fixture input").await.unwrap();
            client.shutdown().await.unwrap();
            let mut input = Vec::new();
            assert_eq!(upstream.read_to_end(&mut input).await.unwrap(), 13);
            assert_eq!(input, b"fixture input");
            let _ = upstream.write_all(b"fixture reply after EOF").await;
            let _ = upstream.shutdown().await;
            let mut reply = Vec::new();
            client.read_to_end(&mut reply).await.unwrap();
            assert_eq!(reply, b"fixture reply after EOF");
            relay.await.unwrap().unwrap();
            let marks = counts.trace.snapshot(None, None);
            assert_eq!(
                marks
                    .iter()
                    .map(|(_, ordinal, category)| (*ordinal, *category))
                    .collect::<Vec<_>>(),
                [
                    (1, "connected"),
                    (1, "to_origin_eof"),
                    (1, "from_origin_eof"),
                ]
            );
        })
        .await;
    }

    #[tokio::test]
    async fn transfer_distinguishes_origin_eof_from_local_byte_limit() {
        let counts = TunnelCounts::default();
        let input = vec![0x16; BYTE_LIMIT as usize + 1];
        let mut output = Vec::new();
        copy_tunnel_direction(
            &input[..3],
            &mut output,
            &counts.trace,
            1,
            &FROM_ORIGIN,
            BYTE_LIMIT,
        )
        .await
        .unwrap();
        assert_eq!(output.len(), 3);
        let notice = Instant::now();
        output.clear();
        let error = copy_tunnel_direction(
            input.as_slice(),
            &mut output,
            &counts.trace,
            2,
            &FROM_ORIGIN,
            BYTE_LIMIT,
        )
        .await
        .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert_eq!(output.len(), BYTE_LIMIT as usize);
        let marks = counts.trace.snapshot(Some(notice), None);
        assert_eq!(
            marks
                .iter()
                .map(|(_, ordinal, category)| (*ordinal, *category))
                .collect::<Vec<_>>(),
            [
                (1, "from_origin_eof"),
                (0, "official_notice"),
                (2, "from_origin_byte_limit"),
            ]
        );
    }

    #[test]
    fn bounded_trace_reserves_cleanup_and_notice_and_ignores_late_events() {
        let trace = TunnelTrace::default();
        for _ in 0..TRACE_LIMIT {
            trace.mark(1, "admitted");
        }
        trace.seal();
        let closed_at = trace.marks.lock().unwrap().events.last().unwrap().0;
        trace.mark(1, "from_origin_eof");
        let timeline = trace.snapshot(Some(closed_at), Some(closed_at));
        assert_eq!(timeline.len(), TRACE_LIMIT);
        assert_eq!(
            timeline
                .iter()
                .filter_map(|(_, ordinal, category)| (*ordinal == 0).then_some(*category))
                .collect::<Vec<_>>(),
            [
                "official_notice",
                "process_termination_started",
                "relay_closed"
            ],
        );
        assert!(
            !timeline
                .iter()
                .any(|(_, _, category)| *category == "from_origin_eof")
        );
    }

    #[test]
    fn first_tunnel_io_keeps_earliest_capture_even_after_timeline_fills() {
        let trace = TunnelTrace::default();
        for _ in 0..TRACE_LIMIT {
            trace.mark(1, "admitted");
        }
        let later = trace.start + Duration::from_millis(20);
        let earlier = trace.start + Duration::from_millis(10);
        trace.record(
            later,
            3,
            "to_origin_write_io",
            Some(io::ErrorKind::BrokenPipe),
        );
        trace.record(
            earlier,
            2,
            "to_origin_read_io",
            Some(io::ErrorKind::ConnectionReset),
        );
        trace.record(
            earlier,
            1,
            "from_origin_read_io",
            Some(io::ErrorKind::ConnectionAborted),
        );
        trace.seal();
        trace.record(
            trace.start,
            1,
            "connect_io",
            Some(io::ErrorKind::ConnectionRefused),
        );
        let first = trace.first_io().unwrap();
        assert_eq!(
            (first.elapsed_ms, first.ordinal, first.operation, first.kind),
            (10, 2, "to_origin_read_io", io::ErrorKind::ConnectionReset)
        );
        let timeline = trace.snapshot(None, None);
        assert_eq!(timeline.len(), TRACE_LIMIT - 2);
        assert!(timeline.iter().all(|entry| !entry.2.ends_with("_io")));
    }

    #[tokio::test]
    async fn transfer_distinguishes_client_read_from_upstream_write_and_shutdown() {
        struct FailingReader;
        impl AsyncRead for FailingReader {
            fn poll_read(
                self: Pin<&mut Self>,
                _: &mut Context<'_>,
                _: &mut ReadBuf<'_>,
            ) -> Poll<io::Result<()>> {
                Poll::Ready(Err(io::ErrorKind::ConnectionReset.into()))
            }
        }

        struct FailingWriter {
            at_shutdown: bool,
        }
        impl AsyncWrite for FailingWriter {
            fn poll_write(
                self: Pin<&mut Self>,
                _: &mut Context<'_>,
                data: &[u8],
            ) -> Poll<io::Result<usize>> {
                Poll::Ready(if self.at_shutdown {
                    Ok(data.len())
                } else {
                    Err(io::ErrorKind::BrokenPipe.into())
                })
            }

            fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
                Poll::Ready(Ok(()))
            }

            fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
                Poll::Ready(Err(io::ErrorKind::NotConnected.into()))
            }
        }

        let trace = TunnelTrace::default();
        let read_error = copy_tunnel_direction(
            FailingReader,
            tokio::io::sink(),
            &trace,
            1,
            &TO_ORIGIN,
            BYTE_LIMIT,
        )
        .await
        .unwrap_err();
        let write_error = copy_tunnel_direction(
            &b"fixture"[..],
            FailingWriter { at_shutdown: false },
            &trace,
            2,
            &TO_ORIGIN,
            BYTE_LIMIT,
        )
        .await
        .unwrap_err();
        let shutdown_error = copy_tunnel_direction(
            &b"fixture"[..],
            FailingWriter { at_shutdown: true },
            &trace,
            3,
            &TO_ORIGIN,
            BYTE_LIMIT,
        )
        .await
        .unwrap_err();
        assert_eq!(read_error.kind(), io::ErrorKind::ConnectionReset);
        assert_eq!(write_error.kind(), io::ErrorKind::BrokenPipe);
        assert_eq!(shutdown_error.kind(), io::ErrorKind::NotConnected);
        let first = trace.first_io().unwrap();
        assert_eq!(
            (first.ordinal, first.operation, first.kind),
            (1, "to_origin_read_io", io::ErrorKind::ConnectionReset)
        );
        let marks = trace.snapshot(None, None);
        assert_eq!(
            marks
                .iter()
                .map(|(_, ordinal, category)| (*ordinal, *category))
                .collect::<Vec<_>>(),
            [
                (1, "to_origin_read_io"),
                (2, "to_origin_write_io"),
                (3, "to_origin_eof"),
                (3, "to_origin_shutdown_io")
            ],
        );
    }
}
