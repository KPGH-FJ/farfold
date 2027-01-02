import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

const imageTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const base64 = /^[A-Za-z0-9+/]+={0,2}$/u;
const protectedWorkspaceEntries = new Set([
  ".git",
  ".agents",
  ".codex",
  ".aws",
]);
const approvalChoices = [
  { optionId: "allow_once", name: "本次允许", kind: "allow_once" },
  { optionId: "reject_once", name: "拒绝", kind: "reject_once" },
];

const id = (value) =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,256}$/u.test(value);

function imageData(mimeType, data) {
  return (
    imageTypes.has(mimeType) &&
    typeof data === "string" &&
    data.length > 0 &&
    data.length % 4 === 0 &&
    base64.test(data)
  );
}

export function promptInput(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) {
    throw new Error("这条消息没有可以发送的内容");
  }
  return blocks.map((block) => {
    if (block?.type === "text" && typeof block.text === "string") {
      return { type: "text", text: block.text, text_elements: [] };
    }
    if (block?.type === "image" && imageData(block.mimeType, block.data)) {
      return {
        type: "image",
        url: `data:${block.mimeType};base64,${block.data}`,
      };
    }
    throw new Error("这个对话目前只支持文本和图片");
  });
}

function message(sessionUpdate, messageId, content) {
  return { sessionUpdate, messageId, content };
}

function textMessage(sessionUpdate, messageId, text) {
  return message(sessionUpdate, messageId, { type: "text", text });
}

function recordedInput(block) {
  if (block?.type === "text" && typeof block.text === "string") {
    return { type: "text", text: block.text };
  }
  if (block?.type === "image" && typeof block.url === "string") {
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/u.exec(block.url);
    if (match && imageData(match[1], match[2])) {
      return { type: "image", mimeType: match[1], data: match[2] };
    }
  }
  // ACP replay must not claim this user message is complete when its data
  // needs an external lookup or an unsupported historical input type.
  throw new Error("未能完整读取对话中的消息内容");
}

function workspaceFile(cwd, value) {
  if (
    !isAbsolute(cwd) ||
    typeof value !== "string" ||
    !value.trim() ||
    /[\u0000-\u001f\u007f]/u.test(value)
  )
    return null;
  const path = resolve(cwd, value);
  const local = relative(cwd, path);
  return local &&
    local !== ".." &&
    !local.startsWith(`..${sep}`) &&
    !isAbsolute(local) &&
    !local
      .split(sep)
      .some((part) => protectedWorkspaceEntries.has(part.toLowerCase()))
    ? path
    : null;
}

function changedPaths(item, cwd) {
  if (!Array.isArray(item.changes) || !item.changes.length) return null;
  const paths = new Set();
  for (const change of item.changes) {
    const from = workspaceFile(cwd, change?.path);
    const kind = change?.kind;
    if (
      !from ||
      !["add", "delete", "update"].includes(kind?.type) ||
      Object.keys(kind).some((key) => key !== "type" && key !== "move_path")
    )
      return null;
    paths.add(from);
    const move = kind.move_path;
    if (move != null) {
      const to = kind.type === "update" && workspaceFile(cwd, move);
      if (!to) return null;
      paths.add(to);
    }
  }
  return [...paths];
}

export async function canonicalPaths(cwd, paths) {
  if (!paths) return false;
  // Check each ancestor before probing a child so a symlink cannot redirect
  // the probe outside the workspace. A new file or directory may not exist.
  try {
    if ((await realpath(cwd)) !== cwd) return false;
    for (const path of paths) {
      if (workspaceFile(cwd, path) !== path) return false;
      let current = cwd;
      for (const part of relative(cwd, path).split(sep)) {
        current = resolve(current, part);
        try {
          const stat = await lstat(current);
          if (
            stat.isSymbolicLink() ||
            (stat.isFile() && stat.nlink !== 1) ||
            (current === path ? !stat.isFile() : !stat.isDirectory()) ||
            (await realpath(current)) !== current
          )
            return false;
        } catch (error) {
          if (error?.code !== "ENOENT") return false;
          break;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

function toolStatus(item, complete) {
  if (item.status === "completed") return "completed";
  if (["failed", "declined", "interrupted"].includes(item.status))
    return "failed";
  return complete ? undefined : "in_progress";
}

function toolText(text) {
  return { type: "content", content: { type: "text", text } };
}

function toolCall(item, key, cwd, complete) {
  const fileChange = item.type === "fileChange";
  const status = toolStatus(item, complete);
  const paths = fileChange && cwd ? changedPaths(item, cwd) : null;
  const output = [];
  if (fileChange) {
    if (complete && paths) {
      // An update carries patch hunks, not the complete before/after texts
      // required by the common structured diff. Render the reported text as-is.
      for (const change of item.changes) {
        if (typeof change.diff === "string" && change.diff) {
          const path = relative(cwd, resolve(cwd, change.path));
          output.push(toolText(`${path}\n${change.diff}`));
        }
      }
    }
  } else {
    if (typeof item.aggregatedOutput === "string" && item.aggregatedOutput)
      output.push(toolText(item.aggregatedOutput));
    if (Number.isInteger(item.exitCode))
      output.push(toolText(`退出码 ${item.exitCode}`));
  }
  return {
    toolCallId: key,
    title: fileChange ? "修改文件" : "运行命令",
    kind: fileChange ? "edit" : "execute",
    ...(status && { status }),
    ...(paths && { locations: paths.map((path) => ({ path })) }),
    ...(!fileChange &&
      typeof item.command === "string" &&
      item.command && {
        rawInput: { command: item.command },
      }),
    ...(output.length && { content: output }),
  };
}

export function historyUpdates(threadId, turns, cwd = null) {
  if (!id(threadId) || !Array.isArray(turns))
    throw new Error("未能核对对话历史");
  const updates = [];
  const turnIds = new Set();
  for (const turn of turns) {
    if (
      !id(turn?.id) ||
      turnIds.has(turn.id) ||
      !["completed", "failed", "interrupted"].includes(turn.status) ||
      // v2 defaults a missing itemsView to full.
      (turn.itemsView !== undefined && turn.itemsView !== "full") ||
      !Array.isArray(turn.items)
    )
      throw new Error("未能核对对话历史");
    turnIds.add(turn.id);
    const itemIds = new Set();
    let userMessageId;
    for (const item of turn.items) {
      if (!id(item?.id) || itemIds.has(item.id))
        throw new Error("未能核对对话历史");
      itemIds.add(item.id);
      const key = `${turn.id}:${item.id}`;
      switch (item.type) {
        case "userMessage":
          if (!Array.isArray(item.content))
            throw new Error("未能完整读取对话中的消息内容");
          if (item.content.length) userMessageId = key;
          for (const block of item.content) {
            updates.push(
              message("user_message_chunk", key, recordedInput(block)),
            );
          }
          break;
        case "agentMessage":
          if (typeof item.text !== "string")
            throw new Error("未能完整读取对话中的消息内容");
          if (item.text)
            updates.push(textMessage("agent_message_chunk", key, item.text));
          break;
        case "reasoning": {
          const text = item.summary
            ?.filter((line) => typeof line === "string")
            .join("\n\n");
          if (text) updates.push(textMessage("agent_thought_chunk", key, text));
          break;
        }
        case "fileChange":
        case "commandExecution":
          updates.push(
            {
              sessionUpdate: "codex_native_event",
              history: { threadId, turnId: turn.id, item },
            },
            {
              sessionUpdate: "tool_call",
              ...toolCall(item, key, cwd, true),
            },
          );
          break;
        default:
          updates.push({
            sessionUpdate: "codex_native_event",
            history: { threadId, turnId: turn.id, item },
          });
      }
    }
    if (turn.status !== "completed") {
      if (userMessageId) {
        updates.push({
          sessionUpdate: "history_outcome",
          userMessageId,
          stopReason: turn.status === "interrupted" ? "aborted" : "failed",
        });
      } else {
        // No attributable user question. Do not mark a different reply.
        updates.push({
          sessionUpdate: "codex_native_event",
          history: { threadId, turnId: turn.id, status: turn.status },
        });
      }
    }
  }
  return updates;
}

export function declineNative(method) {
  switch (method) {
    case "item/fileChange/requestApproval":
    case "item/commandExecution/requestApproval":
      return { decision: "decline" };
    case "item/permissions/requestApproval":
      return { permissions: {}, scope: "turn" };
    default:
      throw new Error("这个对话不支持所请求的操作");
  }
}

export function createTurnEvents({ threadId, cwd, emit, requestPermission }) {
  if (!id(threadId) || typeof cwd !== "string" || !isAbsolute(cwd)) {
    throw new Error("未能核对当前对话和工作目录");
  }
  let turnId;
  let finished = false;
  const items = new Map();
  const decisions = new Set();
  const messageText = new Map();
  const reasoningSeen = new Set();
  const owns = (params) =>
    !finished &&
    turnId !== undefined &&
    params?.threadId === threadId &&
    params.turnId === turnId;

  return {
    setTurnId(value) {
      if (
        finished ||
        !id(value) ||
        (turnId !== undefined && turnId !== value)
      ) {
        throw new Error("未能核对当前请求");
      }
      turnId = value;
    },

    notify(method, params, envelope) {
      if (!owns(params)) return;
      const forward = () =>
        emit({
          sessionUpdate: "codex_native_event",
          notification: envelope ?? { method, params },
        });
      if (
        method === "item/agentMessage/delta" ||
        method === "item/reasoning/summaryTextDelta"
      ) {
        const { itemId, delta } = params;
        const reasoning = method === "item/reasoning/summaryTextDelta";
        const observed = items.get(itemId);
        if (
          !id(itemId) ||
          typeof delta !== "string" ||
          !delta ||
          (observed &&
            (observed.complete ||
              observed.item.type !==
                (reasoning ? "reasoning" : "agentMessage")))
        )
          return;
        const key = `${turnId}:${itemId}`;
        if (reasoning) reasoningSeen.add(itemId);
        else messageText.set(itemId, (messageText.get(itemId) ?? "") + delta);
        emit(
          textMessage(
            reasoning ? "agent_thought_chunk" : "agent_message_chunk",
            key,
            delta,
          ),
        );
        return;
      }
      if (method !== "item/started" && method !== "item/completed") {
        forward();
        return;
      }
      const item = params.item;
      const tool =
        item?.type === "fileChange" || item?.type === "commandExecution";
      if (tool) forward();
      if (!id(item?.id)) return;
      const previous = items.get(item.id);
      const complete = method === "item/completed";
      if (previous?.complete) return;
      if (previous && (!complete || previous.item.type !== item.type)) {
        // An item ID with conflicting lifecycle frames cannot keep the
        // approval authority granted to its first observed frame.
        if (previous.item.type === "fileChange" || item.type === "fileChange") {
          decisions.add(item.id);
          items.delete(item.id);
        }
        return;
      }
      items.set(item.id, { item, complete });
      const key = `${turnId}:${item.id}`;
      if (tool) {
        emit({
          sessionUpdate:
            complete && previous ? "tool_call_update" : "tool_call",
          ...toolCall(item, key, cwd, complete),
        });
      } else if (
        complete &&
        item.type === "agentMessage" &&
        typeof item.text === "string"
      ) {
        const streamed = messageText.get(item.id) ?? "";
        // ACP v1 has append-only text updates. Do not duplicate a draft that
        // differs from the final message or invent a correction.
        if (
          item.text.startsWith(streamed) &&
          item.text.length > streamed.length
        ) {
          emit(
            textMessage(
              "agent_message_chunk",
              key,
              item.text.slice(streamed.length),
            ),
          );
        }
        messageText.delete(item.id);
      } else if (
        complete &&
        item.type === "reasoning" &&
        !reasoningSeen.has(item.id)
      ) {
        const summary = item.summary
          ?.filter((line) => typeof line === "string")
          .join("\n\n");
        if (summary) emit(textMessage("agent_thought_chunk", key, summary));
      } else if (
        !["userMessage", "agentMessage", "reasoning"].includes(item.type)
      ) {
        forward();
      }
      // The common composer already owns the submitted user message. Only
      // history replay sends it back to Farfold as a user_message_chunk.
    },

    async request(method, params) {
      const denied = declineNative(method);
      if (
        method !== "item/fileChange/requestApproval" ||
        !owns(params) ||
        params.grantRoot != null ||
        !id(params.itemId)
      )
        return denied;
      const record = items.get(params.itemId);
      if (
        !record ||
        record.item.type !== "fileChange" ||
        record.complete ||
        record.item.status !== "inProgress" ||
        decisions.has(params.itemId)
      )
        return denied;
      decisions.add(params.itemId);
      const paths = changedPaths(record.item, cwd);
      const stillPending = () =>
        owns(params) && items.get(params.itemId) === record;
      if (!(await canonicalPaths(cwd, paths)) || !stillPending()) return denied;
      let outcome;
      try {
        outcome = await requestPermission({
          toolCall: toolCall(
            record.item,
            `${turnId}:${params.itemId}`,
            cwd,
            false,
          ),
          options: approvalChoices,
        });
      } catch {
        return denied;
      }
      if (!stillPending()) return denied;
      if (outcome?.outcome === "cancelled") return { decision: "cancel" };
      if (
        outcome?.outcome !== "selected" ||
        outcome.optionId !== "allow_once" ||
        !(await canonicalPaths(cwd, paths)) ||
        !stillPending()
      )
        return denied;
      return { decision: "accept" };
    },

    finish() {
      finished = true;
      items.clear();
      decisions.clear();
      messageText.clear();
      reasoningSeen.clear();
    },
  };
}
