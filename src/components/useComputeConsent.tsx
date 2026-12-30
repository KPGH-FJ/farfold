import { useEffect, useRef, useState } from "react";
import type { AgentCardModel } from "../runtime/agents";
import {
  getComputeResources,
  subscribeComputeChanges,
  type ComputeSnapshot,
  type ComputeRule,
} from "../runtime/compute";
import { listCredentials, type Credential } from "../runtime/credentials";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
} from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import type { sendAutomaticConversation } from "../runtime/task_intent";
import { describePath, serviceOrigin } from "./useComputeResources";
import { WorkspaceDialog } from "./WorkspaceDialog";

const S = STRINGS.compute;
const O = S.once;
type Confirm = NonNullable<
  Parameters<typeof sendAutomaticConversation>[0]["confirm"]
>;
type Request = Parameters<Confirm>[0];
type Target = {
  request: Request;
  label: string;
  destination: string;
  program?: string | null;
  revision: string;
};
type Choice = Target & { files: string[]; finish: (approved: boolean) => void };

function stricter(global: ComputeRule, folder?: ComputeRule) {
  if (
    (global !== "allow" && global !== "ask") ||
    (folder !== undefined && folder !== "allow" && folder !== "ask")
  )
    return "deny";
  if (global === "ask" || folder === "ask") return "ask";
  return "allow";
}

/** Only the executor can nominate a target. A second unanswered rule,
 * changed source or missing identity cannot be repaired by a dialog. */
export function consentTarget(
  request: Request,
  snapshot: ComputeSnapshot,
  services: Credential[],
  agents: AgentCardModel[],
): Target | null {
  if (
    !snapshot.automatic ||
    !request.source ||
    !request.pathId ||
    !request.serviceRevision ||
    !request.cwd ||
    (request.permission !== "payment" && request.permission !== "external")
  )
    return null;
  const matches = snapshot.paths.filter(
    (path) => path.pathId === request.pathId,
  );
  const path = matches[0];
  if (
    matches.length !== 1 ||
    !path.sourceVerified ||
    path.source !== request.source ||
    path.paused ||
    path.access !== "automatic" ||
    path.agentId !== request.agentId ||
    path.serviceId !== request.serviceId ||
    path.model !== request.model ||
    path.serviceRevision !== request.serviceRevision
  )
    return null;
  const scope = snapshot.scopes.find((item) => item.workspace === request.cwd);
  const paid = stricter(path.paid, scope?.paid);
  const external = stricter(path.external, scope?.external);
  if (
    request.permission === "payment"
      ? paid !== "ask" || external !== "allow"
      : external !== "ask" || paid !== "allow"
  )
    return null;
  if (
    request.cost &&
    (request.cost.currency !== "USD" ||
      !Number.isSafeInteger(request.cost.minor) ||
      request.cost.minor < 0)
  )
    return null;
  const { agent, service, label } = describePath(path, services, agents);
  if (!agent || !service) return null;
  const destination = serviceOrigin(service);
  if (destination === S.unknown) return null;
  return {
    request,
    label,
    destination,
    program: agent.programPath,
    revision: snapshot.revision,
  };
}

export function useComputeConsent(agents: AgentCardModel[]) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const cards = useRef(agents);
  cards.current = agents;
  useEffect(() => () => pending.current?.(), []);
  function ask(
    request: Request,
    signal: AbortSignal,
    draft: ComposerDraft,
    current: () => boolean,
  ): Promise<boolean> {
    if (pending.current || typeof document === "undefined")
      return Promise.resolve(false);
    const valid = () =>
      current() &&
      !signal.aborted &&
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      composerDrafts.read("new") === draft;
    if (!valid()) return Promise.resolve(false);
    return new Promise((resolve) => {
      const cancel = () => finish(false);
      const check = () => {
        if (!valid()) cancel();
      };
      const off = [
        subscribeComputeChanges(cancel),
        composerDrafts.subscribe(check),
        draftPersistence.subscribe(check),
      ];
      signal.addEventListener("abort", cancel);
      window.addEventListener("blur", cancel);
      document.addEventListener("visibilitychange", check);
      pending.current = cancel;
      function finish(approved: boolean) {
        if (pending.current !== cancel) return;
        pending.current = null;
        off.forEach((stop) => stop());
        window.removeEventListener("blur", cancel);
        document.removeEventListener("visibilitychange", check);
        signal.removeEventListener("abort", cancel);
        setChoice(null);
        resolve(approved && valid());
      }
      const read = async () =>
        consentTarget(
          request,
          ...(await Promise.all([getComputeResources(), listCredentials()])),
          cards.current,
        );
      void read()
        .then((target) => {
          if (!target || pending.current !== cancel || !valid())
            return cancel();
          let reviewing = false;
          const decide = (approved: boolean) => {
            if (!approved || !valid()) return cancel();
            if (reviewing || pending.current !== cancel) return;
            reviewing = true;
            void read()
              .then((next) =>
                finish(
                  !!next &&
                    next.revision === target.revision &&
                    next.label === target.label &&
                    next.destination === target.destination &&
                    next.program === target.program,
                ),
              )
              .catch(cancel);
          };
          setChoice({
            ...target,
            files: draft.attachments.map((file) => file.name),
            finish: decide,
          });
        })
        .catch(cancel);
    });
  }
  const dialog = choice && (
    <WorkspaceDialog
      title={O[choice.request.permission]}
      onClose={() => choice.finish(false)}
    >
      <div className="workspace-dialog-body compute-review">
        <p>{O.scope}</p>
        <strong>{choice.label}</strong>
        {choice.program && (
          <span>
            {STRINGS.access.pathDetails} · {choice.program}
          </span>
        )}
        <span>
          {O.directory} · {choice.request.cwd}
        </span>
        <span>
          {S.destinations} · {choice.destination}
        </span>
        <p>{O.materials}</p>
        {!!choice.files.length && (
          <ul aria-label={O.files}>
            {choice.files.map((file, index) => (
              <li key={index}>{file}</li>
            ))}
          </ul>
        )}
        <span>
          {S.costSource} · {choice.request.source}
        </span>
        <strong>
          {choice.request.cost
            ? O.limit + " · USD " + (choice.request.cost.minor / 100).toFixed(2)
            : O.unknown}
        </strong>
      </div>
      <footer>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => choice.finish(false)}
        >
          {O.decline}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => choice.finish(true)}
        >
          {O.allow}
        </button>
      </footer>
    </WorkspaceDialog>
  );
  return { ask, dialog, cancel: () => pending.current?.() };
}
