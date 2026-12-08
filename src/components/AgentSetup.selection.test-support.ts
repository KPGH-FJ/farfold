import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import type { AgentCardModel } from "../runtime/agents";

export const selectionCard: AgentCardModel = {
  id: "selection-owner",
  name: "Example",
  description: "",
  status: "connected",
  version: null,
  authMethods: [],
  discoveredPath: null,
  registryVersion: null,
  source: null,
  installable: false,
  registerable: false,
  custom: true,
  handshake: null,
};

export type AgentSetupSelectionElement = ReactElement<Record<string, unknown>>;

export function collectAgentSetupSelectionNodes(tree: ReactNode) {
  const nodes: AgentSetupSelectionElement[] = [];
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      nodes.push(child);
      visit(child.props.children as ReactNode);
      const connection = child.props.connection as
        { apiContent?: ReactNode } | undefined;
      if (connection) visit(connection.apiContent);
    });
  visit(tree);
  return nodes;
}
