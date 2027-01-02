import assert from "node:assert/strict";
import { existsSync, realpathSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { markdownContentLines } from "./task-scenarios.mjs";

export const currentAcceptanceHeadings = {
  infrastructure: "共用基础设施",
  paths: "接入路径",
  official: "已承诺官方能力",
  differentiated: "差异化能力",
};
const heading = "## 现行产品验收";
const header = ["ID", "对象", "结果", "原因", "证据"];
const statuses = ["通过", "失败", "未测", "待补证", "受阻", "后置"];
const failureReasons = [
  "Farfold 实现缺陷",
  "外部协议实现缺陷",
  "新要求尚未实现",
];
const reasons = [
  "Farfold 实现缺陷",
  "外部能力缺失",
  "外部协议实现缺陷",
  "缺少验证条件",
  "已批准后置",
];
const evidenceRef =
  /^\[(controlled|protocol|desktop|installed|real-agent)\]\((evidence\/(?:[\w.-]+\/)*[\w.-]+)(#[\p{L}\p{N}_.-]+)?\)$/u;
const idSegment = "[a-z0-9]+(?:-[a-z0-9]+)*";
const idPatterns = {
  infrastructure: /^AC-INFRA-(?:0[1-9]|10)$/,
  paths: new RegExp(`^${idSegment}/${idSegment}$`),
  official: new RegExp(`^${idSegment}/${idSegment}/${idSegment}$`),
  differentiated: new RegExp(`^${idSegment}$`),
};
const passLevels = {
  infrastructure: ["desktop", "installed", "real-agent"],
  paths: ["real-agent"],
  official: ["installed", "real-agent"],
  differentiated: ["desktop", "installed", "real-agent"],
};
// See docs/specs/infra-journeys.md. A prepared Agent can be observed without a
// send. Dispatch, concurrent work, approval effects and stop need live work.
const infrastructureLevels = {
  "AC-INFRA-01": ["installed", "real-agent"],
  "AC-INFRA-02": ["installed", "real-agent"],
  "AC-INFRA-03": ["real-agent"],
  "AC-INFRA-04": passLevels.infrastructure,
  "AC-INFRA-05": ["real-agent"],
  "AC-INFRA-06": ["real-agent"],
  "AC-INFRA-07": ["real-agent"],
  "AC-INFRA-08": ["installed", "real-agent"],
  "AC-INFRA-09": passLevels.infrastructure,
  "AC-INFRA-10": passLevels.infrastructure,
};
const digest = (value, length) =>
  typeof value === "string" && new RegExp(`^[a-f0-9]{${length}}$`).test(value);
const text = (value) => typeof value === "string" && Boolean(value.trim());
const timestamp = (value) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
  )
    return NaN;
  const date = new Date(value);
  const iso = value.includes(".") ? value : value.replace("Z", ".000Z");
  return Number.isFinite(+date) && date.toISOString() === iso ? +date : NaN;
};

function supportsProductPass({ axis, id }, level) {
  if (
    axis === "differentiated" &&
    ["compute-distribution", "automatic-routing"].includes(id)
  )
    return level === "real-agent";
  const levels =
    axis === "infrastructure" ? infrastructureLevels[id] : passLevels[axis];
  return levels?.includes(level) ?? false;
}

export function validProductScope(scope, agentId, accessPath) {
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) return false;
  const { axis, id } = scope;
  if (!(
    Object.keys(scope).length === 2 &&
    Object.hasOwn(scope, "axis") &&
    Object.hasOwn(scope, "id") &&
    typeof axis === "string" &&
    Object.hasOwn(idPatterns, axis) &&
    typeof id === "string" &&
    idPatterns[axis].test(id)
  ))
    return false;
  if (!["paths", "official"].includes(axis)) return true;
  const [scopeAgent, scopePath] = id.split("/");
  return (
    scopeAgent === agentId &&
    (accessPath === undefined || scopePath === accessPath)
  );
}

function samplesMatch(samples, start, verified) {
  return (
    Array.isArray(samples) &&
    samples.some((item) => {
      const opened = timestamp(item?.startedAt);
      const finished = timestamp(item?.endedAt);
      return (
        item?.outcome === "passed" &&
        digest(item.rawReceiptSha256, 64) &&
        opened >= start &&
        opened <= finished &&
        finished === verified
      );
    })
  );
}

function desktopCandidate(candidate) {
  return (
    candidate?.identifier === "ai.farfold.desktop" &&
    text(candidate.environment) &&
    text(candidate.architecture) &&
    text(candidate.version) &&
    digest(candidate.commit, 40) &&
    digest(candidate.binarySha256, 64)
  );
}

function matchesInstallation(
  target,
  { platform, productCommit, app },
  { installerSha256 },
) {
  // Windows packages can change while the installed executable stays identical.
  const windows = platform === "windows-x64";
  if (
    windows
      ? !digest(installerSha256, 64)
      : !/^(darwin|macos)-(arm64|x64)$/.test(platform)
  )
    return false;
  const identity = `${platform}@${productCommit}/${app.binarySha256}`;
  const installer = windows ? "/" + installerSha256 : "";
  return target === `安装与重开 \`${identity}${installer}\``;
}

function productEvidence(scope, reference, { read, receiptFinish }, target) {
  const { level, path, fragment } = reference;
  if (!supportsProductPass(scope, level) || fragment || !path.endsWith(".json"))
    return null;
  let summary;
  try {
    summary = JSON.parse(read(path));
    if (level !== "desktop") {
      const verifiedAt = receiptFinish(
        summary,
        scope,
        level,
        read,
        (context, inputs) =>
          target === undefined || matchesInstallation(target, context, inputs),
      );
      return verifiedAt ? { ...reference, verifiedAt } : null;
    }
  } catch {
    return null;
  }
  if (summary?.outcome !== "passed") return null;
  const { candidate, samples, harnessEvaluation } = summary;
  const verification = harnessEvaluation?.verification;
  const start = timestamp(harnessEvaluation?.startedAt);
  const observed = timestamp(harnessEvaluation?.observedAt);
  const verified = timestamp(verification?.at);
  if (
    verification?.level !== level ||
    (summary.level !== undefined && summary.level !== level) ||
    !(start <= verified && verified <= observed) ||
    !desktopCandidate(candidate)
  )
    return null;

  const observedScope = verification.productScope;
  if (
    summary.scenario !== scope.id ||
    !samplesMatch(samples, start, verified)
  ) {
    return null;
  }
  return validProductScope(observedScope) &&
    observedScope.axis === scope.axis &&
    observedScope.id === scope.id
    ? { ...reference, verifiedAt: verification.at }
    : null;
}

const cells = (line) =>
  line
    .trim()
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());

function readEvidence(value, fileExists) {
  if (value === "—") return [];
  return value.split("、").map((entry) => {
    const parsed = evidenceRef.exec(entry.trim());
    assert.ok(parsed, "expected local evidence links with an evidence level");
    const [, level, location, fragment] = parsed;
    assert.ok(
      !location.split("/").some((segment) => [".", ".."].includes(segment)),
      "evidence must stay under docs/evidence",
    );
    const path = `docs/${location}`;
    assert.ok(fileExists(path), "current acceptance evidence file missing");
    return { level, path, ...(fragment ? { fragment } : {}) };
  });
}

function readAxis(axis, lines, agents, files) {
  const table = lines.filter((line) => line.trimStart().startsWith("|"));
  const [labels, separator, ...rows] = table;
  assert.ok(labels && separator, `current acceptance table missing: ${axis}`);
  assert.deepEqual(
    cells(labels),
    header,
    `invalid current acceptance header: ${axis}`,
  );
  assert.ok(
    cells(separator).length === header.length &&
      cells(separator).every((cell) => /^:?-{3,}:?$/.test(cell)),
    `invalid current acceptance separator: ${axis}`,
  );
  const seen = new Set();
  const items = rows.map((line) => {
    const columns = cells(line);
    assert.equal(
      columns.length,
      header.length,
      `invalid current acceptance row: ${axis}`,
    );
    const [id, subject, status, detail, source] = columns;
    assert.ok(
      idPatterns[axis].test(id) && subject,
      `invalid current acceptance subject: ${axis}`,
    );
    assert.ok(!seen.has(id), `duplicate current acceptance subject: ${axis}`);
    seen.add(id);
    if (["paths", "official"].includes(axis)) {
      assert.ok(
        agents.includes(id.split("/")[0]),
        "unknown catalog Agent in acceptance row",
      );
    }
    assert.ok(statuses.includes(status), "unknown current acceptance result");
    const reason = (status === "失败" ? failureReasons : reasons).find(
      (item) => detail === item || detail.startsWith(`${item}，`),
    );
    if (status === "通过") {
      assert.equal(detail, "—", "accepted case cannot have a blocker");
    } else if (status === "后置") {
      assert.equal(reason, "已批准后置", "deferral requires its own reason");
    } else if (["失败", "受阻", "待补证"].includes(status)) {
      const allowed =
        status === "失败"
          ? failureReasons
          : reasons.filter((item) => item !== "已批准后置");
      assert.ok(
        allowed.includes(reason),
        `docs/status.md ${id}（${status}）原因栏须先写「${allowed.join("」或「")}」，补充说明前用中文逗号分隔`,
      );
    } else {
      assert.ok(
        detail === "—" || reason === "缺少验证条件",
        "untested result carries only missing verification conditions",
      );
    }
    const evidence = readEvidence(source, files.exists);
    if (status === "通过") {
      // Each named build needs its own matching receipt. A cold-start sample
      // remains useful evidence of the baseline even when installation is open.
      const targets = id === "AC-INFRA-01" ? subject.split("、") : [undefined];
      const observed = new Map();
      const complete =
        targets.length <= evidence.length &&
        targets.length === new Set(targets).size &&
        targets.every((target) => {
          let found = false;
          for (const reference of evidence) {
            const match = productEvidence(
              { axis, id },
              reference,
              files,
              target,
            );
            if (match) {
              observed.set(reference, match);
              found = true;
            }
          }
          return found;
        });
      if (!complete) {
        return {
          id,
          subject,
          status: "待补证",
          reason: "缺少验证条件",
          detail: "缺少验证条件，没有与层级、对象及候选匹配的通过证据",
          evidence,
        };
      }
      return {
        id,
        subject,
        status,
        reason: null,
        detail,
        evidence: evidence.map(
          (reference) => observed.get(reference) ?? reference,
        ),
      };
    }
    if (["失败", "待补证"].includes(status)) {
      assert.ok(
        evidence.length,
        "failure or partial observation needs an evidence reference",
      );
    }
    return { id, subject, status, reason: reason ?? null, detail, evidence };
  });
  if (axis === "infrastructure") {
    assert.equal(items.length, 10, "expected all ten infrastructure scenarios");
  }
  return items;
}

export function readCurrentAcceptance(statusText, agents, files) {
  const lines = [...markdownContentLines(statusText)];
  const start = lines.indexOf(heading);
  assert.ok(
    start !== -1 && start === lines.lastIndexOf(heading),
    "current acceptance section missing or duplicated",
  );
  const end = lines.findIndex(
    (line, index) => index > start && /^#{1,2} /.test(line),
  );
  const section = lines.slice(start + 1, end === -1 ? undefined : end);
  const axes = Object.entries(currentAcceptanceHeadings).map(
    ([axis, title]) => {
      const marker = `### ${title}`;
      const begin = section.indexOf(marker);
      assert.ok(
        begin !== -1 && begin === section.lastIndexOf(marker),
        `current acceptance axis missing or duplicated: ${axis}`,
      );
      const end = section.findIndex(
        (line, index) => index > begin && /^### /.test(line),
      );
      return [
        axis,
        readAxis(
          axis,
          section.slice(begin + 1, end === -1 ? undefined : end),
          agents,
          files,
        ),
      ];
    },
  );
  const records = Object.fromEntries(axes);
  const pathIds = new Set(records.paths.map(({ id }) => id));
  for (const { id } of records.official) {
    assert.ok(
      pathIds.has(id.slice(0, id.lastIndexOf("/"))),
      "official capability needs an explicitly identified access path",
    );
  }
  return summarizeCurrentAcceptance(records);
}

export function summarizeCurrentAcceptance(records) {
  return Object.fromEntries(
    Object.entries(records).map(([axis, rows]) => [
      axis,
      {
        total: rows.length,
        results: Object.fromEntries(
          statuses.map((status) => [
            status,
            rows.filter((row) => row.status === status).length,
          ]),
        ),
        rows,
      },
    ]),
  );
}

export function currentEvidenceExists(rootDir, path) {
  const file = resolve(rootDir, path);
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  const resolvedPath = relative(realpathSync(rootDir), realpathSync(file));
  return resolvedPath === path.split("/").join(sep);
}
