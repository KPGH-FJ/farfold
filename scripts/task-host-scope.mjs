// Only enable can attest a grant with no worker or model. An old cursor
// cannot establish coexistence, even if its host happens to be idle.
import { identity, observationOnly, targets } from "./task-events.mjs";

export function reservations({ schema, host, jobs }) {
  if (!host?.active) return () => false;
  if (
    schema !== 3 ||
    host.observationOnly !== true ||
    !jobs.some((j) => j.host?.action === "observe" && j.owner === host.owner)
  )
    return () => true;
  const goals = new Set(),
    waits = new Set(),
    prs = new Set();
  for (const job of jobs) {
    if (!job.host || ["done", "cancelled", "superseded"].includes(job.state))
      continue;
    if (
      job.owner !== host.owner ||
      job.state !== "waiting" ||
      job.claim ||
      job.host.action !== "observe" ||
      job.host.history?.length !== 0 ||
      !observationOnly(job.input) ||
      identity(job.input) !== job.id
    )
      return () => true;
    prs.add(job.input.pr);
    for (const target of targets(job)) {
      goals.add(target.goal);
      waits.add(identity({ ...job.input, ...target }));
    }
  }
  return ({ goal, waits: linked, pr }) =>
    goals.has(goal) || prs.has(pr) || !!linked?.some((id) => waits.has(id));
}
