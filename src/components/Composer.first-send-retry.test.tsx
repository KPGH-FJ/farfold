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
  props: Pick<Props, "thread" | "active" | "draftKey" | "onSend">,
) {
  let input!: {
    value: string;
    onChange: (event: { target: { value: string } }) => void;
  };
  let send!: { disabled: boolean; onClick: () => void };
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<{ children?: ReactNode; className?: string }>(child))
        return;
      if (child.type === "textarea") input = child.props as typeof input;
      if (
        child.type === "button" &&
        child.props.className?.startsWith("c-send")
      )
        send = child.props as typeof send;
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
  renderToStaticMarkup(<Capture />);
  return {
    input,
    send,
    type: (value: string) => input.onChange({ target: { value } }),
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
  "unavailable",
  "unknown",
  "inquiry",
  "configuration",
  "configuration-failed",
] as const)(
  "allows only explicit retries of a known rejected first send after switching back (%s)",
  async (outcome) => {
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    let event!: (e: Record<string, unknown>) => void;
    let saved: unknown;
    const rows: unknown[] = [];
    let reply!: (result: PromptAdmission) => void;
    const prompts: unknown[] = [];
    invoke.mockImplementation(async (command, args) => {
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
      editor({ thread: a, draftKey: "new", active, onSend });
    const other = () => editor({ thread: b, active: true });
    first().type("A original");
    expect(first().send.disabled).toBe(false);
    first().send.onClick();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    first().type("A next");
    first(false);
    other().type("B unsent");
    const configPause =
      outcome === "configuration" || outcome === "configuration-failed";
    const independent = outcome === "inquiry" || configPause;
    if (outcome === "inquiry")
      event({ kind: "elicitationUnavailable", params: {} });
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
              outcome === "configuration-failed"
                ? "failed"
                : independent
                  ? "send_wait_timeout"
                  : outcome,
          },
    );
    await vi.waitFor(() => expect(a.submitting).toBe(false));
    await draftPersistence.flush();
    expect(other().input.value).toBe("B unsent");
    const returned = first();
    expect(returned.input.value).toBe("A next");
    const snapshot = parseDraftSnapshot(saved)!;
    const drafts = Object.fromEntries(snapshot.composers);
    expect(drafts.new.text).toBe("A next");
    expect(drafts["session:b"].text).toBe("B unsent");
    const original = {
      sessionId: outcome,
      content: [{ type: "text", text: "A original" }],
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
    const [[key]] = composerDrafts.preserved();
    expect(drafts[key].text).toBe("A original");
    if (independent) {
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
      { sessionId: outcome, content: [{ type: "text", text: "A next" }] },
    ]);
    expect(other().input.value).toBe("B unsent");
    expect(composerDrafts.read(key).text).toBe("A original");
  },
);
