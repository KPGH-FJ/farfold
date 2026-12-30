import { useState, type RefObject } from "react";
import {
  setComputeAccess,
  setComputePaused,
  setComputeScope,
  setComputeGlobalLimits,
  type ComputeLimits,
  verifyComputeSource,
  type ComputePath,
  type ComputeRule,
  type ComputeScope,
  type ComputeSnapshot,
} from "../runtime/compute";
import type { AgentCardModel } from "../runtime/agents";
import type { Credential } from "../runtime/credentials";
import { STRINGS } from "../runtime/strings";
import { useComputeWrite } from "./AutomaticScopeDialog";
import { safeDestination } from "./useComputeConsent";
import {
  describePath,
  hasVerifiedSource,
  hasWorkspaceReading,
  sameComputePath,
  serviceOrigin,
  servicePaused,
  type useComputeResources,
} from "./useComputeResources";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { ComputeUsage } from "./ComputeUsage";

const S = STRINGS.compute;

type Change =
  | { kind: "access" | "revoke"; path: ComputePath }
  | { kind: "pause"; service: Credential; paused: boolean }
  | { kind: "verify"; service: Credential; provider: string }
  | { kind: "global"; limits: ComputeLimits }
  | { kind: "scope"; scope: ComputeScope };

export type ComputeChange = Change & { revision: string };

function validOrder(value: string) {
  return !value || (/^[1-9]\d{0,4}$/.test(value) && Number(value) <= 65535);
}

// Pausing can change availability, evidence and path revisions. The service's
// affected programs and models must still be exactly those the user reviewed.
function affectedRoutes(snapshot: ComputeSnapshot, serviceId: string) {
  return snapshot.paths
    .filter((path) => path.serviceId === serviceId)
    .map(({ pathId, instanceId, agentId, model, serviceRevision }) =>
      JSON.stringify([pathId, instanceId, agentId, model, serviceRevision]),
    )
    .sort()
    .join("\n");
}

function Rule({
  label,
  rule,
  onChange,
  allowLabel,
}: {
  label: string;
  rule: ComputeRule;
  onChange: (value: ComputeRule) => void;
  allowLabel: string;
}) {
  return (
    <label>
      {label}
      <select
        value={rule}
        onChange={(event) => onChange(event.currentTarget.value as ComputeRule)}
      >
        <option value="deny">{S.rules.deny}</option>
        <option value="ask">{S.rules.ask}</option>
        <option value="allow">{allowLabel}</option>
      </select>
    </label>
  );
}

export function ComputePermissionDialog({
  change,
  services,
  cards,
  snapshot,
  folder,
  current,
  trigger,
  onClose,
  onRefresh,
  afterWrite,
  onSaved,
}: {
  change: ComputeChange;
  services: Credential[];
  cards: AgentCardModel[];
  snapshot: ComputeSnapshot | undefined;
  folder?: string;
  current: () => boolean;
  trigger: RefObject<HTMLElement | null>;
  onClose: () => void;
  onRefresh: () => void;
  afterWrite: ReturnType<typeof useComputeResources>["afterWrite"];
  onSaved: (snapshot: ComputeSnapshot) => void;
}) {
  const path = "path" in change ? change.path : null;
  const scope = change.kind === "scope" ? change.scope : null;
  const limits = change.kind === "global" ? change.limits : scope;
  const allowLabel = scope
    ? S.inherit
    : limits
      ? S.globalInherit
      : S.rules.allow;
  const grant = path && describePath(path, services, cards);
  const matches =
    path && snapshot?.paths.filter((item) => item.pathId === path.pathId);
  const owner = matches?.length === 1 ? matches[0] : null;
  const sourceKnown = path && hasVerifiedSource(path);
  const affected =
    change.kind === "pause"
      ? snapshot?.paths.filter((item) => item.serviceId === change.service.id)
      : undefined;
  const writer = useComputeWrite();
  const previous =
    path?.access === "automatic" || path?.access === "manual" ? path : null;
  const [automatic, setAutomatic] = useState(previous?.access === "automatic");
  const [paid, setPaid] = useState<ComputeRule>(
    limits?.paid ?? previous?.paid ?? "deny",
  );
  const [external, setExternal] = useState<ComputeRule>(
    limits?.external ?? previous?.external ?? "deny",
  );
  const [order, setOrder] = useState(String(previous?.priority ?? ""));
  const [combination, setCombination] = useState(
    String(previous?.combinationPriority ?? ""),
  );
  const title =
    change.kind === "global"
      ? S.globalLimits
      : change.kind === "verify"
        ? S.verify
        : change.kind === "scope"
          ? S.currentFolder
          : change.kind === "pause"
            ? change.paused
              ? S.resume
              : S.pause
            : change.kind === "revoke"
              ? S.revokeTitle
              : S.accessTitle;
  const confirm =
    change.kind === "revoke"
      ? S.revoke
      : change.kind === "access"
        ? S.grant
        : limits
          ? S.save
          : title;
  const stale =
    change.revision !== snapshot?.revision ||
    (change.kind === "pause" &&
      servicePaused(snapshot, services, change.service) !== change.paused) ||
    (scope && folder !== scope.workspace) ||
    (path && (!owner || !sameComputePath(owner, path)));
  const blocked =
    writer.busy ||
    writer.failed ||
    !!stale ||
    (change.kind === "verify" &&
      !snapshot?.paths.some(
        (item) =>
          item.serviceId === change.service.id &&
          item.serviceRevision === change.service.revision &&
          item.verification?.provider === change.provider,
      )) ||
    (change.kind === "access" &&
      (!grant?.service ||
        safeDestination(grant.service) === S.unknown ||
        !grant.agent ||
        (automatic && (!validOrder(order) || !validOrder(combination))) ||
        (automatic && !sourceKnown)));
  async function checked(
    action: Promise<ComputeSnapshot>,
    matches: (snapshot: ComputeSnapshot) => boolean,
  ) {
    const result = await action.catch((error) => {
      // A failed write may still have changed the policy. Do not repeat it.
      onRefresh();
      throw error;
    });
    if (!result.revision || !matches(result)) throw new Error(S.writeFailed);
    return result;
  }
  const save = () => {
    if (blocked || !snapshot || !current()) return;
    const { revision } = change;
    void writer.run(() => {
      if (change.kind === "verify")
        return checked(
          verifyComputeSource({ revision, serviceId: change.service.id }),
          (result) => {
            const verified = result.paths.filter(
              (item) =>
                item.serviceId === change.service.id &&
                item.serviceRevision === change.service.revision,
            );
            return (
              verified.length > 0 &&
              (verified.every(hasVerifiedSource) ||
                verified.every(
                  (path) =>
                    hasWorkspaceReading(path) &&
                    path.billingWorkspace === verified[0].billingWorkspace &&
                    path.verification?.provider === change.provider,
                ))
            );
          },
        );
      if (change.kind === "global")
        return checked(
          setComputeGlobalLimits({ revision, paid, external }),
          (result) =>
            result.global?.paid === paid && result.global.external === external,
        );
      if (change.kind === "scope")
        return checked(
          setComputeScope({
            revision,
            workspace: change.scope.workspace,
            paid,
            external,
          }),
          (result) => {
            const saved = result.scopes.find(
              (item) => item.workspace === change.scope.workspace,
            );
            return (
              (saved?.paid ?? "allow") === paid &&
              (saved?.external ?? "allow") === external
            );
          },
        );
      if (change.kind === "pause") {
        const { service, paused } = change;
        const routes = affectedRoutes(snapshot, service.id);
        const confirmed = (
          result: ComputeSnapshot,
          credentials: Credential[],
        ) =>
          result.revision !== revision &&
          servicePaused(result, credentials, service) === !paused &&
          affectedRoutes(result, service.id) === routes;
        return checked(
          setComputePaused({
            revision,
            serviceId: service.id,
            paused: !paused,
          }),
          (result) => confirmed(result, services),
        ).then(async (receipt) => {
          const next = await afterWrite();
          if (
            next?.snapshot.revision !== receipt.revision ||
            !confirmed(next.snapshot, next.services)
          )
            throw new Error(S.writeFailed);
          return next.snapshot;
        });
      }
      const revoke = change.kind === "revoke";
      const input = {
        revision,
        pathId: change.path.pathId,
        access: revoke ? "revoked" : automatic ? "automatic" : "manual",
        paid: revoke || !automatic ? "deny" : paid,
        external: revoke ? "deny" : external,
        priority: !revoke && automatic && order ? Number(order) : null,
        combinationPriority:
          !revoke && automatic && combination ? Number(combination) : null,
      } as const;
      return checked(setComputeAccess(input), (result) => {
        const matches = result.paths.filter(
          (item) => item.pathId === input.pathId,
        );
        const updated = matches[0];
        return (
          matches.length === 1 &&
          updated.agentId === change.path.agentId &&
          updated.instanceId === change.path.instanceId &&
          updated.model === change.path.model &&
          updated.serviceId === change.path.serviceId &&
          updated.serviceRevision === change.path.serviceRevision &&
          updated.access === input.access &&
          updated.paid === input.paid &&
          updated.external === input.external &&
          updated.priority === input.priority &&
          (updated.combinationPriority ?? null) === input.combinationPriority &&
          (input.access !== "automatic" ||
            (hasVerifiedSource(updated) &&
              updated.source === change.path.source))
        );
      });
    }, onSaved);
  };
  return (
    <WorkspaceDialog
      title={title}
      busy={writer.busy}
      onClose={onClose}
      returnFocusRef={trigger}
    >
      <div className="workspace-dialog-body compute-review">
        {grant && (
          <div className="compute-destination">
            <strong>{grant.label}</strong>
            {grant.service && (
              <span>
                {S.destinations} · {serviceOrigin(grant.service)}
              </span>
            )}
            <span>
              {S.costSource} · {grant.source}
            </span>
            {path && <ComputeUsage path={path} />}
            {grant.agent?.programPath && (
              <span>
                {STRINGS.access.pathDetails} · {grant.agent.programPath}
              </span>
            )}
          </div>
        )}
        {change.kind === "verify" && (
          <>
            <strong>
              {change.service.label} · {serviceOrigin(change.service)}
            </strong>
            <p>{S.verifyHint(change.provider)}</p>
            <p>{S.sourceHint}</p>
          </>
        )}
        {change.kind === "pause" && (
          <>
            <strong>{change.service.label}</strong>
            <p>{change.paused ? S.resumeHint : S.pauseHint}</p>
            {affected &&
              (affected.length ? (
                <ul>
                  {affected.map((item) => (
                    <li key={item.pathId}>
                      {describePath(item, services, cards).label}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{S.noPaths}</p>
              ))}
          </>
        )}
        {change.kind === "revoke" && <p>{S.revokeHint}</p>}
        {change.kind === "global" && (
          <>
            <p>{S.globalHint}</p>
            <p>{S.globalTerms}</p>
          </>
        )}
        {scope && (
          <>
            <strong>{scope.workspace}</strong>
            <p>{S.folderHint}</p>
          </>
        )}
        {change.kind === "access" && <p>{S.global}</p>}
        {(limits || change.kind === "access") && (
          <fieldset
            className="compute-options"
            disabled={writer.busy || !!stale || writer.failed}
          >
            {change.kind === "access" && (
              <>
                <label>
                  {S.access}
                  <select
                    value={automatic ? "automatic" : "manual"}
                    onChange={(event) =>
                      setAutomatic(event.currentTarget.value === "automatic")
                    }
                  >
                    <option value="manual">{S.accessLabels.manual}</option>
                    <option value="automatic" disabled={!sourceKnown}>
                      {S.accessLabels.automatic}
                    </option>
                  </select>
                </label>
                {!sourceKnown && <p>{S.verifySource}</p>}
              </>
            )}
            <Rule
              label={S.external}
              rule={external}
              onChange={setExternal}
              allowLabel={allowLabel}
            />
            {(limits || automatic) && (
              <Rule
                label={limits ? S.paid : S.autoPaid}
                rule={paid}
                onChange={setPaid}
                allowLabel={allowLabel}
              />
            )}
            {automatic && (
              <>
                {(
                  [
                    [S.priority, S.priorityHint, order, setOrder],
                    [
                      S.combinationPriority,
                      S.combinationHint,
                      combination,
                      setCombination,
                    ],
                  ] as const
                ).map(([label, hint, value, update]) => (
                  <label key={label}>
                    {label}
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={label}
                      value={value}
                      placeholder={S.noPriority}
                      aria-invalid={!validOrder(value)}
                      onChange={(event) => update(event.currentTarget.value)}
                    />
                    <small>{hint}</small>
                  </label>
                ))}
                <small>{S.orderRange}</small>
              </>
            )}
            {!limits && external !== "allow" && <p>{S.restricted}</p>}
            {automatic && paid === "allow" && <p>{S.automaticCost}</p>}
          </fieldset>
        )}
        {!writer.busy && (writer.failed || stale) && (
          <p role="alert">
            {writer.failed
              ? change.kind === "verify"
                ? S.verifyError
                : S.writeFailed
              : S.changed}
          </p>
        )}
      </div>
      <footer>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={writer.busy}
          onClick={onClose}
        >
          {STRINGS.credentials.cancel}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={blocked}
          onClick={save}
        >
          {writer.busy
            ? change.kind === "verify"
              ? S.verifying
              : S.saving
            : confirm}
        </button>
      </footer>
    </WorkspaceDialog>
  );
}
