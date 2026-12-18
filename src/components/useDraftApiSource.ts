import { useEffect, useRef, useState } from "react";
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

// Only pre-handoff reads belong to the visible editor. Leaving it must
// release the send attempt without waiting for an obsolete IPC result.
export function useDraftServiceCheck({
  service,
  pair,
  active,
  selectionEpoch,
  current,
  review,
}: {
  service: ServiceChoice | null;
  pair: string;
  active: boolean;
  selectionEpoch: { readonly current: number };
  current: () => boolean;
  review: () => void;
}) {
  const pending = useRef(new Set<() => void>());
  useEffect(() => {
    const reads = pending.current;
    return () => {
      reads.forEach((cancel) => cancel());
      reads.clear();
    };
  }, [pair, active]);
  const verify = (items: Credential[], epoch: number) => {
    if (!current() || selectionEpoch.current !== epoch)
      throw new Error(R.selectionReview);
    if (service && !serviceSelectionIsCurrent(service, items)) {
      review();
      throw new Error(R.selectionReview);
    }
  };
  const read = () => listCredentials().catch(() => []);
  return {
    async requireCurrentService(ownsPreparation?: () => boolean) {
      if (!service) return;
      const epoch = selectionEpoch.current;
      const items = await read();
      // A newer preparation may already have confirmed the same selection.
      if (ownsPreparation && !ownsPreparation())
        throw new Error(R.selectionReview);
      verify(items, epoch);
    },
    async checkFirstSend(ownsEditor: (() => boolean) | null) {
      const epoch = selectionEpoch.current;
      const items = await new Promise<Credential[] | null>((resolve) => {
        const cancel = () => resolve(null);
        pending.current.add(cancel);
        void read().then((result) => {
          pending.current.delete(cancel);
          resolve(result);
        });
      });
      if (!items || (ownsEditor && !ownsEditor())) return false;
      verify(items, epoch);
      return true;
    },
  };
}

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
  unavailable?: boolean;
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
      unavailable: true,
      retry: () => setRetry((value) => value + 1),
    };
  const { credential } = result;
  const unavailable =
    !credential || !serviceSelectionIsCurrent(selection, [credential]);
  return {
    label: credential?.label ?? STRINGS.service.unavailable,
    unavailable,
    notice: unavailable ? R.selectionReview : null,
  };
}
