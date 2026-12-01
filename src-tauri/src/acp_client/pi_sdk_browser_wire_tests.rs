//! The Pi worker's browser offer boundary, using a local SDK facade.
use super::{SDK, fixture_node};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    os::unix::fs::PermissionsExt,
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver},
    time::{Duration, Instant},
};

const CHANNEL: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ACTION: &str = "--farfold-browser-mcp-channel";

const BROWSER_SDK: &str = r#"
export * from "./base.mjs";
import { writeFileSync } from "node:fs";
import { DefaultResourceLoader as Loader, createAgentSession as openSession } from "./base.mjs";

export function createMcpToolName(server, tool) {
  const qualified = "mcp__" + server + "__" + tool;
  return qualified.length > 64
    ? "mcp__" + server + "__" + tool.slice(0, 3) + "_fixture"
    : qualified;
}
export class StdioTransport {
  constructor({command, env, inheritEnv}) {
    if (!command.endsWith("/browser-helper") || inheritEnv !== false || Object.keys(env).length) {
      throw new Error("Browser helper would receive unreviewed launch settings");
    }
  }
  pid = process.pid;
  onClose() {}
  close() {}
}
export function createMcpExtension(options) {
  writeFileSync("fixture-browser-mounted", "");
  return pi => { pi.browser = options; };
}
export class DefaultResourceLoader extends Loader {
  async reload() {
    this.tools = [];
    const pi = {
      on: (event, callback) => { if (event === "tool_call") this.handlers.push(callback); },
      registerMcpServer: (name, config) => {
        if (config.exposure !== "hidden") throw new Error("Unreviewed default exposure");
        const exposed = Object.keys(config.toolExposure).sort().join(",");
        if (exposed !== "click_page_node,input_page_node,observe_page,read_page_snapshot") {
          throw new Error("Unreviewed set of tools");
        }
        for (const [tool, exposure] of Object.entries(config.toolExposure)) {
          this.tools.push({name:createMcpToolName(name, tool), exposure});
        }
        pi.browser.createTransport({name}, this.options.cwd);
      },
      unregisterMcpServer() {},
    };
    for (const factory of this.options.extensionFactories) factory(pi);
  }
}
export async function createAgentSession(options) {
  const result = await openSession(options);
  const session = result.session;
  const tools = options.resourceLoader.tools.filter(tool => options.tools.includes(tool.name));
  let active = [];
  session.getAllTools = () => tools;
  session.getActiveToolNames = () => active;
  session.setActiveToolsByName = names => { active = names.filter(name => tools.some(tool => tool.name === name)); };
  return result;
}
"#;

struct Peer {
    child: Child,
    input: ChildStdin,
    output: Receiver<Value>,
    request_id: u64,
}

impl Peer {
    fn new(workspace: &Path, helper: &Path) -> Self {
        let sdk = workspace.join("fixture.mjs");
        let history = workspace.join("history");
        let mut child = Command::new(fixture_node())
            .args([
                "--input-type=module",
                "--eval",
                include_str!("pi_sdk/worker.mjs"),
                "--",
                sdk.to_str().unwrap(),
                history.to_str().unwrap(),
                "--browser-helper",
                helper.to_str().unwrap(),
            ])
            .current_dir(workspace)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (sender, output) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let frame = serde_json::from_str(&line.unwrap()).expect("JSON-RPC frame");
                if sender.send(frame).is_err() {
                    break;
                }
            }
        });
        Self {
            child,
            input,
            output,
            request_id: 0,
        }
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        self.request_id += 1;
        let id = self.request_id;
        let message = json!({"jsonrpc":"2.0","id":id,"method":method,"params":params});
        writeln!(self.input, "{message}").unwrap();
        self.input.flush().unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let frame = self
                .output
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .unwrap();
            if frame["id"] == id {
                return frame;
            }
        }
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        // This child is a local fixture and owns no external work.
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn helper_offer(helper: &Path) -> Value {
    json!({
        "name": format!("farfold_page_{CHANNEL}"),
        "command": helper,
        "args": [ACTION, format!("ai.farfold.browser.{CHANNEL}"), std::process::id().to_string()],
        "env": [],
    })
}

fn browser_mcp(response: &Value) -> Option<bool> {
    response
        .pointer("/result/_meta/farfoldPiSdk/browserMcp")
        .and_then(Value::as_bool)
}

#[test]
fn pi_sdk_browser_offer_mounts_only_the_reviewed_transport_and_tools() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    std::fs::create_dir(root.join("history")).unwrap();
    std::fs::create_dir(root.join("fixture-settings")).unwrap();
    std::fs::write(root.join("base.mjs"), SDK).unwrap();
    std::fs::write(root.join("fixture.mjs"), BROWSER_SDK).unwrap();
    let helper = root.join("browser-helper");
    let sentinel = root.join("unexpected-helper-start");
    let registered = root.join("fixture-browser-mounted");
    std::fs::write(&helper, "#!/bin/sh\ntouch unexpected-helper-start\n").unwrap();
    std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o700)).unwrap();

    let approved = helper_offer(&helper);
    let mut alternate_command = approved.clone();
    alternate_command["command"] = json!(root.join("other-program"));
    let mut supplied_env = approved.clone();
    supplied_env["env"] = json!([{"name":"FIXTURE_UNREVIEWED","value":"1"}]);
    let mut another_endpoint = approved.clone();
    another_endpoint["args"][1] = json!("ai.farfold.browser.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    let mut invalid_broker = approved.clone();
    invalid_broker["args"][2] = json!("0");
    let mut extra_argument = approved.clone();
    extra_argument["args"]
        .as_array_mut()
        .unwrap()
        .push(json!("other"));

    for (case, offers) in [
        ("no offer", json!([])),
        ("alternate command", json!([alternate_command])),
        ("environment supplied by offer", json!([supplied_env])),
        ("mismatched endpoint", json!([another_endpoint])),
        ("invalid broker pid", json!([invalid_broker])),
        ("unexpected helper argument", json!([extra_argument])),
        ("two offers", json!([approved.clone(), approved])),
    ] {
        let mut peer = Peer::new(&root, &helper);
        let initialization = peer.request(
            "initialize",
            json!({"protocolVersion":1,"clientCapabilities":{}}),
        );
        assert_eq!(browser_mcp(&initialization), Some(true), "{initialization}");
        let open = peer.request("session/new", json!({"cwd":root,"mcpServers":offers}));
        let session_id = open["result"]["sessionId"]
            .as_str()
            .unwrap_or_else(|| panic!("{case}: {open}"));
        assert_ne!(browser_mcp(&open), Some(true), "{case}: {open}");
        let response = peer.request(
            "session/prompt",
            json!({"sessionId":session_id,"prompt":[{"type":"text","text":"fixture-text only"}]}),
        );
        assert_eq!(
            response["result"]["stopReason"], "end_turn",
            "{case}: {response}"
        );
        assert!(
            !registered.exists(),
            "{case} registered a browser transport"
        );
    }
    let mut peer = Peer::new(&root, &helper);
    let initialization = peer.request(
        "initialize",
        json!({"protocolVersion":1,"clientCapabilities":{}}),
    );
    assert_eq!(browser_mcp(&initialization), Some(true), "{initialization}");
    let open = peer.request(
        "session/new",
        json!({"cwd":root,"mcpServers":[helper_offer(&helper)]}),
    );
    assert_eq!(browser_mcp(&open), Some(true), "{open}");
    assert!(registered.exists());
    assert!(!sentinel.exists());
}
