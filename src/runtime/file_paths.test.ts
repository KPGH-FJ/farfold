import { expect, it, vi } from "vitest";
import {
  attachmentLocationKey,
  pickedAttachmentKey,
  fileBasename,
  filePathUri,
  isAbsoluteFilePath,
  isLocalAbsoluteFilePath,
  localFileUriPath,
  projectFileUri,
  relativeVerifiedFilePath,
} from "./file_paths";
import {
  fileDelivery,
  localResourcePath,
  reportedFiles,
} from "./file_delivery";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { invoke } from "@tauri-apps/api/core";
import { messageLink } from "./message-link";

it.each([
  "/work/中文 #100%.md",
  "C:\\Work Folder\\中文 #100%.md",
  "c:/Work/one?.md",
  "\\\\?\\C:\\Work\\report.md",
])(
  "round-trips explicitly local file names without query, fragment or escaped-byte loss: %s",
  (path) => {
    const uri = filePathUri(path);
    const url = new URL(uri);
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
    expect(url.hostname).toBe("");
    const expected = path.replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
    expect(localResourcePath(uri)).toBe(expected);
  },
);
it("preserves POSIX backslash names and joins Windows relative files without inventing authority", () => {
  expect(localResourcePath(filePathUri("/work/a\\b.md"))).toBe("/work/a\\b.md");
  expect(
    localResourcePath(projectFileUri("C:\\work folder", "sub\\a#%.md")),
  ).toBe("C:/work folder/sub/a#%.md");
  expect(fileBasename("C:\\工作\\报告.md")).toBe("报告.md");
  expect(fileBasename("/work/a\\b.md")).toBe("a\\b.md");
});
it("rejects schemes, drive-relative paths, device namespaces and project traversal", () => {
  for (const p of [
    "https://example.com/a",
    "C:relative.md",
    "relative.md",
    "\\\\.\\PhysicalDrive0",
    "\\\\?\\GLOBALROOT\\Device\\x",
    "/work/\0bad",
  ]) {
    expect(isAbsoluteFilePath(p), p).toBe(false);
    expect(() => filePathUri(p), p).toThrow();
  }
  for (const p of ["../out.md", "sub\\..\\out.md", "C:other.md", "D:\\out.md"])
    expect(() => projectFileUri("C:\\work", p)).toThrow();
  expect(localResourcePath("file://other-machine/share/report.md")).toBeNull();
});
it("routes a Windows absolute delivery candidate through explicit file inspection", async () => {
  vi.mocked(invoke).mockClear();
  // The official invoke API always returns a Promise, even for an unused reply.
  vi.mocked(invoke).mockResolvedValueOnce(undefined);
  await fileDelivery.inspectLink("C:\\work", "D:\\reports\\out.md");
  expect(invoke).toHaveBeenCalledExactlyOnceWith(
    "file_delivery_inspect_selected",
    { path: "D:\\reports\\out.md" },
  );
  const call: any = {
    toolCallId: "one",
    status: "completed",
    kind: "edit",
    locations: [{ path: "C:\\work\\out.md" }],
    content: [],
  };
  expect(reportedFiles(call)).toEqual([
    { path: "C:\\work\\out.md", toolCallId: "one", source: "location" },
  ]);
});

it.each([
  ["file:///C:/Work/report%20one.md", "C:/Work/report one.md"],
  ["file://localhost/D:/工作/report.md", "D:/工作/report.md"],
  ["file:///work/a%5Cb.md", "/work/a\\b.md"],
  ["file:/work/legacy.md", "/work/legacy.md"],
  ["file://server/share/report.md", null],
  ["file:////server/share/report.md", null],
  ["file:///%5Cserver/share/report.md", null],
  ["file:///C:/work/report.md?query=1", null],
  ["file:///C:/work/report.md#section", null],
])("shares the local URI boundary for %s", (uri, path) => {
  expect(localFileUriPath(uri)).toBe(path);
  expect(localResourcePath(uri)).toBe(path);
});

it.each([
  ["C:\\work\\report.md", true],
  ["\\\\?\\C:\\work\\report.md", true],
  ["/work/a\\b.md", true],
  ["\\\\server\\share\\report.md", false],
  ["//server/share/report.md", false],
  ["/\\server/share/report.md", false],
  ["\\\\?\\UNC\\server\\share\\report.md", false],
  ["\\\\.\\PhysicalDrive0", false],
  ["\\work\\report.md", false],
  ["C:report.md", false],
] as const)(
  "distinguishes an explicit local absolute path %s",
  (path, accepted) => {
    expect(isLocalAbsoluteFilePath(path)).toBe(accepted);
  },
);

it.each([
  ["C:/work/report.md", "C:/work/report.md", "file_delivery_inspect_selected"],
  [
    "file:///C:/work/report.md#L2",
    "C:/work/report.md",
    "file_delivery_inspect_selected",
  ],
  [".\\report.md", ".\\report.md", "file_delivery_inspect"],
])(
  "inspects the actual message destination %s only at the delivery action",
  async (input, path, command) => {
    vi.mocked(invoke).mockClear().mockResolvedValue(undefined);
    const link = messageLink(input);
    expect(invoke).not.toHaveBeenCalled();
    expect(link).toEqual({ kind: "file", path });
    if (link.kind !== "file") throw new Error("expected file candidate");
    await fileDelivery.inspectLink("C:\\work", link.path);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      command,
      command === "file_delivery_inspect"
        ? { root: "C:\\work", path }
        : { path },
    );
  },
);

it.each([
  ["/work", "/work/reports/中文 #%.md", "reports/中文 #%.md"],
  ["/", "/report.md", "report.md"],
  [
    "\\\\?\\C:\\work",
    "\\\\?\\C:\\work\\reports\\result.md",
    "reports/result.md",
  ],
  ["C:\\work", "C:/work/reports/result.md", "reports/result.md"],
  [
    "\\\\?\\UNC\\host\\share",
    "\\\\?\\UNC\\host\\share\\dir\\result.md",
    "dir/result.md",
  ],
  ["", "/work/result.md", null],
  ["/work", "/work-other/result.md", null],
  ["/work", "/work/../result.md", null],
  ["/work", "/work", null],
  ["C:\\work", "D:\\work\\result.md", null],
  ["\\\\host-a\\share", "\\\\host-b\\share\\result.md", null],
])(
  "derives a relative locator from exact canonical components (%s, %s)",
  (root, file, expected) => {
    expect(relativeVerifiedFilePath(root, file)).toBe(expected);
  },
);

it("opens the derived Windows locator within its working directory", async () => {
  vi.mocked(invoke).mockClear();
  vi.mocked(invoke).mockResolvedValueOnce(undefined);
  const root = "C:\\work";
  const path = relativeVerifiedFilePath(root, "C:\\work\\dir\\result.md");
  expect(path).toBe("dir/result.md");
  await fileDelivery.inspectLink(root, path!);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("file_delivery_inspect", {
    root,
    path,
  });
});

it("matches a legacy local spelling without widening queue or message identity", () => {
  const selected = filePathUri("C:/小组 1/📋.xlsx");
  const old = "file:///c:/小组 1/📋.xlsx";
  expect(pickedAttachmentKey(old)).toBe(selected);
  expect(attachmentLocationKey(old)).not.toBe(attachmentLocationKey(selected));
});

it.each([
  "file:///表格/../甲.xlsx",
  "file:///表格%2F甲.xlsx",
  "file:///表格/甲.xlsx?draft",
  "file:///表格/甲.xlsx#part",
  "file:///表格/甲\ud800.xlsx",
  "file:///表格/甲%ZZ.xlsx",
  "file://example.test/表格/甲.xlsx",
  "file://C:\\owned\\..\\a.txt",
  "file://C:\\owned\\a%20b.txt",
  "file://C:\\owned\\a.txt ",
  "file://C:\\owned\\a.txt#part",
  "file://C:relative.txt",
  "file://\\\\host\\share\\same.txt",
  "https://example.test/表格/甲.xlsx",
])("leaves non-picker or indeterminate spellings untouched (%s)", (uri) => {
  expect(pickedAttachmentKey(uri)).toBe(uri);
});

it.each(["A+B", "A,B", "A;B", "A=B"])(
  "matches unescaped local punctuation in %s without interpreting it as a separator",
  (stem) => {
    const path = "/青年 组/" + stem + ".xlsx";
    expect(pickedAttachmentKey("file://" + path)).toBe(filePathUri(path));
  },
);
