import { expect, it, vi } from "vitest";
import {
  button,
  h,
  settled,
  type Element,
} from "./AgentAuthSection.test-harness";
import { beginAuthentication } from "../runtime/auth_actions";
import { AgentAccountExit } from "./AgentAuthManage";
import { STRINGS } from "../runtime/strings";
import { AUTH_ACTIVITY_STRINGS as S } from "../runtime/auth_strings";

const manage = async (logoutConnectionId?: string) =>
  settled(undefined, { logoutConnectionId });

const review = (nodes: Element[]) =>
  nodes.find((node) => node.type === AgentAccountExit);

const methods = {
  canLogout: true,
  executionReady: true,
  methods: [{ id: "browser", name: "Browser", kind: "agent" }],
};

it.each([STRINGS.agents.auth.logout, S.switchAccount])(
  "keeps the original preparation connection when reviewing %s",
  async (label) => {
    h.methods.mockResolvedValue(methods);
    const initial = await manage("original-preparation");
    (button(initial, label).props.onClick as () => void)();
    const original = review(await manage("original-preparation"))!;
    const replacement = await manage("replacement-preparation");
    (original.props.onConfirm as () => void)();
    expect(vi.mocked(beginAuthentication)).not.toHaveBeenCalled();
    expect(review(replacement)).toBeUndefined();
    (button(replacement, label).props.onClick as () => void)();
    const fresh = review(await manage("replacement-preparation"))!;
    (fresh.props.onConfirm as () => void)();
    expect(vi.mocked(beginAuthentication)).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        logout: true,
        expectedConnectionId: "replacement-preparation",
        switchAccount: label === S.switchAccount,
      }),
    );
  },
);

it("keeps both account exits unavailable until the current preparation is identified", async () => {
  h.methods.mockResolvedValue(methods);
  const nodes = await manage();
  expect(button(nodes, STRINGS.agents.auth.logout).props.disabled).toBe(true);
  expect(button(nodes, S.switchAccount).props.disabled).toBe(true);
  (button(nodes, STRINGS.agents.auth.logout).props.onClick as () => void)();
  expect(review(await manage())).toBeUndefined();
});
