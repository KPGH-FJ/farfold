import { useEffect, useRef, useState } from "react";
import { serviceSelectionIsCurrent } from "../runtime/conversation_actions";
import {
  getServiceCapabilities,
  type ServiceCapability,
  listCredentials,
  subscribeCredentialChanges,
  type Credential,
} from "../runtime/credentials";
import { NEW_CONVERSATION_PICKER_STRINGS as S } from "../runtime/new_conversation_picker_strings";
import { REDESIGN as R } from "../runtime/redesign_strings";
import { canUseService } from "../runtime/service_capability";
import { useDraftRouteStatus } from "../runtime/session_hooks";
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
  async function verifiedCredential(ownsPreparation?: () => boolean) {
    if (!service) return;
    const epoch = selectionEpoch.current;
    const items = await read();
    // A newer preparation may already have confirmed the same selection.
    if (ownsPreparation && !ownsPreparation())
      throw new Error(R.selectionReview);
    verify(items, epoch);
    return items.find((item) => item.id === service.id);
  }
  return {
    async canPrepare(
      owns: () => boolean,
      allows: (item: Credential) => Promise<boolean>,
    ) {
      if (!service) return true;
      const item = await verifiedCredential(owns);
      return !!item && allows(item);
    },
    async requireCurrentService(ownsPreparation?: () => boolean) {
      if (service) await verifiedCredential(ownsPreparation);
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

// The display lookup may still be waiting when a fresh preparation verifies
// its own credential. Only the capability declaration is shared by both.
function useServiceRoute(
  agentId: string | null,
  retry: number,
  retire: () => void,
) {
  const { revision: route, current } = useDraftRouteStatus(
    agentId ? [agentId] : [],
  );
  const [result, setResult] = useState<{
    agentId: string;
    route: string;
    capability: ServiceCapability | null;
  } | null>(null);
  const previous = useRef({ agentId, route });
  const pending = useRef<Promise<ServiceCapability | null> | null>(null);
  useEffect(() => {
    const last = previous.current;
    previous.current = { agentId, route };
    setResult(null);
    if (!agentId) return;
    // Never carry an intent across programs, even if service and folder match.
    if (last.agentId === agentId && last.route !== route) retire();
    const read = getServiceCapabilities(agentId, true).catch(() => null);
    pending.current = read;
    void read.then((capability) => {
      if (pending.current === read) setResult({ agentId, route, capability });
    });
    return () => {
      pending.current = null;
    };
  }, [agentId, route, retry]);
  return {
    current,
    route,
    capability:
      result?.agentId === agentId && result.route === route
        ? result.capability
        : undefined,
    async allows(item: Credential) {
      const read = pending.current;
      const capability = await read;
      return (
        current() && pending.current === read && canUseService(capability, item)
      );
    },
  };
}

/** Check the restored selection without changing it or preparing a connection. */
export function useDraftApiSource(
  selection: ServiceChoice | null,
  agentId: string | null,
  retire: () => void,
) {
  const [retry, setRetry] = useState(0);
  const { capability, ...route } = useServiceRoute(
    selection ? agentId : null,
    retry,
    retire,
  );
  const source = useSavedService(selection, capability, retry, () =>
    setRetry((value) => value + 1),
  );
  return { ...source, ...route };
}

function useSavedService(
  selection: ServiceChoice | null,
  capability: ServiceCapability | null | undefined,
  retry: number,
  refresh: () => void,
): {
  label?: string;
  notice: string | null;
  unavailable?: boolean;
  retry?: () => void;
} {
  const [result, setResult] = useState<ReadResult | null>(null);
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
  const credential = "credential" in result ? result.credential : undefined;
  if ("failed" in result || capability === null)
    return {
      label: credential?.label ?? W.savedSource,
      notice: STRINGS.service.loadFailed,
      unavailable: true,
      retry: refresh,
    };
  const label = credential?.label ?? STRINGS.service.unavailable;
  if (!credential || !serviceSelectionIsCurrent(selection, [credential]))
    return { label, unavailable: true, notice: R.selectionReview };
  if (!capability) return { label, notice: S.loadingServices };
  if (!canUseService(capability, credential))
    return {
      label,
      unavailable: true,
      notice: capability.unavailableReason || S.serviceChanged,
      retry: refresh,
    };
  return { label, notice: null };
}
