import { useEffect, useRef, type MutableRefObject } from "react";
import {
  findArchivedWorkLocation,
  findWorkLocationGuidance,
  useWorkLocationGuidance,
} from "../runtime/archived_work_location";
import { worktrees } from "../runtime/worktrees";
import { ARCHIVED_WORK_LOCATION as S } from "../runtime/archived_work_location_strings";
import { WORKTREE_STRINGS as W } from "../runtime/worktree_strings";
import { ArchivedWorkLocationNotice } from "./ArchivedWorkLocationNotice";
import { ErrorNotice } from "./ErrorNotice";

export class DraftArchiveBlockedError extends Error {}

/** Keep only this cwd's observed archive barrier; a backup alone never blocks. */
export function useDraftArchiveGuard(
  cwd: string | null,
  active: boolean,
  pendingFolderSend: MutableRefObject<unknown>,
) {
  // Shared subscription and read-only cold catalogue loading.
  useWorkLocationGuidance(cwd, active);
  const slot = useRef({ cwd, blocked: false });
  if (slot.current.cwd !== cwd) slot.current = { cwd, blocked: false };
  const owner = slot.current;
  const live = useRef({ owner, active });
  live.current = { owner, active };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const read = () => {
    const state = worktrees.snapshot();
    const guidance = findWorkLocationGuidance(state, cwd);
    const fresh = guidance?.kind === "archive";
    // Conflicting entries cannot select a destination, but each is still
    // evidence against preparing or sending in this folder. A failed
    // refresh cannot lift a previously observed barrier.
    const matches =
      fresh ||
      state.archives.some(
        (archive) =>
          findArchivedWorkLocation(
            {
              ready: state.ready,
              loading: false,
              error: null,
              archives: [archive],
            },
            cwd,
          ) !== null,
      );
    if (matches) owner.blocked = true;
    else if (state.ready && !state.loading && !state.error)
      owner.blocked = false;
    const checking = Boolean(cwd && !state.ready);
    return {
      blocked: owner.blocked || checking,
      // An initial list read delays preparation. Only a failed read, an
      // archive or a worktree operation should retire the waiting send.
      cancelSend:
        owner.blocked ||
        (checking &&
          Boolean(
            state.error ||
            state.operationId ||
            state.working ||
            state.uncertain,
          )),
      fresh,
      message: owner.blocked
        ? W.draftArchiveUnconfirmed
        : state.error
          ? W.draftCatalogueFailed
          : W.draftCatalogueChecking,
      loading: state.loading,
    };
  };
  const { blocked, cancelSend, fresh, message, loading } = read();
  useEffect(() => {
    if (cancelSend) pendingFolderSend.current = null;
  }, [cancelSend, pendingFolderSend]);
  return {
    blocked,
    isBlocked: () => read().blocked,
    requireAvailable() {
      const value = read();
      if (value.blocked) {
        pendingFolderSend.current = null;
        throw new DraftArchiveBlockedError(
          value.fresh ? S.notice : value.message,
        );
      }
    },
    notice:
      !active || !blocked ? null : fresh ? (
        <ArchivedWorkLocationNotice
          cwd={cwd}
          active={active}
          message={S.notice}
        />
      ) : (
        <ErrorNotice message={message} role={loading ? "status" : "alert"}>
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              if (
                mounted.current &&
                live.current.owner === owner &&
                live.current.active &&
                !worktrees.snapshot().loading
              )
                void worktrees.load();
            }}
          >
            {W.refresh}
          </button>
        </ErrorNotice>
      ),
  };
}
