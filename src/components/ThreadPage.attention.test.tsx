import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import {
  freshThreadState,
  applyPermissionRequest,
} from "../runtime/session_projection";
import { STRINGS } from "../runtime/strings";
import { LIBRARY } from "../runtime/library_strings";
import { ThreadPage } from "./ThreadPage";

const state = freshThreadState("original", "a", "/work", "one");
vi.mock("../runtime/sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/sessions")>()),
  useThread: () => state,
}));
vi.mock("../runtime/collections", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/collections")>()),
  useCollections: () => ({ ready: true, groups: [], assignments: {} }),
}));
vi.mock("./ThreadView", () => ({
  ThreadView: ({ header }: { header: ReactNode }) => header,
}));

it("shows an unknown outcome in the heading until a live request needs a decision", () => {
  const heading = () =>
    renderToStaticMarkup(
      <ThreadPage
        viewKey={state.key}
        active
        agents={
          { cards: [] } as unknown as ComponentProps<
            typeof ThreadPage
          >["agents"]
        }
        onGoSettings={vi.fn()}
        onOpened={vi.fn()}
        onBack={vi.fn()}
        onNew={vi.fn()}
        navToggle={null}
      />,
    );
  state.historicalOutcomeUnknown = true;
  expect(heading()).toContain(STRINGS.thread.unknown);
  state.connectionOutcomeUnknown = true;
  expect(heading()).toContain(LIBRARY.attention);
  state.connectionOutcomeUnknown = false;
  state.browserReadRequestId = "web";
  expect(heading()).toContain(LIBRARY.attention);
  state.browserReadRequestId = null;
  expect(heading()).toContain(STRINGS.thread.unknown);
  applyPermissionRequest(state, {
    requestId: "ask",
    toolCall: { toolCallId: "one", title: "Review", kind: "execute" },
    options: [{ optionId: "once", name: "Allow", kind: "allow_once" }],
  });
  expect(heading()).toContain(LIBRARY.attention);
});
