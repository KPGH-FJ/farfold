import { useEffect, useRef, useState } from "react";
import { hasConversationProgram } from "../runtime/agent_directory";
import type { AgentCardModel } from "../runtime/agents";
import type { ComputePath, ComputeSnapshot } from "../runtime/compute";
import {
  getServiceCapabilities,
  type Credential,
} from "../runtime/credentials";
import {
  draftPersistence,
  newConversationChoice,
  useComposerDraft,
} from "../runtime/drafts";
import { canUseService } from "../runtime/service_capability";
import type { ServiceChoice } from "./ServicePicker";
import {
  captureConsentDraft,
  computeFolderRules,
  reviewComputePath,
} from "./useComputeConsent";
import {
  readComputeResources,
  sameComputePath,
  servicePaused,
} from "./useComputeResources";

export interface ComputeDraftActions {
  onUseService?: (
    agentId: string,
    service: ServiceChoice,
    current: () => boolean,
  ) => void;
  readyForConversation?: (agentId: string) => boolean;
}

type SelectionContext = ComputeDraftActions & {
  cards: AgentCardModel[];
  services: Credential[];
  snapshot?: ComputeSnapshot;
  folder?: string;
  current: () => boolean;
  refresh: () => void;
};

// ServiceChoice cannot distinguish two different instances of the same
// program. Only offer a choice that resolves to one reviewed path.
function owners(snapshot?: ComputeSnapshot) {
  const ids = new Map<string, ComputePath | null>();
  const programs = new Map<string, ComputePath | null>();
  const key = (path: ComputePath) =>
    JSON.stringify([path.agentId, path.serviceId, path.model]);
  for (const path of snapshot?.paths ?? []) {
    const program = key(path);
    ids.set(path.pathId, ids.has(path.pathId) ? null : path);
    programs.set(program, programs.has(program) ? null : path);
  }
  return (path: ComputePath) => {
    const item = ids.get(path.pathId);
    return item && item === programs.get(key(path)) ? item : undefined;
  };
}

/** This action only hands a checked choice back to the original editor.
 * It never sends, grants access or replaces the Agent's saved defaults. */
export function useComputeSelection(input: SelectionContext) {
  const { cards, services, snapshot, folder, current, refresh } = input;
  const latest = useRef(input);
  latest.current = input;
  const draft = useComposerDraft("new");
  const original = captureConsentDraft("new", draft);
  const selection = JSON.stringify(newConversationChoice);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const attempt = useRef<{ pending: boolean } | null>(null);
  const view = useRef(0);
  const originalView = view.current;
  const retire = () => {
    view.current++;
    attempt.current = null;
    setChecking(null);
    setFailed(false);
  };
  const active = !!input.onUseService;
  useEffect(() => {
    if (!active) retire();
  }, [active]);
  useEffect(
    () => () => {
      attempt.current = null;
    },
    [],
  );
  const rules =
    newConversationChoice.cwd && !folder
      ? null
      : computeFolderRules(snapshot, folder);
  const free = () =>
    originalView === view.current &&
    !draft.sendPending &&
    !draft.pendingConversation &&
    !draftPersistence.snapshot().interactionLocked &&
    original() &&
    JSON.stringify(newConversationChoice) === selection;
  const ownerFor = input.onUseService && free() ? owners(snapshot) : null;
  const review = (path: ComputePath) => {
    const item = reviewComputePath(path, services, cards, rules, true);
    const agentId = path.agentId;
    const installed = !!item.agent && hasConversationProgram(item.agent);
    const prepared = installed && !!input.readyForConversation?.(agentId);
    const enabled = prepared && item.selectable && ownerFor?.(path) === path;
    async function choose() {
      if (
        !enabled ||
        !snapshot ||
        attempt.current?.pending ||
        !current() ||
        !free()
      )
        return;
      const owner = { pending: true };
      attempt.current = owner;
      setFailed(false);
      setChecking(path.pathId);
      const interrupted = draftPersistence.captureInteractionInterruption();
      const valid = () =>
        attempt.current === owner &&
        !interrupted() &&
        free() &&
        current() &&
        latest.current.current() &&
        latest.current.folder === folder &&
        !!latest.current.onUseService &&
        !!latest.current.readyForConversation?.(agentId);
      try {
        const [next, capability] = await Promise.all([
          readComputeResources(),
          getServiceCapabilities(agentId, true),
        ]);
        if (!valid()) return;
        const target = owners(next.snapshot)(path);
        const fresh =
          target &&
          reviewComputePath(
            target,
            next.services,
            latest.current.cards,
            computeFolderRules(next.snapshot, folder),
            true,
          );
        if (
          !target ||
          !sameComputePath(target, path) ||
          !fresh?.selectable ||
          !fresh.service ||
          servicePaused(next.snapshot, next.services, fresh.service) !==
            false ||
          !fresh.agent ||
          !hasConversationProgram(fresh.agent) ||
          !next.snapshot.revision ||
          next.snapshot.revision !== snapshot.revision ||
          fresh.label !== item.label ||
          fresh.destination !== item.destination ||
          fresh.agent.programPath !== item.agent?.programPath ||
          !canUseService(capability, fresh.service)
        ) {
          setFailed(true);
          refresh();
          return;
        }
        latest.current.onUseService?.(
          agentId,
          {
            id: target.serviceId,
            model: target.model,
            revision: target.serviceRevision,
          },
          valid,
        );
      } catch {
        if (valid()) {
          setFailed(true);
          refresh();
        }
      } finally {
        owner.pending = false;
        if (attempt.current === owner) setChecking(null);
      }
    }
    return {
      ...item,
      prepared,
      choose: enabled ? choose : undefined,
    };
  };
  return { review, checking, failed, retire };
}
