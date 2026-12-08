import { useEffect, useState } from "react";
import { serviceSelectionIsCurrent } from "../runtime/conversation_actions";
import {
  listCredentials,
  subscribeCredentialChanges,
  type Credential,
} from "../runtime/credentials";
import { NEW_CONVERSATION_PICKER_STRINGS as S } from "../runtime/new_conversation_picker_strings";
import { REDESIGN as R } from "../runtime/redesign_strings";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import type { ServiceChoice } from "./ServicePicker";

type ReadResult =
  | {
      selection: ServiceChoice;
      // null is a successful read in which the selected service no longer exists.
      credential: Credential | null;
    }
  | { selection: ServiceChoice; failed: true };

/** Check the restored selection without changing it or preparing a connection. */
export function useDraftApiSource(selection: ServiceChoice | null): {
  label?: string;
  notice: string | null;
  retry?: () => void;
} {
  const [result, setResult] = useState<ReadResult | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!selection) return;
    let current = true;
    let revision = 0;
    const read = () => {
      const request = ++revision;
      setResult(null);
      void listCredentials()
        .then((items) => {
          if (current && request === revision) {
            const credential =
              items.find((item) => item.id === selection.id) ?? null;
            setResult({ selection, credential });
          }
        })
        .catch(() => {
          if (current && request === revision)
            setResult({ selection, failed: true });
        });
    };
    const unsubscribe = subscribeCredentialChanges(read);
    read();
    return () => {
      current = false;
      unsubscribe();
    };
  }, [selection, retry]);

  if (!selection) return { label: undefined, notice: null };
  if (result?.selection !== selection)
    return { label: W.savedSource, notice: S.loadingServices };
  if ("failed" in result)
    return {
      label: W.savedSource,
      notice: STRINGS.service.loadFailed,
      retry: () => setRetry((value) => value + 1),
    };
  const { credential } = result;
  return {
    label: credential?.label ?? STRINGS.service.unavailable,
    notice:
      credential && serviceSelectionIsCurrent(selection, [credential])
        ? null
        : R.selectionReview,
  };
}
