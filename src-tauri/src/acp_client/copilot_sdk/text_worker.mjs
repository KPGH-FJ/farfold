import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readSync } from "node:fs";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";

// Official Copilot headless stdio uses Content-Length JSON-RPC framing.
const maxHeader = 1024;
const maxBody = 8 * 1024 * 1024;
const maxStreamChunks = 8192;
const timeoutMs = 45_000;
const unknown = Object.freeze({ kind: "unknown" });
const unavailable = () =>
  new Error("Copilot SDK connection could not be confirmed");
const mcpInventoryMethod = "session.mcp.listConfigured";

function isMcpPreparationError(data) {
  return (
    data?.errorType === "query" &&
    validId(data.originatingMessageId) &&
    data.turnId === undefined &&
    data.statusCode === undefined &&
    data.providerCallId === undefined &&
    data.providerErrorCode === undefined &&
    typeof data.message === "string" &&
    data.message.startsWith(
      "Execution failed: MCP initialization before the turn failed:",
    )
  );
}

// An idle can precede the send receipt. Keep it only for this diagnostic's
// message and the current client turn, then require the actual receipt.
function preparationOwner(events, clientTurnId, idle) {
  idle ??= events.findLast(
    (e) =>
      e?.type !== "session.info" ||
      typeof e.data?.message !== "string" ||
      Object.keys(e.data).length !== 1,
  );
  const errors = records(events, "session.error");
  const messageId = errors[0]?.originatingMessageId;
  const owner = { messageId, clientTurnId };
  const data = idle?.data;
  if (
    errors.length === 1 &&
    isMcpPreparationError(errors[0]) &&
    validHistoryId(clientTurnId) &&
    validHistoryId(messageId) &&
    matchesTurn(errors[0], owner) &&
    idle?.type === "session.idle" &&
    data &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    (data.aborted === undefined || data.aborted === false) &&
    matchesTurn(data, owner) &&
    !events.some((event) =>
      /^(user\.|assistant\.|model\.|tool\.|permission\.|abort$)/.test(
        event?.type,
      ),
    )
  )
    return messageId;
}

function freshMessage(id, earlierIds) {
  return validId(id) && !earlierIds?.has(userMessageKey(id));
}

function idleCanSettle({ events, clientTurnId, stopRequested }, { data }) {
  const root = records(events, "user.message").find(
    (entry) => entry?.clientTurnId === clientTurnId,
  );
  if (!root) return false;
  // A different turn can go idle while this one is finishing. Mixed or
  // malformed ownership still goes through the normal conflict checks.
  const owners = ownerFields.filter((key) => data?.[key] !== undefined);
  if (
    owners.length &&
    owners.every((key) => {
      const id = data[key],
        expected = ownerId(root, key);
      return validHistoryId(id) && validHistoryId(expected) && id !== expected;
    })
  )
    return false;
  const aborted = data?.aborted === true;
  if (aborted && (stopRequested || !owners.length)) return stopRequested;
  const current = events.filter((e) => e.data?.turnId === root.turnId);
  if (!current.some(({ type }) => type === "assistant.turn_end")) return false;
  // Do not discard an attributed contradiction in favour of a later idle.
  if (
    owners.length &&
    (aborted || !matchesTurn(data, root) || ofType(events, "abort").length)
  )
    return true;
  return current.some((event) => outputOwner(event) === root.messageId);
}

// These ephemeral chunks do not establish an answer. Retain them in order
// for source events, parent links and the same aggregate byte limit.
function isStreamChunk({ type, data }) {
  if (type === "assistant.streaming_delta") {
    const size = data?.totalResponseSizeBytes;
    return Number.isSafeInteger(size) && size >= 0;
  }
  if (typeof data?.deltaContent !== "string") return false;
  return (
    (type === "assistant.message_delta" && validId(data.messageId)) ||
    (type === "assistant.reasoning_delta" && validId(data.reasoningId))
  );
}

export class CopilotRpc {
  #child;
  #pending;
  #turn;
  #id = 0;
  #failed = false;

  constructor(child) {
    this.#child = child;
    child.on("error", () => this.close());
    child.stdin.on("error", () => this.close());
    // Provider diagnostics can contain credential material.
    child.stderr.resume();
    void this.#read().catch(() => this.close());
  }

  async checkProtocol() {
    const { protocolVersion } = await this.request("status.get", {});
    if (protocolVersion !== 4) {
      this.close();
      throw unavailable();
    }
  }

  request(method, params) {
    if (this.#failed || this.#pending) return Promise.reject(unavailable());
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      const request = { jsonrpc: "2.0", id, method, params };
      const body = Buffer.from(JSON.stringify(request));
      if (body.length > maxBody) return reject(unavailable());
      const timer = setTimeout(() => this.close(), timeoutMs);
      this.#pending = { id, method, resolve, reject, timer };
      const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`);
      this.#child.stdin.write(Buffer.concat([header, body]));
    });
  }

  readTurn(sessionId, clientTurnId, limit, source) {
    if (this.#failed || this.#turn) throw unavailable();
    let turn;
    const finished = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(), timeoutMs);
      turn = {
        sessionId,
        clientTurnId,
        events: [],
        bytes: 0,
        frames: 0,
        chunks: 0,
        limit,
        source,
        stopRequested: false,
        timer,
        resolve,
        reject,
      };
      this.#turn = turn;
    });
    // The turn may finish or close before the send RPC returns its message ID.
    void finished.catch(() => {});
    return {
      finished,
      admitted: (messageId, earlierIds) => {
        if (this.#turn !== turn || !freshMessage(messageId, earlierIds)) return;
        turn.messageId = messageId;
        if (preparationOwner(turn.events, clientTurnId) === messageId)
          this.#settle(turn);
      },
      requestStop: () => {
        if (this.#turn !== turn) return false;
        turn.stopRequested = true;
        return true;
      },
      close: () => {
        if (this.#turn === turn) {
          this.#turn = undefined;
          clearTimeout(turn.timer);
          turn.reject(unavailable());
        }
      },
    };
  }

  #settle(turn) {
    this.#turn = undefined;
    clearTimeout(turn.timer);
    turn.resolve(turn.events);
  }

  #receive(message, bytes) {
    if (message?.jsonrpc !== "2.0") throw unavailable();
    if (message.method === "session.event" && message.id === undefined) {
      const turn = this.#turn;
      const { sessionId, event } = message.params ?? {};
      if (turn && sessionId === turn.sessionId) {
        turn.bytes += bytes;
        if (typeof event?.type !== "string" || turn.bytes > maxBody)
          throw unavailable();
        if (isStreamChunk(event)) {
          if (++turn.chunks > maxStreamChunks) throw unavailable();
        } else if (++turn.frames > turn.limit) throw unavailable();
        turn.source?.(message);
        if (event.type !== "session.idle") {
          turn.events.push(event);
          return;
        }
        const terminal = idleCanSettle(turn, event);
        const owner = preparationOwner(turn.events, turn.clientTurnId, event);
        if (!terminal && !owner) return;
        // A provisional idle cannot replace the terminal event of a real turn.
        turn.events = turn.events.filter((e) => e.type !== "session.idle");
        turn.events.push(event);
        if (terminal || turn.messageId === owner) this.#settle(turn);
      }
      return;
    }
    // This text route has no interactive tools and never approves a host callback.
    if (typeof message.method === "string") {
      if (message.id !== undefined) throw unavailable();
      return;
    }
    const pending = this.#pending;
    if (!pending || pending.id !== message.id) throw unavailable();
    this.#pending = undefined;
    clearTimeout(pending.timer);
    if (Object.hasOwn(message, "result") && !Object.hasOwn(message, "error"))
      pending.resolve(message.result);
    else if (
      pending.method === mcpInventoryMethod &&
      message.error?.code === -32603 &&
      typeof message.error.message === "string" &&
      message.error.message.startsWith(
        "Request session.mcp.listConfigured failed with message: Failed to read the MCP server's linked account: Persistence error:",
      ) &&
      message.error.message.endsWith("Operation not permitted (os error 1)")
    )
      pending.reject(textPreparationUnavailable());
    else pending.reject(unavailable());
  }

  async #read() {
    let buffered = Buffer.alloc(0);
    let length;
    for await (const chunk of this.#child.stdout) {
      buffered = Buffer.concat([buffered, chunk]);
      for (;;) {
        if (length === undefined) {
          const end = buffered.indexOf("\r\n\r\n");
          if (end < 0 && buffered.length <= maxHeader) break;
          if (end < 0 || end > maxHeader) throw unavailable();
          const entries = buffered
            .subarray(0, end)
            .toString("ascii")
            .split("\r\n")
            .filter((part) => /^content-length:/i.test(part));
          const match =
            entries.length === 1 && /^content-length: (\d+)$/i.exec(entries[0]);
          length = match && Number(match[1]);
          if (!length || length > maxBody) throw unavailable();
          buffered = buffered.subarray(end + 4);
        }
        if (buffered.length < length) break;
        this.#receive(
          JSON.parse(buffered.subarray(0, length).toString("utf8")),
          length,
        );
        buffered = buffered.subarray(length);
        length = undefined;
      }
    }
    this.close();
  }

  close() {
    if (this.#failed) return;
    this.#failed = true;
    for (const wait of [this.#pending, this.#turn]) {
      if (!wait) continue;
      clearTimeout(wait.timer);
      wait.reject(unavailable());
    }
    this.#pending = undefined;
    this.#turn = undefined;
    this.#child.stdin.destroy();
    this.#child.kill();
  }
}

// Normalize only the official SDK events needed by the text conversation.
// Native history owns the transcript. No response is inferred from idle alone.

function validId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function validHistoryId(value) {
  return validId(value) && value.trim().length > 0 && !/\p{Cc}/u.test(value);
}

function validStopMarkerId(value) {
  return validHistoryId(value) && Buffer.byteLength(value) <= 128;
}

const ofType = (events, type) => events.filter((event) => event?.type === type);
const records = (events, type) =>
  ofType(events, type).map((event) => event.data);
const outputOwner = (event) =>
  event?.type === "assistant.message" || event?.type === "session.error"
    ? event.data?.originatingMessageId
    : undefined;

function hasToolActivity(events) {
  return events.some(
    (event) =>
      typeof event?.type === "string" &&
      (event.type.startsWith("tool.execution_") ||
        event.type.startsWith("permission.request")),
  );
}

const ownerFields = [
  "turnId",
  "clientTurnId",
  "interactionId",
  "originatingMessageId",
];
const ownerId = (root, key) =>
  key === "originatingMessageId" ? root.messageId : root[key];

function matchesTurn(data, root) {
  return ownerFields.every(
    (key) => data[key] === undefined || data[key] === ownerId(root, key),
  );
}

// Index just this read. Duplicate event IDs or forward edges cannot
// establish ownership. An older prefix may be absent from the SDK page.
function historyLineage(page, earlierIds) {
  const positions = new Map();
  const questions = new Map();
  for (const [index, event] of page.entries()) {
    if (validHistoryId(event?.id)) {
      const duplicate = positions.has(event.id) || earlierIds?.has(event.id);
      positions.set(event.id, duplicate ? -1 : index);
      earlierIds?.add(
        event.id,
        validHistoryId(event.parentId) ? event.parentId : undefined,
      );
    }
    if (event?.type === "user.message") questions.set(event.data, index);
  }
  const ordered = [];
  for (const [i, event] of page.entries()) {
    const parent = positions.get(event?.parentId);
    ordered.push(
      parent === undefined || (parent >= 0 && parent < i && ordered[parent]),
    );
  }
  return (root, traced, stopTail = []) => {
    const first = questions.get(root);
    // Live and restored results require the same usable owner and event IDs.
    const question = page[first];
    if (
      !ordered[first] ||
      !validHistoryId(root.clientTurnId) ||
      !validHistoryId(root.messageId) ||
      !validHistoryId(root.turnId) ||
      (root.interactionId !== undefined &&
        !validHistoryId(root.interactionId)) ||
      (question.parentId != null && !validHistoryId(question.parentId))
    )
      return false;
    for (const event of [question, ...traced, ...stopTail]) {
      if (event.id !== undefined && page[positions.get(event.id)] !== event)
        return false;
    }
    // Trace supplied parent edges through intermediate events. Linked
    // abort/end pairs already have their exact parent checked by the caller.
    for (const event of traced) {
      let index =
        event.id === undefined ? page.indexOf(event) : positions.get(event.id);
      if (index <= first || !ordered[index]) return false;
      while (index > first && page[index].parentId != null) {
        index = positions.get(page[index].parentId);
        if (index === undefined || index < first) return false;
        if (index > first && !matchesTurn(page[index].data ?? {}, root))
          return false;
      }
    }
    if (
      question.parentId != null &&
      earlierIds?.requireChain &&
      !earlierIds.requireChain(question.id ?? question.parentId)
    )
      return false;
    if (stopTail.length && earlierIds?.requireChain) {
      // Only the persisted stop chain owns the interruption. The live-only
      // model and idle receipts must not claim unrelated event IDs.
      earlierIds.requireChain(stopOwnerKey(root));
      for (const event of [question, traced[0], ...stopTail])
        if (!earlierIds.requireChain(event.id ?? event.parentId)) return false;
    }
    return true;
  };
}

function completedAbort(events, root, linked, live = false) {
  const starts = ofType(events, "assistant.turn_start");
  const aborts = ofType(events, "abort");
  const ends = ofType(events, "assistant.turn_end");
  const [start, abort, end] = [starts[0], aborts[0], ends[0]];
  const abortIndex = events.indexOf(abort);
  const endIndex = events.indexOf(end);
  const calls = events
    .slice(abortIndex + 1, endIndex)
    .filter(
      (event) =>
        event?.type === "model.call_finished" &&
        event.data?.turnId === root?.turnId &&
        event.data &&
        matchesTurn(event.data, root),
    );
  // History can omit model events. A live cancellation must also have
  // evidence inside this abort, followed by the matching idle.
  const proof = [];
  if (live) {
    const cancelled = calls.find((call) => call.data.outcome === "cancelled");
    const settled = events.at(-1);
    if (
      !cancelled ||
      settled?.type !== "session.idle" ||
      !matchesTurn(settled.data, root)
    )
      return false;
    proof.push(cancelled, settled);
  }
  return (
    validId(root?.turnId) &&
    validId(root.interactionId) &&
    starts.length === 1 &&
    start.data?.turnId === root.turnId &&
    start.data?.interactionId === root.interactionId &&
    validId(start.id) &&
    aborts.length === 1 &&
    abort.data?.reason === "user_initiated" &&
    abort.parentId === start.id &&
    validId(abort.id) &&
    abort.id !== start.id &&
    ends.length === 1 &&
    end.data?.turnId === root.turnId &&
    end.parentId === abort.id &&
    (end.id === undefined ||
      (validId(end.id) && end.id !== start.id && end.id !== abort.id)) &&
    [start, abort, end].every(({ data }) => matchesTurn(data, root)) &&
    events.indexOf(start) < abortIndex &&
    abortIndex < endIndex &&
    !calls.some((call) => call.data.outcome === "success") &&
    !hasToolActivity(events) &&
    records(events, "assistant.message").length === 0 &&
    records(events, "session.error").length === 0 &&
    linked(root, [start, ...proof], [abort, end])
  );
}

function ownsMessage(data, root) {
  return (
    data?.originatingMessageId === root.messageId &&
    data.turnId === root.turnId &&
    matchesTurn(data, root)
  );
}

function attributableText(events, root, wireModel) {
  const messages = records(events, "assistant.message");
  const reply = messages[0];
  if (
    !validId(root?.messageId) ||
    !validId(root.turnId) ||
    hasToolActivity(events) ||
    records(events, "session.error").length !== 0 ||
    messages.length !== 1 ||
    !ownsMessage(reply, root)
  )
    return;
  if (
    reply.model === wireModel &&
    typeof reply.content === "string" &&
    reply.content.trim() &&
    Array.isArray(reply.toolRequests) &&
    reply.toolRequests.length === 0
  )
    return reply.content;
}

// A single contradictory ending cannot settle the turn. Without an
// abort, only recover text when the reply identifies its owner on every
// axis independently of that ending. The resume path still gets unknown.
function hasConflictingEnd(events, root, linked) {
  const starts = ofType(events, "assistant.turn_start");
  const ends = ofType(events, "assistant.turn_end");
  const reply = events.find((e) => e?.type === "assistant.message");
  const [start, end] = [starts[0], ends[0]];
  if (
    starts.length !== 1 ||
    ends.length !== 1 ||
    !reply?.data ||
    !validId(start.id) ||
    start.data?.turnId !== root.turnId ||
    start.data?.interactionId !== root.interactionId ||
    !matchesTurn(start.data, root) ||
    events.indexOf(start) >= events.indexOf(reply) ||
    events.indexOf(reply) >= events.indexOf(end) ||
    !validStopMarkerId(end.data?.turnId)
  )
    return false;
  if (!ownerFields.every((key) => validStopMarkerId(reply.data[key])))
    return false;
  const conflicts = ownerFields.filter(
    (key) => end.data[key] !== undefined && end.data[key] !== reply.data[key],
  );
  return (
    conflicts.length === 1 &&
    validStopMarkerId(end.data[conflicts[0]]) &&
    linked(root, [start, reply, end])
  );
}

function classify(events, root, wireModel) {
  const endings = records(events, "assistant.turn_end");
  if (
    !validId(root?.messageId) ||
    !validId(root.turnId) ||
    hasToolActivity(events) ||
    endings.length !== 1 ||
    endings[0]?.turnId !== root.turnId ||
    !matchesTurn(endings[0], root)
  )
    return unknown;
  const errors = records(events, "session.error");
  if (errors.length > 0) {
    // An unattributed, generic or late provider diagnostic stays unknown.
    return errors.length === 1 &&
      records(events, "assistant.message").length === 0 &&
      ownsMessage(errors[0], root) &&
      errors[0].statusCode === 401 &&
      errors[0].errorType === "authentication"
      ? { kind: "serviceAuthenticationFailed" }
      : unknown;
  }
  const text = attributableText(events, root, wireModel);
  return text ? { kind: "reply", text } : unknown;
}

// Event IDs reject control characters. Keep user messages and stop owners
// distinct within the same connection's bounded membership set.
const userMessageKey = (id) => "\0" + id;
function stopOwnerKey(root) {
  if (validId(root.turnId) && validId(root.interactionId))
    return "\x01" + JSON.stringify([root.turnId, root.interactionId]);
}

export function liveTextResult(events, turn, earlierIds) {
  const { clientTurnId, messageId, text, wireModel, stopAcknowledged } = turn;
  if (!freshMessage(messageId, earlierIds)) return unknown;
  if (preparationOwner(events, clientTurnId) === messageId)
    return { kind: "preTurnPreparationFailed" };
  const idle = records(events, "session.idle");
  if (idle.length !== 1 || !idle[0]) return unknown;
  const roots = records(events, "user.message");
  const root = roots[0];
  if (
    roots.length !== 1 ||
    !validId(clientTurnId) ||
    root?.clientTurnId !== clientTurnId ||
    root?.messageId !== messageId ||
    !validId(root.turnId) ||
    root?.content !== text ||
    !matchesTurn(idle[0], root)
  )
    return unknown;
  const owner = stopOwnerKey(root);
  if (idle[0].aborted === true && owner && earlierIds?.has(owner))
    return unknown;
  if (owner) earlierIds?.add(owner);
  earlierIds?.add(userMessageKey(messageId));
  const linked = historyLineage(events, earlierIds);
  if (idle[0].aborted === true) {
    const first = events.findIndex((event) => event?.data === root);
    return stopAcknowledged &&
      !hasToolActivity(events) &&
      !events
        .slice(0, first)
        .some((event) => outputOwner(event) === messageId) &&
      completedAbort(events.slice(first + 1), root, linked, true)
      ? { kind: "cancelled" }
      : unknown;
  }
  if (idle[0].aborted !== undefined && idle[0].aborted !== false)
    return unknown;
  if (events.some((event) => event?.type === "abort")) return unknown;
  if (
    !trustedTurn(root, events, linked) ||
    !linked(root, ofType(events, "session.idle"))
  )
    return unknown;
  return classify(events, root, wireModel);
}

// Live and persisted text use the same question boundary. Older
// snapshots can omit optional IDs or parent edges, but a supplied edge
// must not point into another turn or be ambiguous.
const anchorTypes = new Set([
  "assistant.turn_start",
  "assistant.message",
  "assistant.turn_end",
  "abort",
]);
function trustedTurn(root, events, linked) {
  const anchors = events.filter((event) => anchorTypes.has(event?.type));
  const start = anchors.find((event) => event.type === "assistant.turn_start");
  return (
    (!start || matchesTurn(start.data ?? {}, root)) &&
    new Set(anchors.map((event) => event.type)).size === anchors.length &&
    linked(root, anchors)
  );
}

export function readTextHistory(
  page,
  { sessionId, directory, modelId, wireModel },
  retained,
) {
  if (
    page?.hasMore !== false ||
    page.cursorStatus !== "ok" ||
    !Array.isArray(page.events)
  )
    return null;
  const starts = records(page.events, "session.start");
  const start = starts[0];
  if (
    starts.length !== 1 ||
    start?.sessionId !== sessionId ||
    start?.context?.cwd !== directory ||
    start?.selectedModel !== modelId ||
    start?.providerRouting?.registeredModel !== modelId ||
    start?.providerRouting?.capiEnabled !== false
  )
    return null;

  // Segment by question, but check explicit output ownership across segments.
  // A delayed answer can disprove an earlier stop without owning the next turn.
  const history = new Map();
  const earlierIds = new Set();
  const turnOwners = new Map();
  for (const root of records(page.events, "user.message")) {
    if (
      !validId(root?.clientTurnId) ||
      !validId(root?.messageId) ||
      history.has(root.messageId) ||
      typeof root?.content !== "string"
    )
      return null;
    retained?.add(userMessageKey(root.messageId));
    // An abort may identify a turn only by these two fields. Neither
    // adjacency nor equal prompt text distinguishes a reused pair.
    const turnKey = stopOwnerKey(root);
    if (turnKey) {
      turnOwners.set(turnKey, turnOwners.has(turnKey) ? null : root);
      retained?.add(turnKey);
    }
    history.set(root.messageId, { root, events: [], turnKey });
  }
  let segment;
  for (const event of page.events) {
    if (event?.type === "user.message") {
      segment = history.get(event.data.messageId);
      segment.event = event;
      continue;
    }
    const owner = history.get(outputOwner(event));
    if (
      !owner &&
      event?.type === "session.error" &&
      isMcpPreparationError(event.data)
    )
      continue;
    if (!segment && validHistoryId(event?.id)) earlierIds.add(event.id);
    if (owner && owner !== segment) {
      if (!owner.event) owner.early = true;
      else (owner.late ??= []).push(event);
      if (matchesTurn(event.data, owner.root)) continue;
    }
    segment?.events.push(event);
  }
  const linked = historyLineage(page.events, retained);
  return [...history.values()].map((row) => {
    const { event, root, events, late } = row;
    const question = {
      messageId: root.messageId,
      text: root.content,
      result: unknown,
    };
    const soleOwner = turnOwners.get(row.turnKey) === root;
    // A later repeated ID cannot invalidate an already attributable reply.
    const local = historyLineage([event, ...events], earlierIds);
    if (
      row.early ||
      (late && !linked(root, late)) ||
      !trustedTurn(root, events, local) ||
      (event.parentId != null && !linked(root, []))
    )
      return question;
    if (!late && soleOwner && completedAbort(events, root, linked))
      return { ...question, result: { kind: "cancelled" } };
    if (!late && !events.some((event) => event?.type === "abort")) {
      const result = classify(events, root, wireModel);
      if (
        result.kind !== "unknown" ||
        !soleOwner ||
        !hasConflictingEnd(events, root, linked)
      )
        return { ...question, result };
    }
    // Readable text alone cannot confirm an ending or allow resumption.
    const outputs = late ? events.concat(late) : events;
    const partialText = attributableText(outputs, root, wireModel);
    if (partialText) question.partialText = partialText;
    return question;
  });
}

const maxEvents = 512;
const maxTextLength = 64 * 1024;

function sessionOptions({ sessionId, directory, modelId }, inference) {
  return {
    sessionId,
    workingDirectory: directory,
    model: modelId,
    github: { capi: { enabled: false } },
    inference,
    sessionCapabilities: [],
    tools: { availableTools: [] },
    events: { streaming: true },
    enableConfigDiscovery: false,
    mcp: {
      disabledServers: [
        "github-mcp-server",
        "githubiq",
        "WorkIQ",
        "browser-use",
        "github-copilot-browser",
        "computer-use",
      ],
      oauthTokenStorage: "in-memory",
    },
    hooks: { enableRepositoryHooks: false },
    skills: { enabled: false },
  };
}

// Preserve only IDs and optional parents within the same byte limit.
// A stop or a question with a parent relies on its entire chain.
function recentIds() {
  const ids = new Map();
  const prefix = Symbol(),
    duplicate = Symbol();
  let bytes = 0;
  const cost = (id, entry) =>
    9 +
    Buffer.byteLength(id) +
    (entry.parent ? 14 + Buffer.byteLength(entry.parent) : 0);
  return {
    // An absent prefix is not a seen event. A later occurrence makes the
    // old edge point forward without invalidating a separate new answer.
    has: (id) => ids.has(id) && ids.get(id) !== prefix,
    requireChain(id) {
      let remaining = ids.size;
      while (id != null && ids.has(id)) {
        if (--remaining < 0) return false;
        const entry = ids.get(id);
        if (entry === prefix || (entry.required && !this.conflict)) return true;
        if (entry === duplicate || (entry.missing && this.has(entry.parent)))
          return false;
        entry.required = true;
        id = entry.parent;
      }
      if (id != null) this.add(id, prefix);
      return true;
    },
    conflict: false,
    add(id, parent) {
      const prior = ids.get(id);
      if (prior) {
        if (prior === prefix || prior.required) this.conflict = true;
        bytes -= cost(id, prior);
      }
      const entry = this.has(id)
        ? duplicate
        : parent === prefix
          ? prefix
          : { parent, missing: parent != null && !this.has(parent) };
      ids.set(id, entry);
      bytes += cost(id, entry);
      while (bytes > maxBody) {
        const oldest = ids.keys().next().value;
        bytes -= cost(oldest, ids.get(oldest));
        ids.delete(oldest);
      }
    },
  };
}

export class CopilotTextSession {
  #connection;
  #target;
  #active;
  #earlierIds = recentIds();
  #usable = true;
  #closed = false;

  constructor(connection, target) {
    this.#connection = connection;
    this.#target = Object.freeze({ ...target });
  }

  static async open(connection, { directory, modelId, wireModel, inference }) {
    const target = { sessionId: randomUUID(), directory, modelId, wireModel };
    const result = await connection.request(
      "session.create",
      sessionOptions(target, inference),
    );
    return this.#confirmedSession(connection, target, result);
  }

  static async resume(
    connection,
    { sessionId, directory, modelId, wireModel, inference },
  ) {
    const target = { sessionId, directory, modelId, wireModel };
    const earlierIds = recentIds();
    const history = await this.readHistory(
      connection,
      target,
      undefined,
      earlierIds,
    );
    if (
      !history ||
      history.some((entry) => entry.result.kind === "unknown") ||
      history.at(-1)?.result.kind === "serviceAuthenticationFailed"
    )
      throw new Error("SDK original request outcome not confirmed");
    const result = await connection.request("session.resume", {
      ...sessionOptions(target, inference),
      continuePendingWork: false,
    });
    const session = await this.#confirmedSession(connection, target, result);
    session.#earlierIds = earlierIds;
    return session;
  }

  static async #confirmedSession(connection, target, result) {
    if (
      result?.sessionId !== target.sessionId ||
      result.nativeSessionId !== target.sessionId ||
      result.isRemote !== false
    )
      throw new Error("SDK original session not confirmed");
    const session = new CopilotTextSession(connection, target);
    if (!(await session.#checkRoute()))
      throw new Error("SDK model and text scope not confirmed");
    await session.#checkPreparation();
    return session;
  }

  static async readHistory(connection, target, source, retained) {
    const events = [];
    const cursors = new Set();
    let cursor;
    let bytes = 0;
    // Keep the provider's single-use snapshot cursor on this connection. An
    // expired snapshot must not be replaced with another journal generation.
    for (;;) {
      const page = await connection.request("sessions.readPersistedEvents", {
        sessionId: target.sessionId,
        max: maxEvents,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (
        page?.cursorStatus !== "ok" ||
        !Array.isArray(page.events) ||
        typeof page.hasMore !== "boolean"
      )
        return null;
      // Preserve the previous history memory budget across all pages.
      bytes += Buffer.byteLength(JSON.stringify(page));
      if (bytes > maxBody) return null;
      for (const event of page.events) events.push(event);
      if (!page.hasMore) {
        const history = readTextHistory({ ...page, events }, target, retained);
        if (!history) return null;
        // Callers without an event consumer only need text and results.
        if (!source)
          return history.map(({ text, result }) => ({ text, result }));
        for (const event of events) {
          if (typeof event?.type === "string") source(event);
        }
        return history;
      }
      cursor = page.cursor;
      if (typeof cursor !== "string" || !cursor || cursors.has(cursor))
        return null;
      cursors.add(cursor);
    }
  }

  get target() {
    return this.#target;
  }

  async #checkRoute() {
    const params = { sessionId: this.target.sessionId };
    const model = await this.#connection.request(
      "session.model.getCurrent",
      params,
    );
    if (model?.modelId !== this.target.modelId) return false;
    const catalog = await this.#connection.request(
      "session.tools.getCurrentMetadata",
      params,
    );
    return Array.isArray(catalog?.tools) && catalog.tools.length === 0;
  }

  async #checkPreparation() {
    // The inventory does not start or authenticate MCP servers. Only the exact
    // linked-account failure proves this known obstacle before sending.
    try {
      await this.#connection.request(mcpInventoryMethod, {
        sessionId: this.target.sessionId,
      });
    } catch (failure) {
      if (failure instanceof WireError) throw failure;
    }
  }

  stop() {
    const run = this.#active;
    if (!run || run.stopRequested) return;
    run.stopRequested = true;
    if (run.admitted) this.#requestStop(run);
  }

  #requestStop(run) {
    if (!run.reader.requestStop()) return;
    run.stopReceipt = this.#connection
      .request("session.abort", {
        sessionId: this.target.sessionId,
        reason: "user_initiated",
      })
      .then(
        (receipt) => receipt?.success === true,
        () => false,
      );
  }

  async send(text, source) {
    if (
      this.#active ||
      !this.#usable ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > maxTextLength
    )
      return { kind: "blocked" };
    const run = { stopRequested: false, admitted: false };
    this.#active = run;
    try {
      if (!(await this.#checkRoute())) {
        this.#usable = false;
        return { kind: "blocked" };
      }
      await this.#checkPreparation();
      if (run.stopRequested) return { kind: "cancelled" };
      const clientTurnId = randomUUID();
      run.reader = this.#connection.readTurn(
        this.target.sessionId,
        clientTurnId,
        maxEvents,
        source,
      );
      const response = await this.#connection.request("session.send", {
        sessionId: this.target.sessionId,
        prompt: text,
        clientTurnId,
      });
      run.reader.admitted(response?.messageId, this.#earlierIds);
      run.admitted = true;
      if (run.stopRequested) this.#requestStop(run);
      const events = await run.reader.finished;
      const result = liveTextResult(
        events,
        {
          clientTurnId,
          messageId: response?.messageId,
          text,
          wireModel: this.target.wireModel,
          stopAcknowledged: await run.stopReceipt,
        },
        this.#earlierIds,
      );
      // Keep a separately attributable answer, but stop on a broken earlier chain.
      this.#usable =
        !this.#earlierIds.conflict &&
        (result.kind === "reply" || result.kind === "cancelled");
      return result;
    } catch (failure) {
      // Sending may already have reached Copilot. There is no retry or alternate send.
      this.#usable = false;
      if (!run.reader && failure instanceof WireError)
        return { kind: "preTurnPreparationFailed" };
      return run.reader ? unknown : { kind: "blocked" };
    } finally {
      run.reader?.close();
      this.#active = undefined;
    }
  }

  async close() {
    if (this.#active || this.#closed) return false;
    this.#closed = true;
    this.#usable = false;
    this.#earlierIds = undefined;
    await this.#connection.request("sessions.close", {
      sessionId: this.target.sessionId,
    });
    return true;
  }
}

// Feed the common conversation wire in the controlled SDK text path.
// The caller supplies the verified SDK factories and owns the child process.
class WireError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const invalid = () =>
  new WireError(-32602, "Copilot SDK conversation does not match the request");
const textPreparationUnavailable = () =>
  new WireError(-32603, "Copilot SDK text preparation failed before the turn");

const privateSourceField =
  /^(?:apiKey|auth|authorization|proxyAuthorization|token|accessToken|refreshToken|bearerToken|sessionToken|idToken|password|secret|clientSecret|credentials?|cookies?|setCookie|(?:request|response)?headers|error|errorMessage|errorBody|finalError|diagnostics?|stack|stackTrace|responseBody)$/i;
const sourceErrorIdentifiers = [
  "errorType",
  "originatingMessageId",
  "turnId",
  "providerCallId",
  "providerErrorCode",
];

function sourceField(key, value) {
  if (privateSourceField.test(key.replace(/[-_]/g, ""))) return undefined;
  if (key === "data" && this.type === "session.error") {
    // The official error event can embed a provider response in its message
    // and extensions. Keep only the fields used to identify the outcome.
    const summary = {};
    for (const field of sourceErrorIdentifiers) {
      const identifier = value?.[field];
      if (validId(identifier)) summary[field] = identifier;
    }
    if (Number.isInteger(value?.statusCode))
      summary.statusCode = value.statusCode;
    return summary;
  }
  return value;
}

export async function serveCopilotText(
  input,
  write,
  { target, open, read, resume },
) {
  let session;
  let sessionId;
  let initialized = false;
  let prompting;
  const configOptions = [
    {
      type: "select",
      id: "model",
      name: "Model",
      category: "model",
      currentValue: target.wireModel,
      options: [{ value: target.wireModel, name: target.modelName }],
    },
  ];

  const notify = (method, params) => write({ jsonrpc: "2.0", method, params });

  function update(role, text, messageId) {
    notify("session/update", {
      sessionId,
      update: {
        sessionUpdate:
          role === "user" ? "user_message_chunk" : "agent_message_chunk",
        ...(messageId !== undefined && { messageId }),
        content: { type: "text", text },
      },
    });
  }

  function forwardSource(owner, original) {
    let event;
    try {
      event = JSON.parse(JSON.stringify(original, sourceField));
    } catch {
      // A source frame that cannot be safely serialized cannot alter the turn.
      return;
    }
    notify("_farfold/session/native_event", { sessionId: owner, event });
  }

  async function handle(method, params, run) {
    if (method === "initialize") {
      if (initialized || params.protocolVersion !== 1) throw invalid();
      initialized = true;
      return {
        protocolVersion: 1,
        agentInfo: { name: "farfold-copilot-sdk-text", version: "1" },
        authMethods: [],
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { close: {} },
        },
      };
    }
    if (!initialized) throw invalid();
    if (method === "session/new" || method === "session/load") {
      if (
        sessionId ||
        params.cwd !== target.directory ||
        !Array.isArray(params.mcpServers) ||
        params.mcpServers.length !== 0
      )
        throw invalid();
      if (method === "session/new") {
        session = await open();
        sessionId = session.target.sessionId;
        return { sessionId, configOptions };
      }
      if (typeof params.sessionId !== "string" || !params.sessionId)
        throw invalid();
      const history = await read(
        { ...target, sessionId: params.sessionId },
        (event) => forwardSource(params.sessionId, event),
      );
      if (!history)
        throw new WireError(
          -32603,
          "Copilot SDK original history could not be confirmed",
        );
      sessionId = params.sessionId;
      for (const row of history) {
        update("user", row.text, row.messageId);
        if (row.result.kind === "reply") update("agent", row.result.text);
        else if (row.result.kind === "unknown" && row.partialText)
          update("agent", row.partialText);
        if (
          row.result.kind === "cancelled" &&
          validStopMarkerId(row.messageId)
        ) {
          notify("_farfold/session/history_outcome", {
            sessionId,
            userMessageId: row.messageId,
            stopReason: "aborted",
          });
        }
      }
      return { configOptions };
    }
    if (!sessionId || params.sessionId !== sessionId) throw invalid();
    if (method === "session/close") {
      if (session && !(await session.close())) throw invalid();
      session = undefined;
      sessionId = undefined;
      return {};
    }
    if (method === "session/set_config_option") {
      if (params.configId !== "model" || params.value !== target.wireModel)
        throw invalid();
      return { configOptions };
    }
    if (method !== "session/prompt")
      throw new WireError(-32601, "Copilot SDK text operation is unavailable");
    const blocks = params.prompt;
    if (
      !Array.isArray(blocks) ||
      !blocks.length ||
      blocks.some(
        (block) => block?.type !== "text" || typeof block.text !== "string",
      )
    )
      throw invalid();
    if (!session && resume) {
      const resumed = await resume({ ...target, sessionId });
      if (resumed?.target.sessionId !== sessionId) throw invalid();
      session = resumed;
    }
    if (run.stopRequested) return { stopReason: "cancelled" };
    if (!session) throw invalid();
    const result = await session.send(
      blocks.map((block) => block.text).join("\n"),
      (event) => forwardSource(params.sessionId, event),
    );
    if (result.kind === "reply") {
      update("agent", result.text);
      return { stopReason: "end_turn" };
    }
    if (result.kind === "cancelled") return { stopReason: "cancelled" };
    if (result.kind === "blocked") throw invalid();
    if (result.kind === "serviceAuthenticationFailed")
      throw new WireError(
        -32603,
        "Copilot SDK selected model service authentication failed",
      );
    if (result.kind === "preTurnPreparationFailed")
      throw textPreparationUnavailable();
    throw new WireError(
      -32603,
      "Copilot SDK original request outcome could not be confirmed",
    );
  }

  async function respond(request, run) {
    let response;
    try {
      if (prompting && prompting !== run) throw invalid();
      const result = await handle(request.method, request.params ?? {}, run);
      response = { result };
    } catch (failure) {
      const error =
        failure instanceof WireError
          ? failure
          : new WireError(
              -32603,
              "Copilot SDK operation could not be confirmed",
            );
      response = { error: { code: error.code, message: error.message } };
    }
    if (run) prompting = undefined;
    write({ jsonrpc: "2.0", id: request.id, ...response });
  }

  for await (const line of input) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      continue;
    }
    if (request?.jsonrpc !== "2.0" || typeof request.method !== "string")
      continue;
    if (request.id === undefined && request.method === "session/cancel") {
      if (prompting && sessionId && request.params?.sessionId === sessionId) {
        prompting.stopRequested = true;
        session?.stop();
      }
      continue;
    }
    if (typeof request.id !== "number" && typeof request.id !== "string")
      continue;
    if (request.method === "session/prompt" && !prompting) {
      const run = { stopRequested: false };
      prompting = run;
      run.done = respond(request, run);
    } else {
      await respond(request);
    }
  }
  await prompting?.done;
}

const privateInputLimit = 128 * 1024;

function readExactly(length) {
  const buffer = Buffer.alloc(length);
  try {
    let offset = 0;
    while (offset < length) {
      const received = readSync(0, buffer, offset, length - offset, null);
      if (!received) throw unavailable();
      offset += received;
    }
    return buffer;
  } catch (failure) {
    buffer.fill(0);
    throw failure;
  }
}

function privateConfiguration() {
  const length = readExactly(4).readUInt32BE();
  if (!length || length > privateInputLimit) throw unavailable();
  const input = readExactly(length);
  let configuration;
  try {
    configuration = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(input),
    );
  } finally {
    input.fill(0);
  }
  const { directory, inference } = configuration;
  if (
    typeof directory !== "string" ||
    directory !== process.cwd() ||
    inference?.providers?.length !== 1 ||
    inference?.models?.length !== 1
  )
    throw unavailable();
  const [provider] = inference.providers;
  const [model] = inference.models;
  if (
    typeof provider?.name !== "string" ||
    !provider.name ||
    model?.provider !== provider.name ||
    typeof model?.id !== "string" ||
    !model.id ||
    model.wireModel !== model.id ||
    typeof provider.apiKey !== "string" ||
    !provider.apiKey
  )
    throw unavailable();
  return {
    inference,
    target: {
      directory,
      modelId: `${provider.name}/${model.id}`,
      modelName: model.id,
      wireModel: model.wireModel,
    },
  };
}

function nativeEnvironment(scratch) {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => {
      const key = name.toUpperCase();
      if (["COPILOT_HOME", "COPILOT_CACHE_HOME"].includes(key)) return true;
      return !/^(COPILOT_|GITHUB_|GH_|NODE_|DYLD_|LD_)|TOKEN|SECRET|API_KEY|PASSWORD|CREDENTIAL|PROXY/.test(
        key,
      );
    }),
  );
  environment.COPILOT_AUTO_UPDATE = "false";
  environment.COPILOT_TELEMETRY_DISABLED = "true";
  environment.COPILOT_PLUGIN_DIR_ONLY = "true";
  environment.TMPDIR = scratch;
  return environment;
}

async function startNative(program, policy, scratch) {
  const child = spawn(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      policy,
      program,
      "--headless",
      "--no-auto-update",
      "--disable-builtin-mcps",
      "--stdio",
    ],
    { cwd: scratch, env: nativeEnvironment(scratch), stdio: "pipe" },
  );
  const exited = once(child, "close").catch(() => {});
  const rpc = new CopilotRpc(child);
  async function close() {
    rpc.close();
    await exited;
  }
  try {
    await rpc.checkProtocol();
    return { rpc, close };
  } catch (failure) {
    await close();
    throw failure;
  }
}

async function runManagedWorker([
  program,
  writerPolicy,
  readerPolicy,
  scratch,
  warmCachePolicy,
]) {
  if (
    !program ||
    !isAbsolute(program) ||
    !writerPolicy ||
    !readerPolicy ||
    !warmCachePolicy ||
    !scratch ||
    !isAbsolute(scratch) ||
    new Set([writerPolicy, readerPolicy, warmCachePolicy]).size !== 3
  )
    throw unavailable();
  const configuration = privateConfiguration();
  const { target, inference } = configuration;
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let writer;
  let cacheAttempted = false;

  async function start(policy) {
    try {
      return await startNative(program, policy, scratch);
    } catch (failure) {
      // Only a failed status check reaches here. The warm-up never receives a
      // session configuration, permission callback, or model request.
      if (cacheAttempted) throw failure;
      cacheAttempted = true;
      const warmup = await startNative(program, warmCachePolicy, scratch);
      await warmup.close();
      return startNative(program, policy, scratch);
    }
  }

  async function withWriter(operation) {
    writer ??= await start(writerPolicy);
    try {
      return await operation(writer.rpc);
    } catch (failure) {
      await writer.close();
      writer = undefined;
      throw failure;
    }
  }

  try {
    await serveCopilotText(
      input,
      (event) => process.stdout.write(`${JSON.stringify(event)}\n`),
      {
        target,
        open: () =>
          withWriter((rpc) =>
            CopilotTextSession.open(rpc, { ...target, inference }),
          ),
        read: async (original, source) => {
          const reader = await start(readerPolicy);
          try {
            return await CopilotTextSession.readHistory(
              reader.rpc,
              original,
              source,
            );
          } finally {
            await reader.close();
          }
        },
        resume: (original) =>
          withWriter((rpc) =>
            CopilotTextSession.resume(rpc, { ...original, inference }),
          ),
      },
    );
  } finally {
    input.close();
    await writer?.close();
  }
}

if (process.argv[1] === "--farfold-copilot-sdk-text") {
  void runManagedWorker(process.argv.slice(2)).catch(() => {
    process.exitCode = 1;
  });
}
