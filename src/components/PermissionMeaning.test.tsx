import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PermissionOption } from "../runtime/session_types";

const h = vi.hoisted(() => ({
  pick: null as ((option: PermissionOption) => void) | null,
  invoke: vi.fn().mockResolvedValue({ status: "submitted" }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
vi.mock("../runtime/performance-trace", () => ({ traceAfterPaint: vi.fn() }));
vi.mock("./thread-items", async (original) => {
  const actual = await original<typeof import("./thread-items")>();
  return {
    ...actual,
    ApprovalCard: (props: Parameters<typeof actual.ApprovalCard>[0]) => {
      h.pick = props.onPick;
      return actual.ApprovalCard(props);
    },
  };
});
import { threads, type ThreadState } from "../runtime/sessions";
import { OpeningInquiryOwner } from "../runtime/opening_inquiries";
import { ThreadView } from "./ThreadView";
import { LiveDraftApproval } from "./LiveDraftApproval";
import { DecisionLine } from "./PermissionDecisionLine";
import { STRINGS } from "../runtime/strings";

let serial = 0;
const owners: OpeningInquiryOwner[] = [];
const channel = threads as unknown as {
  applyChannelEvent(key: string, event: unknown): void;
};
function seed(kind: string) {
  const id = `meaning-${++serial}`;
  const state = threads.markOpenFailed(
    `a:/fixture:${id}`,
    "a",
    "/fixture",
    id,
    "fixture",
  );
  state.openError = null;
  state.running = true;
  const option = { optionId: "original-choice", name: "外部规则选项", kind };
  const request = {
    sessionId: id,
    options: [option],
    _meta: { opaque: [null, 42] },
  };
  channel.applyChannelEvent(state.key, {
    kind: "permissionRequest",
    requestId: id,
    toolCall: { toolCallId: id, title: "Controlled choice", kind: "execute" },
    options: [option],
    request,
  });
  return { state, option, request, pending: state.pendingPermissions[0] };
}
const render = (thread: ThreadState) =>
  renderToStaticMarkup(
    <ThreadView
      thread={thread}
      active
      agents={[]}
      onGoSettings={() => {}}
      onOpened={() => {}}
    />,
  );
const replies = () =>
  h.invoke.mock.calls.filter(
    ([command]) => command === "session_permission_respond",
  );
beforeEach(() => {
  h.pick = null;
  h.invoke.mockReset().mockResolvedValue({ status: "submitted" });
  vi.useFakeTimers();
});
afterEach(() => {
  owners.splice(0).forEach((owner) => owner.retire());
  vi.useRealTimers();
});

it.each(["future_choice", "allow_future", "reject_future"])(
  "replies with the exact %s choice without inventing approval or rejection meaning",
  async (kind) => {
    const { state, option, pending, request } = seed(kind);
    expect(render(state)).toContain(option.name);
    h.pick!(pending.options[0]);
    expect
      .soft(pending.decision)
      .toMatchObject({ allow: null, undoable: false });
    expect(render(state)).toContain(STRINGS.repair.interactionSubmitting);
    await vi.runAllTimersAsync();
    expect(replies()).toEqual([
      [
        "session_permission_respond",
        {
          sessionId: state.nativeSessionId,
          requestId: pending.requestId,
          optionId: option.optionId,
        },
      ],
    ]);
    expect(pending.requestSnapshot).toEqual(request);
    const decision = state.items.find((item) => item.kind === "decision");
    expect(decision).toMatchObject({ allow: null });
    if (decision?.kind !== "decision")
      throw new Error("expected actual submitted decision");
    expect(decision.label).toContain(option.name);
    expect(decision.label).not.toMatch(/已批准|已拒绝/);
    const line = renderToStaticMarkup(
      <DecisionLine
        decision={{ ...decision, undoable: false }}
        onUndo={() => {}}
      />,
    );
    expect(line).not.toMatch(/class="(?:ok|no)"|✓|✗/);
  },
);

it.each(["allow_once", "allow_always", "reject_once", "reject_always"])(
  "keeps the declared standard meaning and remember behavior for %s",
  async (kind) => {
    const { state, pending } = seed(kind);
    render(state);
    h.pick!(pending.options[0]);
    expect(pending.decision).toMatchObject({
      allow: kind.startsWith("allow_"),
      undoable: kind === "allow_always",
    });
    expect(render(state)).toContain(
      kind === "allow_always"
        ? STRINGS.thread.decisionWaiting
        : STRINGS.repair.interactionSubmitting,
    );
    await vi.runAllTimersAsync();
    const decision = state.items.find((item) => item.kind === "decision");
    expect(decision).toMatchObject({ allow: kind.startsWith("allow_") });
    expect(replies()).toHaveLength(1);
  },
);

it.each(["allow_once", "reject_once"])(
  "uses the original owned command permission request for %s",
  async (kind) => {
    const id = `terminal-${++serial}`;
    const state = threads.markOpenFailed(
      `a:/fixture:${id}`,
      "a",
      "/fixture",
      id,
      "fixture",
    );
    state.openError = null;
    state.running = true;
    const options = [
      {
        optionId: "allow-this-command",
        name: "Allow once",
        kind: "allow_once",
      },
      {
        optionId: "deny-this-command",
        name: "Reject once",
        kind: "reject_once",
      },
    ];
    const requestId = "owned-command-request";
    channel.applyChannelEvent(state.key, {
      kind: "permissionRequest",
      requestId,
      terminalCommand: { program: "/usr/bin/true", args: [], cwd: "/tmp" },
      options,
    });
    const pending = state.pendingPermissions[0];
    render(state);
    const option = pending.options.find((option) => option.kind === kind)!;
    h.pick!(option);
    expect(pending.decision).toMatchObject({
      allow: kind === "allow_once",
      undoable: false,
    });
    await vi.runAllTimersAsync();
    expect(replies()).toEqual([
      [
        "session_permission_respond",
        {
          sessionId: state.nativeSessionId,
          requestId,
          optionId: option.optionId,
        },
      ],
    ]);
  },
);

it("does not turn an unknown delivery result into a neutral success record or repeat the original choice", async () => {
  h.invoke.mockImplementation(async (command) => {
    if (command === "session_permission_respond")
      throw new Error("controlled unknown IPC delivery");
    return null;
  });
  const { state, pending } = seed("future_choice");
  render(state);
  const choose = h.pick!;
  choose(pending.options[0]);
  await vi.runAllTimersAsync();
  expect(pending.status).toBe("uncertain");
  expect(state.pendingPermissions).toEqual([pending]);
  expect(state.items.some((item) => item.kind === "decision")).toBe(false);
  choose(pending.options[0]);
  await vi.runAllTimersAsync();
  expect(replies()).toHaveLength(1);
});

it("counts from the original approval after remount and sends only at the original deadline", async () => {
  const { state, pending, option } = seed("allow_always");
  render(state);
  h.pick!(option);
  expect(render(state)).toContain(STRINGS.thread.secondsLeft(5));
  await vi.advanceTimersByTimeAsync(3200);
  expect(render(state)).toContain(STRINGS.thread.secondsLeft(2));
  await vi.advanceTimersByTimeAsync(1799);
  expect(render(state)).toContain(STRINGS.thread.secondsLeft(1));
  expect(replies()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(replies()).toEqual([
    [
      "session_permission_respond",
      {
        sessionId: state.nativeSessionId,
        requestId: pending.requestId,
        optionId: option.optionId,
      },
    ],
  ]);
});

function openingChoice(kind: string, beforeChoice?: () => void) {
  const notify = vi.fn();
  const owner = new OpeningInquiryOwner("a", "/fixture", notify);
  owners.push(owner);
  owner.addInterest();
  owner.receive({
    kind: "permissionRequest",
    requestId: "opening-choice",
    owner: {
      connectionId: "connection",
      sessionId: "native",
      requestId: "opening-choice",
    },
    toolCall: { toolCallId: "tool", title: "Opening choice", kind: "read" },
    options: [{ optionId: "original", name: "外部规则选项", kind }],
  });
  if (beforeChoice) notify.mockImplementationOnce(beforeChoice);
  owner.decidePermission("opening-choice", "original");
  return owner;
}

it("keeps all five seconds after notifying slow opening approval subscribers", async () => {
  const owner = openingChoice("allow_always", () =>
    vi.advanceTimersByTime(1800),
  );
  const request = owner.snapshot().permissions[0];
  await vi.advanceTimersByTimeAsync(4999);
  expect(replies()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(replies()).toEqual([
    [
      "session_permission_respond",
      {
        requestId: request.requestId,
        requestOwner: request.owner,
        sessionId: "native",
        optionId: "original",
      },
    ],
  ]);
});

it("preserves the opening approval countdown and restarts it only for a new choice", async () => {
  const owner = openingChoice("allow_always");
  const request = owner.snapshot().permissions[0];
  const line = () =>
    renderToStaticMarkup(
      <DecisionLine decision={request.decision!} onUndo={() => {}} />,
    );
  await vi.advanceTimersByTimeAsync(3200);
  expect(line()).toContain(STRINGS.thread.secondsLeft(2));
  owner.undoPermission(request.requestId);
  expect(request.decision).toBeNull();
  owner.decidePermission(request.requestId, "original");
  expect(line()).toContain(STRINGS.thread.secondsLeft(5));
  await vi.advanceTimersByTimeAsync(1800);
  expect(line()).toContain(STRINGS.thread.secondsLeft(4));
  expect(replies()).toHaveLength(0);
  owner.undoPermission(request.requestId);
  await vi.runAllTimersAsync();
  expect(replies()).toHaveLength(0);
});

it.each(["future_choice", "allow_future", "reject_future"])(
  "keeps an opening %s choice neutral before its receipt",
  (kind) => {
    const owner = openingChoice(kind);
    const decision = owner.snapshot().permissions[0].decision!;
    expect(decision).toMatchObject({ allow: null, undoable: false });
    expect(
      renderToStaticMarkup(
        <DecisionLine decision={decision} onUndo={() => {}} />,
      ),
    ).not.toMatch(/class="(?:ok|no)"|✓|✗/);
  },
);

async function waitingDraft() {
  h.invoke.mockImplementation(async (name: string) => {
    if (name === "session_index_list") return [];
    if (name === "settings_get") return null;
    return { status: "submitted" };
  });
  await threads.refreshIndex();
  const seeded = seed("reject_once");
  seeded.state.identity = "draft";
  seeded.state.connectionId = "original-" + seeded.pending.requestId;
  seeded.state.connectionLost = false;
  seeded.state.unrecoverable = false;
  seeded.state.running = false;
  h.invoke.mockClear();
  renderToStaticMarkup(
    <LiveDraftApproval
      active
      thread={seeded.state}
      agentName="Original program"
    />,
  );
  return seeded;
}

it("answers exactly the original approval from the temporary waiting entry without opening or saving a conversation", async () => {
  const { state, pending } = await waitingDraft();
  expect(h.pick).toBeTypeOf("function");
  expect(h.invoke).not.toHaveBeenCalled();
  h.pick!(pending.options[0]);
  await vi.runAllTimersAsync();
  expect(h.invoke.mock.calls).toEqual([
    [
      "session_permission_respond",
      {
        sessionId: state.nativeSessionId,
        requestId: pending.requestId,
        optionId: pending.options[0].optionId,
      },
    ],
  ]);
});

it.each(["connection", "request", "cold", "unknown", "reconnect", "inactive"])(
  "ignores the captured original approval after its %s changes",
  async (reason) => {
    const { state, pending } = await waitingDraft();
    if (reason === "connection") state.connectionId = "replacement";
    if (reason === "request") state.pendingPermissions = [{ ...pending }];
    if (reason === "cold") state.connectionLost = true;
    if (reason === "unknown") state.connectionOutcomeUnknown = true;
    if (reason === "reconnect") state.reconnecting = true;
    if (reason === "inactive")
      renderToStaticMarkup(
        <LiveDraftApproval
          active={false}
          thread={state}
          agentName="Original program"
        />,
      );
    h.pick!(pending.options[0]);
    await vi.runAllTimersAsync();
    expect(h.invoke).not.toHaveBeenCalled();
  },
);
