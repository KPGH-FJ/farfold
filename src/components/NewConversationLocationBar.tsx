import { CaretDownIcon, FolderSimpleIcon, XIcon } from "@phosphor-icons/react";
import { basename } from "../runtime/sessions";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import type { WorkLocationIntent } from "../runtime/worktree_management";
import type { PreparationDraftTarget } from "../runtime/draft_preparation";
import { WorkLocationPicker } from "./WorkLocationPicker";
import { WorktreePreparationControl } from "./WorktreePreparationControl";
import type { ReactNode } from "react";
import "./NewConversationLocationBar.css";

export function NewConversationLocationBar({
  folder,
  active,
  disabled,
  preparationDisabled,
  folderRecovery,
  onPick,
  onClear,
  beginWorkLocation,
  beginPreparation,
  openAction,
}: {
  folder: string | null;
  active: boolean;
  disabled: boolean;
  preparationDisabled: boolean;
  folderRecovery?: {
    folder: string;
    message: string;
    onRecheck: () => void;
    rechecking?: boolean;
  };
  onPick: () => void;
  onClear: () => void;
  beginWorkLocation: () => WorkLocationIntent | null;
  beginPreparation: () => PreparationDraftTarget | null;
  openAction?: ReactNode;
}) {
  const recovery =
    folder && folderRecovery?.folder === folder ? folderRecovery : null;
  const blocked = !active || disabled;
  return (
    <div
      className="workspace-folder-bar"
      data-folder-recovery={recovery ? true : undefined}
      role="group"
      aria-label={W.workingFolder}
    >
      {recovery && (
        <div className="workspace-folder-recovery-status" role="status">
          <FolderSimpleIcon size={17} aria-hidden="true" />
          <div>
            <strong title={recovery.folder}>
              <bdi>{basename(recovery.folder) || recovery.folder}</bdi>
            </strong>
            <p>{recovery.message}</p>
          </div>
        </div>
      )}
      <div className="workspace-location-selection">
        <button
          type="button"
          className={
            recovery
              ? "btn btn-text workspace-folder-replace"
              : `workspace-folder-button${folder ? " selected" : ""}`
          }
          aria-label={folder ? W.changeFolder : W.folder}
          title={folder ?? undefined}
          disabled={blocked}
          onClick={onPick}
        >
          {recovery ? (
            W.changeFolder
          ) : (
            <>
              <FolderSimpleIcon size={16} aria-hidden="true" />
              <span>{folder ? basename(folder) : W.folder}</span>
              <CaretDownIcon size={12} aria-hidden="true" />
            </>
          )}
        </button>
        {recovery && (
          <button
            type="button"
            className="btn btn-text workspace-folder-recheck"
            disabled={blocked || recovery.rechecking}
            onClick={recovery.onRecheck}
          >
            {recovery.rechecking ? "正在检查…" : "重新检查"}
          </button>
        )}
        {folder && (
          <button
            type="button"
            className="workspace-folder-clear icon-btn"
            aria-label={W.clearFolder}
            disabled={blocked}
            onClick={onClear}
          >
            <XIcon size={14} />
          </button>
        )}
      </div>
      <div
        className="workspace-location-actions"
        role="group"
        aria-label={W.locationOptions}
      >
        <WorkLocationPicker
          cwd={folder}
          disabled={blocked}
          begin={beginWorkLocation}
        />
        {folder && !recovery && (
          <WorktreePreparationControl
            disabled={blocked || preparationDisabled}
            begin={beginPreparation}
          />
        )}
      </div>
      {openAction}
    </div>
  );
}
