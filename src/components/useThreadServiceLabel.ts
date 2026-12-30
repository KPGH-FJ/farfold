import { useEffect, useState } from "react";
import {
  listCredentials,
  subscribeCredentialChanges,
} from "../runtime/credentials";
import type { ThreadState } from "../runtime/session_types";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS } from "../runtime/workspace_strings";

/** Only the service actually opened on this connection can name it. A saved
 * service may have since been replaced under the same ID. */
export function useThreadServiceLabel(thread: ThreadState) {
  const { id, model, fingerprint } = thread.service ?? {};
  const revision = thread.serviceBinding?.revision;
  const context = JSON.stringify([
    thread.key,
    thread.connectionId,
    thread.serviceContext,
    id,
    model,
    fingerprint,
    revision,
  ]);
  const [source, setSource] = useState<{
    context: string;
    label: string;
  } | null>(null);
  useEffect(() => {
    if (!id || !revision || !fingerprint || !model) return;
    let ticket = 0;
    const read = () => {
      const request = ++ticket;
      setSource(null);
      void listCredentials()
        .then((items) => {
          if (request !== ticket) return;
          const service = items.find(
            (item) =>
              item.id === id &&
              item.revision === revision &&
              item.fingerprint === fingerprint &&
              item.complete &&
              !item.deleting &&
              item.purpose !== "authentication" &&
              item.models.includes(model),
          );
          setSource({
            context,
            label: service?.label || STRINGS.service.unavailable,
          });
        })
        .catch(() => {
          if (request === ticket)
            setSource({ context, label: STRINGS.service.unavailable });
        });
    };
    const stop = subscribeCredentialChanges(read);
    read();
    return () => {
      ticket++;
      stop();
    };
  }, [context, id, revision, fingerprint, model]);
  return source?.context === context
    ? source.label
    : WORKSPACE_STRINGS.savedSource;
}

/** A local queue entry or SDK offer is not evidence of acceptance. */
export function promptProgress(thread: ThreadState) {
  const submission = thread.promptSubmission;
  if (
    !thread.submitting ||
    !submission ||
    !thread.connectionId ||
    submission.connectionId !== thread.connectionId ||
    thread.uncertainPrompt ||
    thread.connectionOutcomeUnknown ||
    thread.stopUnconfirmed ||
    thread.stopping
  )
    return null;
  const phase = thread.promptAdmission?.phase;
  if (submission.deliveryConfirmed)
    return thread.running ? STRINGS.compute.processing : null;
  if (phase === "offered") return STRINGS.compute.confirming;
  if (thread.promptAdmission?.cancelling) return STRINGS.compute.withdrawing;
  return phase === "waiting"
    ? STRINGS.compute.waiting
    : STRINGS.compute.preparing;
}
