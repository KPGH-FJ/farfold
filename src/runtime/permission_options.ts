import type { PendingPermission, PermissionOption } from "./session_types";
import { STRINGS } from "./strings";

const PERMISSION_UNDO_MS = 5000;

export function permissionUndoDeadline(undoable: boolean) {
  return undoable ? performance.now() + PERMISSION_UNDO_MS : undefined;
}

export function permissionUndoMsLeft(until: number | undefined) {
  return until === undefined
    ? 0
    : Math.max(0, Math.ceil(until - performance.now()));
}

/** Reply identity is separate from the meaning of an unfamiliar choice kind. */
export function permissionDecision(
  option: PermissionOption,
): NonNullable<PendingPermission["decision"]> {
  const allow =
    option.kind === "allow_once" || option.kind === "allow_always"
      ? true
      : option.kind === "reject_once" || option.kind === "reject_always"
        ? false
        : null;
  return {
    optionId: option.optionId,
    label:
      allow === true
        ? STRINGS.thread.approved(option.name)
        : allow === false
          ? STRINGS.thread.rejected
          : STRINGS.thread.permissionChoiceSubmitted(
              option.name || option.optionId,
            ),
    allow,
    undoable: option.kind === "allow_always",
  };
}

/** An ID must select exactly one advertised choice, without type coercion. */
export function selectablePermissionOption(
  options: PermissionOption[],
  option: PermissionOption,
): boolean {
  return (
    !option.invalidId &&
    options.filter(
      (candidate) =>
        !candidate.invalidId && candidate.optionId === option.optionId,
    ).length === 1
  );
}
