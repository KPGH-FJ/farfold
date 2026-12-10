import { afterEach, beforeEach, expect, it } from "vitest";
import {
  call,
  cleanupHarness,
  component,
  h,
  resetHarness,
} from "./App.test-harness";

beforeEach(resetHarness);
afterEach(cleanupHarness);

it("returns to an unsaved original only while its library action and loaded owner are current", () => {
  call("Sidebar", "onLibrary", { kind: "all" });
  const show = component("ConversationLibrary").onShowLoaded as (
    key: string,
    current: () => boolean,
  ) => void;
  show("test-A", () => false);
  expect(component("ConversationLibrary").active).toBe(true);
  show("test-A", () => true);
  expect(component("ThreadPage").navigationFocus).toMatchObject({
    key: "test-A",
  });
  call("Sidebar", "onNew");
  show("test-A", () => true);
  expect(component("Sidebar").active).toBe("start");
  expect(h.open).not.toHaveBeenCalled();
  expect(h.reconnect).not.toHaveBeenCalled();
});
