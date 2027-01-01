import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  publicDeliveryReport,
  requiredAffectedCommands,
} from "./delivery-check.mjs";
import { createPreview } from "./delivery-preview.fixture.mjs";
import { classifyDeliveryPaths } from "./delivery-scope.mjs";

const root = "docs/evidence/2026-10-09-capability-hardening/";
const copy = root + "large-file-segments/copy-status-wire.json";
const notes = root + "large-file-segments/notes.md";
const release = "src-tauri/src/acp_client/first_release.rs";
const frontendOnly = {
  frontend: true,
  native: false,
  macNative: false,
  windowsNative: false,
  product: false,
  macProduct: false,
  windowsProduct: false,
  governance: false,
};

// Cover imported JSON, filesystem reads and names assembled by fixture helpers.
it.each([
  copy,
  "docs/agent-first-release.md",
  ...[
    "attachment-archive/backend/actual-wire.json",
    "attachment-archive/backend/canonical-wire.json",
    "claude-history/backend/actual-wire.json",
    "docx-compatibility/expectations.json",
    "docx-compatibility/03-sections.docx",
    "docx-feedback/fixtures/oracle.json",
    "docx-feedback/fixtures/repeated-locations.docx",
    "docx-fixtures/19-missing-image-part.docx",
    "docx-input/fixtures/oracle.json",
    "docx-input/fixtures/complete.docx",
    "docx/browser/authored-portrait.jpg",
    "docx/public-samples/provenance.json",
    "docx/public-samples/tiny-picture.docx",
    "history-search/backend/actual-wire.json",
    "history-search/backend/final-wire.json",
    "large-file-segments/text-block-wire.json",
    "mcp-add/backend/actual-wire.json",
    "mcp-http-add/backend/actual-wire.json",
    "mcp-management/backend/actual-wire.json",
    "mcp-management/backend/final-wire.json",
    "mcp-remove/backend/actual-wire.json",
    "project-file-selection/backend/actual-wire.json",
    "skill-management/backend/actual-wire.json",
    "skills-inventory/backend/actual-wire.json",
    "workbook-feedback/fixtures/oracle.json",
    "workbook-feedback/fixtures/positions-v2.xlsx",
    "workbook-range/fixtures/range-layout.xlsx",
    "worktree-preparation/backend/preparation-wire.json",
    "worktree-remove/cold-recovery-fix/actual-wire.json",
    "xlsx-input/fixtures/oracle.json",
    "xlsx-input/fixtures/01-values-scope.xlsx",
  ].map((file) => root + file),
])(
  "runs frontend checks without changing installation scope for %s",
  (path) => {
    expect(classifyDeliveryPaths([path])).toEqual(frontendOnly);
  },
);

it.each([
  release,
  "src-tauri/src/agent_catalog.rs",
  "src-tauri/tauri.conf.json",
  "src-tauri/native/browser_manual_activity.js",
  "src-tauri/native/browser_observation.js",
  "src-tauri/native/browser_operation.js",
])("also keeps both native suites and installations for %s", (path) => {
  expect(classifyDeliveryPaths([path])).toEqual({
    ...frontendOnly,
    native: true,
    macNative: true,
    windowsNative: true,
    product: true,
    macProduct: true,
    windowsProduct: true,
  });
});

it("keeps the native Mac scope in a mixed diff with a protocol sample", () => {
  const mac = "src-tauri/native/BrowserWorkspace.m";
  const expected = {
    ...frontendOnly,
    native: true,
    macNative: true,
    product: true,
    macProduct: true,
  };
  expect(classifyDeliveryPaths([mac])).toEqual(expected);
  expect(classifyDeliveryPaths([notes, copy, mac])).toEqual(expected);
});

it("leaves unrelated notes, sibling captures and lookalikes on the tooling path", () => {
  const scope = classifyDeliveryPaths([
    notes,
    "docs/evidence/notes.md",
    copy + ".bak",
    "archive/" + copy,
    root + "history-search/backend/unrelated.json",
  ]);
  expect(scope).toEqual({ ...frontendOnly, frontend: false });
  expect(requiredAffectedCommands(scope, "base", "head").at(-1)).toEqual([
    "corepack",
    "pnpm",
    "test",
    "scripts",
  ]);
});

it.each([
  { change: "delete", adds: [] },
  { change: "rename", adds: [notes] },
])("selects the reader on $change of its input", ({ adds }) => {
  const roots = [];
  try {
    const { remote, base } = createPreview(roots, { removes: [copy], adds });
    const cli = fileURLToPath(new URL("./delivery-check.mjs", import.meta.url));
    const scope = execFileSync(process.execPath, [cli, "scope", base], {
      cwd: remote,
      encoding: "utf8",
    });
    expect(JSON.parse(scope)).toEqual(frontendOnly);
  } finally {
    for (const dir of roots) rmSync(dir, { recursive: true, force: true });
  }
});

it("requires type checking, the complete tests and build even for a single protocol input", () => {
  const base = "1".repeat(40);
  const head = "2".repeat(40);
  const scope = classifyDeliveryPaths([copy]);
  const commands = requiredAffectedCommands(scope, base, head);
  const report = (list) =>
    publicDeliveryReport(
      {
        mode: "affected",
        base,
        head,
        inputsStable: true,
        results: list.map((command) => ({
          command,
          exitCode: 0,
          signal: null,
          error: null,
        })),
      },
      scope,
    );
  const lightweight = requiredAffectedCommands(
    classifyDeliveryPaths([notes]),
    base,
    head,
  );
  expect(() => report(lightweight)).toThrow("missing-delivery-command");
  expect(report(commands).results.map(({ command }) => command)).toEqual([
    ["git", "diff", "--check", base, head],
    ["corepack", "pnpm", "docs:check"],
    ["corepack", "pnpm", "typecheck"],
    ["corepack", "pnpm", "test"],
    ["corepack", "pnpm", "build"],
  ]);
  for (const omitted of commands.slice(2))
    expect(() => report(commands.filter((c) => c !== omitted))).toThrow(
      "missing-delivery-command",
    );
});
