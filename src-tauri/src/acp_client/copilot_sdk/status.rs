use super::ProgramReport;
use crate::acp_client::extension_inventory::{Code, Result, process::FixedExchange};
use serde::Deserialize;
use std::io::{ErrorKind, Write};

pub(super) const MAX_OUTPUT: usize = 16 * 1024;
const MAX_HEADER: usize = 1024;
const STATUS: &str = r#"{"jsonrpc":"2.0","id":1,"method":"status.get","params":{}}"#;

pub(super) struct Exchange {
    request: Vec<u8>,
    sent: usize,
    report: Option<ProgramReport>,
}

impl Default for Exchange {
    fn default() -> Self {
        Self {
            request: format!("Content-Length: {}\r\n\r\n{STATUS}", STATUS.len()).into_bytes(),
            sent: 0,
            report: None,
        }
    }
}

#[derive(Deserialize)]
struct Reply {
    jsonrpc: String,
    id: usize,
    result: Status,
    // A reply may not combine a result with an error or issue a callback.
    method: Option<serde_json::Value>,
    error: Option<serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    version: String,
    protocol_version: u32,
}

impl Exchange {
    pub(super) fn finish(self) -> Result<ProgramReport> {
        self.report.ok_or(Code::InvalidOutput.into())
    }
}

impl FixedExchange for Exchange {
    fn write(&mut self, writer: &mut dyn Write) -> Result<()> {
        if self.sent == self.request.len() {
            return Ok(());
        }
        match writer.write(&self.request[self.sent..]) {
            Ok(0) => Err(Code::QueryFailed.into()),
            Ok(n) => {
                self.sent += n;
                Ok(())
            }
            Err(error)
                if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) =>
            {
                Ok(())
            }
            Err(_) => Err(Code::QueryFailed.into()),
        }
    }

    fn received(&mut self, bytes: &mut Vec<u8>) -> Result<()> {
        if bytes.is_empty() {
            return Ok(());
        }
        if self.done() || self.sent != self.request.len() {
            return Err(Code::InvalidOutput.into());
        }
        let Some(end) = bytes.windows(4).position(|part| part == b"\r\n\r\n") else {
            return if bytes.len() > MAX_HEADER {
                Err(Code::InvalidOutput.into())
            } else {
                Ok(())
            };
        };
        if end > MAX_HEADER {
            return Err(Code::InvalidOutput.into());
        }
        let header = std::str::from_utf8(&bytes[..end]).map_err(|_| Code::InvalidOutput)?;
        let mut lengths = header
            .split("\r\n")
            .filter_map(|line| line.split_once(':'))
            .filter(|(name, _)| name.eq_ignore_ascii_case("content-length"));
        let length = lengths
            .next()
            .and_then(|(_, value)| value.trim().parse::<usize>().ok())
            .filter(|length| (1..=MAX_OUTPUT).contains(length))
            .ok_or(Code::InvalidOutput)?;
        if lengths.next().is_some() {
            return Err(Code::InvalidOutput.into());
        }
        let body = &bytes[end + 4..];
        if body.len() < length {
            return Ok(());
        }
        if body.len() != length {
            return Err(Code::InvalidOutput.into());
        }
        let reply: Reply = serde_json::from_slice(body).map_err(|_| Code::InvalidOutput)?;
        if reply.id != 1
            || reply.jsonrpc != "2.0"
            || reply.method.is_some()
            || reply.error.is_some()
            || reply.result.version.len() > 64
            || semver::Version::parse(&reply.result.version).is_err()
        {
            return Err(Code::InvalidOutput.into());
        }
        self.report = Some(ProgramReport {
            version: reply.result.version,
            protocol_supported: reply.result.protocol_version == 4,
        });
        bytes.fill(0);
        bytes.clear();
        Ok(())
    }

    fn done(&self) -> bool {
        self.report.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(value: &str) -> Vec<u8> {
        format!("Content-Length: {}\r\n\r\n{value}", value.len()).into_bytes()
    }

    fn started() -> Exchange {
        let mut exchange = Exchange::default();
        let mut written = Vec::new();
        exchange.write(&mut written).unwrap();
        exchange.write(&mut written).unwrap();
        assert_eq!(written, frame(STATUS));
        exchange
    }

    #[test]
    fn one_matching_status_frame_may_arrive_in_chunks() {
        let mut exchange = started();
        let complete = frame(
            r#"{"jsonrpc":"2.0","id":1,"result":{"version":"1.0.116","protocolVersion":4,"hostDiagnostics":{"private":"synthetic diagnostic"}}}"#,
        );
        let mut buffer = complete[..7].to_vec();
        exchange.received(&mut buffer).unwrap();
        assert!(!exchange.done());
        buffer.extend(&complete[7..]);
        exchange.received(&mut buffer).unwrap();
        assert!(buffer.is_empty());
        let report = exchange.finish().unwrap();
        assert_eq!(report.version, "1.0.116");
        assert!(report.protocol_supported);
    }

    #[test]
    fn another_protocol_is_reported_without_granting_support() {
        let mut exchange = started();
        exchange
            .received(&mut frame(
                r#"{"jsonrpc":"2.0","id":1,"result":{"version":"1.0.112","protocolVersion":3}}"#,
            ))
            .unwrap();
        assert!(!exchange.finish().unwrap().protocol_supported);
    }

    #[test]
    fn unmatched_duplicate_and_malformed_replies_are_rejected() {
        for input in [
            frame(r#"{"jsonrpc":"2.0","id":2,"result":{"version":"1.0.116","protocolVersion":4}}"#),
            frame(
                r#"{"jsonrpc":"2.0","id":1,"result":{"version":"credential canary","protocolVersion":4}}"#,
            ),
            frame(
                r#"{"jsonrpc":"2.0","id":1,"method":"permission.request","result":{"version":"1.0.116","protocolVersion":4}}"#,
            ),
            b"Content-Length: 12\r\nContent-Length: 12\r\n\r\n".to_vec(),
        ] {
            let mut exchange = started();
            assert_eq!(
                exchange.received(&mut input.clone()).unwrap_err().code,
                Code::InvalidOutput
            );
        }
    }
}
