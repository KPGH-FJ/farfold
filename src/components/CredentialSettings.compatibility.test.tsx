import { beforeEach, expect, it, vi } from "vitest";
import { Children, type ReactNode } from "react";
import {
  byComponent,
  child,
  elements,
  flush,
  h,
  render,
  settle,
} from "./CredentialSettings.test-harness";
import { CredentialSettings } from "./CredentialSettings";
import type { AgentCardModel } from "../runtime/agents";
import { threads } from "../runtime/sessions";
import {
  getServiceCapabilities,
  type Credential,
  type ServiceCapability,
} from "../runtime/credentials";
import { API_EDITOR_STRINGS as E } from "../runtime/api_editor_strings";
import { STRINGS } from "../runtime/strings";

const capability = vi.mocked(getServiceCapabilities);
const format = "chat-completions";
const saved: Credential = {
  id: "service",
  label: "Saved service",
  provider: "other",
  endpoint: "https://service.example/v1",
  apiType: format,
  models: ["model"],
  revision: "revision",
  complete: true,
  deleting: false,
  grants: [],
};
function card(id: string, status: AgentCardModel["status"] = "installed") {
  return { id, name: id, status } as AgentCardModel;
}
function formats(...apiTypes: string[]): ServiceCapability {
  return {
    apiTypes,
    validatedApiTypes: [],
    selectionScope: "connection",
    unavailableReason: null,
  };
}
function library(cards: AgentCardModel[], active = true) {
  const view = render("root", () => CredentialSettings({ cards, active }));
  flush();
  return view;
}
function agents(view: ReturnType<typeof library>, id = saved.id) {
  const row = view.find((node) => node.type === "article" && node.key === id);
  expect(row).toBeDefined();
  return elements(row)
    .filter((node) => node.props.className === "api-compatible-agent")
    .map((node) => node.key);
}
beforeEach(() => {
  h.slots.clear();
  h.effects.clear();
  h.pending.length = 0;
  h.items = [saved];
  h.save.mockReset();
  h.test.mockReset();
  h.fetchModels.mockReset();
  capability.mockReset();
  vi.stubGlobal("window", new EventTarget());
});

it("lists new-conversation choices, preserving ordinary support and address rules", async () => {
  const cards = [card("ordinary"), card("new-only"), card("restricted")];
  h.items.push(
    { ...saved, id: "responses", apiType: "responses" },
    { ...saved, id: "messages", apiType: "messages" },
    {
      ...saved,
      id: "wrong-address",
      apiType: "messages",
      endpoint: "https://service.example",
    },
  );
  capability.mockImplementation(async (id, forNewConversation) => {
    if (id === "ordinary") return formats(format);
    if (id === "new-only")
      return forNewConversation ? formats(format, "responses") : formats();
    return {
      ...formats("messages"),
      endpointRules: [
        {
          apiType: "messages",
          requiredPathSuffix: "/v1",
          allowedExactEndpoints: [],
        },
      ],
    };
  });
  library(cards);
  await settle();
  const view = library(cards);
  expect(agents(view)).toEqual(["ordinary", "new-only"]);
  expect(agents(view, "responses")).toEqual(["new-only"]);
  expect(agents(view, "messages")).toEqual(["restricted"]);
  expect(agents(view, "wrong-address")).toEqual([]);
  expect(capability.mock.calls).toEqual(cards.map(({ id }) => [id, true]));
  const summary = view.find(
    (node) => node.props.className === "api-compatibility",
  );
  expect(
    elements(summary).flatMap((node) =>
      Children.toArray(node.props.children as ReactNode),
    ),
  ).toContain("新对话中支持此服务的 Agent");
  expect(h.save).not.toHaveBeenCalled();
  expect(h.test).not.toHaveBeenCalled();
  expect(h.fetchModels).not.toHaveBeenCalled();
});

it("does not advertise services a new conversation cannot select", async () => {
  const cards = [card("ordinary")];
  capability.mockResolvedValue(formats(format));
  h.items.push(
    { ...saved, id: "deleting", deleting: true },
    { ...saved, id: "missing-revision", revision: "" },
    { ...saved, id: "no-model", models: [] },
    { ...saved, id: "incomplete", complete: false },
    { ...saved, id: "login", purpose: "authentication" },
  );
  library(cards);
  await settle();
  const view = library(cards);
  expect(agents(view)).toEqual(["ordinary"]);
  for (const id of [
    "deleting",
    "missing-revision",
    "no-model",
    "incomplete",
    "login",
  ])
    expect(agents(view, id)).toEqual([]);
});

it("rechecks a retained library on entry without following connection status changes", async () => {
  const cards = [card("agent")];
  let finish!: (value: ServiceCapability) => void;
  capability
    .mockResolvedValueOnce(formats(format))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(formats());
  library(cards);
  await settle();
  expect(agents(library([card("agent", "connected")]))).toEqual(["agent"]);
  expect(capability).toHaveBeenCalledTimes(1);
  library(cards, false);
  expect(agents(library(cards))).toEqual([]);
  library(cards, false);
  library(cards);
  await settle();
  expect(capability).toHaveBeenCalledTimes(3);
  finish(formats(format));
  await settle();
  const view = library(cards);
  expect(agents(view)).toEqual([]);
  expect(
    view.some(
      (node) => node.props.children === STRINGS.credentials.noCompatible,
    ),
  ).toBe(true);
});

it("hides a previous program's choices while checking a new selection with the same name", async () => {
  const before = [{ ...card("agent"), programPath: "/first" }];
  const after = [{ ...card("agent"), programPath: "/second" }];
  capability
    .mockResolvedValueOnce(formats(format))
    .mockResolvedValueOnce(formats());
  library(before);
  await settle();
  expect(agents(library(before))).toEqual(["agent"]);
  expect(agents(library(after))).toEqual([]);
  await settle();
  expect(agents(library(after))).toEqual([]);
  expect(capability).toHaveBeenCalledTimes(2);
});

it("refreshes the open library after a pending SDK choice succeeds on the same program", async () => {
  const cards = [{ ...card("same-program"), programPath: "/programs/node" }];
  const id = cards[0].id;
  let confirm!: (changed: boolean) => void;
  const change = threads.changeDraftRoute(
    id,
    () => new Promise<boolean>((resolve) => (confirm = resolve)),
  );
  capability
    .mockResolvedValueOnce(formats())
    .mockResolvedValue(formats(format));
  await settle();
  library(cards);
  await settle();
  expect(agents(library(cards))).toEqual([]);
  expect(capability).toHaveBeenCalledExactlyOnceWith(id, true);

  confirm(true);
  await change;
  library(cards);
  await settle();
  expect(agents(library(cards))).toEqual([id]);
  expect(capability).toHaveBeenCalledTimes(2);

  await threads.changeDraftRoute(id, async () => false);
  await expect(
    threads.changeDraftRoute(id, async () => {
      throw new Error("selection rejected");
    }),
  ).rejects.toThrow("selection rejected");
  await threads.changeDraftRoute("another-program", async () => true);
  expect(agents(library(cards))).toEqual([id]);
  expect(capability).toHaveBeenCalledTimes(2);
  expect(h.save).not.toHaveBeenCalled();
  expect(h.test).not.toHaveBeenCalled();
  expect(h.fetchModels).not.toHaveBeenCalled();
});

it("ignores a stale capability result after the SDK choice is reversed on the same path", async () => {
  const cards = [{ ...card("same-path"), programPath: "/programs/node" }];
  let finish!: (value: ServiceCapability) => void;
  capability
    .mockImplementationOnce(
      () => new Promise<ServiceCapability>((resolve) => (finish = resolve)),
    )
    .mockResolvedValueOnce(formats());
  library(cards);
  await settle();
  await threads.changeDraftRoute(cards[0].id, async () => true);
  library(cards);
  await settle();
  finish(formats(format));
  await settle();
  const view = library(cards);
  expect(agents(view)).toEqual([]);
  expect(
    view.some(
      (node) => node.props.children === STRINGS.credentials.noCompatible,
    ),
  ).toBe(true);
  expect(capability).toHaveBeenCalledTimes(2);
});

it("keeps the selected-service editor on its ordinary capability query", async () => {
  capability.mockImplementation(async (_, fresh) =>
    fresh ? formats(format) : formats(),
  );
  const editor = () => {
    const view = render("root", () =>
      CredentialSettings({
        cards: [card("new-only")],
        editService: {
          id: saved.id,
          revision: saved.revision,
          agentId: "new-only",
        },
        onReturn: vi.fn(),
      }),
    );
    return child("selected", byComponent(view, "SelectedServiceEditor"));
  };
  editor();
  flush();
  await settle();
  expect(
    editor().some((node) => node.props.children === E.selectedUnavailable),
  ).toBe(true);
  expect(capability).toHaveBeenCalledExactlyOnceWith("new-only");
});

it("checks only registered programs visible to new conversations", async () => {
  const cards = [
    card("connected", "connected"),
    card("available"),
    card("discovered", "discovered"),
    card("absent", "none"),
    { ...card("retired"), firstBatchVisible: false },
  ];
  capability.mockResolvedValue(formats(format));
  library(cards);
  await settle();
  expect(agents(library(cards))).toEqual(["connected", "available"]);
  expect(capability.mock.calls).toEqual([
    ["connected", true],
    ["available", true],
  ]);
});

it("shows partial compatibility without hiding a known match or implying every lookup succeeded", async () => {
  const cards = [card("ready"), card("unconfirmed")];
  capability
    .mockResolvedValueOnce(formats(format))
    .mockRejectedValueOnce(new Error("private"));
  library(cards);
  await settle();
  const view = library(cards);
  expect(agents(view)).toEqual(["ready"]);
  expect(
    view.some(
      (node) => node.props.children === "部分 Agent 的兼容信息暂不可用",
    ),
  ).toBe(true);
});
