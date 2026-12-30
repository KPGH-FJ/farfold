import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  button,
  byComponent,
  child,
  click,
  flush,
  h,
  render,
  settle,
  type Element,
} from "./CredentialSettings.test-harness";
import { invoke } from "@tauri-apps/api/core";
import type { AgentCardModel } from "../runtime/agents";
import type { ComputePath, ComputeSnapshot } from "../runtime/compute";
import type { Credential } from "../runtime/credentials";
import { newConversationChoice } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import { composerDrafts, draftPersistence } from "../runtime/drafts";
import { sendAutomaticConversation } from "../runtime/task_intent";
import { consentTarget, useComputeConsent } from "./useComputeConsent";
import { useModalDialog } from "./useModalDialog";
import { AutomaticScopeDialog } from "./AutomaticScopeDialog";
import { AgentServiceAccess } from "./AgentServiceAccess";
import { ComputeSettings, resourceGroups } from "./ComputeSettings";
import { ComputeUsage, usageSummary } from "./ComputeUsage";
import { serviceOrigin } from "./useComputeResources";

vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: (path: string | null) => ({
    ready: !!path,
    cwd: path && "/canonical" + path,
  }),
}));

const S = STRINGS.compute;
const cards = ["A", "B"].map(
  (id) => ({ id, name: "Agent " + id, status: "connected" }) as AgentCardModel,
);
const services: Credential[] = ["X", "Y"].map((id) => ({
  id,
  label: "Service " + id,
  provider: "Example",
  apiType: "responses",
  endpoint: "https://service.example/api",
  complete: true,
  deleting: false,
  revision: "version-" + id,
  grants: [],
  models: ["small"],
}));
function path(agentId: string, serviceId: string): ComputePath {
  return {
    agentId,
    serviceId,
    pathId: agentId + serviceId,
    pathRevision: "path-v1",
    instanceId: agentId + "-local",
    serviceRevision: "version-" + serviceId,
    model: "small",
    access: "unconfirmed",
    paid: "deny",
    external: "deny",
    priority: null,
    paused: false,
    sourceVerified: true,
    source: "Example project",
    available: true,
  };
}
const createSnapshot = (): ComputeSnapshot => ({
  revision: "r1",
  automatic: false,
  paths: [path("A", "X"), path("B", "X"), path("A", "Y")],
  scopes: [],
});
let data: ComputeSnapshot;
const onManageAgent = vi.fn();
const page = () =>
  render("settings", () =>
    ComputeSettings({ cards, context: "installed", onManageAgent }),
  );
const permission = () =>
  child("permission", byComponent(page(), "ComputePermissionDialog"));
const automatic = () =>
  child("automatic", byComponent(page(), "AutomaticScopeDialog"));
const changes = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([command]) => command !== "compute_resources");
const choose = (node: Element, value: string) =>
  (node.props.onChange as Function)({ currentTarget: { value } });
async function load() {
  page();
  flush();
  await settle();
  return page();
}
function visit(change: string) {
  click(button(page(), change));
  permission();
  flush();
  return permission();
}
function options(nodes: Element[], label: string) {
  const rule = nodes.find((node) => node.props.label === label)!;
  return child("rule-" + label, rule).find((node) => node.type === "select")!;
}
beforeEach(() => {
  h.slots.clear();
  h.effects.clear();
  h.pending = [];
  h.items = structuredClone(services);
  vi.stubGlobal("window", new EventTarget());
  data = createSnapshot();
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async <T,>() => data as T);
  newConversationChoice.cwd = null;
  onManageAgent.mockReset();
});
afterEach(() => {
  for (const effects of h.effects.values())
    for (const effect of effects) effect?.cleanup?.();
  vi.unstubAllGlobals();
  newConversationChoice.cwd = null;
  composerDrafts.clear("new");
  composerDrafts.clear("session:original");
});
it("keeps the two views on the same revision and excludes rotated paths", async () => {
  expect(
    resourceGroups(services, cards, data.paths, false).map((g) =>
      g.paths.map((p) => p.pathId),
    ),
  ).toEqual([["AX", "BX"], ["AY"]]);
  expect(
    resourceGroups(services, cards, data.paths, true).map((g) =>
      g.paths.map((p) => p.pathId),
    ),
  ).toEqual([["AX", "AY"], ["BX"]]);
  data.paths[0].serviceRevision = "retired";
  const first = await load();
  expect(first.filter((node) => node.type === "summary")).toHaveLength(2);
  expect(
    first.filter((node) => node.props.className === "compute-path"),
  ).toHaveLength(2);
  click(button(first, S.byAgent));
  const second = page();
  expect(button(second, S.byAgent).props["aria-pressed"]).toBe(true);
  click(button(second, S.setup));
  expect(onManageAgent).toHaveBeenCalledWith("A");
  expect(vi.mocked(invoke)).toHaveBeenCalledTimes(1);
  expect(changes()).toEqual([]);
});
it("cancels changes without saving and never infers source identity from a name or URL", async () => {
  data.paths[0].sourceVerified = false;
  await load();
  const form = visit(S.accessTitle);
  expect(
    form.find(
      (node) => node.type === "option" && node.props.value === "automatic",
    )?.props.disabled,
  ).toBe(true);
  expect(
    form.find(
      (node) =>
        node.type === "span" &&
        JSON.stringify(node.props.children).includes("Example project"),
    ),
  ).toBeUndefined();
  click(button(form, STRINGS.credentials.cancel));
  expect(byComponent(page(), "ComputePermissionDialog")).toBeUndefined();
  expect(changes()).toEqual([]);
  expect(
    serviceOrigin({
      ...services[0],
      endpoint: "https://reader@service.example/v1?p=private#fragment",
    }),
  ).toBe("https://service.example");
});
it("requires a separate choice for payments and external data and saves one path only", async () => {
  await load();
  const form = visit(S.accessTitle);
  const select = form.find((node) => node.type === "select")!;
  expect(select.props.value).toBe("manual");
  expect(options(form, S.external).props.value).toBe("deny");
  choose(select, "automatic");
  const auto = permission();
  expect(options(auto, S.autoPaid).props.value).toBe("deny");
  choose(options(auto, S.autoPaid), "ask");
  choose(options(auto, S.external), "allow");
  const orders = auto.filter((node) => node.type === "input");
  expect(orders).toHaveLength(2);
  const order = orders.find((node) => node.props["aria-label"] === S.priority);
  const combination = orders.find(
    (node) => node.props["aria-label"] === S.combinationPriority,
  );
  expect(combination?.props.value).toBe("");
  choose(combination!, "0");
  expect(button(permission(), S.grant).props.disabled).toBe(true);
  choose(combination!, "5");
  choose(order!, "65536");
  expect(button(permission(), S.grant).props.disabled).toBe(true);
  choose(order!, "2");
  const save = button(permission(), S.grant);
  click(save);
  click(save);
  await settle();
  expect(changes()).toEqual([
    [
      "compute_set_access",
      {
        input: {
          revision: "r1",
          pathId: "AX",
          access: "automatic",
          external: "allow",
          paid: "ask",
          priority: 2,
          combinationPriority: 5,
        },
      },
    ],
  ]);
});
it("keeps previous source order independent from the opt-in combination default", async () => {
  data.paths[0].access = "automatic";
  data.paths[0].priority = 11;
  await load();
  const form = visit(S.accessTitle);
  const value = (label: string) =>
    form.find((node) => node.props["aria-label"] === label)?.props.value;
  expect(value(S.priority)).toBe("11");
  expect(value(S.combinationPriority)).toBe("");
  expect(changes()).toEqual([]);
});
it("rejects stale confirmation both before and after the refreshed settings render", async () => {
  await load();
  const form = visit(S.accessTitle);
  data = { ...data, revision: "r2" };
  window.dispatchEvent(new Event("credentials-changed"));
  click(button(form, S.grant));
  await settle();
  const latest = button(permission(), S.grant);
  expect(latest.props.disabled).toBe(true);
  click(latest);
  expect(changes()).toEqual([]);
});
it.each(["manual", "automatic"] as const)(
  "revokes only the chosen %s access, preserving the other agent",
  async (access) => {
    data.paths[1].access = access;
    await load();
    const form = visit(S.revoke);
    expect(changes()).toEqual([]);
    click(button(form, S.revoke));
    await settle();
    expect(changes()).toEqual([
      [
        "compute_set_access",
        {
          input: {
            revision: "r1",
            pathId: "BX",
            access: "revoked",
            external: "deny",
            paid: "deny",
            priority: null,
            combinationPriority: null,
          },
        },
      ],
    ]);
  },
);
it.each([false, true])(
  "pauses or restores every route using a single service (%s)",
  async (paused) => {
    data.paths
      .filter((path) => path.serviceId === "X")
      .forEach((path) => (path.paused = paused));
    await load();
    const action = paused ? S.resume : S.pause;
    const form = visit(action);
    expect(form.filter((item) => item.type === "li")).toHaveLength(2);
    click(button(form, action));
    await settle();
    expect(changes()).toEqual([
      [
        "compute_set_paused",
        { input: { revision: "r1", serviceId: "X", paused: !paused } },
      ],
    ]);
  },
);
it("sets limits for all tasks without a selected folder or a grant", async () => {
  data.paths = [];
  await load();
  const form = visit("所有任务的限制");
  expect(options(form, S.external).props.value).toBe("allow");
  choose(options(form, S.external), "deny");
  choose(options(form, S.paid), "ask");
  click(button(permission(), S.save));
  await settle();
  expect(changes()).toEqual([
    [
      "compute_set_global_limits",
      { input: { revision: "r1", paid: "ask", external: "deny" } },
    ],
  ]);
  expect(JSON.stringify(permission())).toContain(S.writeFailed);
});

it("global limits apply before a manual or automatic one-use question", () => {
  const request = requested();
  data.scopes = [{ workspace: "/task", paid: "allow", external: "allow" }];
  data.global = { paid: "allow", external: "deny" };
  expect(consentTarget(request, data, services, cards)).toBeNull();
  data.global = { paid: "ask", external: "allow" };
  data.paths[0].paid = "allow";
  expect(
    consentTarget({ ...request, manual: true }, data, services, cards),
  ).not.toBeNull();
  data.scopes[0].paid = "deny";
  expect(consentTarget(request, data, services, cards)).toBeNull();
});

it("applies stricter rules only to the selected canonical location", async () => {
  newConversationChoice.cwd = "/draft";
  await load();
  const form = visit(S.currentFolder);
  choose(options(form, S.external), "deny");
  choose(options(form, S.paid), "ask");
  click(button(permission(), S.save));
  await settle();
  expect(changes()).toEqual([
    [
      "compute_set_scope",
      {
        input: {
          revision: "r1",
          workspace: "/canonical/draft",
          paid: "ask",
          external: "deny",
        },
      },
    ],
  ]);
});
it("opens automatic range review without granting anything, then permits one explicit activation", async () => {
  data.paths[0].access = "automatic";
  data.paths[0].external = "allow";
  data.paths[0].paid = "allow";
  await load();
  click(button(page(), S.enable));
  automatic();
  flush();
  await settle();
  const review = automatic();
  expect(review.filter((node) => node.type === "li")).toHaveLength(1);
  expect(changes()).toEqual([]);
  const allow = button(review, S.enable);
  data = { ...data, automatic: true, revision: "r2" };
  click(allow);
  await settle();
  expect(changes()).toEqual([
    ["compute_set_automatic", { input: { revision: "r1", enabled: true } }],
  ]);
  click(button(page(), S.disable));
  expect(changes()[1]).toEqual([
    "compute_set_automatic",
    { input: { revision: "r2", enabled: false } },
  ]);
});
it("never enables an empty or paused range", async () => {
  data.paths[0].access = "automatic";
  data.paths[0].paused = true;
  await load();
  click(button(page(), S.enable));
  automatic();
  flush();
  await settle();
  expect(button(automatic(), S.enable)).toBeUndefined();
  expect(changes()).toEqual([]);
});
async function reviewDraft(cwd: string | null) {
  const onSelected = vi.fn();
  const show = (location = cwd) =>
    render("range", () =>
      AutomaticScopeDialog({
        cards,
        trigger: { current: null },
        cwd: location,
        onClose: vi.fn(),
        onSelected,
      }),
    );
  show();
  flush();
  await settle();
  return { show, onSelected };
}
it("shows the narrowest inherited rules for this draft without weakening the global grant", async () => {
  requested("external");
  data.paths[0].external = "allow";
  data.paths[0].available = true;
  data.scopes = [
    { workspace: "/task/sub", paid: "allow", external: "ask" },
    { workspace: "/task", paid: "deny", external: "allow" },
  ];
  const { show, onSelected } = await reviewDraft("/task/sub/folder");
  const form = show();
  const content = JSON.stringify(form);
  expect(content).toContain("/task/sub/folder");
  expect(content).toContain(S.rules.deny);
  expect(content).toContain(S.rules.ask);
  expect(content).not.toContain(S.automaticCost);
  const select = button(form, S.chooseForDraft);
  expect(select).toBeDefined();
  show("/task/other");
  click(select);
  expect(onSelected).not.toHaveBeenCalled();
  expect(changes()).toEqual([]);
});
it.each([
  "external",
  "source",
  "destination",
  "unknown owner",
  "unsafe folder",
])("does not activate an automatic range with a blocked %s", async (issue) => {
  requested("external");
  if (issue === "external")
    data.scopes = [{ workspace: "/", paid: "allow", external: "deny" }];
  if (issue === "source") data.paths[0].source = null;
  if (issue === "destination")
    (h.items[0] as Credential).endpoint = "http://service.example/api";
  if (issue === "unknown owner")
    data.paths.push({ ...data.paths[0], instanceId: "other" });
  const { show } = await reviewDraft(
    issue === "unsafe folder" ? "/../sub" : "/task/sub",
  );
  expect(button(show(), S.chooseForDraft)).toBeUndefined();
  expect(JSON.stringify(show())).toContain(S.unavailable);
  expect(changes()).toEqual([]);
});
it("keeps the global range available before a draft has a location and asks for data separately", async () => {
  requested("external");
  data.paths[0].paid = "deny";
  data.scopes = [{ workspace: "/private", paid: "deny", external: "deny" }];
  const { show, onSelected } = await reviewDraft(null);
  const chooseDraft = button(show(), S.chooseForDraft);
  click(chooseDraft);
  click(chooseDraft);
  expect(onSelected).toHaveBeenCalledOnce();
  expect(changes()).toEqual([]);
});
it.each(["clear", "edit", "blur", "policy", "close"])(
  "retires an automatic range action when the draft is interrupted (%s)",
  async (action) => {
    requested("external");
    const { show, onSelected } = await reviewDraft("/task");
    const form = show();
    const choose = button(form, S.chooseForDraft);
    if (action === "clear") composerDrafts.clear("new");
    if (action === "edit")
      composerDrafts.update("new", () => ({
        text: "Changed",
        attachments: [],
      }));
    if (action === "blur") window.dispatchEvent(new Event("blur"));
    if (action === "policy")
      window.dispatchEvent(new Event("compute-resources-changed"));
    if (action === "close") click(button(form, STRINGS.credentials.cancel));
    click(choose);
    expect(onSelected).not.toHaveBeenCalled();
    expect(changes()).toEqual([]);
  },
);
it.each(["same", "changed folder", "withdrawn scope", "replaced draft"])(
  "only selects the reviewed draft if enabling automatic use returns the reviewed grant (%s)",
  async (action) => {
    requested("external");
    data.automatic = false;
    const { show, onSelected } = await reviewDraft("/task");
    const enable = button(show(), S.enableForDraft);
    data = { ...structuredClone(data), automatic: true, revision: "new" };
    if (action === "withdrawn scope")
      data.scopes = [{ workspace: "/", paid: "allow", external: "deny" }];
    click(enable);
    click(enable);
    if (action === "changed folder") show("/another");
    if (action === "replaced draft") composerDrafts.clear("new");
    await settle();
    expect(onSelected).toHaveBeenCalledTimes(action === "same" ? 1 : 0);
    expect(changes()).toHaveLength(1);
  },
);
it("only starts a source and usage check for an explicitly confirmed supported provider", async () => {
  data.paths[0].verification = { provider: "Provider" };
  data.paths[0].sourceVerified = false;
  await load();
  const form = visit(S.verify);
  expect(
    form.some((node) => node.props.children === S.verifyHint("Provider")),
  ).toBe(true);
  expect(changes()).toEqual([]);
  click(button(form, S.verify));
  await settle();
  expect(changes()).toEqual([
    ["compute_verify_source", { input: { revision: "r1", serviceId: "X" } }],
  ]);
  expect(
    permission().some((node) => node.props.children === S.verifyError),
  ).toBe(true);
  expect(page().some((node) => node.props.children === S.verified)).toBe(false);
});
it("reports verified only for the specific checked revision", async () => {
  data.paths[0].verification = { provider: "Provider" };
  await load();
  const form = visit(S.verify);
  data = { ...data, revision: "r2" };
  click(button(form, S.verify));
  await settle();
  expect(page().some((node) => node.props.children === S.verified)).toBe(true);
  data = { ...data, revision: "r3" };
  window.dispatchEvent(new Event("credentials-changed"));
  await settle();
  expect(page().some((node) => node.props.children === S.verified)).toBe(false);
});
it("drops a stale folder restriction if the current location changes", async () => {
  newConversationChoice.cwd = "/one";
  await load();
  const save = button(visit(S.currentFolder), S.save);
  newConversationChoice.cwd = "/two";
  expect(button(permission(), S.save).props.disabled).toBe(true);
  click(save);
  expect(changes()).toEqual([]);
});
it("never sums a shared payer twice or interprets an unverified balance as zero", () => {
  const [first, second, third] = data.paths;
  for (const item of data.paths)
    item.usage = {
      currency: "USD",
      minor: 345,
      remainingMinor: null,
      observedAtMs: 1,
    };
  expect(usageSummary([first, second])).toBe(S.usage + " USD 3.45");
  expect(usageSummary([first, third])).toBe(S.usageDetails);
  second.usage!.observedAtMs++;
  expect(usageSummary([first, second])).toBe(S.usageDetails);
  first.sourceVerified = false;
  expect(usageSummary([first])).toBe(S.usageUnknown);
  expect(JSON.stringify(ComputeUsage({ path: first }))).not.toContain("USD");
  first.sourceVerified = true;
  first.usage!.minor = 0;
  expect(usageSummary([first])).toBe(S.usage + " < USD 0.01");
  first.usage!.currency = "unknown";
  expect(usageSummary([first])).toBe(S.usageUnknown);
});
it("shows reported quota units without conversions and only displays verified reset times", () => {
  const first = data.paths[0];
  first.quota = [
    { unit: "requests", remaining: 12, observedAtMs: 1, resetAtMs: 2 },
  ];
  const display = () => JSON.stringify(ComputeUsage({ path: first }));
  expect(display()).toContain("12 requests");
  expect(display()).toContain(S.resets);
  first.quota[0].remaining = null;
  first.quota[0].resetAtMs = 0;
  expect(display()).toContain(S.resetUnknown);
  expect(display()).not.toContain("0 requests");
  first.sourceVerified = false;
  expect(display()).not.toContain("requests");
});

it("shows the selected Agent's per-model access, without borrowing another program's rights", async () => {
  data.paths[1].access = "automatic";
  data.paths[0].paused = true;
  const show = (model = "small") =>
    render("agent", () =>
      AgentServiceAccess({ agentId: "A", service: services[0], model }),
    );
  show();
  flush();
  await settle();
  const rows = show().filter((item) => item.type === "li");
  expect(rows).toHaveLength(1);
  expect(rows[0].props.children).toContain(S.accessLabels.unconfirmed);
  expect(JSON.stringify(rows[0].props.children)).toContain(S.paused);
  expect(show("missing")[0].props.children).toBe(S.noPaths);
  data.paths.push({ ...data.paths[0], instanceId: "replaced" });
  window.dispatchEvent(new Event("credentials-changed"));
  await settle();
  expect(show()[0].props.children).toBe(S.noPaths);
  expect(changes()).toEqual([]);
});

function requested(permission: "external" | "payment" = "payment") {
  data.automatic = true;
  const selected = data.paths[0];
  selected.access = "automatic";
  selected.paid = permission === "payment" ? "ask" : "allow";
  selected.external = permission === "external" ? "ask" : "allow";
  selected.available = permission !== "external";
  return {
    permission,
    agentId: "A",
    serviceId: "X",
    model: "small",
    pathId: "AX",
    serviceRevision: "version-X",
    source: "Example project",
    cwd: "/task",
  };
}
it.each([
  "source",
  "model",
  "agentId",
  "serviceId",
  "serviceRevision",
  "pathId",
] as const)("refuses an approval for a different %s", (field) => {
  const request = requested();
  expect(
    consentTarget({ ...request, [field]: "changed" }, data, services, cards),
  ).toBeNull();
});
it("respects the stricter folder rule, charging limits and existing automatic grants", () => {
  const request = requested();
  const target = () => consentTarget(request, data, services, cards);
  expect(target()?.label).toBe("Agent A · small · Service X");
  data.scopes = [{ workspace: "/task", paid: "deny", external: "allow" }];
  expect(target()).toBeNull();
  data.scopes[0].paid = "ask";
  data.paths[0].paid = "allow";
  expect(target()).not.toBeNull();
  data.paths[0].external = "ask";
  expect(target()).toBeNull();
  data.paths[0].external = "allow";
  data.paths[0].paused = true;
  expect(target()).toBeNull();
  data.paths[0].paused = false;
  for (const access of ["revoked", "manual", "unconfirmed"] as const) {
    data.paths[0].access = access;
    expect(target()).toBeNull();
  }
  data.paths[0].access = "automatic";
  data.paths[0].sourceVerified = false;
  expect(target()).toBeNull();
});
it.each([
  ["/task/sub/work", "/task", "/tasks"],
  ["/task/sub/work", "/", "/task/sub/other"],
  ["C:\\task\\sub\\work", "C:\\task", "C:\\tasks"],
  ["C:\\task", "C:\\", "D:\\"],
  ["\\\\?\\C:\\task\\sub", "\\\\?\\C:\\task", "\\\\?\\C:\\tasks"],
])(
  "applies every parent rule, never a sibling's, to %s (parent %s)",
  (cwd, parent, other) => {
    const request = { ...requested(), cwd };
    const target = () => consentTarget(request, data, services, cards);
    data.scopes = [
      { workspace: cwd, paid: "allow", external: "allow" },
      { workspace: other, paid: "deny", external: "deny" },
    ];
    expect(target()).not.toBeNull();
    data.scopes.push({ workspace: parent, paid: "allow", external: "ask" });
    expect(target()).toBeNull();
    data.scopes.reverse();
    expect(target()).toBeNull();
    data.scopes[0].external = "allow";
    data.scopes[0].paid = "deny";
    expect(target()).toBeNull();
    data.scopes[0].paid = "ask";
    data.paths[0].paid = "allow";
    expect(target()).not.toBeNull();
  },
);
it.each([
  "relative",
  "/task/../other",
  "/task/./other",
  "/task//other",
  "/task\u0000",
  "/task\\other",
  "C:task",
  "C:\\task\\..\\other",
  "\\\\server\\share\\task",
  "\\\\?\\UNC\\server\\share",
  "C:\\COM1",
])("stops on an unverified or ambiguous work folder %j", (cwd) => {
  expect(
    consentTarget({ ...requested(), cwd }, data, services, cards),
  ).toBeNull();
});
it.each(["deny", "ask"] as const)(
  "only asks for external access when a verified zero resolves a %s payment rule",
  (paid) => {
    const request = { ...requested("external"), cwd: "/task/sub" };
    data.paths[0].paid = paid;
    data.scopes = [{ workspace: "/", paid, external: "ask" }];
    const target = (cost?: OnceRequest["cost"]) =>
      consentTarget({ ...request, cost }, data, services, cards);
    expect(target({ currency: "USD", minor: 0 })).not.toBeNull();
    expect(target()).toBeNull();
    for (const minor of [
      -1,
      0.1,
      1,
      NaN,
      Infinity,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(target({ currency: "USD", minor })).toBeNull();
    expect(target({ currency: "other", minor: 0 })).toBeNull();
    data.scopes[0].external = "deny";
    expect(target({ currency: "USD", minor: 0 })).toBeNull();
  },
);
it("does not ask for payment when the entire task is verified free", () => {
  const request = { ...requested(), cost: { currency: "USD", minor: 0 } };
  expect(consentTarget(request, data, services, cards)).toBeNull();
});
it("handles a single folder-level material question on an otherwise paid path", () => {
  const request = { ...requested("external"), cwd: "/task/child" };
  data.paths[0].external = "allow";
  data.scopes = [{ workspace: "/task", paid: "allow", external: "ask" }];
  expect(consentTarget(request, data, services, cards)).not.toBeNull();
  data.scopes[0].paid = "ask";
  expect(consentTarget(request, data, services, cards)).toBeNull();
});
it.each(["manual", "automatic"] as const)(
  "keeps a manual request separate from automatic payment for %s access",
  (access) => {
    const request = {
      ...requested("external"),
      manual: true as const,
      cwd: "/work/sub",
    };
    const path = data.paths[0];
    data.automatic = false;
    path.access = access;
    path.paid = "deny";
    const target = (permission: "payment" | "external" = "external") =>
      consentTarget({ ...request, permission }, data, services, cards);
    expect(target()).not.toBeNull();
    expect(
      consentTarget({ ...request, manual: undefined }, data, services, cards),
    ).toBeNull();
    data.scopes = [{ workspace: "/work", paid: "deny", external: "allow" }];
    expect(target()).toBeNull();
    data.scopes[0].paid = "ask";
    expect(target()).toBeNull();
    expect(target("payment")).toBeNull();
    path.external = "allow";
    path.available = true;
    expect(target("payment")).not.toBeNull();
    data.scopes[0].external = "deny";
    expect(target("payment")).toBeNull();
    data.scopes = [];
    path.paid = "ask";
    expect(target("payment")).toBeNull();
  },
);
it("requires one verified manual owner, a safe destination and the original source", () => {
  const request = { ...requested("external"), manual: true as const };
  data.automatic = false;
  const original = data.paths[0];
  original.access = "manual";
  const target = () => consentTarget(request, data, services, cards);
  expect(target()).not.toBeNull();
  for (const patch of [
    { access: "revoked" },
    { access: "unconfirmed" },
    { paused: true },
    { sourceVerified: false },
    { source: "different" },
    { source: null },
    { external: "deny" },
    { serviceRevision: "different" },
    { instanceId: "" },
    { pathRevision: "" },
  ] as const) {
    data.paths[0] = { ...original, ...patch };
    expect(target()).toBeNull();
  }
  data.paths[0] = original;
  expect(
    consentTarget(request, data, [...services, services[0]], cards),
  ).toBeNull();
  expect(
    consentTarget(request, data, services, [...cards, cards[0]]),
  ).toBeNull();
  expect(
    consentTarget(
      request,
      data,
      [{ ...services[0], endpoint: "https://user@service.example/path" }],
      cards,
    ),
  ).toBeNull();
  expect(
    consentTarget(
      { ...request, manual: "yes" } as unknown as OnceRequest,
      data,
      services,
      cards,
    ),
  ).toBeNull();
});
it.each(["payment", "external"] as const)(
  "shows only the single %s target and approves exactly once without writing settings",
  async (permission) => {
    const request = requested(permission);
    const { answer, form } = await askOnce({
      ...request,
      ...(permission === "payment"
        ? { cost: { currency: "USD", minor: 123 } }
        : {}),
    });
    const content = JSON.stringify(form);
    expect(content).toContain("Agent A");
    expect(content).toContain("Service X");
    expect(content).toContain("Example project");
    expect(content).toContain("https://service.example");
    expect(content).not.toContain("Service Y");
    expect(content).not.toContain("Agent B");
    expect(content).toContain(
      permission === "payment" ? "USD 1.23" : S.once.unknown,
    );
    const allow = button(form, S.once.allow);
    click(allow);
    click(allow);
    expect(await answer).toBe(true);
    expect(vi.mocked(invoke)).toHaveBeenCalledTimes(2);
    expect(changes()).toEqual([]);
  },
);
type OnceRequest = Parameters<typeof consentTarget>[0];
async function askOnce(
  request: OnceRequest,
  draftKey = "new",
  readKey = draftKey,
) {
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), {
      visibilityState: "visible",
      hasFocus: () => true,
    }),
  );
  let chooser!: ReturnType<typeof useComputeConsent>;
  const show = () =>
    render("consent", () => {
      chooser = useComputeConsent(cards);
      return chooser.dialog;
    });
  show();
  flush();
  const abort = new AbortController();
  const interrupted = draftPersistence.captureInteractionInterruption();
  if (!composerDrafts.hasContent(readKey))
    composerDrafts.update(readKey, () => ({
      text: "My task",
      attachments: [],
    }));
  const answer = chooser.ask(
    request,
    abort.signal,
    composerDrafts.read(readKey),
    () => !interrupted(),
    draftKey,
  );
  await settle();
  return { answer, form: show(), abort, show };
}
it("uses only the original conversation draft even with a separate new draft open", async () => {
  const request = {
    ...requested("external"),
    manual: true as const,
    cost: { currency: "USD", minor: 0 },
  };
  data.automatic = false;
  data.paths[0].access = "manual";
  data.paths[0].paid = "deny";
  composerDrafts.update("new", () => ({
    text: "A separate draft",
    attachments: [],
  }));
  const { form, answer } = await askOnce(request, "session:original");
  expect(JSON.stringify(form)).toContain("USD 0.00");
  expect(JSON.stringify(form)).not.toContain(S.once.unknown);
  composerDrafts.update("new", (draft) => ({ ...draft, text: "edited" }));
  click(button(form, S.once.allow));
  expect(await answer).toBe(true);
  expect(changes()).toEqual([]);
});
it("refuses a new draft presented as a follow-up", async () => {
  const { form, answer } = await askOnce(
    requested(),
    "session:original",
    "new",
  );
  expect(form).toHaveLength(0);
  expect(await answer).toBe(false);
});
it("displays all accepted USD limits as exact integer cents", async () => {
  const { form, answer } = await askOnce({
    ...requested(),
    cost: { currency: "USD", minor: Number.MAX_SAFE_INTEGER - 6 },
  });
  expect(JSON.stringify(form)).toContain("USD 90071992547409.85");
  click(button(form, S.once.decline));
  expect(await answer).toBe(false);
});
it("cannot accept a delayed review after withdrawal while the user is approving it", async () => {
  const { answer, form, abort, show } = await askOnce(requested());
  let release!: (value: ComputeSnapshot) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((done) => {
        release = done;
      }),
  );
  click(button(form, S.once.allow));
  abort.abort();
  expect(await answer).toBe(false);
  release(data);
  await settle();
  expect(show()).toHaveLength(0);
  expect(changes()).toEqual([]);
});
it.each([
  "edit",
  "mutate",
  "change file",
  "revoke",
  "blur",
  "withdraw",
  "cost",
  "switch",
  "clear",
] as const)(
  "invalidates a follow-up while permission is pending (%s)",
  async (action) => {
    const request = {
      ...requested("external"),
      manual: true as const,
      cost: { currency: "USD", minor: 5 },
    };
    data.automatic = false;
    data.paths[0].access = "manual";
    const key = "session:original";
    const draft = {
      text: "Earlier",
      attachments: [{ id: "doc", name: "input.csv", kind: "file" as const }],
    };
    composerDrafts.update(key, () => draft);
    const { answer, form, show, abort } = await askOnce(request, key);
    const allow = button(form, S.once.allow);
    expect(allow).toBeDefined();
    if (action === "edit")
      composerDrafts.update(key, () => ({ ...draft, text: "Later" }));
    if (action === "mutate") draft.text = "Later";
    if (action === "change file") draft.attachments[0].name = "different.csv";
    if (action === "revoke")
      window.dispatchEvent(new Event("compute-resources-changed"));
    if (action === "blur") window.dispatchEvent(new Event("blur"));
    if (action === "withdraw") abort.abort();
    if (action === "cost") request.cost.minor++;
    if (action === "switch") data.paths[0].instanceId = "different";
    if (action === "clear") {
      composerDrafts.clear(key);
      composerDrafts.update(key, () => draft);
    }
    click(allow);
    expect(await answer).toBe(false);
    expect(show()).toHaveLength(0);
    expect(changes()).toEqual([]);
  },
);
it.each([
  "close",
  "deny",
  "blur",
  "abort",
  "change",
  "interrupt",
  "late revision",
  "late source",
] as const)("a %s denies this prompt and any late click", async (action) => {
  const { answer, form, abort, show } = await askOnce(requested());
  const allow = button(form, S.once.allow);
  switch (action) {
    case "close":
      (byComponent(form, "WorkspaceDialog").props.onClose as Function)();
      break;
    case "deny":
      click(button(form, S.once.decline));
      break;
    case "blur":
      window.dispatchEvent(new Event("blur"));
      break;
    case "abort":
      abort.abort();
      break;
    case "change":
      window.dispatchEvent(new Event("compute-resources-changed"));
      break;
    case "interrupt":
      draftPersistence.acquireInteractionLock()();
      break;
    case "late revision":
      data = { ...data, revision: "replaced" };
      break;
    case "late source":
      data.paths[0].source = "different";
      break;
  }
  click(allow);
  expect(await answer).toBe(false);
  expect(show()).toHaveLength(0);
  expect(changes()).toEqual([]);
});

it.each(["approve", "decline", "edit"] as const)(
  "uses the original automatic preparation and rechecks it before any session opens (%s)",
  async (action) => {
    const request = requested();
    const acceptedRef = "original";
    const prepared = {
      kind: "prepared",
      reference: acceptedRef,
      agentId: request.agentId,
      cwd: request.cwd,
      confirm: request,
      service: {
        id: request.serviceId,
        revision: request.serviceRevision,
        model: request.model,
      },
    };
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), {
        visibilityState: "visible",
        hasFocus: () => true,
      }),
    );
    vi.mocked(invoke).mockImplementation(async <T,>(command: string) => {
      if (command === "compute_prepare") return prepared as T;
      if (command === "compute_resources") return data as T;
      if (command === "compute_confirm_preparation") return false as T;
      return null as T;
    });
    let consent!: ReturnType<typeof useComputeConsent>;
    const show = () =>
      render("flow", () => {
        consent = useComputeConsent(cards);
        return consent.dialog;
      });
    show();
    flush();
    const draft = { text: "Selected task", sendPending: true, attachments: [] };
    composerDrafts.update("new", () => draft);
    const controller = new AbortController();
    const pending = sendAutomaticConversation({
      draft,
      blocks: [{ type: "text", text: draft.text }],
      cwd: request.cwd,
      signal: controller.signal,
      current: () => composerDrafts.read("new") === draft,
      confirm: (value, signal) => consent.ask(value, signal, draft, () => true),
    });
    const held = expect(pending).rejects.toMatchObject({ action: "access" });
    for (let i = 0; i < 4; i++) await settle();
    const form = show();
    const allow = button(form, S.once.allow);
    expect(allow).toBeDefined();
    expect(
      changes().filter(
        ([cmd]) =>
          cmd === "compute_confirm_preparation" || cmd === "session_open",
      ),
    ).toHaveLength(0);
    if (action === "edit")
      composerDrafts.update("new", (input) => ({
        ...input,
        text: "New draft",
      }));
    if (action === "decline") click(button(form, S.once.decline));
    click(allow);
    await held;
    const confirmed = changes().filter(
      ([cmd]) => cmd === "compute_confirm_preparation",
    );
    expect(confirmed).toHaveLength(action === "approve" ? 1 : 0);
    if (action === "approve")
      expect(confirmed[0][1]).toMatchObject({ reference: acceptedRef });
    expect(
      changes().filter(
        ([cmd]) => cmd === "session_open" || cmd === "session_prompt",
      ),
    ).toHaveLength(0);
    expect(
      changes().filter(([cmd]) => cmd === "compute_cancel_preparation"),
    ).toHaveLength(1);
    expect(composerDrafts.read("new").text).toBe(
      action === "edit" ? "New draft" : "Selected task",
    );
    composerDrafts.clear("new");
  },
);

type Block = import("../runtime/session_types").PromptBlock;
function pausedHead(): Block[] {
  return [
    { type: "text", text: "Summarize the queued report" },
    {
      type: "resource",
      resource: {
        uri: "file:///private/work/report.pdf",
        mimeType: "text/plain",
        text: "private report content",
      },
    },
    {
      type: "resource_link",
      name: "notes.txt",
      uri: "file:///private/work/notes.txt",
    },
    {
      type: "image",
      mimeType: "image/png",
      data: "aW1hZ2U=",
      uri: "file:///private/photo.png",
    },
    {
      type: "audio",
      mimeType: "audio/wav",
      data: "YXVkaW8=",
      uri: "file:///private/sound.wav",
    },
  ];
}
function queuedRequest() {
  const request = {
    ...requested("external"),
    manual: true as const,
    cost: { currency: "USD", minor: 37 },
  };
  data.automatic = false;
  data.paths[0].access = "manual";
  data.paths[0].paid = "deny";
  return request;
}
async function askQueued(
  blocks = pausedHead(),
  request: OnceRequest = queuedRequest(),
  focus?: { current: HTMLElement | null },
  activeElement = focus?.current ?? null,
) {
  const page = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    hasFocus: () => true,
    activeElement,
    body: {},
    querySelector: () => null,
  });
  vi.stubGlobal("document", page);
  let chooser!: ReturnType<typeof useComputeConsent>;
  const show = () =>
    render("queued", () => {
      chooser = useComputeConsent(cards, focus);
      return chooser.dialog;
    });
  show();
  flush();
  const abort = new AbortController();
  const queue = [blocks];
  const current = () => queue[0] === blocks;
  const answer = chooser.askQueued(request, abort.signal, blocks, current);
  await settle();
  return { form: show(), answer, abort, show, queue, chooser, page, request };
}
it("asks for the paused message without using the editor or exposing material bodies, addresses or media", async () => {
  const key = "session:original";
  const edit = { text: "new editor text", attachments: [] };
  composerDrafts.update(key, () => edit);
  const head = pausedHead();
  head.push({
    type: "resource_link",
    name: "https://private.example/untrusted",
    uri: "https://private.example/untrusted",
  });
  const { form, answer, chooser } = await askQueued(head);
  const display = JSON.stringify(form);
  expect(display).toContain("待发消息");
  expect(display).toContain("Summarize the queued report");
  expect(display).toContain("report.pdf");
  expect(display).toContain("notes.txt");
  expect(display).toContain("图片");
  expect(display).toContain("音频");
  expect(display).toContain("USD 0.37");
  expect(display).toContain("Example project");
  expect(display).toContain("https://service.example");
  expect(display).not.toMatch(
    /private|file:|aW1hZ2U=|YXVkaW8=|new editor text|untrusted/,
  );
  expect(display).not.toContain(S.once.scope);
  expect(display).not.toContain(S.once.materials);
  expect(
    await chooser.ask(
      queuedRequest(),
      new AbortController().signal,
      edit,
      () => true,
      key,
    ),
  ).toBe(false);
  composerDrafts.update(key, () => ({ text: "a newer edit", attachments: [] }));
  const accept = button(form, S.once.allow);
  click(accept);
  click(accept);
  expect(await answer).toBe(true);
  expect(vi.mocked(invoke)).toHaveBeenCalledTimes(2);
  expect(changes()).toEqual([]);
  expect(composerDrafts.read(key).text).toBe("a newer edit");
});
it.each(["automatic", "blank", "missing", "malformed"] as const)(
  "does not use a queued question for %s",
  async (caseName) => {
    const request: OnceRequest = queuedRequest();
    const blocks = pausedHead();
    if (caseName === "automatic") {
      delete request.manual;
      data.automatic = true;
      data.paths[0].access = "automatic";
      data.paths[0].paid = "allow";
    }
    if (caseName === "blank")
      blocks.splice(0, blocks.length, { type: "text", text: " " });
    if (caseName === "missing") blocks.length = 0;
    if (caseName === "malformed")
      blocks.push({ type: "unknown" } as unknown as Block);
    const { form, answer } = await askQueued(blocks, request);
    expect(form).toHaveLength(0);
    expect(await answer).toBe(false);
    expect(changes()).toEqual([]);
  },
);
it.each([
  "reordered",
  "new head",
  "replacement",
  "text",
  "link",
  "body",
  "resource",
  "image",
  "audio",
  "metadata",
  "source",
  "cost",
  "target",
  "revoke",
  "blur",
  "abort",
  "cancel",
] as const)(
  "invalidates queued approval during the second read on %s",
  async (event) => {
    const head = pausedHead();
    const [text, file, link, image, audio] = head;
    if (
      text.type !== "text" ||
      file.type !== "resource" ||
      link.type !== "resource_link" ||
      image.type !== "image" ||
      audio.type !== "audio"
    )
      throw new Error();
    const detail = { file: { name: "original.wav" } };
    audio.localAudio = detail as typeof audio.localAudio;
    const { form, answer, request, abort, queue, show } = await askQueued(head);
    let release!: (value: ComputeSnapshot) => void;
    vi.mocked(invoke).mockImplementationOnce(
      () =>
        new Promise((done) => {
          release = done;
        }),
    );
    const allow = button(form, S.once.allow);
    click(allow);
    if (event === "reordered") head.reverse();
    if (event === "new head") queue[0] = head.slice();
    if (event === "replacement") head[0] = { ...text };
    if (event === "text") text.text += " extra";
    if (event === "link") link.uri += "/other";
    if (event === "body") file.resource.text += " other";
    if (event === "resource") file.resource = { ...file.resource };
    if (event === "image") image.data = "YQ==";
    if (event === "audio") audio.data = "Yg==";
    if (event === "metadata") detail.file.name = "new.wav";
    if (event === "source") data.paths[0].source = "new";
    if (event === "cost") request.cost!.minor++;
    if (event === "target") data.paths[0].instanceId = "other";
    if (event === "revoke")
      window.dispatchEvent(new Event("compute-resources-changed"));
    if (event === "blur") window.dispatchEvent(new Event("blur"));
    if (event === "abort") abort.abort();
    if (event === "cancel") click(button(form, S.once.decline));
    release(data);
    await settle();
    click(allow);
    expect(await answer).toBe(false);
    expect(show()).toHaveLength(0);
    expect(changes()).toEqual([]);
  },
);

class ConsentControl {
  isConnected = true;
  disabled = false;
  hidden = false;
  focus = vi.fn();
  constructor(readonly tagName: string) {}
  closest(selector: string) {
    if (selector === ".composer") return { contains: () => true };
    return this.hidden ? {} : null;
  }
  getClientRects() {
    return [{}];
  }
  matches() {
    return this.disabled;
  }
}
function mountConsentDialog(form: Element[]) {
  const props = byComponent(form, "WorkspaceDialog").props;
  const dialog = { showModal: vi.fn(), close: vi.fn() };
  render("modal", () => {
    useModalDialog({
      ...props,
      dialogRef: { current: dialog as unknown as HTMLDialogElement },
    });
    return null;
  });
  flush();
  expect(dialog.showModal).toHaveBeenCalledOnce();
  return () => {
    for (const effect of h.effects.get("modal")!) effect?.cleanup?.();
    h.effects.delete("modal");
    expect(dialog.close).toHaveBeenCalledOnce();
  };
}
it.each([
  "button",
  "approve",
  "editor",
  "disabled button",
  "new owner",
  "changed head",
  "blur",
  "moved focus",
  "aborted",
  "hidden",
  "nested",
] as const)(
  "returns focus after queued consent only to its owner (%s)",
  async (mode) => {
    vi.stubGlobal("HTMLElement", ConsentControl);
    const editor = new ConsentControl("TEXTAREA");
    const opener = new ConsentControl("BUTTON");
    const focus = { current: editor as unknown as HTMLElement };
    const { form, page, answer, abort, queue } = await askQueued(
      pausedHead(),
      queuedRequest(),
      focus,
      (mode === "editor" ? editor : opener) as unknown as HTMLElement,
    );
    const close = mountConsentDialog(form);
    page.activeElement = null;
    if (mode === "hidden") editor.hidden = opener.hidden = true;
    if (mode === "disabled button") opener.disabled = true;
    if (mode === "moved focus") page.activeElement = {} as HTMLElement;
    if (mode === "new owner")
      focus.current = new ConsentControl("TEXTAREA") as unknown as HTMLElement;
    if (mode === "nested") Object.assign(page, { querySelector: () => ({}) });
    if (mode === "changed head") queue.shift();
    if (mode === "aborted") abort.abort();
    if (mode === "blur") window.dispatchEvent(new Event("blur"));
    click(button(form, mode === "approve" ? S.once.allow : S.once.decline));
    expect(await answer).toBe(mode === "approve");
    close();
    expect(opener.focus).toHaveBeenCalledTimes(
      ["button", "approve"].includes(mode) ? 1 : 0,
    );
    expect(editor.focus).toHaveBeenCalledTimes(
      ["editor", "disabled button"].includes(mode) ? 1 : 0,
    );
  },
);

it("can focus the same editor after declining releases its pending marker", async () => {
  const { beginComposerPendingSend } = await import("./composer_pending_send");
  const key = "session:original";
  composerDrafts.update(key, () => ({
    text: "a manual follow-up",
    attachments: [],
  }));
  const release = beginComposerPendingSend(key);
  const submitted = composerDrafts.read(key);
  vi.stubGlobal("HTMLElement", ConsentControl);
  const editor = new ConsentControl("TEXTAREA");
  const focus = { current: editor as unknown as HTMLElement };
  const page = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    hasFocus: () => true,
    activeElement: focus.current,
    querySelector: () => null,
  });
  vi.stubGlobal("document", page);
  let chooser!: ReturnType<typeof useComputeConsent>;
  const show = () =>
    render("manual", () => {
      chooser = useComputeConsent(cards, focus);
      return chooser.dialog;
    });
  show();
  flush();
  const answer = chooser.ask(
    queuedRequest(),
    new AbortController().signal,
    submitted,
    () => composerDrafts.read(key) === submitted,
    key,
  );
  await settle();
  const form = show();
  const close = mountConsentDialog(form);
  click(button(form, S.once.decline));
  expect(await answer).toBe(false);
  expect(release()).toBe(true);
  close();
  expect(editor.focus).toHaveBeenCalledOnce();
});

it("identifies a queued payment with no hard limit, conceals attachment addresses and preserves unknown cost", async () => {
  const request: OnceRequest = { ...queuedRequest(), permission: "payment" };
  delete request.cost;
  data.scopes = [{ workspace: "/", paid: "ask", external: "allow" }];
  data.paths[0].available = true;
  data.paths[0].external = "allow";
  const { form, answer } = await askQueued(
    [
      { type: "text", text: "file:///private/notes.txt Queued analysis" },
      {
        type: "resource_link",
        name: "data:text/plain;base64,YWJj",
        uri: "file:///private/file",
      },
      {
        type: "resource_link",
        name: "/private/file",
        uri: "file:///private/file",
      },
    ],
    request,
  );
  const display = JSON.stringify(form);
  expect(display).toContain("Queued analysis");
  expect(display).toContain(S.once.unknown);
  expect(display).not.toMatch(/private|file:|YWJj|base64/);
  click(button(form, S.once.allow));
  expect(await answer).toBe(true);
});

it("reviews an attachment-only head, rejecting a simultaneous second question", async () => {
  const head = pausedHead().slice(1);
  const { form, answer, chooser } = await askQueued(head);
  expect(JSON.stringify(form)).toContain("report.pdf");
  expect(JSON.stringify(form)).not.toContain(S.once.scope);
  expect(
    await chooser.askQueued(
      queuedRequest(),
      new AbortController().signal,
      head,
      () => true,
    ),
  ).toBe(false);
  click(button(form, S.once.allow));
  expect(await answer).toBe(true);
  expect(vi.mocked(invoke)).toHaveBeenCalledTimes(2);
});

it("cannot accept a previous queue question after the active editor is replaced", async () => {
  const focus = {
    current: new ConsentControl("TEXTAREA") as unknown as HTMLElement,
  };
  const { form, answer } = await askQueued(
    pausedHead(),
    queuedRequest(),
    focus,
  );
  const allow = button(form, S.once.allow);
  click(allow);
  focus.current = new ConsentControl("TEXTAREA") as unknown as HTMLElement;
  expect(await answer).toBe(false);
  expect(changes()).toEqual([]);
});
