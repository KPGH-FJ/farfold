import { clearToolMedia } from "./session_tool_media";
// In-memory projection of ordered protocol events. No persistence or transport.
import { roundArtifactCount } from "./artifacts";
import { hasAsyncTasks, isKnownAsyncTaskUpdate } from "./async_tasks";
import { readElicitation } from "./elicitation";
import { INQUIRY } from "./elicitation_strings";
import {
  hasActiveCompaction,
  unconfirmedCompactionOutcome,
} from "./compaction_activity";
import {
  applyCompaction,
  loseCompactionObservation,
  maintenanceResult,
} from "./compaction";
import {
  completion,
  canContinueAfterCompletion,
  type CompletionEvent,
} from "./completion";
import { hasAgentReply, roundResult, type RoundResult } from "./round_result";
import { pauseQueue } from "./queue";
import { retirePromptSubmission } from "./prompt_admission";
import { forgetConfigurationPause } from "./configuration_pause";
import {
  connectionCloseReason,
  canReceiveConnectionTail,
} from "./connection_close";
import { STRINGS } from "./strings";
import { forgetSessionIdentity } from "./session_identity_types";
import { reportedTokens, reportedUsage } from "./session_usage";
import { forgetSessionCumulativeTokens } from "./session_usage_notification";
import {
  normalizeMessageAttachment,
  sameOfficialAttachment,
} from "./message_attachments";
import { streamTailItem } from "./session_streams";
import { appendMessageContentPart } from "./message_content_order";
import { retainReportedDetails } from "./reported_details";
import { historyForkHint } from "./history_fork_point";
import { selectablePermissionOption } from "./permission_options";
import type {
  Attachment,
  ConfigChoice,
  ConfigOptionView,
  ImageInputBlock,
  PermissionOption,
  PlanEntry,
  TerminalCommandPermission,
  ThreadItem,
  ThreadState,
  ToolCallView,
  ToolContent,
  ToolLocation,
} from "./session_types";

export function freshThreadState(
  key: string,
  agentId: string,
  cwd: string,
  nativeSessionId: string,
): ThreadState {
  return {
    key,
    agentId,
    cwd,
    nativeSessionId,
    title: null,
    items: [],
    running: false,
    activeToolCallIds: [],
    queued: [],
    pendingPermissions: [],
    identity: "draft",
    reconnecting: false,
    submitting: false,
    configuring: false,
    configError: null,
    workEnabled: true,
    queuePaused: null,
    uncertainPrompt: null,
    stopping: false,
    stopUnconfirmed: false,
    pendingElicitations: [],
    artifactPaneOpen: false,
    artifactPaneTarget: null,
    artifactPaneSelection: null,
    roundItemBase: 0,
    configOptions: [],
    permissionState: "ready",
    usage: null,
    sessionTokens: null,
    availableCommands: [],
    currentModeId: null,
    modesSeparate: false,
    modelDrift: false,
    configCheck: null,
    connectionLost: false,
    connectionOutcomeUnknown: false,
    historicalOutcomeUnknown: false,
    resumed: false,
    openError: null,
    historyUnavailable: null,
    unrecoverable: false,
    metaDirty: false,
  };
}

// ---------------------------------------------------------------------------
// Pure normalization (unit-tested)
// ---------------------------------------------------------------------------

let itemSeq = 0;
export const nextItemId = () => `it-${++itemSeq}`;

// Classification stays with the existing rendered item.
const draftAnnouncements = new WeakSet<ThreadItem>();
const observedMessages = new WeakSet<ThreadItem>();
type UserItem = Extract<ThreadItem, { kind: "user" }>;
type UserEcho = {
  messageId: string | undefined;
  textLength: number;
  attachmentCount: number | null;
};
const userEchoes = new WeakMap<UserItem, UserEcho>();

export function isDraftAnnouncement(item: ThreadItem): boolean {
  return draftAnnouncements.has(item);
}

export function wasObservedMessage(item: ThreadItem): boolean {
  return observedMessages.has(item);
}

export function retainObservedMessage(
  source: ThreadItem,
  item: ThreadItem,
): void {
  if (wasObservedMessage(source)) observedMessages.add(item);
}

function observeUserEcho(
  item: UserItem,
  messageId: string | undefined,
  part: string | Attachment,
): void {
  if (wasObservedMessage(item)) return;
  let echo = userEchoes.get(item);
  if (!echo || echo.messageId !== messageId) {
    echo = { messageId, textLength: 0, attachmentCount: 0 };
    userEchoes.set(item, echo);
  }
  if (typeof part === "string") {
    if (echo.textLength < item.text.length) {
      if (item.text.startsWith(part, echo.textLength))
        echo.textLength += part.length;
      else echo.textLength = item.text.startsWith(part) ? part.length : 0;
    }
  } else if (echo.attachmentCount !== null) {
    // A different order does not confirm the attachments in this rendered row.
    const expected = item.attachments[echo.attachmentCount];
    if (expected)
      echo.attachmentCount = sameOfficialAttachment(expected, part)
        ? echo.attachmentCount + 1
        : null;
  }
  if (
    echo.textLength === item.text.length &&
    echo.attachmentCount === item.attachments.length
  ) {
    observedMessages.add(item);
    userEchoes.delete(item);
  }
}

function isPrePromptText(
  s: ThreadState,
  update: unknown,
  envelope: unknown,
): boolean {
  const frame = envelope as Record<string, unknown> | null | undefined;
  const message = update as Record<string, unknown> | null;
  const content = message?.content as Record<string, unknown> | null;
  return (
    s.identity === "draft" &&
    !s.resumed &&
    !s.running &&
    !s.submitting &&
    !s.promptSubmission &&
    !s.historicalOutcomeUnknown &&
    !s.connectionOutcomeUnknown &&
    s.roundItemBase === 0 &&
    !!s.nativeSessionId &&
    frame?.sessionId === s.nativeSessionId &&
    frame.update === update &&
    Object.keys(frame).length === 2 &&
    message?.sessionUpdate === "agent_message_chunk" &&
    Object.keys(message).length === 2 &&
    content?.type === "text" &&
    typeof content.text === "string" &&
    Object.keys(content).length === 2
  );
}

function textOf(content: unknown, userMessage: boolean): string | null {
  if (!content || typeof content !== "object") return null;
  const block = content as Record<string, unknown>;
  if (block.type === "text" && typeof block.text === "string")
    return block.text;
  // Preserve a declared inline slash token in its original position. A plain
  // resource link, conflicting label or another URI remains an attachment.
  if (userMessage && block.type === "resource_link") {
    const meta = block._meta as Record<string, unknown> | null | undefined;
    if (
      meta?.displayAsPhrase === true &&
      meta.mentionType === "command" &&
      typeof meta.commandName === "string" &&
      /^[\p{L}\p{N}_][\p{L}\p{N}_:-]*$/u.test(meta.commandName) &&
      block.name === `/${meta.commandName}` &&
      meta.displayText === block.name &&
      block.uri === `command://${meta.commandName}`
    )
      return block.name as string;
  }
  return null;
}

function lastItem(s: ThreadState): ThreadItem | undefined {
  return s.items[s.items.length - 1];
}

/** Close any open-ended streaming flag (a different update arrived). */
export function sealStreams(s: ThreadState): void {
  for (const item of s.items) {
    if (
      (item.kind === "user" ||
        item.kind === "agent" ||
        item.kind === "thought") &&
      item.streaming
    ) {
      item.streaming = false;
    }
  }
}

function appendRaw(
  s: ThreadState,
  update: unknown,
  label?: string,
  streamNeutral = false,
): void {
  s.items.push({
    kind: "raw",
    id: nextItemId(),
    update,
    label,
    ...(streamNeutral ? { streamNeutral: true as const } : {}),
    time: Date.now(),
  });
}

export function pushRaw(s: ThreadState, update: unknown, label?: string): void {
  sealStreams(s);
  appendRaw(s, update, label);
}

type UpdateEnvelope = { update?: { sessionUpdate?: unknown } };

// Reserved host fields can make the transport wrap a session update as a
// notification. Inspect only that protocol slot, never arbitrary diagnostics.
function isThoughtNotification(value: unknown): boolean {
  const notice = value as { method?: unknown; params?: UpdateEnvelope } | null;
  return (
    notice?.method === "session/update" &&
    notice.params?.update?.sessionUpdate === "agent_thought_chunk"
  );
}

/** Failed projection keeps the exact envelope. Only the session event route
 * can identify its update, unlike arbitrary JSON in an opaque diagnostic. */
export function pushRawSessionEvent(s: ThreadState, event: unknown): void {
  const envelope = event as (UpdateEnvelope & { kind?: unknown }) | null;
  pushRaw(
    s,
    event,
    envelope?.update?.sessionUpdate === "agent_thought_chunk" ||
      (envelope?.kind === "notification" &&
        !Object.hasOwn(envelope, "update") &&
        isThoughtNotification(envelope))
      ? "agent_thought_chunk"
      : undefined,
  );
}

/** Out-of-band notifications are retained without declaring a message boundary. */
export function pushNotification(s: ThreadState, update: unknown): void {
  appendRaw(
    s,
    update,
    isThoughtNotification(update) ? "agent_thought_chunk" : "notification",
    true,
  );
}

/** An official history outcome never settles any live work. */
export function applyHistoricalReplyOutcome(
  s: ThreadState,
  event: unknown,
  preceding?: { id: string; kind: string },
): boolean {
  if (!event || typeof event !== "object" || Array.isArray(event)) return false;
  const marker = event as Record<string, unknown>;
  if (
    Object.keys(marker).length !== 4 ||
    (marker.kind !== "historicalReplyStopped" &&
      marker.kind !== "historicalReplyFailed") ||
    !s.nativeSessionId ||
    !s.connectionId ||
    marker.nativeSessionId !== s.nativeSessionId ||
    marker.connectionId !== s.connectionId ||
    typeof marker.userMessageId !== "string" ||
    !marker.userMessageId
  )
    return false;
  let userIndex = s.items.length - 1;
  while (userIndex >= 0 && s.items[userIndex].kind !== "user") userIndex--;
  const user = s.items[userIndex];
  if (user?.kind !== "user" || user.messageId !== marker.userMessageId)
    return false;
  const source = lastItem(s);
  const paired =
    preceding?.id === marker.userMessageId && preceding.kind === marker.kind;
  const failed = marker.kind === "historicalReplyFailed";
  if (failed && !paired) return false;
  const message = failed
    ? STRINGS.thread.historyReplyFailure
    : STRINGS.thread.stopped;
  if (
    paired &&
    source?.kind === "raw" &&
    source.streamNeutral &&
    source.label === "notification"
  )
    source.label = marker.kind;
  if (
    s.items
      .slice(userIndex + 1)
      .some((item) => item.kind === "notice" && item.message === message)
  )
    return true;
  sealStreams(s);
  s.items.push({
    kind: "notice",
    id: nextItemId(),
    message,
    time: Date.now(),
  });
  return true;
}

type MessageSource = "announcement" | "observed";

function appendStreamText(
  s: ThreadState,
  kind: "user" | "agent" | "thought",
  content: unknown,
  declaredMessageId?: unknown,
  source?: MessageSource,
): void {
  const observed = source === "observed";
  const messageId =
    typeof declaredMessageId === "string" ? declaredMessageId : undefined;
  const tail = streamTailItem(s.items);
  const last = lastItem(s);
  // The current optimistic user message has not yet been assigned an Agent
  // ID. Historical text similarity alone cannot identify an echo when the
  // Agent has supplied an explicit, different message boundary.
  const optimisticEcho =
    kind === "user" &&
    last?.kind === "user" &&
    !last.streaming &&
    s.running &&
    s.roundItemBase === s.items.length &&
    (last.messageId === undefined || last.messageId === messageId);
  const sameMessage =
    tail?.kind === kind &&
    (messageId === undefined || tail.messageId === messageId) &&
    (tail.kind === "thought"
      ? !("content" in tail)
      : wasObservedMessage(tail) === observed) &&
    (tail.streaming || (messageId !== undefined && !optimisticEcho));
  const text = textOf(content, kind === "user");
  if (text === null) {
    if (kind === "thought") {
      // Retain the block and its own reported fields in protocol order. A
      // generic raw fallback would expose both through technical details.
      sealStreams(s);
      s.items.push({
        kind,
        id: nextItemId(),
        ...(messageId === undefined ? {} : { messageId }),
        content,
        text: "",
        streaming: false,
        time: Date.now(),
      });
      return;
    }
    const attachment = normalizeMessageAttachment(content);
    if (attachment) {
      if (sameMessage && (tail.kind === "user" || tail.kind === "agent")) {
        draftAnnouncements.delete(tail);
        const start = tail.attachments?.length ?? 0;
        tail.attachments = [...(tail.attachments ?? []), attachment];
        if (tail.kind === "agent")
          tail.contentOrder = appendMessageContentPart(tail.contentOrder, {
            kind: "attachments",
            start,
            end: start + 1,
          });
        tail.streaming = true;
        return;
      }
      if (kind === "user" && last?.kind === "user") {
        // Exact echoed attachments can refer to our already-visible optimistic
        // message. Never infer identity from a filename or media type alone.
        const duplicate =
          !last.streaming &&
          (messageId === undefined || optimisticEcho) &&
          (wasObservedMessage(last) === observed || optimisticEcho) &&
          last.attachments?.some((existing) =>
            sameOfficialAttachment(existing, attachment),
          );
        if (duplicate) {
          if (messageId !== undefined) last.messageId = messageId;
          if (observed && optimisticEcho)
            observeUserEcho(last, messageId, attachment);
          return;
        }
      }
      sealStreams(s);
      const item: ThreadItem = {
        kind,
        id: nextItemId(),
        ...(messageId === undefined ? {} : { messageId }),
        text: "",
        attachments: [attachment],
        ...(kind === "agent"
          ? {
              contentOrder: [
                { kind: "attachments" as const, start: 0, end: 1 },
              ],
            }
          : {}),
        streaming: true,
        time: Date.now(),
      };
      s.items.push(item);
      if (observed) observedMessages.add(item);
      return;
    }
    pushRaw(s, content ?? {});
    return;
  }
  if (sameMessage) {
    if (source !== "announcement") draftAnnouncements.delete(tail);
    if (tail.kind === "agent")
      tail.contentOrder = appendMessageContentPart(tail.contentOrder, {
        kind: "text",
        start: tail.text.length,
        end: tail.text.length + text.length,
      });
    tail.text += text;
    tail.streaming = true;
    return;
  }
  // Echo de-dup: a live agent may replay the user's message we already
  // rendered optimistically; skip chunks fully contained in it.
  if (
    kind === "user" &&
    last &&
    last.kind === "user" &&
    (messageId === undefined || optimisticEcho) &&
    (wasObservedMessage(last) === observed || optimisticEcho) &&
    last.text.includes(text)
  ) {
    if (messageId !== undefined) last.messageId = messageId;
    if (observed && optimisticEcho) observeUserEcho(last, messageId, text);
    return;
  }
  if (kind !== "user" || messageId !== undefined) sealStreams(s);
  const item: ThreadItem = {
    kind,
    id: nextItemId(),
    ...(messageId === undefined ? {} : { messageId }),
    text,
    ...(kind === "agent"
      ? {
          contentOrder: text
            ? [{ kind: "text" as const, start: 0, end: text.length }]
            : [],
        }
      : {}),
    streaming: true,
    time: Date.now(),
    ...(kind === "user" ? { attachments: [] } : {}),
  } as ThreadItem;
  s.items.push(item);
  if (source === "announcement") draftAnnouncements.add(item);
  if (observed) observedMessages.add(item);
}

function normalizeLocations(raw: unknown): ToolLocation[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((loc) => typeof loc?.path === "string")
    .map((loc) => ({
      path: (loc as { path: string }).path,
      line:
        typeof (loc as { line?: unknown })?.line === "number"
          ? ((loc as { line: number }).line ?? undefined)
          : undefined,
    }))
    .filter((loc) => loc.path.length > 0);
}

function normalizeToolContent(raw: unknown): ToolContent {
  const c = raw as Record<string, unknown> | null;
  switch (c?.type) {
    case "diff":
      if (typeof c.path !== "string") return { type: "raw", value: raw };
      return {
        type: "diff",
        path: c.path,
        oldText: typeof c.oldText === "string" ? c.oldText : null,
        newText: String(c.newText ?? ""),
      };
    case "terminal":
      return { type: "terminal", terminalId: String(c.terminalId ?? "") };
    case "content": {
      const inner = c.content as Record<string, unknown> | null;
      if (inner?.type === "text" && typeof inner.text === "string") {
        return { type: "text", text: inner.text };
      }
      const attachment = normalizeMessageAttachment(inner);
      if (attachment?.kind === "resource_link" && attachment.uri) {
        return {
          type: "link",
          name: attachment.name,
          uri: attachment.uri,
        };
      }
      if (attachment) return { type: "attachment", attachment };
      return { type: "raw", value: inner };
    }
    default:
      return { type: "raw", value: raw };
  }
}

function normalizeToolContents(raw: unknown): ToolContent[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeToolContent);
}

function findToolItem(s: ThreadState, toolCallId: string): number {
  return s.items.findIndex(
    (item) => item.kind === "tool" && item.call.toolCallId === toolCallId,
  );
}

function permissionToolTitle(s: ThreadState, toolCallId: string) {
  for (let i = s.pendingPermissions.length - 1; i >= 0; i--) {
    const permission = s.pendingPermissions[i];
    if (permission.toolCallId === toolCallId) return permission.title;
  }
  for (let i = s.items.length - 1; i >= s.roundItemBase; i--) {
    const item = s.items[i];
    if (item.kind === "decision" && item.toolTitle?.toolCallId === toolCallId)
      return item.toolTitle.title;
  }
}

function typedToolUpdate(update: Record<string, unknown>): update is Record<
  string,
  unknown
> & {
  toolCallId: string;
  status?: string | null;
} {
  return (
    typeof update.toolCallId === "string" &&
    update.toolCallId.length > 0 &&
    (update.status == null || typeof update.status === "string")
  );
}

export function withdrawReportedPermissionInput(
  s: ThreadState,
  toolCallId: unknown,
): void {
  if (typeof toolCallId !== "string" || !toolCallId) return;
  for (const pending of s.pendingPermissions) {
    if (
      pending.toolCallId !== toolCallId ||
      pending.reportedToolInput === undefined
    )
      continue;
    delete pending.reportedToolInput;
    // The queued remembered choice checks this exact decision identity again
    // before submission. The user reviewed an input that is no longer current.
    if (pending.status === "pending" && pending.decision?.undoable)
      pending.decision = null;
  }
}

function upsertToolCall(
  s: ThreadState,
  update: Record<string, unknown>,
): ToolCallView | undefined {
  if (!typedToolUpdate(update)) {
    pushRaw(s, update);
    return;
  }
  const { toolCallId, status } = update;
  sealStreams(s);
  const index = findToolItem(s, toolCallId);
  // Keep the title for a sparse update that follows its approval. The
  // tool update supplies execution state, category and results.
  const permTitle =
    index < 0 && update.sessionUpdate === "tool_call_update"
      ? permissionToolTitle(s, toolCallId)
      : undefined;
  const call: ToolCallView =
    index >= 0
      ? (s.items[index] as { kind: "tool"; call: ToolCallView }).call
      : {
          toolCallId,
          title: permTitle ?? "",
          kind: "other",
          status: "pending",
          locations: [],
          content: [],
          startedAt:
            update.status === "completed" || update.status === "failed"
              ? 0
              : Date.now(),
        };
  // A fresh tool or an actual status transition supersedes the display outcome.
  const newCall = update.sessionUpdate === "tool_call";
  const statusChanged = typeof status === "string" && status !== call.status;
  if (newCall || statusChanged) delete call.historyOutcome;
  const replacesOutput =
    newCall || (update.rawOutput !== undefined && update.rawOutput !== null);
  if (replacesOutput) clearToolMedia(call);
  // A later ordinary tool update cannot prove a background process exited.
  if (
    newCall ||
    (call.resultUnconfirmed !== "background" &&
      (replacesOutput || statusChanged))
  )
    delete call.resultUnconfirmed;
  if (update.title !== undefined && update.title !== null) {
    call.title = String(update.title);
  }
  if (update.name !== undefined && update.name !== null) {
    call.name = String(update.name);
  }
  if (update.kind !== undefined && update.kind !== null) {
    call.kind = String(update.kind);
  }
  if (typeof status === "string") call.status = status;
  // ACP v1 nullable optional fields treat null like omission. Explicit []
  // still replaces a collection; v2's null-clearing rule does not apply here.
  if (update.locations !== undefined && update.locations !== null) {
    call.locations = normalizeLocations(update.locations);
  }
  if (update.content !== undefined && update.content !== null) {
    call.content = normalizeToolContents(update.content);
  }
  if (update.rawInput !== undefined && update.rawInput !== null) {
    delete call.fileInputFields;
    call.rawInput = update.rawInput;
  }
  if (update.rawOutput !== undefined && update.rawOutput !== null)
    call.rawOutput = update.rawOutput;
  if (
    (call.status === "completed" || call.status === "failed") &&
    call.startedAt > 0 &&
    call.endedAt === undefined
  ) {
    call.endedAt = Date.now();
  }
  if (index < 0) {
    s.items.push({ kind: "tool", id: nextItemId(), call });
  }
  return call;
}

function normalizePlanEntries(raw: unknown): PlanEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => ({
    content: String((e as { content?: unknown })?.content ?? ""),
    priority: String((e as { priority?: unknown })?.priority ?? "medium"),
    status: String((e as { status?: unknown })?.status ?? "pending"),
  }));
}

function flattenChoices(raw: unknown): ConfigChoice[] {
  if (!Array.isArray(raw)) return [];
  const out: ConfigChoice[] = [];
  for (const entry of raw as Record<string, unknown>[]) {
    if (entry && typeof entry === "object" && Array.isArray(entry.options)) {
      // Grouped select: {group, name, options:[{value,name}]}
      for (const opt of entry.options as Record<string, unknown>[]) {
        out.push({
          value: String(opt?.value ?? ""),
          name: String(opt?.name ?? opt?.value ?? ""),
          group: String(entry.name ?? entry.group ?? ""),
          description:
            typeof opt?.description === "string" ? opt.description : undefined,
        });
      }
    } else if (entry && typeof entry === "object") {
      out.push({
        value: String(entry.value ?? ""),
        name: String(entry.name ?? entry.value ?? ""),
        description:
          typeof entry.description === "string" ? entry.description : undefined,
      });
    }
  }
  return out;
}

function knownConfigFields(
  value: unknown,
  fields: readonly string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => fields.includes(key))
  );
}

function optionalConfigLabel(value: unknown): boolean {
  return value == null || typeof value === "string";
}

function knownConfigChoice(value: unknown): boolean {
  return (
    knownConfigFields(value, ["value", "name", "description"]) &&
    typeof value.value === "string" &&
    typeof value.name === "string" &&
    optionalConfigLabel(value.description)
  );
}

function knownConfigGroup(value: unknown): boolean {
  return (
    knownConfigFields(value, ["group", "name", "options"]) &&
    typeof value.group === "string" &&
    typeof value.name === "string" &&
    Array.isArray(value.options) &&
    value.options.every(knownConfigChoice)
  );
}

function declaredImageInputBlock(
  option: Record<string, unknown>,
): ImageInputBlock | undefined {
  const meta = option._meta;
  if (
    option.category !== "model" ||
    option.type !== "select" ||
    !knownConfigFields(meta, ["farfoldImageInputBlocked"])
  )
    return;
  const reason = meta.farfoldImageInputBlocked;
  if (reason === "model_text_only" || reason === "settings_blocked")
    return reason;
}

/** Recognition only: raw updates never confirm or save configuration choices. */
export function isKnownConfigUpdate(update: unknown): boolean {
  if (
    !knownConfigFields(update, ["sessionUpdate", "configOptions"]) ||
    update.sessionUpdate !== "config_option_update" ||
    !Array.isArray(update.configOptions)
  )
    return false;
  return update.configOptions.every((option) => {
    if (
      !knownConfigFields(option, [
        "id",
        "name",
        "description",
        "category",
        "type",
        "currentValue",
        "options",
        "_meta",
      ]) ||
      (Object.hasOwn(option, "_meta") && !declaredImageInputBlock(option)) ||
      typeof option.id !== "string" ||
      typeof option.name !== "string" ||
      !optionalConfigLabel(option.description) ||
      !optionalConfigLabel(option.category)
    )
      return false;
    if (option.type === "boolean")
      return (
        typeof option.currentValue === "boolean" &&
        !Object.hasOwn(option, "options")
      );
    return (
      option.type === "select" &&
      typeof option.currentValue === "string" &&
      Array.isArray(option.options) &&
      (option.options.every(knownConfigChoice) ||
        option.options.every(knownConfigGroup))
    );
  });
}

export function normalizeConfigOptions(raw: unknown): ConfigOptionView[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((o) => o as Record<string, unknown>)
    .filter((o) => o && typeof o === "object" && o.id !== undefined)
    .map((o) => {
      const imageInputBlocked = declaredImageInputBlock(o);
      return {
        id: String(o.id),
        name: String(o.name ?? o.id),
        description:
          typeof o.description === "string" ? o.description : undefined,
        category: typeof o.category === "string" ? o.category : undefined,
        type: typeof o.type === "string" ? o.type : "unknown",
        currentValue: o.currentValue,
        options: flattenChoices(o.options),
        ...(imageInputBlocked ? { imageInputBlocked } : {}),
      };
    });
}

/** The config option that picks the model, when the agent exposes one. */
export function modelConfigOption(
  options: ConfigOptionView[],
): ConfigOptionView | null {
  const declared = options.filter((option) => option.category === "model");
  if (declared.length === 1) return declared[0]!;
  if (declared.length > 1) {
    // A category can contain both the provider and the concrete model. Preserve
    // every option; choose the main model control only when it is unambiguous.
    const byId = declared.filter(
      (option) => option.id.toLowerCase() === "model",
    );
    if (byId.length) return byId.length === 1 ? byId[0]! : null;
    const byName = declared.filter(
      (option) => option.name.toLowerCase() === "model",
    );
    return byName.length === 1 ? byName[0]! : null;
  }
  return (
    options.find(
      (o) => o.type === "select" && /model/i.test(`${o.id} ${o.name}`),
    ) ?? null
  );
}

/** A deny-only capability of the current model in the original conversation. */
export function currentModelImageInputBlock(
  thread: ThreadState | null,
): ImageInputBlock | null {
  if (
    !thread ||
    thread.openError ||
    thread.connectionLost ||
    thread.reconnecting ||
    thread.configuring ||
    thread.configError ||
    thread.modelDrift ||
    (thread.configCheck && thread.configCheck.status !== "ready")
  )
    return null;
  const model = modelConfigOption(thread.configOptions);
  if (
    model?.category !== "model" ||
    model.type !== "select" ||
    typeof model.currentValue !== "string" ||
    !model.options.some(({ value }) => value === model.currentValue)
  )
    return null;
  const checkedModel = storedModelValue(thread.configCheck?.current, model.id);
  if (checkedModel !== null && model.currentValue !== checkedModel) return null;
  return model.imageInputBlocked ?? null;
}

/** Only a legacy-only declaration may produce the older mode control. */
export function synthesizeModeOption(
  modes: unknown,
  modern = false,
): ConfigOptionView | null {
  if (modern) return null;
  const m = modes as Record<string, unknown> | null;
  const list = m?.availableModes;
  if (!Array.isArray(list) || list.length === 0) return null;
  return {
    id: "mode",
    name: STRINGS.options.modeName,
    category: "mode",
    type: "select",
    currentValue: typeof m?.currentModeId === "string" ? m.currentModeId : null,
    options: list
      .map((mode) => mode as Record<string, unknown>)
      .filter((mode) => typeof mode?.id === "string")
      .map((mode) => ({
        value: String(mode.id),
        name: String(mode.name ?? mode.id),
      })),
  };
}

/** The model option's current value as a plain string (stored on the
 *  index row at creation, compared on resume to flag drift). */
export function modelValueOf(option: ConfigOptionView | null): string | null {
  if (!option) return null;
  const raw = option.currentValue;
  const value =
    typeof raw === "object" && raw !== null
      ? (raw as { value?: unknown }).value
      : raw;
  return value == null ? null : String(value);
}

/** Read the requested model ID from current or legacy index metadata. */
export function storedModelValue(
  stored: unknown,
  optionId: string | null,
): string | null {
  if (!optionId || !stored || typeof stored !== "object") return null;
  const record = stored as Record<string, unknown>;
  if (record._farfoldConfig === 2) {
    if (!Array.isArray(record.choices)) return null;
    const matches = record.choices.filter(
      (choice) =>
        choice && typeof choice === "object" && choice.id === optionId,
    );
    if (matches.length !== 1) return null;
    const choice = matches[0];
    return choice.category === "model" &&
      choice.type === "select" &&
      typeof choice.value === "string"
      ? choice.value
      : null;
  }
  if (record._farfoldConfig === 1) {
    const model = record.model as { id?: unknown; value?: unknown } | null;
    return model?.id === optionId && typeof model.value === "string"
      ? model.value
      : null;
  }
  const value = record[optionId];
  return value == null ? null : String(value);
}

export function configValueLabel(option: ConfigOptionView | null): string {
  if (!option) return "";
  if (typeof option.currentValue === "boolean")
    return option.currentValue
      ? STRINGS.options.enabled
      : STRINGS.options.disabled;
  const current =
    typeof option.currentValue === "string"
      ? option.currentValue
      : ((option.currentValue as { value?: unknown })?.value ?? null);
  const hit = option.options.find((o) => o.value === current);
  return hit?.name ?? (current != null ? String(current) : "");
}

function diffCountInItems(items: ThreadItem[]): number {
  let count = 0;
  for (const item of items) {
    if (item.kind !== "tool") continue;
    for (const c of item.call.content) {
      if (c.type === "diff") count += 1;
    }
  }
  return count;
}

/** Apply one raw `update` object onto the thread state (in place). */
export function applyUpdate(
  s: ThreadState,
  update: unknown,
  envelope?: unknown,
): ToolCallView | undefined {
  const u = update as Record<string, unknown> | null;
  if (
    (u?.sessionUpdate === "tool_call" ||
      u?.sessionUpdate === "tool_call_update") &&
    !typedToolUpdate(u)
  ) {
    // Keep the original envelope, without assigning any of it to another tool.
    pushRaw(s, envelope ?? update);
    return;
  }
  let projectedTool: ToolCallView | undefined;
  if (isKnownAsyncTaskUpdate(s, update, envelope))
    pushRaw(s, update, "asyncTaskUpdate");
  else {
    const point = historyForkHint(s, update, envelope);
    const frame = envelope as { sessionId?: unknown; update?: unknown } | null;
    const owned =
      Boolean(s.nativeSessionId) &&
      frame?.sessionId === s.nativeSessionId &&
      frame.update === update;
    projectedTool = applyUpdateContent(
      s,
      point ? { ...u, messageId: point.messageId } : update,
      isPrePromptText(s, update, envelope)
        ? "announcement"
        : owned
          ? "observed"
          : undefined,
    );
    const last = lastItem(s);
    if (
      point &&
      last &&
      (last.kind === "user" || last.kind === "agent") &&
      last.messageId === point.messageId
    )
      last.historyForkPoint = point;
  }
  retainReportedDetails(s, update, envelope, projectedTool);
  return projectedTool;
}

function applyUpdateContent(
  s: ThreadState,
  update: unknown,
  source?: MessageSource,
): ToolCallView | undefined {
  const u = update as Record<string, unknown> | null;
  const kind = u?.sessionUpdate;
  switch (kind) {
    case "compaction_update":
    case "compaction_summary_chunk":
      if (!applyCompaction(s.items, u!, nextItemId)) pushRaw(s, update);
      return;
    case "user_message_chunk":
      appendStreamText(s, "user", u?.content, u?.messageId, source);
      return;
    case "agent_message_chunk":
      appendStreamText(s, "agent", u?.content, u?.messageId, source);
      return;
    case "agent_thought_chunk":
      appendStreamText(s, "thought", u?.content, u?.messageId);
      return;
    case "tool_call":
    case "tool_call_update": {
      const tool = u!;
      if (
        s.pendingPermissions.length > 0 &&
        (kind === "tool_call" ||
          Object.entries(tool).some(([key, value]) => {
            switch (key) {
              case "sessionUpdate":
              case "toolCallId":
                return false;
              case "title":
              case "name":
              case "kind":
              case "status":
              case "rawInput":
              case "rawOutput":
              case "locations":
              case "content":
                return value != null;
              default:
                return true;
            }
          }))
      ) {
        // A later change cannot describe the previous approval. Keep the
        // exact request untouched and withdraw the earlier step's detail.
        withdrawReportedPermissionInput(s, tool.toolCallId);
      }
      return upsertToolCall(s, tool);
    }
    case "plan": {
      sealStreams(s);
      const entries = normalizePlanEntries(u?.entries);
      const last = lastItem(s);
      if (last && last.kind === "plan") {
        last.entries = entries;
        last.time = Date.now();
      } else {
        s.items.push({
          kind: "plan",
          id: nextItemId(),
          entries,
          time: Date.now(),
        });
      }
      return;
    }
    case "available_commands_update":
      s.availableCommands = Array.isArray(u?.availableCommands)
        ? (u!.availableCommands as Record<string, unknown>[]).map((c) => {
            const input = c?.input as { hint?: unknown } | null;
            return {
              name: String(c?.name ?? ""),
              description:
                typeof c?.description === "string" ? c.description : undefined,
              ...(input &&
              !Array.isArray(input) &&
              typeof input.hint === "string" &&
              input.hint.trim()
                ? { input: { hint: input.hint } }
                : {}),
            };
          })
        : [];
      return;
    case "usage_update":
      s.usage = reportedUsage(u);
      return;
    case "config_option_update":
      replaceConfigOptions(s, normalizeConfigOptions(u?.configOptions));
      return;
    case "current_mode_update":
      if (!s.modesSeparate) return;
      forgetSessionIdentity(s);
      s.currentModeId = String(u?.currentModeId ?? "");
      for (const option of s.configOptions) {
        if (option.category === "mode") option.currentValue = s.currentModeId;
      }
      return;
    case "session_info_update": {
      const title = u?.title;
      // Agent metadata may fill an unnamed conversation, but cannot replace
      // a Farfold title (including a user rename replayed after cold restore).
      if (
        !s.title?.trim() &&
        typeof title === "string" &&
        title !== s.draftTitlePlaceholder &&
        title.trim()
      ) {
        s.title = title;
        s.metaDirty = true;
      }
      return;
    }
    default:
      // Unknown sessionUpdate kinds (including extension/_meta payloads)
      // are kept, not dropped: render as a collapsed raw block.
      pushRaw(s, update);
      return;
  }
}

/** A complete modern declaration supersedes the older modes surface. */
export function replaceConfigOptions(
  s: ThreadState,
  options: ConfigOptionView[],
  modern = true,
) {
  forgetSessionIdentity(s);
  const separateMode =
    s.modesSeparate && !modern
      ? s.configOptions.find((option) => option.id === "mode")
      : undefined;
  const declaresMode = options.some(
    (option) => option.id === "mode" || option.category === "mode",
  );
  s.configOptions =
    separateMode && !declaresMode ? [...options, separateMode] : options;
  if (modern || declaresMode) s.modesSeparate = false;
}

/** `{kind:"turnEnd"}` — settle the round and report whether a queued
 *  prompt should be flushed next. */
export function applyTurnEnd(
  s: ThreadState,
  event: CompletionEvent,
): RoundResult {
  s.sessionTokens = reportedTokens(event.usage);
  if (s.sessionTokens) forgetSessionCumulativeTokens(s);
  s.running = false;
  s.stopping = false;
  s.stopUnconfirmed = false;
  s.connectionOutcomeUnknown = unconfirmedCompactionOutcome(s);
  if (event.resultUnconfirmed) s.historicalOutcomeUnknown = true;
  clearPendingRequests(s);
  sealStreams(s);
  const { status, error } = completion(event);
  const round = s.items.slice(s.roundItemBase);
  const replyReceived = !event.resultUnconfirmed && hasAgentReply(round);
  const compactions = round.flatMap((item) =>
    item.kind === "compaction" ? [item] : [],
  );
  const maintenance = maintenanceResult(compactions);
  const result = roundResult(
    replyReceived,
    round.flatMap((item) => (item.kind === "tool" ? [item.call] : [])),
    s.activeToolCallIds,
    canReceiveConnectionTail(s),
    compactions,
  );
  if (
    !canContinueAfterCompletion(status, result) ||
    (maintenance && maintenance !== "maintenance")
  )
    pauseQueue(
      s,
      status === "unknown" || maintenance === "maintenance_unknown"
        ? "uncertain"
        : status === "done"
          ? maintenance === "maintenance_failed"
            ? "failed"
            : result === "pending" ||
                result === "background_unknown" ||
                maintenance
              ? "stopped"
              : "no_result"
          : status,
    );
  appendSettledRound(s, {
    kind: "settled",
    id: nextItemId(),
    status,
    stopReason: event.stopReason,
    error,
    ...(event.failedWorkCloseAvailable && { failedWorkCloseAvailable: true }),
    diffCount: diffCountInItems(s.items.slice(s.roundItemBase)),
    artifactCount: roundArtifactCount(s),
    artifactToolItemIds: roundToolItemIds(s),
    compactionItemIds: round.flatMap((item) =>
      item.kind === "compaction" ? [item.id] : [],
    ),
    replyReceived,
    time: Date.now(),
  });
  return result;
}

/** `{kind:"connectionLost"}` — honest unknown outcome, never "done". */
export function applyConnectionLost(s: ThreadState, reason?: unknown): void {
  retirePromptSubmission(s);
  forgetSessionIdentity(s);
  loseCompactionObservation(s.items);
  forgetConfigurationPause(s);
  s.connectionOutcomeUnknown = Boolean(
    s.connectionOutcomeUnknown ||
    s.running ||
    s.stopping ||
    s.stopUnconfirmed ||
    s.activeToolCallIds.length > 0 ||
    hasActiveCompaction(s) ||
    hasAsyncTasks(s) ||
    s.uncertainPrompt ||
    s.pendingPermissions.length ||
    s.pendingElicitations.length ||
    s.browserReadRequestId,
  );
  delete s.drainingProcessExitConnectionId;
  s.connectionLost = true;
  s.browserReadRequestId = null;
  s.connectionCloseReason = connectionCloseReason(reason);
  s.stopping = false;
  s.stopUnconfirmed = false;
  clearPendingRequests(s);
  sealStreams(s);
  if (s.running) {
    s.running = false;
    appendSettledRound(s, {
      kind: "settled",
      id: nextItemId(),
      status: "unknown",
      diffCount: diffCountInItems(s.items.slice(s.roundItemBase)),
      artifactCount: roundArtifactCount(s),
      artifactToolItemIds: roundToolItemIds(s),
      time: Date.now(),
    });
  }
}

function appendSettledRound(
  thread: ThreadState,
  item: Extract<ThreadItem, { kind: "settled" }>,
): void {
  const stop = thread.ownedTerminalStop;
  if (stop && stop.connectionId === thread.connectionId && !stop.settledId) {
    stop.settledId = item.id;
    if (stop.terminalIds.size)
      item.ownedTerminalExitCount = stop.terminalIds.size;
  }
  thread.items.push(item);
}

function roundToolItemIds(s: ThreadState): string[] {
  return s.items
    .slice(s.roundItemBase)
    .filter((item) => item.kind === "tool")
    .map((item) => item.id);
}

function readTerminalCommand(value: unknown): TerminalCommandPermission | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const { program, args, cwd } = value as Record<string, unknown>;
  if (
    Object.keys(value).length !== 3 ||
    typeof program !== "string" ||
    program.length === 0 ||
    program.includes("\0") ||
    typeof cwd !== "string" ||
    cwd.length === 0 ||
    cwd.includes("\0") ||
    !Array.isArray(args)
  ) {
    return null;
  }
  const argv: unknown[] = [...args];
  if (
    !argv.every(
      (arg): arg is string => typeof arg === "string" && !arg.includes("\0"),
    )
  )
    return null;
  return { program, args: argv, cwd };
}

export function applyPermissionRequest(
  s: ThreadState,
  event: {
    requestId: string;
    toolCall: unknown;
    options: unknown;
    request?: unknown;
    reportedToolInput?: unknown;
    terminalCommand?: unknown;
  },
): void {
  const terminalCommand =
    event.terminalCommand === undefined
      ? undefined
      : readTerminalCommand(event.terminalCommand);
  const toolCall =
    terminalCommand === undefined
      ? (event.toolCall as Record<string, unknown> | null)
      : null;
  if (toolCall && typeof toolCall === "object" && typedToolUpdate(toolCall))
    sealStreams(s);
  let options: PermissionOption[] = Array.isArray(event.options)
    ? (event.options as Record<string, unknown>[]).map((o) => ({
        optionId: typeof o?.optionId === "string" ? o.optionId : "",
        ...(typeof o?.optionId === "string" ? {} : { invalidId: true }),
        name: String(o?.name ?? o?.optionId ?? ""),
        kind: String(o?.kind ?? ""),
      }))
    : [];
  if (terminalCommand !== undefined) {
    const singleUse = options.filter(
      (option) =>
        option.optionId.trim().length > 0 &&
        (option.kind === "allow_once" || option.kind === "reject_once") &&
        selectablePermissionOption(options, option),
    );
    const rejection = singleUse.filter(
      (option) => option.kind === "reject_once",
    );
    options =
      terminalCommand &&
      options.length === 2 &&
      singleUse.length === 2 &&
      rejection.length === 1
        ? singleUse
        : rejection;
    options = options.map((option) => ({
      ...option,
      name:
        option.kind === "allow_once"
          ? STRINGS.thread.permissionCommand
          : STRINGS.thread.reject,
    }));
  }
  const locations = normalizeLocations(toolCall?.locations);
  if (s.pendingPermissions.some((p) => p.requestId === event.requestId)) return;
  withdrawReportedPermissionInput(s, toolCall?.toolCallId);
  s.pendingPermissions = [
    ...s.pendingPermissions,
    {
      requestId: event.requestId,
      status: "pending",
      error: null,
      ...(terminalCommand === undefined ? {} : { terminalCommand }),
      toolCallId:
        typeof toolCall?.toolCallId === "string" ? toolCall.toolCallId : null,
      toolCallSnapshot:
        toolCall && typeof toolCall === "object" && !Array.isArray(toolCall)
          ? structuredClone(toolCall)
          : null,
      requestSnapshot:
        terminalCommand === undefined
          ? structuredClone(event.request)
          : undefined,
      ...(typeof toolCall?.toolCallId === "string" &&
      toolCall.toolCallId &&
      toolCall.rawInput == null &&
      event.reportedToolInput != null
        ? { reportedToolInput: structuredClone(event.reportedToolInput) }
        : {}),
      title: String(toolCall?.title ?? ""),
      kind: String(toolCall?.kind ?? "other"),
      locations,
      options,
      decision: null,
    },
  ];
}

export function applyElicitation(
  s: ThreadState,
  event: Record<string, unknown>,
): void {
  const requestId = String(event.requestId ?? "");
  if (
    !requestId ||
    s.pendingElicitations.some((p) => p.requestId === requestId)
  )
    return;
  const request = readElicitation(event);
  if (request) s.pendingElicitations = [...s.pendingElicitations, request];
}

export function completeElicitation(
  s: ThreadState,
  event: Record<string, unknown>,
): void {
  const id = String(event.requestId ?? "");
  if (
    !s.pendingElicitations.some((p) => p.requestId === id && p.mode === "url")
  )
    return;
  removePendingRequest(s, id);
  s.items.push({
    kind: "notice",
    id: nextItemId(),
    message: INQUIRY.complete,
    time: Date.now(),
  });
}

export function clearPendingRequests(s: ThreadState): void {
  s.pendingPermissions = [];
  s.pendingElicitations = [];
}

export function removePendingRequest(s: ThreadState, requestId: string): void {
  s.pendingPermissions = s.pendingPermissions.filter(
    (p) => p.requestId !== requestId,
  );
  s.pendingElicitations = s.pendingElicitations.filter(
    (p) => p.requestId !== requestId,
  );
}

export function expirePendingRequest(s: ThreadState, requestId: string): void {
  if (
    ![...s.pendingPermissions, ...s.pendingElicitations].some(
      (p) => p.requestId === requestId,
    )
  )
    return;
  removePendingRequest(s, requestId);
  s.items.push({
    kind: "notice",
    id: nextItemId(),
    message: STRINGS.repair.interactionExpired,
    time: Date.now(),
  });
}
