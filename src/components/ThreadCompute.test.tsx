import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flush, h, render, settle } from "./CredentialSettings.test-harness";
import { listCredentials, type Credential } from "../runtime/credentials";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import type { ThreadState } from "../runtime/session_types";
import { promptProgress, useThreadServiceLabel } from "./useThreadServiceLabel";

const service = {
  id: "X",
  revision: "original",
  label: "Selected service",
  models: ["small"],
  fingerprint: "address",
  complete: true,
  deleting: false,
} as Credential;
const createThread = () =>
  ({
    key: "thread",
    identity: "established",
    connectionId: "active",
    service: { id: "X", model: "small", fingerprint: "address" },
    serviceContext: "launch-context",
    serviceBinding: { revision: "original" },
    submitting: true,
    promptSubmission: {
      blocks: [],
      connectionId: "active",
      dispatched: true,
      deliveryConfirmed: false,
    },
  }) as unknown as ThreadState;
const label = (thread: ThreadState) =>
  render("thread", () => <span>{useThreadServiceLabel(thread)}</span>)[0].props
    .children;
beforeEach(() => {
  h.slots.clear();
  h.effects.clear();
  h.pending = [];
  h.items = [service];
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => {
  for (const effects of h.effects.values())
    for (const effect of effects) effect?.cleanup?.();
  vi.unstubAllGlobals();
});
it.each([
  { revision: "rotated" },
  { fingerprint: "changed" },
  { models: ["different"] },
  { deleting: true },
  { complete: false },
])("never names a later service for a prior thread (%o)", async (change) => {
  const thread = createThread();
  expect(label(thread)).toBe(W.savedSource);
  flush();
  await settle();
  expect(label(thread)).toBe(service.label);
  h.items = [{ ...service, ...change, label: "Replacement" }];
  window.dispatchEvent(new Event("credentials-changed"));
  expect(label(thread)).toBe(W.savedSource);
  await settle();
  expect(label(thread)).toBe(STRINGS.service.unavailable);
});
it("ignores a late response from a different connection and an older refresh", async () => {
  const thread = createThread();
  let finish!: (items: Credential[]) => void;
  vi.mocked(listCredentials).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  label(thread);
  flush();
  thread.connectionId = "new";
  thread.serviceBinding = { revision: "next" };
  h.items = [{ ...service, revision: "next", label: "Next" }];
  expect(label(thread)).toBe(W.savedSource);
  flush();
  await settle();
  expect(label(thread)).toBe("Next");
  finish([service]);
  await settle();
  expect(label(thread)).toBe("Next");
  thread.serviceBinding = undefined;
  expect(label(thread)).toBe(W.savedSource);
});
it("distinguishes a local wait, withdrawal request, offer, acceptance and unknown result", () => {
  const thread = createThread();
  const S = STRINGS.compute;
  expect(promptProgress(thread)).toBe(S.preparing);
  thread.promptAdmission = { phase: "waiting", cancelling: false };
  expect(promptProgress(thread)).toBe(S.waiting);
  thread.promptAdmission.cancelling = true;
  expect(promptProgress(thread)).toBe(S.withdrawing);
  thread.promptAdmission.phase = "offered";
  thread.running = true;
  expect(promptProgress(thread)).toBe(S.confirming);
  thread.promptSubmission!.deliveryConfirmed = true;
  expect(promptProgress(thread)).toBe(S.processing);
  thread.connectionId = "replacement";
  expect(promptProgress(thread)).toBeNull();
  thread.connectionId = "active";
  thread.uncertainPrompt = [];
  expect(promptProgress(thread)).toBeNull();
});
