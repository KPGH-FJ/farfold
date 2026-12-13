import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Run at the repository root with an existing browser and a fresh output directory.
// This fixture checks layout and trusted clicks only. It has no application bridge.
const [modulePath, executablePath, output, engine = "chromium"] =
  process.argv.slice(2);
assert.ok(
  modulePath && executablePath && output,
  "Missing browser or output path",
);
assert.ok(["chromium", "webkit"].includes(engine));
const playwright = await import(pathToFileURL(resolve(modulePath)).href);
await mkdir(output, { mode: 0o700 });

const entry = await readFile("src/main.tsx", "utf8");
const styles = [
  "thread-usage.css",
  "conversation-redesign.css",
  ...Array.from(
    entry.matchAll(/^import ["']\.\/(.+\.css)["'];/gm),
    (m) => m[1],
  ),
];
assert.ok(styles.includes("desktop-workbench.css"));
const css = await Promise.all(
  styles.map((path) => readFile(`src/${path}`, "utf8")),
);

const text = [
  "Q".repeat(80),
  ...Array.from(
    { length: 42 },
    (_, i) => `第${i + 1}节 ${"内容样本".repeat(10)}`,
  ),
  "末尾验证",
].join("\n");
const queued = (n) => `
  <li class="queued"><span class="q-tag">${n}</span>
    <details class="queue-message-preview" open>
      <summary>待发 ${n}</summary><div class="queue-message-full">${n === 1 ? "Earlier " : ""}${text}</div>
    </details>
    <button class="btn btn-text">编辑待发消息</button><button class="q-x">×</button>
  </li>`;

// Match ThreadView, ThreadApproval and Composer nesting, including their siblings.
const fixture = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<style>${css.join("\n")}</style>
<body><div class="app product-app"><div class="body-row">
  <aside class="product-sidebar"></aside>
  <div class="workspace-route"><main class="main workspace-thread">
    <div class="thread-body conversation-workspace"><div class="thread-main">
      <header class="workspace-topbar thread-topbar">示例对话</header>
      <div class="transcript"><div class="col">
        ${"<p>已有对话</p>".repeat(48)}
        <div class="workspace-requests" tabindex="-1"><div tabindex="0">
          <div class="approval">
            <div class="tag"><i></i>需要审批</div>
            <div class="ap-title">查看示例文件</div>
            <div class="ap-sub">读取文件</div>
            <p class="ap-sub">Agent 未提供本次操作的输入详情</p>
            <div class="ap-actions">
              <button class="btn btn-primary"><span>批准</span><small class="permission-option-detail">Allow once</small><span class="kbd">⌘↵</span></button>
              <button class="btn btn-text"><span>拒绝</span><small class="permission-option-detail">Reject</small><span class="kbd">⌘⌫</span></button>
            </div>
          </div>
        </div></div>
      </div></div>
      <div class="workspace-request-alert" role="status"><span>1 项需要你回应</span><button>查看</button></div>
      <div class="composer-wrap">
        <button class="workspace-latest">回到最新</button>
        <div class="composer">
          <p class="queue-summary">已排队 2 条</p>
          <ol class="queue-items">${queued(1)}${queued(2)}</ol>
          <div class="auth-note" style="margin-top:-4px"><span>将在当前步骤间隙发出</span></div>
          <div class="composer-box">
            <textarea class="c-input">Draft ${text}</textarea>
            <div class="c-row">
              <div class="c-tools">
                <button class="icon-btn">＋</button>
                <button class="workspace-control">
                  <span class="workspace-agent-label"><i class="agent-logo"></i>Synthetic protocol</span>
                  <span class="workspace-control-divider"></span>默认模型 ﹀
                </button>
                <button class="workspace-control">权限 · Synthetic regular ﹀</button>
                <button class="icon-btn">⌘</button>
              </div>
              <div class="c-actions">
                <button class="c-stop"><i></i><span>停止</span></button>
                <button class="c-send c-send-queued"><svg width="19" height="19"></svg><span>待发</span></button>
              </div>
            </div>
          </div>
          <div class="composer-footer">
            <button class="workspace-control thread-usage-control"><span class="usage-trigger">用量</span></button>
            <span class="c-hint">排队</span>
          </div>
        </div>
      </div>
    </div></div>
  </main></div>
</div></div></body></html>`;

async function measure(page, viewport) {
  await page.setContent(fixture);
  if (viewport.width < 760) {
    await page.locator(".product-sidebar").evaluate((el) => el.remove());
  }
  await page.evaluate(() => {
    const area = document.querySelector(".c-input");
    area.style.height = Math.min(area.scrollHeight, 160) + "px";
    // useTranscriptReadingPosition hides the jump button when near the end.
    const transcript = document.querySelector(".transcript");
    transcript.addEventListener("scroll", () => {
      const { scrollHeight, scrollTop, clientHeight } = transcript;
      if (clientHeight && scrollHeight - scrollTop - clientHeight < 60) {
        document.querySelector(".workspace-latest")?.remove();
      }
    });
    document.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button || !event.isTrusted) return;
      button.dataset.clicked = "yes";
      if (button.closest(".workspace-request-alert")) {
        const requests = document.querySelector(".workspace-requests");
        requests.scrollIntoView({ block: "end" });
        requests.focus({ preventScroll: true });
      }
    });
  });
  const report = { viewport, failures: [] };
  // Locator.click scrolls clipped targets into view, masking this regression.
  async function check(selector, click = false) {
    const element = page.locator(selector);
    const info = await element.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const x = left + width / 2;
      const y = top + height / 2;
      const visible =
        width > 0 &&
        height > 0 &&
        left >= 0 &&
        top >= 0 &&
        left + width <= innerWidth &&
        top + height <= innerHeight &&
        [top + 1, y, top + height - 1].every((at) =>
          el.contains(document.elementFromPoint(x, at)),
        );
      return { left, top, width, height, x, y, visible };
    });
    report[selector] = info;
    if (click && info.visible) {
      await page.mouse.click(info.x, info.y);
      info.clicked = (await element.getAttribute("data-clicked")) === "yes";
    }
    if (!info.visible || (click && !info.clicked))
      report.failures.push(selector);
  }
  await check(".workspace-request-alert button", true);
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
  report.transcriptHeight = await page
    .locator(".transcript")
    .evaluate((el) => el.clientHeight);
  await page.screenshot({ path: resolve(output, `${viewport.width}.png`) });
  if (viewport.width >= 900) {
    await check(".approval .tag");
    await check(".ap-title");
    await check("div.ap-sub");
    await check("p.ap-sub");
  }
  await check(".ap-actions .btn-primary", true);
  await check(".ap-actions .btn-text", true);
  await check(".c-stop", true);
  // Releasing the request must not collapse the conversation to less than one line.
  report.after = await page.evaluate(() => {
    document.querySelector(".workspace-request-alert").remove();
    document.querySelector(".workspace-requests").remove();
    return document.querySelector(".transcript").clientHeight;
  });
  if (report.after < 48) report.failures.push("transcript after release");
  return report;
}

const browser = await playwright[engine].launch({
  executablePath,
  headless: true,
});
const results = [];
try {
  for (const [width, height] of [
    [900, 620],
    [1280, 820],
    [600, 413],
  ]) {
    const viewport = { width, height };
    const page = await browser.newPage({
      viewport,
      offline: true,
      serviceWorkers: "block",
    });
    await page.route("**/*", (route) => route.abort());
    results.push(await measure(page, viewport));
    await page.close();
  }
} finally {
  await browser.close();
}
const json = JSON.stringify(results, null, 2);
await writeFile(resolve(output, "results.json"), json + "\n", { flag: "wx" });
console.log(json);
for (const { viewport, failures } of results) {
  assert.deepEqual(
    failures,
    [],
    `Clipped or unclickable at ${viewport.width}px`,
  );
}
