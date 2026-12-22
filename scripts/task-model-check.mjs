// Check the selected local CLI in the runtime user's environment. Keep only
// the decision. This starts no thread or turn, and never requests credentials.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { once } from "node:events";

export const restrictions = [
  ...[
    "apps",
    "plugins",
    "computer_use",
    "shell_tool",
    "unified_exec",
    "memories",
    "multi_agent_v2",
  ].flatMap((feature) => ["--disable", feature]),
  "-c",
  'model_provider="openai"',
  "-c",
  "project_doc_max_bytes=0",
  "-c",
  'web_search="disabled"',
];

export async function checkModel(ctx, dir) {
  const child = spawn(
    ctx.tools.codex,
    ["app-server", "--stdio", ...restrictions],
    { cwd: dir, stdio: ["pipe", "pipe", "ignore"] },
  );
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const responses = lines[Symbol.asyncIterator]();
  const exited = once(child, "close").catch(() => [-1]);
  let finish;
  const expired = new Promise((resolve) => {
    finish = resolve;
  });
  const timer = setTimeout(() => {
    finish([-1]);
    lines.close();
    child.stdin.end();
    child.stdout.destroy();
    child.unref();
  }, 15000);
  child.stdin.on("error", () => lines.close());
  const send = (method, params, id) =>
    child.stdin.write(JSON.stringify({ method, params, id }) + "\n");
  async function request(id, method, params = {}) {
    send(method, params, id);
    for (;;) {
      const { done, value } = await responses.next();
      assert.ok(!done && value.length <= 1024 * 1024);
      const message = JSON.parse(value);
      if (message.id !== id) continue;
      assert.ok(!message.error && message.result);
      return message.result;
    }
  }
  try {
    await request(1, "initialize", {
      clientInfo: { name: "farfold-check", version: "1" },
      capabilities: { experimentalApi: true },
    });
    send("initialized", {});
    const account = await request(2, "account/read", { refreshToken: false });
    assert.equal(account.account?.type, "chatgpt");
    const models = await request(3, "model/list", { includeHidden: true });
    const m = models.data.find((v) => v.model === ctx.model.name);
    assert.ok(
      m?.supportedReasoningEfforts.some(
        (r) => r.reasoningEffort === ctx.model.effort,
      ),
    );
    const limits = await request(4, "account/rateLimits/read");
    assert.ok(
      typeof limits.accountId === "string" &&
        limits.accountId &&
        limits.ordinaryUsageAllowed === true,
    );
    assert.equal(
      createHash("sha256").update(limits.accountId).digest("hex"),
      ctx.model.account,
    );
    const bucket = limits.rateLimitsByLimitId?.codex ?? limits.rateLimits;
    const valid = (w) =>
      Number.isFinite(w?.usedPercent) &&
      w.usedPercent >= 0 &&
      w.usedPercent < 100;
    assert.ok(
      valid(bucket.primary) && (!bucket.secondary || valid(bucket.secondary)),
    );
    child.stdin.end();
    const result = await Promise.race([exited, expired]);
    assert.equal(result[0], 0);
  } finally {
    clearTimeout(timer);
    lines.close();
    child.stdin.end();
    child.stdout.destroy();
    child.unref();
  }
}
