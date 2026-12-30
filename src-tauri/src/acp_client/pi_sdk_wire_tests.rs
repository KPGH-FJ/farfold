//! The production Pi worker on the common manager and pump, with a local
//! substitute for the SDK APIs. No external provider, login or tool process.
use super::{manager::AcpManager, pump::SessionSink};
use crate::meta_store::{AgentRow, MetaStore};
use agent_client_protocol::schema::v1::ContentBlock;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
    time::Duration,
};
use tokio::sync::mpsc;

#[cfg(unix)]
#[path = "pi_sdk_browser_wire_tests.rs"]
mod browser_tests;

const PI_REGISTRY_ID: &str = "registry:pi-acp";
const PI_SDK_PACKAGE: &str = "@earendil-works/pi-coding-agent";
const SDK_SELECTION_SETTING: &str = "conversation.sdkInstallation.v1:registry:pi-acp";
const LEGACY_WIRE: &str = r#"
const input = require("node:readline").createInterface({input:process.stdin});
const send = value => process.stdout.write(JSON.stringify({jsonrpc:"2.0",...value})+"\n");
input.on("line", line => {
  const {method,id,params} = JSON.parse(line);
  if (method==="initialize") {
    send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true},authMethods:[]}});
  } else if (method==="session/load" && params.sessionId==="fixture-legacy") {
    send({method:"session/update",params:{sessionId:params.sessionId,update:{
      sessionUpdate:"agent_message_chunk",content:{type:"text",text:"fixture original ACP history"}}}});
    send({id,result:{}});
  } else if (id !== undefined) {
    send({id,error:{code:-32601,message:"only fixture legacy history is allowed"}});
  }
});
"#;

const SDK: &str = r#"
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const model = { provider: "openrouter", id: "farfold-fixture-model", name: "Fixture model",
  reasoning: true, input: ["text", "image"] };
const textOnlyModel = { ...model, id: "farfold-fixture-text-only", input: ["text"] };
const defaults = {defaultProvider:model.provider, defaultModel:model.id, defaultThinkingLevel:"medium"};
const load = file => readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
const append = (file, value) => appendFileSync(file, JSON.stringify(value) + "\n");
export const CURRENT_SESSION_VERSION = 3;
export const getAgentDir = () => path.join(process.cwd(), "fixture-settings");

export class SettingsManager {
  static create() { return new SettingsManager(); }
  static inMemory() { return new SettingsManager(); }
  getGlobalSettings() { return defaults; }
  getDefaultProvider() { return model.provider; }
  getDefaultModel() { return model.id; }
  getDefaultThinkingLevel() { return "medium"; }
  getModelThinkingLevel() { return undefined; }
  getBlockImages() { return path.basename(process.cwd()) === "images-disabled"; }
}
export class ModelRuntime {
  static async create() { return new ModelRuntime(); }
  getModel(provider, id) { return this.getModels().find(model => model.provider === provider && model.id === id); }
  getModels() { return [model, textOnlyModel]; }
  hasConfiguredAuth(provider) { return provider === model.provider; }
}
export class DefaultResourceLoader {
  constructor(options) { this.options = options; this.handlers = []; }
  async reload() {
    for (const factory of this.options.extensionFactories ?? []) {
      factory({on:(event, callback) => { if (event === "tool_call") this.handlers.push(callback); }});
    }
  }
}
export class SessionManager {
  constructor(cwd, id, file) { Object.assign(this, {cwd, id, file}); }
  static create(cwd, dir, {id}) {
    mkdirSync(dir, {recursive: true});
    return new SessionManager(cwd, id, path.join(dir, "fixture_" + id + ".jsonl"));
  }
  static open(file) {
    const [header] = load(file);
    return new SessionManager(header.cwd, header.id, file);
  }
  getSessionId() { return this.id; }
  getCwd() { return this.cwd; }
  getSessionFile() { return this.file; }
  getHeader() {
    return {type: "session", version: CURRENT_SESSION_VERSION, id: this.id, cwd: this.cwd,
      timestamp: new Date().toISOString()};
  }
  getEntries() { return existsSync(this.file) ? load(this.file).slice(1) : []; }
  getBranch() { return this.getEntries(); }
  record(message, selected, level) {
    if (!existsSync(this.file)) {
      append(this.file, this.getHeader());
      append(this.file, {type:"model_change", provider:selected.provider, modelId:selected.id});
      append(this.file, {type:"thinking_level_change", thinkingLevel:level});
    }
    append(this.file, {type:"message", id:String(this.getEntries().length + 1), parentId:null,
      timestamp:new Date().toISOString(), message});
  }
}

export async function createAgentSession(options) {
  const manager = options.sessionManager;
  const handlers = options.resourceLoader?.handlers ?? [];
  let listener;
  let pending;
  let operation = 0;
  const session = {
    sessionId: manager.getSessionId(), model: options.model ?? model,
    thinkingLevel: options.thinkingLevel ?? "medium",
    get isIdle() { return pending === undefined; },
    getAvailableThinkingLevels() { return ["off", "low", "medium"]; },
    async setModel(next) { this.model = next; },
    setThinkingLevel(next) { this.thinkingLevel = next; },
    async bindExtensions() {},
    subscribe(callback) { listener = callback; return () => { listener = undefined; }; },
    async prompt(text, options = {}) {
      if (typeof text !== "string" || pending) throw new Error("fixture prompt ownership");
      const controller = new AbortController();
      const run = ++operation;
      let resolve;
      const done = new Promise(next => { resolve = next; });
      pending = {controller, done};
      const user = {role:"user", content:[{type:"text", text}, ...(options.images ?? [])],
        timestamp: Date.now()};
      const record = message => manager.record(message, this.model, this.thinkingLevel);
      record(user);
      appendFileSync(path.join(manager.getCwd(), "fixture-prompts.txt"), text + "\n");
      const emit = event => listener?.(event);
      try {
        emit({type:"agent_start"});
        emit({type:"message_start", message:user});
        emit({type:"message_end", message:user});
        if (text === "fixture-text-native") {
          emit({type:"future_session_envelope", extension:{sequence:[1,null,3]}});
          emit({type:"auto_retry_end", success:false, finalError:"private-retry-canary"});
        }
        if (!text.startsWith("fixture-text")) {
          const toolCallId = "fixture-tool-" + run;
          const args = {path:"fixture-result.txt", content:text};
          const call = {type:"toolCall", id:toolCallId, name:"write", arguments:args};
          const intermediate = {role:"assistant", provider:model.provider, model:model.id,
            stopReason:"toolUse", content:[call], timestamp:Date.now()};
          emit({type:"message_start", message:intermediate});
          emit({type:"message_update", message:intermediate,
            assistantMessageEvent:{type:"toolcall_end", contentIndex:0, toolCall:call, partial:intermediate}});
          emit({type:"message_end", message:intermediate});
          record(intermediate);
          emit({type:"tool_execution_start", toolCallId, toolName:"write", args});
          let denied = false;
          for (const handler of handlers) {
            const decision = await handler({type:"tool_call", toolCallId, toolName:"write", input:args},
              {cwd:manager.getCwd(), sessionManager:manager});
            if (decision?.block) { denied = true; break; }
          }
          denied ||= controller.signal.aborted;
          if (!denied) appendFileSync(path.join(manager.getCwd(), "fixture-result.txt"), text + "\n");
          const result = {role:"toolResult", toolCallId, toolName:"write",
            content:[{type:"text", text:denied ? "fixture denied" : "fixture executed"}],
            isError:denied, timestamp:Date.now()};
          if (!controller.signal.aborted) record(result);
          emit({type:"tool_execution_end", toolCallId, toolName:"write", result, isError:denied});
        }
        const aborted = controller.signal.aborted;
        const reply = "fixture reply: " + text;
        const message = {role:"assistant", provider:this.model.provider, model:this.model.id,
          stopReason:aborted ? "aborted" : "stop", content:aborted ? [] : [{type:"text", text:reply}],
          timestamp:Date.now()};
        if (text === "fixture-text-native") {
          message.usage = {input:7, output:2};
          message.errorMessage = "private-provider-canary";
          message.diagnostics = [{type:"error", error:{
            message:"private-diagnostic-canary", stack:"private-stack-canary"
          }}];
        }
        if (!aborted) {
          emit({type:"message_start", message});
          emit({type:"message_update", message,
            assistantMessageEvent:{type:"text_delta", contentIndex:0, delta:reply,
              partial:text === "fixture-text-native" ? {content:"x".repeat(65_536)} : message}});
        }
        record(message);
        emit({type:"message_end", message});
        emit({type:"agent_end", messages:[user,message]});
      } finally {
        pending = undefined;
        resolve();
      }
    },
    async abort() {
      if (!pending) return;
      pending.controller.abort();
      await pending.done;
    },
    async dispose() {},
  };
  return {session};
}
"#;

struct Fixture {
    _dir: tempfile::TempDir,
    root: PathBuf,
    store: MetaStore,
    agent: AgentRow,
    manager: AcpManager,
}

fn fixture_node() -> PathBuf {
    std::env::split_paths(&std::env::var_os("PATH").expect("test runner PATH"))
        .map(|entry| entry.join("node"))
        .find(|entry| entry.is_file())
        .expect("Node is required for Pi worker integration tests")
        .canonicalize()
        .unwrap()
}

impl Fixture {
    fn prepare(managed: bool) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let store = MetaStore::open(&root.join("meta.sqlite3")).unwrap();
        let node = fixture_node();
        let agent = if managed {
            Self::registered(&root, &node, &store)
        } else {
            Self::worker_peer(&root, &node, &store)
        };
        let manager = AcpManager::new(root.join("logs"), root.clone());
        Self {
            _dir: dir,
            root,
            store,
            agent,
            manager,
        }
    }

    fn worker_peer(root: &Path, node: &Path, store: &MetaStore) -> AgentRow {
        let sdk = root.join("fixture-sdk.mjs");
        std::fs::write(&sdk, SDK).unwrap();
        let data = root.join("sdk-sessions");
        std::fs::create_dir(&data).unwrap();
        let worker = include_str!("pi_sdk/worker.mjs");
        let agent = AgentRow {
            id: "pi-sdk-wire-fixture".into(),
            name: "Pi SDK fixture".into(),
            source: "custom".into(),
            command: node.to_string_lossy().into_owned(),
            args: vec![
                "--input-type=module".into(),
                "--eval".into(),
                worker.into(),
                "--".into(),
                sdk.to_string_lossy().into_owned(),
                data.to_string_lossy().into_owned(),
            ],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        store.insert_agent(&agent).unwrap();
        agent
    }

    fn registered(root: &Path, node: &Path, store: &MetaStore) -> AgentRow {
        use crate::{installations::ProgramReceipt, npm_release::ProgramRelease};
        let mut row = super::recipes::tests::official_row(root, PI_REGISTRY_ID, "pi-acp", "0.0.34");
        row.command = node.to_string_lossy().into_owned();
        std::fs::write(&row.args[0], LEGACY_WIRE).unwrap();
        row.env
            .push(("PI_ACP_PI_COMMAND".into(), "/usr/bin/true".into()));
        store.insert_agent(&row).unwrap();

        let managed =
            crate::managed_programs::parent(root, PI_REGISTRY_ID).join("dependency-fixture");
        let package = managed.join("node_modules").join(PI_SDK_PACKAGE);
        let cli = package.join("dist/cli.mjs");
        std::fs::create_dir_all(cli.parent().unwrap()).unwrap();
        std::fs::write(&cli, "throw Error('fixture never runs the Pi CLI')").unwrap();
        std::fs::write(package.join("dist/index.mjs"), SDK).unwrap();
        let release = ProgramRelease {
            package: PI_SDK_PACKAGE.into(),
            version: "1.6.0".into(),
            published_at: "2026-01-01T00:00:00Z".into(),
            source_url: "https://registry.npmjs.org/@earendil-works%2fpi-coding-agent".into(),
            node_engine: ">=22.19.0".into(),
            bin: "pi".into(),
        };
        std::fs::write(
            package.join("package.json"),
            serde_json::to_vec(&json!({
                "name": PI_SDK_PACKAGE,
                "version": release.version,
                "type": "module",
                "engines": {"node": release.node_engine},
                "bin": {"pi": "dist/cli.mjs"},
                "exports": {".": {"import": "./dist/index.mjs"}},
            }))
            .unwrap(),
        )
        .unwrap();
        let version = Command::new(node).arg("--version").output().unwrap();
        assert!(version.status.success());
        let version = String::from_utf8(version.stdout).unwrap();
        let (path, launch) = crate::program_launch::create(
            &managed,
            node,
            &cli,
            version.trim().trim_start_matches('v'),
        )
        .unwrap();
        crate::installations::record_unselected_program(
            store,
            &row,
            &managed,
            &ProgramReceipt {
                path,
                version: Some(release.version.clone()),
                node_launch: Some(launch),
                release: Some(release),
            },
        )
        .unwrap();
        store
            .set_setting(
                SDK_SELECTION_SETTING,
                &json!(format!("{PI_REGISTRY_ID}:{}", managed.display())),
            )
            .unwrap();
        row
    }

    fn workspace(&self, name: &str) -> PathBuf {
        let cwd = self.root.join(name);
        std::fs::create_dir_all(cwd.join("fixture-settings")).unwrap();
        cwd
    }

    async fn open(
        &self,
        cwd: &Path,
        native_id: Option<&str>,
    ) -> Result<(super::pump::OpenedSession, Events), String> {
        let (send, events) = mpsc::unbounded_channel();
        let sink: SessionSink = Arc::new(move |value| {
            let _ = send.send(value);
        });
        self.manager
            .open_session(
                &self.agent,
                cwd,
                native_id.map(str::to_owned),
                vec![],
                sink,
                &self.store,
            )
            .await
            .map(|opened| (opened, Events(events)))
    }

    async fn prompt(&self, cwd: &Path, native_id: &str, text: &str) {
        let blocks: Vec<ContentBlock> =
            serde_json::from_value(json!([{"type":"text","text":text}])).unwrap();
        self.manager
            .session_prompt(&self.agent.id, cwd, native_id, blocks)
            .await
            .unwrap();
    }

    async fn prompt_image(&self, cwd: &Path, native_id: &str) -> Result<(), String> {
        let blocks: Vec<ContentBlock> = serde_json::from_value(json!([
            {"type":"text","text":"fixture-text-image"},
            {"type":"image","mimeType":"image/png","data":"cG5n"},
        ]))
        .unwrap();
        self.manager
            .session_prompt(&self.agent.id, cwd, native_id, blocks)
            .await
    }

    fn select(&self, approval: &Value, kind: &str) -> String {
        let option = approval["options"]
            .as_array()
            .unwrap()
            .iter()
            .find(|option| option["kind"] == kind)
            .expect("permission must use explicit decisions");
        self.manager
            .permission_respond_owned(
                approval["requestId"].as_str().unwrap(),
                option["optionId"].as_str(),
                None,
                Some(&approval["owner"]),
            )
            .unwrap()
            .status
            .into()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.manager.stop_for_shutdown();
    }
}

struct Events(mpsc::UnboundedReceiver<Value>);

impl Events {
    async fn until(&mut self, accept: impl Fn(&Value) -> bool) -> Vec<Value> {
        tokio::time::timeout(Duration::from_secs(7), async {
            let mut events = Vec::new();
            loop {
                let event = self
                    .0
                    .recv()
                    .await
                    .expect("SDK connection unexpectedly closed");
                let accepted = accept(&event);
                events.push(event);
                if accepted {
                    return events;
                }
            }
        })
        .await
        .expect("expected bounded SDK wire event")
    }

    async fn permission(&mut self, native_id: &str, connection_id: &str) -> Value {
        let events = self
            .until(|event| event["kind"] == "permissionRequest")
            .await;
        let event = events.into_iter().last().unwrap();
        assert_eq!(event["owner"]["connectionId"], connection_id);
        assert_eq!(event["owner"]["sessionId"], native_id);
        assert_eq!(event["owner"]["requestId"], event["requestId"]);
        assert_eq!(event["toolCall"]["rawInput"]["path"], "fixture-result.txt");
        assert_eq!(event["options"].as_array().unwrap().len(), 2);
        event
    }

    async fn end(&mut self, expected: &str) -> Vec<Value> {
        let events = self.until(|event| event["kind"] == "turnEnd").await;
        assert_eq!(events.last().unwrap()["stopReason"], expected);
        events
    }
}

fn reply_contains(events: &[Value], kind: &str, text: &str) -> bool {
    events.iter().any(|event| {
        event["update"]["sessionUpdate"] == kind && event["update"]["content"]["text"] == text
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pi_sdk_worker_delivers_native_events_in_order_without_private_diagnostics() {
    let f = Fixture::prepare(false);
    let cwd = f.workspace("native");
    let (opened, mut events) = f.open(&cwd, None).await.unwrap();
    f.prompt(&cwd, &opened.session_id, "fixture-text-native")
        .await;
    let observed = events.end("end_turn").await;
    let native: Vec<_> = observed
        .iter()
        .enumerate()
        .filter(|(_, event)| event["method"] == "_farfold/session/native_event")
        .map(|(index, event)| {
            assert_eq!(event["kind"], "notification");
            assert_eq!(event["params"]["sessionId"], opened.session_id);
            (index, &event["params"]["event"])
        })
        .collect();
    assert_eq!(
        native
            .iter()
            .map(|(_, event)| event["type"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
            "agent_start",
            "message_start",
            "message_end",
            "future_session_envelope",
            "auto_retry_end",
            "message_start",
            "message_update",
            "message_end",
            "agent_end",
        ]
    );
    assert_eq!(
        native[3].1,
        &json!({ "type": "future_session_envelope", "extension": { "sequence": [1, null, 3] } })
    );
    assert_eq!(
        native[4].1,
        &json!({ "type": "auto_retry_end", "success": false })
    );
    assert_eq!(
        native[5].1["message"]["usage"],
        json!({"input":7,"output":2})
    );
    assert_eq!(
        native[6].1,
        &json!({
            "type": "message_update",
            "usage": {"input":7,"output":2},
            "assistantMessageEvent": {"type":"text_delta","contentIndex":0,"delta":"fixture reply: fixture-text-native"},
        })
    );
    let replies: Vec<_> = observed
        .iter()
        .enumerate()
        .filter(|(_, event)| event["update"]["sessionUpdate"] == "agent_message_chunk")
        .collect();
    assert_eq!(replies.len(), 1);
    assert!(native[6].0 < replies[0].0);
    let wire = serde_json::to_string(&observed).unwrap();
    assert!(!wire.contains("private-provider-canary"));
    assert!(!wire.contains("private-retry-canary"));
    assert!(!wire.contains("private-diagnostic-canary"));
    assert!(!wire.contains("private-stack-canary"));
    assert!(wire.len() < 65_536);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pi_sdk_image_input_denials_reject_before_offering_the_prompt() {
    let f = Fixture::prepare(true);
    let cwd = f.workspace("image-capable");
    let (opened, mut events) = f.open(&cwd, None).await.unwrap();
    let model = &opened.config_options.as_ref().unwrap()[0];
    assert_eq!(model["currentValue"], "openrouter/farfold-fixture-model");
    assert!(model.get("_meta").is_none());
    f.prompt_image(&cwd, &opened.session_id).await.unwrap();
    events.end("end_turn").await;

    let changed = f
        .manager
        .session_set_config(
            &f.agent.id,
            &cwd,
            &opened.session_id,
            "model",
            json!("openrouter/farfold-fixture-text-only"),
        )
        .await
        .unwrap();
    assert_eq!(
        changed.pointer("/configOptions/0/_meta/farfoldImageInputBlocked"),
        Some(&json!("model_text_only"))
    );
    assert_eq!(
        f.prompt_image(&cwd, &opened.session_id).await.unwrap_err(),
        "FAILED: PROMPT_IMAGE_MODEL_UNSUPPORTED"
    );
    assert_eq!(
        std::fs::read_to_string(cwd.join("fixture-prompts.txt")).unwrap(),
        "fixture-text-image\n"
    );

    let disabled_cwd = f.workspace("images-disabled");
    let (disabled, mut disabled_events) = f.open(&disabled_cwd, None).await.unwrap();
    let options = disabled.config_options.as_ref().unwrap();
    assert_eq!(
        options[0]["currentValue"],
        "openrouter/farfold-fixture-model"
    );
    assert_eq!(
        options.pointer("/0/_meta/farfoldImageInputBlocked"),
        Some(&json!("settings_blocked"))
    );
    assert_eq!(
        f.prompt_image(&disabled_cwd, &disabled.session_id)
            .await
            .unwrap_err(),
        "FAILED: PROMPT_IMAGE_DISABLED_BY_SETTINGS"
    );
    let prompts = disabled_cwd.join("fixture-prompts.txt");
    assert!(!prompts.exists());
    f.prompt(&disabled_cwd, &disabled.session_id, "fixture-text")
        .await;
    disabled_events.end("end_turn").await;
    assert_eq!(std::fs::read_to_string(prompts).unwrap(), "fixture-text\n");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pi_sdk_passes_a_selected_local_file_as_a_reference_without_reading_it() {
    let _checks = crate::file_read_check::tests::PRODUCTION_CHECKS
        .lock()
        .await;
    let f = Fixture::prepare(true);
    let cwd = f.workspace("file-reference");
    let attachment = cwd.join("notes 中文 #.txt");
    std::fs::write(&attachment, "fixture attachment body").unwrap();
    let uri = reqwest::Url::from_file_path(&attachment).unwrap();
    let (opened, mut events) = f.open(&cwd, None).await.unwrap();
    let blocks: Vec<ContentBlock> = serde_json::from_value(json!([
        {"type":"text","text":"fixture-text-before"},
        {"type":"resource_link","name":"notes 中文 #.txt","uri":uri.as_str()},
        {"type":"text","text":"fixture-text-after"}
    ]))
    .unwrap();
    f.manager
        .session_prompt(&f.agent.id, &cwd, &opened.session_id, blocks)
        .await
        .unwrap();
    let result = events.until(|event| event["kind"] == "turnEnd").await;
    assert_eq!(
        result.last().unwrap()["stopReason"],
        "end_turn",
        "{result:?}"
    );
    let prompts_path = cwd.join("fixture-prompts.txt");
    let prompts = std::fs::read_to_string(&prompts_path).unwrap();
    assert_eq!(
        prompts,
        format!(
            "fixture-text-before\nFile reference: {}\nfixture-text-after\n",
            json!(attachment.to_str().unwrap())
        )
    );
    assert!(!prompts.contains("fixture attachment body"));

    for (index, uri) in [
        "https://fixture.invalid/notes.txt",
        "file://fixture.invalid/notes.txt",
        "file:///fixture/%00.txt",
        "file:notes.txt",
        "file:///fixture/notes.txt?",
    ]
    .into_iter()
    .enumerate()
    {
        let f = Fixture::prepare(true);
        let cwd = f.workspace(&format!("unsupported-file-reference-{index}"));
        let (opened, mut events) = f.open(&cwd, None).await.unwrap();
        let unsupported: Vec<ContentBlock> = serde_json::from_value(json!([
            {"type":"text","text":"fixture-text-unsupported"},
            {"type":"resource_link","name":"notes.txt","uri":uri}
        ]))
        .unwrap();
        let submitted = f
            .manager
            .session_prompt(&f.agent.id, &cwd, &opened.session_id, unsupported)
            .await;
        if uri.starts_with("file:") {
            assert_eq!(
                submitted.unwrap_err(),
                "FAILED: PROMPT_ATTACHMENT_UNAVAILABLE"
            );
        } else {
            submitted.unwrap();
            let result = events.until(|event| event["kind"] == "turnEnd").await;
            assert!(result.last().unwrap()["error"].is_string(), "{result:?}");
        }
        assert!(!cwd.join("fixture-prompts.txt").exists());
    }
}

// The app can now reject a local reference before Pi sees it. Exercise the
// worker's own validation too, without looking up malformed fixture paths.
#[test]
fn pi_worker_rejects_unsupported_references_independently() {
    let f = Fixture::prepare(false);
    let cwd = f.workspace("unsupported-worker-references");
    let mut args = f.agent.args.clone();
    assert_eq!(args[2], include_str!("pi_sdk/worker.mjs"));
    args[2].push_str(
        r#"
const check = (await import("node:assert/strict")).default;
for (const uri of [
  "https://fixture.invalid/notes.txt",
  "file://fixture.invalid/notes.txt",
  "file:////fixture.invalid/notes.txt",
  "file:///fixture/%00.txt",
  "file:///fixture/%0A.txt",
  "file:notes.txt",
  "file:///fixture/notes.txt?",
]) {
  check.throws(() => promptInput([
    {type:"text", text:"fixture-text-unsupported"},
    {type:"resource_link", name:"notes.txt", uri}
  ]), e => e instanceof ProtocolError && e.code === -32602);
}
process.stdout.write("checked");
"#,
    );
    let result = Command::new(&f.agent.command)
        .args(args)
        .current_dir(&cwd)
        .output()
        .unwrap();
    assert!(result.status.success());
    assert_eq!(result.stdout, b"checked");
    assert!(!cwd.join("fixture-prompts.txt").exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pi_sdk_worker_send_and_one_time_approval_round_trip_to_same_cold_history() {
    let f = Fixture::prepare(true);
    let legacy = f.workspace("legacy");
    let (old, mut old_events) = f.open(&legacy, Some("fixture-legacy")).await.unwrap();
    assert_eq!(old.session_id, "fixture-legacy");
    old_events
        .until(|event| {
            reply_contains(
                std::slice::from_ref(event),
                "agent_message_chunk",
                "fixture original ACP history",
            )
        })
        .await;
    assert!(f.manager.disconnect(&f.agent.id, &legacy).await.unwrap());
    let legacy_registration = f.store.get_agent(&f.agent.id).unwrap();

    let cwd = f.workspace("one");
    let (opened, mut events) = f.open(&cwd, None).await.unwrap();
    let id = &opened.session_id;

    f.prompt(&cwd, id, "fixture-text").await;
    let body = events.end("end_turn").await;
    assert!(reply_contains(
        &body,
        "agent_message_chunk",
        "fixture reply: fixture-text"
    ));

    f.prompt(&cwd, id, "write-allow").await;
    let allow = events.permission(id, &opened.connection_id).await;
    assert!(!cwd.join("fixture-result.txt").exists());
    assert_eq!(f.select(&allow, "allow_once"), "submitted");
    events.end("end_turn").await;
    assert_eq!(f.select(&allow, "allow_once"), "expired");

    f.prompt(&cwd, id, "write-deny").await;
    let deny = events.permission(id, &opened.connection_id).await;
    assert_eq!(f.select(&deny, "reject_once"), "submitted");
    events.end("end_turn").await;
    assert_eq!(
        std::fs::read_to_string(cwd.join("fixture-result.txt")).unwrap(),
        "write-allow\n"
    );

    let prompt_counter = cwd.join("fixture-prompts.txt");
    let requests = std::fs::read(&prompt_counter).unwrap();
    assert_eq!(requests, b"fixture-text\nwrite-allow\nwrite-deny\n");
    let row_id = super::session_index::session_row_id(&f.agent.id, cwd.to_str().unwrap(), id);
    let record = f.store.get_session(&row_id).unwrap().unwrap();
    let saved_sdk = super::service_connection::recorded_service(record.config_options.as_ref())
        .unwrap()
        .unwrap();
    let super::service_connection::ServiceRecord::PiSdk { origin } = saved_sdk else {
        panic!("the source of the SDK conversation must be durable");
    };
    assert_eq!(
        f.store.get_setting(SDK_SELECTION_SETTING).unwrap(),
        Some(json!(origin.installation_id))
    );
    assert_eq!(
        origin.history_root,
        cwd.join("fixture-settings/sessions/farfold-sdk")
    );
    assert!(
        origin
            .source_fingerprint
            .as_ref()
            .is_some_and(|value| value.len() == 64)
    );
    assert_eq!(f.store.get_agent(&f.agent.id).unwrap(), legacy_registration);

    assert!(f.manager.disconnect(&f.agent.id, &cwd).await.unwrap());
    // Changing the new-conversation preference cannot route old SDK history
    // through the CLI bridge or change the owning installation.
    f.store
        .set_setting(SDK_SELECTION_SETTING, &Value::Null)
        .unwrap();
    let (restored, mut replay) = f.open(&cwd, Some(id)).await.unwrap();
    assert_eq!(&restored.session_id, id);
    assert_ne!(restored.connection_id, opened.connection_id);
    replay
        .until(|event| {
            reply_contains(
                std::slice::from_ref(event),
                "agent_message_chunk",
                "fixture reply: write-deny",
            )
        })
        .await;
    assert_eq!(std::fs::read(prompt_counter).unwrap(), requests);
    assert_eq!(
        std::fs::read_to_string(cwd.join("fixture-result.txt")).unwrap(),
        "write-allow\n"
    );
    f.prompt(&cwd, id, "fixture-text-after-cold").await;
    let followup = replay.end("end_turn").await;
    assert!(reply_contains(
        &followup,
        "agent_message_chunk",
        "fixture reply: fixture-text-after-cold"
    ));

    let wrong_cwd = f.workspace("different");
    assert!(f.open(&wrong_cwd, Some(id)).await.is_err());
    assert!(!wrong_cwd.join("fixture-prompts.txt").exists());
    assert!(!wrong_cwd.join("fixture-result.txt").exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pi_sdk_worker_resolves_original_pending_approval_on_stop_and_leaves_other_work() {
    let f = Fixture::prepare(false);
    let a = f.workspace("a");
    let b = f.workspace("b");
    let (opened_a, mut events_a) = f.open(&a, None).await.unwrap();
    let (opened_b, mut events_b) = f.open(&b, None).await.unwrap();
    assert_ne!(opened_a.session_id, opened_b.session_id);
    let id_a = &opened_a.session_id;
    let id_b = &opened_b.session_id;
    f.prompt(&a, id_a, "stop-before-approval").await;
    f.prompt(&b, id_b, "keep-other-approval").await;
    let approve_a = events_a.permission(id_a, &opened_a.connection_id).await;
    let approve_b = events_b.permission(id_b, &opened_b.connection_id).await;

    f.manager
        .session_cancel(&f.agent.id, &a, id_a)
        .await
        .unwrap();
    events_a.end("cancelled").await;
    assert_eq!(f.select(&approve_a, "allow_once"), "expired");
    assert!(!a.join("fixture-result.txt").exists());
    assert!(!b.join("fixture-result.txt").exists());
    assert_eq!(f.select(&approve_b, "allow_once"), "submitted");
    events_b.end("end_turn").await;
    assert_eq!(
        std::fs::read_to_string(b.join("fixture-result.txt")).unwrap(),
        "keep-other-approval\n"
    );
    assert!(!a.join("fixture-result.txt").exists());
    assert_eq!(
        std::fs::read_to_string(a.join("fixture-prompts.txt")).unwrap(),
        "stop-before-approval\n"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pi_sdk_cold_load_projects_the_original_aborted_reply_with_saved_configuration() {
    let f = Fixture::prepare(true);
    let a = f.workspace("owned-cold-stop");
    let (opened_a, mut events_a) = f.open(&a, None).await.unwrap();
    let id_a = &opened_a.session_id;
    f.prompt(&a, id_a, "stop-before-approval").await;
    events_a.permission(id_a, &opened_a.connection_id).await;
    f.manager
        .session_cancel(&f.agent.id, &a, id_a)
        .await
        .unwrap();
    events_a.end("cancelled").await;
    assert!(f.manager.disconnect(&f.agent.id, &a).await.unwrap());
    let row_id = super::session_index::session_row_id(&f.agent.id, a.to_str().unwrap(), id_a);
    let row = f.store.get_session(&row_id).unwrap().unwrap();
    let service = super::service_connection::recorded_service(row.config_options.as_ref())
        .unwrap()
        .unwrap();
    let super::service_connection::ServiceRecord::PiSdk { origin } = service else {
        panic!("expected the same SDK service");
    };
    let mut originals = std::fs::read_dir(origin.history_root.join(id_a))
        .unwrap()
        .map(|item| item.unwrap().path())
        .filter(|item| {
            item.extension()
                .is_some_and(|extension| extension == "jsonl")
        });
    let original = originals.next().expect("original fixture history");
    assert!(originals.next().is_none());
    let history = std::fs::read_to_string(&original).unwrap();
    // Validate every line, including the records before the last stop.
    let mut original_stop = None;
    for line in history.lines() {
        let entry = serde_json::from_str::<Value>(line).unwrap();
        if let Some(reason) = entry.pointer("/message/stopReason") {
            original_stop = Some(reason.clone());
        }
    }
    assert_eq!(original_stop, Some(json!("aborted")));
    let (restored, mut replayed_a) = f.open(&a, Some(id_a)).await.unwrap();
    let mut events = Vec::new();
    tokio::time::timeout(Duration::from_secs(2), async {
        while let Some(event) = replayed_a.0.recv().await {
            let stop = event["kind"] == "historicalReplyStopped";
            events.push(event);
            if stop {
                return;
            }
        }
    })
    .await
    .unwrap_or_else(|_| {
        let observed: Vec<_> = events
            .iter()
            .map(|event| {
                (
                    event["kind"].as_str(),
                    event["method"].as_str(),
                    event["update"]["sessionUpdate"].as_str(),
                )
            })
            .collect();
        panic!("historical stop did not arrive. Event kinds: {observed:?}");
    });
    while let Ok(event) = replayed_a.0.try_recv() {
        events.push(event);
    }
    let mut stops = events
        .iter()
        .filter(|event| event["kind"] == "historicalReplyStopped");
    let stopped = stops.next().unwrap();
    assert!(stops.next().is_none());
    assert_eq!(stopped["nativeSessionId"], id_a.as_str());
    assert_eq!(stopped["connectionId"], restored.connection_id);
    assert!(events.iter().any(|event| {
        event["update"]["sessionUpdate"] == "user_message_chunk"
            && event["update"]["messageId"] == stopped["userMessageId"]
            && event["update"]["content"]["text"] == "stop-before-approval"
    }));
    assert!(!events.iter().any(|event| event["kind"] == "turnEnd"));
    assert_eq!(std::fs::read_to_string(original).unwrap(), history);
    assert_eq!(
        std::fs::read_to_string(a.join("fixture-prompts.txt")).unwrap(),
        "stop-before-approval\n"
    );
}
