import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

test.each([
  "durable-merge.node.mjs",
  "cloud-publisher-issuer.node.mjs",
  "cloud-publisher-launcher.node.mjs",
])("protected delivery regression exercises %s", (file) => {
  const suite = fileURLToPath(
    new URL("./delivery-transition/" + file, import.meta.url),
  );
  const child = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=tap", suite],
    {
      encoding: "utf8",
      timeout: 15_000,
    },
  );
  expect(child.error).toBeUndefined();
  expect(child.status, child.stdout + child.stderr).toBe(0);
  expect(child.stdout).toContain("# fail 0");
});
