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
  const order = auto.find((node) => node.type === "input")!;
  choose(order, "65536");
  expect(button(permission(), S.grant).props.disabled).toBe(true);
  choose(order, "2");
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
        },
      },
    ],
  ]);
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
async function askOnce(request: OnceRequest) {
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
  const answer = chooser.ask(
    request,
    abort.signal,
    composerDrafts.read("new"),
    () => !interrupted(),
  );
  await settle();
  return { answer, form: show(), abort, show };
}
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
