import { describe, expect, it, vi } from "vitest";
vi.mock("./worktrees", () => ({
  worktrees: {
    snapshot: () => {
      throw Error("not needed");
    },
  },
}));
import {
  findArchivedWorkLocation,
  findWorkLocationGuidance,
} from "./archived_work_location";
import type { WorktreeArchive } from "./worktree_types";
import { ARCHIVED_WORK_LOCATION } from "./archived_work_location_strings";
const archive: WorktreeArchive = Object.freeze({
  id: "archive",
  revision: 1,
  originalPath: "/controlled/project",
  retainedPath: "/controlled/saved",
  repositoryRoot: "/controlled/repo",
  branch: null,
  headOid: "a".repeat(40),
  ownership: "created",
  availability: "unknown",
});
const state = { ready: true, loading: false, error: null, archives: [archive] };
describe("archived location association", () => {
  it.each([
    "/controlled/project",
    "/controlled/project/a",
    "/controlled/project/中文/a",
  ])("matches complete components only: %s", (cwd) => {
    expect(findArchivedWorkLocation(state, cwd)).toBe(archive);
  });
  it.each([
    null,
    "",
    "/controlled/project-other",
    "/controlled/projects/a",
    "/controlled",
    "/controlled/saved",
    "/ordinary/missing",
    "controlled/project",
    "/controlled/project/..",
    "/controlled/project/./a",
    "/controlled//project",
    "/controlled/project/",
    "/controlled/project\0/a",
    "/controlled/project\\a",
    "/Controlled/project",
  ])("does not guess normalized or unrelated ownership: %s", (cwd) => {
    expect(findArchivedWorkLocation(state, cwd)).toBeNull();
  });
  it.each([{ ready: false }, { loading: true }, { error: "read failed" }])(
    "rejects stale or unavailable catalogues %o",
    (change) => {
      expect(
        findArchivedWorkLocation({ ...state, ...change }, archive.originalPath),
      ).toBeNull();
    },
  );
  it.each(["unknown", "missing", "changed", "verified"] as const)(
    "records %s availability without claiming current filesystem presence",
    (availability) => {
      const record = { ...archive, availability };
      expect(
        findArchivedWorkLocation(
          { ...state, archives: [record] },
          archive.originalPath,
        ),
      ).toBe(record);
    },
  );
  it("rejects overlapping archive records rather than choosing an arbitrary destination", () => {
    expect(
      findArchivedWorkLocation(
        {
          ...state,
          archives: [
            archive,
            { ...archive, id: "other", originalPath: "/controlled/project/a" },
          ],
        },
        "/controlled/project/a",
      ),
    ).toBeNull();
  });
  it("withdraws after restore removes the record", () => {
    expect(
      findArchivedWorkLocation(
        { ...state, archives: [] },
        archive.originalPath,
      ),
    ).toBeNull();
  });
  it("keeps the shared copy free of internal terminology", () => {
    for (const value of Object.values(ARCHIVED_WORK_LOCATION))
      expect(value).not.toMatch(
        /runtime|host|acp|原生|绑定|代次|投影|占用|working copy|session|turn|构建|引用|对账|沉降|上游|sidecar|adapter|json|握手|envelope/i,
      );
  });
});

const recoveries = [
  { id: "one", originalPath: archive.originalPath },
  { id: "two", originalPath: archive.originalPath },
] as import("./worktree_types").WorktreeRecovery[];
describe("Windows work location catalogue", () => {
  const originalPath = "\\\\?\\C:\\工作 目录\\Project";
  const record = { ...archive, originalPath };
  const catalogue = { ...state, archives: [record] };
  it.each([
    originalPath,
    "C:\\工作 目录\\Project",
    "C:/工作 目录/Project/输出",
    "c:\\工作 目录\\Project\\nested",
    originalPath + "\\nested",
  ])("recognizes an archived folder or descendant at %s", (cwd) => {
    expect(findArchivedWorkLocation(catalogue, cwd)).toBe(record);
    expect(findWorkLocationGuidance(catalogue, cwd)?.source).toBe(record);
  });
  it.each([
    "D:\\工作 目录\\Project",
    "C:\\工作 目录\\project",
    "C:\\工作 目录\\Project-other",
    "/C:/工作 目录/Project",
    "C:工作 目录\\Project",
    "\\\\server\\share\\工作 目录\\Project",
    "\\\\?\\UNC\\server\\share\\工作 目录\\Project",
    "\\\\.\\C:\\工作 目录\\Project",
    "\\\\?\\C:\\工作 目录/Project",
    originalPath + "\\",
    originalPath + "\\..\\other",
    originalPath + "\\.\\nested",
    originalPath + "\\\\nested",
    originalPath + "\\bad\0name",
    originalPath + "\\bad\u0085name",
    originalPath + "\\NUL.txt",
    originalPath + "\\nested:stream",
    originalPath + "\\nested.",
    originalPath + "\\nested ",
  ])("does not infer a local archive for %s", (cwd) => {
    expect(findArchivedWorkLocation(catalogue, cwd)).toBeNull();
    expect(findWorkLocationGuidance(catalogue, cwd)).toBeNull();
  });
  it("refuses identical unsupported archive and conversation paths", () => {
    for (const cwd of [
      "\\\\server\\share\\Project",
      "\\\\?\\UNC\\server\\share\\Project",
      "\\\\.\\C:\\Project",
      "C:Project",
    ]) {
      const archives = [{ ...archive, originalPath: cwd }];
      expect(findWorkLocationGuidance({ ...state, archives }, cwd)).toBeNull();
    }
  });
  it("does not choose between two matching archives or select a backup", () => {
    const cwd = "C:/工作 目录/Project/nested";
    const archives = [record, { ...archive, id: "other", originalPath: cwd }];
    const backups = recoveries.map((r) => ({ ...r, originalPath }));
    const both = { ...state, archives, recoveries: backups };
    expect(findArchivedWorkLocation(both, cwd)).toBeNull();
    expect(findWorkLocationGuidance(both, cwd)).toBeNull();
    const remaining = findWorkLocationGuidance({ ...both, archives: [] }, cwd);
    expect(remaining?.kind).toBe("recovery");
    expect(remaining?.source).toBe(backups);
  });
});
describe("recovery-copy association", () => {
  it("preserves the whole collection without choosing one backup", () => {
    const v = findWorkLocationGuidance(
      { ...state, archives: [], recoveries },
      archive.originalPath + "/nested",
    );
    expect(v).toEqual({ kind: "recovery", source: recoveries });
    expect(v?.source).toBe(recoveries);
  });
  it("prefers an archive over recovery copies and rejects conflicting archives", () => {
    expect(
      findWorkLocationGuidance({ ...state, recoveries }, archive.originalPath),
    ).toEqual({ kind: "archive", source: archive });
    expect(
      findWorkLocationGuidance(
        {
          ...state,
          archives: [archive, { ...archive, id: "another" }],
          recoveries,
        },
        archive.originalPath,
      ),
    ).toBeNull();
  });
  it.each([
    "/controlled/project-other",
    "/controlled/project/../x",
    "/controlled/project/",
    "/controlled/saved",
  ])("does not infer backup association at %s", (cwd) => {
    expect(
      findWorkLocationGuidance({ ...state, archives: [], recoveries }, cwd),
    ).toBeNull();
  });
  it.each([{ ready: false }, { loading: true }, { error: "failed" }])(
    "does not treat unavailable catalogue as recovery evidence %o",
    (change) => {
      expect(
        findWorkLocationGuidance(
          { ...state, ...change, archives: [], recoveries },
          archive.originalPath,
        ),
      ).toBeNull();
    },
  );
  it("withdraws when no recovery is still associated", () => {
    expect(
      findWorkLocationGuidance(
        { ...state, archives: [], recoveries: [] },
        archive.originalPath,
      ),
    ).toBeNull();
  });
});
