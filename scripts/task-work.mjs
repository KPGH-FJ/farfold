// The foreground lead decides equivalence and supplies only scoped references.
// This is a guard on the original cursor, not an executor or permission source.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { canonicalJson } from "./acceptance-receipts.mjs";
import { transaction, capture } from "./task-followup.mjs";
import { commonDir, sameRepository } from "./task-intake.mjs";
import { transition, identity } from "./task-events.mjs";

const code = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
const priorities = ["risk", "delivery", "usage", "other"];
const states = [
  "new",
  "covered",
  "partial",
  "verification",
  "unknown",
  "owned",
];
const kinds = [
  "develop",
  "explore",
  "verify",
  "push",
  "build",
  "rerun",
  "install",
  "send",
  "merge",
];
const active = (row) => ["claimed", "unknown"].includes(row?.status);
const stamp = (item) =>
  createHash("sha256").update(canonicalJson(item)).digest("hex");
const list = (xs) =>
  Array.isArray(xs) && xs.length <= 64 && new Set(xs).size === xs.length;
function validate(item) {
  for (const name of ["id", "goal", "owner", "input", "platform"])
    assert.match(item[name], code);
  assert.match(item.head, /^[a-f0-9]{40}$/);
  assert.ok(Number.isSafeInteger(item.revision) && item.revision > 0);
  assert.ok(
    priorities.includes(item.priority) &&
      states.includes(item.coverage) &&
      kinds.includes(item.kind),
  );
  if (["covered", "partial", "verification"].includes(item.coverage))
    assert.match(item.evidence, code);
  if (item.coverage === "partial") assert.match(item.delta, code);
  if (item.coverage === "verification") assert.equal(item.kind, "verify");
  const { resources = [], waits = [], needs = {} } = item;
  assert.ok(
    list(resources) &&
      list(waits) &&
      needs &&
      typeof needs === "object" &&
      !Array.isArray(needs),
  );
  for (const key of resources) assert.match(key, code);
  for (const key of waits) assert.match(key, /^[a-f0-9]{64}$/);
  for (const [id, rev] of Object.entries(needs)) {
    assert.match(id, code);
    assert.ok(Number.isSafeInteger(rev) && rev > 0);
  }
}
// Include all prerequisite inputs, even when the lead supplied already
// covered steps which had never been claimed in this repository.
function scopeOf(item, items) {
  const inputs = new Map();
  function add(current) {
    if (inputs.has(current.id)) return;
    inputs.set(current.id, stamp(current));
    for (const id of Object.keys(current.needs ?? {})) {
      const upstream = items.find((x) => x.id === id);
      if (upstream) add(upstream);
    }
  }
  add(item);
  return stamp(Object.fromEntries(inputs));
}
function assess(items, rows, checking) {
  const decisions = new Map();
  function decide(item, path = new Set()) {
    if (!item) return "missing";
    if (path.has(item.id)) return "cycle";
    if (decisions.has(item)) return decisions.get(item);
    const decision = evaluate(item, new Set([...path, item.id]));
    decisions.set(item, decision);
    return decision;
  }
  function evaluate(item, path) {
    const prior = rows.find((r) => r.id === item.id);
    if (active(prior) && prior !== checking)
      return prior.status === "unknown" ? "inspect" : "follow";
    if (
      prior?.external &&
      prior.status === "done" &&
      prior.stamp !== scopeOf(item, items)
    )
      return "inspect";
    if (prior && prior.revision >= item.revision) {
      if (prior.stamp !== scopeOf(item, items)) return "changed";
      if (prior.status === "withdrawn") return "withdrawn";
    }
    if (item.coverage === "unknown") return "inspect";
    if (item.coverage === "owned") return "follow";

    for (const [id, rev] of Object.entries(item.needs ?? {})) {
      const upstream = items.find((i) => i.id === id);
      if (upstream && upstream.revision !== rev) return "changed";
      const result = decide(upstream, path);
      if (result !== "reuse")
        return ["cycle", "missing", "changed", "withdrawn"].includes(result)
          ? result
          : "wait";
    }
    if (
      item.coverage === "covered" ||
      (prior?.status === "done" && prior.revision === item.revision)
    )
      return "reuse";
    if (
      rows.some(
        (row) =>
          row !== checking &&
          active(row) &&
          row.resources.some((key) => item.resources?.includes(key)),
      )
    )
      return "busy";
    return item.coverage === "partial" ? "delta" : item.kind;
  }
  const actions = items.map((item) => {
    const prior = rows.find((r) => r.id === item.id);
    return {
      id: item.id,
      decision: decide(item),
      owner: active(prior) ? prior.owner : item.owner,
      evidence:
        prior?.stamp === scopeOf(item, items)
          ? (prior.proof ?? item.evidence)
          : item.evidence,
      delta: item.delta,
    };
  });
  const ready = items
    .filter((item) => [...kinds, "delta"].includes(decisions.get(item)))
    .sort(
      (a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority),
    )
    .map((item) => item.id);
  return { actions, ready };
}

export function foreground(
  root,
  mode,
  { items, id, owner, claim, proof, record, authorized },
  head,
) {
  assert.ok(
    Array.isArray(items) && items.length && list(items.map((x) => x.id)),
  );
  items.forEach(validate);
  assert.ok(
    [
      "inspect",
      "claim",
      "check",
      "done",
      "withdraw",
      "unknown",
      "not-started",
    ].includes(mode),
  );
  const readOnly = ["inspect", "check"].includes(mode);
  return transaction(
    root,
    readOnly ? "inspect" : "write",
    async (state, registered) => {
      const rows = state.foreground ?? [];
      const open = registered && state.enabled && !state.host?.active;
      if (mode === "inspect") return { ...assess(items, rows), open };
      const item = items.find((x) => x.id === id);
      assert.ok(item && owner === item.owner && registered);
      const report = async (status) => {
        // Only facts observed by the current operator can classify a repeat
        // or intervention. The original proof stays outside the cursor.
        const event = record ?? {
          taskId: item.goal,
          runId: proof ?? stamp(item),
          ...(status === "unknown"
            ? { issue: { kind: "unknown" } }
            : { decision: "expected" }),
        };
        assert.equal(event.taskId, item.goal);
        assert.match(event.runId, code);
        const { measurements, notices } = await capture(state, event);
        return { status, measurements, notices };
      };
      const prior = rows.find((r) => r.id === id);
      const match =
        prior?.stamp === scopeOf(item, items) && prior?.owner === owner;
      const held = match && prior.claim && claim === prior.claim;
      if (mode === "check" || mode === "claim") {
        // Re-read local inputs inside the same transaction. Remote facts must
        // already have been compared by the lead outside this short lock.
        assert.ok(open && head() === item.head);
        if (mode === "check") assert.ok(held && prior.status === "claimed");
        assert.ok(
          assess(
            items,
            rows,
            mode === "check" ? prior : undefined,
          ).ready.includes(id),
        );
        if (mode === "check") return { current: true };
      }
      if (mode === "done" || mode === "unknown" || mode === "not-started") {
        assert.ok(held && active(prior));
        if (mode === "unknown") {
          prior.status = "unknown";
          return report(prior.status);
        }
        assert.match(proof, code);
        if (mode === "not-started") {
          assert.ok(open && authorized === true);
          assert.match(proof, /^[a-f0-9]{64}$/);
          assert.ok(!rows.some((r) => r.consumed?.includes(proof)));
          (prior.consumed ??= []).push(proof);
        }
        prior.proof = proof;
        prior.status = mode;
        delete prior.claim;
        return report(mode);
      }
      const row = {
        id,
        owner,
        goal: item.goal,
        head: item.head,
        platform: item.platform,
        kind: item.kind,
        consumed: prior?.consumed ?? [],
        revision: item.revision,
        stamp: scopeOf(item, items),
        external: !["develop", "explore", "verify"].includes(item.kind),
        resources: item.resources ?? [],
        waits: item.waits ?? [],
      };
      if (mode === "withdraw") {
        assert.match(proof, code);
        assert.ok(
          !prior ||
            (!active(prior) &&
              match &&
              !(prior.external && prior.status === "done")),
        );
        for (const wait of item.waits ?? []) {
          assert.ok(
            ![...items, ...rows].some(
              (other) => other.id !== id && other.waits?.includes(wait),
            ),
          );
          const job = state.jobs.find((j) => j.id === wait);
          assert.ok(
            job &&
              !job.host &&
              !job.references?.length &&
              job.input.goal === item.goal &&
              job.input.platform === item.platform &&
              job.input.head === item.head &&
              identity(job.input) === wait,
          );
          transition(job, "cancel", owner, new Date().toISOString());
        }
        row.status = "withdrawn";
        row.proof = proof;
      } else {
        row.status = "claimed";
        row.claim = randomUUID();
      }
      state.foreground = [...rows.filter((r) => r.id !== id), row];
      return mode === "withdraw"
        ? report(row.status)
        : { status: row.status, claim: row.claim };
    },
  );
}

export function checkAssignment(mode, data) {
  assert.ok(sameRepository());
  return foreground(commonDir(process.cwd()), mode, data, () =>
    execFileSync(
      "git",
      [
        "--no-optional-locks",
        "--no-replace-objects",
        "rev-parse",
        "--verify",
        "HEAD",
      ],
      { encoding: "utf8", timeout: 3000, stdio: "pipe" },
    ).trim(),
  );
}
