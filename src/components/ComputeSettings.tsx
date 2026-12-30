import { useEffect, useRef, useState } from "react";
import { hasConversationProgram } from "../runtime/agent_directory";
import type { AgentCardModel } from "../runtime/agents";
import {
  setComputeAutomatic,
  type ComputePath,
  type ComputeSnapshot,
} from "../runtime/compute";
import type { Credential } from "../runtime/credentials";
import { newConversationChoice } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import { useWorkPolicy } from "../runtime/work_policy";
import { AutomaticScopeDialog, useComputeWrite } from "./AutomaticScopeDialog";
import { ComputeUsage, usageSummary } from "./ComputeUsage";
import {
  useComputeSelection,
  type ComputeDraftActions,
} from "./ComputeSelection";
export type { ComputeDraftActions } from "./ComputeSelection";
import { computeFolderRules } from "./useComputeConsent";
import {
  ComputePermissionDialog,
  type ComputeChange,
} from "./ComputePermissionDialog";
import {
  hasVerifiedSource,
  hasWorkspaceReading,
  serviceFor,
  serviceOrigin,
  servicePaused,
  useComputeResources,
} from "./useComputeResources";

const S = STRINGS.compute;

type Group = {
  key: string;
  name: string;
  service?: Credential;
  agent?: AgentCardModel;
  paths: ComputePath[];
};

export function resourceGroups(
  services: Credential[],
  cards: AgentCardModel[],
  paths: ComputePath[],
  byAgent: boolean,
): Group[] {
  const groups = new Map<string, Group>();
  if (byAgent) {
    for (const agent of cards.filter(hasConversationProgram)) {
      groups.set(agent.id, {
        key: agent.id,
        name: agent.name,
        agent,
        paths: [],
      });
    }
  } else {
    for (const service of services) {
      if (service.purpose === "authentication" || service.deleting) continue;
      groups.set(service.id, {
        key: service.id,
        name: service.label,
        service,
        paths: [],
      });
    }
  }
  for (const path of paths) {
    if (!serviceFor(path, services)) continue;
    const group = groups.get(byAgent ? path.agentId : path.serviceId);
    if (group) group.paths.push(path);
  }
  return Array.from(groups.values());
}

function groupStatus(paths: ComputePath[]) {
  if (!paths.length) return S.noPaths;
  if (paths.every((path) => path.paused)) return S.paused;
  if (paths.every((path) => path.access === "revoked"))
    return S.accessLabels.revoked;
  if (paths.every((path) => path.access === "unconfirmed"))
    return S.accessLabels.unconfirmed;
  if (
    !paths.some(
      (path) => path.available && !path.paused && path.access !== "revoked",
    )
  ) {
    if (
      paths.some(
        (path) =>
          path.external === "ask" &&
          hasVerifiedSource(path) &&
          !path.paused &&
          (path.access === "manual" || path.access === "automatic"),
      )
    )
      return S.pendingQuestion;
    return S.unavailable;
  }
  return S.ready;
}

export function ComputeSettings({
  cards,
  context,
  onManageAgent,
  onEditService,
  onRefreshServices,
  onUseService,
  readyForConversation,
}: {
  cards: AgentCardModel[];
  context: string;
  onManageAgent?: (agentId?: string) => void;
  onEditService?: (opener: HTMLElement, item?: Credential) => void;
  onRefreshServices?: () => void;
} & ComputeDraftActions) {
  const [byAgent, setByAgent] = useState(false);
  const [notice, setNotice] = useState<{
    revision: string;
    text: string;
    confirmed?: ComputeSnapshot;
  } | null>(null);
  const [review, setReview] = useState<ComputeChange | "automatic" | null>(
    null,
  );
  const trigger = useRef<HTMLElement | null>(null);
  const returnFocus = useRef<{
    opener: HTMLElement;
    summary?: HTMLElement | null;
  } | null>(null);
  const resources = useComputeResources(true, context);
  const writer = useComputeWrite();
  const { snapshot, services = [] } = resources.data ?? {};
  const location = useWorkPolicy(newConversationChoice.cwd);
  const folder = location.ready ? location.cwd : undefined;
  const currentFolder = useRef(folder);
  currentFolder.current = folder;
  const selection = useComputeSelection({
    cards,
    services,
    snapshot,
    folder,
    onUseService,
    readyForConversation,
    current: () => !review && !writer.busy && resources.current(),
    refresh: resources.read,
  });
  const disabled =
    resources.loading || !snapshot || writer.busy || !!selection.checking;
  const limits = computeFolderRules(snapshot, folder);
  useEffect(() => {
    if (!review || !trigger.current) return;
    // Revoking or resuming can remove the opener before the write resolves.
    const opener = trigger.current;
    returnFocus.current = {
      opener,
      summary: opener.closest?.("details")?.querySelector("summary"),
    };
  }, [review]);
  useEffect(() => {
    if (review || resources.loading || !returnFocus.current) return;
    const { opener, summary } = returnFocus.current;
    returnFocus.current = null;
    const previous =
      opener.isConnected && !opener.matches(":disabled") ? opener : summary;
    if (
      typeof document !== "undefined" &&
      document.activeElement === document.body &&
      previous?.isConnected &&
      !previous.closest("[hidden], [inert]")
    )
      previous.focus();
  }, [review, resources.loading]);
  const groups = resourceGroups(
    services,
    cards,
    snapshot?.paths ?? [],
    byAgent,
  );
  const pauses = new Map(
    services.map((service) => [
      service.id,
      servicePaused(snapshot, services, service),
    ]),
  );
  function open(target: HTMLElement, change: ComputeChange | "automatic") {
    if (!resources.current() || disabled || review) return;
    selection.retire();
    trigger.current = target;
    setNotice(null);
    setReview(change);
  }
  function changeView(value: boolean) {
    if (review || writer.busy || value === byAgent) return;
    selection.retire();
    setByAgent(value);
  }
  const editService = (opener: HTMLElement, item?: Credential) => {
    if (!resources.current() || disabled || review) return;
    selection.retire();
    onEditService?.(opener, item);
  };
  const close = () => setReview(null);
  return (
    <section className="compute-settings" aria-label={S.title}>
      <div className="api-page-heading">
        <h1>{S.title}</h1>
        {onManageAgent && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              selection.retire();
              onManageAgent();
            }}
          >
            {S.login}
          </button>
        )}
      </div>
      <div className="compute-heading">
        <div>
          <h2>
            {S.auto}{" "}
            {snapshot && (
              <small>{snapshot.automatic ? S.enabled : S.off}</small>
            )}
          </h2>
          <p>{S.autoHint}</p>
        </div>
        {snapshot && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={disabled}
            onClick={(event) => {
              if (!resources.current() || disabled || review) return;
              if (!snapshot.automatic)
                return open(event.currentTarget, "automatic");
              selection.retire();
              void writer.run(
                async () => {
                  const result = await setComputeAutomatic({
                    revision: snapshot.revision,
                    enabled: false,
                  }).catch((error) => {
                    resources.read();
                    throw error;
                  });
                  if (result.automatic !== false)
                    throw new Error(S.writeFailed);
                  return result;
                },
                () => {},
              );
            }}
          >
            {writer.busy ? S.saving : snapshot.automatic ? S.disable : S.enable}
          </button>
        )}
      </div>
      {snapshot && (
        <button
          type="button"
          className="btn btn-text compute-folder"
          disabled={disabled}
          onClick={(event) =>
            open(event.currentTarget, {
              kind: "global",
              revision: snapshot.revision,
              limits: snapshot.global ?? { paid: "allow", external: "allow" },
            })
          }
        >
          {S.globalLimits}
        </button>
      )}
      {folder && snapshot && (
        <button
          type="button"
          className="btn btn-text compute-folder"
          title={folder}
          disabled={disabled}
          onClick={(event) =>
            open(event.currentTarget, {
              kind: "scope",
              revision: snapshot.revision,
              scope: snapshot.scopes.find(
                (item) => item.workspace === folder,
              ) ?? { workspace: folder, paid: "allow", external: "allow" },
            })
          }
        >
          {S.currentFolder} · {folder}
        </button>
      )}
      {limits && (limits.paid !== "allow" || limits.external !== "allow") && (
        <p>
          {S.folderLimits} · {S.paid} · {S.rules[limits.paid]}　{S.external} ·{" "}
          {S.rules[limits.external]}
        </p>
      )}
      <div className="compute-view" role="group" aria-label={S.view}>
        <button
          type="button"
          aria-pressed={!byAgent}
          onClick={() => changeView(false)}
        >
          {S.resources}
        </button>
        <button
          type="button"
          aria-pressed={byAgent}
          onClick={() => changeView(true)}
        >
          {S.byAgent}
        </button>
        <button
          type="button"
          disabled={disabled || !!review}
          onClick={() => {
            selection.retire();
            setNotice(null);
            onRefreshServices?.();
            resources.read();
          }}
        >
          {S.refresh}
        </button>
      </div>
      {selection.failed && <p role="alert">{S.selectionChanged}</p>}
      {selection.checking && <p role="status">{S.checkingSelection}</p>}
      {(resources.failed || writer.failed) && (
        <div className="api-page-message" role="alert">
          <span>{resources.failed ? S.readFailed : S.writeFailed}</span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              writer.clearError();
              resources.read();
            }}
          >
            {STRINGS.common.retry}
          </button>
        </div>
      )}
      {resources.loading && <p role="status">{STRINGS.common.loading}</p>}
      {notice &&
        notice.revision === snapshot?.revision &&
        (!notice.confirmed || notice.confirmed === snapshot) &&
        !resources.loading &&
        !resources.failed && <p role="status">{notice.text}</p>}
      {snapshot && !groups.length && (
        <div className="compute-actions">
          <p role="status">{byAgent ? S.noPrograms : S.empty}</p>
          {!byAgent && onEditService && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={disabled}
              onClick={(event) => editService(event.currentTarget)}
            >
              {STRINGS.credentials.add}
            </button>
          )}
        </div>
      )}
      {snapshot &&
        groups.map((group) => {
          const service = group.service;
          const paths = group.paths.filter(
            (path) => pauses.get(path.serviceId) !== undefined,
          );
          const provider = paths.find((path) => path.verification?.provider)
            ?.verification?.provider;
          const paused = service && pauses.get(service.id);
          const status =
            service && paused === undefined
              ? S.unknown
              : paused
                ? S.paused
                : groupStatus(paths);
          const revision = snapshot.revision;
          return (
            <details
              key={(byAgent ? "agent:" : "service:") + group.key}
              className="compute-group"
            >
              <summary>
                <strong>{group.name}</strong>
                <span>{service ? S.service : S.program}</span>
                <span>
                  {resources.loading ? S.usageUnknown : usageSummary(paths)}
                </span>
                <span>
                  {resources.loading ? STRINGS.common.loading : status}
                </span>
              </summary>
              <div className="compute-detail">
                {service && <p>{serviceOrigin(service)}</p>}
                {service && onEditService && (
                  <button
                    type="button"
                    className="btn btn-text"
                    disabled={disabled}
                    aria-label={
                      STRINGS.credentials.edit + " · " + service.label
                    }
                    onClick={(event) =>
                      editService(event.currentTarget, service)
                    }
                  >
                    {STRINGS.credentials.edit}
                  </button>
                )}
                {service && provider && (
                  <button
                    type="button"
                    className="btn btn-text"
                    disabled={disabled}
                    onClick={(event) =>
                      open(event.currentTarget, {
                        kind: "verify",
                        revision,
                        service,
                        provider,
                      })
                    }
                  >
                    {S.verify}
                  </button>
                )}
                {group.agent && onManageAgent && (
                  <button
                    type="button"
                    className="btn btn-text"
                    onClick={() => {
                      selection.retire();
                      onManageAgent(group.agent!.id);
                    }}
                  >
                    {S.setup}
                  </button>
                )}
                {!group.paths.length && (
                  <>
                    <p>{S.noPaths}</p>
                    {service && paused === undefined && (
                      <p>{S.serviceChanged}</p>
                    )}
                    {group.agent && onEditService && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={disabled}
                        onClick={(event) => editService(event.currentTarget)}
                      >
                        {STRINGS.credentials.add}
                      </button>
                    )}
                  </>
                )}
                {group.paths.map((path) => {
                  const item = selection.review(path);
                  if (pauses.get(path.serviceId) === undefined)
                    return (
                      <div key={path.pathId} className="compute-path">
                        <div>
                          <strong>{item.label}</strong>
                          <p>{S.serviceChanged}</p>
                        </div>
                      </div>
                    );
                  const ask =
                    item.selectable &&
                    (item.rules?.external === "ask" ||
                      item.rules?.paid === "ask");
                  const revoked = path.access === "revoked";
                  return (
                    <div key={path.pathId} className="compute-path">
                      <div>
                        <strong>{item.label}</strong>
                        {byAgent && (
                          <p>
                            {S.destinations} · {item.destination}
                          </p>
                        )}
                        {resources.loading ? (
                          <p>{STRINGS.common.loading}</p>
                        ) : (
                          <>
                            <p>
                              {S.costSource} · {item.source}
                            </p>
                            <ComputeUsage path={path} />
                            <p>
                              {S.accessLabels[path.access]}
                              {path.paused
                                ? " · " + S.paused
                                : ask
                                  ? " · " + S.pendingQuestion
                                  : !item.selectable &&
                                      !revoked &&
                                      path.access !== "unconfirmed"
                                    ? " · " + S.unavailable
                                    : ""}
                            </p>
                            {path.access === "automatic" && (
                              <p>
                                {S.autoPaid} · {S.rules[path.paid]}　
                                {S.external} · {S.rules[path.external]}　
                                {S.priority} · {path.priority ?? S.noPriority}　
                                {S.combinationPriority} ·{" "}
                                {path.combinationPriority ?? S.noPriority}
                              </p>
                            )}
                            {path.access === "manual" && (
                              <p>
                                {S.external} · {S.rules[path.external]}
                              </p>
                            )}
                          </>
                        )}
                      </div>
                      <div className="compute-actions">
                        {item.choose && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={disabled}
                            aria-label={S.chooseForDraft + " · " + item.label}
                            onClick={item.choose}
                          >
                            {S.chooseForDraft}
                          </button>
                        )}
                        {!byAgent &&
                          item.agent &&
                          !item.prepared &&
                          onManageAgent && (
                            <button
                              type="button"
                              className="btn btn-text"
                              disabled={disabled}
                              aria-label={S.setup + " · " + item.agent.name}
                              onClick={() => {
                                selection.retire();
                                onManageAgent(path.agentId);
                              }}
                            >
                              {S.setup}
                            </button>
                          )}
                        {byAgent &&
                          item.service &&
                          path.verification?.provider && (
                            <button
                              type="button"
                              className="btn btn-text"
                              disabled={disabled}
                              aria-label={S.verify + " · " + item.service.label}
                              onClick={(event) =>
                                open(event.currentTarget, {
                                  kind: "verify",
                                  revision,
                                  service: item.service!,
                                  provider: path.verification!.provider,
                                })
                              }
                            >
                              {S.verify}
                            </button>
                          )}
                        {byAgent && item.service && path.paused && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={disabled}
                            aria-label={S.resume + " · " + item.service.label}
                            onClick={(event) =>
                              open(event.currentTarget, {
                                kind: "pause",
                                revision,
                                service: item.service!,
                                paused: true,
                              })
                            }
                          >
                            {S.resume}
                          </button>
                        )}
                        {item.agent && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={disabled}
                            aria-label={
                              (revoked ? S.regrant : S.accessTitle) +
                              " · " +
                              item.label
                            }
                            onClick={(event) =>
                              open(event.currentTarget, {
                                kind: "access",
                                path,
                                revision,
                              })
                            }
                          >
                            {revoked ? S.regrant : S.accessTitle}
                          </button>
                        )}
                        {(path.access === "manual" ||
                          path.access === "automatic") && (
                          <button
                            type="button"
                            className="btn btn-text"
                            disabled={disabled}
                            aria-label={S.revoke + " · " + item.label}
                            onClick={(event) =>
                              open(event.currentTarget, {
                                kind: "revoke",
                                path,
                                revision,
                              })
                            }
                          >
                            {S.revoke}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {service && paused !== undefined && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={disabled}
                    onClick={(event) =>
                      open(event.currentTarget, {
                        kind: "pause",
                        service,
                        paused,
                        revision,
                      })
                    }
                  >
                    {paused ? S.resume : S.pause}
                  </button>
                )}
              </div>
            </details>
          );
        })}
      {review === "automatic" ? (
        <AutomaticScopeDialog cards={cards} trigger={trigger} onClose={close} />
      ) : (
        review && (
          <ComputePermissionDialog
            change={review}
            cards={cards}
            services={services}
            snapshot={resources.loading ? undefined : snapshot}
            folder={folder}
            current={() =>
              resources.current() &&
              (review.kind !== "scope" ||
                currentFolder.current === review.scope.workspace)
            }
            trigger={trigger}
            onClose={close}
            onRefresh={resources.read}
            afterWrite={resources.afterWrite}
            onSaved={(result) => {
              setNotice({
                revision: result.revision,
                text:
                  review.kind !== "verify"
                    ? S.approved
                    : result.paths.some(
                          (path) =>
                            path.serviceId === review.service.id &&
                            hasWorkspaceReading(path),
                        )
                      ? S.workspaceChecked
                      : S.verified,
                confirmed: review.kind === "pause" ? result : undefined,
              });
              close();
            }}
          />
        )
      )}
    </section>
  );
}
