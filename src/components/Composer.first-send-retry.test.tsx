import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { ownsConfigurationPause } from "../runtime/configuration_pause";
import { Composer } from "./Composer";
import { DocumentComposerAttachments } from "./DocumentComposerAttachments";
import { STRINGS } from "../runtime/strings";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
  parseDraftSnapshot,
} from "../runtime/drafts";
import { DRAFT_STORAGE_KEY } from "../runtime/draft_storage";
import { sendNewConversation } from "../runtime/new_conversation";
import {
  rememberPendingConversation,
  finishPendingConversation,
} from "../runtime/pending_conversation";
import { emitOpeningHeader } from "../runtime/session_open_test_fixture";
import { freshThreadState, threads } from "../runtime/sessions";
import type { PromptAdmission } from "../runtime/queue";
import { PROMPT_ADMISSION as P } from "../runtime/prompt_admission_strings";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { PromptAdmissionStatus } from "./PromptAdmissionStatus";
import { ThreadView } from "./ThreadView";

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("../runtime/work_policy", async (original) => ({
  ...(await original<typeof import("../runtime/work_policy")>()),
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));
vi.mock(
  "../runtime/worktrees",
  () => import("../runtime/worktree_catalogue.test-fixture"),
);

type Props = ComponentProps<typeof Composer>;
// Retain the controls from a real Composer render, as in Composer.work.test.tsx.
function editor(
  props: Pick<
    Props,
    "thread" | "active" | "draftKey" | "onSend" | "embedContext"
  >,
) {
  let input!: {
    value: string;
    onChange: (event: { target: { value: string } }) => void;
  };
  let removeWaitingNeighbour!: { disabled: boolean; onClick: () => void };
  let send!: { disabled: boolean; onClick: () => void };
  let remove!: (id: string) => void;
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<{ children?: ReactNode; className?: string }>(child))
        return;
      if (child.type === "textarea") input = child.props as typeof input;
      if (
        child.type === DocumentComposerAttachments &&
        isValidElement<ComponentProps<typeof DocumentComposerAttachments>>(
          child,
        )
      )
        remove = child.props.onRemove;
      if (
        child.type === "button" &&
        child.props.className?.startsWith("c-send")
      )
        send = child.props as typeof send;
      if (child.type === "button" && child.props.className === "q-x")
        removeWaitingNeighbour = child.props as typeof removeWaitingNeighbour;
      visit(child.props.children);
    });
  }
  function Capture() {
    const tree = Composer({
      ...props,
      imageEnabled: false,
      onGoSettings: () => {},
    });
    visit(tree);
    return tree;
  }
  const markup = renderToStaticMarkup(<Capture />);
  return {
    input,
    send,
    remove,
    markup,
    type: (value: string) => input.onChange({ target: { value } }),
    removeWaitingNeighbour,
  };
}

afterEach(async () => {
  for (const [key] of composerDrafts.preserved()) composerDrafts.clear(key);
  composerDrafts.clear("new");
  composerDrafts.clear("session:b");
  await draftPersistence.flush();
  vi.unstubAllGlobals();
});

it.each([
  "failed",
  "send_wait_timeout",
  "send_wait_payload",
  "send_wait_limit",
  "compute_review",
  "compute_limits",
  "compute-review-configuration",
  "compute-limits-inquiry",
  "unavailable",
  "unknown",
  "inquiry",
  "configuration",
  "configuration-failed",
  "embedded_context_unsupported",
  "embedded_context_unknown",
  "permission_scope_unverified",
  "attachment-configuration",
] as const)(
  "allows only explicit retries of a known rejected first send after switching back (%s)",
  async (outcome) => {
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    let event!: (e: Record<string, unknown>) => void;
    let saved: unknown;
    const rows: unknown[] = [];
    let reply!: (result: PromptAdmission) => void;
    const prompts: unknown[] = [];
    const withFile =
      outcome === "embedded_context_unsupported" ||
      outcome === "embedded_context_unknown" ||
      outcome === "permission_scope_unverified" ||
      outcome === "attachment-configuration";
    const file = {
      id: "first-file",
      name: "notes.txt",
      uri: "file:///synthetic/notes.txt",
      kind: "file" as const,
      deliveryMode: "text" as const,
    };
    const resource = { uri: file.uri, mimeType: "text/plain", text: "notes" };
    invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") {
        expect(args).toEqual({ uri: file.uri, embed: true });
        return resource.text;
      }
      if (command === "settings_get")
        return args.key === "autoArchiveDays" ? 30 : null;
      if (command === "settings_set" && args.key === DRAFT_STORAGE_KEY)
        saved = structuredClone(args.value);
      if (command === "agent_work_get")
        return { cwd: args.cwd, enabled: {}, locationEnabled: true };
      if (command === "session_open") {
        const result = {
          cwd: args.cwd,
          nativeSessionId: outcome,
          connectionId: "connection-" + outcome,
          resumed: false,
          configOptions: [],
          warnings: [],
        };
        event = (e) => args.channel.onmessage(e);
        emitOpeningHeader(args, result);
        return result;
      }
      if (command === "session_prompt") {
        prompts.push({ sessionId: args.sessionId, content: args.content });
        if (prompts.length > 1) return { status: "accepted" };
        args.admissionChannel.onmessage({ phase: "waiting", receiptId: 7 });
        return new Promise<PromptAdmission>((resolve) => {
          reply = resolve;
        });
      }
      if (command === "session_touch") {
        const row = {
          id: args.expectedSessionKey,
          agentId: args.agentId,
          cwd: args.cwd,
          nativeSessionId: args.sessionId,
          title: args.title,
        };
        rows.push(row);
        return row;
      }
      return command === "session_index_list" ? rows : null;
    });
    await draftPersistence.load();
    const choice = {
      agentId: "sample",
      cwd: "/synthetic/" + outcome,
      service: null,
    };
    Object.assign(newConversationChoice, { ...choice, config: {} });
    const a = await threads.open(choice);
    const b = freshThreadState("b", "sample", "/synthetic/other", "other");
    b.identity = "established";
    const onSend: NonNullable<Props["onSend"]> = async (blocks, submitted) => {
      const attempt = await rememberPendingConversation("new", submitted, a);
      try {
        await sendNewConversation(a.key, blocks, attempt);
        finishPendingConversation(
          attempt,
          a.uncertainPrompt ? "unknown" : "accepted",
        );
      } catch (error) {
        finishPendingConversation(attempt, "rejected");
        throw error;
      }
    };
    const first = (active = true) =>
      editor({
        thread: a,
        draftKey: "new",
        active,
        onSend,
        embedContext: withFile,
      });
    const other = () => editor({ thread: b, active: true });
    first().type("A original");
    if (withFile)
      composerDrafts.update("new", (draft) => ({
        ...draft,
        attachments: [file],
      }));
    expect(first().send.disabled).toBe(false);
    first().send.onClick();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    const untouched =
      outcome === "compute_review" || outcome === "compute_limits";
    const expectedText = untouched ? "A original" : "A next";
    if (!untouched) first().type(expectedText);
    first(false);
    other().type("B unsent");
    const configPause =
      outcome === "compute-review-configuration" ||
      outcome === "configuration" ||
      outcome === "configuration-failed" ||
      outcome === "attachment-configuration";
    const inquiry =
      outcome === "inquiry" || outcome === "compute-limits-inquiry";
    const independent = inquiry || configPause;
    if (inquiry) event({ kind: "elicitationUnavailable", params: {} });
    if (configPause) {
      const check = { issues: [], protectedIds: [], current: { choices: [] } };
      event({ kind: "configCheck", check: { ...check, status: "blocked" } });
      event({ kind: "configCheck", check: { ...check, status: "ready" } });
      expect(ownsConfigurationPause(a)).toBe(true);
    }
    if (independent) expect(a.queuePaused).toBe("unavailable");
    reply(
      outcome === "unknown"
        ? { status: "unknown" }
        : {
            status: "rejected",
            reason:
              outcome === "compute-review-configuration"
                ? "compute_review"
                : outcome === "compute-limits-inquiry"
                  ? "compute_limits"
                  : outcome === "attachment-configuration"
                    ? "embedded_context_unsupported"
                    : outcome === "configuration-failed"
                      ? "failed"
                      : independent
                        ? "send_wait_timeout"
                        : outcome,
          },
    );
    await vi.waitFor(() => expect(a.submitting).toBe(false));
    await draftPersistence.flush();
    expect(other().input.value).toBe("B unsent");
    if (withFile) {
      const rejected = first();
      expect(rejected.markup).toContain(file.name);
      expect(rejected.markup).not.toContain(STRINGS.repair.continueQueue);
      rejected.remove(file.id);
      await draftPersistence.flush();
    }
    const returned = first();
    expect(returned.input.value).toBe(expectedText);
    const snapshot = parseDraftSnapshot(saved)!;
    const drafts = Object.fromEntries(snapshot.composers);
    expect(drafts.new.text).toBe(expectedText);
    expect(drafts["session:b"].text).toBe("B unsent");
    const original = {
      sessionId: outcome,
      content: [
        { type: "text", text: "A original" },
        ...(withFile ? [{ type: "resource", resource }] : []),
      ],
    };
    expect(prompts).toEqual([original]);
    if (outcome === "unknown") {
      expect(a.uncertainPrompt).toEqual(original.content);
      expect(drafts.new.sendPending).toBe(true);
      expect(returned.send.disabled).toBe(true);
      return;
    }
    expect(a.queued).toEqual([]);
    expect(drafts.new.sendPending).toBe(false);
    const key = untouched ? "new" : composerDrafts.preserved()[0][0];
    if (untouched) expect(composerDrafts.preserved()).toHaveLength(0);
    expect(drafts[key].text).toBe("A original");
    if (withFile) {
      expect(drafts[key].attachments).toMatchObject([file]);
      expect(drafts.new.attachments).toEqual([]);
    }
    if (independent || outcome === "permission_scope_unverified") {
      expect(a.queuePaused).toBe("unavailable");
      expect(ownsConfigurationPause(a)).toBe(configPause);
      expect(returned.send.disabled).toBe(true);
      return;
    }
    expect(returned.send.disabled).toBe(false);
    returned.send.onClick();
    await vi.waitFor(() => expect(a.identity).toBe("established"));
    expect(prompts).toEqual([
      original,
      { sessionId: outcome, content: [{ type: "text", text: expectedText }] },
    ]);
    expect(other().input.value).toBe("B unsent");
    expect(composerDrafts.read(key).text).toBe(untouched ? "" : "A original");
  },
);

it.each([
  "cancel",
  "edit then offer",
  "cancel unconfirmed",
  "cancel confirmed",
] as const)(
  "shows a first send waiting for capacity once (%s)",
  async (outcome) => {
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const requests: string[] = [];
    let opened = 0;
    let settle!: (result: PromptAdmission) => void;
    let lateOffer!: () => void;
    let preparing!: () => void;
    invoke.mockClear().mockImplementation(async (command, args) => {
      if (command === "session_open") {
        const result = {
          cwd: args.cwd,
          nativeSessionId: "wait-" + ++opened,
          connectionId: "connection-" + opened,
          resumed: false,
          configOptions: [],
          warnings: [],
        };
        emitOpeningHeader(args, result);
        return result;
      }
      if (command === "session_prompt") {
        const receiptId = requests.push(args.sessionId);
        const offer = () =>
          args.admissionChannel.onmessage({ receiptId, phase: "offered" });
        if (receiptId < 3) {
          offer();
          return { status: "accepted" };
        }
        lateOffer = offer;
        preparing = () =>
          args.admissionChannel.onmessage({ receiptId, phase: "preparing" });
        args.admissionChannel.onmessage({ receiptId, phase: "waiting" });
        return new Promise<PromptAdmission>((resolve) => {
          settle = resolve;
        });
      }
      if (command === "session_prompt_cancel")
        return {
          receiptId: 3,
          outcome:
            outcome === "cancel unconfirmed"
              ? "unknown"
              : "cancelledBeforeOffer",
        };
      if (command === "agent_work_get")
        return { cwd: args.cwd, enabled: {}, locationEnabled: true };
      return command === "session_index_list" ? [] : null;
    });
    await draftPersistence.load();
    const choice = {
      agentId: "opencode",
      cwd: "/synthetic/wait-" + outcome,
      service: null,
    };
    Object.assign(newConversationChoice, { ...choice, config: {} });
    const a = await threads.open(choice);
    await threads.send(a.key, [{ type: "text", text: "work A" }]);
    const b = await threads.open(choice);
    await threads.send(b.key, [{ type: "text", text: "work B" }]);
    const thread = await threads.open(choice);
    const props: Props = {
      thread,
      draftKey: "new",
      active: true,
      imageEnabled: false,
      onGoSettings() {},
      onSend: async (blocks, submitted) => {
        const attempt = await rememberPendingConversation(
          "new",
          submitted,
          thread,
        );
        try {
          await sendNewConversation(thread.key, blocks, attempt);
          finishPendingConversation(
            attempt,
            thread.uncertainPrompt ? "unknown" : "accepted",
          );
        } catch (error) {
          finishPendingConversation(
            attempt,
            thread.uncertainPrompt ? "unknown" : "rejected",
          );
          throw error;
        }
      },
    };
    const view = () =>
      renderToStaticMarkup(
        <>
          <PromptAdmissionStatus thread={thread} active />
          <ThreadView
            thread={thread}
            draftComposerRef={() => {}}
            active
            agents={[]}
            onGoSettings={() => {}}
            onOpened={() => {}}
          />
          <Composer {...props} />
        </>,
      );
    const original = {
      text: "waiting C",
      attachments: [
        {
          id: "c",
          name: "sample.txt",
          uri: "file:///synthetic/sample.txt",
          kind: "file" as const,
        },
      ],
    };
    composerDrafts.update("new", () => original);
    editor(props).send.onClick();
    await vi.waitFor(() =>
      expect(thread.promptAdmission?.phase).toBe("waiting"),
    );
    const blocks = thread.queued[0];
    expect([a.running, b.running, thread.running]).toEqual([true, true, false]);
    const waiting = view();
    expect(waiting).toContain(P.waiting);
    expect(waiting).toContain(P.cancel);
    expect(waiting).toContain(original.attachments[0].name);
    expect(waiting).toContain(original.text);
    expect.soft(waiting.includes("workspace-message-user")).toBe(false);
    expect.soft(waiting.includes("queue-summary")).toBe(false);
    expect.soft(waiting.includes("queue-items")).toBe(false);
    expect.soft(waiting.includes(C.stopSendingPaused)).toBe(false);
    expect(editor(props).send.disabled).toBe(true);
    expect(thread.queued[0]).toBe(blocks);
    if (outcome !== "cancel") {
      editor(props).type("replacement draft");
      const edited = view();
      expect(edited).toContain(original.text);
      expect(edited).toContain(C.originalFull(original.text));
      expect(edited).toContain('<div class="queued" data-copy-exclude="true">');
      expect(edited).toContain("replacement draft");
      expect(edited).not.toContain("workspace-message-user");
      expect(edited).not.toContain("queue-summary");
      expect.soft(edited.split(P.waiting).length).toBe(2);
      preparing();
      const preparingView = view();
      expect(preparingView).toContain(P.preparing);
      expect.soft(preparingView.includes(P.waiting)).toBe(false);
      if (outcome !== "edit then offer") {
        await threads.cancel(thread.key);
        const cancelling = view();
        expect(cancelling).toContain(
          outcome === "cancel confirmed" ? P.cancelled : P.unconfirmed,
        );
        expect(cancelling).toContain(original.text);
        expect(cancelling).not.toContain(P.waiting);
        expect(editor(props).send.disabled).toBe(true);
        settle({ status: "unknown" });
        await vi.waitFor(() => expect(thread.submitting).toBe(false));
        if (outcome === "cancel confirmed") {
          expect(thread.queued).toEqual([]);
          expect(composerDrafts.read("new").text).toBe("replacement draft");
        } else {
          expect(thread.uncertainPrompt).toBe(blocks);
          expect(composerDrafts.read("new").sendPending).toBe(true);
          expect(view()).toContain("queue-summary");
        }
        expect(requests).toHaveLength(3);
        return;
      }
      lateOffer();
      const offered = view();
      expect(thread.running).toBe(true);
      expect(thread.queued[0]).toBe(blocks);
      expect(offered).toContain("workspace-message-user");
      expect(offered).not.toContain(P.waiting);
      expect.soft(offered.includes("queue-summary")).toBe(false);
      expect.soft(offered.includes("queue-items")).toBe(false);
      expect.soft(offered.includes(C.stopSendingPaused)).toBe(false);
      settle({ status: "accepted" });
      await vi.waitFor(() =>
        expect(composerDrafts.read("new").sendPending).toBe(false),
      );
      expect(thread.queued).toEqual([]);
      expect(composerDrafts.read("new").text).toBe("replacement draft");
      const accepted = view();
      expect(accepted).not.toContain(P.waiting);
      expect(accepted).not.toContain(C.originalFull(original.text));
      expect(accepted).toContain("workspace-message-user");
      expect(accepted).toContain(original.text);
      expect(requests).toHaveLength(3);
      return;
    }

    // Neither a distinct queue occurrence nor a different row with the same
    // payload belongs to this admission. Only their visible numbering changes.
    const other = structuredClone(blocks);
    await threads.send(thread.key, other);
    const first = thread.items.find((item) => item.kind === "user")!;
    thread.items.push({ ...first, id: "same-content-other-row" });
    const adjacent = view();
    expect(adjacent).toContain('data-loaded-message="same-content-other-row"');
    expect(adjacent).not.toContain('data-loaded-message="' + first.id + '"');
    expect(adjacent).toContain('aria-label="待发第 1 条"');
    expect(adjacent).not.toContain('aria-label="待发第 2 条"');
    thread.items.pop();
    const remove = editor(props).removeWaitingNeighbour;
    expect(remove.disabled).toBe(false);
    remove.onClick();
    expect(thread.queued).toHaveLength(1);
    expect(thread.queued[0]).toBe(blocks);
    await threads.cancel(thread.key);
    settle({ status: "rejected", reason: "send_wait_cancelled" });
    await vi.waitFor(() => expect(thread.submitting).toBe(false));
    lateOffer();
    await draftPersistence.flush();
    expect(composerDrafts.read("new")).toMatchObject({
      ...original,
      sendPending: false,
    });
    expect(thread.queued).toEqual([]);
    expect(view()).not.toContain("workspace-message-user");
    expect(view()).not.toContain(P.waiting);
    expect(requests).toEqual(["wait-1", "wait-2", "wait-3"]);
    expect([a.running, b.running, thread.running]).toEqual([true, true, false]);
  },
);

it.each(["accepted", "cancelled", "unknown", "offered then unknown"] as const)(
  "counts only later messages while a follow-up is being submitted (%s)",
  async (outcome) => {
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const thread = threads.markOpenFailed(
      "a:/p:" + outcome,
      "a",
      "/p",
      outcome,
      "fixture",
    );
    thread.openError = null;
    thread.connectionId = "live";
    let settle!: (result: PromptAdmission) => void;
    let offer!: () => void;
    invoke.mockClear().mockImplementation(async (command, args) => {
      if (command === "session_prompt") {
        const phase = (phase: string) =>
          args.admissionChannel.onmessage({ receiptId: 11, phase });
        offer = () => phase("offered");
        phase("waiting");
        return new Promise<PromptAdmission>((resolve) => {
          settle = resolve;
        });
      }
      if (command === "session_prompt_cancel")
        return { receiptId: 11, outcome: "cancelledBeforeOffer" };
      return command === "session_index_list" ? [] : null;
    });
    const props = { thread, active: true, draftKey: "session:" + thread.key };
    const view = () =>
      renderToStaticMarkup(
        <>
          <PromptAdmissionStatus thread={thread} active />
          <ThreadView
            thread={thread}
            active
            agents={[]}
            onGoSettings={() => {}}
            onOpened={() => {}}
          />
        </>,
      );
    editor(props).type("Follow up");
    editor(props).send.onClick();
    await vi.waitFor(() =>
      expect(thread.promptAdmission?.phase).toBe("waiting"),
    );
    const head = thread.queued[0];
    const waiting = view();
    expect(waiting).toContain(P.waiting);
    expect(waiting).toContain("Follow up");
    expect.soft(waiting.includes("queue-summary")).toBe(false);
    expect.soft(waiting.includes("queue-items")).toBe(false);
    expect.soft(waiting.includes(STRINGS.composer.queuedTail)).toBe(false);

    // A similar message behind it really is queued. Actions use its actual index.
    const later = structuredClone(head);
    thread.queued.push(later);
    const adjacent = view();
    expect(adjacent).toContain('aria-label="待发第 1 条"');
    expect.soft(adjacent.includes('aria-label="待发第 2 条"')).toBe(false);
    const remove = editor(props).removeWaitingNeighbour;
    expect(remove.disabled).toBe(false);
    remove.onClick();
    expect(thread.queued).toHaveLength(1);
    expect(thread.queued[0]).toBe(head);
    const submission = thread.promptSubmission!;
    const original = submission.item;
    submission.item = undefined;
    expect(view()).toContain("queue-summary");
    submission.item = structuredClone(original);
    expect(view()).toContain("queue-summary");
    submission.item = original;
    thread.queuePaused = "stopped";
    expect(view()).toContain(STRINGS.repair.queuePaused);
    thread.queuePaused = null;
    thread.queued[0] = later;
    expect(view()).toContain("queue-summary");
    thread.queued[0] = head;
    thread.connectionId = "changed";
    expect(view()).toContain("queue-summary");
    thread.connectionId = "live";
    if (outcome === "accepted" || outcome === "offered then unknown") {
      offer();
      const offered = view();
      expect(offered).not.toContain(P.waiting);
      expect.soft(offered.includes("queue-summary")).toBe(false);
      expect(offered).toContain("Follow up");
      // A dispatch notification alone cannot consume a protected message.
      expect(thread.queued[0]).toBe(head);
      expect(submission.deliveryConfirmed).toBe(false);
      settle({ status: outcome === "accepted" ? "accepted" : "unknown" });
    } else if (outcome === "cancelled") {
      await threads.cancel(thread.key);
      settle({ status: "rejected", reason: "send_wait_cancelled" });
    } else settle({ status: "unknown" });
    await vi.waitFor(() => expect(thread.submitting).toBe(false));
    await draftPersistence.flush();
    const finished = view();
    expect(finished).toContain("Follow up");
    expect(finished.includes("queue-summary")).toBe(outcome !== "accepted");
    if (outcome === "unknown" || outcome === "offered then unknown") {
      expect(thread.uncertainPrompt).toBe(head);
      expect(threads.canContinueQueue(thread)).toBe(false);
      expect(finished).toContain(STRINGS.repair.reviewUncertain);
    }
    if (outcome === "cancelled")
      expect(finished).toContain(STRINGS.repair.continueQueue);
    expect(
      invoke.mock.calls.filter(([command]) => command === "session_prompt"),
    ).toHaveLength(1);
  },
);
