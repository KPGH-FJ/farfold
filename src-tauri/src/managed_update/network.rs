use std::time::Duration;

/// Each successful package read starts another interval. The installer
/// receives verified bytes after the network request finishes.
pub(super) fn with_progress_timeout(
    client: reqwest::ClientBuilder,
    timeout: Duration,
) -> reqwest::ClientBuilder {
    client.connect_timeout(timeout).read_timeout(timeout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::TcpListener;

    const IDLE: Duration = Duration::from_millis(500);
    const GAP: Duration = Duration::from_millis(70);

    async fn read_package(
        first_byte_delay: Duration,
        chunk_delay: Duration,
    ) -> Result<Vec<u8>, reqwest::Error> {
        crate::transport_security::ensure_rustls_crypto_provider();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut connection, _) = listener.accept().await.unwrap();
            connection.set_nodelay(true).unwrap();
            // Closing with unread request bytes can reset the socket on Windows.
            let mut request = BufReader::new(&mut connection).lines();
            loop {
                let header = request
                    .next_line()
                    .await
                    .unwrap()
                    .expect("request ended before the header terminator");
                if header.is_empty() {
                    break;
                }
            }
            tokio::time::sleep(first_byte_delay).await;
            if connection
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\na")
                .await
                .is_err()
            {
                return;
            }
            for byte in b"bcdefghij" {
                tokio::time::sleep(chunk_delay).await;
                if connection.write_all(&[*byte]).await.is_err() {
                    return;
                }
            }
        });
        let client = with_progress_timeout(reqwest::ClientBuilder::new().no_proxy(), IDLE)
            .build()
            .unwrap();
        let read = async {
            let mut response = client.get(endpoint).send().await?;
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await? {
                bytes.extend_from_slice(&chunk);
            }
            Ok(bytes)
        }
        .await;
        server.abort();
        let _ = server.await;
        read
    }

    #[tokio::test]
    async fn a_silent_update_connection_reaches_a_network_error() {
        assert!(
            read_package(IDLE * 2, Duration::ZERO)
                .await
                .unwrap_err()
                .is_timeout()
        );
    }

    #[tokio::test]
    async fn a_stalled_package_read_reaches_a_network_error() {
        assert!(
            read_package(Duration::ZERO, IDLE * 2)
                .await
                .unwrap_err()
                .is_timeout()
        );
    }

    #[tokio::test]
    async fn a_slow_package_can_finish_while_bytes_keep_arriving() {
        // Nine gaps take longer than the idle deadline; each read still advances.
        let started = std::time::Instant::now();
        assert_eq!(
            read_package(Duration::ZERO, GAP).await.unwrap(),
            b"abcdefghij"
        );
        assert!(started.elapsed() > IDLE);
    }
}
