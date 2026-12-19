import { h, nodes, props, render } from "./EmptyState.selection.test-harness";
import { expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { composerDrafts, newConversationChoice } from "../runtime/drafts";
import type { AgentCardModel } from "../runtime/agents";
import { observeAuthentication } from "../runtime/authentication";
import { ACCESS_STRINGS } from "../runtime/access_strings";

it("offers to prepare an installed Agent while there is no usable selection", () => {
  h.selections.clear();
  newConversationChoice.agentId = null;
  props.agents = [
    { id: "B", name: "Found", status: "discovered" },
    { id: "A", name: "Installed", status: "installed" },
    {
      id: "C",
      name: "Catalog",
      status: "none",
      installable: true,
    },
  ] as AgentCardModel[];
  const welcome = render().find(
    (node) => node.props.className === "workspace-welcome",
  );
  expect(welcome).toBeDefined();
  const buttons = nodes(welcome!.props.children as ReactNode).filter(
    (node) => node.props.className === "workspace-welcome-card",
  );
  expect(buttons).toHaveLength(3);
  (buttons[0]!.props.onClick as () => void)();
  expect(props.onGoSettings).toHaveBeenCalledExactlyOnceWith("A");
  expect(composerDrafts.read("new").text).toBe("Keep my draft");
  expect(h.open).not.toHaveBeenCalled();
});

it("skips onboarding once a prepared Agent can start a conversation", () => {
  props.agents = [
    {
      id: "C",
      name: "Codex",
      status: "discovered",
      source: "discovered",
    } as AgentCardModel,
    ...props.agents,
  ];
  expect(
    render().find((node) => node.props.className === "workspace-welcome"),
  ).toBeUndefined();
});

it("shows the known login requirement before offering to prepare a saved Agent", () => {
  props.agents = [props.agents[0]];
  observeAuthentication("A", "/work", "AUTH_REQUIRED");
  try {
    const welcome = render().find(
      (node) => node.props.className === "workspace-welcome",
    );
    expect(welcome).toBeDefined();
    const label = nodes(welcome!.props.children as ReactNode).find(
      (node) => node.type === "small",
    );
    expect(label?.props.children).toBe(ACCESS_STRINGS.needLogin);
    expect(h.open).not.toHaveBeenCalled();
  } finally {
    observeAuthentication("A", "/work");
  }
});

function welcomeContent() {
  const welcome = render().find(
    (node) => node.props.className === "workspace-welcome",
  );
  return nodes(welcome!.props.children as ReactNode);
}

it("explains a missing directory and retries from the draft without opening or sending", () => {
  props.agents = [];
  const rescan = vi.fn().mockResolvedValue(undefined);
  props.discovery = {
    loading: false,
    scanning: false,
    directoryRefresh: { status: "unavailable" },
    errors: {},
    loadError: null,
    rescan,
  };
  const content = welcomeContent();
  expect(
    content.find((node) => node.props.role === "status")?.props.children,
  ).toContain("未能加载官方目录");
  const retry = content.find((node) => node.props.children === "重新扫描");
  expect(retry?.type).toBe("button");
  (retry!.props.onClick as () => void)();
  expect(rescan).toHaveBeenCalledOnce();
  props.discovery.scanning = true;
  props.discovery.directoryRefresh = null;
  const pending = welcomeContent();
  expect(
    pending.find((node) => node.props.role === "status")?.props.children,
  ).toContain("正在查找");
  expect(
    pending.some(
      (node) =>
        node.type === "button" &&
        node.props.children === "重新扫描" &&
        !node.props.disabled,
    ),
  ).toBe(false);
  expect(props.onGoSettings).not.toHaveBeenCalled();
  expect(composerDrafts.read("new").text).toBe("Keep my draft");
  expect(h.open).not.toHaveBeenCalled();
  expect(props.onStarted).not.toHaveBeenCalled();
});

it("keeps a local choice available during a directory failure", () => {
  props.agents = [
    {
      id: "local",
      name: "Local",
      status: "discovered",
      registerable: true,
      discoveredPath: "/local/bin/agent",
    },
  ] as AgentCardModel[];
  props.discovery = {
    loading: false,
    scanning: false,
    directoryRefresh: { status: "unavailable" },
    errors: {},
    loadError: null,
    rescan: vi.fn(),
  };
  const content = welcomeContent();
  expect(
    content.find((node) => node.props.role === "status")?.props.children,
  ).toContain("仍可接入");
  const local = content.find(
    (node) => node.props.className === "workspace-welcome-card",
  );
  (local!.props.onClick as () => void)();
  expect(props.onGoSettings).toHaveBeenCalledExactlyOnceWith("local");
  expect(props.discovery.rescan).not.toHaveBeenCalled();
});

it("offers installation for an available catalog entry without claiming it is installed", () => {
  props.agents = [
    { id: "new", name: "Example", status: "none", installable: true },
  ] as AgentCardModel[];
  const content = welcomeContent();
  expect(
    content.find((node) => node.props.role === "status")?.props.children,
  ).toContain("安装");
  expect(content.some((node) => node.props.children === "重新扫描")).toBe(
    false,
  );
  expect(content.find((node) => node.type === "small")?.props.children).toBe(
    ACCESS_STRINGS.notAdded,
  );
  expect(h.open).not.toHaveBeenCalled();
});

it("distinguishes cached choices and scan errors from a fresh result", () => {
  props.agents = [
    { id: "new", name: "Example", status: "none", installable: true },
  ] as AgentCardModel[];
  props.discovery = {
    loading: false,
    scanning: false,
    directoryRefresh: { status: "cached", fetchedAt: 1 },
    errors: {},
    loadError: null,
    rescan: vi.fn(),
  };
  const hint = () =>
    welcomeContent().find((node) => node.props.role === "status")?.props
      .children;
  expect(hint()).toContain("上次保存");
  props.discovery.errors.__scan = "failed";
  expect(hint()).toContain("未能完成检查");
  props.discovery.errors = {};
  props.discovery.directoryRefresh = { status: "updated", fetchedAt: 2 };
  expect(hint()).toContain("安装");
  expect(props.discovery.rescan).not.toHaveBeenCalled();
  expect(h.open).not.toHaveBeenCalled();
});

it("prioritizes direct local programs before companion programs and installers while the directory is still loading", () => {
  props.agents = [
    ...["a", "b", "c"].map((id) => ({
      id,
      name: id,
      status: "discovered",
      registerable: false,
    })),
    {
      id: "local",
      name: "Existing",
      status: "discovered",
      registerable: true,
      discoveredPath: "/local",
      localScanComplete: true,
      installable: true,
    },
  ] as AgentCardModel[];
  props.discovery = {
    loading: false,
    scanning: true,
    directoryRefresh: null,
    errors: {},
    loadError: null,
    rescan: vi.fn(),
  };
  const content = welcomeContent();
  expect(
    content.find((node) => node.props.role === "status")?.props.children,
  ).toContain("Existing");
  const first = content.find(
    (node) => node.props.className === "workspace-welcome-card",
  )!;
  (first.props.onClick as () => void)();
  expect(props.onGoSettings).toHaveBeenCalledExactlyOnceWith("local");
  expect(h.open).not.toHaveBeenCalled();
  expect(composerDrafts.read("new").text).toBe("Keep my draft");
});

it("offers guidance instead of promising connection when a companion program has no installer", () => {
  props.agents = [
    {
      id: "companion",
      name: "Requires another component",
      status: "discovered",
      registerable: false,
      installable: false,
    },
  ] as AgentCardModel[];
  props.discovery = {
    loading: false,
    scanning: false,
    directoryRefresh: { status: "unavailable" },
    errors: {},
    loadError: null,
    rescan: vi.fn(),
  };
  const content = welcomeContent();
  expect(
    content.find((node) => node.props.role === "status")?.props.children,
  ).not.toContain("仍可接入");
  expect(content.find((node) => node.type === "strong")?.props.children).toBe(
    "查看接入方式",
  );
  expect(h.open).not.toHaveBeenCalled();
});

it("puts a usable installer before a companion that can only show instructions", () => {
  props.agents = [
    {
      id: "guide",
      name: "Guide",
      status: "discovered",
      registerable: false,
      installable: false,
    },
    { id: "available", name: "Available", status: "none", installable: true },
  ] as AgentCardModel[];
  const cards = welcomeContent().filter(
    (node) => node.props.className === "workspace-welcome-card",
  );
  expect(cards).toHaveLength(2);
  (cards[0].props.onClick as () => void)();
  expect(props.onGoSettings).toHaveBeenLastCalledWith("available");
  (cards[1].props.onClick as () => void)();
  expect(props.onGoSettings).toHaveBeenLastCalledWith("guide");
  expect(h.open).not.toHaveBeenCalled();
});

it("marks a discovered companion as requiring a separate install before connection", () => {
  props.agents = [
    {
      id: "cli",
      name: "Local",
      status: "discovered",
      registerable: false,
      installable: true,
    },
  ] as AgentCardModel[];
  const content = welcomeContent();
  expect(content.find((node) => node.type === "small")?.props.children).toBe(
    "还需安装接入组件",
  );
  expect(content.find((node) => node.type === "strong")?.props.children).toBe(
    "查看安装方式",
  );
  expect(h.open).not.toHaveBeenCalled();
});

it("names only the direct program when an offline scan also found a companion", () => {
  const companion: AgentCardModel = {
    id: "cli",
    name: "Companion",
    description: "",
    status: "discovered",
    registerable: false,
    installable: false,
    version: null,
    authMethods: [],
    discoveredPath: "/companion",
    registryVersion: null,
    source: null,
    custom: false,
    handshake: null,
  };
  props.agents = [
    companion,
    {
      ...companion,
      id: "direct",
      name: "Direct",
      registerable: true,
      discoveredPath: "/local",
      localScanComplete: true,
    },
  ];
  props.discovery = {
    loading: false,
    scanning: false,
    directoryRefresh: { status: "unavailable" },
    errors: {},
    loadError: null,
    rescan: vi.fn(),
  };
  const content = welcomeContent();
  expect(
    content.find((node) => node.props.role === "status")?.props.children,
  ).toContain("仍可接入本机的 Direct");
  expect(
    content
      .filter((node) => node.type === "strong")
      .map((node) => node.props.children),
  ).toEqual(["接入", "查看接入方式"]);
});
