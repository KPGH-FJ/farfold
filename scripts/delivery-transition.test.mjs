import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

test("protected delivery regression exercises the versioned sender", () => {
  const suite = fileURLToPath(
    new URL("./delivery-transition/durable-merge.node.mjs", import.meta.url),
  );
  const child = spawnSync(process.execPath, ["--test", suite], {
    encoding: "utf8",
    timeout: 15_000,
  });
  expect(child.error).toBeUndefined();
  expect(child.status, child.stdout + child.stderr).toBe(0);
  expect(child.stdout).toContain("# fail 0");
});
