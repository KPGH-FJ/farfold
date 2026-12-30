import { useState, type RefObject } from "react";
import {
  setComputeAccess,
  setComputePaused,
  setComputeScope,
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
import { describePath, serviceOrigin } from "./useComputeResources";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { ComputeUsage } from "./ComputeUsage";

const S = STRINGS.compute;

type Change =
  | { kind: "access" | "revoke"; path: ComputePath }
  | { kind: "pause"; service: Credential; paused: boolean }
  | { kind: "verify"; service: Credential; provider: string }
  | { kind: "scope"; scope: ComputeScope };

export type ComputeChange = Change & { revision: string };

function Rule({
  label,
  rule,
  onChange,
  scope,
}: {
  label: string;
  rule: ComputeRule;
  onChange: (value: ComputeRule) => void;
  scope: boolean;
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
        <option value="allow">{scope ? S.inherit : S.rules.allow}</option>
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
  onSaved: (snapshot: ComputeSnapshot) => void;
}) {
  const path = "path" in change ? change.path : null;
  const scope = change.kind === "scope" ? change.scope : null;
  const grant = path && describePath(path, services, cards);
  const writer = useComputeWrite();
  const previous =
    path?.access === "automatic" || path?.access === "manual" ? path : null;
  const [automatic, setAutomatic] = useState(previous?.access === "automatic");
  const [paid, setPaid] = useState<ComputeRule>(
    scope?.paid ?? previous?.paid ?? "deny",
  );
  const [external, setExternal] = useState<ComputeRule>(
    scope?.external ?? previous?.external ?? "deny",
  );
  const [order, setOrder] = useState(String(previous?.priority ?? ""));
  const priority = order ? Number(order) : null;
  const validOrder =
    !order || (/^[1-9]\d{0,4}$/.test(order) && Number(order) <= 65535);
  const title =
    change.kind === "verify"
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
        : change.kind === "scope"
          ? S.save
          : title;
  const stale =
    change.revision !== snapshot?.revision ||
    (scope && folder !== scope.workspace);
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
        !grant.agent ||
        (automatic && !validOrder) ||
        (automatic && !change.path.sourceVerified)));
  const save = () => {
    if (blocked || !current()) return;
    const { revision } = change;
    void writer.run(() => {
      if (change.kind === "verify")
        return verifyComputeSource({ revision, serviceId: change.service.id })
          .then((result) => {
            const checked = result.paths.filter(
              (item) =>
                item.serviceId === change.service.id &&
                item.serviceRevision === change.service.revision,
            );
            if (
              !checked.length ||
              !checked.every((item) => item.sourceVerified)
            )
              throw new Error(S.verifyError);
            return result;
          })
          .catch((error) => {
            onRefresh();
            throw error;
          });
      if (change.kind === "scope")
        return setComputeScope({
          revision,
          workspace: change.scope.workspace,
          paid,
          external,
        });
      if (change.kind === "pause")
        return setComputePaused({
          revision,
          serviceId: change.service.id,
          paused: !change.paused,
        });
      const revoke = change.kind === "revoke";
      return setComputeAccess({
        revision,
        pathId: change.path.pathId,
        access: revoke ? "revoked" : automatic ? "automatic" : "manual",
        paid: revoke || !automatic ? "deny" : paid,
        external: revoke ? "deny" : external,
        priority: revoke || !automatic ? null : priority,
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
            <ul>
              {snapshot?.paths
                .filter((item) => item.serviceId === change.service.id)
                .map((item) => (
                  <li key={item.pathId}>
                    {describePath(item, services, cards).label}
                  </li>
                ))}
            </ul>
          </>
        )}
        {change.kind === "revoke" && <p>{S.revokeHint}</p>}
        {scope && (
          <>
            <strong>{scope.workspace}</strong>
            <p>{S.folderHint}</p>
          </>
        )}
        {change.kind === "access" && <p>{S.global}</p>}
        {(scope || change.kind === "access") && (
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
                    <option
                      value="automatic"
                      disabled={!change.path.sourceVerified}
                    >
                      {S.accessLabels.automatic}
                    </option>
                  </select>
                </label>
                {!change.path.sourceVerified && <p>{S.verifySource}</p>}
              </>
            )}
            <Rule
              label={S.external}
              rule={external}
              onChange={setExternal}
              scope={!!scope}
            />
            {(scope || automatic) && (
              <Rule
                label={scope ? S.paid : S.autoPaid}
                rule={paid}
                onChange={setPaid}
                scope={!!scope}
              />
            )}
            {automatic && (
              <label>
                {S.priority}
                <input
                  type="text"
                  inputMode="numeric"
                  value={order}
                  placeholder={S.noPriority}
                  aria-invalid={!validOrder}
                  onChange={(event) => setOrder(event.currentTarget.value)}
                />
                <small>{S.priorityHint}</small>
              </label>
            )}
            {!scope && external !== "allow" && <p>{S.restricted}</p>}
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
