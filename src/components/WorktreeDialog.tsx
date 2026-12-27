import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { chooseDirectory } from "../runtime/dialogs";
import { worktrees, useWorktrees } from "../runtime/worktrees";
import { creationCancellationConfirmed } from "../runtime/worktree_creation_observation";
import type {
  WorktreeInspection,
  WorktreeLocation,
} from "../runtime/worktree_types";
import {
  WORKTREE_STRINGS as S,
  worktreeErrorMessage,
  worktreeFailureMessage,
} from "../runtime/worktree_strings";
import { WorktreeRemovalReview } from "./WorktreeRemovalReview";
import { WorktreeRecoveries } from "./WorktreeRecoveries";
import { WorktreeRecoveryForm } from "./WorktreeRecoveryForm";
import type {
  WorktreeArchive,
  WorktreeRecovery,
} from "../runtime/worktree_types";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { WorktreeCreateForm } from "./WorktreeCreateForm";
import {
  WorktreeRecycleReview,
  type WorktreeRecycleSelection,
} from "./WorktreeRecycleReview";
import { useDraftSaveStatus, draftPersistence } from "../runtime/draft_storage";
import "./WorktreeDialog.css";
import type { WorkLocationIntent } from "../runtime/worktree_management";
export type { WorkLocationIntent } from "../runtime/worktree_management";

export function WorktreeDialog({
  cwd,
  target,
  onClose,
  returnFocusRef,
}: {
  cwd: string | null;
  target: WorkLocationIntent | null;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const state = useWorktrees();
  const draftStatus = useDraftSaveStatus();
  const [showManagement, setShowManagement] = useState(false);
  const managing = !target || showManagement;
  const [recycle, setRecycle] = useState<WorktreeRecycleSelection | null>(null);
  const [removal, setRemoval] = useState<WorktreeArchive | null>(null);
  const [recovering, setRecovering] = useState<WorktreeRecovery | null>(null);
  const currentRecovering = useRef(recovering);
  currentRecovering.current = recovering;
  const currentRemoval = useRef(removal);
  currentRemoval.current = removal;
  const currentRecycle = useRef(recycle);
  currentRecycle.current = recycle;
  const [selection, setSelection] = useState<{
    inspection: WorktreeInspection;
    origin?: HTMLButtonElement;
    afterCreateId?: string;
  } | null>(null);
  const inspection = selection?.inspection;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<WorktreeLocation | null>(null);
  const operationDetailsSummary = useRef<HTMLElement | null>(null);
  const operationHeading = useRef<HTMLElement>(null);
  const submittedInspection = useRef<{
    operationId: string;
    inspectionId: string;
    owner: object;
  } | null>(null);
  const recycleOrigin = useRef<HTMLButtonElement | null>(null);
  const repositoryBlockId = useId();
  const mounted = useRef(true);
  const working = useRef(false);
  const currentTarget = useRef(target);
  currentTarget.current = target;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const owner = submittedInspection.current?.owner;
      if (owner) worktrees.withdrawCreation(owner);
    };
  }, []);
  const current = () =>
    mounted.current &&
    target !== null &&
    currentTarget.current === target &&
    target.isCurrent();
  const operation = state.operation;
  const unknownReceipt =
    state.uncertain ||
    operation?.kind === "unknownOperation" ||
    (operation?.kind === "operation" && operation.state === "unknown");
  const operationState =
    operation?.kind === "operation" ? operation.state : undefined;
  const resultLocation =
    !unknownReceipt &&
    operation?.kind === "operation" &&
    operation.settled &&
    operation.state === "ready" &&
    (operation.action === "create" || operation.action === "adopt")
      ? operation.location
      : undefined;
  const finishedLocation = resultLocation
    ? state.locations.find(
        (item) =>
          item.id === resultLocation.id && item.path === resultLocation.path,
      )
    : undefined;
  const settledUnknown =
    operation?.kind === "operation" &&
    operation.state === "unknown" &&
    operation.settled &&
    !operation.maintenanceActive
      ? operation
      : null;
  const submission = submittedInspection.current;
  const sameInspection =
    submission?.operationId === state.operationId &&
    submission.inspectionId === inspection?.inspectionId;
  const unsuccessfulCreate =
    operation?.kind === "operation" &&
    operation.action === "create" &&
    operation.settled &&
    (operation.state === "cancelled" || operation.state === "failed");
  const retiredInspection =
    sameInspection &&
    (resultLocation !== undefined ||
      settledUnknown?.reviewed === true ||
      unsuccessfulCreate);
  const createOwner =
    sameInspection && !managing && current() && !draftStatus.interactionLocked
      ? submission.owner
      : undefined;
  const createReview =
    state.createReview &&
    createOwner &&
    state.createReview.receipt === operation &&
    worktrees.canContinueCreation(createOwner, state.createReview)
      ? state.createReview
      : undefined;
  const visibleReview = useRef(createReview);
  visibleReview.current = createReview;
  const reviewable = settledUnknown && !settledUnknown.reviewed;
  const maintenanceAction =
    operation?.kind === "operation" &&
    (operation.action === "archive" ||
      operation.action === "restore" ||
      operation.action === "remove");
  const timedOutAction =
    state.recycleTimedOut &&
    !state.uncertain &&
    !state.maintenanceLocked &&
    operation?.kind === "operation" &&
    operation.operationId === state.operationId &&
    operation.settled &&
    operation.state === "cancelled" &&
    (operation.action === "archive" || operation.action === "restore")
      ? operation.action
      : null;
  const operationLabel =
    operation?.kind !== "operation"
      ? S.unknownId
      : operation.state === "unknown"
        ? S.states.unknown
        : operation.action === "recover"
          ? S.recovery[
              operation.state === "prepared" ? "preparing" : operation.state
            ]
          : operation.action === "remove"
            ? operation.state === "ready"
              ? S.removal.ready
              : operation.state === "failed"
                ? S.removal.failed
                : operation.state === "cancelled"
                  ? S.removal.cancelled
                  : S.removal.phases[operation.removalPhase]
            : !maintenanceAction
              ? S.states[operation.state]
              : operation.state === "ready"
                ? operation.action === "archive"
                  ? S.archiveReady
                  : S.restoreReady
                : operation.state === "failed"
                  ? S.recycleFailed
                  : operation.state === "cancelled"
                    ? timedOutAction
                      ? S.recycleTimeout[timedOutAction]
                      : S.recycleCancelled
                    : operation.state === "cancelling"
                      ? S.states.cancelling
                      : S.recycleRunning;
  const operationNote =
    operation?.kind === "operation" &&
    operation.state === "unknown" &&
    operation.settled &&
    !operation.maintenanceActive &&
    !operation.reviewed
      ? S.unknownRetained
      : operation?.kind === "operation" && operation.action === "remove"
        ? state.uncertain
          ? S.removal.unknown
          : S.removal.resultNote
        : operation?.kind === "operation" && operation.action === "recover"
          ? state.uncertain
            ? S.recovery.unknown
            : S.recovery.note
          : maintenanceAction
            ? state.uncertain
              ? S.recycleUnknown
              : S.recycleResultNote
            : state.uncertain
              ? S.unknown
              : unsuccessfulCreate
                ? S.reselectRepository
                : S.delayed;
  const canBegin =
    state.ready &&
    !state.loading &&
    !state.working &&
    !draftStatus.interactionLocked &&
    (!state.uncertain ||
      (operation?.kind === "operation" && operation.reviewed)) &&
    (!state.operationId ||
      (operation?.kind === "operation" &&
        operation.settled &&
        (operation.state !== "unknown" || operation.reviewed)));
  // A catalogue refresh or recheck disables actions without undoing a fresh inspection.
  const finishedCreateId =
    unsuccessfulCreate &&
    operation.operationId === state.operationId &&
    !operation.maintenanceActive &&
    !state.maintenanceLocked &&
    !state.uncertain &&
    state.ready &&
    !draftStatus.interactionLocked
      ? operation.operationId
      : undefined;
  const previousCreateLabel =
    finishedCreateId !== undefined &&
    selection?.afterCreateId === finishedCreateId &&
    !retiredInspection &&
    !selection.inspection.blockers.length &&
    !managing &&
    current()
      ? S.previousCreate(operationLabel)
      : null;
  useEffect(() => {
    const submission = submittedInspection.current;
    const heading = operationHeading.current;
    if (!submission || submission.operationId !== state.operationId || !heading)
      return;
    // Do not steal focus after the user has continued elsewhere in the dialog.
    const doc = heading.ownerDocument;
    const focus = doc.activeElement;
    if (
      focus === doc.body ||
      focus === heading ||
      focus?.closest(".worktree-create")
    )
      heading.focus();
    if (retiredInspection)
      setSelection((value) =>
        value?.inspection.inspectionId === submission.inspectionId
          ? null
          : value,
      );
  }, [state.operationId, operationState, unknownReceipt, retiredInspection]);
  const repositoryBlock =
    target && !canBegin && unknownReceipt && !settledUnknown?.reviewed
      ? reviewable
        ? S.repositoryReviewBlocked
        : S.repositoryCheckBlocked
      : null;
  function operationSummary() {
    if (settledUnknown?.reviewed)
      return settledUnknown.action === "remove"
        ? S.removal.reviewed
        : S.reviewed;
    if (reviewable) return S.unknownRetained;
    if (
      operation?.kind !== "operation" ||
      operation.action !== "create" ||
      operation.state !== "prepared" ||
      operation.cancelRequested ||
      state.working ||
      state.uncertain
    )
      return operationNote;
    if (createReview) return S.reviewPrepared;
    if (
      !sameInspection ||
      draftStatus.interactionLocked ||
      !worktrees.ownsPreparation(submission.owner, operation)
    )
      return S.inactivePrepared;
    return managing ? S.returnToPrepared : S.checkPrepared;
  }
  const alertMessage = error ?? state.error;
  const summary = state.operationId ? operationSummary() : null;
  const createFailure =
    unsuccessfulCreate && operation.state === "failed" ? operation.code : null;
  const createFailureNote =
    createFailure === "waitExpired"
      ? S.createCheckTimedOut
      : previousCreateLabel && createFailure === "inspectionExpired"
        ? S.previousInspectionExpired
        : null;
  const operationHasDetails =
    operation?.kind === "operation" &&
    (operation.code ||
      operation.targetPath ||
      (operation.originalPath && operation.retainedPath));
  const operationDetails = operation?.kind === "operation" &&
    operationHasDetails && (
      <>
        {operation.code && (
          <p>
            {timedOutAction
              ? S.recycleAgain[timedOutAction]
              : operation.code === "cancelled" &&
                  (operation.state !== "cancelled" ||
                    maintenanceAction ||
                    operation.action === "recover")
                ? S.cancelRequested
                : (createFailureNote ??
                  worktreeErrorMessage(operation.code, operation.action))}
          </p>
        )}
        {operation.targetPath &&
          operation.targetPath !== resultLocation?.path && (
            <p className="worktree-path">{operation.targetPath}</p>
          )}
        {operation.originalPath && operation.retainedPath && (
          <dl className="worktree-paths">
            <dt>{S.recycleOriginal}</dt>
            <dd>{operation.originalPath}</dd>
            <dt>{S.recycleRetained}</dt>
            <dd>{operation.retainedPath}</dd>
          </dl>
        )}
      </>
    );
  const act = async (action: () => Promise<void>) => {
    if (!mounted.current || working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      if (mounted.current) setError(worktreeFailureMessage(reason));
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const use = async (location: WorktreeLocation) => {
    if (!current() || !target) throw new Error(S.changed);
    const checked = await worktrees.check(location);
    if (!current()) throw new Error(S.changed);
    if (!(await target.apply(checked.path))) throw new Error(S.changed);
    if (mounted.current && currentTarget.current === target) onClose();
  };
  const submitInspection = (action: (owner: object) => Promise<void>) => {
    if (!inspection || !current() || !canBegin || working.current) return;
    const previous = worktrees.snapshot();
    // The store publishes the operation synchronously before awaiting IPC.
    if (
      previous.working ||
      previous.operationId !== state.operationId ||
      previous.operation !== state.operation
    )
      return;
    setError(null);
    const owner = {};
    const pending = action(owner);
    const operationId = worktrees.snapshot().operationId;
    if (operationId && operationId !== previous.operationId)
      submittedInspection.current = {
        operationId,
        owner,
        inspectionId: inspection.inspectionId,
      };
    void pending.catch((reason) => {
      if (mounted.current) setError(worktreeFailureMessage(reason));
    });
  };
  const locations = state.locations;
  const needsCheck = (item: WorktreeLocation) =>
    item.availability === "missing" || item.availability === "changed";
  const forgettingRef = useRef(forgetting);
  forgettingRef.current = forgetting;
  const forgetOrigin = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const origin = forgetOrigin.current;
    if (
      forgetting &&
      origin &&
      origin.isConnected &&
      origin.ownerDocument.activeElement === origin
    ) {
      origin
        .closest("li")
        ?.querySelector<HTMLButtonElement>(".worktree-forget-cancel")
        ?.focus();
    }
  }, [forgetting]);
  const cancelForget = (row: HTMLElement) => {
    forgettingRef.current = null;
    setForgetting(null);
    const menu = row.querySelector("details");
    if (menu) {
      menu.open = false;
      menu.querySelector("summary")?.focus({ preventScroll: true });
    }
  };
  const canManage = () => {
    const now = worktrees.snapshot(),
      op = now.operation;
    return (
      mounted.current &&
      !working.current &&
      !draftPersistence.snapshot().interactionLocked &&
      now.ready &&
      !now.loading &&
      !now.working &&
      (!now.operationId ||
        (op?.kind === "operation" &&
          op.settled &&
          (op.state !== "unknown" || op.reviewed)))
    );
  };
  const recycleReview = recycle && (
    <WorktreeRecycleReview
      key={`${recycle.action}:${recycle.record.id}:${recycle.record.revision}`}
      selection={recycle}
      focusOrigin={recycleOrigin.current}
      current={() =>
        mounted.current &&
        currentRecycle.current === recycle &&
        (recycle.action === "archive"
          ? worktrees.snapshot().locations
          : worktrees.snapshot().archives
        ).some((item) => item === recycle.record)
      }
      onClose={() => {
        if (currentRecycle.current !== recycle) return;
        currentRecycle.current = null;
        setRecycle(null);
      }}
    />
  );
  return (
    <WorkspaceDialog
      title={S.title}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
    >
      <div className="worktree-dialog-body">
        {cwd && (
          <div className="worktree-current-location">
            <span>{S.location}</span>
            <code>{cwd}</code>
          </div>
        )}
        {target && !state.maintenanceLocked && !current() && (
          <p role="status">{S.changed}</p>
        )}
        {alertMessage && <p role="alert">{alertMessage}</p>}
        {state.operationId && (
          <section className="worktree-operation">
            <div role="status" className="worktree-operation-summary">
              <strong ref={operationHeading} tabIndex={-1}>
                {operation?.kind === "operation"
                  ? (previousCreateLabel ?? operationLabel)
                  : state.working
                    ? state.maintenanceLocked
                      ? S.recyclePreparing
                      : S.states.preparing
                    : alertMessage === S.unknown && summary === S.unknown
                      ? S.keepLocation
                      : S.unknownId}
              </strong>
              {!previousCreateLabel && summary !== alertMessage && (
                <p>{summary}</p>
              )}
              {state.maintenanceLocked && <p>{S.maintenanceHeld}</p>}
            </div>
            {resultLocation && (
              <code className="worktree-path">{resultLocation.path}</code>
            )}
            {!unknownReceipt && operationDetails}
            {createReview && (
              <p className="worktree-path">
                {createReview.branch.kind === "new"
                  ? S.newBranch
                  : S.existingBranch}{" "}
                <code>
                  {createReview.branch.kind === "new"
                    ? createReview.branch.name
                    : createReview.branch.ref}
                </code>{" "}
                <code>
                  {createReview.branch.kind === "new"
                    ? createReview.branch.startOid
                    : createReview.branch.expectedOid}
                </code>
              </p>
            )}
            <div className="worktree-actions">
              {createOwner && createReview && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => {
                    if (
                      !working.current &&
                      visibleReview.current === createReview &&
                      submittedInspection.current === submission &&
                      current()
                    )
                      void worktrees.continueCreation(
                        createOwner,
                        createReview,
                      );
                  }}
                >
                  {S.continueCreate}
                </button>
              )}
              {finishedLocation && !managing && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || state.working || !current()}
                  onClick={() =>
                    void act(async () => {
                      const latest = worktrees.snapshot();
                      if (
                        latest.operation !== operation ||
                        latest.uncertain ||
                        !latest.locations.includes(finishedLocation)
                      )
                        return;
                      await use(finishedLocation);
                    })
                  }
                >
                  {S.use}
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || state.working}
                onClick={() =>
                  void act(async () => {
                    const latest = worktrees.snapshot();
                    if (latest.operationId !== state.operationId) return;
                    const observed = latest.operation;
                    if (
                      !observed ||
                      observed.kind === "unknownOperation" ||
                      !observed.settled
                    ) {
                      if (
                        createOwner &&
                        latest.operationId &&
                        submittedInspection.current === submission &&
                        current()
                      )
                        await worktrees.checkCreation(
                          latest.operationId,
                          createOwner,
                        );
                      else await worktrees.status();
                    } else await worktrees.recheck();
                  })
                }
              >
                {S.check}
              </button>
              {(!operation ||
                operation.kind === "unknownOperation" ||
                operation.maintenanceActive ||
                !operation.settled) && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy || creationCancellationConfirmed(operation)}
                  onClick={() => {
                    void worktrees.cancel(state.operationId);
                  }}
                >
                  {operation?.kind === "operation" &&
                  operation.action === "remove"
                    ? S.removal.cancel
                    : maintenanceAction
                      ? S.recycleCancelRequest
                      : S.cancel}
                </button>
              )}
            </div>
            {unknownReceipt && (operationHasDetails || reviewable) && (
              <details
                key={state.operationId}
                className="worktree-operation-details"
              >
                <summary ref={operationDetailsSummary}>
                  {reviewable ? S.review : S.operationDetails}
                </summary>
                {operationDetails}
                {reviewable && (
                  <>
                    <p>
                      {settledUnknown.action === "remove"
                        ? S.removal.reviewNote
                        : maintenanceAction
                          ? S.recycleReviewNote
                          : S.reviewNote}
                    </p>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busy || state.working}
                      onClick={() => {
                        operationDetailsSummary.current?.focus();
                        void act(async () => {
                          await worktrees.acknowledge(
                            settledUnknown.operationId,
                          );
                        });
                      }}
                    >
                      {S.confirmReview}
                    </button>
                  </>
                )}
              </details>
            )}
          </section>
        )}
        {target && (
          <div className="worktree-actions worktree-location-entry">
            {!managing && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy || !current()}
                  onClick={() =>
                    void act(async () => {
                      const path = await chooseDirectory(cwd ?? undefined);
                      if (!path) return;
                      if (!current() || !target || !(await target.apply(path)))
                        throw new Error(S.changed);
                      if (mounted.current && currentTarget.current === target)
                        onClose();
                    })
                  }
                >
                  {S.ordinary}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy || !canBegin || !current()}
                  aria-describedby={
                    repositoryBlock ? repositoryBlockId : undefined
                  }
                  onClick={(event) => {
                    const origin = event.currentTarget;
                    void act(async () => {
                      const path = await chooseDirectory(cwd ?? undefined);
                      if (!path || !current()) return;
                      const result = await worktrees.inspect(path);
                      if (current())
                        setSelection({
                          inspection: result,
                          origin,
                          afterCreateId: finishedCreateId,
                        });
                    });
                  }}
                >
                  {S.inspect}
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-text worktree-management-toggle"
              onClick={() => {
                if (managing) {
                  currentRecycle.current = null;
                  currentRemoval.current = null;
                  currentRecovering.current = null;
                  forgettingRef.current = null;
                  setRecycle(null);
                  setRemoval(null);
                  setRecovering(null);
                  setForgetting(null);
                }
                setShowManagement(!managing);
              }}
            >
              {managing ? S.backToLocation : S.manageView}
            </button>
            {!managing && repositoryBlock && (
              <p id={repositoryBlockId} className="worktree-entry-notice">
                {repositoryBlock}
              </p>
            )}
          </div>
        )}
        {inspection && !retiredInspection && (
          <div hidden={managing}>
            <WorktreeCreateForm
              key={inspection.inspectionId}
              inspection={inspection}
              focusOrigin={selection.origin}
              branchVersion={
                operation?.kind === "operation" && operation.settled
                  ? operation.operationId + ":" + operation.state
                  : undefined
              }
              disabled={busy || !canBegin || managing}
              current={current}
              onCreate={(input) =>
                submitInspection((owner) =>
                  worktrees.create(input, current, owner),
                )
              }
              onAdopt={(path) =>
                submitInspection(() =>
                  worktrees.adopt(inspection.inspectionId, path, current),
                )
              }
            />
          </div>
        )}
        <div className="worktree-actions worktree-list-heading">
          <h3>{S.manage}</h3>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy || state.loading || state.working}
            onClick={() => void worktrees.load()}
          >
            {S.refresh}
          </button>
        </div>
        {managing && recovering && (
          <WorktreeRecoveryForm
            key={recovering.id + ":" + recovering.revision}
            recovery={recovering}
            current={() =>
              mounted.current &&
              currentRecovering.current === recovering &&
              !draftPersistence.snapshot().interactionLocked &&
              worktrees.snapshot().recoveries.includes(recovering)
            }
            onClose={() =>
              setRecovering((old) => (old === recovering ? null : old))
            }
          />
        )}
        {managing && removal && (
          <WorktreeRemovalReview
            key={`remove:${removal.id}:${removal.revision}`}
            archive={removal}
            current={() =>
              mounted.current &&
              currentRemoval.current === removal &&
              worktrees.snapshot().archives.includes(removal)
            }
            onClose={() => setRemoval((old) => (old === removal ? null : old))}
          />
        )}
        {state.loading && <p role="status">{S.loading}</p>}
        {state.ready && !locations.length && (
          <p className="worktree-empty">{S.empty}</p>
        )}
        <ul className="worktree-list worktree-locations" aria-label={S.manage}>
          {locations.map((location) => (
            <li
              key={location.id}
              onKeyDownCapture={(event) => {
                if (
                  event.key !== "Escape" ||
                  event.nativeEvent.isComposing ||
                  event.defaultPrevented ||
                  forgettingRef.current !== location ||
                  working.current
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                cancelForget(event.currentTarget);
              }}
            >
              <span>
                <strong>{location.branch ?? S.currentCommit}</strong>
                <span className="worktree-path">{location.path}</span>
                {target && current() && cwd === location.path && (
                  <small>当前草稿</small>
                )}
                {(managing || location.availability !== "verified") && (
                  <small>
                    {managing &&
                      (location.ownership === "created"
                        ? S.created
                        : S.existing)}
                    {managing && location.availability !== "verified" && " · "}
                    {location.availability === "missing"
                      ? S.missing
                      : location.availability === "changed"
                        ? S.replaced
                        : location.availability === "unknown"
                          ? S.unverified
                          : null}
                  </small>
                )}
              </span>
              <div className="worktree-actions">
                {!managing && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || state.working || !current()}
                    onClick={() =>
                      void act(async () => {
                        if (needsCheck(location)) {
                          await worktrees.check(location);
                          return;
                        }
                        await use(location);
                      })
                    }
                  >
                    {needsCheck(location) ? S.check : S.use}
                  </button>
                )}
                {managing && (
                  <details
                    className="worktree-location-options"
                    onKeyDown={(event) => {
                      if (
                        event.key === "Escape" &&
                        !event.nativeEvent.isComposing &&
                        event.currentTarget.open
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        event.currentTarget.open = false;
                        event.currentTarget.querySelector("summary")?.focus();
                      }
                    }}
                    onToggle={(event) => {
                      if (
                        !event.currentTarget.open &&
                        forgettingRef.current === location
                      ) {
                        forgettingRef.current = null;
                        setForgetting(null);
                      }
                    }}
                  >
                    <summary
                      aria-label={`管理 ${location.branch ?? S.currentCommit} · ${location.path}`}
                    >
                      管理
                    </summary>
                    <div className="worktree-location-menu">
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={busy || state.working}
                        onClick={() =>
                          void act(async () => {
                            await worktrees.check(location);
                          })
                        }
                      >
                        {S.check}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={busy || state.working}
                        onClick={(event) => {
                          if (
                            !mounted.current ||
                            working.current ||
                            !worktrees.snapshot().locations.includes(location)
                          )
                            return;
                          forgetOrigin.current = event.currentTarget;
                          forgettingRef.current = location;
                          setForgetting(location);
                        }}
                      >
                        {S.forget}
                      </button>
                      {location.ownership === "created" && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={busy || !canBegin}
                          onClick={(event) => {
                            if (
                              canManage() &&
                              worktrees
                                .snapshot()
                                .locations.includes(location) &&
                              currentRecycle.current?.record !== location
                            ) {
                              recycleOrigin.current = event.currentTarget;
                              setRecovering(null);
                              setRemoval(null);
                              setRecycle({
                                action: "archive",
                                record: location,
                              });
                            }
                          }}
                        >
                          {S.archive}
                        </button>
                      )}
                    </div>
                  </details>
                )}
              </div>
              {recycle?.action === "archive" &&
                recycle.record.id === location.id &&
                recycleReview}
              {forgetting === location && (
                <div className="worktree-forget-confirm">
                  <p>{S.forgetNote}</p>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy || state.working}
                    onClick={() =>
                      void act(async () => {
                        if (
                          forgettingRef.current !== location ||
                          !worktrees.snapshot().locations.includes(location)
                        )
                          return;
                        await worktrees.forget(location);
                        if (mounted.current) setForgetting(null);
                      })
                    }
                  >
                    {S.forget}
                  </button>
                  <button
                    type="button"
                    className="btn btn-text worktree-forget-cancel"
                    disabled={busy || state.working}
                    onClick={(event) => {
                      const row = event.currentTarget.closest("li");
                      if (row && forgettingRef.current === location)
                        cancelForget(row);
                    }}
                  >
                    取消
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {managing && state.archives.length > 0 && (
          <section>
            <h3>{S.archived}</h3>
            <p>{S.archivedNote}</p>
            <ul className="worktree-list">
              {state.archives.map((archive) => (
                <li key={archive.id}>
                  <span>
                    <strong>{archive.branch ?? S.currentCommit}</strong>
                    <span className="worktree-path">
                      {archive.originalPath}
                    </span>
                    <span className="worktree-path">
                      {archive.retainedPath}
                    </span>
                  </span>
                  <div className="worktree-actions">
                    {archive.availability !== "verified" && (
                      <p>{S.archiveUnconfirmed}</p>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busy || state.working || state.loading}
                      onClick={() =>
                        void act(async () => {
                          await worktrees.checkArchive(archive);
                        })
                      }
                    >
                      {S.checkArchive}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={
                        busy || !canBegin || archive.availability !== "verified"
                      }
                      onClick={(event) => {
                        if (
                          canManage() &&
                          archive.availability === "verified" &&
                          worktrees.snapshot().archives.includes(archive) &&
                          currentRecycle.current?.record !== archive
                        ) {
                          recycleOrigin.current = event.currentTarget;
                          setRecovering(null);
                          setRemoval(null);
                          setRecycle({ action: "restore", record: archive });
                        }
                      }}
                    >
                      {S.restore}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={
                        busy || !canBegin || archive.availability !== "verified"
                      }
                      onClick={() => {
                        if (
                          canManage() &&
                          archive.ownership === "created" &&
                          archive.availability === "verified" &&
                          worktrees.snapshot().archives.includes(archive)
                        ) {
                          setRecovering(null);
                          setRecycle(null);
                          setRemoval(archive);
                        }
                      }}
                    >
                      {S.removal.open}
                    </button>
                  </div>
                  {recycle?.action === "restore" &&
                    recycle.record.id === archive.id &&
                    recycleReview}
                </li>
              ))}
            </ul>
          </section>
        )}
        {managing && (
          <WorktreeRecoveries
            recoveries={state.recoveries}
            disabled={busy || state.working || state.loading}
            recoveryDisabled={!canBegin}
            onRecover={(recovery) => {
              if (
                canManage() &&
                recovery.availability === "verified" &&
                worktrees.snapshot().recoveries.includes(recovery)
              ) {
                setRecycle(null);
                setRemoval(null);
                setRecovering(recovery);
              }
            }}
            onCheck={(r) => void act(() => worktrees.checkRecovery(r))}
          />
        )}
        {state.materials.length > 0 && (
          <section>
            <h3>{S.materials}</h3>
            <p>{S.materialsNote}</p>
            <ul className="worktree-list">
              {state.materials.map((material) => (
                <li key={material.operationId}>
                  <span className="worktree-path">{material.path}</span>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy || !canBegin || !current()}
                    onClick={() =>
                      void act(async () => {
                        if (!current()) return;
                        const result = await worktrees.inspect(material.path);
                        if (!current()) return;
                        if (
                          result.repositoryRoot !== material.repositoryRoot ||
                          result.root !== material.path ||
                          !result.trees.some(
                            (tree) => tree.path === material.path,
                          )
                        )
                          throw new Error(S.changed);
                        setSelection({ inspection: result });
                        setShowManagement(false);
                      })
                    }
                  >
                    {S.check}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <details className="worktree-about">
          <summary>关于工作树</summary>
          <p>{S.note}</p>
        </details>
      </div>
    </WorkspaceDialog>
  );
}
