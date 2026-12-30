import { useRef, useState } from "react";
import { hasConversationProgram } from "../runtime/agent_directory";
import type { AgentCardModel } from "../runtime/agents";
import { setComputeAutomatic, type ComputePath } from "../runtime/compute";
import type { Credential } from "../runtime/credentials";
import { newConversationChoice } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import { useWorkPolicy } from "../runtime/work_policy";
import { AutomaticScopeDialog, useComputeWrite } from "./AutomaticScopeDialog";
import { ComputeUsage, usageSummary } from "./ComputeUsage";
import {
  ComputePermissionDialog,
  type ComputeChange,
} from "./ComputePermissionDialog";
import {
  describePath,
  serviceFor,
  serviceOrigin,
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
  if (!paths.some((path) => path.available && !path.paused))
    return S.unavailable;
  return S.ready;
}

export function ComputeSettings({
  cards,
  context,
  onManageAgent,
}: {
  cards: AgentCardModel[];
  context: string;
  onManageAgent?: (agentId?: string) => void;
}) {
  const [byAgent, setByAgent] = useState(false);
  const [notice, setNotice] = useState<{
    revision: string;
    text: string;
  } | null>(null);
  const [review, setReview] = useState<ComputeChange | "automatic" | null>(
    null,
  );
  const trigger = useRef<HTMLElement | null>(null);
  const resources = useComputeResources(true, context);
  const writer = useComputeWrite();
  const { snapshot, services = [] } = resources.data ?? {};
  const location = useWorkPolicy(newConversationChoice.cwd);
  const folder = location.ready ? location.cwd : undefined;
  const currentFolder = useRef(folder);
  currentFolder.current = folder;
  const disabled = resources.loading || !snapshot || writer.busy;
  const groups = resourceGroups(
    services,
    cards,
    snapshot?.paths ?? [],
    byAgent,
  );
  function open(target: HTMLElement, change: ComputeChange | "automatic") {
    if (!resources.current() || disabled || review) return;
    trigger.current = target;
    setNotice(null);
    setReview(change);
  }
  const close = () => setReview(null);
  return (
    <section className="compute-settings" aria-label={S.title}>
      <div className="api-page-heading">
        <h1>{S.title}</h1>
        {onManageAgent && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => onManageAgent()}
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
              void writer.run(
                () =>
                  setComputeAutomatic({
                    revision: snapshot.revision,
                    enabled: false,
                  }),
                () => {},
              );
            }}
          >
            {writer.busy ? S.saving : snapshot.automatic ? S.disable : S.enable}
          </button>
        )}
      </div>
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
      <div className="compute-view" role="group" aria-label={S.view}>
        <button
          type="button"
          aria-pressed={!byAgent}
          onClick={() => setByAgent(false)}
        >
          {S.resources}
        </button>
        <button
          type="button"
          aria-pressed={byAgent}
          onClick={() => setByAgent(true)}
        >
          {S.byAgent}
        </button>
      </div>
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
        !resources.loading &&
        !resources.failed && <p role="status">{notice.text}</p>}
      {snapshot && !groups.length && <p role="status">{S.empty}</p>}
      {snapshot &&
        groups.map((group) => {
          const service = group.service;
          const provider = group.paths.find(
            (path) => path.verification?.provider,
          )?.verification?.provider;
          const paused = group.paths.some((path) => path.paused);
          const revision = snapshot.revision;
          return (
            <details
              key={(byAgent ? "agent:" : "service:") + group.key}
              className="compute-group"
            >
              <summary>
                <strong>{group.name}</strong>
                <span>{service ? S.service : S.program}</span>
                <span>{usageSummary(group.paths)}</span>
                <span>{groupStatus(group.paths)}</span>
              </summary>
              <div className="compute-detail">
                {service && <p>{serviceOrigin(service)}</p>}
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
                    onClick={() => onManageAgent(group.agent!.id)}
                  >
                    {S.setup}
                  </button>
                )}
                {!group.paths.length && <p>{S.noPaths}</p>}
                {group.paths.map((path) => {
                  const item = describePath(path, services, cards);
                  return (
                    <div key={path.pathId} className="compute-path">
                      <div>
                        <strong>{item.label}</strong>
                        <p>
                          {S.costSource} · {item.source}
                        </p>
                        <ComputeUsage path={path} />
                        <p>
                          {S.accessLabels[path.access]}
                          {path.paused
                            ? " · " + S.paused
                            : !path.available
                              ? " · " + S.unavailable
                              : ""}
                        </p>
                        {path.access === "automatic" && (
                          <p>
                            {S.paid} · {S.rules[path.paid]}　{S.external} ·{" "}
                            {S.rules[path.external]}　{S.priority} ·{" "}
                            {path.priority ?? S.noPriority}
                          </p>
                        )}
                        {path.access === "manual" && (
                          <p>
                            {S.external} · {S.rules[path.external]}
                          </p>
                        )}
                      </div>
                      <div className="compute-actions">
                        {item.agent && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={disabled}
                            onClick={(event) =>
                              open(event.currentTarget, {
                                kind: "access",
                                path,
                                revision,
                              })
                            }
                          >
                            {S.accessTitle}
                          </button>
                        )}
                        {(path.access === "manual" ||
                          path.access === "automatic") && (
                          <button
                            type="button"
                            className="btn btn-text"
                            disabled={disabled}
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
                {service && group.paths.length > 0 && (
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
            onSaved={(result) => {
              setNotice({
                revision: result.revision,
                text: review.kind === "verify" ? S.verified : S.approved,
              });
              close();
            }}
          />
        )
      )}
    </section>
  );
}
