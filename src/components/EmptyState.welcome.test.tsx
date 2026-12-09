import { h, nodes, props, render } from "./EmptyState.selection.test-harness";
import { expect, it } from "vitest";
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
