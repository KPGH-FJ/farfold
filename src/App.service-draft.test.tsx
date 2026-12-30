import { beforeEach, afterEach, expect, it, vi } from "vitest";
import {
  call,
  cleanupHarness,
  component,
  h,
  resetHarness,
} from "./App.test-harness";

beforeEach(resetHarness);
afterEach(cleanupHarness);

const service = { id: "saved", revision: "original", model: "small" };

it.each(["same", "new-agent", "new-key", "new-model"])(
  "returns the selected service to the same unsent draft after %s",
  (choice) => {
    Object.assign(h.choice, { service });
    const original = h.draft;
    original.attachments.push({
      name: "schedule.txt",
      uri: "file:///sample/schedule.txt",
    });
    const current = vi.fn(() => true);
    const agent = choice === "new-agent" ? "B" : "A";
    const target =
      choice === "new-key"
        ? { ...service, revision: "next" }
        : choice === "new-model"
          ? { ...service, model: "other" }
          : service;
    call("Sidebar", "onSettings");
    call("SettingsPage", "onUseService", agent, target, current);
    expect(current).toHaveBeenCalled();
    expect(component("EmptyState")).toMatchObject({
      active: true,
      initialAgentId: agent,
      initialSelection: { service: target },
    });
    expect(
      (component("EmptyState").initialSelection as { config: unknown }).config,
    ).toEqual(choice === "same" ? h.choice.config : {});
    expect(h.draft).toBe(original);
    expect(h.draft.attachments).toHaveLength(1);
    expect(h.choice.cwd).toBe("/draft-A");
    expect(h.open).not.toHaveBeenCalled();
    expect(h.clearDraft).not.toHaveBeenCalled();
    expect(h.preserveDraft).not.toHaveBeenCalled();
  },
);

it.each(["changed", "waiting", "pending", "unready", "left"])(
  "does not apply a service after a %s selection",
  (mode) => {
    call("Sidebar", "onSettings");
    const use = component("SettingsPage").onUseService as (
      id: string,
      s: typeof service,
      current: () => boolean,
    ) => void;
    if (mode === "unready") h.prepared.delete("B");
    if (mode === "left") call("SettingsPage", "onReturn");
    if (mode === "pending")
      Object.assign(h.draft, { pendingConversation: "original" });
    if (mode === "waiting") Object.assign(h.draft, { sendPending: true });
    use("B", service, () => mode !== "changed");
    expect(component("EmptyState").initialAgentId).toBeNull();
    expect(h.choice.agentId).toBe("A");
    expect(h.clearDraft).not.toHaveBeenCalled();
    expect(h.open).not.toHaveBeenCalled();
  },
);
it("stays in service management when settings came from the library", () => {
  call("Sidebar", "onLibrary", { kind: "all" });
  call("Sidebar", "onSettings");
  expect(component("SettingsPage").onUseService).toBeUndefined();
});
