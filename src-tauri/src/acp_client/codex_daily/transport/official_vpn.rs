//! A workspace conversation can use the system tunnel's synthetic address for chatgpt.com.
use std::ffi::CString;
use std::io;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::os::fd::AsRawFd;
use std::process::Stdio;
use std::time::Duration;
use tokio::net::{TcpSocket, TcpStream};

const ROUTE_TIMEOUT: Duration = Duration::from_secs(2);
const ROUTE_OUTPUT_LIMIT: usize = 4096;

/// The caller resolves the fixed official authority and only reaches this
/// branch if there is no public answer. No settings or arbitrary host are read.
pub(super) async fn connect(addresses: &[SocketAddr]) -> io::Result<TcpStream> {
    let endpoint = synthetic_endpoint(addresses)?;
    let interface = host_interface(*endpoint.ip(), None).await?;
    let name = CString::new(interface.as_bytes()).map_err(|_| unavailable())?;
    let index = unsafe { libc::if_nametoindex(name.as_ptr()) };
    if index == 0 {
        return Err(unavailable());
    }

    let socket = TcpSocket::new_v4()?;
    let result = unsafe {
        libc::setsockopt(
            socket.as_raw_fd(),
            libc::IPPROTO_IP,
            libc::IP_BOUND_IF,
            std::ptr::from_ref(&index).cast(),
            std::mem::size_of_val(&index) as libc::socklen_t,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    // A scoped query guards against a default route and against the route or
    // interface changing during socket setup. IP_BOUND_IF prevents fallback
    // to a different interface while connecting. TLS remains end to end.
    if host_interface(*endpoint.ip(), Some(&interface)).await? != interface
        || unsafe { libc::if_nametoindex(name.as_ptr()) } != index
    {
        return Err(unavailable());
    }
    socket.connect((*endpoint).into()).await
}

fn synthetic_endpoint(addresses: &[SocketAddr]) -> io::Result<&SocketAddrV4> {
    let Some((SocketAddr::V4(first), rest)) = addresses.split_first() else {
        return Err(unavailable());
    };
    let [a, b, _, _] = first.ip().octets();
    if a != 198
        || !matches!(b, 18 | 19)
        || first.port() != 443
        || rest.iter().any(|other| other != &SocketAddr::V4(*first))
    {
        return Err(unavailable());
    }
    Ok(first)
}

async fn host_interface(ip: Ipv4Addr, bound_interface: Option<&str>) -> io::Result<String> {
    let mut route = async_process::Command::new("/sbin/route");
    route
        .args(["-n", "get", "-host"])
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(interface) = bound_interface {
        route.args(["-ifscope", interface]);
    }
    let output = tokio::time::timeout(ROUTE_TIMEOUT, route.arg(ip.to_string()).output()).await??;
    if !output.status.success() || output.stdout.len() > ROUTE_OUTPUT_LIMIT {
        return Err(unavailable());
    }
    let stdout = std::str::from_utf8(&output.stdout).map_err(|_| unavailable())?;
    route_interface(stdout, ip)
        .map(str::to_owned)
        .ok_or_else(unavailable)
}

fn route_interface(output: &str, expected: Ipv4Addr) -> Option<&str> {
    let destination: Ipv4Addr = route_field(output, "destination")?.parse().ok()?;
    let interface = route_field(output, "interface")?;
    let number = interface.strip_prefix("utun")?;
    let flags = route_field(output, "flags")?
        .strip_prefix('<')?
        .strip_suffix('>')?;
    let flag = |name| flags.split(',').any(|candidate| candidate == name);
    (destination == expected
        && !number.is_empty()
        && number.bytes().all(|byte| byte.is_ascii_digit())
        && interface.len() < libc::IF_NAMESIZE
        && flag("UP")
        && flag("HOST")
        && !flag("REJECT")
        && !flag("BLACKHOLE"))
    .then_some(interface)
}

fn route_field<'a>(output: &'a str, field: &str) -> Option<&'a str> {
    let mut matches = output.lines().filter_map(|line| {
        let (key, value) = line.trim().split_once(':')?;
        (key == field).then(|| value.trim())
    });
    let first = matches.next()?;
    matches.next().is_none().then_some(first)
}

fn unavailable() -> io::Error {
    io::ErrorKind::AddrNotAvailable.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vpn_has_one_unambiguous_synthetic_ipv4_endpoint_on_https() {
        for allowed in ["198.18.0.12:443", "198.19.255.4:443"] {
            let address = allowed.parse().unwrap();
            assert_eq!(synthetic_endpoint(&[address, address]).unwrap().port(), 443);
        }
        for rejected in [
            "127.0.0.1:443",
            "10.1.2.3:443",
            "169.254.169.254:443",
            "198.20.0.12:443",
            "[::ffff:198.18.0.12]:443",
            "198.18.0.12:80",
        ] {
            assert!(synthetic_endpoint(&[rejected.parse().unwrap()]).is_err());
        }
        let first = "198.18.0.12:443".parse().unwrap();
        for other in ["198.18.0.13:443", "127.0.0.1:443"] {
            assert!(synthetic_endpoint(&[first, other.parse().unwrap()]).is_err());
        }
        assert!(synthetic_endpoint(&[]).is_err());
    }

    #[test]
    fn vpn_route_must_be_an_exact_up_host_route_on_utun() {
        let output = "    route to: 198.18.0.12\n destination: 198.18.0.12\n   interface: utun7\n       flags: <UP,HOST,DONE,WASCLONED,IFSCOPE,IFREF,GLOBAL>\n";
        let expected = Ipv4Addr::new(198, 18, 0, 12);
        assert_eq!(route_interface(output, expected), Some("utun7"));
        for rejected in [
            output.replace("destination: 198.18.0.12", "destination: 198.18.0.0"),
            output.replace("utun7", "en0"),
            output.replace("utun7", "utun-7"),
            output.replace("utun7", "utun7 en0"),
            output.replace("UP,", ""),
            output.replace("HOST,", ""),
            output.replace("GLOBAL", "REJECT"),
            output.replace("GLOBAL", "BLACKHOLE"),
            format!("{output}interface: utun8\n"),
            format!("{output}destination: 198.18.0.12\n"),
        ] {
            assert_eq!(route_interface(&rejected, expected), None, "{rejected}");
        }
    }
}
