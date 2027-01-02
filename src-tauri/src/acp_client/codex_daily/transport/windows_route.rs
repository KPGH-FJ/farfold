use super::{BoundListener, Route, SocketAddr, io, numeric_loopback};
use socket2::{Domain, Protocol, Socket, Type};
use std::os::windows::io::AsRawSocket;
use windows_sys::Win32::{
    Foundation::GlobalFree,
    Networking::{
        WinHttp::{WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WinHttpGetIEProxyConfigForCurrentUser},
        WinSock::{SO_EXCLUSIVEADDRUSE, SOL_SOCKET, WSAGetLastError, setsockopt},
    },
};

pub(super) fn bind_without_listening(address: SocketAddr) -> io::Result<BoundListener> {
    let socket = Socket::new(
        Domain::for_address(address),
        Type::STREAM,
        Some(Protocol::TCP),
    )?;
    if address.is_ipv6() {
        socket.set_only_v6(true)?;
    }
    let exclusive = 1i32;
    // SAFETY: the live socket borrows a BOOL for this synchronous option only.
    if unsafe {
        setsockopt(
            socket.as_raw_socket() as usize,
            SOL_SOCKET,
            SO_EXCLUSIVEADDRUSE,
            (&exclusive as *const i32).cast(),
            size_of::<i32>() as i32,
        )
    } != 0
    {
        return Err(io::Error::from_raw_os_error(unsafe { WSAGetLastError() }));
    }
    socket.set_nonblocking(true)?;
    socket.bind(&address.into())?;
    Ok(socket.into())
}

struct Settings(WINHTTP_CURRENT_USER_IE_PROXY_CONFIG);
impl Drop for Settings {
    fn drop(&mut self) {
        for value in [
            self.0.lpszAutoConfigUrl,
            self.0.lpszProxy,
            self.0.lpszProxyBypass,
        ] {
            if !value.is_null() {
                // SAFETY: ownership of each returned string transfers to the caller.
                unsafe {
                    GlobalFree(value.cast());
                }
            }
        }
    }
}

fn fixed_route(proxy: &str) -> io::Result<Route> {
    let address = proxy
        .parse::<SocketAddr>()
        .map_err(|_| io::ErrorKind::Unsupported)?;
    numeric_loopback(&address.ip().to_string(), i32::from(address.port())).map(Route::LocalProxy)
}

pub(super) fn route() -> io::Result<Route> {
    let mut current = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
    // SAFETY: valid out pointer. No proxy script evaluation or auto discovery.
    if unsafe { WinHttpGetIEProxyConfigForCurrentUser(&mut current) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let settings = Settings(current);
    let p = &settings.0;
    if p.fAutoDetect != 0 || !p.lpszAutoConfigUrl.is_null() || !p.lpszProxyBypass.is_null() {
        return Err(io::ErrorKind::Unsupported.into());
    }
    if p.lpszProxy.is_null() {
        return Ok(Route::Direct);
    }
    // SAFETY: WinHTTP returned a NUL-terminated string owned by settings.
    let mut length = 0;
    while length < 256 && unsafe { *p.lpszProxy.add(length) } != 0 {
        length += 1;
    }
    if length == 256 {
        return Err(io::ErrorKind::Unsupported.into());
    }
    let raw = unsafe { std::slice::from_raw_parts(p.lpszProxy, length) };
    fixed_route(&String::from_utf16(raw).map_err(|_| io::ErrorKind::Unsupported)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_script_remote_proxy_credentials_or_ambiguous_route() {
        assert!(matches!(
            fixed_route("127.0.0.1:8080"),
            Ok(Route::LocalProxy(_))
        ));
        assert!(matches!(
            fixed_route("[::1]:8080"),
            Ok(Route::LocalProxy(_))
        ));
        for value in [
            "localhost:128",
            "127.0.0.1:0",
            "10.0.0.8:8080",
            "https=127.0.0.1:1234",
            "name@127.0.0.1:3128",
            "https://example.test/",
        ] {
            assert!(fixed_route(value).is_err());
        }
    }
}
