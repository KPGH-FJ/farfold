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

export function supportsProductPass(axis, level) {
  return passLevels[axis]?.includes(level) ?? false;
}

export function validProductScope(scope, agentId) {
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) return false;
  const { axis, id } = scope;
  return (
    Object.keys(scope).length === 2 &&
    Object.hasOwn(idPatterns, axis) &&
    typeof id === "string" &&
    idPatterns[axis].test(id) &&
    (!["paths", "official"].includes(axis) || id.split("/")[0] === agentId)
  );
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

function readAxis(axis, lines, agents, fileExists) {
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
    const reason = reasons.find(
      (item) => detail === item || detail.startsWith(`${item}，`),
    );
    if (status === "通过") {
      assert.equal(detail, "—", "accepted case cannot have a blocker");
    } else if (status === "后置") {
      assert.equal(reason, "已批准后置", "deferral requires its own reason");
    } else if (["失败", "受阻", "待补证"].includes(status)) {
      assert.ok(
        reason && reason !== "已批准后置",
        "unresolved result requires a reason",
      );
      if (status === "失败") {
        assert.ok(
          ["Farfold 实现缺陷", "外部协议实现缺陷"].includes(reason),
          "failure requires an observed defect",
        );
      }
    } else {
      assert.ok(
        detail === "—" || reason === "缺少验证条件",
        "untested result carries only missing verification conditions",
      );
    }
    const evidence = readEvidence(source, fileExists);
    if (status === "通过") {
      const sufficient = evidence.some(({ level }) =>
        supportsProductPass(axis, level),
      );
      assert.ok(
        sufficient,
        "recorded acceptance requires actual evidence at the applicable level",
      );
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

export function readCurrentAcceptance(statusText, agents, fileExists) {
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
          fileExists,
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
