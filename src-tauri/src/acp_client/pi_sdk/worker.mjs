// The official Pi SDK owns the model loop and native transcript. This worker
// adapts one owned SDK session to the existing Farfold ACP session transport.
import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  open as openFile,
  readFile,
  readdir,
  realpath,
} from "node:fs/promises";
import * as nodeModule from "node:module";
import { basename, dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const [sdkModule, ...workerArgs] = process.argv.slice(1);
const isolatedHistoryRoot =
  workerArgs[0] !== "--browser-helper" ? workerArgs.shift() : undefined;
const browserHelperArg =
  workerArgs.length === 2 && workerArgs[0] === "--browser-helper"
    ? workerArgs[1]
    : undefined;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const imageMime = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
const configuredTools = new Map([
  ["bash", "execute"],
  ["powershell", "execute"],
  ["read", "read"],
  ["ls", "search"],
  ["find", "search"],
  ["grep", "search"],
  ["edit", "edit"],
  ["write", "edit"],
]);
const maxFrameLength = 32 * 1024 * 1024;
const maxImages = 8;
const browserTools = new Map([
  ["read_page_snapshot", { kind: "read" }],
  ["observe_page", { kind: "read" }],
  ["click_page_node", { kind: "other", title: "点击网页位置" }],
  ["input_page_node", { kind: "other", title: "填写网页内容" }],
]);
const browserOpenTimeoutMs = 4000;
const browserMcpMaxFrame = 1024 * 1024;
const browserPngMaxBytes = 300_000;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const piMcpPackage = "@earendil-works/pi-mcp";
const preTlsSocketReset =
  "Connection error.: Client network socket disconnected before secure TLS connection was established (ECONNRESET)";

class ProtocolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function unexpected() {
  return new ProtocolError(-32603, "Pi SDK operation could not be confirmed");
}

function invalid() {
  return new ProtocolError(
    -32602,
    "Pi SDK request does not match this session",
  );
}

function authRequired() {
  return new ProtocolError(
    -32000,
    "Pi needs credentials for the selected existing service",
  );
}

function modelUnavailable() {
  return new ProtocolError(-32602, "Pi cannot use the selected model");
}

function wire(value, replacer) {
  process.stdout.write(
    JSON.stringify({ jsonrpc: "2.0", ...value }, replacer) + "\n",
  );
}

function failure(id, error) {
  // Never include an arbitrary SDK exception: provider error bodies can have credentials.
  const safe = error instanceof ProtocolError ? error : unexpected();
  wire({ id, error: { code: safe.code, message: safe.message } });
}

async function directory(path) {
  if (typeof path !== "string" || !isAbsolute(path)) throw invalid();
  const canonical = await realpath(path);
  const meta = await lstat(path);
  if (!meta.isDirectory() || meta.isSymbolicLink() || canonical !== path) {
    throw invalid();
  }
  return canonical;
}

async function browserSupport(sdk) {
  if (
    !isAbsolute(browserHelperArg ?? "") ||
    typeof sdk.createMcpExtension !== "function"
  )
    return;
  try {
    if (!(await lstat(browserHelperArg)).isFile()) return;
    let mcp = sdk;
    // An explicitly isolated fixture may re-export the same official stdio
    // transport. A regular launch resolves only the Pi install's dependency.
    if (isolatedHistoryRoot === undefined || !sdk.StdioTransport) {
      const sdkPath = await realpath(sdkModule);
      const modulePath = join(dirname(sdkPath), "..");
      const manifest = nodeModule.findPackageJSON?.(
        piMcpPackage,
        pathToFileURL(sdkPath),
      );
      if (
        basename(modulePath) !== "pi-coding-agent" ||
        !manifest ||
        ![
          join(dirname(modulePath), "pi-mcp", "package.json"),
          join(modulePath, "node_modules", piMcpPackage, "package.json"),
        ].includes(manifest) ||
        (await realpath(manifest)) !== manifest
      ) {
        return;
      }
      const pkg = JSON.parse(await readFile(manifest, "utf8"));
      const entry = pkg.exports?.["."]?.import;
      if (
        pkg.name !== piMcpPackage ||
        typeof entry !== "string" ||
        !entry.startsWith("./")
      ) {
        return;
      }
      const base = dirname(manifest);
      const resolved = await realpath(join(base, entry));
      if (
        !resolved.startsWith(base + "/") ||
        !(await lstat(resolved)).isFile()
      ) {
        return;
      }
      mcp = await import(pathToFileURL(resolved).href);
    }
    if (
      typeof mcp.StdioTransport !== "function" ||
      typeof mcp.createMcpToolName !== "function"
    ) {
      return;
    }
    const textBudget = mcp.MCP_OUTPUT_MAX_BYTES ?? 20 * 1024;
    if (!Number.isSafeInteger(textBudget) || textBudget < 512) return;
    return {
      helper: browserHelperArg,
      canonicalHelper: await realpath(browserHelperArg),
      StdioTransport: mcp.StdioTransport,
      toolName: mcp.createMcpToolName,
      textBudget,
    };
  } catch {
    // Webpage preparation must not interrupt ordinary Pi text conversations.
  }
}

function browserOffer(servers, support) {
  if (!support || !Array.isArray(servers) || servers.length !== 1) return;
  const [offer] = servers;
  if (
    !offer ||
    typeof offer.name !== "string" ||
    Object.keys(offer).sort().join(",") !== "args,command,env,name"
  ) {
    return;
  }
  const suffix = /^farfold_page_([a-f0-9]{32})$/.exec(offer.name)?.[1];
  if (
    !suffix ||
    offer.command !== support.helper ||
    !Array.isArray(offer.args) ||
    offer.args.length !== 3 ||
    offer.args[0] !== "--farfold-browser-mcp-channel" ||
    offer.args[1] !== `ai.farfold.browser.${suffix}` ||
    typeof offer.args[2] !== "string" ||
    !/^[1-9][0-9]{0,9}$/.test(offer.args[2]) ||
    Number(offer.args[2]) > 0x7fffffff ||
    !Array.isArray(offer.env) ||
    offer.env.length !== 0
  ) {
    return;
  }
  return offer;
}

function toolPresentation(owner, name) {
  const server = /^mcp__(farfold_page_[a-f0-9]{32})__/.exec(name)?.[1];
  if (server && owner.browserToolName) {
    for (const [tool, presentation] of browserTools) {
      if (owner.browserToolName(server, tool) === name) {
        return { title: name, ...presentation };
      }
    }
  }
  return { title: name, kind: configuredTools.get(name) ?? "other" };
}

function browserPng(part) {
  if (
    part?.type !== "image" ||
    part.mimeType !== "image/png" ||
    typeof part.data !== "string" ||
    part.data.length > Math.ceil(browserPngMaxBytes / 3) * 4
  ) {
    return false;
  }
  const bytes = Buffer.from(part.data, "base64");
  return (
    bytes.length <= browserPngMaxBytes &&
    bytes.subarray(0, pngSignature.length).equals(pngSignature) &&
    bytes.toString("base64") === part.data
  );
}

function shortenBrowserPage(source, textBudget) {
  if (typeof source?.text !== "string") return;
  const { text, nodes, ...rest } = source;
  const page = { ...rest, text: "", truncated: true };
  if (Array.isArray(nodes)) {
    page.nodes = [];
    for (const node of nodes) {
      page.nodes.push(node);
      if (Buffer.byteLength(JSON.stringify(page)) > textBudget / 2) {
        page.nodes.pop();
        break;
      }
    }
  }
  let space = textBudget - Buffer.byteLength(JSON.stringify(page));
  if (space < 0) return;
  for (const letter of text) {
    space -= Buffer.byteLength(JSON.stringify(letter)) - 2;
    if (space < 0) break;
    page.text += letter;
  }
  return page;
}

function browserResult(message, textBudget) {
  const result = message.result;
  if (!result || !Object.hasOwn(result, "content")) return message;
  const [page, image] = Array.isArray(result.content) ? result.content : [];
  const textValid = page?.type === "text" && typeof page.text === "string";
  if (
    !textValid ||
    result.content.length > 2 ||
    (result.content.length === 2 && !browserPng(image)) ||
    (image && result.isError)
  ) {
    return {
      ...message,
      result: {
        content: [
          {
            type: "text",
            text: "Farfold could not verify the webpage result.",
          },
        ],
        isError: true,
      },
    };
  }
  if (Buffer.byteLength(page.text) <= textBudget) return message;
  // Pi's default MCP conversion writes text exceeding its limit to a scratch
  // file. Keep the authorized result inside its original tool history instead.
  const shortened = shortenBrowserPage(result.structuredContent, textBudget);
  const text = shortened
    ? JSON.stringify(shortened)
    : "Farfold could not return this webpage result within Pi's output limit.";
  return {
    ...message,
    result: {
      content: [{ type: "text", text }, ...(shortened && image ? [image] : [])],
      ...(shortened ? { structuredContent: shortened } : {}),
      isError: !shortened || result.isError === true,
    },
  };
}

function browserBridge(sdk, support, offer, cwd) {
  const names = new Set(
    [...browserTools.keys()].map((tool) => support.toolName(offer.name, tool)),
  );
  const bridge = { names, ready: false, closed: false };
  const extension = sdk.createMcpExtension({
    loadConfig: () => ({ servers: [], errors: [], autoEnableCodemode: false }),
    logPath: "/dev/null",
    openUrl: () => {
      throw invalid();
    },
    updateConfig: () => {
      throw invalid();
    },
    startupWaitMs: browserOpenTimeoutMs,
    createTransport(entry, sessionCwd) {
      if (
        bridge.closed ||
        bridge.transport ||
        entry.name !== offer.name ||
        sessionCwd !== cwd
      ) {
        throw invalid();
      }
      class BrowserTransport extends support.StdioTransport {
        onMessage(listener) {
          return super.onMessage((message) =>
            listener(browserResult(message, support.textBudget)),
          );
        }
      }
      const transport = new BrowserTransport({
        command: support.canonicalHelper,
        args: offer.args,
        cwd,
        env: {},
        inheritEnv: false,
        maxMessageBytes: browserMcpMaxFrame,
      });
      bridge.transport = transport;
      transport.onClose(() => {
        bridge.ready = false;
        bridge.lost = true;
      });
      return transport;
    },
  });
  bridge.factory = (pi) => {
    extension(pi);
    bridge.unregister = () => pi.unregisterMcpServer(offer.name);
    pi.registerMcpServer(offer.name, {
      command: support.canonicalHelper,
      args: offer.args,
      exposure: "hidden",
      toolExposure: Object.fromEntries(
        [...browserTools.keys()].map((tool) => [tool, "direct"]),
      ),
    });
  };
  bridge.prepare = async (session) => {
    const deadline = performance.now() + browserOpenTimeoutMs;
    while (!bridge.closed && !bridge.lost && performance.now() < deadline) {
      const offered = new Set(
        session
          .getAllTools()
          .filter((tool) => tool.exposure === "direct")
          .map((tool) => tool.name),
      );
      if (
        bridge.transport?.pid &&
        [...names].every((name) => offered.has(name))
      ) {
        session.setActiveToolsByName([
          ...new Set([...session.getActiveToolNames(), ...names]),
        ]);
        const active = session.getActiveToolNames();
        bridge.ready = [...names].every((name) => active.includes(name));
        return bridge.ready;
      }
      await delay(25);
    }
    return false;
  };
  bridge.close = async (session) => {
    bridge.closed = true;
    bridge.ready = false;
    const closure = bridge.transport?.close();
    try {
      bridge.unregister?.();
      if (session) {
        session.setActiveToolsByName(
          session.getActiveToolNames().filter((name) => !names.has(name)),
        );
      }
    } finally {
      await closure;
    }
  };
  return bridge;
}

async function privateChild(parent, name, create) {
  const target = join(parent, name);
  if (create) {
    try {
      await mkdir(target, { mode: 0o700 });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  return directory(target);
}

async function verifiedHeader(path, expectedId, cwd, version) {
  const meta = await lstat(path);
  if (!meta.isFile() || meta.size < 1 || (await realpath(path)) !== path) {
    throw invalid();
  }
  // Read only the native header to establish ownership. The SDK alone replays
  // and appends the remaining transcript.
  const descriptor = await openFile(path, "r");
  try {
    const before = await descriptor.stat();
    if (before.ino !== meta.ino || before.dev !== meta.dev) throw invalid();
    const buffer = Buffer.alloc(8192);
    const { bytesRead } = await descriptor.read(buffer, 0, buffer.length, 0);
    const end = buffer.subarray(0, bytesRead).indexOf(10);
    if (end < 0) throw invalid();
    const header = JSON.parse(buffer.toString("utf8", 0, end));
    if (
      header.type !== "session" ||
      header.id !== expectedId ||
      header.cwd !== cwd ||
      header.version !== version ||
      header.parentSession !== undefined
    ) {
      throw invalid();
    }
  } finally {
    await descriptor.close();
  }
}

function selection(params, historyRoot) {
  const supplied = params?._meta?.farfoldPiSdk;
  if (supplied === undefined) return {};
  if (
    !supplied ||
    typeof supplied !== "object" ||
    Array.isArray(supplied) ||
    (supplied.historyRoot !== undefined &&
      supplied.historyRoot !== historyRoot) ||
    (supplied.model !== undefined && typeof supplied.model !== "string") ||
    (supplied.thoughtLevel !== undefined &&
      typeof supplied.thoughtLevel !== "string") ||
    (supplied.sourceFingerprint !== undefined &&
      (typeof supplied.sourceFingerprint !== "string" ||
        !/^[0-9a-f]{64}$/.test(supplied.sourceFingerprint)))
  ) {
    throw invalid();
  }
  return supplied;
}

function splitModel(model) {
  if (typeof model !== "string") throw modelUnavailable();
  const split = model.indexOf("/");
  if (split < 1 || split + 1 === model.length) throw modelUnavailable();
  return { provider: model.slice(0, split), id: model.slice(split + 1) };
}

function modelId(model) {
  return `${model.provider}/${model.id}`;
}

function usableModel(runtime, reference) {
  const model = runtime.getModel(reference.provider, reference.id);
  const physical = runtime.getPhysicalModel?.(reference.provider, reference.id);
  if (
    !model ||
    model.provider !== reference.provider ||
    model.id !== reference.id ||
    model.api === "virtual" ||
    (runtime.getPhysicalModel && (!physical || physical.api !== model.api))
  ) {
    throw modelUnavailable();
  }
  if (!runtime.hasConfiguredAuth(reference.provider)) throw authRequired();
  return model;
}

function sameService(service, model) {
  return (
    model?.provider === service.provider &&
    model.api === service.api &&
    model.baseUrl === service.baseUrl
  );
}

function sourceFingerprint(model) {
  return createHash("sha256")
    .update(JSON.stringify([model.provider, model.api, model.baseUrl]))
    .digest("hex");
}

function imageInput(owner) {
  if (owner.settings.getBlockImages()) {
    return { allowed: false, blocked: "settings_blocked" };
  }
  const input = owner.session.model.input;
  if (Array.isArray(input)) {
    if (input.includes("image")) return { allowed: true };
    if (input.length && input.every((kind) => kind === "text")) {
      return { allowed: false, blocked: "model_text_only" };
    }
  }
  return { allowed: false };
}

function configuration(owner) {
  const { session, runtime } = owner;
  const selected = session.model;
  const options = new Map();
  for (const model of runtime.getModels()) {
    if (
      sameService(owner.service, model) &&
      model.api !== "virtual" &&
      (!runtime.getPhysicalModel ||
        runtime.getPhysicalModel(model.provider, model.id)) &&
      runtime.hasConfiguredAuth(model.provider)
    ) {
      const value = modelId(model);
      options.set(value, { value, name: model.name || value });
    }
  }
  const current = modelId(selected);
  if (!options.has(current)) throw modelUnavailable();
  const levels = session.getAvailableThinkingLevels();
  if (!levels.includes(session.thinkingLevel)) throw unexpected();
  const { blocked } = imageInput(owner);
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: current,
      options: [...options.values()],
      ...(blocked ? { _meta: { farfoldImageInputBlocked: blocked } } : {}),
    },
    {
      id: "thought_level",
      name: "Thinking",
      category: "thought_level",
      type: "select",
      currentValue: session.thinkingLevel,
      options: levels.map((value) => ({ name: value, value })),
    },
  ];
}

function contentBlocks(content) {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  return content.flatMap((part) => {
    if (part?.type === "text" && typeof part.text === "string") {
      return [{ type: "text", text: part.text }];
    }
    if (
      part?.type === "image" &&
      imageMime.has(part.mimeType) &&
      typeof part.data === "string"
    ) {
      return [{ type: "image", mimeType: part.mimeType, data: part.data }];
    }
    return [];
  });
}

function update(owner, value) {
  wire({
    method: "session/update",
    params: { sessionId: owner.nativeId, update: value },
  });
}

function nativeEventValue(event) {
  if (event.type !== "message_update") return event;
  // Pi's JSON/RPC stream carries deltas and usage. Sending its in-process
  // cumulative snapshots on each update would repeat the entire message.
  const { message, assistantMessageEvent, ...envelope } = event;
  if (message?.usage !== undefined) envelope.usage = message.usage;
  if (!assistantMessageEvent || typeof assistantMessageEvent !== "object")
    return { ...envelope, assistantMessageEvent };
  const { partial, ...delta } = assistantMessageEvent;
  if (delta.type === "toolcall_start") {
    const tool = partial?.content?.[delta.contentIndex];
    if (tool?.type === "toolCall") {
      delta.id = tool.id;
      delta.toolName = tool.name;
    }
  }
  return { ...envelope, assistantMessageEvent: delta };
}

function forwardNativeEvent(owner, event) {
  wire(
    {
      method: "_farfold/session/native_event",
      params: { sessionId: owner.nativeId, event: nativeEventValue(event) },
    },
    // Pi repeats provider diagnostics in message and retry events. Diagnostic
    // records also contain original error messages and stacks. Keep these in
    // the worker, where the existing fixed diagnostic is chosen.
    (key, value) =>
      key === "errorMessage" || key === "finalError" || key === "diagnostics"
        ? undefined
        : value,
  );
}

function tool(owner, run, id, name, input) {
  if (run.tools.has(id)) return run.tools.get(id);
  const call = {
    toolCallId: id,
    ...toolPresentation(owner, name),
    status: "pending",
    rawInput: input,
  };
  run.tools.set(id, call);
  update(owner, { sessionUpdate: "tool_call", ...call });
  return call;
}

function finishTool(owner, id, result, isError) {
  update(owner, {
    sessionUpdate: "tool_call_update",
    toolCallId: id,
    status: isError ? "failed" : "completed",
    content: contentBlocks(result?.content).map((content) => ({
      type: "content",
      content,
    })),
  });
}

function replay(owner) {
  // The active branch is supplied by Pi, not by a separate Farfold history.
  let userMessageId;
  let stopped = false;
  const closeTurn = () => {
    if (stopped && userMessageId) {
      wire({
        method: "_farfold/session/history_outcome",
        params: {
          sessionId: owner.nativeId,
          userMessageId,
          stopReason: "aborted",
        },
      });
    }
  };
  for (const entry of owner.manager.getBranch()) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message?.role === "user" || message?.role === "assistant") {
      if (message.role === "user") {
        closeTurn();
        userMessageId =
          typeof entry.id === "string" && entry.id.length <= 128
            ? entry.id
            : undefined;
        stopped = false;
      } else {
        stopped = message.stopReason === "aborted";
      }
      for (const content of contentBlocks(message.content)) {
        update(owner, {
          sessionUpdate:
            message.role === "user"
              ? "user_message_chunk"
              : "agent_message_chunk",
          ...(message.role === "user" &&
            userMessageId && { messageId: userMessageId }),
          content,
        });
      }
      if (message.role !== "assistant" || !Array.isArray(message.content)) {
        continue;
      }
      for (const part of message.content) {
        if (part?.type === "thinking" && typeof part.thinking === "string") {
          update(owner, {
            sessionUpdate: "agent_thought_chunk",
            content: { type: "text", text: part.thinking },
          });
        } else if (
          part?.type === "toolCall" &&
          typeof part.id === "string" &&
          typeof part.name === "string"
        ) {
          update(owner, {
            sessionUpdate: "tool_call",
            toolCallId: part.id,
            ...toolPresentation(owner, part.name),
            status: "pending",
            rawInput: part.arguments,
          });
        }
      }
    } else if (
      message?.role === "toolResult" &&
      typeof message.toolCallId === "string"
    ) {
      finishTool(owner, message.toolCallId, message, message.isError === true);
    }
  }
  closeTurn();
}

function fileReferencePath(uri) {
  const control = /[\u0000-\u001f\u007f]/;
  if (
    typeof uri !== "string" ||
    !/^file:(?:\/(?!\/)|\/\/(?:localhost)?\/)/i.test(uri) ||
    /[\\?#\u0000-\u0020\u007f]/.test(uri)
  )
    return undefined;
  try {
    const url = new URL(uri);
    if (url.protocol !== "file:" || url.hostname || url.search || url.hash)
      return undefined;
    const path = fileURLToPath(url);
    return isAbsolute(path) && !/^[\\/]{2}/.test(path) && !control.test(path)
      ? path
      : undefined;
  } catch {
    return undefined;
  }
}

function promptInput(parts, owner) {
  if (!Array.isArray(parts) || !parts.length) throw invalid();
  const text = [];
  const images = [];
  for (const block of parts) {
    if (block?.type === "text" && typeof block.text === "string") {
      text.push(block.text);
    } else if (
      block?.type === "image" &&
      imageMime.has(block.mimeType) &&
      typeof block.data === "string" &&
      block.data.length > 0 &&
      images.length < maxImages &&
      imageInput(owner).allowed
    ) {
      images.push({
        type: "image",
        mimeType: block.mimeType,
        data: block.data,
      });
    } else {
      const path =
        block?.type === "resource_link"
          ? fileReferencePath(block.uri)
          : undefined;
      if (path) {
        // Pi accepts prompt text and images. Give its existing tools the
        // selected location without opening or embedding the file here.
        text.push("File reference: " + JSON.stringify(path));
        continue;
      }
      throw new ProtocolError(
        -32602,
        "Pi cannot accept this content with the selected model",
      );
    }
  }
  return { text: text.join("\n"), images };
}

function projectEvent(owner, event) {
  const run = owner.active;
  if (!run) return;
  switch (event.type) {
    case "agent_end":
      run.ended = true;
      return;
    case "message_end": {
      const message = event.message;
      if (message?.role !== "assistant") return;
      // An abort/errors before any response can lack useful model attribution.
      if (
        message.stopReason !== "aborted" &&
        message.stopReason !== "error" &&
        (message.provider !== run.model.provider ||
          message.model !== run.model.id)
      ) {
        run.unverified = true;
      }
      run.lastReason = message.stopReason;
      run.preTlsSocketReset =
        message.stopReason === "error" &&
        message.provider === run.model.provider &&
        message.model === run.model.id &&
        message.errorMessage === preTlsSocketReset;
      if (!run.streamed.used && !run.unverified) {
        for (const content of contentBlocks(message.content)) {
          update(owner, { sessionUpdate: "agent_message_chunk", content });
        }
      }
      run.streamed.used = false;
      return;
    }
    case "message_update": {
      const block = event.assistantMessageEvent;
      if (!block || typeof block.delta !== "string" || run.unverified) return;
      if (block.type === "text_delta" || block.type === "thinking_delta") {
        update(owner, {
          sessionUpdate:
            block.type === "text_delta"
              ? "agent_message_chunk"
              : "agent_thought_chunk",
          content: { type: "text", text: block.delta },
        });
        if (block.type === "text_delta") run.streamed.used = true;
      }
      return;
    }
    case "tool_execution_start":
      if (run.tools.has(event.toolCallId)) {
        update(owner, {
          sessionUpdate: "tool_call_update",
          toolCallId: event.toolCallId,
          status: "in_progress",
        });
      }
      return;
    case "tool_execution_end":
      if (run.tools.has(event.toolCallId)) {
        finishTool(
          owner,
          event.toolCallId,
          event.result,
          event.isError === true,
        );
      }
      return;
  }
}

const permissions = new Map();
let permissionSequence = 0;

function approvalFactory(getOwner) {
  return (pi) => {
    pi.on("tool_call", async (event, context) => {
      const owner = getOwner();
      const run = owner?.active;
      const id = event.toolCallId;
      const denied = { block: true, reason: "This tool call was not approved" };
      const browser = owner?.browser;
      const browserTool = browser?.ready && browser.names.has(event.toolName);
      if (
        !run ||
        run.cancelled ||
        run.unverified ||
        context.sessionManager.getSessionId() !== owner.nativeId ||
        context.cwd !== owner.cwd ||
        (!configuredTools.has(event.toolName) && !browserTool) ||
        typeof id !== "string" ||
        !id ||
        run.tools.has(id) ||
        run.tools.size >= 256
      ) {
        return denied;
      }
      const call = tool(owner, run, id, event.toolName, event.input);
      const permission = `farfold-pi-permission-${++permissionSequence}`;
      const allowed = await new Promise((resolve) => {
        permissions.set(permission, { owner, run, resolve });
        wire({
          id: permission,
          method: "session/request_permission",
          params: {
            sessionId: owner.nativeId,
            toolCall: call,
            options: [
              {
                optionId: "allow_once",
                name: "Allow once",
                kind: "allow_once",
              },
              { optionId: "reject_once", name: "Reject", kind: "reject_once" },
            ],
          },
        });
      });
      if (
        !allowed ||
        run.cancelled ||
        owner.active !== run ||
        run.unverified ||
        (browserTool && !browser.ready) ||
        !sameService(owner.service, owner.session.model) ||
        owner.session.model?.id !== run.model.id
      ) {
        return denied;
      }
      update(owner, {
        sessionUpdate: "tool_call_update",
        toolCallId: id,
        status: "in_progress",
      });
      return undefined;
    });
  };
}

function retirePermissions(owner, run) {
  for (const [id, pending] of permissions) {
    if (pending.owner === owner && pending.run === run) {
      permissions.delete(id);
      pending.resolve(false);
    }
  }
}

function cancel(owner) {
  const run = owner.active;
  if (!run || run.cancelled) return;
  run.cancelled = true;
  // Reject exactly this run's pending approvals before waiting for SDK idle.
  // Permission replies arriving after retirement cannot allow execution.
  retirePermissions(owner, run);
  run.abort = Promise.resolve()
    .then(() => owner.session.abort())
    .then(
      () => true,
      () => false,
    );
}

async function sendPrompt(owner, parts) {
  const { session, runtime } = owner;
  if (owner.active || owner.mutating || !session.isIdle || owner.unsettled)
    throw invalid();
  const input = promptInput(parts, owner);
  const configured = usableModel(runtime, splitModel(owner.selectedModel));
  if (
    !sameService(owner.service, configured) ||
    !sameService(owner.service, session.model) ||
    session.model?.id !== configured.id ||
    session.thinkingLevel !== owner.selectedThinking
  ) {
    throw invalid();
  }
  const run = {
    model: configured,
    tools: new Map(),
    streamed: { used: false },
    ended: false,
    cancelled: false,
    unverified: false,
    preTlsSocketReset: false,
  };
  owner.active = run;
  try {
    await session.prompt(input.text, {
      expandPromptTemplates: false,
      images: input.images.length ? input.images : undefined,
    });
    if (run.cancelled) {
      if (
        (await run.abort) &&
        session.isIdle &&
        (run.ended || run.lastReason === "aborted")
      ) {
        return { stopReason: "cancelled" };
      }
      owner.unsettled = true;
      throw unexpected();
    }
    if (
      run.unverified ||
      !run.ended ||
      !session.isIdle ||
      !["stop", "length"].includes(run.lastReason)
    ) {
      owner.unsettled = true;
      throw unexpected();
    }
    return {
      stopReason: run.lastReason === "length" ? "max_tokens" : "end_turn",
    };
  } catch (error) {
    if (
      run.cancelled &&
      (await run.abort) &&
      session.isIdle &&
      (run.ended || run.lastReason === "aborted")
    ) {
      return { stopReason: "cancelled" };
    }
    owner.unsettled = true;
    // Project a fixed diagnostic only. An SDK error, including this reset,
    // does not establish the outcome of the request or unpause later work.
    if (
      !run.cancelled &&
      !run.unverified &&
      run.ended &&
      session.isIdle &&
      run.preTlsSocketReset
    ) {
      throw new ProtocolError(
        -32603,
        "Pi SDK model service connection failed before TLS",
      );
    }
    throw error;
  } finally {
    retirePermissions(owner, run);
    owner.active = undefined;
  }
}

async function main() {
  if (typeof sdkModule !== "string" || !isAbsolute(sdkModule)) {
    throw invalid();
  }
  const sdk = await import(pathToFileURL(sdkModule).href);
  const browser = await browserSupport(sdk);
  const agentDir = await realpath(sdk.getAgentDir());
  const historyRoot =
    isolatedHistoryRoot === undefined
      ? await privateChild(
          await privateChild(agentDir, "sessions", true),
          "farfold-sdk",
          true,
        )
      : await directory(isolatedHistoryRoot);
  let owner;
  let opening = false;

  async function openSession(params, load) {
    if (owner || opening) throw invalid();
    opening = true;
    let session;
    let bridge;
    try {
      const requested = selection(params, historyRoot);
      const cwd = await directory(await realpath(params.cwd));
      if (cwd !== (await realpath(process.cwd()))) throw invalid();
      const nativeId = load ? params.sessionId : randomUUID();
      if (typeof nativeId !== "string" || !uuid.test(nativeId)) throw invalid();

      const original = sdk.SettingsManager.create(cwd, agentDir, {
        projectTrusted: false,
      }).getGlobalSettings();
      const settings = sdk.SettingsManager.inMemory(
        {
          ...original,
          packages: [],
          extensions: [],
          retry: {
            ...original.retry,
            enabled: false,
            provider: { ...original.retry?.provider, maxRetries: 0 },
          },
          cacheWarming: "off",
        },
        { projectTrusted: false },
      );
      const runtime = await sdk.ModelRuntime.create({
        authPath: join(agentDir, "auth.json"),
        modelsPath: join(agentDir, "models.json"),
        allowModelNetwork: false,
      });

      let dir;
      let manager;
      let reference;
      let expectedThinking;
      if (load) {
        dir = await privateChild(historyRoot, nativeId, false);
        const filenames = (await readdir(dir)).filter((file) =>
          file.endsWith(`_${nativeId}.jsonl`),
        );
        if (filenames.length !== 1) throw invalid();
        const file = join(dir, filenames[0]);
        await verifiedHeader(file, nativeId, cwd, sdk.CURRENT_SESSION_VERSION);
        manager = sdk.SessionManager.open(file, dir, cwd);
        if (manager.getSessionFile() !== file) throw invalid();
        const branch = manager.getBranch();
        const saved = branch.findLast((entry) => entry.type === "model_change");
        const thinking = branch.findLast(
          (entry) => entry.type === "thinking_level_change",
        );
        if (!saved || !thinking) throw invalid();
        reference = { provider: saved.provider, id: saved.modelId };
        expectedThinking = thinking.thinkingLevel;
        if (
          (requested.model !== undefined &&
            requested.model !== modelId(reference)) ||
          (requested.thoughtLevel !== undefined &&
            requested.thoughtLevel !== expectedThinking)
        ) {
          throw invalid();
        }
      } else {
        reference =
          requested.model === undefined
            ? {
                provider: settings.getDefaultProvider(),
                id: settings.getDefaultModel(),
              }
            : splitModel(requested.model);
        expectedThinking =
          requested.thoughtLevel ??
          settings.getModelThinkingLevel(reference.provider, reference.id) ??
          settings.getDefaultThinkingLevel();
      }
      if (
        typeof reference.provider !== "string" ||
        typeof reference.id !== "string"
      ) {
        throw modelUnavailable();
      }
      const model = usableModel(runtime, reference);
      const fingerprint = sourceFingerprint(model);
      if (
        requested.sourceFingerprint !== undefined &&
        requested.sourceFingerprint !== fingerprint
      ) {
        throw invalid();
      }
      if (!load) {
        dir = join(historyRoot, nativeId);
        await mkdir(dir, { mode: 0o700 });
        await directory(dir);
        manager = sdk.SessionManager.create(cwd, dir, { id: nativeId });
      }
      const transcript = manager.getSessionFile();
      if (
        manager.getSessionId() !== nativeId ||
        manager.getCwd() !== cwd ||
        typeof transcript !== "string" ||
        dirname(transcript) !== dir ||
        !basename(transcript).endsWith(`_${nativeId}.jsonl`)
      ) {
        throw invalid();
      }

      const offer = browserOffer(params.mcpServers, browser);
      if (offer) bridge = browserBridge(sdk, browser, offer, cwd);
      let approvalBound = false;
      const loader = new sdk.DefaultResourceLoader({
        cwd,
        agentDir,
        settingsManager: settings,
        noExtensions: true,
        disabledBuiltinExtensions: ["mcp", "codemode", "tool-search"],
        packageCommandOutput: "capture",
        extensionFactories: [
          ...(bridge ? [bridge.factory] : []),
          (pi) => {
            approvalFactory(() => owner)(pi);
            approvalBound = true;
          },
        ],
      });
      await loader.reload();
      if (!approvalBound) throw unexpected();
      const result = await sdk.createAgentSession({
        cwd,
        agentDir,
        sessionManager: manager,
        modelRuntime: runtime,
        model,
        thinkingLevel: expectedThinking,
        settingsManager: settings,
        resourceLoader: loader,
        tools: [
          ...[...configuredTools.keys()].filter(
            (tool) => tool !== "powershell" || process.platform === "win32",
          ),
          ...(bridge?.names ?? []),
        ],
      });
      session = result.session;
      if (
        result.modelFallbackMessage ||
        session.sessionId !== nativeId ||
        !sameService(model, session.model) ||
        session.model?.id !== model.id
      ) {
        throw modelUnavailable();
      }
      if (
        expectedThinking !== undefined &&
        session.thinkingLevel !== expectedThinking
      ) {
        throw new ProtocolError(
          -32602,
          "Pi cannot apply the selected thinking effort",
        );
      }
      const candidate = {
        cwd,
        nativeId,
        manager,
        transcript,
        session,
        runtime,
        settings,
        browserToolName: browser?.toolName,
        service: {
          provider: model.provider,
          api: model.api,
          baseUrl: model.baseUrl,
        },
        selectedModel: modelId(session.model),
        selectedThinking: session.thinkingLevel,
      };
      await session.bindExtensions({ mode: "rpc" });
      if (bridge) {
        let ready;
        try {
          ready = await bridge.prepare(session);
        } catch {
          // Keep ordinary Pi open if this scoped helper could not initialize.
        }
        if (ready) candidate.browser = bridge;
        else await bridge.close(session);
      }
      const resultOptions = configuration(candidate);
      candidate.unsubscribe = session.subscribe((event) => {
        if (owner !== candidate) return;
        forwardNativeEvent(candidate, event);
        projectEvent(candidate, event);
      });
      owner = candidate;
      const _meta = {
        farfoldPiSdk: {
          sourceFingerprint: fingerprint,
          ...(params.mcpServers !== undefined &&
          !(Array.isArray(params.mcpServers) && params.mcpServers.length === 0)
            ? { browserMcp: candidate.browser?.ready === true }
            : {}),
        },
      };
      if (load) {
        replay(candidate);
        return { configOptions: resultOptions, _meta };
      }
      return { sessionId: nativeId, configOptions: resultOptions, _meta };
    } catch (error) {
      if (owner?.session === session) owner = undefined;
      await bridge?.close(session).catch(() => undefined);
      session?.dispose();
      throw error;
    } finally {
      opening = false;
    }
  }

  function current(params) {
    if (!owner || params.sessionId !== owner.nativeId || opening)
      throw invalid();
    return owner;
  }

  async function handle(method, params) {
    switch (method) {
      case "initialize":
        if (params.protocolVersion !== 1) throw invalid();
        return {
          protocolVersion: 1,
          agentInfo: { name: "farfold-pi-sdk", version: sdk.VERSION ?? "1" },
          agentCapabilities: {
            loadSession: true,
            promptCapabilities: { image: true },
            ...(browser
              ? { mcpCapabilities: { http: false, sse: false } }
              : {}),
            sessionCapabilities: { close: {} },
          },
          authMethods: [],
          _meta: {
            farfoldPiSdk: {
              historyRoot,
              ...(browser ? { browserMcp: true } : {}),
            },
          },
        };
      case "session/new":
        return openSession(params, false);
      case "session/load":
        return openSession(params, true);
      case "session/prompt":
        return sendPrompt(current(params), params.prompt);
      case "session/cancel":
        cancel(current(params));
        return {};
      case "session/set_config_option": {
        const selected = current(params);
        const { runtime, session } = selected;
        if (
          selected.active ||
          selected.mutating ||
          selected.unsettled ||
          !session.isIdle
        ) {
          throw invalid();
        }
        const next =
          params.configId === "model"
            ? usableModel(runtime, splitModel(params.value))
            : undefined;
        const thought =
          params.configId === "thought_level" &&
          session.getAvailableThinkingLevels().includes(params.value)
            ? params.value
            : undefined;
        if (
          (!next && thought === undefined) ||
          (next && !sameService(selected.service, next))
        ) {
          throw invalid();
        }
        selected.mutating = true;
        try {
          if (next) {
            await session.setModel(next, { persist: false });
            if (
              !sameService(selected.service, session.model) ||
              session.model?.id !== next.id
            ) {
              throw unexpected();
            }
          } else {
            session.setThinkingLevel(thought, { persist: false });
            if (session.thinkingLevel !== thought) throw unexpected();
          }
          const configOptions = configuration(selected);
          selected.selectedModel = modelId(session.model);
          selected.selectedThinking = session.thinkingLevel;
          return { configOptions };
        } catch (error) {
          selected.unsettled = true;
          throw error;
        } finally {
          selected.mutating = false;
        }
      }
      case "session/close": {
        const selected = current(params);
        if (selected.active || selected.mutating || !selected.session.isIdle)
          throw invalid();
        selected.mutating = true;
        selected.unsubscribe();
        try {
          await selected.browser?.close(selected.session);
        } finally {
          selected.session.dispose();
          owner = undefined;
        }
        return {};
      }
      default:
        throw new ProtocolError(
          -32601,
          "Method unavailable on this Pi SDK session",
        );
    }
  }

  const pending = new Set();
  const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of reader) {
    let value;
    try {
      if (line.length > maxFrameLength) throw invalid();
      value = JSON.parse(line);
    } catch {
      failure(null, new ProtocolError(-32700, "Invalid Pi SDK message"));
      continue;
    }
    if (!value || typeof value !== "object" || value.jsonrpc !== "2.0")
      continue;
    if (typeof value.method !== "string") {
      const request = permissions.get(value.id);
      if (request) {
        permissions.delete(value.id);
        request.resolve(
          value.result?.outcome?.outcome === "selected" &&
            value.result.outcome.optionId === "allow_once" &&
            request.owner.active === request.run &&
            !request.run.cancelled,
        );
      }
      continue;
    }
    const id = value.id;
    const request = handle(value.method, value.params ?? {}).then(
      (result) => {
        if (id !== undefined) wire({ id, result });
      },
      (error) => {
        if (id !== undefined) failure(id, error);
      },
    );
    pending.add(request);
    void request.then(() => pending.delete(request));
  }
  if (owner?.active) cancel(owner);
  await Promise.allSettled([...pending]);
  owner?.unsubscribe();
  await owner?.browser?.close(owner?.session).catch(() => undefined);
  owner?.session.dispose();
}

try {
  await main();
} catch {
  // A failed worker startup cannot safely emit protocol replies or credentials.
  process.exitCode = 1;
}
