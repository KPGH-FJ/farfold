import { invoke } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";
import { completion } from "./completion";
import { SuccessNotifications } from "./success_notification";
import type { ThreadState } from "./session_types";
import { hasActiveCompaction } from "./compaction_activity";
import { selectablePermissionOption } from "./permission_options";

export const NOTIFICATION_STRINGS = {
  hint: "离开 Farfold 时，提醒新的批准请求、提问和工作异常。查看对话时，也提醒其他对话的新批准请求。提醒不包含对话内容。",
  successHint:
    "在你离开 Farfold 时，提醒已正常完成且没有待确认步骤的工作。提醒不包含对话内容。",
  systemHint: "是否实际显示仍由系统通知设置和专注模式决定。",
  permissionUnknown: "系统通知许可尚未确认，请重新检查。",
  permissionUnavailable:
    "系统通知暂不可用。请稍后重新检查；提醒仍使用之前的选择。",
  windowsStart:
    "无法启动 Windows 桌面提醒。请从开始菜单重新打开 Farfold 后再检查。",
  windowsSettings: "无法读取 Windows 通知设置。请在系统设置中检查通知后重试。",
  windowsNotFound:
    "Windows 找不到通知设置项。若「提醒声音」已开启，请先暂时关闭「需要你时提醒」和「工作完成时提醒」，再关闭「提醒声音」。发送按钮不可用时，请先重新检查。点「发送测试提醒」，再点「重新检查系统通知」，按需恢复原设置。",
  notSubmitted: (reason: string) => `上次提醒未提交。${reason}`,
  windowsPrepare: "未能准备好 Windows 桌面提醒。请重新打开 Farfold 后再试。",
  permissionPending: "开启提醒时，系统会询问是否允许 Farfold 通知。",
  permissionDenied:
    "系统未允许通知。请在系统设置中允许 Farfold 通知，再重新检查。",
  permissionAllowed: "系统已允许通知。",
  permissionQuiet: "系统已允许安静提醒。",
  alertsDisabled: "系统横幅已关闭，提醒可能只出现在通知中心。",
  systemOptionsUnknown: "横幅和声音的具体设置请在系统通知设置中查看。",
  navigationHint: "点击提醒可回到对应对话，不会自动连接或发送消息。",
  runningNavigationHint:
    "Farfold 运行时，可尝试点击弹出的横幅回到对应对话。点击通知中心的提醒可能无法定位，请从对话列表手动打开。退出后不支持通过提醒定位原对话。点击提醒不会自动连接或发送消息。",
  coldConversation: "这段对话尚未打开。你可以继续查看，消息不会自动发送。",
  unreadableConversationSettings: "原对话设置暂时无法读取，已保留原记录。",
  openConversation: "查看这段对话",
  soundHint: "仅在系统允许声音时播放；关闭后提醒保持安静。",
  systemSoundDisabled: "系统当前未允许通知声音。",
  loadError: "提醒设置未能读取，桌面提醒保持关闭。请重试读取。",
  saveError: "提醒设置未能保存，仍使用之前的选择。",
  submitError: "有提醒的提交结果尚未确认，不会自动重试。",
  reading: "正在读取…",
  saving: "正在保存…",
  enabled: "已开启",
  disabled: "已关闭",
  retry: "重新检查系统通知",
} as const;

export const WINDOWS_NOTIFICATION_ERRORS = {
  WINDOWS_NOTIFICATION_START: NOTIFICATION_STRINGS.windowsStart,
  WINDOWS_NOTIFICATION_SETTINGS: NOTIFICATION_STRINGS.windowsSettings,
  WINDOWS_NOTIFICATION_NOT_FOUND: NOTIFICATION_STRINGS.windowsNotFound,
} as const;

// Only exact native errors raised before ToastNotifier.Show. A transport
// failure or a late Show result can still need the original withdrawal.
const WINDOWS_BEFORE_DISPATCH = {
  ...WINDOWS_NOTIFICATION_ERRORS,
  WINDOWS_NOTIFICATION_PREPARE: NOTIFICATION_STRINGS.windowsPrepare,
} as const;

function preferenceSaveError(error: unknown): Partial<PreferenceState> {
  const message =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : null;
  if (message && Object.hasOwn(WINDOWS_NOTIFICATION_ERRORS, message)) {
    return {
      error:
        WINDOWS_NOTIFICATION_ERRORS[
          message as keyof typeof WINDOWS_NOTIFICATION_ERRORS
        ],
      permission: "unknown",
      systemAlert: null,
      systemSound: null,
    };
  }
  switch (message) {
    case "系统通知许可尚未确认，请重新检查":
    case "系统通知许可尚未确认，原设置保持不变":
      return { error: NOTIFICATION_STRINGS.permissionUnknown };
    case "系统通知暂不可用":
      return { error: NOTIFICATION_STRINGS.permissionUnavailable };
    default:
      return { error: NOTIFICATION_STRINGS.saveError };
  }
}

type NoticeKind = "approval" | "question" | "interrupted" | "success";
type NoticeSource = "agent" | "browser";
type DiagnosticPhase =
  | "none"
  | "observed"
  | "skipped"
  | "submitting"
  | "submitted"
  | "suppressed"
  | "unconfirmed";
type DiagnosticReason =
  | "none"
  | "foreground"
  | "not_ready"
  | "disabled"
  | "saving"
  | "preferences_changed"
  | "connection_changed"
  | "not_pending"
  | "submitted"
  | "suppressed"
  | "unconfirmed";
export interface DesktopNotificationDiagnostic {
  version: 1;
  frontend: {
    kind: NoticeKind | null;
    source: NoticeSource | null;
    phase: DiagnosticPhase;
    reason: DiagnosticReason;
    background: boolean | null;
    ready: boolean;
    enabled: boolean;
    saving: boolean;
  };
  // Existing submission identity is for matching the backend's last attempt.
  // Diagnostics export strips it; no conversation identity or contents enter here.
  backendAttempt: { rendererNonce: string; sequence: number } | null;
}
interface Notice {
  kind: NoticeKind;
  requestId?: string;
  ownedApproval?: boolean;
}
export type NotificationPermission =
  "not_determined" | "denied" | "authorized" | "provisional" | "unknown";
export interface NotificationPreference {
  enabled: boolean;
  successEnabled: boolean;
  sound: boolean;
  permission: NotificationPermission;
  systemAlert: boolean | null;
  systemSound: boolean | null;
  clickRequiresRunning: boolean;
}
function preference(value: unknown): NotificationPreference {
  if (!value || typeof value !== "object")
    throw new Error("invalid notification state");
  const v = value as Record<string, unknown>;
  if (
    typeof v.enabled !== "boolean" ||
    typeof v.successEnabled !== "boolean" ||
    typeof v.sound !== "boolean" ||
    (v.systemAlert !== null && typeof v.systemAlert !== "boolean") ||
    (v.systemSound !== null && typeof v.systemSound !== "boolean") ||
    typeof v.clickRequiresRunning !== "boolean" ||
    ![
      "not_determined",
      "denied",
      "authorized",
      "provisional",
      "unknown",
    ].includes(String(v.permission))
  )
    throw new Error("invalid notification state");
  return v as unknown as NotificationPreference;
}
export function notificationPermissionLabel(
  state: NotificationPreference,
): string {
  switch (state.permission) {
    case "not_determined":
      return NOTIFICATION_STRINGS.permissionPending;
    case "denied":
      return NOTIFICATION_STRINGS.permissionDenied;
    case "authorized":
      return NOTIFICATION_STRINGS.permissionAllowed;
    case "provisional":
      return NOTIFICATION_STRINGS.permissionQuiet;
    default:
      return NOTIFICATION_STRINGS.permissionUnknown;
  }
}
interface MissingReplies {
  count: number;
  prior: string | null;
}

interface PreferenceState extends NotificationPreference {
  enabled: boolean;
  ready: boolean;
  saving: boolean;
  error: string | null;
  submissionError: string | null;
}
interface ForegroundApproval {
  viewNonce: string;
  connectionId: string;
  requestId: string;
}
type RegisteredView = {
  key: string;
  nonce: string;
  registered: Promise<boolean>;
};
let activeView: RegisteredView | undefined;

/** Only a mounted active conversation can own the foreground exception. */
export function registerNotificationView(key: string) {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const sync = async (viewOrder: number, viewKey: string | null) => {
    try {
      return (
        (await invoke("desktop_notification_view", {
          viewOrder,
          viewNonce: nonce,
          viewKey,
        })) === true
      );
    } catch {
      return false;
    }
  };
  let order: number | undefined;
  const register = async () => {
    try {
      const reserved = await invoke<number | null>(
        "desktop_notification_view_order",
      );
      // A late reservation never grants the old page a new registration.
      if (
        activeView !== view ||
        !reserved ||
        !Number.isSafeInteger(reserved) ||
        reserved < 1 ||
        reserved > 0xffffffff
      )
        return false;
      order = reserved;
      return sync(order, key);
    } catch {
      return false;
    }
  };
  const view: RegisteredView = { key, nonce, registered: register() };
  activeView = view;
  desktopNotifications.checkSuccess();
  return () => {
    if (activeView !== view) return;
    activeView = undefined;
    desktopNotifications.checkSuccess();
    if (order !== undefined) void sync(order, null);
  };
}

interface NotificationPort {
  read(): Promise<unknown>;
  save(
    enabled: boolean,
    sound: boolean,
    successEnabled: boolean,
  ): Promise<unknown>;
  submit(
    kind: NoticeKind,
    sequence: number,
    targetKey: string,
    rendererNonce: string,
    foregroundApproval?: ForegroundApproval,
  ): Promise<unknown>;
  withdraw(rendererNonce: string, sequence: number): Promise<unknown>;
  background(): boolean;
}

function activity(s: ThreadState): boolean {
  return Boolean(
    s.running ||
    s.submitting ||
    s.stopping ||
    s.stopUnconfirmed ||
    s.uncertainPrompt ||
    s.activeToolCallIds.length ||
    hasActiveCompaction(s) ||
    s.pendingPermissions.length ||
    s.pendingElicitations.length ||
    s.browserReadRequestId,
  );
}

/** Inspect the live pre-mutation state, never raw Agent text or history replay. */
function noticeFor(
  s: ThreadState,
  event: unknown,
  live: boolean,
): Notice | null {
  if (!live || !s.connectionId || !event || typeof event !== "object")
    return null;
  const e = event as Record<string, unknown>;
  const requestId = typeof e.requestId === "string" ? e.requestId : null;
  if (e.kind === "permissionRequest") {
    const owner = e.owner as Record<string, unknown> | undefined;
    const ownedApproval =
      !!owner &&
      owner.requestId === requestId &&
      owner.connectionId === s.connectionId &&
      owner.sessionId === s.nativeSessionId &&
      !Object.hasOwn(e, "update") &&
      !s.connectionLost;
    return requestId &&
      !s.pendingPermissions.some((p) => p.requestId === requestId) &&
      Array.isArray(e.options) &&
      e.options.length > 0
      ? { kind: "approval", requestId, ownedApproval }
      : null;
  }
  if (e.kind === "elicitation") {
    return requestId &&
      !s.pendingElicitations.some((p) => p.requestId === requestId)
      ? { kind: "question", requestId }
      : null;
  }
  if (e.kind === "connectionLost") {
    return !s.connectionLost && e.closeReason === "unexpected" && activity(s)
      ? { kind: "interrupted" }
      : null;
  }
  if (e.kind === "serviceUnavailable") {
    return !s.sourceError && activity(s) ? { kind: "interrupted" } : null;
  }
  if (e.kind === "turnEnd" && activity(s)) {
    const { status } = completion({
      stopReason: typeof e.stopReason === "string" ? e.stopReason : undefined,
      error: typeof e.error === "string" ? e.error : undefined,
      failure: e.failure,
      resultUnconfirmed: e.resultUnconfirmed === true,
    });
    return status === "failed" || status === "unknown"
      ? { kind: "interrupted" }
      : null;
  }
  return null;
}

/** Settings and pending submissions only; no conversation/event persistence. */
export class DesktopNotifications {
  private state: PreferenceState = {
    enabled: false,
    successEnabled: false,
    sound: false,
    permission: "unknown",
    systemAlert: null,
    systemSound: null,
    clickRequiresRunning: true,
    ready: false,
    saving: false,
    error: null,
    submissionError: null,
  };
  private readonly successes = new SuccessNotifications(
    (s, endingId, current) =>
      this.enqueue(
        s,
        { kind: "success", requestId: endingId },
        "agent",
        current,
      ),
  );
  private pendingAttempts = new Set<{
    current: () => boolean;
    withdraw: () => void;
  }>();
  beginSuccess = (s: ThreadState, current: () => boolean): void => {
    this.successes.begin(s, current);
    this.checkSuccess();
  };
  /** Also runs on store publication, including removal of the thread object. */
  checkSuccess = (s?: ThreadState): void => {
    if (s) this.successes.check(s);
    for (const attempt of this.pendingAttempts)
      if (!attempt.current()) attempt.withdraw();
  };
  private enabledFor(kind: NoticeKind): boolean {
    return kind === "success" ? this.state.successEnabled : this.state.enabled;
  }
  private listeners = new Set<() => void>();
  private loading: Promise<void> | null = null;
  private revision = 0;
  private sequence = 0;
  private lastWindowsFailureSequence = 0;
  // One visible warning can cover several missing replies. Keep only the
  // count and the message it obscured, never notification payloads or keys.
  private missingReplies?: MissingReplies;
  private readonly rendererNonce = Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  private decided = new Set<string>();
  private lastDiagnostic: DesktopNotificationDiagnostic = {
    version: 1,
    frontend: {
      kind: null,
      source: null,
      phase: "none",
      reason: "none",
      background: null,
      ready: false,
      enabled: false,
      saving: false,
    },
    backendAttempt: null,
  };

  constructor(private readonly port: NotificationPort) {}
  snapshot = () => this.state;
  diagnostic = (): DesktopNotificationDiagnostic => ({
    version: 1,
    frontend: { ...this.lastDiagnostic.frontend },
    backendAttempt: this.lastDiagnostic.backendAttempt
      ? { ...this.lastDiagnostic.backendAttempt }
      : null,
  });
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(next: Partial<PreferenceState>) {
    if (
      next.submissionError !== undefined &&
      next.submissionError !== NOTIFICATION_STRINGS.submitError
    )
      this.missingReplies = undefined;
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener());
  }
  private missingReply(previous?: MissingReplies) {
    const group = (this.missingReplies ??= {
      count: 0,
      prior: this.state.submissionError,
    });
    // Two missing replies on the same attempt share one warning. After a
    // preference save or a newer definite error, its old group is retired.
    if (previous === group) return group;
    group.count++;
    if (group.count === 1)
      this.publish({ submissionError: NOTIFICATION_STRINGS.submitError });
    return group;
  }
  private clearMissingReply(group?: MissingReplies) {
    if (!group || this.missingReplies !== group) return;
    if (--group.count === 0) this.publish({ submissionError: group.prior });
  }
  load = (force = false): Promise<void> => {
    if ((this.state.ready && !force) || this.state.saving)
      return Promise.resolve();
    const revision = this.revision;
    return (this.loading ??= (async () => {
      this.publish({ error: null });
      try {
        const saved = preference(await this.port.read());
        if (revision === this.revision) this.publish({ ...saved, ready: true });
      } catch {
        // A malformed or unreadable record stays untouched, never default-written.
        if (revision === this.revision)
          this.publish({
            ready: false,
            enabled: false,
            successEnabled: false,
            permission: "unknown",
            systemAlert: null,
            systemSound: null,
            error: NOTIFICATION_STRINGS.loadError,
          });
      }
    })().finally(() => {
      if (revision === this.revision) this.loading = null;
    }));
  };
  setEnabled = (enabled: boolean): Promise<void> =>
    this.change(enabled, this.state.sound, this.state.successEnabled);
  setSound = (sound: boolean): Promise<void> =>
    this.change(this.state.enabled, sound, this.state.successEnabled);
  setSuccessEnabled = (successEnabled: boolean): Promise<void> =>
    this.change(this.state.enabled, this.state.sound, successEnabled);
  private change = async (
    enabled: boolean,
    sound: boolean,
    successEnabled: boolean,
  ): Promise<void> => {
    if (
      !this.state.ready ||
      this.state.saving ||
      (enabled === this.state.enabled &&
        sound === this.state.sound &&
        successEnabled === this.state.successEnabled)
    )
      return;
    this.revision++;
    // A recheck after saving must not join an obsolete preference read.
    this.loading = null;
    this.publish({ saving: true, error: null });
    try {
      const saved = preference(
        await this.port.save(enabled, sound, successEnabled),
      );
      if (
        saved.sound !== sound ||
        (!enabled && saved.enabled) ||
        (!successEnabled && saved.successEnabled)
      )
        throw new Error("unconfirmed preference");
      this.publish({
        ...saved,
        submissionError: null,
        error:
          (enabled && !saved.enabled) ||
          (successEnabled && !saved.successEnabled)
            ? notificationPermissionLabel(saved)
            : null,
      });
    } catch (error) {
      this.publish(preferenceSaveError(error));
    } finally {
      this.publish({ saving: false });
    }
  };

  observe = (
    s: ThreadState,
    event: unknown,
    live: boolean,
    owns: () => boolean = () => true,
  ): void => {
    this.successes.observe(s, event, live);
    const notice = noticeFor(s, event, live);
    if (!notice) return;
    this.enqueue(s, notice, "agent", () => {
      if (!owns()) return false;
      if (!notice.requestId) return true;
      // An undoable decision stays pending until the reply timer fires.
      // It retires the original reminder even if it started in the background.
      if (notice.kind === "approval")
        return (
          !s.connectionLost &&
          !s.stopping &&
          !s.stopUnconfirmed &&
          s.pendingPermissions.some(
            (p) =>
              p.requestId === notice.requestId &&
              p.status === "pending" &&
              !p.decision &&
              p.options.some((option) =>
                selectablePermissionOption(p.options, option),
              ),
          )
        );
      // Once a stop is unconfirmed, declining a question is still allowed.
      return (
        !s.stopping &&
        s.pendingElicitations.some(
          (p) => p.requestId === notice.requestId && p.status === "pending",
        )
      );
    });
  };

  /** Browser approval has its own live owner; it is not an Agent event. */
  observeBrowserRequest = (
    s: ThreadState,
    requestId: string,
    stillPending: () => boolean,
  ): void => {
    const current = () =>
      !s.connectionLost &&
      s.browserReadRequestId === requestId &&
      stillPending();
    if (!s.connectionId || !requestId || !current()) return;
    this.enqueue(s, { kind: "approval", requestId }, "browser", current);
  };

  private enqueue(
    s: ThreadState,
    notice: Notice,
    source: NoticeSource,
    stillRelevant: () => boolean,
  ): void {
    const connection = s.connectionId;
    const session = s.nativeSessionId;
    // Remember decisions after submission too: unresolved tool work can remain
    // active after repeated end/error receipts. New rounds/connections get their
    // own decision. This bounded memory never stores or persists Agent content.
    const token = JSON.stringify([
      source,
      connection,
      s.key,
      notice.kind,
      s.roundItemBase,
      notice.requestId ?? null,
    ]);
    if (this.decided.has(token)) return;
    this.decided.add(token);
    if (this.decided.size > 512)
      this.decided.delete(this.decided.values().next().value!);
    const candidate: DesktopNotificationDiagnostic = {
      version: 1,
      frontend: {
        kind: notice.kind,
        source,
        phase: "observed",
        reason: "none",
        background: null,
        ready: this.state.ready,
        enabled: this.enabledFor(notice.kind),
        saving: this.state.saving,
      },
      backendAttempt: null,
    };
    this.lastDiagnostic = candidate;
    const record = (
      phase: DiagnosticPhase,
      reason: DiagnosticReason,
      background = candidate.frontend.background,
      backendAttempt = candidate.backendAttempt,
      capturePreferences = true,
    ) => {
      // A late read or submit reply must never become a newer request's receipt.
      if (this.lastDiagnostic !== candidate) return;
      candidate.frontend = {
        ...candidate.frontend,
        phase,
        reason,
        background,
        ready: capturePreferences ? this.state.ready : candidate.frontend.ready,
        enabled: capturePreferences
          ? this.enabledFor(notice.kind)
          : candidate.frontend.enabled,
        saving: capturePreferences
          ? this.state.saving
          : candidate.frontend.saving,
      };
      candidate.backendAttempt = backendAttempt;
    };
    const observedBackground = this.port.background();
    const view =
      !observedBackground &&
      source === "agent" &&
      notice.kind === "approval" &&
      notice.ownedApproval &&
      activeView?.key !== s.key
        ? activeView
        : undefined;
    const proof =
      view && connection && notice.requestId
        ? {
            viewNonce: view.nonce,
            connectionId: connection,
            requestId: notice.requestId,
          }
        : undefined;
    const relevant = () =>
      (!view || activeView === view) &&
      s.connectionId === connection &&
      s.nativeSessionId === session &&
      stillRelevant();
    // An event seen in the foreground is not a new event when focus later moves.
    record("observed", "none", observedBackground);
    if (!observedBackground && !proof) {
      record("skipped", "foreground");
      return;
    }
    const revision = this.revision;
    void (async () => {
      let submittedSequence: number | undefined;
      let withdrawn = false;
      let warning: MissingReplies | undefined;
      try {
        // Track the same owner while awaiting preferences or view registration.
        // A decision and its undo can both arrive before this read finishes.
        if (this.pendingAttempts.size >= 256) {
          record("suppressed", "suppressed");
          return;
        }
        let retired = false;
        const waiting = {
          current: relevant,
          withdraw: () => {
            retired = true;
            this.pendingAttempts.delete(waiting);
          },
        };
        this.pendingAttempts.add(waiting);
        try {
          // Let the synchronous event projection publish its pending card first.
          await Promise.resolve();
          if (!this.state.ready && !this.state.error) await this.load();
          if (view && !(await view.registered)) {
            record("skipped", "foreground");
            return;
          }
        } finally {
          this.pendingAttempts.delete(waiting);
        }
        const reason: DiagnosticReason | null = !this.state.ready
          ? "not_ready"
          : !this.enabledFor(notice.kind)
            ? "disabled"
            : this.state.saving
              ? "saving"
              : revision !== this.revision
                ? "preferences_changed"
                : s.connectionId !== connection
                  ? "connection_changed"
                  : null;
        if (reason) {
          record("skipped", reason);
          return;
        }
        const currentBackground = this.port.background();
        record("observed", "none", currentBackground);
        if (!currentBackground && !proof) {
          record("skipped", "foreground");
          return;
        }
        // The state has now consumed the event. Do not notify an already answered,
        // expired or cancelled request after an asynchronous preference read.
        if (retired || !relevant()) {
          record("skipped", "not_pending");
          return;
        }
        const sequence = ++this.sequence;
        submittedSequence = sequence;
        // A skipped event owns the latest diagnostic, but has no submission.
        const isCurrentSubmission = () =>
          this.sequence === sequence && this.revision === revision;
        record("submitting", "none", currentBackground, {
          rendererNonce: this.rendererNonce,
          sequence,
        });
        let failedBeforeDispatch = false;
        let submitted: unknown;
        const withdrawalUnknown = () => {
          if (
            withdrawn ||
            failedBeforeDispatch ||
            submitted === "submitted" ||
            submitted === "suppressed"
          )
            return;
          record("unconfirmed", "unconfirmed", undefined, undefined, false);
          if (isCurrentSubmission()) warning = this.missingReply(warning);
        };
        const attempt = {
          current: relevant,
          withdraw: () => {
            if (!this.pendingAttempts.delete(attempt)) return;
            // The exact key is registered before submit. An early withdrawal
            // may overtake submit; the backend retains its matching tombstone.
            void this.port
              .withdraw(this.rendererNonce, sequence)
              .then((value) => {
                const state =
                  value && typeof value === "object"
                    ? (value as { state?: unknown }).state
                    : null;
                // A failed withdrawal cannot make a definitive pre-dispatch
                // error unknown. alreadySubmitted still awaits the submit receipt.
                if (failedBeforeDispatch || submitted === "submitted") return;
                if (state === "withdrawn") {
                  // Only this invocation's withdrawal proves the ticket
                  // never crossed the native dispatch gate. A timeout cannot.
                  withdrawn = true;
                  record(
                    "suppressed",
                    "not_pending",
                    undefined,
                    undefined,
                    false,
                  );
                  this.clearMissingReply(warning);
                } else if (state !== "alreadySubmitted") withdrawalUnknown();
              })
              .catch(withdrawalUnknown);
          },
        };
        this.pendingAttempts.add(attempt);
        try {
          submitted = await this.port.submit(
            notice.kind,
            sequence,
            s.key,
            this.rendererNonce,
            ...(proof ? ([proof] as const) : []),
          );
        } catch (error) {
          if (
            typeof error !== "string" ||
            !Object.hasOwn(WINDOWS_BEFORE_DISPATCH, error)
          )
            throw error;
          failedBeforeDispatch = true;
          this.pendingAttempts.delete(attempt);
          record("suppressed", "suppressed", undefined, undefined, false);
          if (!isCurrentSubmission()) {
            this.clearMissingReply(warning);
            return;
          }
          this.lastWindowsFailureSequence = sequence;
          this.publish({
            submissionError: NOTIFICATION_STRINGS.notSubmitted(
              WINDOWS_BEFORE_DISPATCH[
                error as keyof typeof WINDOWS_BEFORE_DISPATCH
              ],
            ),
          });
          return;
        }
        if (submitted === "submitted" || submitted === "suppressed")
          this.pendingAttempts.delete(attempt);
        // An unknown/timed-out submit can still be queued natively. Keep its
        // exact retirement callback until owner invalidation; never retry submit.
        if (submitted !== "submitted" && submitted !== "suppressed")
          throw new Error("unconfirmed notification receipt");
        // Retain the actual gate-time preferences, not choices made while the
        // operating system's asynchronous submission was in flight.
        // Only an exact withdrawal can set not_pending after submission.
        // Its matching generic suppression adds no further detail.
        if (
          submitted !== "suppressed" ||
          candidate.frontend.reason !== "not_pending"
        )
          record(submitted, submitted, undefined, undefined, false);
        // A newer success retires an older concrete error, but not an
        // unrelated missing reply. A suppression is not a success.
        if (submitted === "submitted" && isCurrentSubmission()) {
          if (this.missingReplies) this.missingReplies.prior = null;
          else if (this.state.submissionError)
            this.publish({ submissionError: null });
        }
        this.clearMissingReply(warning);
      } catch {
        if (withdrawn) return;
        record("unconfirmed", "unconfirmed", undefined, undefined, false);
        // A foreground skip changes the diagnostic without submitting anything.
        // Protect a newer concrete failure only while it is still active,
        // including when temporarily covered by another missing reply.
        if (
          submittedSequence === undefined ||
          submittedSequence >= this.lastWindowsFailureSequence ||
          (this.missingReplies
            ? this.missingReplies.prior === null
            : this.state.submissionError === null)
        )
          warning = this.missingReply(warning);
      }
    })();
  }
}

const desktopNotifications = new DesktopNotifications({
  read: () => invoke("desktop_notifications_get"),
  save: (enabled, sound, successEnabled) =>
    invoke("desktop_notifications_set", { enabled, sound, successEnabled }),
  submit: (kind, sequence, targetKey, rendererNonce, foregroundApproval) =>
    invoke("desktop_notification_submit", {
      kind,
      sequence,
      targetKey,
      rendererNonce,
      ...(foregroundApproval ? { foregroundApproval } : {}),
    }),
  withdraw: (rendererNonce, sequence) =>
    invoke("desktop_notification_withdraw", { rendererNonce, sequence }),
  background: () =>
    typeof document !== "undefined" &&
    (document.hidden || !document.hasFocus()),
});

/** Call once at applyChannelEvent entry, before changing the thread state. */
export const observeDesktopNotification = desktopNotifications.observe;
export const beginSuccessDesktopNotification =
  desktopNotifications.beginSuccess;
export const checkDesktopNotifications = desktopNotifications.checkSuccess;
export const observeBrowserDesktopNotification =
  desktopNotifications.observeBrowserRequest;
export const desktopNotificationDiagnostic = desktopNotifications.diagnostic;

export function useDesktopNotifications() {
  const state = useSyncExternalStore(
    desktopNotifications.subscribe,
    desktopNotifications.snapshot,
    desktopNotifications.snapshot,
  );
  useEffect(() => {
    void desktopNotifications.load(true);
    const refresh = () => {
      void desktopNotifications.load(true);
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  return {
    ...state,
    setEnabled: desktopNotifications.setEnabled,
    setSound: desktopNotifications.setSound,
    setSuccessEnabled: desktopNotifications.setSuccessEnabled,
    retry: () => desktopNotifications.load(true),
  };
}
