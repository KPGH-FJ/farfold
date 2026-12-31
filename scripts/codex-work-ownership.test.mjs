import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { it } from "vitest";
import {
  cwd,
  environment,
  hasRolloutOwner,
  methods,
  openParams,
  promptParams,
  readSettings,
  readWorker,
  rollout,
  target,
  thread,
  threadId,
  turnId,
} from "./codex-work.fixture.mjs";

const loadParams = { ...openParams, sessionId: threadId };
const { reasoningEffort, sandbox, runtimeWorkspaceRoots, ...profile } =
  readSettings;
const update = {
  ...profile,
  effort: reasoningEffort,
  sandboxPolicy: sandbox,
  environments: [environment],
  collaborationMode: {
    mode: "default",
    settings: { model: target.model, reasoning_effort: target.effort },
  },
};
const interrupted = {
  id: "previous-turn",
  itemsView: "full",
  status: "interrupted",
  items: [
    {
      id: "question",
      type: "userMessage",
      content: [{ type: "text", text: "First question" }],
    },
    { id: "answer", type: "agentMessage", text: "Partial answer" },
  ],
};
const native = it.runIf(hasRolloutOwner);

native(
  "confirms only a fully read native zero-turn history for the original owner",
  async () => {
    for (const [page, empty] of [
      [{ data: [], nextCursor: null }, true],
      [
        {
          data: [],
          nextCursor: null,
          backwardsCursor: null,
          itemsRevision: null,
        },
        true,
      ],
      [{ data: [], nextCursor: null, itemsRevision: "unverified" }, false],
      [{ data: [], nextCursor: null, itemsRevision: 0 }, false],
      [{ data: [], nextCursor: null, itemsRevision: null, extra: null }, false],
      [{ data: [], nextCursor: null, backwardsCursor: "omitted" }, false],
      [
        {
          data: [{ ...interrupted, status: "completed", items: [] }],
          nextCursor: null,
        },
        false,
      ],
      [{ data: [interrupted], nextCursor: null }, false],
    ]) {
      const f = await readWorker((method) =>
        method === "thread/turns/list" ? page : undefined,
      );
      const opened = await f.worker.request("session/load", loadParams);
      assert.equal(
        opened._meta?.farfoldVerifiedEmpty,
        empty ? threadId : undefined,
      );
      assert.equal(
        methods(f).filter((name) => name === "thread/turns/list").length,
        1,
      );
      assert.ok(!methods(f).includes("turn/start"));
    }
    const f = await readWorker();
    const created = await f.worker.request("session/new", openParams);
    assert.equal(created._meta?.farfoldVerifiedEmpty, undefined);
  },
);

native(
  "replays a stopped turn before admitting a new reply on the same idle owner",
  async () => {
    const f = await readWorker((method) => {
      if (method === "thread/resume") {
        f.worker.notification("account/updated", {
          authMode: "chatgpt",
          reason: "workspaceRoutingReady",
        });
        f.worker.notification("thread/settings/updated", {
          threadId,
          threadSettings: update,
        });
      }
      if (method === "thread/turns/list")
        return { nextCursor: null, data: [interrupted] };
    });
    await f.worker.request("session/load", loadParams);
    assert.deepEqual(
      f.events
        .slice(0, 2)
        .map((e) => [e.params.sessionId, e.params.update.content.text]),
      [
        [threadId, "First question"],
        [threadId, "Partial answer"],
      ],
    );
    assert.deepEqual(f.events.slice(2), [
      {
        method: "_farfold/session/history_outcome",
        params: {
          sessionId: threadId,
          userMessageId: "previous-turn:question",
          stopReason: "aborted",
        },
      },
    ]);
    assert.ok(!methods(f).includes("turn/start"));
    f.worker.notification("thread/settings/updated", {
      threadId,
      threadSettings: update,
    });
    const result = f.worker.request("session/prompt", promptParams);
    await f.waitFor("turn/start");
    f.worker.notification("thread/status/changed", {
      threadId,
      status: { type: "active", activeFlags: [] },
    });
    f.worker.notification("turn/started", { threadId, turn: { id: turnId } });
    f.worker.notification("turn/completed", {
      threadId,
      turn: { id: turnId, status: "completed" },
    });
    assert.deepEqual(await result, { stopReason: "end_turn" });
    assert.deepEqual(
      f.calls
        .filter(([method]) => method === "turn/start")
        .map(([, p]) => [p.threadId, p.runtimeWorkspaceRoots]),
      [[threadId, runtimeWorkspaceRoots]],
    );
    assert.equal(f.failed(), 0);
  },
);

native(
  "rejects partial, active or duplicate turns before projecting any history",
  async () => {
    for (const bad of [
      { status: "inProgress" },
      { status: "unknown" },
      { status: undefined },
      { itemsView: "notLoaded" },
      { itemsView: "summary" },
      { itemsView: null },
      { id: interrupted.id },
      { items: [interrupted.items[0], interrupted.items[0]] },
    ]) {
      const f = await readWorker((method, calls) => {
        if (method !== "thread/turns/list") return;
        return calls.at(-1)[1].cursor
          ? {
              nextCursor: null,
              data: [{ ...interrupted, id: "second", ...bad }],
            }
          : { nextCursor: "last", data: [interrupted] };
      });
      await assert.rejects(f.worker.request("session/load", loadParams));
      assert.equal(f.events.length, 0);
      assert.ok(!methods(f).includes("turn/start"));
    }
  },
);

native(
  "does not mistake a foreign or active owner for an idle original before send",
  async () => {
    for (const change of [
      { status: { type: "active" } },
      { status: { type: "notLoaded" } },
      { status: null },
      { id: "other" },
      { sessionId: "other" },
      { path: null },
      { cwd: "/other" },
      { modelProvider: "other" },
      { model: null },
      { reasoningEffort: null },
      { model: "another" },
      { reasoningEffort: "low" },
      { environments: null },
      { environments: [] },
      { environments: [{ ...environment, environmentId: "remote" }] },
      {
        environments: [
          { ...environment, runtimeWorkspaceRoots: [cwd, "/other"] },
        ],
      },
    ]) {
      let changed = false;
      const f = await readWorker((method) => {
        if (method === "thread/read" && changed)
          return { thread: { ...thread, path: rollout, ...change } };
        if (method === "turn/start") throw new Error("unexpected submission");
      });
      await f.worker.request("session/load", loadParams);
      changed = true;
      await assert.rejects(f.worker.request("session/prompt", promptParams));
      assert.ok(!methods(f).includes("turn/start"));
    }
  },
);

native(
  "rejects conflicting app-server settings and account updates before submission",
  async () => {
    for (const drift of [
      { environments: undefined },
      { environments: null },
      { environments: [] },
      { sandbox: readSettings.sandbox },
      { reasoningEffort: "low" },
      { effort: "low" },
      { modelProvider: "vendor" },
      { serviceTier: "fast" },
      { collaborationMode: { mode: "default", settings: { model: "other" } } },
      {
        collaborationMode: {
          mode: "default",
          settings: { model: target.model, reasoning_effort: "low" },
        },
      },
      { sandboxPolicy: { ...sandbox, networkAccess: true } },
      { activePermissionProfile: null },
      { approvalsReviewer: "auto_review" },
      "apiKey",
      null,
    ]) {
      const f = await readWorker((method) => {
        if (method === "turn/start") throw new Error("unexpected submission");
      });
      await f.worker.request("session/new", openParams);
      if (typeof drift === "string" || drift == null)
        f.worker.notification("account/updated", {
          reason: "workspaceRoutingReady",
          authMode: drift,
        });
      else
        f.worker.notification("thread/settings/updated", {
          threadId,
          threadSettings: { ...update, ...drift },
        });
      assert.equal(f.failed(), 1);
      await assert.rejects(f.worker.request("session/prompt", promptParams));
      assert.ok(!methods(f).includes("turn/start"));
    }
  },
);

native(
  "does not join a turn that appeared while resuming, reading history, or checking a prompt",
  async () => {
    for (const step of ["thread/resume", "thread/turns/list", "thread/read"]) {
      for (const method of [
        "turn/started",
        "thread/status/changed",
        "model/rerouted",
      ]) {
        let sending = false;
        const f = await readWorker((name) => {
          if (name === step && (name !== "thread/read" || sending))
            f.worker.notification(method, {
              threadId,
              turn: { id: "another" },
              status: { type: "active" },
            });
          if (name === "turn/start") throw new Error("unexpected submission");
        });
        await assert.rejects(async () => {
          await f.worker.request("session/load", loadParams);
          sending = true;
          await f.worker.request("session/prompt", promptParams);
        });
        assert.ok(!methods(f).includes("turn/start"));
      }
    }
  },
);

native(
  "keeps the raw reroute receipt and never acknowledges a successful or retryable prompt",
  async () => {
    const f = await readWorker();
    await f.worker.request("session/new", openParams);
    const result = f.worker.request("session/prompt", promptParams);
    await f.waitFor("turn/start");
    await setImmediate();
    const method = "model/rerouted";
    const params = {
      threadId,
      turnId,
      fromModel: target.model,
      toModel: "replacement",
      reason: "other",
    };
    const frame = { jsonrpc: "2.0", method, params };
    await f.worker.notification(method, params, frame);
    f.worker.notification("turn/completed", {
      threadId,
      turn: { id: turnId, status: "completed" },
    });
    assert.equal(await result, undefined);
    assert.equal(f.failed(), 1);
    assert.deepEqual(f.events, [
      {
        method: "_farfold/session/native_event",
        params: { sessionId: threadId, event: frame },
      },
    ]);
    await assert.rejects(f.worker.request("session/prompt", promptParams));
    assert.equal(methods(f).filter((m) => m === "turn/start").length, 1);
  },
);

native(
  "keeps a failed partial answer with its actual question and never closes a successful one",
  async () => {
    const f = await readWorker((method) => {
      if (method === "thread/turns/list")
        return {
          data: [
            { ...interrupted, status: "failed" },
            { ...interrupted, id: "other-turn", status: "completed" },
          ],
          nextCursor: null,
        };
    });
    await f.worker.request("session/load", loadParams);
    assert.deepEqual(
      f.events.map((e) => e.method),
      [
        "session/update",
        "session/update",
        "_farfold/session/history_outcome",
        "session/update",
        "session/update",
      ],
    );
    assert.deepEqual(f.events[2].params, {
      sessionId: threadId,
      userMessageId: "previous-turn:question",
      stopReason: "failed",
    });
    assert.equal(f.failed(), 0);
    assert.ok(!methods(f).includes("turn/start"));
  },
);
