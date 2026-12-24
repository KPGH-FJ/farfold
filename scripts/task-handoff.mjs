// A retired host can explicitly return an unfinished read-only event. Preserve the
// original identity and cancellation. No request is made by this command.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { transaction } from "./task-followup.mjs";
import { checkPrivatePath } from "./private-evidence.mjs";
import {
  identity,
  observationOnly,
  targets,
  checkExclusive,
  checkWaitAvailable,
} from "./task-events.mjs";
import { home, launch, load, unchanged, need } from "./task-host-config.mjs";
import {
  artifactBytes,
  hash,
  operation,
  specification,
  exact,
  timestamp,
} from "./task-worker.mjs";

export function transferableObservation(j) {
  return (
    observationOnly(j.input) &&
    j.host?.action === "observe" &&
    j.host.history.length === 0 &&
    !j.host.result &&
    !j.host.issue &&
    !j.host.needsReview &&
    ((j.host.lastObservationAt === undefined &&
      j.host.lastObservation === undefined) ||
      (j.host.lastObservation === "pending" &&
        Number.isFinite(Date.parse(j.host.lastObservationAt)))) &&
    !j.host.measurements?.length &&
    !j.claim &&
    !j.claimedAt &&
    !j.revision &&
    !j.result &&
    !j.observedAt
  );
}

function unloaded(ctx) {
  if (ctx.host === "manual") return;
  need(ctx.host === "launchd", "unload-first");
  const service = launch(ctx);
  need(service.loaded === false && service.installed === false, "unload-first");
}

function matches(ctx, j) {
  const task = ctx.jobs.find((t) => operation(t) === j.host.op);
  return (
    ctx.mode === "main" &&
    ctx.model === null &&
    ctx.owner === j.owner &&
    task?.action === "observe" &&
    task.intent === j.host.intent &&
    specification(task) === j.host.spec &&
    isDeepStrictEqual(task.input, j.input) &&
    targets(j).every((target) =>
      ctx.jobs.some(
        (other) =>
          other.action === "observe" &&
          isDeepStrictEqual(other.input, { ...j.input, ...target }),
      ),
    )
  );
}

export async function handoff(base, data) {
  const { id, owner, input, retired, authorized, to, grant } = data;
  exact(
    data,
    "id owner operation input retired authorized to" +
      (to === "host" ? " grant" : ""),
  );
  need(
    authorized === true &&
      ["foreground", "host"].includes(to) &&
      /^[a-f0-9]{64}$/.test(retired) &&
      observationOnly(input) &&
      id === identity(input),
    "check-handoff",
  );
  const archive = home + "/grant-" + retired + ".json";
  await checkPrivatePath(base.root, archive);
  const path = join(base.root, archive);
  const bytes = artifactBytes(path);
  need(hash(bytes) === retired, "archive-changed");
  const old = JSON.parse(bytes);
  need(old.cwd === base.cwd && old.owner === owner, "handoff-mismatch");
  unloaded({ ...old, ...base, fingerprint: retired });
  const next = to === "host" ? await load(base) : null;
  return transaction(base.root, "write", (s) => {
    need(
      !s.host?.active &&
        !s.host?.changing &&
        !s.jobs.some(
          (j) =>
            j.host &&
            ["waiting", "ready", "claimed", "unverified"].includes(j.state),
        ),
      "disable-first",
    );
    const j = s.jobs.find((row) => row.id === id);
    need(
      j?.state === "cancelled" &&
        j.host?.withdrawn === retired &&
        j.host.retired === retired &&
        !j.host.releasedTo &&
        transferableObservation(j) &&
        j.owner === owner &&
        j.host.op === data.operation &&
        isDeepStrictEqual(input, j.input) &&
        matches(old, j) &&
        hash(artifactBytes(path)) === retired,
      "review-original",
    );
    checkTransfer(s.jobs, j);
    if (next) {
      unchanged(next);
      need(
        next.grant === grant &&
          next.grant !== old.grant &&
          Date.now() < Date.parse(next.until) &&
          matches(next, j),
        "check-new-grant",
      );
    } else
      need(
        !lstatSync(base.config, { throwIfNoEntry: false }),
        "configured-host",
      );
    (j.transfers ??= []).push({
      priorHost: { ...j.host },
      closedAt: j.closedAt,
      owner,
      to,
      authorizedAt: timestamp(),
      ...(next ? { grant, fingerprint: next.fingerprint } : {}),
    });
    if (next) {
      // Still withdrawn. Only the matching grant's separate enable can
      // restore it and begin polling.
      j.host.releasedTo = next.fingerprint;
    } else {
      delete j.host;
      delete j.closedAt;
      j.state = "waiting";
    }
    return { id, to, state: j.state };
  });
}

function checkTransfer(jobs, j) {
  checkExclusive(jobs, j);
  for (const target of targets(j))
    checkWaitAvailable(jobs, { ...j.input, ...target });
}

export function reopen(ctx, j, jobs) {
  checkTransfer(jobs, j);
  const previous = j.transfers?.at(-1);
  need(
    previous?.to === "host" &&
      previous.fingerprint === ctx.fingerprint &&
      previous.grant === ctx.grant &&
      j.host.releasedTo === ctx.fingerprint &&
      j.state === "cancelled" &&
      transferableObservation(j) &&
      matches(ctx, j) &&
      previous.priorHost.retired === j.host.retired &&
      j.host.retired === j.host.withdrawn &&
      /^[a-f0-9]{64}$/.test(j.host.retired) &&
      hash(
        artifactBytes(
          join(ctx.root, home, "grant-" + j.host.retired + ".json"),
        ),
      ) === j.host.retired,
    "review-original",
  );
  delete j.host.releasedTo;
  delete j.host.withdrawn;
  delete j.host.retired;
  delete j.closedAt;
  j.state = "waiting";
}
