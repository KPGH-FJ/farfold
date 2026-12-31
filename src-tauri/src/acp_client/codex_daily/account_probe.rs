//! The Windows helper owns both pipes. Only the fixed, cached-account
//! handshake is writable. Never copy parent stdin or return RPC frames.
use super::wire::Exchange;
use crate::acp_client::extension_inventory::{Code, Result, output, process::FixedExchange};
use std::io::{Read, Write};

pub(in crate::acp_client) fn receipt(bytes: &[u8]) -> Result<String> {
    if bytes.len() != 64
        || !bytes
            .iter()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
    {
        return Err(Code::InvalidOutput.into());
    }
    String::from_utf8(bytes.to_owned()).map_err(|_| Code::InvalidOutput.into())
}

pub(in crate::acp_client) fn drive(mut reader: impl Read, writer: impl Write) -> Result<String> {
    let mut exchange = Exchange::account()?;
    let mut input = Some(writer);
    let mut frame = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut left = output::STDOUT_LIMIT;

    let result = (|| {
        loop {
            if exchange.done() {
                // EOF requests normal shutdown. Validate the tail and exit too.
                input.take();
            } else if let Some(input) = input.as_mut() {
                let mut requests = Vec::new();
                exchange.write(&mut requests)?;
                input.write_all(&requests).map_err(|_| Code::QueryFailed)?;
                input.flush().map_err(|_| Code::QueryFailed)?;
            }
            let n = reader.read(&mut chunk).map_err(|_| Code::QueryFailed)?;
            if n == 0 {
                break;
            }
            left = left.checked_sub(n).ok_or(Code::OutputLimit)?;
            frame.extend_from_slice(&chunk[..n]);
            chunk[..n].fill(0);
            exchange.received(&mut frame)?;
        }
        Ok(exchange.finish_account(&frame)?.fingerprint())
    })();
    frame.fill(0);
    chunk.fill(0);
    result
}

pub(in crate::acp_client) fn discard_diagnostics(mut reader: impl Read) -> Result<()> {
    let mut left = output::STDERR_LIMIT;
    let mut chunk = [0; 4096];
    loop {
        let n = reader.read(&mut chunk).map_err(|_| Code::QueryFailed)?;
        chunk.fill(0);
        if n == 0 {
            return Ok(());
        }
        left = left.checked_sub(n).ok_or(Code::OutputLimit)?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use std::io::Cursor;

    fn replies() -> (Vec<u8>, Vec<u8>) {
        let reply = |id, result| format!("{}\n", json!({"id":id,"result":result})).into_bytes();
        let init = reply(1, json!({"userAgent":"controlled"}));
        let account = reply(
            2,
            json!({
                "activeSessionId":"sample", "sessions":[{
                    "sessionId":"sample", "isActive":true, "userId":"synthetic",
                    "selectedWorkspaceAccountId":"separate", "workspaces":[{"accountId":"separate"}]
                }]
            }),
        );
        (init, account)
    }

    #[test]
    fn fixed_probe_can_only_request_one_cached_account_list_and_return_a_digest() {
        let (init, account) = replies();
        let mut writes = Vec::new();
        let digest = drive(Cursor::new(init).chain(Cursor::new(account)), &mut writes).unwrap();
        assert_eq!(receipt(digest.as_bytes()).unwrap(), digest);
        let requests = writes
            .split(|b| *b == b'\n')
            .filter(|line| !line.is_empty())
            .map(|line| serde_json::from_slice::<Value>(line).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(requests.len(), 3);
        assert_eq!(requests[0]["method"], "initialize");
        assert_eq!(requests[1]["method"], "initialized");
        assert_eq!(requests[2]["method"], "accountSession/list");
        assert_eq!(
            requests[2]["params"],
            json!({"refreshWorkspaceMetadata":false})
        );
    }

    #[test]
    fn an_early_result_a_parent_command_or_a_partial_reply_cannot_pass() {
        let (init, mut account) = replies();
        let mut writes = Vec::new();
        let early = [init.clone(), account.clone()].concat();
        assert!(drive(early.as_slice(), &mut writes).is_err());
        assert_eq!(writes.iter().filter(|b| **b == b'\n').count(), 1);
        let command = b"{\"method\":\"turn/start\",\"params\":{},\"id\":2}\n";
        assert!(drive(init.as_slice().chain(command.as_slice()), Vec::new()).is_err());
        assert!(drive(init.as_slice(), Vec::new()).is_err());
        account.extend_from_slice(b"{");
        assert!(drive(init.as_slice().chain(account.as_slice()), Vec::new()).is_err());
        assert!(receipt(&account).is_err());
        for invalid in ["0".repeat(63), "1".repeat(65), "Z".repeat(64)] {
            assert!(receipt(invalid.as_bytes()).is_err());
        }
    }

    #[test]
    fn the_entire_stream_is_bounded_including_diagnostics() {
        assert!(discard_diagnostics(std::io::repeat(0).take(output::STDERR_LIMIT as u64)).is_ok());
        assert_eq!(
            discard_diagnostics(std::io::repeat(0)).unwrap_err().code,
            Code::OutputLimit
        );
        assert_eq!(
            drive(std::io::repeat(b' '), Vec::new()).unwrap_err().code,
            Code::OutputLimit
        );
    }
}
