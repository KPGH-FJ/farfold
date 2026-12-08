import { expect, it, vi } from "vitest";
import type { AuthActivitySnapshot } from "../runtime/auth_activity";

const hooks = vi.hoisted(() => ({
  ref: { current: null as unknown },
  effect: () => {},
}));
vi.mock("react", () => ({
  useRef: () => hooks.ref,
  useEffect: (effect: () => void) => {
    hooks.effect = effect;
  },
}));

import { useAuthCancelReturn } from "./useAuthCancelReturn";

const job = (phase: AuthActivitySnapshot["phase"]) =>
  ({
    attemptId: "original-auth",
    phase,
    confirmedProtocolCancel: phase === "cancelled" ? true : undefined,
  }) as AuthActivitySnapshot;

function render(
  value: AuthActivitySnapshot["phase"] | AuthActivitySnapshot,
  close: () => void,
  active = true,
  scope = "agent/directory/service",
) {
  const retain = useAuthCancelReturn(
    typeof value === "string" ? job(value) : value,
    active,
    scope,
    close,
  );
  hooks.effect();
  return retain;
}

it("returns once only after confirmation of the attempt started by this view", () => {
  hooks.ref = { current: null };
  const close = vi.fn();
  render("waiting", close)("original-auth");
  render("cancelling", close);
  expect(close).not.toHaveBeenCalled();
  render("cancelled", close);
  render("cancelled", close);
  expect(close).toHaveBeenCalledTimes(1);
});

it("keeps setup open until it receives confirmation for the original login", () => {
  hooks.ref = { current: null };
  const close = vi.fn();
  render("waiting", close)("original-auth");
  render("unknown", close);
  render({ ...job("cancelled"), confirmedProtocolCancel: undefined }, close);
  render({ ...job("cancelled"), attemptId: "another-auth" }, close);
  expect(close).not.toHaveBeenCalled();

  render("cancelled", close);
  expect(close).toHaveBeenCalledOnce();
});

it("leaves a reopened view of the same target alone when the old attempt ends", () => {
  hooks.ref = { current: null };
  const oldView = vi.fn();
  render("waiting", oldView)("original-auth");
  render("cancelling", oldView, false);

  hooks.ref = { current: null };
  const reopened = vi.fn();
  render("cancelling", reopened);
  render("cancelled", reopened);
  expect(oldView).not.toHaveBeenCalled();
  expect(reopened).not.toHaveBeenCalled();
});
