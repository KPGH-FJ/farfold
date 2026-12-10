import { expect, it, vi } from "vitest";
import {
  agentId,
  button,
  deferred,
  login,
  settled,
} from "./AgentAuthSection.test-harness";
import { authenticationActivity } from "../runtime/authentication";
import { AUTH_ACTIVITY_STRINGS as A } from "../runtime/auth_strings";
import { STRINGS } from "../runtime/strings";

function startLogin(
  cwd: string,
  attemptId: string,
  reconnect = async () => {},
) {
  const activity = authenticationActivity(agentId);
  const response = deferred<void>();
  const cancel = vi.fn(async () => {});
  const end = vi.fn(async () => {});
  activity.begin({ agentId, cwd }, login, attemptId);
  const finished = activity.protocol({
    run: (unknown) => {
      unknown();
      return response.promise;
    },
    reconnect,
    cancel,
    end,
  });
  return { activity, response, cancel, end, finished };
}

it.each(["cancel", "end"] as const)(
  "keeps a previous login's %s control away from the replacement attempt",
  async (action) => {
    const original = startLogin("/original", "original-id");
    const label = action === "cancel" ? STRINGS.access.cancel : A.endConnection;
    const oldButton = button(await settled(), label);
    original.response.resolve();
    await original.finished;
    const current = startLogin("/replacement", "new-id");

    (oldButton.props.onClick as () => void)();
    expect(current[action]).not.toHaveBeenCalled();
    expect(current.activity.getSnapshot()).toMatchObject({
      attemptId: "new-id",
      phase: "unknown",
    });
    const newButton = button(
      await settled(undefined, { cwd: "/replacement" }),
      label,
    );
    (newButton.props.onClick as () => void)();
    expect(current[action]).toHaveBeenCalledOnce();
    current.response.resolve();
    await current.finished;
  },
);

it("keeps a late end-connection click away from the same login's successful account recheck", async () => {
  const recheck = deferred<void>();
  const current = startLogin("/original", "same-id", () => recheck.promise);
  const oldEnd = button(await settled(), A.endConnection);
  current.response.resolve();
  await vi.waitFor(() =>
    expect(current.activity.getSnapshot()?.phase).toBe("checking"),
  );
  (oldEnd.props.onClick as () => void)();
  expect(current.end).not.toHaveBeenCalled();
  expect(current.activity.getSnapshot()?.phase).toBe("checking");
  recheck.resolve();
  await current.finished;
  expect(current.activity.getSnapshot()).toMatchObject({
    phase: "completed",
    checked: true,
    operationConfirmed: true,
  });
});
