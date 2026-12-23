import { FILE_DELIVERY_STRINGS as D } from "../runtime/file_delivery_strings";
import { expect, it, vi } from "vitest";
import { FILE_OPEN_STRINGS as S } from "../runtime/file_open_strings";
import { TEXT_BLOCK_STRINGS as T } from "../runtime/text_block_strings";
import {
  button,
  click,
  deferred,
  drain,
  h,
  props,
  ready,
  receipt,
  render,
} from "./OpenedFileView.test-fixture";

function target(extension: string) {
  const name = "original." + extension;
  return {
    ...receipt,
    name,
    path: "/work/link." + extension,
    resolvedPath: "/work/" + name,
    sha256: "a".repeat(64),
  };
}

async function show(extension: string) {
  const file = target(extension);
  h.inspectLink.mockResolvedValueOnce(file);
  await ready({ ...props, path: file.path });
  report(file, "ready");
  return file;
}

function report(
  file: typeof receipt,
  state: "loading" | "ready" | "paused" | "failed",
) {
  const leaf = render().nodes.find(
    (node) => typeof node.props.onStatus === "function",
  )!;
  (leaf.props.onStatus as (status: unknown) => void)({
    file,
    state,
    readInFlight: false,
  });
  render();
}

it.each(["xlsx", "pptx"])(
  "never adopts a different file through the same %s link after leaving and returning",
  async (extension) => {
    vi.useFakeTimers();
    const file = await show(extension);
    const other = {
      ...file,
      name: "other.html",
      resolvedPath: "/work/other.html",
      version: "v2",
      sha256: "b".repeat(64),
    };
    render({ ...props, active: false });
    report(file, "paused");
    h.inspectLink.mockResolvedValue(other);
    h.checkRevision.mockRejectedValue({ code: "redirected" });
    render({ ...props, active: true });
    report(file, "loading");
    report(file, "ready");
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toContain(S.revisionNotices.redirected);
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
    expect(button(S.refresh)).toBeUndefined();
    click(S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(props.onOpenHtml).not.toHaveBeenCalled();
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.checkRevision).toHaveBeenCalledTimes(2);
    expect(h.checkRevision).toHaveBeenLastCalledWith(file, "content");
    expect(button(T.openLocation)).toBeUndefined();
    expect(button(S.open)).toBeUndefined();

    // Only a new user selection can choose the new target.
    render({ ...props, selectionKey: "explicit-selection" });
    await vi.advanceTimersByTimeAsync(0);
    expect(props.onOpenHtml).toHaveBeenCalledExactlyOnceWith(other);
  },
);

it.each(["xlsx", "pptx"])(
  "withdraws a %s preview on denial or unknown access and allows a verified update of the same file",
  async (extension) => {
    const file = await show(extension);
    const next = { ...file, version: "v2", sha256: "b".repeat(64) };
    h.checkRevision
      .mockRejectedValueOnce({ code: "unreadable" })
      .mockRejectedValueOnce(new Error("private path"))
      .mockResolvedValueOnce({ kind: "verified", file: next });
    click(S.refresh);
    render();
    await drain();
    expect(render().html).toContain(S.withdrawn.unreadable);
    expect(button(S.open)).toBeUndefined();
    expect(button(S.save)).toBeUndefined();
    expect(button(T.openLocation)).toBeUndefined();
    click(S.retry);
    await drain();
    expect(render().html).toContain(S.withdrawn.unavailable);
    expect(render().html).not.toContain("private path");
    expect(button(T.openLocation)).toBeUndefined();
    click(S.retry);
    await drain();
    expect(render().html).toContain('-version="v2"');
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.checkRevision.mock.calls).toEqual(
      Array(3).fill([file, "content"]),
    );
  },
);

it("keeps the original workbook target after a failed file action", async () => {
  const file = await show("xlsx");
  h.open.mockRejectedValueOnce(new Error("denied"));
  click(S.open);
  render();
  await drain();
  expect(render().html).toContain(S.actionFailed);
  expect(button(T.openLocation)).toBeUndefined();
  h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
  click(S.retry);
  await drain();
  expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
  expect(render().html).toContain(S.withdrawn.redirected);
  expect(h.inspectLink).toHaveBeenCalledOnce();
});

it.each(["pending", "busy", "tooLarge"])(
  "keeps the workbook target when the first reread before readiness reports %s",
  async (code) => {
    const file = target("xlsx");
    h.inspectLink.mockResolvedValueOnce(file);
    await ready({ ...props, path: file.path });
    h.checkRevision
      .mockRejectedValueOnce({ code })
      .mockRejectedValueOnce({ code: "redirected" });
    click(S.refresh);
    render();
    await drain();
    expect(button(T.openLocation)).toBeUndefined();
    click(code === "busy" ? S.refresh : S.retry);
    await drain();
    expect(h.checkRevision).toHaveBeenCalledTimes(2);
    expect(h.checkRevision).toHaveBeenLastCalledWith(file, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(render().html).toContain(S.withdrawn.redirected);
  },
);

it.each(["success", "denial"])(
  "ignores a late %s for a prior thread at the same path",
  async (result) => {
    const file = await show("pptx");
    const late = deferred<unknown>();
    h.checkRevision.mockReturnValueOnce(late.promise);
    click(S.refresh);
    render();
    const next = { ...file, version: "other-thread", sha256: "c".repeat(64) };
    h.inspectLink.mockResolvedValueOnce(next);
    await ready({ ...props, threadKey: "other-file-test" });
    if (result === "success")
      late.resolve({
        kind: "verified",
        file: { ...file, version: "late", sha256: "d".repeat(64) },
      });
    else
      late.reject(Object.assign(new Error("denied"), { code: "unreadable" }));
    await drain();
    expect(render().html).toContain('data-pptx-version="other-thread"');
    expect(render().html).not.toContain(S.withdrawn.unreadable);
    expect(h.prepareOffice).not.toHaveBeenCalled();
  },
);

it("does not restore a withdrawn preview when an older refresh finally verifies", async () => {
  vi.useFakeTimers();
  const file = await show("pptx");
  const automatic = deferred<unknown>(),
    manual = deferred<unknown>();
  h.checkRevision
    .mockReturnValueOnce(automatic.promise)
    .mockReturnValueOnce(manual.promise);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
  click(S.refresh);
  render();
  automatic.reject(Object.assign(new Error("denied"), { code: "unreadable" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(render().html).toContain(S.withdrawn.unreadable);
  manual.resolve({
    kind: "verified",
    file: { ...file, version: "late", sha256: "d".repeat(64) },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(h.prepareOffice).not.toHaveBeenCalled();
  expect(render().html).toContain(S.withdrawn.unreadable);
  expect(button(S.open)).toBeUndefined();
});

it.each(["docx", "png", "pdf"])(
  "keeps the original %s after a failed initial preview even when there is no usable snapshot",
  async (extension) => {
    vi.useFakeTimers();
    const file = target(extension);
    h.inspectLink.mockResolvedValueOnce(file);
    h.readVisual.mockRejectedValueOnce(new Error("invalid"));
    await ready({ ...props, path: file.path });
    if (extension === "docx") report(file, "failed");
    h.inspectLink.mockResolvedValue({
      ...file,
      name: "other.html",
      resolvedPath: "/work/other.html",
    });
    h.checkRevision.mockRejectedValue({ code: "redirected" });
    click(S.refresh);
    render();
    await vi.advanceTimersByTimeAsync(0);
    expect(props.onOpenHtml).not.toHaveBeenCalled();
    expect(render().html).toContain(S.withdrawn.redirected);
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(button(T.openLocation)).toBeUndefined();
  },
);

it("checks the existing target before an explicit second HTML handoff", async () => {
  const file = target("html");
  h.inspectLink.mockResolvedValueOnce(file);
  render({ ...props, path: file.path });
  await drain();
  expect(props.onOpenHtml).toHaveBeenCalledExactlyOnceWith(file);
  const other = {
    ...file,
    name: "other.html",
    resolvedPath: "/work/other.html",
  };
  h.inspectLink.mockResolvedValue(other);
  h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
  click(S.openHtml);
  await drain();
  expect(render().html).toContain(S.withdrawn.redirected);
  expect(props.onOpenHtml).toHaveBeenCalledOnce();
  expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
  expect(h.inspectLink).toHaveBeenCalledOnce();
  const next = { ...file, version: "v2", sha256: "c".repeat(64) };
  h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
  click(S.retry);
  await drain();
  expect(props.onOpenHtml).toHaveBeenCalledTimes(2);
  expect(props.onOpenHtml).toHaveBeenLastCalledWith(next);
});

it.each(["pdf", "png"])(
  "checks the bound %s before staging an update and withdraws an unconfirmed snapshot",
  async (extension) => {
    const file = target(extension);
    const pdf = extension === "pdf";
    const preview = {
      file,
      mimeType: pdf ? "application/pdf" : "image/png",
      data: btoa(pdf ? "%PDF-1" : "image"),
    };
    h.inspectLink.mockResolvedValueOnce(file);
    h.readVisual.mockResolvedValueOnce(preview);
    await ready({ ...props, path: file.path });
    const node = render().nodes.find((n) => n.props.preview === preview)!;
    (node.props.onReadiness as (value: unknown) => void)({
      source: preview,
      location: pdf
        ? { kind: "pdf", page: 1, pageCount: 1 }
        : { kind: "image" },
    });
    h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
    click(S.refresh);
    render();
    await drain();
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.readVisual).toHaveBeenCalledOnce();
    expect(render().html).toContain(S.revisionNotices.redirected);
    expect(render().html).not.toContain("data-visual-version");
    expect(button(S.open)).toBeUndefined();
    h.checkRevision.mockRejectedValueOnce({ code: "unreadable" });
    click(S.retry);
    render();
    await drain();
    expect(render().html).toContain(S.withdrawn.unreadable);
    expect(render().html).not.toContain("data-visual-version");
    expect(button(S.open)).toBeUndefined();
    expect(h.readVisual).toHaveBeenCalledOnce();
    expect(h.inspectLink).toHaveBeenCalledOnce();
  },
);

it.each(["docx", "xlsx", "pptx"])(
  "withdraws a %s when access is revoked between verification and capture",
  async (extension) => {
    const file = await show(extension);
    h.checkRevision.mockResolvedValueOnce({
      kind: "verified",
      file: { ...file, version: "v2", sha256: "b".repeat(64) },
    });
    h.prepareOffice.mockRejectedValueOnce({ code: "unreadable" });
    click(S.refresh);
    render();
    await drain();
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.prepareOffice).toHaveBeenCalledOnce();
    expect(render().html).toContain(S.withdrawn.unreadable);
    expect(button(S.open)).toBeUndefined();
  },
);

it.each(["pending", "unavailable"])(
  "hides the old document when automatic verification itself remains %s",
  async (code) => {
    vi.useFakeTimers();
    const file = await show("docx");
    h.checkRevision.mockRejectedValueOnce({ code });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
    expect(render().html).not.toContain("data-document-version");
    expect(button(S.open)).toBeUndefined();
    expect(button(S.retry)).toBeDefined();
    expect(h.prepareOffice).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.checkRevision).toHaveBeenCalledOnce();
  },
);

it.each(["manual", "automatic"])(
  "keeps a previously authorized snapshot for a %s check that did not start, but never restores withdrawn content",
  async (trigger) => {
    vi.useFakeTimers();
    const file = await show("docx");
    h.checkRevision.mockRejectedValueOnce({ code: "busy" });
    if (trigger === "manual") {
      click(S.refresh);
      render();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toContain('data-document-version="v1"');
    expect(render().html).toContain(
      trigger === "manual" ? D.checkBusy : S.revisionNotices.busy,
    );
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");

    h.checkRevision
      .mockRejectedValueOnce({ code: "unreadable" })
      .mockRejectedValueOnce({ code: "busy" });
    click(S.refresh);
    render();
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toContain(S.withdrawn.unreadable);
    click(S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toContain(D.checkBusy);
    expect(render().html).not.toContain("data-document-version");
    expect(button(S.open)).toBeUndefined();
    expect(button(S.retry)).toBeDefined();
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.checkRevision).toHaveBeenLastCalledWith(file, "content");
  },
);

it.each([
  ["pdf", "busy", true],
  ["png", "busy", false],
  ["pdf", "verified", false],
  ["png", "verified", true],
] as const)(
  "does not restore revoked %s on a later %s reply after reopening (ready: %s)",
  async (extension, reply, isReady) => {
    vi.useFakeTimers();
    const file = target(extension);
    const pdf = extension === "pdf";
    const preview = {
      file,
      mimeType: pdf ? "application/pdf" : "image/png",
      data: btoa(pdf ? "%PDF-1" : "image"),
    };
    h.inspectLink.mockResolvedValueOnce(file);
    h.readVisual.mockResolvedValueOnce(preview);
    await ready({ ...props, path: file.path });
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    h.checkRevision
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    function refresh(markReady = true) {
      if (markReady) {
        const node = render().nodes.find((n) => n.props.preview === preview)!;
        (node.props.onReadiness as (value: unknown) => void)({
          source: preview,
          location: pdf
            ? { kind: "pdf", page: 1, pageCount: 1 }
            : { kind: "image" },
        });
      }
      expect(button(S.refresh)!.props.disabled).toBeFalsy();
      click(S.refresh);
      render();
    }
    refresh();
    expect(h.checkRevision).toHaveBeenCalledOnce();
    render({ ...props, active: false });
    render({ ...props, active: true });
    refresh(isReady);
    expect(h.checkRevision.mock.calls).toEqual([
      [file, "content"],
      [file, "content"],
    ]);
    first.reject(Object.assign(new Error("denied"), { code: "unreadable" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toContain(S.withdrawn.unreadable);
    expect(button(S.open)).toBeUndefined();
    if (reply === "busy")
      second.reject(Object.assign(new Error("busy"), { code: "busy" }));
    else second.resolve({ kind: "verified", file });
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toContain(S.withdrawn.unreadable);
    expect(render().html).not.toContain("data-visual-version");
    expect(button(S.open)).toBeUndefined();
    expect(button(S.retry)!.props.disabled).toBeFalsy();
    expect(h.readVisual).toHaveBeenCalledOnce();
    expect(button(S.save)).toBeUndefined();
    const next = { ...file, version: "v2", sha256: "b".repeat(64) };
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    h.readVisual.mockResolvedValueOnce({ ...preview, file: next });
    click(S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenLastCalledWith(file, "content");
    expect(h.readVisual).toHaveBeenCalledTimes(2);
    expect(render().html).toContain('data-visual-version="v2"');
    expect(h.inspectLink).toHaveBeenCalledOnce();
  },
);
