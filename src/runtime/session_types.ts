import type { LocalAudio } from "./audio_input";
import { hasActiveFork } from "./session_fork_activity";
import { unfinishedStoppedToolCallIds } from "./stopped_tool_results";
/**
 * Normalized thread view-model types (extracted from `sessions.ts` to keep
 * it under the file-size cap; `sessions.ts` re-exports this module).
 */
import type { CommandEntry } from "./commands";
import type { ReportedDetailsOwner } from "./reported_details";
import { hasAsyncTasks, type AsyncTasksState } from "./async_tasks";
import type { LocalDocumentText } from "./document_input_types";
import {
  hasActiveCompaction,
  type CompactionActivityState,
} from "./compaction_activity";

/** The saved conversation index row. */
export interface IndexRow {
  id: string;
  agentId: string;
  cwd: string;
  nativeSessionId: string | null;
  title: string | null;
  configOptions: unknown | null;
  configurationUnavailable?: true;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

/** External conversation shape accepted by the sidebar grouping helper. */
export interface AgentOnlyRow {
  key: string;
  agentId: string;
  cwd: string;
  nativeSessionId: string;
  title: string | null;
  updatedAt: number;
}

export interface ThreadsSnapshot {
  version: number;
  threads: Map<string, ThreadState>;
  index: IndexRow[];
  indexReady: boolean;
  /** `settings.autoArchiveDays` (0 = off). */
  autoArchiveDays: number;
}

/** Content blocks accepted by `session_prompt`. */
export type PromptBlock =
  | { type: "text"; text: string }
  | {
      type: "audio";
      data: string;
      mimeType: string;
      uri?: string;
      localAudio?: LocalAudio | null;
    }
  | { type: "image"; data: string; mimeType: string; uri?: string }
  | { type: "resource_link"; name: string; uri: string; mimeType?: string }
  | {
      type: "resource";
      resource: { uri: string; mimeType: string; text: string };
      /** User-approved input provenance; never part of the official wire. */
      localDocumentText?: LocalDocumentText | null;
    };

export interface Attachment {
  name: string;
  uri?: string;
  mimeType?: string;
  kind?: "image" | "audio" | "resource" | "resource_link";
  /** Declared message or tool content; memory only, never a local transcript. */
  data?: string;
  text?: string;
  /** Only attached by our checked outgoing-message projection. */
  localDocumentText?: LocalDocumentText | null;
  localAudio?: LocalAudio | null;
}

export interface PlanEntry {
  content: string;
  priority: string;
  status: string;
}

export interface ToolLocation {
  path: string;
  line?: number;
}

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "diff"; path: string; oldText: string | null; newText: string }
  | { type: "terminal"; terminalId: string }
  | { type: "attachment"; attachment: Attachment }
  | { type: "link"; name: string; uri: string }
  | { type: "raw"; value: unknown };

export interface ToolCallView extends ReportedDetailsOwner {
  toolCallId: string;
  title: string;
  name?: string;
  /** `read|edit|delete|move|search|execute|think|fetch|switch_mode|other`. */
  kind: string;
  /** `pending|in_progress|completed|failed`. */
  status: string;
  /** Exact official outcome evidence from a live stop or history. */
  historyOutcome?: import("./history_tool_outcomes").HistoryToolOutcome;
  /** An omitted category is different from an explicitly reported "other". */
  kindOmitted?: true;
  /** First observed before the current input's ordered handoff. Display only. */
  beforePrompt?: true;
  /** A structured result conflicts with the reported command status. */
  resultUnconfirmed?: true | "background";
  locations: ToolLocation[];
  content: ToolContent[];
  /** Local observation time; 0 means the start was not observed (e.g. replay). */
  startedAt: number;
  endedAt?: number;
  rawInput?: unknown;
  /** Connection-normalized input field names; no execution or result authority. */
  fileInputFields?: import("./tool_file_input").FileInputFields;
  rawOutput?: unknown;
  /** Read-only output streamed by the Agent's own terminal. */
  terminalOutput?: string;
  /** Earlier terminal output was omitted by the in-memory tail bound. */
  terminalOutputTruncated?: boolean;
  /** Passive append-only output, independent of terminal handles and final text. */
  streamedOutput?: {
    text: string;
    sequence: number;
    truncated: boolean;
    incomplete: boolean;
  };
}

export type ThreadItem = (
  | import("./compaction").CompactionView
  | {
      kind: "user";
      id: string;
      /** Local projection only. An unknown admission can outlive the submission. */
      deliveryPending?: true;
      /** Official message identity, kept only in the current view. */
      messageId?: string;
      historyForkPoint?: import("./history_fork_point").OwnedHistoryForkPoint;
      text: string;
      attachments: Attachment[];
      streaming: boolean;
      time: number;
    }
  | {
      kind: "agent";
      id: string;
      messageId?: string;
      historyForkPoint?: import("./history_fork_point").OwnedHistoryForkPoint;
      text: string;
      attachments?: Attachment[];
      /** In-memory order observed while projecting this Agent message. */
      contentOrder?: readonly import("./message_content_order").MessageContentOrderPart[];
      streaming: boolean;
      time: number;
    }
  | {
      kind: "thought";
      id: string;
      messageId?: string;
      /** Opaque non-text block, never a message attachment or diagnostic. */
      content?: unknown;
      text: string;
      streaming: boolean;
      time: number;
    }
  | { kind: "tool"; id: string; call: ToolCallView }
  | { kind: "plan"; id: string; entries: PlanEntry[]; time: number }
  | {
      kind: "raw";
      id: string;
      update: unknown;
      label?: string;
      /** In-memory marker set only by the ordinary notification route. */
      streamNeutral?: true;
      /** Only an owned reply observed before this turn's handoff can set this. */
      earlierReplyId?: string;
      time: number;
    }
  | { kind: "notice"; id: string; message: string; time: number }
  | {
      /** Permission decision record left in the transcript after the card
       *  resolves (the card itself disappears). */
      kind: "decision";
      id: string;
      label: string;
      allow: boolean | null;
      /** Display fallback for a sparse tool update in the same round. */
      toolTitle?: { toolCallId: string; title: string };
      time: number;
    }
  | {
      kind: "settled";
      id: string;
      status: "done" | "stopped" | "failed" | "unknown";
      stopReason?: string;
      error?: string;
      /** Recoverable only on the exact live connection that received the error. */
      failedWorkCloseAvailable?: true;
      /** Count of file diffs seen in this round's tool calls. */
      diffCount: number;
      /** diff + command cards produced during this round. */
      artifactCount: number;
      /** References into this in-memory projection, never a persisted history. */
      artifactToolItemIds?: string[];
      /** In-memory compaction entities first observed in this round only. */
      compactionItemIds?: string[];
      /** Whether this live round received readable Agent content, never thoughts. */
      replyReceived?: boolean;
      /** Confirmed exits of local commands from this live round's requested stop. */
      ownedTerminalExitCount?: number;
      time: number;
    }
) &
  ReportedDetailsOwner;

export interface ConfigChoice {
  description?: string;
  value: string;
  name: string;
  group?: string;
}

export type ImageInputBlock = "model_text_only" | "settings_blocked";

export interface ConfigOptionView {
  id: string;
  name: string;
  description?: string;
  category?: string;
  /** `select` | `boolean` | other future kinds. */
  type: string;
  currentValue: unknown;
  options: ConfigChoice[];
  imageInputBlocked?: ImageInputBlock;
}

export interface PermissionOption {
  optionId: string;
  /** Malformed wire IDs remain visible but cannot become a different choice. */
  invalidId?: boolean;
  name: string;
  /** `allow_once` | `allow_always` | `reject_once` | `reject_always`. */
  kind: string;
}

export interface PendingRequest {
  requestId: string;
  status: "pending" | "submitting" | "uncertain";
  error: string | null;
}

export interface PendingElicitation extends PendingRequest {
  mode?: "form" | "url";
  url?: string;
  owner?: Record<string, unknown>;
  requestSnapshot?: unknown;
  opening?: boolean;
  handoff?: "waiting";
  message: string;
  schema: Record<string, unknown> | null;
  toolCallId: string | null;
  values: Record<string, unknown>;
}

export interface TerminalCommandPermission {
  program: string;
  args: string[];
  cwd: string;
}

export interface PendingPermission extends PendingRequest {
  toolCallId: string | null;
  /** Absent for Agent tool approvals; null when command details are invalid. */
  terminalCommand?: TerminalCommandPermission | null;
  /** Exact data for this request, never borrowed from a mutable live tool. */
  toolCallSnapshot?: Record<string, unknown> | null;
  /** Original request params, including opaque extensions; memory only. */
  requestSnapshot?: unknown;
  /** Input reported by the current prompt's matching tool, for display only. */
  reportedToolInput?: unknown;
  title: string;
  kind: string;
  locations: ToolLocation[];
  options: PermissionOption[];
  /** Held decision during the undo window (response not yet sent). */
  decision: {
    optionId: string;
    label: string;
    allow: boolean | null;
    /** `allow_always` only — undo reverts the "remember" before it lands. */
    undoable: boolean;
    /** Monotonic deadline of this choice, shared across views. */
    undoUntil?: number;
  } | null;
}

export type AvailableCommand = CommandEntry;

export interface ThreadState extends ReportedDetailsOwner {
  /** `<agentId>:<cwd>:<nativeSessionId>` — also the index row id. */
  key: string;
  agentId: string;
  cwd: string;
  nativeSessionId: string;
  service?: import("./credentials").ServiceIdentity;
  serviceBinding?: { revision: string; source?: string; confirm?: true };
  serviceContext?: string;
  /** Exact wire model option for the connection's selected service. */
  serviceModelValue?: string;
  /** Live process only, not saved in the conversation index. */
  connectionId?: string;
  /** Separate local process-end channel only; never copied to a new route. */
  processEndedConnectionId?: string;
  /** Original event delivery may finish after the process exit notice. */
  drainingProcessExitConnectionId?: string;
  sessionOperations?: import("./session_fork_types").SessionOperations;
  workspaceAccess?:
    import("./workspace_access_types").WorkspaceAccessCapability | null;
  identityRead?: import("./session_identity_types").IdentityReadSupport | null;
  sessionToolInventory?:
    import("./session_tools_types").SessionToolInventoryCapability | null;
  /** Only the latest explicit read, never saved with history or account settings. */
  sessionIdentityRead?: import("./session_identity_types").SessionIdentityRead;
  forkOperation?: import("./session_fork_types").ForkOperation;
  sourceError?: boolean;
  draftGroup?: string;
  /** Local preview only. An explicit program preference change retired this route. */
  draftRouteChanged?: true;
  title: string | null;
  items: ThreadItem[];
  running: boolean;
  /** Live IDs reported by the connection, separate from prompt/replayed status. */
  activeToolCallIds: string[];
  compactionActivity?: CompactionActivityState;
  asyncTasks?: AsyncTasksState;
  queued: PromptBlock[][];
  pendingPermissions: PendingPermission[];
  identity: "draft" | "established";
  reconnecting: boolean;
  submitting: boolean;
  /** Exact local queue entry until the send invocation settles. */
  promptSubmission?: {
    blocks: PromptBlock[];
    /** Exact optimistic row, for presentation only while admission is pending. */
    item?: Extract<ThreadItem, { kind: "user" }>;
    connectionId?: string;
    dispatched: boolean;
    deliveryConfirmed: boolean;
  };
  /** Latest local offer on this session's ordered update stream. Live only. */
  replyStream?: { connectionId: string; receipt: number };
  promptAdmission?: import("./prompt_admission").PromptAdmissionView | null;
  configuring: boolean;
  /** Only this conversation has a tool change awaiting official recheck. */
  sessionToolRecoveryRequired?: boolean;
  configError: string | null;
  workEnabled: boolean;
  queuePaused: import("./queue").QueuePause;
  uncertainPrompt: PromptBlock[] | null;
  stopping: boolean;
  /** Cancel sent but completion was not confirmed; request may still execute. */
  stopUnconfirmed: boolean;
  /** Only the current live stop, so a local exit can arrive after the reply ended. */
  ownedTerminalStop?: {
    connectionId: string;
    promptReceiptId: number;
    terminalIds: Set<string>;
    settledId?: string;
  };
  /** Pending `elicitation/create` form awaiting the user's values. */
  pendingElicitations: PendingElicitation[];
  /** Artifact drawer open state. */
  artifactPaneOpen: boolean;
  /** Explicit round navigation is separate from the session-wide choice. */
  artifactPaneTarget: { roundId: string; selected: string | null } | null;
  artifactPaneSelection: string | null;
  /** items length when the current round started, for the settled row's
   *  "本轮产物" count. */
  roundItemBase: number;
  configOptions: ConfigOptionView[];
  permissionConfigId?: string;
  permissionState: "ready" | "required" | "changing" | "unknown";
  permissionEffect?: import("./permission_effect").PermissionEffect;
  conversationAccess?: import("./conversation_access").ZeroSendAccess;
  /** Write access confirmed for this official connection. */
  workspaceWriteVerified?: true;
  /** Read-only working conversation, distinct from a zero-send check. */
  readOnlyWorkVerified?: true;
  usage: import("./session_usage").ReportedUsage | null;
  sessionTokens: import("./session_usage").ReportedTokens | null;
  availableCommands: AvailableCommand[];
  currentModeId: string | null;
  /** Agent exposes `modes` outside `configOptions` — the synthetic `mode`
   *  option routes to `session/set_mode` instead of `set_config_option`. */
  modesSeparate: boolean;
  /** Current value of equivalent thinking declarations on this fresh connection. */
  legacyThoughtModeMirror?: string;
  /** Exact model whose prior effort option did not affect requests. */
  legacyReasoningEffortNoopModel?: string;
  /** Restored choices differ from the latest confirmed configuration. */
  /** Derived from the backend config check, including reasoning and unknown values. */
  modelDrift: boolean;
  configCheck: import("./config_check").ConfigCheck | null;
  recordedModel?: string;
  connectionLost: boolean;
  incompleteOutputConnectionId?: string;
  connectionCloseReason?: import("./connection_close").ConnectionCloseReason;
  /** Unconfirmed execution/admission, independent of the user-owned retry copy.
   * An idle disconnect alone has no unknown result. */
  connectionOutcomeUnknown: boolean;
  /** A saved older request had no confirmed outcome; not current live work. */
  historicalOutcomeUnknown?: boolean;
  /** Saved uncertainty with parked work stays protected through later edits. */
  historicalOutcomeRestored?: "idle" | "parked";
  historicalOutcomeNoticeAcknowledged?: boolean;
  /** The Agent restored this existing session, rather than creating a draft. */
  resumed: boolean;
  openError: string | null;
  /** The accepted history prefix contained readable replies but no readable user messages. */
  historyReplyOnly?: boolean;
  /** App-owned replay admission failure; never inferred from remote text. */
  historyUnavailable: {
    reason: "empty" | "incomplete" | "unreadable";
    sourceKnown: boolean;
    /** Set only by actual parsed toolActivity on the acknowledged live channel. */
    toolActivityConnectionId?: string;
  } | null;
  /** Open failed on the resume path — render as 无法恢复, not a blank
   *  session (PRODUCT.md §7). */
  unrecoverable: boolean;
  /** Latest agent-reported title needs to reach the index row once. */
  metaDirty: boolean;
  /** App-set starting placeholder, scoped to this freshly opened draft. */
  draftTitlePlaceholder?: string;
  /** In-memory current webpage decision; never serialized as Agent history. */
  browserReadRequestId?: string | null;
}

/** Cross-conversation results describe messages, not local send attempts. */
export function isSearchableMessage(
  item: ThreadItem,
): item is Extract<ThreadItem, { kind: "user" | "agent" }> {
  return (
    item.kind === "agent" || (item.kind === "user" && !item.deliveryPending)
  );
}

export function recordUnconfirmedHistoricalOutcome(state: ThreadState): void {
  state.historicalOutcomeUnknown = true;
  state.historicalOutcomeRestored = undefined;
  state.historicalOutcomeNoticeAcknowledged = false;
}

export function hasPendingRequests(
  state: Pick<ThreadState, "pendingPermissions" | "pendingElicitations"> &
    Pick<ThreadState, "browserReadRequestId">,
): boolean {
  return (
    state.pendingPermissions.length > 0 ||
    state.pendingElicitations.length > 0 ||
    Boolean(state.browserReadRequestId)
  );
}

type ToolActivityEvidence = Pick<
  ThreadState,
  "activeToolCallIds" | "connectionLost"
> &
  Partial<
    Pick<
      ThreadState,
      "historyUnavailable" | "connectionId" | "processEndedConnectionId"
    >
  >;

function currentToolActivityObserved(state: ToolActivityEvidence): boolean {
  return (
    !state.historyUnavailable ||
    Boolean(
      state.connectionId &&
      state.historyUnavailable.toolActivityConnectionId === state.connectionId,
    )
  );
}

/** Retain old IDs as uncertainty, never newly executing work or proven idle.
 * An actual matching independent process-end receipt ends local activity only. */
export function hasUnconfirmedHistoryTools(
  state: ToolActivityEvidence,
): boolean {
  return Boolean(
    state.historyUnavailable &&
    state.activeToolCallIds.length > 0 &&
    !currentToolActivityObserved(state) &&
    !(
      state.connectionLost &&
      state.connectionId &&
      state.processEndedConnectionId === state.connectionId
    ),
  );
}

export function hasActiveTools(
  state: Pick<
    ThreadState,
    "activeToolCallIds" | "connectionLost" | "asyncTasks"
  > &
    ToolActivityEvidence,
): boolean {
  return (
    (!state.connectionLost &&
      currentToolActivityObserved(state) &&
      state.activeToolCallIds.length > 0) ||
    hasAsyncTasks(state)
  );
}

export function hasActiveWork(state: ThreadState): boolean {
  return (
    hasUnconfirmedHistoryTools(state) ||
    hasActiveTools(state) ||
    hasActiveCompaction(state) ||
    hasActiveFork(state)
  );
}

/** Rendering only: never rewrite the Agent's reported tool status. */
export function toolActivityState(
  state: ToolActivityEvidence & Partial<Pick<ThreadState, "items">>,
  call: ToolCallView,
  stoppedToolCalls = unfinishedStoppedToolCallIds(state),
): "active" | "finished" | "unknown" {
  if (call.resultUnconfirmed || stoppedToolCalls.has(call.toolCallId))
    return "unknown";
  if (call.status === "completed" || call.status === "failed")
    return "finished";
  return !state.connectionLost &&
    currentToolActivityObserved(state) &&
    state.activeToolCallIds.includes(call.toolCallId)
    ? "active"
    : "unknown";
}
