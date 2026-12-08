import { expect, it } from "vitest";
import { conversationKey } from "./conversation_key";

it("keeps existing unambiguous keys for Unix and Windows work folders", () => {
  expect(conversationKey("registry:dirac", "/work", "existing")).toBe(
    "registry:dirac:/work:existing",
  );
  expect(conversationKey("local-agent", "C:\\work", "existing")).toBe(
    "local-agent:C:\\work:existing",
  );
});

it("keeps colon and escape-looking values in their original identity fields", () => {
  const agent = "registry:dirac";
  const keys = [
    conversationKey(agent, "/work:a", "b"),
    conversationKey(agent, "/work", "a:b"),
    conversationKey(agent, "/work%3Aa", "b:"),
    conversationKey(agent, "/work|a", "b:"),
    conversationKey(agent, "/work%7Ca", "b:"),
  ];
  expect(keys.slice(0, 2)).toEqual([
    "v2.registry%3Adirac|/work%3Aa|b",
    "v2.registry%3Adirac|/work|a%3Ab",
  ]);
  expect(new Set(keys).size).toBe(keys.length);
});
