import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentConnectionStatus } from "./agents";
const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  publish: vi.fn(),
  effect: undefined as (() => void) | undefined,
  deps: undefined as readonly unknown[] | undefined,
  ref: undefined as { current: unknown } | undefined,
  value: null as unknown,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: h.listen }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: () => [
    h.value,
    (next: unknown) => {
      h.value = next;
      h.publish(next);
    },
  ],
  useRef: (initial: unknown) => (h.ref ??= { current: initial }),
  useEffect: (
    run: () => (() => void) | undefined,
    deps: readonly unknown[],
  ) => {
    if (h.deps && deps.every((value, i) => Object.is(h.deps?.[i], value)))
      return;
    h.effect?.();
    h.deps = deps;
    h.effect = run();
  },
}));
import { useConnectionAccount } from "./connection_account";
const status = (
  account: AgentConnectionStatus["account"] = {
    kind: "account",
    email: "user@example.test",
  },
  state = "ready",
): AgentConnectionStatus => ({
  agentId: "fixture",
  cwd: "/work",
  connectionId: "prepared",
  purpose: "preparation",
  state,
  account,
  authMethods: [],
  agentName: null,
  agentVersion: null,
});
let emit: (value: AgentConnectionStatus) => void;
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
beforeEach(() => {
  h.value = null;
  h.deps = undefined;
  h.ref = undefined;
  h.invoke.mockReset();
  h.listen.mockReset();
  h.publish.mockClear();
  h.listen.mockImplementation(async (_name, callback) => {
    emit = (value) => callback({ payload: value });
    return vi.fn();
  });
});
afterEach(() => {
  h.effect?.();
  h.effect = undefined;
});
it("a stale initial snapshot cannot revive a closed account or erase its replacement report", async () => {
  let snapshot!: (value: AgentConnectionStatus[]) => void;
  h.invoke.mockReturnValue(
    new Promise((resolve) => {
      snapshot = resolve;
    }),
  );
  useConnectionAccount("fixture", "/work");
  await settle();
  emit(status(undefined, "closed"));
  snapshot([status()]);
  await settle();
  expect(h.publish.mock.calls.at(-1)?.[0].account).toBeNull();
  emit({ ...status({ kind: "none" }), connectionId: "replacement" });
  await settle();
  expect(h.publish.mock.calls.at(-1)?.[0].account).toEqual({ kind: "none" });
  emit(status(undefined, "closed"));
  await settle();
  expect(h.publish.mock.calls.at(-1)?.[0].account).toEqual({ kind: "none" });
});
it("leaving a target suppresses a late account snapshot", async () => {
  let snapshot!: (value: AgentConnectionStatus[]) => void;
  h.invoke.mockReturnValue(
    new Promise((resolve) => {
      snapshot = resolve;
    }),
  );
  useConnectionAccount("fixture", "/work");
  await settle();
  h.effect?.();
  h.effect = undefined;
  snapshot([status()]);
  await settle();
  expect(h.publish).not.toHaveBeenCalled();
});
it("API services do not subscribe or query the Agent's unrelated subscription", () => {
  useConnectionAccount("fixture", "/work", "selected-api");
  expect(h.listen).not.toHaveBeenCalled();
  expect(h.invoke).not.toHaveBeenCalled();
});

it.each(["hidden", "API service", "other directory"])(
  "returning from %s waits for a fresh account before showing the original target",
  async (away) => {
    const original = status({ kind: "account", email: "old@example.test" });
    const replacement = status({ kind: "account", email: "new@example.test" });
    h.invoke.mockResolvedValueOnce([original]);
    const account = (cwd = "/work", source?: string, active = true) =>
      useConnectionAccount("fixture", cwd, source, active);
    expect(account()).toBeNull();
    await settle();
    expect(account()).toEqual(original.account);

    // A second location may still be reading when we go straight back.
    if (away === "other directory")
      h.invoke.mockReturnValueOnce(new Promise(() => {}));
    const absent =
      away === "hidden"
        ? account("/work", undefined, false)
        : away === "API service"
          ? account("/work", "selected-api")
          : account("/other");
    expect(absent).toBeNull();
    await settle();
    let finish!: (items: AgentConnectionStatus[]) => void;
    h.invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    expect(account()).toBeNull();
    await settle();
    expect(account()).toBeNull();
    finish([replacement]);
    await settle();
    expect(account()).toEqual(replacement.account);
  },
);
