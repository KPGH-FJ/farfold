import { beforeEach, expect, it, vi } from "vitest";
import { beginProgramAuthenticationChange } from "./authentication";
import { emitOpeningHeader } from "./session_open_test_fixture";
import { composerDrafts } from "./drafts";
import { threads, type ThreadState } from "./sessions";
import { sendNewConversation } from "./new_conversation";
import {
  finishPendingConversation,
  rememberPendingConversation,
} from "./pending_conversation";

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));

type Wire = Parameters<typeof emitOpeningHeader>[0] & { cwd: string };
function finishOpen(wire: Wire, id: string) {
  const result = {
    cwd: wire.cwd,
    nativeSessionId: id,
    connectionId: `connection-${id}`,
    resumed: false,
    configOptions: [],
  };
  emitOpeningHeader(wire, result);
  return result;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => (resolve = yes));
  return { promise, resolve };
}

function closedConnections() {
  return h.invoke.mock.calls.flatMap(([command, wire]) =>
    command === "session_close" ? [wire.reconnectConnectionId] : [],
  );
}

const text = [{ type: "text" as const, text: "keep this text" }];

beforeEach(() => {
  let opened = 0;
  h.invoke.mockReset();
  h.invoke.mockImplementation(async (command: string, wire) => {
    if (command === "session_open")
      return finishOpen(wire, `draft-${++opened}`);
    if (command === "session_prompt") return { status: "accepted" };
    if (command === "settings_get")
      return wire?.key === "autoArchiveDays" ? 0 : null;
    return [];
  });
});

it("retires only the owned empty draft when the preference changes and leaves typed input in place", async () => {
  const input = { agentId: "toggle-owned", cwd: "/work" };
  const old = await threads.open(input);
  const setup = await threads.open({ ...input, draftScope: "preparation" });
  const other = await threads.open({ ...input, agentId: "other-agent" });
  const established = await threads.open({ ...input, cwd: "/other-work" });
  await sendNewConversation(established.key, text);
  expect(established.identity).toBe("established");
  const history = threads.markOpenFailed(
    "toggle-owned:/work:history",
    input.agentId,
    input.cwd,
    "history",
    "",
  );
  history.openError = null;
  composerDrafts.update("new", () => ({ text: text[0].text, attachments: [] }));
  const editor = composerDrafts.read("new");
  expect(await threads.open(input)).toBe(old);

  await threads.changeDraftRoute(input.agentId, async () => true);

  expect(threads.thread(old.key)).toBeUndefined();
  expect(threads.thread(setup.key)).toBe(setup);
  expect(threads.thread(other.key)).toBe(other);
  expect(threads.thread(history.key)).toBe(history);
  expect(threads.thread(established.key)).toBe(established);
  expect(closedConnections()).toEqual([old.connectionId]);
  expect(composerDrafts.read("new")).toBe(editor);
  await expect(sendNewConversation(old.key, text)).rejects.toThrow();
  expect(
    h.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
  ).toHaveLength(1);
  expect((await threads.open(input)).key).not.toBe(old.key);
});

it("keeps the same draft after an unchanged or rejected preference", async () => {
  const input = { agentId: "toggle-unchanged", cwd: "/work" };
  const old = await threads.open(input);
  await threads.changeDraftRoute(input.agentId, async () => false);
  await expect(
    threads.changeDraftRoute(input.agentId, async () => {
      throw new Error("selection failed");
    }),
  ).rejects.toThrow("selection failed");
  expect(await threads.open(input)).toBe(old);
  expect(closedConnections()).toEqual([]);
});

it("waits for the new preference and retires a delayed old opening", async () => {
  const input = { agentId: "toggle-opening", cwd: "/work" };
  const oldResult = deferred<void>();
  const preference = deferred<boolean>();
  const fallback = h.invoke.getMockImplementation()!;
  let opens = 0;
  h.invoke.mockImplementation((command: string, wire) => {
    if (command !== "session_open") return fallback(command, wire);
    if (++opens === 1) {
      const result = finishOpen(wire, "late-old");
      return oldResult.promise.then(() => result);
    }
    return Promise.resolve(finishOpen(wire, "fresh-new"));
  });
  const old = threads.open(input);
  const rejected = expect(old).rejects.toThrow();
  const change = threads.changeDraftRoute(
    input.agentId,
    () => preference.promise,
  );
  const newer = threads.open(input);
  expect(opens).toBe(1);
  preference.resolve(true);
  await change;
  expect((await newer).nativeSessionId).toBe("fresh-new");
  oldResult.resolve();
  await rejected;
  expect(closedConnections()).toEqual(["connection-late-old"]);
  expect(await threads.open(input)).toBe(await newer);
});

it.each(["route", "program", "program with a current caller"])(
  "does not open a retired model inspection after a delayed %s",
  async (stage) => {
    const input = {
      agentId: "editor-" + stage,
      cwd: "/work",
      cancelWaitingDraft: true as const,
    };
    const preference = deferred<boolean>();
    const release =
      stage === "route"
        ? () => preference.resolve(true)
        : beginProgramAuthenticationChange(input.agentId);
    const changing =
      stage === "route"
        ? threads.changeDraftRoute(input.agentId, () => preference.promise)
        : undefined;
    let current = true;
    const waiting = threads.open({
      ...input,
      inquirySignal: new AbortController().signal,
      inquiryCurrent: () => current,
    });
    const shared =
      stage === "program with a current caller"
        ? threads.open({
            ...input,
            inquirySignal: new AbortController().signal,
            inquiryCurrent: () => true,
          })
        : null;
    const result = expect(waiting).rejects.toThrow();
    current = false;
    expect(h.invoke.mock.calls.some(([name]) => name === "session_open")).toBe(
      false,
    );
    release();
    await changing;
    await result;
    if (shared) await expect(shared).resolves.toMatchObject({ cwd: input.cwd });
    expect(
      h.invoke.mock.calls.filter(([name]) => name === "session_open"),
    ).toHaveLength(shared ? 1 : 0);
    expect(
      h.invoke.mock.calls.some(([name]) => name === "session_prompt"),
    ).toBe(false);
  },
);

it("allows a fresh inspection after the previous caller left before the program choice settled", async () => {
  const input = {
    agentId: "editor-return",
    cwd: "/work",
    cancelWaitingDraft: true as const,
  };
  const finish = beginProgramAuthenticationChange(input.agentId);
  const first = new AbortController();
  const old = expect(
    threads.open({ ...input, inquirySignal: first.signal }),
  ).rejects.toThrow();
  first.abort();
  await Promise.resolve();
  const fresh = threads.open({
    ...input,
    inquirySignal: new AbortController().signal,
  });
  expect(h.invoke.mock.calls.some(([name]) => name === "session_open")).toBe(
    false,
  );
  finish();
  await old;
  await expect(fresh).resolves.toMatchObject({ cwd: input.cwd });
  expect(
    h.invoke.mock.calls.filter(([name]) => name === "session_open"),
  ).toHaveLength(1);
  expect(
    h.invoke.mock.calls.some(
      ([name]) =>
        name === "session_prompt" || name === "session_cancel_waiting_draft",
    ),
  ).toBe(false);
});

it("rejects held first-send ownership before dispatch and preserves pending input", async () => {
  const input = { agentId: "toggle-held", cwd: "/work" };
  const original: ThreadState = await threads.open(input);
  const draft = { text: text[0].text, attachments: [], sendPending: true };
  composerDrafts.update("new", () => draft);
  const attempt = await rememberPendingConversation("new", draft, original);
  const preference = deferred<boolean>();
  const changing = threads.changeDraftRoute(
    input.agentId,
    () => preference.promise,
  );
  const send = sendNewConversation(original.key, text, attempt);
  const rejected = expect(send).rejects.toThrow();
  await vi.waitFor(() => expect(original.submitting).toBe(true));
  expect(h.invoke.mock.calls.some(([name]) => name === "session_prompt")).toBe(
    false,
  );
  preference.resolve(true);
  await changing;
  await rejected;
  finishPendingConversation(attempt, "rejected");
  expect(threads.thread(original.key)).toBe(original);
  expect(composerDrafts.read("new")).toEqual({
    text: draft.text,
    attachments: [],
    sendPending: false,
  });
  expect(h.invoke.mock.calls.some(([name]) => name === "session_prompt")).toBe(
    false,
  );
  expect((await threads.open(input)).key).not.toBe(original.key);
});

it("returns editor input when a session-scoped handoff crosses the preference commit", async () => {
  const input = { agentId: "toggle-editor", cwd: "/work" };
  const old = await threads.open(input);
  const key = `session:${old.key}`;
  const draft = { text: text[0].text, attachments: [] };
  composerDrafts.update(key, () => draft);
  const preference = deferred<boolean>();
  const changing = threads.changeDraftRoute(
    input.agentId,
    () => preference.promise,
  );
  const rejected = expect(
    threads.send(old.key, text, { key, value: draft }),
  ).rejects.toThrow();
  await vi.waitFor(() => expect(old.submitting).toBe(true));
  preference.resolve(true);
  await changing;
  await rejected;
  expect(composerDrafts.read(key)).toBe(draft);
  expect(old.queued).toEqual([]);
  expect(h.invoke.mock.calls.some(([name]) => name === "session_prompt")).toBe(
    false,
  );
});

it.each(["close refused", "late approval"])(
  "keeps the original SDK draft and its channel after %s while selecting the new program",
  async (scenario) => {
    const previous = h.invoke.getMockImplementation()!;
    const release = deferred<void>();
    const closeSeen = deferred<void>();
    let owner: Wire | undefined;
    h.invoke.mockImplementation(async (command: string, wire) => {
      if (command === "session_open" && !owner) owner = wire;
      if (command === "session_close") {
        closeSeen.resolve();
        await release.promise;
        if (scenario === "close refused")
          throw new Error("busy original owner");
      }
      return previous(command, wire);
    });
    const input = { agentId: `toggle-retain-${scenario}`, cwd: "/work" };
    const original = await threads.open(input);
    await threads.changeDraftRoute(input.agentId, async () => true);
    await closeSeen.promise;
    if (scenario === "late approval") {
      owner!.channel.onmessage({
        kind: "permissionRequest",
        requestId: "old-program-choice",
        toolCall: { toolCallId: "old-tool", title: "Owned tool" },
        options: [{ optionId: "yes", kind: "allow_once", name: "Allow" }],
      });
    }
    release.resolve();
    const replacement = await threads.open(input);
    expect(replacement).not.toBe(original);
    expect(threads.thread(original.key)).toBe(original);
    if (scenario === "late approval") {
      expect(
        original.pendingPermissions.map((request) => request.requestId),
      ).toEqual(["old-program-choice"]);
      expect(replacement.pendingPermissions).toEqual([]);
    }
    expect(closedConnections()).toEqual([original.connectionId]);
    expect(
      h.invoke.mock.calls.some(
        ([cmd]) => cmd === "session_dismiss" || cmd === "session_prompt",
      ),
    ).toBe(false);
  },
);

it.each([true, false])(
  "rechecks links after a cancelled program choice overlaps the final check (still readable %s)",
  async (stillReadable) => {
    const input = {
      agentId: `toggle-during-file-check-${stillReadable}`,
      cwd: "/work",
    };
    const draft = await threads.open(input);
    const selected = {
      type: "resource_link" as const,
      name: "Selected",
      uri: "file:///selected.txt",
    };
    const preference = deferred<boolean>();
    const original = h.invoke.getMockImplementation()!;
    let readable = true;
    let checking = false;
    h.invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") {
        if (!readable) throw { code: "unreadable" };
        if (
          !checking &&
          h.invoke.mock.calls.some(
            ([name, wire]) =>
              name === "settings_set" && wire?.value?.activity?.[draft.key],
          )
        ) {
          checking = true;
          void threads.changeDraftRoute(
            input.agentId,
            () => preference.promise,
          );
        }
      }
      return original(command, args);
    });
    const send = threads.send(draft.key, [...text, selected]);
    try {
      await vi.waitFor(() => expect(checking).toBe(true));
      expect(
        h.invoke.mock.calls.some(([name]) => name === "session_prompt"),
      ).toBe(false);
    } finally {
      readable = stillReadable;
      preference.resolve(false);
    }
    expect((await send).status).toBe(stillReadable ? "accepted" : "rejected");
    expect(
      h.invoke.mock.calls.filter(
        ([name, wire]) =>
          name === "draft_attachment_check" &&
          wire.uri === selected.uri &&
          !wire.embed,
      ),
    ).toHaveLength(3);
    expect(
      h.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(stillReadable ? 1 : 0);
    expect(draft.identity).toBe(stillReadable ? "established" : "draft");
  },
);

it.each([
  "codex-official-check",
  "codex-official-readonly-work",
  "codex-official-work",
] as const)(
  "does not open a withdrawn %s after a pending account change",
  async (openPurpose) => {
    const agentId = "waiting-" + openPurpose;
    const finish = beginProgramAuthenticationChange(agentId);
    const controller = new AbortController();
    const retired = threads.open({
      agentId,
      cwd: "/work",
      openPurpose,
      fresh: true,
      draftIntent: { id: "retired", attempt: 1 },
      ...(openPurpose !== "codex-official-check" && {
        cancelWaitingDraft: true,
      }),
      inquirySignal: controller.signal,
    });
    const result = expect(retired).rejects.toThrow();
    controller.abort();
    finish();
    await result;
    expect(
      h.invoke.mock.calls.filter(([name]) => name === "session_open"),
    ).toHaveLength(0);
  },
);
