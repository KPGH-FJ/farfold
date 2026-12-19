import { useEffect, useRef, useState } from "react";
import { draftPersistence } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import type { UiNotice } from "../runtime/ui_error";
import { DraftLocationOwner } from "../runtime/draft_location_owner";
import type { useWorkPolicy } from "../runtime/work_policy";
import type { WorkLocationIntent } from "./WorktreeDialog";

/** A transient choice belongs to one unchanged new-conversation draft. */
export function useDraftWorkLocation(options: {
  context: string;
  active: boolean;
  allowed: () => boolean;
  onBegin: () => void;
  onApply: (path: string) => void;
}) {
  const owner = useRef(new DraftLocationOwner());
  owner.current.observe(options.context, options.active);
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => () => owner.current.retire(), []);
  const begin = (): WorkLocationIntent | null => {
    if (!latest.current.allowed()) return null;
    latest.current.onBegin();
    const token = owner.current.begin();
    const isCurrent = () =>
      owner.current.owns(token) && latest.current.allowed();
    return {
      isCurrent,
      apply: async (path) => {
        if (!isCurrent()) return false;
        await draftPersistence.flush();
        if (!isCurrent()) return false;
        owner.current.retire();
        latest.current.onApply(path);
        await draftPersistence.flush();
        return true;
      },
    };
  };
  return { owner, begin };
}

/** Keep the failed folder's recovery controls in place while its policy is reread. */
export function useDraftFolderRecheck(
  folder: string | null,
  work: Pick<ReturnType<typeof useWorkPolicy>, "ready" | "error" | "retry">,
) {
  const [checkingFolder, setCheckingFolder] = useState<string | null>(null);
  const rechecking =
    checkingFolder !== null &&
    checkingFolder === folder &&
    !work.ready &&
    !work.error;
  useEffect(() => {
    if (checkingFolder && !rechecking) setCheckingFolder(null);
  }, [checkingFolder, rechecking]);
  return {
    rechecking,
    recheck: () => {
      setCheckingFolder(folder);
      work.retry();
    },
  };
}

const pickerFailure = { message: STRINGS.repair.directoryFailed };

/** Cancelling a retried picker must reveal any unresolved preparation error. */
export function useDraftLocationFeedback() {
  const [problem, setProblem] = useState<UiNotice | null>(null);
  const [pickerFailed, setPickerFailed] = useState(false);
  function setDraftError(error: UiNotice | null) {
    setPickerFailed(false);
    setProblem(error);
  }
  return {
    draftError: pickerFailed ? pickerFailure : problem,
    // An older preparation can finish while the picker still needs a retry.
    setPreparationError: setProblem,
    setDraftError,
    pickerFailed,
    setPickerFailed,
  };
}
