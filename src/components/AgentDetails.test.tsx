import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { AgentDetails, declaredCapabilities } from "./AgentDetails";
import {
  customAgentCard,
  toAgentCard,
  type AgentCardModel,
  type AgentConnectionStatus,
  type AgentRow,
  type AgentsState,
  type CatalogEntry,
} from "../runtime/agents";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import { AGENT_DETAIL_STRINGS as D } from "../runtime/agent_detail_strings";
import { STRINGS } from "../runtime/strings";
import { ACCESS_STRINGS as A } from "../runtime/access_strings";
import { ERROR_STRINGS } from "../runtime/error_strings";

const base: AgentCardModel = {
  id: "a",
  name: "Agent A",
  description: "",
  status: "installed",
  version: "1.2.3",
  authMethods: [],
  discoveredPath: null,
  registryVersion: null,
  source: "registry",
  installable: true,
  registerable: false,
  custom: false,
  handshake: null,
};
const agents = { errors: {} } as unknown as AgentsState;
function html(card: AgentCardModel) {
  return renderToStaticMarkup(
    <AgentDetails
      card={card}
      agents={agents}
      active
      source="目录"
      onClose={() => {}}
      onPrepare={() => {}}
    />,
  );
}

it("reads only declared capability fields from the stored handshake", () => {
  const card: AgentCardModel = {
    ...base,
    handshake: {
      authMethods: [
        { id: "oauth", name: "账号登录", type: "agent" },
        { id: "key" },
      ],
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true, embeddedContext: true },
        auth: { logout: {} },
      },
    },
  };
  expect(declaredCapabilities(card)).toEqual({
    authMethods: [
      { id: "oauth", name: "账号登录", type: "agent" },
      { id: "key" },
    ],
    loadSession: true,
    prompt: { image: true, audio: false, embeddedContext: true },
    logout: true,
    known: true,
  });
  expect(declaredCapabilities(base)).toEqual({
    authMethods: [],
    loadSession: null,
    prompt: { image: false, audio: false, embeddedContext: false },
    logout: false,
    known: false,
  });
  // A handshake without loadSession is an explicit no, not unknown.
  expect(
    declaredCapabilities({ ...base, handshake: { agentCapabilities: {} } })
      .loadSession,
  ).toBe(false);
});

it("presents declared capabilities honestly without protocol internals", () => {
  const card: AgentCardModel = {
    ...base,
    status: "connected",
    handshake: {
      authMethods: [{ id: "oauth", name: "账号登录" }],
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true },
        auth: { logout: {} },
      },
    },
  };
  const markup = html(card);
  expect(markup).toContain(D.capabilities);
  expect(markup).toContain("账号登录");
  expect(markup).toContain(D.capabilityPromptImage);
  expect(markup).toContain(D.capabilityHistoryDeclared);
  // API capability stays honest while the live result is unread.
  expect(markup).toContain(D.capabilityApiUnknown);
  expect(markup).toContain(D.capabilityHonesty);
  // Internal mechanism names never reach the page.
  for (const forbidden of ["loadSession", "promptCapabilities", "handshake"])
    expect(markup).not.toContain(forbidden);
});

it("falls back to unknown wording when no declaration exists", () => {
  const markup = html(base);
  expect(markup).toContain(D.capabilityAuthUnknown);
  expect(markup).toContain(U.historyUnread);
  expect(markup).toContain("连接后读取消息类型");
  expect(markup).not.toContain(D.capabilityContentNone);
});

it("scopes a previous folder failure to its location without changing the ready action", () => {
  const markup = renderToStaticMarkup(
    <AgentDetails
      card={{ ...base, status: "connected" }}
      agents={{
        ...agents,
        errors: { a: ERROR_STRINGS.workDirectoryUnavailable },
        failedWorkDirectories: { a: "/previous-work" },
      }}
      canStart
      active
      source="目录"
      onClose={() => {}}
      onPrepare={() => {}}
    />,
  );
  expect(markup).toContain(D.previousDirectoryUnavailable);
  expect(markup).toContain("/previous-work");
  expect(markup).toContain(D.chooseDirectoryInConversation);
  expect(markup).toContain("开始新对话");
  expect(markup).not.toContain(ERROR_STRINGS.workDirectoryUnavailable);
});

it("avoids presenting an unselected local version as the active connection", () => {
  const candidate: AgentCardModel = {
    ...base,
    status: "discovered",
    source: null,
    registerable: true,
    discoveredPath: "/first",
    localScanComplete: true,
  };
  expect(html(candidate)).toContain(STRINGS.agents.localVersion(base.version!));
  expect(html(candidate)).not.toContain(
    STRINGS.agents.connectionVersion(base.version!),
  );
  candidate.discoveredAlternatives = [
    { agentId: base.id, path: "/second", version: "2" },
  ];
  expect(html(candidate)).toContain(A.chooseLocal);
  expect(html(candidate)).not.toContain(
    STRINGS.agents.localVersion(base.version!),
  );
  candidate.localScanComplete = false;
  expect(html(candidate)).not.toContain(A.chooseLocal);
  expect(html(candidate)).toContain(A.checkingLocal);
});

const selected: AgentRow = {
  id: base.id,
  name: base.name,
  source: "registry",
  command: "/programs/selected",
  args: [],
  env: [],
  version: "1.0.112",
  createdAt: 1,
  updatedAt: 2,
  handshake: { agentInfo: { name: "previous", version: "1.0.115" } },
};
const entry: CatalogEntry = {
  agentId: base.id,
  displayName: base.name,
  description: "",
  registryId: base.id,
  registered: selected,
  registryVersion: "1.0.130",
  installable: true,
  installLaunch: null,
  discovered: { agentId: base.id, path: "/other", version: "9.8.7" },
};
const ready: AgentConnectionStatus = {
  state: "ready",
  agentId: base.id,
  agentName: base.name,
  agentVersion: "1.0.129",
  cwd: "/sample",
  authMethods: [],
};

it("keeps a selected record distinct from historical and current reports", () => {
  for (const statuses of [
    [],
    [{ ...ready, state: "closed" }],
    [{ ...ready, state: "connecting" }],
    [{ ...ready, agentVersion: null }],
  ]) {
    for (const card of [
      toAgentCard(entry, statuses),
      customAgentCard({ ...selected, source: "custom" }, statuses),
    ]) {
      const view = html(card);
      expect(view).toContain("记录的版本 1.0.112");
      expect(view).not.toMatch(
        /接入版本|连接报告的版本|1\.0\.115|1\.0\.129|9\.8\.7/,
      );
    }
  }
  const unversioned = { ...entry, registered: { ...selected, version: null } };
  expect(html(toAgentCard(unversioned, []))).not.toContain("9.8.7");
});

it("only labels a consistent report from ready connections", () => {
  const worker = {
    ...ready,
    cwd: "/other",
    serviceContext: "sample",
    agentVersion: "1",
  };
  for (const statuses of [
    [ready, worker],
    [worker, ready],
    [ready, { ...worker, agentVersion: null }],
  ]) {
    const view = html(toAgentCard(entry, statuses));
    expect(view).not.toMatch(/接入版本|连接报告的版本/);
    expect(view).toContain("记录的版本 1.0.112");
  }
  for (const one of [ready, worker]) {
    const statuses = [
      one,
      { ...one, cwd: "/another" },
      { ...worker, state: "closed" },
    ];
    const card = toAgentCard(entry, statuses);
    expect(card.version).toBe(one.agentVersion);
    expect(html(card)).toContain("连接报告的版本 " + one.agentVersion);
  }
});

it("uses a new local version only from the selected path", () => {
  const local: CatalogEntry = {
    ...entry,
    registered: { ...selected, source: "discovered" },
    installLaunch: { kind: "binary", binary: "selected", args: [] },
  };
  const other = html(toAgentCard(local, []));
  expect(other).toContain("记录的版本 1.0.112");
  expect(other).not.toContain("9.8.7");
  const probe = {
    agentId: base.id,
    path: selected.command,
    version: "1.0.120",
  };
  const actual = toAgentCard({ ...local, discoveredAlternatives: [probe] }, []);
  expect(html(actual)).toContain(STRINGS.agents.localVersion(probe.version));
  expect(html(actual)).not.toMatch(/9\.8\.7|1\.0\.112/);
});
