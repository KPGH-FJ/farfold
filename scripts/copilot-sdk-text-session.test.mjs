import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  CopilotRpc,
  CopilotTextSession,
  serveCopilotText,
  liveTextResult,
  readTextHistory,
} from "../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs";

const target = {
  sessionId: "new-session",
  directory: "/fixture",
  modelId: "fixture/wire-model",
  wireModel: "wire-model",
};

it("rejects malformed UTF-8 in the private startup frame without an ACP response", () => {
  const worker = new URL(
    "../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs",
    import.meta.url,
  );
  const configuration = Buffer.from(
    JSON.stringify({
      directory: process.cwd(),
      inference: {
        providers: [{ name: "fixture", apiKey: "CANARY" }],
        models: [{ provider: "fixture", id: "wire", wireModel: "wire" }],
      },
    }),
  );
  const header = Buffer.alloc(4);
  header.writeUInt32BE(configuration.length);
  const initialize = Buffer.from(
    '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}\n',
  );
  const run = (input) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `await import(${JSON.stringify(worker.href)})`,
        "--",
        "--farfold-copilot-sdk-text",
        "/unused/candidate",
        "isolated-writer",
        "isolated-reader",
        process.cwd(),
        "isolated-warm-cache",
      ],
      {
        input: Buffer.concat([header, input, initialize]),
        encoding: "utf8",
        timeout: 3000,
      },
    );
  const valid = run(configuration);
  expect(valid.error).toBeUndefined();
  expect(valid.status).toBe(0);
  expect(JSON.parse(valid.stdout).result.protocolVersion).toBe(1);
  expect(valid.stdout).not.toContain("CANARY");
  expect(valid.stderr).not.toContain("CANARY");
  const malformed = Buffer.from(configuration);
  malformed[malformed.indexOf("CANARY")] = 0xff;
  const rejected = run(malformed);
  expect(rejected.error).toBeUndefined();
  expect(rejected.status).toBe(1);
  expect(rejected.stdout).toBe("");
  expect(rejected.stderr).toBe("");
});
const turn = {
  clientTurnId: "caller",
  messageId: "root",
  text: "测试文字",
  wireModel: target.wireModel,
};
const root = {
  type: "user.message",
  data: { ...turn, content: turn.text, turnId: "0", interactionId: "owned" },
};
const same = { originatingMessageId: "root", turnId: "0" };
const reply = {
  type: "assistant.message",
  data: { ...same, content: "回执", model: "wire-model", toolRequests: [] },
};
const end = { type: "assistant.turn_end", data: { turnId: "0" } };
const idle = { type: "session.idle", data: { mode: "interactive" } };
const abortedIdle = { ...idle, data: { aborted: true } };
const turnStart = {
  type: "assistant.turn_start",
  id: "started",
  data: { turnId: "0", interactionId: "owned" },
};
const abortEvent = {
  type: "abort",
  id: "aborted",
  parentId: "started",
  data: { reason: "user_initiated" },
};
const stoppedEnd = { ...end, parentId: "aborted" };
const modelStopped = {
  type: "model.call_finished",
  data: { turnId: "0", outcome: "cancelled" },
};
const liveStopped = [
  root,
  turnStart,
  abortEvent,
  modelStopped,
  stoppedEnd,
  abortedIdle,
];
const rejection = {
  type: "session.error",
  data: {
    ...same,
    statusCode: 401,
    errorType: "authentication",
    message: "private synthetic diagnostic",
  },
};
const preparationError = {
  type: "session.error",
  data: {
    originatingMessageId: turn.messageId,
    errorType: "query",
    message:
      "Execution failed: MCP initialization before the turn failed: private synthetic diagnostic",
  },
};
const start = {
  type: "session.start",
  data: {
    sessionId: target.sessionId,
    context: { cwd: target.directory },
    selectedModel: target.modelId,
    providerRouting: { capiEnabled: false, registeredModel: target.modelId },
  },
};

describe("Copilot text outcome attribution", () => {
  it("requires a matching preparation diagnostic and terminal idle without any turn activity", () => {
    expect(liveTextResult([preparationError, idle], turn)).toEqual({
      kind: "preTurnPreparationFailed",
    });
    for (const events of [
      [preparationError],
      [preparationError, abortedIdle],
      [preparationError, root, idle],
      [preparationError, modelStopped, idle],
      [
        {
          ...preparationError,
          data: { ...preparationError.data, providerCallId: "call" },
        },
        idle,
      ],
    ]) {
      expect(liveTextResult(events, turn)).toEqual({ kind: "unknown" });
    }
    expect(
      liveTextResult([preparationError, idle], { ...turn, messageId: "old" }),
    ).toEqual({
      kind: "unknown",
    });
  });

  it("preserves an earlier reply when a later preparation failure has no recorded user message", () => {
    const laterFailure = {
      ...preparationError,
      data: { ...preparationError.data, originatingMessageId: "later" },
    };
    const page = {
      hasMore: false,
      cursorStatus: "ok",
      events: [start, root, reply, end, laterFailure],
    };
    expect(readTextHistory(page, target)).toEqual([
      { text: turn.text, result: { kind: "reply", text: "回执" } },
    ]);
    expect(
      readTextHistory(
        { ...page, events: [start, root, reply, end, preparationError] },
        target,
      ),
    ).toEqual([{ text: turn.text, result: { kind: "unknown" } }]);
  });

  it("requires the caller ID, official root, matching reply and actual end", () => {
    expect(liveTextResult([root, reply, end, idle], turn)).toEqual({
      kind: "reply",
      text: "回执",
    });
    const otherReply = {
      ...reply,
      data: { ...reply.data, originatingMessageId: "other" },
    };
    const otherModel = {
      ...reply,
      data: { ...reply.data, model: "other-model" },
    };
    const otherRoot = { ...root, data: { ...root.data, messageId: "other" } };
    const tool = {
      type: "tool.execution_start",
      data: { toolCallId: "unexpected" },
    };
    const aborted = { ...idle, data: { aborted: true } };
    for (const events of [
      [root, end, idle],
      [root, otherReply, end, idle],
      [root, otherModel, end, idle],
      [root, otherRoot, reply, end, idle],
      [root, reply, tool, end, idle],
      [root, reply, end, aborted],
      [root, reply, end],
    ])
      expect(liveTextResult(events, turn)).toEqual({ kind: "unknown" });
    expect(
      liveTextResult([root, reply, end, idle], {
        ...turn,
        clientTurnId: "other",
      }),
    ).toEqual({ kind: "unknown" });
  });

  it("reports only the exact structured 401 and discards diagnostic content", () => {
    expect(liveTextResult([root, end, rejection, idle], turn)).toEqual({
      kind: "serviceAuthenticationFailed",
    });
    for (const data of [
      { originatingMessageId: "other" },
      { turnId: "1" },
      { statusCode: 403 },
      { errorType: "other" },
    ]) {
      const event = { ...rejection, data: { ...rejection.data, ...data } };
      expect(liveTextResult([root, end, event, idle], turn)).toEqual({
        kind: "unknown",
      });
    }
  });

  it("recognizes only an acknowledged stop of the original text request", () => {
    expect(liveTextResult(liveStopped, turn)).toEqual({ kind: "unknown" });
    const acknowledgement = { ...turn, stopAcknowledged: true };
    expect(liveTextResult(liveStopped, acknowledgement)).toEqual({
      kind: "cancelled",
    });
    expect(
      liveTextResult(liveStopped, {
        ...acknowledgement,
        messageId: "other",
      }),
    ).toEqual({ kind: "unknown" });
    expect(
      liveTextResult(
        [...liveStopped, { type: "tool.execution_start" }],
        acknowledgement,
      ),
    ).toEqual({ kind: "unknown" });
    expect(
      liveTextResult(
        [root, turnStart, abortEvent, stoppedEnd, abortedIdle],
        acknowledgement,
      ),
    ).toEqual({ kind: "unknown" });
  });

  it("keeps an explicitly conflicting Copilot abort unknown after cold read", () => {
    const succeeded = {
      ...modelStopped,
      data: {
        ...modelStopped.data,
        outcome: "success",
        interactionId: "owned",
      },
    };
    const read = (events) =>
      readTextHistory({ events, hasMore: false, cursorStatus: "ok" }, target);
    const stopped = { text: turn.text, result: { kind: "cancelled" } };

    expect(read([start, root, turnStart, abortEvent, stoppedEnd])).toEqual([
      stopped,
    ]);
    expect(
      read([start, root, turnStart, succeeded, abortEvent, stoppedEnd]),
    ).toEqual([stopped]);
    expect(
      read([
        start,
        root,
        turnStart,
        abortEvent,
        { ...succeeded, data: { ...succeeded.data, turnId: "unrelated" } },
        stoppedEnd,
      ]),
    ).toEqual([stopped]);
    expect(
      read([
        start,
        root,
        turnStart,
        abortEvent,
        {
          ...succeeded,
          data: { ...succeeded.data, interactionId: "unrelated" },
        },
        stoppedEnd,
      ]),
    ).toEqual([stopped]);
    expect(
      read([start, root, turnStart, abortEvent, succeeded, stoppedEnd]),
    ).toEqual([{ text: turn.text, result: { kind: "unknown" } }]);
    expect(
      liveTextResult(
        [
          root,
          turnStart,
          abortEvent,
          modelStopped,
          succeeded,
          stoppedEnd,
          abortedIdle,
        ],
        { ...turn, stopAcknowledged: true },
      ),
    ).toEqual({ kind: "unknown" });
  });

  it("cold-reads only the original owned session, rejects partial history and isolates roots", () => {
    const another = {
      ...root,
      data: {
        ...root.data,
        messageId: "next",
        clientTurnId: "next-caller",
        content: "第二条",
      },
    };
    const another401 = {
      ...rejection,
      data: { ...rejection.data, originatingMessageId: "next" },
    };
    const page = {
      hasMore: false,
      cursorStatus: "ok",
      events: [start, root, reply, end, another, end, another401],
    };
    expect(readTextHistory(page, target)).toEqual([
      { text: turn.text, result: { kind: "reply", text: "回执" } },
      { text: "第二条", result: { kind: "serviceAuthenticationFailed" } },
    ]);
    expect(readTextHistory({ ...page, hasMore: true }, target)).toBeNull();
    expect(
      readTextHistory({ ...page, cursorStatus: "expired" }, target),
    ).toBeNull();
    expect(
      readTextHistory(page, { ...target, directory: "/different" }),
    ).toBeNull();
    expect(
      readTextHistory(page, { ...target, modelId: "fixture/other" }),
    ).toBeNull();
    expect(
      readTextHistory(
        { ...page, events: [start, root, reply, end, root, end] },
        target,
      ),
    ).toBeNull();
  });
});

function frame(value) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...value }));
  return Buffer.concat([
    Buffer.from(`Content-Length: ${body.length}\r\n\r\n`),
    body,
  ]);
}

function fakeChild(handle, mcpInventory = () => ({ result: { servers: [] } })) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  child.kill = vi.fn(() => child.stdout.end());
  child.stdin.on("data", (data) => {
    const request = JSON.parse(data.subarray(data.indexOf("\r\n\r\n") + 4));
    const write = (...frames) => {
      const bytes = Buffer.concat(frames.map(frame));
      const split = bytes.length - 3;
      child.stdout.write(bytes.subarray(0, split));
      child.stdout.write(bytes.subarray(split));
    };
    if (request.method === "session.mcp.listConfigured")
      write({ id: request.id, ...mcpInventory(request.params) });
    else handle(request, write);
  });
  return child;
}

it.each([true, false])(
  "stops before session.send when Copilot cannot read linked account state at opening=%s",
  async (blockedAtOpen) => {
    let blocked = blockedAtOpen;
    const calls = [];
    const child = fakeChild(
      ({ method, params, id }, write) => {
        calls.push(method);
        if (method === "session.create")
          return write({
            id,
            result: {
              sessionId: params.sessionId,
              nativeSessionId: params.sessionId,
              isRemote: false,
            },
          });
        if (method === "session.model.getCurrent")
          return write({ id, result: { modelId: target.modelId } });
        if (method === "session.tools.getCurrentMetadata")
          return write({ id, result: { tools: [] } });
        throw new Error(`unhandled request ${method}`);
      },
      ({ sessionId }) => {
        expect(typeof sessionId).toBe("string");
        calls.push("session.mcp.listConfigured");
        return blocked
          ? {
              error: {
                code: -32603,
                message:
                  "Request session.mcp.listConfigured failed with message: Failed to read the MCP server's linked account: Persistence error: private canary: Operation not permitted (os error 1)",
              },
            }
          : { result: { servers: [] } };
      },
    );
    const rpc = new CopilotRpc(child);
    try {
      const opening = CopilotTextSession.open(rpc, {
        ...target,
        inference: {},
      });
      if (blockedAtOpen) {
        await expect(opening).rejects.toMatchObject({
          code: -32603,
          message: "Copilot SDK text preparation failed before the turn",
        });
      } else {
        const session = await opening;
        blocked = true;
        expect(await session.send(turn.text)).toEqual({
          kind: "preTurnPreparationFailed",
        });
        expect(await session.send(turn.text)).toEqual({ kind: "blocked" });
      }
      expect(calls.at(-1)).toBe("session.mcp.listConfigured");
      expect(calls).not.toContain("session.send");
    } finally {
      rpc.close();
    }
  },
);

it.each([true, false])(
  "binds the terminal preparation rejection with the RPC receipt first=%s",
  async (receiptFirst) => {
    let sends = 0;
    const child = fakeChild(({ method, params, id }, write) => {
      if (method === "session.create") {
        expect(params.mcp).toMatchObject({
          disabledServers: expect.arrayContaining(["github-mcp-server"]),
          oauthTokenStorage: "in-memory",
        });
        return write({
          id,
          result: {
            sessionId: params.sessionId,
            nativeSessionId: params.sessionId,
            isRemote: false,
          },
        });
      }
      if (method === "session.model.getCurrent")
        return write({ id, result: { modelId: target.modelId } });
      if (method === "session.tools.getCurrentMetadata")
        return write({ id, result: { tools: [] } });
      expect(method).toBe("session.send");
      sends++;
      const receipt = { id, result: { messageId: turn.messageId } };
      const events = [preparationError, idle].map((event) => ({
        method: "session.event",
        params: { sessionId: params.sessionId, event },
      }));
      if (receiptFirst) {
        write(receipt);
        setImmediate(() => write(...events));
      } else {
        write(...events, receipt);
      }
    });
    const rpc = new CopilotRpc(child);
    try {
      const session = await CopilotTextSession.open(rpc, {
        ...target,
        inference: {},
      });
      expect(await session.send(turn.text)).toEqual({
        kind: "preTurnPreparationFailed",
      });
      expect(await session.send(turn.text)).toEqual({ kind: "blocked" });
      expect(sends).toBe(1);
    } finally {
      rpc.close();
    }
  },
);

it("keeps reading after a preparation diagnostic when later frames show a turn", async () => {
  const child = fakeChild(({ method, params, id }, write) => {
    if (method === "session.create")
      return write({
        id,
        result: {
          sessionId: params.sessionId,
          nativeSessionId: params.sessionId,
          isRemote: false,
        },
      });
    if (method === "session.model.getCurrent")
      return write({ id, result: { modelId: target.modelId } });
    if (method === "session.tools.getCurrentMetadata")
      return write({ id, result: { tools: [] } });
    expect(method).toBe("session.send");
    const event = (e) => ({
      method: "session.event",
      params: { sessionId: params.sessionId, event: e },
    });
    write(
      { id, result: { messageId: turn.messageId } },
      event(preparationError),
    );
    setImmediate(() =>
      write(
        event({
          ...root,
          data: { ...root.data, clientTurnId: params.clientTurnId },
        }),
        event(reply),
        event(end),
        event(idle),
      ),
    );
  });
  const rpc = new CopilotRpc(child);
  try {
    const session = await CopilotTextSession.open(rpc, {
      ...target,
      inference: {},
    });
    expect(await session.send(turn.text)).toEqual({ kind: "unknown" });
  } finally {
    rpc.close();
  }
});

it("resumes only a completed original history with tools disabled and without sending", async () => {
  const calls = [];
  let events = [start, root, turnStart, abortEvent, stoppedEnd];
  let tools = [];
  const connection = {
    async request(method, params) {
      calls.push(method);
      expect(params.sessionId).toBe(target.sessionId);
      if (method === "sessions.readPersistedEvents")
        return { events, hasMore: false, cursorStatus: "ok" };
      if (method === "session.resume") {
        expect(params).toMatchObject({
          workingDirectory: target.directory,
          model: target.modelId,
          continuePendingWork: false,
          tools: { availableTools: [] },
          mcp: { oauthTokenStorage: "in-memory" },
          github: { capi: { enabled: false } },
        });
        return {
          sessionId: target.sessionId,
          nativeSessionId: target.sessionId,
          isRemote: false,
        };
      }
      if (method === "session.model.getCurrent")
        return { modelId: target.modelId };
      if (method === "session.mcp.listConfigured") return { servers: [] };
      expect(method).toBe("session.tools.getCurrentMetadata");
      return { tools };
    },
  };
  const original = { ...target, inference: {} };
  expect(
    (await CopilotTextSession.resume(connection, original)).target,
  ).toEqual(target);
  expect(calls).toEqual([
    "sessions.readPersistedEvents",
    "session.resume",
    "session.model.getCurrent",
    "session.tools.getCurrentMetadata",
    "session.mcp.listConfigured",
  ]);
  calls.length = 0;
  events = [
    start,
    root,
    turnStart,
    abortEvent,
    { ...stoppedEnd, parentId: "other" },
  ];
  await expect(CopilotTextSession.resume(connection, original)).rejects.toThrow(
    "outcome not confirmed",
  );
  expect(calls).toEqual(["sessions.readPersistedEvents"]);
  events = [start, root, turnStart, abortEvent, stoppedEnd];
  tools = [{ name: "unexpected" }];
  await expect(CopilotTextSession.resume(connection, original)).rejects.toThrow(
    "text scope not confirmed",
  );
});

it("ignores stale idle, buffers before admission and never resends a conflicting result", async () => {
  const methods = [];
  let sends = 0;
  const child = fakeChild(({ method, params, id }, write) => {
    methods.push(method);
    if (method === "status.get")
      return write({ id, result: { protocolVersion: 4 } });
    if (method === "session.create") {
      expect(params.github.capi.enabled).toBe(false);
      expect(params.tools.availableTools).toEqual([]);
      return write({
        id,
        result: {
          sessionId: params.sessionId,
          nativeSessionId: params.sessionId,
          isRemote: false,
        },
      });
    }
    if (method === "session.model.getCurrent")
      return write({ id, result: { modelId: target.modelId } });
    if (method === "session.tools.getCurrentMetadata")
      return write({ id, result: { tools: [] } });
    if (method === "sessions.close") return write({ id, result: {} });
    expect(method).toBe("session.send");
    sends++;
    const event = (e, sessionId = params.sessionId) => ({
      method: "session.event",
      params: { sessionId, event: e },
    });
    write(
      event(idle, "sibling"),
      event(idle),
      event({
        ...root,
        data: { ...root.data, clientTurnId: params.clientTurnId },
      }),
      event(end),
      event(idle),
      event(reply),
      ...(sends === 2 ? [event(rejection)] : []),
      event(idle),
      { id, result: { messageId: turn.messageId } },
    );
  });
  const rpc = new CopilotRpc(child);
  try {
    await rpc.checkProtocol();
    const session = await CopilotTextSession.open(rpc, {
      ...target,
      inference: {},
    });
    expect(await session.send(turn.text)).toEqual({
      kind: "reply",
      text: "回执",
    });
    expect(await session.send(turn.text)).toEqual({ kind: "unknown" });
    expect(await session.send(turn.text)).toEqual({ kind: "blocked" });
    expect(await session.close()).toBe(true);
    expect(await session.close()).toBe(false);
    expect(methods.filter((method) => method === "session.send")).toHaveLength(
      2,
    );
    expect(
      methods.filter((method) => method === "sessions.close"),
    ).toHaveLength(1);
  } finally {
    rpc.close();
  }
  expect(child.kill).toHaveBeenCalledOnce();
});

it("closes an unsupported host callback without granting or forwarding it", async () => {
  const methods = [];
  const child = fakeChild(({ method }, write) => {
    methods.push(method);
    write({
      id: 15,
      method: "permission.request",
      params: { private: "synthetic diagnostic" },
    });
  });
  const rpc = new CopilotRpc(child);
  await expect(rpc.checkProtocol()).rejects.toThrow(
    "connection could not be confirmed",
  );
  expect(methods).toEqual(["status.get"]);
  expect(child.kill).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "waits for a single stop receipt with success=%s",
  async (success) => {
    const methods = [];
    const admitted = Promise.withResolvers();
    const child = fakeChild(({ method, params, id }, write) => {
      methods.push(method);
      const event = (entry, sessionId = params.sessionId) => ({
        method: "session.event",
        params: { sessionId, event: entry },
      });
      if (method === "session.create") {
        return write({
          id,
          result: {
            sessionId: params.sessionId,
            nativeSessionId: params.sessionId,
            isRemote: false,
          },
        });
      }
      if (method === "session.model.getCurrent") {
        return write({ id, result: { modelId: target.modelId } });
      }
      if (method === "session.tools.getCurrentMetadata")
        return write({ id, result: { tools: [] } });
      if (method === "session.send") {
        write(
          event({
            ...root,
            data: { ...root.data, clientTurnId: params.clientTurnId },
          }),
          event(turnStart),
          event(abortedIdle),
        );
        admitted.resolve(() =>
          write({ id, result: { messageId: turn.messageId } }),
        );
        return;
      }
      expect(method).toBe("session.abort");
      expect(params.reason).toBe("user_initiated");
      write(
        event(abortedIdle, "sibling"),
        ...[abortEvent, modelStopped, stoppedEnd, abortedIdle].map((entry) =>
          event(entry),
        ),
        { id, result: { success } },
      );
    });
    const rpc = new CopilotRpc(child);
    try {
      const session = await CopilotTextSession.open(rpc, {
        ...target,
        inference: {},
      });
      const result = session.send(turn.text);
      const release = await admitted.promise;
      session.stop();
      session.stop();
      expect(
        methods.filter((method) => method === "session.abort"),
      ).toHaveLength(0);
      release();
      expect(await result).toEqual({ kind: success ? "cancelled" : "unknown" });
      session.stop();
      expect(
        methods.filter((method) => method === "session.abort"),
      ).toHaveLength(1);
    } finally {
      rpc.close();
    }
  },
);

it("uses the common wire for a new text prompt and cold reads without allowing cold sends", async () => {
  const writer = {
    target,
    send: vi.fn().mockResolvedValue({ kind: "serviceAuthenticationFailed" }),
    close: vi.fn().mockResolvedValue(true),
  };
  const read = vi
    .fn()
    .mockResolvedValue([
      { text: "原文字", result: { kind: "reply", text: "原回答" } },
    ]);
  const cwd = target.directory;
  const sessionId = target.sessionId;
  async function* input(spec) {
    for (const [id, [method, params]] of spec.entries()) {
      yield JSON.stringify({ jsonrpc: "2.0", id, method, params });
      // The real client waits for the request response before sending the next command.
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  const initialize = ["initialize", { protocolVersion: 1 }];
  const prompt = [
    "session/prompt",
    { sessionId, prompt: [{ type: "text", text: "一次" }] },
  ];
  const output = [];
  const options = {
    target: { ...target, modelName: "Owned fixture" },
    open: async () => writer,
    read,
  };
  await serveCopilotText(
    input([
      initialize,
      ["session/new", { cwd, mcpServers: [] }],
      [
        "session/prompt",
        { sessionId, prompt: [{ type: "image", data: "fake" }] },
      ],
      prompt,
      ["session/close", { sessionId }],
    ]),
    (event) => output.push(event),
    options,
  );
  expect(writer.send).toHaveBeenCalledExactlyOnceWith(
    "一次",
    expect.any(Function),
  );
  expect(writer.close).toHaveBeenCalledOnce();
  expect(
    output.find((event) => event.id === 1).result.configOptions[0].currentValue,
  ).toBe(target.wireModel);
  expect(output.find((event) => event.id === 2).error.code).toBe(-32602);
  expect(output.find((event) => event.id === 3).error.message).toBe(
    "Copilot SDK selected model service authentication failed",
  );
  expect(
    output.find((event) => event.method === "session/update"),
  ).toBeUndefined();

  const cold = [];
  await serveCopilotText(
    input([
      initialize,
      ["session/load", { sessionId, cwd: "/unknown", mcpServers: [] }],
      ["session/load", { sessionId, cwd, mcpServers: [] }],
      prompt,
    ]),
    (event) => cold.push(event),
    options,
  );
  expect(read).toHaveBeenCalledOnce();
  expect(writer.send).toHaveBeenCalledOnce();
  expect(
    cold
      .filter((event) => event.method === "session/update")
      .map((event) => event.params.update.content.text),
  ).toEqual(["原文字", "原回答"]);
  expect(cold.find((event) => event.id === 3).error.code).toBe(-32602);
});

it("forwards the current ACP cancellation while its prompt is still running", async () => {
  const result = Promise.withResolvers();
  const writer = {
    target,
    send: vi.fn(() => result.promise),
    stop: vi.fn(() => result.resolve({ kind: "cancelled" })),
  };
  async function* input() {
    yield JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: 1 },
    });
    yield JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "session/new",
      params: { cwd: target.directory, mcpServers: [] },
    });
    yield JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "session/prompt",
      params: {
        sessionId: target.sessionId,
        prompt: [{ type: "text", text: "只发一次" }],
      },
    });
    for (const sessionId of ["sibling", target.sessionId]) {
      yield JSON.stringify({
        jsonrpc: "2.0",
        method: "session/cancel",
        params: { sessionId },
      });
    }
  }
  const output = [];
  await serveCopilotText(input(), (event) => output.push(event), {
    target,
    open: async () => writer,
  });
  expect(writer.send).toHaveBeenCalledExactlyOnceWith(
    "只发一次",
    expect.any(Function),
  );
  expect(writer.stop).toHaveBeenCalledOnce();
  expect(output.at(-1)).toEqual({
    jsonrpc: "2.0",
    id: 2,
    result: { stopReason: "cancelled" },
  });
});
