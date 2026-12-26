import { WORKTREE_STRINGS as S } from "./worktree_strings";
import type {
  WorktreeList,
  WorktreeLocation,
  WorktreeReply,
} from "./worktree_types";

type Decision = "accept" | "wait" | "stop";
export type CreationCheck = (list: WorktreeList) => Decision;

export function creationCancellationConfirmed(
  reply: WorktreeReply | null | undefined,
) {
  return (
    reply?.kind === "operation" &&
    reply.action === "create" &&
    reply.cancelRequested &&
    (reply.state === "cancelling" || reply.settled)
  );
}

// A live prepare must prove the exact destination before either start path.
// Older catalogue entries may lack a target and remain readable for review.
export function matchesPreparedCreation(
  receipt: WorktreeReply,
  targetPath: string,
) {
  return (
    receipt.kind === "operation" &&
    receipt.action === "create" &&
    receipt.state === "prepared" &&
    !receipt.settled &&
    !receipt.cancelRequested &&
    !receipt.maintenanceActive &&
    !receipt.code &&
    !receipt.location &&
    receipt.targetPath === targetPath
  );
}

export function savedRecheck(
  old: WorktreeReply | null,
  locations: readonly WorktreeLocation[],
): CreationCheck | undefined {
  if (
    old?.kind !== "operation" ||
    old.action !== "create" ||
    !old.settled ||
    old.state !== "unknown" ||
    old.reviewed ||
    old.cancelRequested ||
    !old.location ||
    old.location.id !== old.operationId
  )
    return;
  const id = old.operationId;
  const saved = locations.find((row) => row.id === id);
  if (!saved || saved.ownership !== "created") return;
  const revision = Math.max(saved.revision, old.location.revision);
  return ({ operation: op, locations }) => {
    if (
      op?.operationId !== id ||
      op.action !== "create" ||
      op.reviewed ||
      op.cancelRequested
    )
      return "stop";
    if (op.state === "unknown" && op.settled && op.code === old.code)
      return "wait";
    const location = op.location;
    const row = locations.find((item) => item.id === id);
    if (
      op.state !== "ready" ||
      !location ||
      !row ||
      location.revision <= revision ||
      row.revision !== location.revision ||
      row.availability !== "verified" ||
      row.branch !== location.branch ||
      row.headOid !== location.headOid
    )
      return "stop";
    return "accept";
  };
}

// A catalogue is published to subscribers immediately. Validate its creation
// receipt before publishing any row, including on archive and recovery checks.
export function validateCreationResult(
  reply: WorktreeReply,
  savedLocations: readonly WorktreeLocation[],
  intent: { id: string; createTarget?: string } | null,
  catalogue?: readonly WorktreeLocation[],
) {
  if (reply.kind !== "operation" || reply.action !== "create") return;
  const { operationId: id, location } = reply;
  const listed = catalogue?.find((item) => item.id === id);
  const saved = savedLocations.find((item) => item.id === id);
  const target = intent?.id === id ? intent.createTarget : undefined;
  // A later location check may change the branch, HEAD and availability.
  // Only the native identity and the selected destination must stay fixed.
  const row = location ?? listed;
  if (!row) return;
  // A live create cannot add a row before completion. After a failed
  // recheck, unknown can still carry the saved row in the catalogue alone.
  if (
    !location &&
    target !== undefined &&
    !(reply.state === "unknown" && reply.settled)
  )
    throw new Error(S.unknown);
  if (
    row.id !== id ||
    row.ownership !== "created" ||
    (target !== undefined && row.path !== target) ||
    (reply.targetPath !== undefined && row.path !== reply.targetPath) ||
    [saved, listed].some(
      (other) =>
        other &&
        (row.path !== other.path ||
          row.repositoryRoot !== other.repositoryRoot ||
          row.ownership !== other.ownership),
    ) ||
    (location && catalogue && !listed) ||
    (location && reply.state === "ready" && reply.code !== undefined) ||
    (location &&
      reply.state !== "ready" &&
      !(reply.state === "unknown" && (catalogue ? listed : saved)))
  )
    throw new Error(S.unknown);
}
