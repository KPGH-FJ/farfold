import { vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { threads, type ThreadState } from "../runtime/sessions";

export function prepareBoundService(thread: ThreadState, route: string) {
  const fresh = route === "new";
  thread.identity = fresh ? "draft" : "established";
  thread.connectionId = "target";
  thread.service = { id: "X", model: "small", fingerprint: "original" };
  thread.serviceBinding = {
    revision: "chosen",
    source: "Confirmed",
    ...(route === "changed-policy" ? {} : { confirm: true }),
  };
  const choices = [
    { category: "model", type: "select", value: "small", id: "model" },
  ];
  thread.configCheck = { status: "ready", issues: [], current: { choices } };
  vi.spyOn(threads, "thread").mockImplementation((k) =>
    k === thread.key ? thread : undefined,
  );
  const path = {
    pathId: "AX",
    pathRevision: "policy",
    agentId: thread.agentId,
    instanceId: "my-program",
    model: "small",
    serviceId: "X",
    serviceRevision: "chosen",
    source: "Confirmed",
    access: "manual",
    paid: "deny",
    external: "ask",
    available: false,
    sourceVerified: true,
    sourceObservedAtMs: Date.now() - 100,
    sourceExpiresAtMs: Date.now() + 300000,
    paused: false,
  };
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), {
      visibilityState: "visible",
      hasFocus: () => true,
    }),
  );
  const commands: Record<string, unknown> = {
    compute_prepare: {
      kind: "prepared",
      confirm: {
        ...path,
        cwd: thread.cwd,
        permission: "external",
        manual: true,
      },
      reference: "once",
      agentId: thread.agentId,
      cwd: thread.cwd,
      service: { id: "X", model: "small", revision: "chosen" },
    },
    compute_resources: {
      revision: "r1",
      automatic: false,
      paths: [path],
      scopes: [],
    },
    credential_list: [
      {
        id: "X",
        label: "My service",
        revision: "chosen",
        models: ["small"],
        complete: true,
        deleting: false,
        endpoint: "https://service.example/v1",
      },
    ],
    compute_confirm_preparation: true,
  };
  vi.mocked(invoke).mockImplementation(
    async (command) => commands[command] as never,
  );
}
