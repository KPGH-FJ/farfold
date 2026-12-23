import { open as chooseFile } from "@tauri-apps/plugin-dialog";
import { fileDelivery, type VerifiedFile } from "../runtime/file_delivery";
import { FILE_DELIVERY_STRINGS as D } from "../runtime/file_delivery_strings";
import {
  FILE_OPEN_STRINGS as F,
  withdrawnNotice,
} from "../runtime/file_open_strings";
import { sameReadingFile } from "../runtime/preview_reading_position";
import { browserSurfaceGuard } from "../runtime/browser_surface";
import { getAppliedInterfaceScale } from "../runtime/interface_scale_geometry";
import type {
  BrowserSurfaceGuard,
  BrowserSurfaceRegistration,
} from "../runtime/browser_surface_guard";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  BrowserWorkspaceRetiredError,
  BrowserWorkspaceSelectionChangedError,
  BrowserWorkspaceScope,
  browserWorkspaceBounds,
  publicBrowserUrl,
  developmentBrowserUrl,
  type BrowserWorkspaceBounds,
  type BrowserWorkspacePageClient,
  type BrowserWorkspaceSnapshot,
  type BrowserWorkspaceState,
} from "../runtime/browser_workspace";
import {
  ArrowClockwiseIcon,
  ArrowRightIcon,
  ArrowSquareOutIcon,
  GlobeIcon,
  FileHtmlIcon,
  TextAlignLeftIcon,
  XIcon,
} from "@phosphor-icons/react";
import { BROWSER_WORKSPACE_STRINGS as S } from "../runtime/browser_workspace_strings";
import { DangerConfirm } from "./DangerConfirm";
import type { RememberedBrowserOpen } from "../runtime/browser_remembered";
import "../browser-workspace.css";

export interface BrowserWorkspaceProps {
  /** Trusted current conversation key, never a key supplied by a remote page. */
  taskKey: string;
  /** Current task work folder; never infer the project from a file access root. */
  projectDirectory?: string;
  /** False only when leaving this task/route or showing a covering overlay. */
  active: boolean;
  /** Collapse only hides the page; the owner and its permission stay alive. */
  visible?: boolean;
  /** Page metadata only, never the contents of a text snapshot. */
  onStateChange?: (state: BrowserWorkspaceState | null) => void;
  /** True holds layout while visible or opening/showing; false requires hide/close ACK. */
  onVisibilityChange?: (visible: boolean) => void;
  toolbar?: ReactNode;
  /** One explicit action from the verified-file view in this same task. */
  htmlRequest?: { taskKey: string; file: VerifiedFile } | null;
  onHtmlRequestConsumed?: () => void;
  /** Keep this object stable. Create one at the app's trusted composition boundary. */
  client: BrowserWorkspacePageClient;
  /** The application coordinator retains failed closure outside hidden panes. */
  guard?: BrowserSurfaceGuard;
  /** Tab selection owns revoke/hide ordering; no parallel page show/hide. */
  presentationSuspended?: boolean;
  initialPage?: BrowserWorkspaceState | null;
  onCloseReady?: (close: (() => Promise<void>) | null) => void;
  rememberedRequest?: RememberedBrowserOpen | null;
  onRememberedRequestConsumed?: () => void;
}

type Operation =
  | "open"
  | "navigate"
  | "snapshot"
  | "close"
  | "choose"
  | "external"
  | "clear"
  | null;

function phaseText(state: BrowserWorkspaceState | null): string {
  if (
    state?.localFileName !== undefined &&
    (state.phase === "blocked" || state.phase === "error")
  )
    return state.previewMode === "directory" ? S.directoryFailed : S.htmlFailed;
  switch (state?.phase) {
    case "loading":
      return S.loading;
    case "ready":
      return S.ready;
    case "blocked":
      return S.blocked;
    case "error":
      return S.loadFailed;
    case "closed":
      return S.closed;
    default:
      return "";
  }
}

function htmlFailure(error: unknown): string {
  return error === D.checkWaitExpired || error === D.checkBusy
    ? error
    : S.htmlFailed;
}

function snapshotFailure(error: unknown): string {
  if (error instanceof BrowserWorkspaceRetiredError) return S.readChanged;
  // Only this fixed app-authored refusal is safe to explain. Never expose
  // arbitrary page text, native diagnostics, or an object's string conversion.
  const message =
    typeof error === "string"
      ? error
      : error instanceof Error && error.name === "Error"
        ? error.message
        : undefined;
  return message === "页面含登录输入，已停止读取；请关闭并改用公开网页"
    ? S.readProtected
    : S.readFailed;
}

function sameBounds(a: BrowserWorkspaceBounds, b: BrowserWorkspaceBounds) {
  return (
    Math.abs(a.x - b.x) < 0.25 &&
    Math.abs(a.y - b.y) < 0.25 &&
    Math.abs(a.width - b.width) < 0.25 &&
    Math.abs(a.height - b.height) < 0.25
  );
}

/** A content-pane body, not a new route or navigation shell. */
export function BrowserWorkspacePage({
  taskKey,
  projectDirectory,
  active,
  visible = true,
  onStateChange,
  onVisibilityChange,
  toolbar,
  htmlRequest,
  onHtmlRequestConsumed,
  client,
  guard = browserSurfaceGuard,
  presentationSuspended = false,
  initialPage = null,
  onCloseReady,
  rememberedRequest,
  onRememberedRequestConsumed,
}: BrowserWorkspaceProps) {
  const addressId = useId();
  const hintId = useId();
  const errorId = useId();
  const surface = useRef<HTMLDivElement>(null);
  const snapshotButton = useRef<HTMLButtonElement>(null);
  const snapshotHeading = useRef<HTMLElement>(null);
  const initial = useRef(initialPage);
  const closeReady = useRef(onCloseReady);
  closeReady.current = onCloseReady;

  const scope = useRef<BrowserWorkspaceScope | null>(null);
  const sequence = useRef(0);
  const busy = useRef<Operation>(null);
  const mounted = useRef(true);
  const [pendingHtml, setPendingHtml] = useState<BrowserWorkspaceScope | null>(
    null,
  );
  const showPage = visible && (!pendingHtml || pendingHtml !== scope.current);
  const view = { taskKey, active, visible, showPage, presentationSuspended };
  const available = useRef(view);
  available.current = view;
  const localFile = useRef<VerifiedFile | null>(null);
  const withdrawn = useRef<{
    owner: BrowserWorkspaceScope;
    notice: string;
  } | null>(null);
  const choiceOwner = useRef<object | null>(null);
  const clearChoice = useRef<BrowserWorkspaceScope | null>(null);
  const consumedHtml = useRef<BrowserWorkspaceProps["htmlRequest"]>(null);
  const consumedRemembered = useRef<RememberedBrowserOpen | null>(null);
  const registrations = useRef(
    new Map<BrowserWorkspaceScope, BrowserSurfaceRegistration>(),
  );
  const callbacks = useRef({ onStateChange, onVisibilityChange });
  callbacks.current = { onStateChange, onVisibilityChange };
  const [address, setAddress] = useState("");
  const [sourceMode, setSourceMode] = useState<"public" | "development">(
    "public",
  );
  const [state, setState] = useState<BrowserWorkspaceState | null>(null);
  const [snapshot, setSnapshot] = useState<BrowserWorkspaceSnapshot | null>(
    null,
  );
  const [operation, setOperation] = useState<Operation>(null);
  const [error, setError] = useState("");
  const [addressError, setAddressError] = useState(false);
  const [clearConfirmation, setClearConfirmation] =
    useState<BrowserWorkspaceScope | null>(null);
  const [storageNotice, setStorageNotice] = useState("");
  const [listening, setListening] = useState(false);
  const [blocked, setBlocked] = useState(guard.getSnapshot().blocked);
  const [guardRevision, setGuardRevision] = useState(0);
  useEffect(
    () =>
      guard.subscribe(() => {
        setBlocked(guard.getSnapshot().blocked);
        // A completed layout/overlay transition can leave active/visible unchanged.
        setGuardRevision((value) => value + 1);
      }),
    [guard],
  );

  function setClearPrompt(owner: BrowserWorkspaceScope | null) {
    clearChoice.current = owner;
    setClearConfirmation(owner);
  }

  async function closeOwner(owner: BrowserWorkspaceScope) {
    const isCurrent = () => mounted.current && scope.current === owner;
    const withdrawal =
      withdrawn.current?.owner === owner ? withdrawn.current : null;
    if (isCurrent()) {
      ++sequence.current;
      busy.current = "close";
      setOperation("close");
      setSnapshot(null);
      setError("");
    }
    try {
      // A failed close must not reveal a revoked document. Even if hiding
      // fails, still retire this exact owner through the normal close guard.
      if (withdrawal && !owner.isRetired)
        await owner.setVisible(false).catch(() => {});
      await owner.close();
      registrations.current.get(owner)?.release();
      registrations.current.delete(owner);
      if (isCurrent()) {
        setState(null);
        setPendingHtml(null);
        if (withdrawal) {
          withdrawn.current = null;
          setError(withdrawal.notice);
        }
        callbacks.current.onVisibilityChange?.(false);
      }
    } catch (failure) {
      if (isCurrent()) setError(S.closeFailed);
      throw failure;
    } finally {
      if (isCurrent()) {
        busy.current = null;
        setOperation(null);
      }
    }
  }

  function trackOwner(owner: BrowserWorkspaceScope) {
    if (!registrations.current.has(owner))
      registrations.current.set(
        owner,
        guard.register(
          () => closeOwner(owner),
          async () => {
            await owner.setVisible(false);
            if (mounted.current && scope.current === owner)
              callbacks.current.onVisibilityChange?.(false);
          },
        ),
      );
    return registrations.current.get(owner)!;
  }

  function requestOwnerClose(owner = scope.current) {
    if (owner) registrations.current.get(owner)?.requestClose();
  }

  useLayoutEffect(() => {
    mounted.current = true;
    const predecessor = scope.current ?? undefined;
    const owner = new BrowserWorkspaceScope(client, taskKey, predecessor);
    scope.current = owner;
    let live = true;
    let unlisten: (() => void) | undefined;
    ++sequence.current;
    busy.current = null;
    setAddress("");
    localFile.current = null;
    setPendingHtml(null);
    withdrawn.current = null;
    choiceOwner.current = null;
    setState(null);
    // Defer adoption until after StrictMode's discarded setup/cleanup. The
    // second setup must not acquire an owner already being closed by the first.
    if (initial.current)
      queueMicrotask(() => {
        if (!live || scope.current !== owner) return;
        owner.adopt(initial.current!);
        initial.current = null;
        trackOwner(owner);
        setState(owner.current);
        setAddress(owner.current!.url);
      });
    closeReady.current?.(() => closeOwner(scope.current ?? owner));
    setSnapshot(null);
    setOperation(null);
    setError("");
    setAddressError(false);
    setClearPrompt(null);
    setStorageNotice("");
    setListening(false);

    {
      // Inactive tasks still observe the real page and cancellation receipts.
      void client
        .listenState((next) => {
          const current = scope.current;
          if (!live || !current || !current.accept(next)) return;
          setState(current.current);
          if (next.phase === "closed") {
            registrations.current.get(current)?.release();
            registrations.current.delete(current);
            callbacks.current.onVisibilityChange?.(false);
          }
          setAddress(next.localFileName !== undefined ? "" : next.url);
          setSnapshot((previous) =>
            previous?.label === next.label &&
            previous.revision === next.revision &&
            next.phase === "ready"
              ? previous
              : null,
          );
        })
        .then(
          (stop) => {
            if (live) {
              unlisten = stop;
              setListening(true);
            } else {
              stop();
            }
          },
          () => {
            if (live) setError(S.listenFailed);
          },
        );
    }

    return () => {
      live = false;
      closeReady.current?.(null);
      ++sequence.current;
      unlisten?.();
      mounted.current = false;
      // Registered owners include in-flight open and remain available for the
      // global retry if this pane is unmounted before its close acknowledges.
      for (const registration of [...registrations.current.values()])
        registration.requestClose();
    };
  }, [taskKey, projectDirectory, client, guard]);

  function publish(owner: BrowserWorkspaceScope) {
    if (scope.current === owner && !owner.isRetired) setState(owner.current);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await navigateAddress(address);
  }

  async function navigateAddress(target: string) {
    const url =
      sourceMode === "development"
        ? developmentBrowserUrl(target)
        : publicBrowserUrl(target);
    if (!url) {
      setAddressError(true);
      return;
    }
    await openTarget(
      sourceMode === "development" ? { development: url } : { url },
    );
  }

  async function reloadPreview() {
    const owner = scope.current;
    if (
      !active ||
      !visible ||
      !guard.canOpen ||
      busy.current ||
      !owner?.current?.previewMode ||
      owner.isRetired
    )
      return;
    const request = ++sequence.current;
    busy.current = "navigate";
    setOperation("navigate");
    setSnapshot(null);
    setError("");
    try {
      await owner.navigate(owner.current.url);
      if (request === sequence.current && scope.current === owner)
        publish(owner);
    } catch {
      if (request === sequence.current && scope.current === owner)
        setError(S.loadFailed);
    } finally {
      if (request === sequence.current) {
        busy.current = null;
        setOperation(null);
      }
    }
  }

  async function openTarget(
    target:
      | { url: string }
      | { file: VerifiedFile }
      | { entry: string }
      | { development: string }
      | { remembered: RememberedBrowserOpen },
  ) {
    const owner = scope.current;
    if (
      !active ||
      !visible ||
      !guard.canOpen ||
      !listening ||
      busy.current ||
      !owner
    )
      return;
    const html = "file" in target ? target.file : null;
    if (
      (html || "entry" in target || "development" in target) &&
      !projectDirectory
    ) {
      setError(S.htmlProjectMissing);
      return;
    }
    if (html && !/\.html?$/i.test(html.name)) {
      setError(S.htmlFailed);
      return;
    }
    const bounds = surface.current
      ? browserWorkspaceBounds(surface.current.getBoundingClientRect())
      : null;
    if (!bounds) {
      setError(S.boundsMissing);
      return;
    }
    const hasPage = owner.current && owner.current.phase !== "closed";
    const replacePage =
      "remembered" in target ||
      !!html ||
      "entry" in target ||
      "development" in target ||
      owner.current?.localFileName !== undefined ||
      owner.current?.previewMode !== undefined;
    const nextOperation = hasPage && !replacePage ? "navigate" : "open";
    const nextOwner =
      owner.isRetired ||
      owner.current?.phase === "closed" ||
      (hasPage && replacePage)
        ? new BrowserWorkspaceScope(client, taskKey, owner)
        : owner;
    scope.current = nextOwner;
    trackOwner(nextOwner);
    // A late native creation must still have a reserved, visible footprint.
    callbacks.current.onVisibilityChange?.(true);
    const request = ++sequence.current;
    busy.current = nextOperation;
    setOperation(nextOperation);
    setAddressError(false);
    setError("");
    setClearPrompt(null);
    setStorageNotice("");
    setSnapshot(null);
    try {
      if ("entry" in target)
        await nextOwner.openDirectory(target.entry, bounds, projectDirectory!);
      else if ("development" in target)
        await nextOwner.openDevelopment(
          target.development,
          bounds,
          projectDirectory!,
        );
      else if (html) await nextOwner.openHtml(html, bounds, projectDirectory!);
      else if ("remembered" in target)
        await nextOwner.openRemembered(target.remembered, bounds);
      else if ("url" in target) {
        if (hasPage && !replacePage && !owner.isRetired)
          await nextOwner.navigate(target.url);
        else await nextOwner.open(target.url, bounds);
      }
      if (request === sequence.current && scope.current === nextOwner) {
        if (nextOwner !== owner) {
          registrations.current.get(owner)?.release();
          registrations.current.delete(owner);
        }
        localFile.current = html;
        setPendingHtml(null);
        setAddress(
          "url" in target
            ? target.url
            : "development" in target
              ? target.development
              : "remembered" in target
                ? (nextOwner.current?.url ?? "")
                : "",
        );
        setSourceMode("development" in target ? "development" : "public");
        publish(nextOwner);
        if (!hasPage) callbacks.current.onVisibilityChange?.(true);
      }
    } catch (failure) {
      if (request === sequence.current) {
        if (!(failure instanceof BrowserWorkspaceRetiredError)) {
          if (nextOperation === "open" && !nextOwner.current) {
            // The backend returns identity for every reserved owner, even a
            // failed creation. A rejected unreserved open can safely retire;
            // a predecessor still requires its own real close confirmation.
            try {
              await closeOwner(nextOwner);
            } catch {
              requestOwnerClose();
              return;
            }
          }
          if (mounted.current && scope.current === nextOwner)
            setError(
              html
                ? htmlFailure(failure)
                : "entry" in target
                  ? S.directoryFailed
                  : S.openFailed,
            );
        }
      }
    } finally {
      if (request === sequence.current) {
        busy.current = null;
        setOperation(null);
      }
    }
  }

  async function selectDirectory() {
    if (!active || !visible || !listening || !guard.canOpen || busy.current)
      return;
    if (!projectDirectory) {
      setError(S.htmlProjectMissing);
      return;
    }
    const request = ++sequence.current;
    const choice = {};
    choiceOwner.current = choice;
    busy.current = "choose";
    setOperation("choose");
    setError("");
    try {
      const entry = await chooseFile({
        title: S.openDirectory,
        multiple: false,
        directory: false,
        defaultPath: projectDirectory,
        filters: [{ name: "HTML", extensions: ["html", "htm"] }],
      });
      if (
        mounted.current &&
        available.current.active &&
        available.current.visible &&
        available.current.taskKey === taskKey &&
        request === sequence.current &&
        guard.canOpen &&
        typeof entry === "string"
      ) {
        busy.current = null;
        setOperation(null);
        await openTarget({ entry });
      }
    } catch {
      if (mounted.current && request === sequence.current)
        setError(S.directoryFailed);
    } finally {
      if (
        mounted.current &&
        available.current.taskKey === taskKey &&
        choiceOwner.current === choice &&
        busy.current === "choose"
      ) {
        choiceOwner.current = null;
        busy.current = null;
        setOperation(null);
      }
    }
  }

  // A native picker is not permission to finish opening after a hide or task switch.
  useLayoutEffect(() => {
    // Tab switches retain the page with visible=true and only deactivate it.
    if ((!active || !visible) && busy.current === "choose") ++sequence.current;
    if (!active || !visible) setClearPrompt(null);
  }, [active, visible]);

  async function selectHtml(reload = false) {
    if (!active || !visible || !listening || !guard.canOpen || busy.current)
      return;
    const existing = reload ? localFile.current : null;
    const owner = scope.current;
    if (reload && !existing) return;
    const request = ++sequence.current;
    const choice = {};
    choiceOwner.current = choice;
    const current = () =>
      choiceOwner.current === choice &&
      mounted.current &&
      available.current.active &&
      available.current.visible &&
      available.current.taskKey === taskKey &&
      request === sequence.current &&
      guard.canOpen;
    busy.current = "choose";
    setOperation("choose");
    setError("");
    try {
      let file: VerifiedFile;
      if (existing) {
        const check = await fileDelivery.checkRevision(existing, "content");
        if (check?.kind !== "verified" || !check.file)
          throw { code: "unavailable" };
        file = check.file;
        if (file.path !== existing.path || !sameReadingFile(existing, file))
          throw { code: "redirected" };
      } else {
        const path = await chooseFile({
          title: S.chooseHtml,
          multiple: false,
          directory: false,
          filters: [{ name: "HTML", extensions: ["html", "htm"] }],
        });
        if (!current() || typeof path !== "string") return;
        file = await fileDelivery.inspectSelected(path);
      }
      if (!current()) return;
      busy.current = null;
      setOperation(null);
      await openTarget({ file });
    } catch (error) {
      if (!existing) {
        if (current()) setError(htmlFailure(error));
        return;
      }
      const code =
        error && typeof error === "object" && "code" in error
          ? error.code
          : null;
      // A tab switch cancels opening, but cannot undo a failed identity
      // check for the same retained document.
      if (
        mounted.current &&
        owner &&
        !owner.isRetired &&
        scope.current === owner &&
        choiceOwner.current === choice &&
        localFile.current === existing
      ) {
        if (code === "pending" || code === "busy") {
          // Busy started no new check. It cannot restore a page already hidden.
          if (code === "pending") setPendingHtml(owner);
          setError(code === "busy" ? D.checkBusy : D.checkWaitExpired);
          return;
        }
        localFile.current = null;
        withdrawn.current = {
          owner,
          notice: withdrawnNotice(code) ?? F.withdrawn.unavailable,
        };
        requestOwnerClose(owner);
      }
    } finally {
      if (
        mounted.current &&
        available.current.taskKey === taskKey &&
        choiceOwner.current === choice &&
        busy.current === "choose"
      ) {
        choiceOwner.current = null;
        busy.current = null;
        setOperation(null);
      }
    }
  }

  useEffect(() => {
    if (!htmlRequest || consumedHtml.current === htmlRequest) return;
    if (!active || !visible || htmlRequest.taskKey !== taskKey) {
      consumedHtml.current = htmlRequest;
      onHtmlRequestConsumed?.();
      return;
    }
    if (!listening || busy.current) return;
    consumedHtml.current = htmlRequest;
    onHtmlRequestConsumed?.();
    void openTarget({ file: htmlRequest.file });
  }, [htmlRequest, active, visible, taskKey, listening, operation]);

  useEffect(() => {
    if (!rememberedRequest || consumedRemembered.current === rememberedRequest)
      return;
    if (!active || !visible || rememberedRequest.owner.sessionId !== taskKey) {
      consumedRemembered.current = rememberedRequest;
      onRememberedRequestConsumed?.();
      return;
    }
    // The list dialog holds the native surface barrier until it is dismissed.
    if (!listening || busy.current || !guard.canOpen || presentationSuspended)
      return;
    consumedRemembered.current = rememberedRequest;
    onRememberedRequestConsumed?.();
    void openTarget({ remembered: rememberedRequest });
  }, [
    rememberedRequest,
    active,
    visible,
    taskKey,
    listening,
    operation,
    guard,
    guardRevision,
    presentationSuspended,
  ]);

  async function openInBrowser() {
    const owner = scope.current;
    const file = localFile.current;
    if (
      !active ||
      !available.current.showPage ||
      !guard.canOpen ||
      busy.current ||
      !file ||
      !owner ||
      owner.isRetired ||
      owner.current?.localFileName === undefined
    )
      return;
    const request = ++sequence.current;
    busy.current = "external";
    setOperation("external");
    setError("");
    try {
      // The system opener revalidates this exact receipt. A changed disk file
      // is never silently substituted for the document currently in view.
      await fileDelivery.open(file);
    } catch {
      if (
        mounted.current &&
        request === sequence.current &&
        scope.current === owner
      )
        setError(S.externalOpenFailed);
    } finally {
      if (
        mounted.current &&
        request === sequence.current &&
        scope.current === owner
      ) {
        busy.current = null;
        setOperation(null);
      }
    }
  }

  async function clearHtmlStorage() {
    const owner = scope.current;
    if (
      !owner ||
      clearChoice.current !== owner ||
      owner.isRetired ||
      !available.current.active ||
      !available.current.visible ||
      available.current.taskKey !== taskKey ||
      !guard.canOpen ||
      busy.current ||
      owner.current?.localFileName === undefined ||
      owner.current.localStoragePersistent !== true
    )
      return;
    const request = ++sequence.current;
    const current = () =>
      mounted.current &&
      scope.current === owner &&
      available.current.taskKey === taskKey &&
      request === sequence.current;
    const present = () =>
      current() && available.current.active && available.current.visible;
    busy.current = "clear";
    setOperation("clear");
    setClearPrompt(null);
    setStorageNotice("");
    setError("");
    try {
      await owner.clearHtmlStorage();
      registrations.current.get(owner)?.release();
      registrations.current.delete(owner);
      if (current()) {
        setState(null);
        localFile.current = null;
        callbacks.current.onVisibilityChange?.(false);
        if (present()) setStorageNotice(S.storageCleared);
      }
    } catch {
      // A failed deletion may have already closed the page. Confirm closure
      // independently; never turn a close receipt into a clear-success message.
      try {
        await owner.close();
        registrations.current.get(owner)?.release();
        registrations.current.delete(owner);
        if (current()) {
          setState(null);
          localFile.current = null;
          callbacks.current.onVisibilityChange?.(false);
        }
      } catch {
        requestOwnerClose(owner);
      }
      if (present()) setError(S.clearStorageFailed);
    } finally {
      if (current()) {
        busy.current = null;
        setOperation(null);
      }
    }
  }

  async function readSnapshot() {
    const owner = scope.current;
    if (
      !active ||
      !visible ||
      guard.getSnapshot().blocked ||
      busy.current ||
      !owner ||
      owner.current?.phase !== "ready" ||
      (owner.current.localFileName !== undefined && !owner.current.previewMode)
    )
      return;
    const request = ++sequence.current;
    busy.current = "snapshot";
    setOperation("snapshot");
    setError("");
    setSnapshot(null);
    try {
      const result = await owner.snapshot();
      if (
        request === sequence.current &&
        scope.current === owner &&
        !owner.isRetired &&
        owner.current?.phase === "ready" &&
        owner.current.label === result.label &&
        owner.current.revision === result.revision
      ) {
        setSnapshot(result);
      }
    } catch (failure) {
      if (request === sequence.current) {
        setError(snapshotFailure(failure));
      }
    } finally {
      if (request === sequence.current) {
        busy.current = null;
        setOperation(null);
      }
    }
  }

  function closePage() {
    if (busy.current === "close" || busy.current === "clear") return;
    if (guard.getSnapshot().failed) guard.retry();
    else requestOwnerClose();
  }

  // The first render of another task must never display the previous task's data.
  const belongsToTask = scope.current?.taskKey === taskKey;
  const visibleState =
    belongsToTask && state?.taskKey === taskKey ? state : null;
  const visibleSnapshot =
    visibleState?.phase === "ready" &&
    snapshot?.taskKey === taskKey &&
    snapshot.label === visibleState.label &&
    snapshot.revision === visibleState.revision
      ? snapshot
      : null;
  useLayoutEffect(() => {
    const opener = snapshotButton.current;
    if (
      active &&
      visible &&
      visibleSnapshot &&
      opener &&
      opener.ownerDocument.activeElement === opener
    )
      snapshotHeading.current?.focus({ preventScroll: true });
  }, [active, visible, visibleSnapshot]);
  const visibleAddress = belongsToTask ? address : "";
  const hasPage = !!visibleState && visibleState.phase !== "closed";
  const isLocal = visibleState?.localFileName !== undefined;

  useEffect(() => {
    // Explicit projection omits backend diagnostics and any snapshot body.
    callbacks.current.onStateChange?.(
      visibleState
        ? {
            taskKey: visibleState.taskKey,
            label: visibleState.label,
            url: visibleState.url,
            phase: visibleState.phase,
            revision: visibleState.revision,
            ...(visibleState.previewMode
              ? { previewMode: visibleState.previewMode }
              : {}),
            ...(visibleState.localFileName !== undefined
              ? {
                  localFileName: visibleState.localFileName,
                  ...(visibleState.localStoragePersistent !== undefined
                    ? {
                        localStoragePersistent:
                          visibleState.localStoragePersistent,
                      }
                    : {}),
                }
              : {}),
          }
        : null,
    );
  }, [visibleState]);

  useLayoutEffect(() => {
    const owner = scope.current;
    if (
      presentationSuspended ||
      !owner ||
      owner.isRetired ||
      (active && visible && blocked)
    )
      return;
    let cancelled = false;
    const showing = active && showPage;
    if (showing && (owner.current || busy.current === "open")) {
      if (!trackOwner(owner).reveal()) return;
      // Showing can succeed before IPC returns; reserve layout before sending.
      callbacks.current.onVisibilityChange?.(true);
    }
    const bounds =
      showing && surface.current
        ? browserWorkspaceBounds(surface.current.getBoundingClientRect())
        : null;
    void owner.setVisible(showing, bounds ?? undefined).then(
      () => {
        if (!cancelled && scope.current === owner && !owner.isRetired) {
          // A mount-time no-page check must not release a later in-flight open.
          if (owner.current || busy.current !== "open") {
            callbacks.current.onVisibilityChange?.(showing && !!owner.current);
          }
        }
      },
      (failure) => {
        if (failure instanceof BrowserWorkspaceSelectionChangedError) return;
        if (scope.current !== owner || busy.current === "clear") return;
        if (mounted.current) setError(S.visibilityFailed);
        // Retain the owner and the old footprint until actual close confirms.
        requestOwnerClose();
      },
    );
    return () => {
      cancelled = true;
    };
  }, [
    active,
    visible,
    showPage,
    hasPage,
    visibleState?.label,
    guard,
    blocked,
    guardRevision,
    presentationSuspended,
  ]);

  useEffect(() => {
    if (presentationSuspended || !active || !showPage || !hasPage || blocked)
      return;
    const owner = scope.current;
    const label = visibleState?.label;
    // A replacement owns the scope before its native page exists. A frame
    // scheduled for the old page must never resize or close that replacement.
    if (!owner || owner.isRetired || !label || owner.current?.label !== label)
      return;
    let cancelled = false;
    let frame = 0;
    let last: BrowserWorkspaceBounds | null = null;
    let lastScale: number | null = null;
    let resizing = false;
    // A commit can hide/remove the surface before this passive effect cleans
    // up. Neither its old frame nor an old resize rejection owns that new
    // presentation; closing here would discard a deliberately retained page.
    const isCurrentPresentation = () =>
      !cancelled &&
      mounted.current &&
      !owner.isRetired &&
      scope.current === owner &&
      owner.current?.label === label &&
      owner.current.phase !== "closed" &&
      available.current.taskKey === taskKey &&
      available.current.active &&
      available.current.showPage &&
      !available.current.presentationSuspended &&
      !guard.getSnapshot().blocked;

    // ResizeObserver alone misses a pane that moves without changing its size.
    // Read once per frame while a native child exists; send only changed bounds.
    const synchronize = () => {
      if (!isCurrentPresentation()) return;
      const bounds = surface.current
        ? browserWorkspaceBounds(surface.current.getBoundingClientRect())
        : null;
      if (!bounds) {
        setSnapshot(null);
        void closeOwner(owner).then(
          () => {
            if (!cancelled && scope.current === owner) setState(null);
          },
          () => {
            if (!cancelled && scope.current === owner) setError(S.closeFailed);
            requestOwnerClose();
          },
        );
        return;
      }
      const scale = getAppliedInterfaceScale();
      if (
        !resizing &&
        (!last || !sameBounds(last, bounds) || lastScale !== scale)
      ) {
        resizing = true;
        void owner
          .resize(bounds)
          .then(
            () => {
              last = bounds;
              lastScale = scale;
            },
            () => {
              if (!isCurrentPresentation()) return;
              setSnapshot(null);
              void closeOwner(owner).then(
                () => {
                  if (!cancelled && scope.current === owner) {
                    setState(null);
                    setError(S.resizeFailed);
                  }
                },
                () => {
                  if (!cancelled && scope.current === owner)
                    setError(S.closeFailed);
                  requestOwnerClose();
                },
              );
            },
          )
          .finally(() => {
            resizing = false;
          });
      }
      frame = requestAnimationFrame(synchronize);
    };
    frame = requestAnimationFrame(synchronize);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [
    active,
    showPage,
    hasPage,
    visibleState?.label,
    blocked,
    guardRevision,
    presentationSuspended,
  ]);

  if (!active) return null;

  return (
    <section
      className="browser-workspace"
      data-page-open={hasPage}
      aria-label={S.title}
    >
      <div className="browser-workspace-controls">
        {isLocal ? (
          <div className="browser-workspace-address-row">
            <button
              type="button"
              className="browser-workspace-icon"
              title={S.reloadHtml}
              aria-label={S.reloadHtml}
              disabled={operation !== null || blocked || !visible}
              onClick={() =>
                visibleState.previewMode
                  ? void reloadPreview()
                  : void selectHtml(true)
              }
            >
              <ArrowClockwiseIcon size={17} aria-hidden="true" />
            </button>
            <div className="browser-workspace-address-box browser-workspace-local-file">
              <FileHtmlIcon size={16} aria-hidden="true" />
              <span title={visibleState.localFileName}>
                {visibleState.localFileName}
              </span>
            </div>
            {!visibleState.previewMode && (
              <button
                type="button"
                className="browser-workspace-external"
                title={S.openInBrowser}
                disabled={
                  operation !== null ||
                  blocked ||
                  !showPage ||
                  !localFile.current
                }
                onClick={() => void openInBrowser()}
              >
                <ArrowSquareOutIcon size={15} aria-hidden="true" />
                <span>{S.openInBrowser}</span>
              </button>
            )}
            <button
              type="button"
              className="browser-workspace-icon"
              title={S.closeHtml}
              aria-label={
                guard.getSnapshot().failed ? S.retryClose : S.closeHtml
              }
              disabled={operation === "close" || operation === "clear"}
              onClick={closePage}
            >
              <XIcon size={17} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <form onSubmit={(event) => void submit(event)} noValidate>
            <label className="browser-workspace-sr-only" htmlFor={addressId}>
              {sourceMode === "development" ? S.developmentAddress : S.address}
            </label>
            <div className="browser-workspace-address-row">
              <button
                type="button"
                className="browser-workspace-icon"
                hidden={!hasPage}
                title={S.reload}
                aria-label={S.reload}
                onClick={() =>
                  visibleState?.previewMode
                    ? void reloadPreview()
                    : visibleState?.url &&
                      void navigateAddress(visibleState.url)
                }
                disabled={!hasPage || operation !== null || blocked || !visible}
              >
                <ArrowClockwiseIcon size={17} aria-hidden="true" />
              </button>
              <div className="browser-workspace-address-box">
                {client.openDevelopment && (
                  <select
                    className="browser-workspace-source"
                    aria-label={S.source}
                    value={sourceMode}
                    disabled={operation !== null || blocked || !visible}
                    onChange={(e) => {
                      setSourceMode(e.target.value as "public" | "development");
                      setAddress("");
                      setAddressError(false);
                    }}
                  >
                    <option value="public">{S.publicPage}</option>
                    <option value="development">{S.development}</option>
                  </select>
                )}

                {!client.openDevelopment && (
                  <GlobeIcon size={15} aria-hidden="true" />
                )}
                <input
                  id={addressId}
                  type="url"
                  value={visibleAddress}
                  onChange={(event) => {
                    setAddress(event.target.value);
                    setAddressError(false);
                  }}
                  placeholder={
                    sourceMode === "development"
                      ? S.developmentPlaceholder
                      : S.addressPlaceholder
                  }
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={addressError || undefined}
                  aria-describedby={
                    addressError ? errorId : !hasPage ? hintId : undefined
                  }
                  disabled={operation !== null || !visible}
                />
                <button
                  type="submit"
                  className="browser-workspace-icon browser-address-go"
                  title={hasPage ? S.navigate : S.open}
                  aria-label={hasPage ? S.navigate : S.open}
                  disabled={
                    operation !== null ||
                    blocked ||
                    !listening ||
                    !visibleAddress.trim() ||
                    !visible
                  }
                >
                  <ArrowRightIcon size={17} aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                className="browser-workspace-icon"
                ref={snapshotButton}
                hidden={!hasPage}
                aria-disabled={operation === "snapshot" || undefined}
                onClick={() => void readSnapshot()}
                title={operation === "snapshot" ? S.reading : S.read}
                aria-label={operation === "snapshot" ? S.reading : S.read}
                disabled={
                  (operation !== null && operation !== "snapshot") ||
                  blocked ||
                  visibleState?.phase !== "ready" ||
                  scope.current?.isRetired ||
                  !visible
                }
              >
                <TextAlignLeftIcon size={17} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="browser-workspace-icon"
                hidden={
                  !hasPage &&
                  operation !== "open" &&
                  !scope.current?.isRetired &&
                  !guard.getSnapshot().failed
                }
                onClick={closePage}
                title={
                  operation === "close"
                    ? S.closing
                    : guard.getSnapshot().failed
                      ? S.retryClose
                      : S.close
                }
                aria-label={
                  operation === "close"
                    ? S.closing
                    : guard.getSnapshot().failed
                      ? S.retryClose
                      : S.close
                }
                disabled={
                  operation === "close" ||
                  (!hasPage &&
                    operation !== "open" &&
                    !scope.current?.isRetired)
                }
              >
                <XIcon size={17} aria-hidden="true" />
              </button>
            </div>
            {!hasPage && !addressError && (
              <p id={hintId} className="browser-workspace-sr-only">
                {sourceMode === "development"
                  ? S.invalidDevelopment
                  : S.addressHint}
              </p>
            )}
            {addressError && (
              <p id={errorId} className="browser-workspace-error" role="alert">
                {sourceMode === "development"
                  ? S.invalidDevelopment
                  : S.invalidAddress}
              </p>
            )}
          </form>
        )}
        <div className="browser-workspace-access-row">
          {isLocal && !visibleState?.previewMode ? (
            <span className="browser-workspace-sharing">{S.localHtml}</span>
          ) : (
            (toolbar ?? (
              <span className="browser-workspace-sharing">{S.notShared}</span>
            ))
          )}
          <div className="browser-workspace-file-actions">
            {visibleState?.previewMode === "directory" && (
              <button
                type="button"
                onClick={() => void readSnapshot()}
                disabled={
                  operation !== null ||
                  blocked ||
                  !visible ||
                  visibleState.phase !== "ready"
                }
              >
                {S.read}
              </button>
            )}
            <details className="browser-source-options">
              <summary>其他打开方式</summary>
              <div className="browser-source-choices">
                {client.openDirectory && (
                  <button
                    type="button"
                    onClick={() => void selectDirectory()}
                    disabled={
                      operation !== null || blocked || !visible || !listening
                    }
                  >
                    {S.openDirectory}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void selectHtml()}
                  disabled={
                    operation !== null || blocked || !visible || !listening
                  }
                >
                  {S.openHtml}
                </button>
                {isLocal ? (
                  <button
                    type="button"
                    onClick={closePage}
                    disabled={operation !== null || blocked || !visible}
                  >
                    {S.openAddress}
                  </button>
                ) : (
                  <p className="browser-source-note">
                    {sourceMode === "development" ? S.developmentHint : S.scope}
                  </p>
                )}
              </div>
            </details>
          </div>
        </div>
        {visibleState?.previewMode === "development" && (
          <p className="browser-workspace-hint">{S.developmentHint}</p>
        )}
        {isLocal && (
          <p className="browser-workspace-hint">
            {visibleState.previewMode === "directory"
              ? S.directoryHint
              : S.localHint}{" "}
            {visibleState.localStoragePersistent === true
              ? S.localPersistent
              : visibleState.localStoragePersistent === false
                ? S.localTemporary
                : S.localStorageUnknown}
          </p>
        )}
        {isLocal && hasPage && visibleState.localStoragePersistent === true && (
          <div className="browser-workspace-help">
            <button
              type="button"
              aria-expanded={clearConfirmation === scope.current}
              onClick={() => setClearPrompt(scope.current)}
              disabled={operation !== null || blocked || !visible}
            >
              {S.clearStorage}
            </button>
            {clearConfirmation === scope.current && (
              <DangerConfirm
                busy={operation !== null}
                confirmLabel={S.clearStorageAction}
                confirmDisabled={blocked || !visible}
                onConfirm={() => void clearHtmlStorage()}
                cancelLabel={S.clearStorageCancel}
                onCancel={() => setClearPrompt(null)}
              >
                <p>{S.clearStorageConfirm(visibleState.localFileName!)}</p>
              </DangerConfirm>
            )}
          </div>
        )}
        {(operation === "clear" || storageNotice) && (
          <p
            className="browser-workspace-status"
            role="status"
            aria-live="polite"
          >
            {operation === "clear" ? S.clearingStorage : storageNotice}
          </p>
        )}
        {operation === "choose" && (
          <p className="browser-workspace-status" role="status">
            {S.choosingHtml}
          </p>
        )}
        {(error ||
          operation === "open" ||
          (visibleState && visibleState.phase !== "ready")) && (
          <p
            className={
              error ||
              visibleState?.phase === "blocked" ||
              visibleState?.phase === "error"
                ? "browser-workspace-status browser-workspace-error"
                : "browser-workspace-status"
            }
            role="status"
            aria-live="polite"
          >
            {belongsToTask
              ? error ||
                (operation === "open" ? S.loading : phaseText(visibleState))
              : ""}
          </p>
        )}
      </div>
      <div
        className="browser-workspace-surface"
        ref={surface}
        aria-label={S.title}
      ></div>
      {visibleSnapshot && (
        <section
          className="browser-workspace-snapshot"
          aria-label={S.snapshotTitle}
        >
          <header>
            <strong ref={snapshotHeading} tabIndex={-1}>
              {S.snapshotTitle}
            </strong>
            <button
              type="button"
              className="browser-workspace-icon"
              title={S.snapshotClose}
              aria-label={S.snapshotClose}
              onClick={() => {
                setSnapshot(null);
                const opener = snapshotButton.current;
                if (active && visible && opener && !opener.disabled)
                  opener.focus({ preventScroll: true });
              }}
            >
              <XIcon size={15} aria-hidden="true" />
            </button>
            <time
              dateTime={new Date(visibleSnapshot.observedAtMs).toISOString()}
            >
              {S.observedAt(
                new Date(visibleSnapshot.observedAtMs).toLocaleTimeString(),
              )}
            </time>
          </header>
          <p className="browser-workspace-hint">{S.snapshotNote}</p>
          {visibleSnapshot.title && <h3>{visibleSnapshot.title}</h3>}
          <pre>{visibleSnapshot.text || S.snapshotEmpty}</pre>
        </section>
      )}
    </section>
  );
}
