import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  call,
  cleanupHarness,
  component,
  h,
  resetHarness,
  render,
} from "./App.test-harness";
import { REDESIGN as R } from "./runtime/redesign_strings";
import { invoke } from "@tauri-apps/api/core";

beforeEach(resetHarness);
afterEach(() => {
  cleanupHarness();
  vi.mocked(invoke).mockImplementation(async () => "/ordinary");
});

it.each(["library", "conversation", "message", "another folder"] as const)(
  "keeps changed API settings unconfirmed when starting from %s",
  async (entry) => {
    const row = {
      id: "old-A",
      agentId: "A",
      cwd: "/old-A",
      nativeSessionId: "old-A",
      configOptions: {
        _farfoldConfig: 2,
        choices: [{ id: "reasoning", value: "ultra" }],
        _farfoldService: {
          kind: "configured",
          identity: { id: "api", model: "m", fingerprint: "original-source" },
        },
      },
    };
    h.index = [row];
    h.draft = { text: "", attachments: [] };
    vi.mocked(invoke).mockResolvedValueOnce([
      {
        id: "api",
        label: "Same name",
        endpoint: "https://changed.test",
        apiType: "responses",
        models: ["m"],
        fingerprint: "changed-source",
        revision: "changed-revision",
        complete: true,
        deleting: false,
        grants: [],
      },
    ]);
    if (entry === "library") call("ConversationLibrary", "onReopen", row);
    else {
      call("ConversationLibrary", "onOpen", row);
      if (entry === "conversation") call("ThreadPage", "onReopenSame", row);
      else if (entry === "another folder")
        call(
          "ThreadPage",
          "onReopenSame",
          { ...row, cwd: "/alternative" },
          () => true,
        );
      else
        call("ThreadPage", "onNewFromMessage", h.threads.get("old-A"), {
          text: "Keep this message",
          attachments: [],
        });
    }
    await vi.waitFor(() =>
      expect(component("WorkspaceDialog").title).toBe(R.newWithSettings),
    );
    const confirm = render().find(
      (node) =>
        node.type === "button" && node.props.children === R.newDraftReady,
    )!;
    await (confirm.props.onClick as () => Promise<void>)();
    await vi.waitFor(() => {
      expect(component("EmptyState").active).toBe(true);
      expect(component("EmptyState").initialSelection).toEqual({
        service: { id: "api", model: "m", revision: "" },
        config: { reasoning: "ultra" },
        requiresReview: true,
      });
    });
    expect(h.choice.cwd).toBe(
      entry === "another folder" ? "/alternative" : "/old-A",
    );
    expect(h.index[0]?.cwd).toBe("/old-A");
    expect(h.draft.text).toBe(entry === "message" ? "Keep this message" : "");
    expect(h.open).not.toHaveBeenCalled();
  },
);

it("does not open another conversation's draft after the originating directory action retires", async () => {
  const row = {
    id: "old-A",
    agentId: "A",
    cwd: "/old-A",
    nativeSessionId: "old-A",
    configOptions: null,
  };
  h.index = [row];
  const draft = h.draft;
  const choice = structuredClone(h.choice);
  call("ConversationLibrary", "onOpen", row);
  let resolveCredentials!: (items: unknown[]) => void;
  const credentials = new Promise<unknown[]>((resolve) => {
    resolveCredentials = resolve;
  });
  vi.mocked(invoke).mockReturnValueOnce(credentials);
  let current = true;
  const isCurrent = () => current;
  call(
    "ThreadPage",
    "onReopenSame",
    { ...row, cwd: "/replacement" },
    isCurrent,
  );
  current = false;
  resolveCredentials([]);
  await credentials;
  await Promise.resolve();
  expect(render().some((node) => node.props.title === R.newWithSettings)).toBe(
    false,
  );
  expect(h.choice).toEqual(choice);
  expect(h.draft).toBe(draft);
  expect(h.preserveDraft).not.toHaveBeenCalled();
});

it.each(["onExplore", "onAllAgents", "discover from draft"] as const)(
  "protects the original draft when a global Agent entry starts another Agent via %s",
  (entry) => {
    const originalDraft = h.draft;
    const originalChoice = structuredClone(h.choice);
    if (entry === "discover from draft") call("EmptyState", "onGoSettings");
    else call("Sidebar", entry);
    expect(component("AgentHub").preparationContext).toBeUndefined();
    call(
      "AgentHub",
      "onStart",
      "B",
      { service: null, config: { model: "new-model-B" } },
      "new-conversation",
    );
    expect(component("AgentHub").active).toBe(true);
    expect(component("WorkspaceDialog")).toBeDefined();
    expect(h.draft).toBe(originalDraft);
    expect(h.choice).toEqual(originalChoice);
    expect(h.preserveDraft).not.toHaveBeenCalled();
    expect(h.open).not.toHaveBeenCalled();
  },
);

it("keeps an explicit Agent chooser preparation inside its originating draft", () => {
  const originalDraft = h.draft;
  call("EmptyState", "onGoSettings", undefined, undefined, vi.fn());
  expect(component("AgentHub").preparationContext).toMatchObject({
    cwd: h.choice.cwd,
    useDraftDirectory: true,
  });
  call(
    "AgentHub",
    "onStart",
    "B",
    { service: null, config: { model: "new-model-B" } },
    "new-conversation",
  );
  expect(component("EmptyState")).toMatchObject({
    active: true,
    initialAgentId: "B",
  });
  expect(h.draft).toBe(originalDraft);
  expect(h.preserveDraft).not.toHaveBeenCalled();
  expect(h.open).not.toHaveBeenCalled();
});
