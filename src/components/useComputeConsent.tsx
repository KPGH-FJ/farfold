import { useEffect, useRef, useState, type RefObject } from "react";
import type { AgentCardModel } from "../runtime/agents";
import {
  getComputeResources,
  subscribeComputeChanges,
  type ComputePath,
  type ComputeLimits,
  type ComputeSnapshot,
  type ComputeRule,
} from "../runtime/compute";
import { listCredentials, type Credential } from "../runtime/credentials";
import { credentialEndpointIssue } from "../runtime/credential_editor";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
} from "../runtime/drafts";
import {
  isLocalProgramPath,
  localDrivePathComponents,
} from "../runtime/file_paths";
import { STRINGS } from "../runtime/strings";
import { QUEUED_CONSENT as Q } from "../runtime/queued_consent_strings";
import type { PromptBlock } from "../runtime/session_types";
import type { sendAutomaticConversation } from "../runtime/task_intent";
import { queuedConsentMaterial } from "./queuedConsent";
import {
  describePath,
  hasVerifiedSource,
  serviceOrigin,
} from "./useComputeResources";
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
  instanceId: string;
  pathRevision: string;
};
type Material = {
  files: string[];
  queuedText?: string;
  unchanged: () => boolean;
  released?: () => boolean;
};
type Choice = Target &
  Pick<Material, "files" | "queuedText"> & {
    finish: (approved: boolean) => void;
    returnFocusRef?: RefObject<HTMLElement | null>;
    returnFocusWhen: () => boolean;
  };

type Rules = ComputeLimits;
const unrestricted: Rules = { paid: "allow", external: "allow" };
function stricter(a: ComputeRule, b: ComputeRule): ComputeRule {
  if (a === "deny" || b === "deny") return "deny";
  return a === "ask" || b === "ask" ? "ask" : "allow";
}

function validRules(rules: Rules) {
  return [rules.paid, rules.external].every(
    (rule) => rule === "deny" || rule === "ask" || rule === "allow",
  );
}

// Both inputs are canonical receipts. Compare components, never string
// prefixes, and do not resolve traversal, aliases or network paths here.
function folderParts(value: string) {
  if (typeof value !== "string" || /[\p{Cc}\p{Bidi_Control}]/u.test(value))
    return null;
  if (value === "/") return ["/"];
  if (value.startsWith("/"))
    return !value.includes("\\") && isLocalProgramPath(value)
      ? ["/", ...value.slice(1).split("/")]
      : null;
  if (value.includes("/") && value.includes("\\")) return null;
  const root = /^(?:\\\\\?\\)?([a-z]):[\\/]$/i.exec(value);
  return root
    ? [root[1].toUpperCase() + ":\\"]
    : localDrivePathComponents(value);
}

export function computeFolderRules(
  snapshot: ComputeSnapshot | undefined,
  cwd?: string | null,
) {
  if (!snapshot) return null;
  const { global = unrestricted, scopes } = snapshot;
  if (!global || !validRules(global)) return null;
  if (cwd == null) return global;
  const location = folderParts(cwd);
  if (!location) return null;
  let { paid, external } = global;
  for (const scope of scopes) {
    const parts = folderParts(scope.workspace);
    if (!parts || !validRules(scope)) return null;
    if (parts.every((part, index) => part === location[index])) {
      paid = stricter(paid, scope.paid);
      external = stricter(external, scope.external);
    }
  }
  return { paid, external };
}

function identified(value: unknown) {
  return (
    typeof value === "string" &&
    !!value.trim() &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(value)
  );
}

export function safeDestination(service: Credential) {
  const destination = serviceOrigin(service);
  if (
    destination === S.unknown ||
    !identified(service.endpoint) ||
    !/^https:\/\//i.test(service.endpoint) ||
    service.endpoint.includes("\\") ||
    credentialEndpointIssue(service.endpoint)
  )
    return S.unknown;
  return destination;
}

/** Review the declared grant. Only the execution layer can prove the cost
 * of one particular task or request a one-time exception. */
export function reviewComputePath(
  path: ComputePath,
  services: Credential[],
  agents: AgentCardModel[],
  folder: Rules | null,
  manual = false,
) {
  const view = describePath(path, services, agents);
  const { agent, service } = view;
  const destination = service ? safeDestination(service) : S.unknown;
  const rules =
    folder && validRules(path)
      ? {
          paid: manual ? folder.paid : stricter(path.paid, folder.paid),
          external: stricter(path.external, folder.external),
        }
      : null;
  const configured =
    !!rules &&
    rules.external !== "deny" &&
    (path.access === "automatic" || (manual && path.access === "manual")) &&
    path.paused === false &&
    [
      path.agentId,
      path.serviceId,
      path.model,
      path.instanceId,
      path.pathId,
      path.pathRevision,
      path.serviceRevision,
      agent?.name,
      service?.label,
    ].every(identified) &&
    destination !== S.unknown &&
    (agent?.status === "installed" || agent?.status === "connected") &&
    agents.filter((item) => item.id === path.agentId).length === 1 &&
    services.filter((item) => item.id === path.serviceId).length === 1 &&
    (path.available === true ||
      (path.available === false && rules.external === "ask"));
  const usable = configured && hasVerifiedSource(path);
  // A manual grant may cover a service without verified billing data.
  // It cannot satisfy a one-time question or grant automatic access.
  const selectable =
    usable ||
    (configured &&
      manual &&
      path.access === "manual" &&
      path.sourceVerified === false &&
      path.available &&
      rules.external === "allow" &&
      rules.paid === "allow");
  return { ...view, destination, rules, usable, selectable };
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
    !identified(snapshot.revision) ||
    (request.manual !== undefined && request.manual !== true) ||
    (request.manual !== true && snapshot.automatic !== true) ||
    !request.cwd ||
    (request.permission !== "payment" && request.permission !== "external") ||
    (request.cost !== undefined &&
      (request.cost?.currency !== "USD" ||
        !Number.isSafeInteger(request.cost.minor) ||
        request.cost.minor < 0))
  )
    return null;
  const matches = snapshot.paths.filter(
    (path) => path.pathId === request.pathId,
  );
  const path = matches[0];
  if (
    matches.length !== 1 ||
    path.source !== request.source ||
    path.agentId !== request.agentId ||
    path.serviceId !== request.serviceId ||
    path.model !== request.model ||
    path.serviceRevision !== request.serviceRevision
  )
    return null;
  const { usable, rules, agent, label, destination } = reviewComputePath(
    path,
    services,
    agents,
    computeFolderRules(snapshot, request.cwd),
    request.manual,
  );
  if (!usable || !rules || !agent) return null;
  const paid = request.cost?.minor === 0 ? "allow" : rules.paid;
  const external = rules.external;
  if (
    request.permission === "payment"
      ? paid !== "ask" || external !== "allow"
      : external !== "ask" || paid !== "allow"
  )
    return null;
  return {
    request,
    label,
    destination,
    program: agent.programPath,
    revision: snapshot.revision,
    instanceId: path.instanceId,
    pathRevision: path.pathRevision,
  };
}

function usdLimit(minor: number) {
  const digits = String(minor).padStart(3, "0");
  return O.limit + " · USD " + digits.slice(0, -2) + "." + digits.slice(-2);
}

/** Keep the reviewed material by reference, without serializing the draft. */
export function captureConsentDraft(
  key: string,
  draft = composerDrafts.read(key),
) {
  return captureEditor(key, draft).unchanged;
}

function captureEditor(key: string, draft: ComposerDraft) {
  const generation = composerDrafts.generation(key);
  const { text, attachments } = draft;
  const checks = attachments.map((file, index) => {
    const reviewed = { ...file };
    const keys = Object.keys(reviewed) as (keyof typeof file)[];
    const approvedText = file.documentText?.text;
    return () =>
      attachments[index] === file &&
      Object.keys(file).length === keys.length &&
      keys.every((key) => reviewed[key] === file[key]) &&
      file.documentText?.text === approvedText;
  });
  const sameInput = (value: ComposerDraft) =>
    composerDrafts.generation(key) === generation &&
    value.text === text &&
    value.attachments === attachments &&
    attachments.length === checks.length &&
    checks.every((check) => check());
  return {
    unchanged: () => composerDrafts.read(key) === draft && sameInput(draft),
    // Declining may release the pending flag before React closes the dialog.
    // This check is for focus only. It must never authorize a submission.
    released: () => {
      const next = composerDrafts.read(key);
      return (
        draft.sendPending === true &&
        !draft.pendingConversation &&
        next.sendPending === false &&
        !next.pendingConversation &&
        sameInput(next)
      );
    },
  };
}

// The browser can leave focus on the editor after a pointer click. Return to
// the initiating button only when it belongs to that same composer.
function captureFocus(editorRef?: RefObject<HTMLElement | null>) {
  const editor = editorRef?.current;
  const active = document.activeElement as HTMLElement | null;
  const sameComposer =
    !editor ||
    active === editor ||
    (active && editor.closest(".composer")?.contains(active));
  const opener =
    sameComposer && active?.tagName === "BUTTON"
      ? active
      : (editor ?? (active?.tagName === "TEXTAREA" ? active : null));
  const ownsEditor = () =>
    editorRef?.current === editor && (!editor || editor.isConnected);
  const sameOwner = () =>
    ownsEditor() &&
    (!active || active === document.body || !!sameComposer) &&
    (!document.activeElement ||
      document.activeElement === active ||
      document.activeElement === document.body ||
      document.activeElement === opener);
  const usable = (control?: HTMLElement | null) =>
    control?.isConnected &&
    !control.matches(":disabled") &&
    !control.closest("[hidden], [inert]") &&
    control.getClientRects().length > 0;
  return {
    ref: opener ? { current: opener } : undefined,
    ownsEditor,
    sameOwner,
    canReturn: () => {
      if (!sameOwner() || document.querySelector("dialog[open]")) return false;
      if (usable(opener)) return true;
      if (editor && usable(editor)) editor.focus({ preventScroll: true });
      return false;
    },
  };
}

export function useComputeConsent(
  agents: AgentCardModel[],
  returnFocusRef?: RefObject<HTMLElement | null>,
) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const cards = useRef(agents);
  cards.current = agents;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.();
    };
  }, []);
  function ask(
    request: Request,
    signal: AbortSignal,
    draft: ComposerDraft,
    current: () => boolean,
    draftKey = "new",
  ): Promise<boolean> {
    if (!draftKey || !composerDrafts.hasContent(draftKey))
      return Promise.resolve(false);
    return review(request, signal, current, {
      files: draft.attachments.map((file) => file.name),
      ...captureEditor(draftKey, draft),
    });
  }
  function askQueued(
    request: Request,
    signal: AbortSignal,
    blocks: readonly PromptBlock[],
    current: () => boolean,
  ): Promise<boolean> {
    if (request.manual !== true || pending.current || signal.aborted)
      return Promise.resolve(false);
    const material = queuedConsentMaterial(blocks);
    return material
      ? review(request, signal, current, material)
      : Promise.resolve(false);
  }
  function review(
    request: Request,
    signal: AbortSignal,
    current: () => boolean,
    { files, queuedText, unchanged, released }: Material,
  ): Promise<boolean> {
    if (pending.current || typeof document === "undefined")
      return Promise.resolve(false);
    const focus = captureFocus(returnFocusRef);
    const interrupted = draftPersistence.captureInteractionInterruption();
    const original = structuredClone(request);
    const identity = JSON.stringify(original);
    const active = () =>
      mounted.current &&
      !signal.aborted &&
      !interrupted() &&
      focus.ownsEditor() &&
      document.visibilityState === "visible" &&
      document.hasFocus();
    const valid = () =>
      active() &&
      current() &&
      unchanged() &&
      JSON.stringify(request) === identity;
    if (!valid()) return Promise.resolve(false);
    return new Promise((resolve) => {
      let granted = false;
      const cancel = () => finish(false);
      const check = () => {
        if (!valid()) cancel();
      };
      const off = [
        subscribeComputeChanges(cancel),
        draftPersistence.subscribe(check),
      ];
      if (queuedText === undefined) off.push(composerDrafts.subscribe(check));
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
        if (mounted.current) setChoice(null);
        granted = approved && valid();
        resolve(granted);
      }
      const read = async () =>
        consentTarget(
          original,
          ...(await Promise.all([getComputeResources(), listCredentials()])),
          cards.current,
        );
      void read()
        .then((target) => {
          if (
            !target ||
            pending.current !== cancel ||
            !valid() ||
            !focus.sameOwner()
          )
            return cancel();
          let reviewing = false;
          let declined = false;
          const decide = (approved: boolean) => {
            if (pending.current !== cancel) return;
            if (!approved || !valid()) {
              declined = !approved && valid();
              return cancel();
            }
            if (reviewing) return;
            reviewing = true;
            void read()
              .then((next) =>
                finish(
                  !!next &&
                    next.revision === target.revision &&
                    next.instanceId === target.instanceId &&
                    next.pathRevision === target.pathRevision &&
                    next.label === target.label &&
                    next.destination === target.destination &&
                    next.program === target.program,
                ),
              )
              .catch(cancel);
          };
          setChoice({
            ...target,
            files,
            queuedText,
            returnFocusRef: focus.ref,
            returnFocusWhen: () =>
              (declined || granted) &&
              !pending.current &&
              active() &&
              ((declined && released?.() === true) || valid()) &&
              focus.canReturn(),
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
      returnFocusRef={choice.returnFocusRef}
      returnFocusWhen={choice.returnFocusWhen}
    >
      <div className="workspace-dialog-body compute-review">
        <p>{choice.queuedText === undefined ? O.scope : Q.scope}</p>
        {choice.queuedText && (
          <span>
            {Q.excerpt} · {choice.queuedText}
          </span>
        )}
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
        <p>{choice.queuedText === undefined ? O.materials : Q.materials}</p>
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
            ? usdLimit(choice.request.cost.minor)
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
  return { ask, askQueued, dialog, cancel: () => pending.current?.() };
}
