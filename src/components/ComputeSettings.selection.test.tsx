import {
  button,
  byComponent,
  child,
  click,
  elements,
  flush,
  h,
  render,
  settle,
  type Element,
} from "./CredentialSettings.test-harness";
import { invoke } from "@tauri-apps/api/core";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import type { ComputePath, ComputeSnapshot } from "../runtime/compute";
import {
  getServiceCapabilities,
  type Credential,
} from "../runtime/credentials";
import { composerDrafts, newConversationChoice } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import { ComputeSettings } from "./ComputeSettings";
import { usageSummary } from "./ComputeUsage";
import { CredentialSettings } from "./CredentialSettings";
import { SettingsPage } from "./SettingsPage";

vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: (cwd: string | null) => ({ ready: !!cwd, cwd }),
}));

const S = STRINGS.compute;
const C = STRINGS.credentials;
const agents = ["A", "B"].map(
  (id) => ({ id, name: "Agent " + id, status: "installed" }) as AgentCardModel,
);
const service = (id: string): Credential => ({
  id,
  label: "Service " + id,
  provider: "Example",
  endpoint: "https://" + id.toLowerCase() + ".example/api",
  apiType: "responses",
  complete: true,
  revision: "config-" + id,
  deleting: false,
  grants: [],
  models: ["small"],
});
function path(agentId: string, serviceId: string): ComputePath {
  return {
    agentId,
    instanceId: agentId + "-program",
    serviceId,
    serviceRevision: "config-" + serviceId,
    model: "small",
    pathId: agentId + serviceId,
    pathRevision: "permission-1",
    access: "manual",
    paid: "deny",
    external: "allow",
    source: "Example project",
    sourceVerified: true,
    paused: false,
    available: true,
    priority: null,
  };
}
const fresh = (): ComputeSnapshot => ({
  automatic: false,
  revision: "version-1",
  paths: [path("A", "X"), path("B", "X"), path("A", "Y")],
  scopes: [],
});
let data: ComputeSnapshot;
let ready = true;
let openFromDraft = true;
const use = vi.fn();
const manage = vi.fn();
const edit = vi.fn();
const actions = () => ({
  onUseService: openFromDraft ? use : undefined,
  readyForConversation: () => ready,
});
const page = (context = "program") =>
  render("compute", () =>
    ComputeSettings({
      cards: agents,
      context,
      onManageAgent: manage,
      onEditService: edit,
      ...actions(),
    }),
  );
async function load() {
  page();
  flush();
  await settle();
  return page();
}
function row(nodes: Element[], id: string) {
  const entry = nodes.find(
    (item) => item.props.className === "compute-path" && item.key === id,
  );
  expect(entry).toBeDefined();
  return elements(entry);
}
const choose = (nodes: Element[], id = "AX") =>
  button(row(nodes, id), S.chooseForDraft);
const writes = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([command]) => command !== "compute_resources");
beforeEach(() => {
  h.slots.clear();
  h.effects.clear();
  h.pending = [];
  h.items = [service("X"), service("Y")];
  vi.stubGlobal("window", new EventTarget());
  data = fresh();
  ready = true;
  openFromDraft = true;
  use.mockReset();
  manage.mockReset();
  edit.mockReset();
  vi.mocked(getServiceCapabilities)
    .mockReset()
    .mockResolvedValue({
      apiTypes: ["responses"],
      validatedApiTypes: [],
      selectionScope: "draft",
      unavailableReason: null,
    });
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async <T,>() => structuredClone(data) as T);
  newConversationChoice.cwd = "/task/work";
  composerDrafts.update("new", () => ({
    text: "This text stays",
    attachments: [
      { id: "picture", kind: "image", name: "sample.png", data: "AAAA" },
    ],
  }));
});
afterEach(() => {
  for (const effects of h.effects.values())
    for (const effect of effects) effect?.cleanup?.();
  composerDrafts.clear("new");
  newConversationChoice.cwd = null;
  vi.unstubAllGlobals();
});

it.each([
  ["AX", "A", "X"],
  ["BX", "B", "X"],
  ["AY", "A", "Y"],
])(
  "returns exactly the reviewed %s to the original draft from either view",
  async (id, agentId, serviceId) => {
    const original = composerDrafts.read("new");
    const view = await load();
    expect(choose(view, id)).toBeDefined();
    click(button(view, S.byAgent));
    const entry = choose(page(), id);
    expect(entry.props.type).toBe("button");
    expect(entry.props.disabled).toBeFalsy();
    expect(entry.props["aria-label"]).toContain("Agent " + agentId);
    expect(entry.props["aria-label"]).toContain("Service " + serviceId);
    click(entry);
    click(entry);
    await settle();
    expect(use).toHaveBeenCalledOnce();
    expect(use).toHaveBeenCalledWith(
      agentId,
      {
        id: serviceId,
        model: "small",
        revision: "config-" + serviceId,
      },
      expect.any(Function),
    );
    expect(use.mock.calls[0][2]()).toBe(true);
    expect(composerDrafts.read("new")).toBe(original);
    expect(newConversationChoice.cwd).toBe("/task/work");
    expect(writes()).toEqual([]);
    expect(getServiceCapabilities).toHaveBeenCalledWith(agentId, true);
    window.dispatchEvent(new Event("compute-resources-changed"));
    expect(use.mock.calls[0][2]()).toBe(false);
  },
);
it("uses the existing editor for an empty list, then returns to the saved service", async () => {
  h.items = [];
  data.paths = [];
  const root = () =>
    render("library", () =>
      CredentialSettings({ cards: agents, ...actions() }),
    );
  const settings = () =>
    child("accounts", byComponent(root(), "ComputeSettings"));
  settings();
  flush();
  await settle();
  const opener = {};
  click(button(settings(), C.add), opener);
  const editor = byComponent(root(), "Editor");
  expect(editor.props.item).toBeNull();
  expect(editor.props.returnFocusRef).toMatchObject({ current: opener });
  (editor.props.onClose as Function)();
  expect(byComponent(root(), "Editor")).toBeUndefined();
  h.items = [service("X")];
  data.paths = [path("A", "X")];
  window.dispatchEvent(new Event("credentials-changed"));
  await settle();
  const next = settings();
  click(button(next, C.edit), opener);
  expect(byComponent(root(), "Editor").props.item).toEqual(h.items[0]);
  expect(h.save).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
});
it("wires the same callback through the keys tab only", () => {
  const settings = render("settings", () =>
    SettingsPage({
      tab: "keys",
      agents: { cards: agents } as AgentsState,
      onReturn: vi.fn(),
      onManageAgent: manage,
      onOpenAgents: manage,
      initialCwd: null,
      themeMode: "system",
      themeStatus: { ready: true, saving: false, retry: vi.fn(), error: null },
      onThemeMode: vi.fn(),
      ...actions(),
    }),
  );
  const library = child("keys", byComponent(settings, "CredentialSettings"));
  expect(byComponent(library, "ComputeSettings").props).toMatchObject({
    onUseService: use,
    readyForConversation: expect.any(Function),
  });
});
it.each([
  "revoked",
  "paused",
  "deny",
  "unsupported",
  "unconfirmed",
  "unprepared",
  "bound",
  "pending",
  "thread",
  "unknown-source",
  "missing-source",
  "invalid-source",
  "invalid-endpoint",
  "folder",
  "global",
  "without-location",
  "ambiguous",
] as const)("does not offer to replace a draft for %s", async (reason) => {
  const selected = data.paths[0];
  if (reason === "revoked") selected.access = "revoked";
  if (reason === "paused") selected.paused = true;
  if (reason === "deny") selected.external = "deny";
  if (reason === "unsupported") selected.available = false;
  if (reason === "unconfirmed") selected.access = "unconfirmed";
  if (reason === "unprepared") ready = false;
  if (reason === "pending")
    composerDrafts.update("new", (draft) => ({ ...draft, sendPending: true }));
  if (reason === "bound")
    composerDrafts.update("new", (draft) => ({
      ...draft,
      pendingConversation: {
        agentId: "A",
        cwd: "/task",
        nativeSessionId: "original",
      },
    }));
  if (reason === "thread") openFromDraft = false;
  if (reason === "unknown-source")
    Object.assign(selected, { external: "ask", sourceVerified: false });
  if (reason === "missing-source") selected.source = null;
  if (reason === "invalid-source") selected.source = "Other\u202e account";
  if (reason === "invalid-endpoint")
    (h.items[0] as Credential).endpoint = "https://x.example/api/responses";
  if (reason === "global" || reason === "without-location") {
    if (reason === "without-location") newConversationChoice.cwd = null;
    data.global = { paid: "allow", external: "deny" };
  }
  if (reason === "folder")
    data.scopes = [{ workspace: "/task", external: "deny", paid: "allow" }];
  if (reason === "ambiguous")
    data.paths.push({ ...selected, instanceId: "another" });
  const view = await load();
  const option = choose(view);
  expect(!option || option.props.disabled).toBeTruthy();
  if (option) click(option);
  if (reason === "revoked")
    expect(button(row(view, "AX"), S.regrant)).toBeDefined();
  if (reason === "unprepared") {
    click(button(row(view, "AX"), S.setup));
    expect(manage).toHaveBeenCalledWith("A");
  }
  await settle();
  expect(use).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
});
it.each(["without identity", "one-time question", "unbound folder"] as const)(
  "allows an expressly configured manual choice %s without asserting it was sent",
  async (variant) => {
    if (variant === "without identity")
      Object.assign(data.paths[0], { source: null, sourceVerified: false });
    if (variant === "one-time question")
      Object.assign(data.paths[0], { available: false, external: "ask" });
    if (variant === "unbound folder") newConversationChoice.cwd = null;
    const view = await load();
    click(choose(view));
    await settle();
    expect(use).toHaveBeenCalledOnce();
    expect(writes()).toEqual([]);
  },
);
it.each([
  "draft",
  "location",
  "program",
  "policy",
  "key",
  "source",
  "instance",
  "revision",
  "view",
  "close",
  "format",
  "read error",
] as const)("retires a stale selection after a %s change", async (change) => {
  const entry = choose(await load());
  if (change === "format")
    vi.mocked(getServiceCapabilities).mockResolvedValue({
      apiTypes: [],
      validatedApiTypes: [],
      selectionScope: "draft",
      unavailableReason: null,
    });
  if (change === "read error")
    vi.mocked(invoke).mockRejectedValueOnce(new Error("read error"));
  if (change === "key") (h.items[0] as Credential).revision = "new";
  if (change === "source") data.paths[0].source = "different project";
  if (change === "instance") data.paths[0].instanceId = "other";
  if (change === "revision") data.paths[0].pathRevision = "changed";
  if (change === "policy") data.paths[0].access = "revoked";
  click(entry);
  if (change === "draft")
    composerDrafts.update("new", (draft) => ({ ...draft, text: "later" }));
  if (change === "location") newConversationChoice.cwd = "/different";
  if (change === "program") page("changed");
  if (change === "view") {
    click(button(page(), S.byAgent));
    page();
  }
  if (change === "close")
    for (const effect of h.effects.get("compute")!) effect?.cleanup?.();
  await settle();
  expect(use).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
});
it("withdraws an old grant from both views on configuration change", async () => {
  const original = await load();
  const old = choose(original);
  data.paths[0].access = "revoked";
  data.paths[0].available = false;
  data.revision = "next";
  window.dispatchEvent(new Event("compute-resources-changed"));
  click(old);
  await settle();
  expect(choose(page())).toBeUndefined();
  click(button(page(), S.byAgent));
  expect(choose(page())).toBeUndefined();
  expect(choose(page(), "BX")).toBeDefined();
  expect(use).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
});
it("retains the exact configured program for in-place verification from the reverse view", async () => {
  data.paths[2].verification = { provider: "Provider" };
  const view = await load();
  click(button(view, S.byAgent));
  click(button(row(page(), "AY"), S.verify));
  const review = byComponent(page(), "ComputePermissionDialog");
  expect(review.props.change).toMatchObject({
    kind: "verify",
    service: { id: "Y", revision: "config-Y" },
  });
  expect(writes()).toEqual([]);
});

function permission() {
  return child("permission", byComponent(page(), "ComputePermissionDialog"));
}
it.each(["ok", "stale", "error"] as const)(
  "only reports a revocation after the original service grant is removed (%s)",
  async (result) => {
    const view = await load();
    click(button(row(view, "AX"), S.revoke));
    permission();
    flush();
    vi.mocked(invoke).mockImplementation(async <T,>(command: string) => {
      if (command === "compute_set_access") {
        if (result === "error") throw new Error("unavailable");
        data.revision = "next";
        if (result === "ok") {
          data.paths[0].access = "revoked";
          data.paths[0].external = "deny";
          data.paths[0].available = false;
          data.paths[0].pathRevision = "updated";
        }
      }
      return structuredClone(data) as T;
    });
    click(button(permission(), S.revoke));
    await settle();
    await settle();
    expect(writes()).toHaveLength(1);
    expect(
      vi
        .mocked(invoke)
        .mock.calls.some(
          ([command], index) => index > 1 && command === "compute_resources",
        ),
    ).toBe(true);
    if (result === "ok") {
      expect(byComponent(page(), "ComputePermissionDialog")).toBeUndefined();
      expect(button(row(page(), "AX"), S.regrant)).toBeDefined();
      expect(choose(page())).toBeUndefined();
      expect(choose(page(), "BX")).toBeDefined();
      expect(page().some((node) => node.props.children === S.approved)).toBe(
        true,
      );
    } else {
      expect(page().some((node) => node.props.children === S.approved)).toBe(
        false,
      );
      expect(
        permission().some((node) => node.props.children === S.writeFailed),
      ).toBe(true);
    }
    expect(use).not.toHaveBeenCalled();
  },
);
it("prevents an old row from taking over after a view switch", async () => {
  const view = await load();
  const old = choose(view);
  click(button(view, S.byAgent));
  page();
  click(old);
  await settle();
  expect(use).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
});
it("never reuses the previous selection after leaving and returning to the editor", async () => {
  const view = await load();
  click(choose(view));
  openFromDraft = false;
  page();
  flush();
  openFromDraft = true;
  page();
  flush();
  await settle();
  expect(use).not.toHaveBeenCalled();
  expect(choose(page()).props.disabled).toBe(false);
});
it.each([true, false])(
  "captures the row before it disappears and respects newer keyboard focus (%s)",
  async (moved) => {
    const view = await load();
    const body = {};
    const summary = { isConnected: true, closest: () => null, focus: vi.fn() };
    const opener = {
      isConnected: true,
      closest: () =>
        opener.isConnected ? { querySelector: () => summary } : null,
    };
    vi.stubGlobal("document", { body, activeElement: moved ? {} : body });
    click(button(row(view, "AX"), S.revoke), opener);
    const form = permission();
    flush();
    opener.isConnected = false;
    click(button(form, C.cancel));
    page();
    flush();
    expect(summary.focus).toHaveBeenCalledTimes(moved ? 0 : 1);
    expect(writes()).toEqual([]);
  },
);
it("keeps the original draft until manual access is granted and chosen separately", async () => {
  Object.assign(data.paths[1], {
    access: "revoked",
    external: "deny",
    available: false,
  });
  const draft = composerDrafts.read("new");
  const view = await load();
  click(button(view, S.byAgent));
  click(button(row(page(), "BX"), S.regrant));
  const form = permission();
  flush();
  const external = child(
    "external",
    form.find((node) => node.props.label === S.external)!,
  ).find((node) => node.type === "select")!;
  expect(external.props.value).toBe("deny");
  (external.props.onChange as Function)({ currentTarget: { value: "allow" } });
  vi.mocked(invoke).mockImplementation(async <T,>(command: string) => {
    if (command === "compute_set_access") {
      data.revision = "next";
      data.paths[1] = path("B", "X");
    }
    return structuredClone(data) as T;
  });
  click(button(permission(), S.grant));
  await settle();
  await settle();
  expect(writes()).toEqual([
    [
      "compute_set_access",
      {
        input: {
          revision: "version-1",
          pathId: "BX",
          access: "manual",
          paid: "deny",
          external: "allow",
          priority: null,
          combinationPriority: null,
        },
      },
    ],
  ]);
  expect(use).not.toHaveBeenCalled();
  click(button(page(), S.resources));
  click(choose(page(), "BX"));
  await settle();
  expect(use).toHaveBeenCalledWith(
    "B",
    { id: "X", model: "small", revision: "config-X" },
    expect.any(Function),
  );
  expect(writes()).toHaveLength(1);
  expect(composerDrafts.read("new")).toBe(draft);
});
it("names all affected programs before resuming a paused service in the Agent view", async () => {
  for (const path of data.paths) if (path.serviceId === "X") path.paused = true;
  const view = await load();
  click(button(view, S.byAgent));
  click(button(row(page(), "BX"), S.resume));
  const form = permission();
  expect(form.filter((item) => item.type === "li")).toHaveLength(2);
  click(button(form, C.cancel));
  expect(choose(page(), "BX")).toBeUndefined();
  expect(choose(page(), "AY")).toBeDefined();
  expect(writes()).toEqual([]);
});
it("does not claim the automatic switch changed on an inconsistent receipt", async () => {
  data.automatic = true;
  const view = await load();
  click(button(view, S.disable));
  await settle();
  await settle();
  expect(page().some((node) => node.props.children === S.writeFailed)).toBe(
    true,
  );
  expect(button(page(), S.disable)).toBeDefined();
  expect(writes()).toHaveLength(1);
});
it("rejects an editor with a different revision and refreshes both credential lists together", async () => {
  const root = () =>
    render("library", () =>
      CredentialSettings({ cards: agents, ...actions() }),
    );
  const settings = () =>
    child("accounts", byComponent(root(), "ComputeSettings"));
  settings();
  flush();
  await settle();
  h.items = [{ ...service("X"), revision: "rotated" }, service("Y")];
  data.paths[0].serviceRevision = "rotated";
  data.paths[1].serviceRevision = "rotated";
  data.revision = "next";
  window.dispatchEvent(new Event("compute-resources-changed"));
  await settle();
  click(button(settings(), C.edit));
  expect(byComponent(root(), "Editor")).toBeUndefined();
  expect(root().some((node) => node.props.children === S.serviceChanged)).toBe(
    true,
  );
  click(button(settings(), S.refresh));
  await settle();
  click(button(settings(), C.edit));
  expect(byComponent(root(), "Editor").props.item).toEqual(h.items[0]);
  expect(choose(settings())).toBeUndefined();
  expect(writes()).toEqual([]);
});
it("only reports verified amounts and preserves the full cent value", () => {
  const entry = data.paths[0];
  entry.usage = {
    minor: Number.MAX_SAFE_INTEGER,
    remainingMinor: null,
    currency: "USD",
    observedAtMs: 1000,
  };
  expect(usageSummary([entry])).toBe(S.usage + " USD 90071992547409.91");
  entry.source = null;
  expect(usageSummary([entry])).toBe(S.usageUnknown);
});
it("invalidates an inactive program before reading the next snapshot", async () => {
  const view = await load();
  const old = choose(view);
  const replaced = page("replaced");
  expect(replaced.some((node) => node.props.className === "compute-path")).toBe(
    false,
  );
  click(old);
  await settle();
  expect(use).not.toHaveBeenCalled();
});
it("does not offer automatic authorization without an identified payment source", async () => {
  data.paths[0].source = null;
  const view = await load();
  click(button(row(view, "AX"), S.accessTitle));
  const form = permission();
  expect(
    form.find(
      (node) => node.type === "option" && node.props.value === "automatic",
    )?.props.disabled,
  ).toBe(true);
  expect(writes()).toEqual([]);
});
it.each(["duplicate", "destination"] as const)(
  "does not confirm access when the reviewed program is ambiguous or the endpoint is invalid (%s)",
  async (variant) => {
    if (variant === "duplicate")
      data.paths.push({ ...data.paths[0], instanceId: "another" });
    else (h.items[0] as Credential).endpoint = "https://x.example/api/models";
    const view = await load();
    click(button(row(view, "AX"), S.accessTitle));
    const form = permission();
    flush();
    const grant = button(form, S.grant);
    expect(grant.props.disabled).toBe(true);
    click(grant);
    await settle();
    expect(writes()).toEqual([]);
  },
);
it("does not restore a stale selection when the same folder or policy is loaded again", async () => {
  const view = await load();
  const chooseOld = choose(view);
  click(button(view, S.refresh));
  expect(choose(page()).props.disabled).toBe(true);
  await settle();
  click(chooseOld);
  await settle();
  expect(use).not.toHaveBeenCalled();
  click(choose(page()));
  await settle();
  expect(use).toHaveBeenCalledOnce();
  expect(writes()).toEqual([]);
});
it("preserves access by keyboard and allows long action labels and folder names to wrap", async () => {
  const view = await load();
  const details = view.find((node) => node.type === "details");
  expect(elements(details)[1]?.type).toBe("summary");
  const actions = row(view, "AX").filter((node) => node.type === "button");
  expect(
    actions.every(
      (node) => node.props.type === "button" && node.props.tabIndex !== -1,
    ),
  ).toBe(true);
  const css = readFileSync("src/components/ComputeSettings.css", "utf8");
  const rule = (selector: string) =>
    css.split(selector + " {")[1]?.split("}")[0];
  expect(rule(".compute-actions")).toContain("max-width: 100%");
  expect(rule(".compute-review + footer .btn")).toContain("height: auto");
  expect(rule(".compute-settings .compute-folder")).toContain(
    "white-space: break-spaces",
  );
  expect(css).toContain(".compute-settings :is(summary, button):focus-visible");
});
