import { FILE_DELIVERY_STRINGS as D } from "../runtime/file_delivery_strings";
import { expect, it, vi } from "vitest";
import {
  h,
  receipt,
  props,
  render,
  button,
  click,
  drain,
  deferred,
  ready,
} from "./OpenedFileView.test-fixture";
import { FILE_OPEN_STRINGS as S } from "../runtime/file_open_strings";
import { TEXT_BLOCK_STRINGS as T } from "../runtime/text_block_strings";

it.each(["redirected", "replaced"])(
  "keeps the selected receipt through the first preview when the file is %s",
  async (change) => {
    const selectedFile = { ...receipt, path: "/work/chosen.md" };
    const replacement = {
      ...selectedFile,
      version: "different-file",
      ...(change === "redirected" ? { resolvedPath: "/work/other.md" } : {}),
    };
    h.inspectLink.mockResolvedValue(replacement);
    h.checkRevision.mockResolvedValue({ kind: "verified", file: replacement });
    h.readText.mockResolvedValue({
      file: replacement,
      text: "replacement content",
    });

    render({ ...props, path: selectedFile.path, selectedFile });
    await drain();
    expect(h.readText).not.toHaveBeenCalled();
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(
      selectedFile,
      "content",
    );
    expect(h.inspectLink).not.toHaveBeenCalled();
    expect(render().html).not.toContain("replacement content");
    expect(render().html).toContain(
      change === "replaced" ? S.selectedChanged : S.revisionNotices.redirected,
    );
    click(S.retry);
    await drain();
    expect(h.inspectLink).not.toHaveBeenCalled();
    expect(h.readText).not.toHaveBeenCalled();
    expect(button(T.openLocation)).toBeUndefined();
  },
);

it("previews the exact selection as ordinary Markdown rather than forcing a fragment", async () => {
  const selectedFile = { ...receipt, path: "/work/picked.md" };
  h.checkRevision.mockResolvedValue({ kind: "verified", file: selectedFile });
  h.readText.mockResolvedValue({ file: selectedFile, text: "# Chosen text" });
  render({ ...props, path: selectedFile.path, selectedFile });
  await drain();
  expect(h.readText).toHaveBeenCalledExactlyOnceWith(selectedFile);
  expect(h.inspectLink).not.toHaveBeenCalled();
  expect(h.readBlock).not.toHaveBeenCalled();
  expect(render().html).toContain("Chosen text");
});

it.each(["xlsx", "html"])(
  "opens a checked %s selection with its own viewer",
  async (extension) => {
    const selectedFile = {
      ...receipt,
      path: "/work/selected." + extension,
      resolvedPath: "/work/selected." + extension,
      name: "selected." + extension,
    };
    h.checkRevision.mockResolvedValue({ kind: "verified", file: selectedFile });
    render({ ...props, path: selectedFile.path, selectedFile });
    await drain();
    if (extension === "html")
      expect(props.onOpenHtml).toHaveBeenCalledExactlyOnceWith(selectedFile);
    else expect(render().html).toContain('data-workbook-version="v1"');
    expect(h.inspectLink).not.toHaveBeenCalled();
    expect(h.readBlock).not.toHaveBeenCalled();
  },
);

it.each(["decode", "read", "fragment", "delivery"])(
  "keeps the original target after a failed %s even if the reported path is redirected",
  async (stage) => {
    const file = stage === "fragment" ? { ...receipt, size: 2 ** 21 } : receipt;
    const other = {
      ...receipt,
      resolvedPath: "/work/other.md",
      version: "other",
    };
    h.inspectLink.mockResolvedValueOnce(file).mockResolvedValue(other);
    if (stage === "fragment")
      h.readBlock.mockRejectedValueOnce({ code: "unsupportedText" });
    else
      h.readText.mockRejectedValueOnce(
        stage === "read"
          ? "文件已无法读取，请检查位置和访问权限"
          : D.unsupportedText,
      );
    render();
    await drain();
    if (stage !== "read") {
      expect(button(S.open)?.props.disabled).toBe(false);
      expect(button(T.save)).toBeDefined();
    }
    if (stage === "delivery") {
      h.reveal.mockRejectedValueOnce(new Error("file changed"));
      click(S.reveal);
      await drain();
    }
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: other });
    h.readText.mockResolvedValue({ file: other, text: "Other target" });
    click(stage === "read" || stage === "delivery" ? S.retry : S.refresh);
    await drain();
    expect(render().html).not.toContain("Other target");
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.readText).toHaveBeenCalledTimes(stage === "fragment" ? 0 : 1);
    expect(render().html).toContain(S.withdrawn.redirected);
    expect(button(S.open)).toBeUndefined();
    expect(button(T.save)).toBeUndefined();
    const fresh = { ...receipt, version: "fixed", sha256: "sha-b" };
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: fresh });
    h.readText.mockResolvedValueOnce({
      file: fresh,
      text: "Repaired original",
    });
    click(S.retry);
    await drain();
    expect(render().html).toContain("Repaired original");
    expect(h.inspectLink).toHaveBeenCalledOnce();
  },
);

it("withdraws undecodable text actions when a background check loses access", async () => {
  vi.useFakeTimers();
  h.readText.mockRejectedValueOnce(D.unsupportedText);
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(button(S.open)).toBeDefined();
  h.checkRevision.mockRejectedValueOnce({ code: "unreadable" });
  await vi.advanceTimersByTimeAsync(5000);
  expect(render().html).toContain(S.withdrawn.unreadable);
  expect(button(S.open)).toBeUndefined();
  expect(button(T.save)).toBeUndefined();
  expect(button(S.retry)).toBeDefined();
  h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: receipt });
  h.readText.mockRejectedValueOnce(D.unsupportedText);
  click(S.retry);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.checkRevision).toHaveBeenLastCalledWith(receipt, "content");
  expect(render().html).toContain(D.unsupportedText);
  expect(button(S.open)?.props.disabled).toBe(false);
  expect(button(T.save)?.props.disabled).toBe(false);
});

it("never restores a late Markdown refresh or prior success after selecting undecodable text", async () => {
  await ready();
  h.reveal.mockResolvedValueOnce(undefined);
  click(S.reveal);
  await drain();
  expect(render().html).toContain(S.revealed);
  const read = deferred<unknown>();
  h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: receipt });
  h.readText.mockReturnValueOnce(read.promise);
  click(S.refresh);
  await drain();
  expect(h.readText).toHaveBeenCalledTimes(2);
  const second = {
    ...receipt,
    name: "second.md",
    path: "/work/second.md",
    resolvedPath: "/work/second.md",
  };
  h.inspectLink.mockResolvedValueOnce(second);
  h.readText.mockRejectedValueOnce(D.unsupportedText);
  render({ ...props, path: second.path, selectionKey: "second" });
  await drain();
  read.resolve({ file: receipt, text: "Late answer" });
  await drain();
  const result = render().html;
  expect(result).toContain(D.unsupportedText);
  expect(result).not.toContain("Real disk content");
  expect(result).not.toContain("Late answer");
  expect(result).not.toContain(S.revealed);
  expect(button(S.refresh)?.props.disabled).toBe(false);
  expect(button(S.open)?.props.disabled).toBe(false);
});

it("keeps the inspected path while an unfinished first read is hidden", async () => {
  const initial = deferred<unknown>();
  h.readText.mockReturnValueOnce(initial.promise);
  render();
  await drain();
  expect(h.readText).toHaveBeenCalledOnce();
  render({ ...props, active: false });
  render({ ...props, active: true });
  initial.resolve({ file: receipt, text: "Hidden answer" });
  await drain();
  h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
  click(S.retry);
  await drain();
  expect(h.inspectLink).toHaveBeenCalledOnce();
  expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(receipt, "content");
  expect(render().html).toContain(S.withdrawn.redirected);
});

it.each(["pending", "changed", "unavailable"] as const)(
  "gates the initial fragment after %s",
  async (code) => {
    vi.useFakeTimers();
    const file = { ...receipt, size: 2 ** 21 };
    h.inspectLink.mockResolvedValue(file);
    h.readBlock.mockRejectedValueOnce({ code });
    render();
    await vi.advanceTimersByTimeAsync(0);
    const result = render().html;
    if (code === "pending") {
      expect(result).toContain(T.failures.pending);
      await vi.advanceTimersByTimeAsync(10000);
      expect(h.checkRevision).not.toHaveBeenCalled();
    } else {
      expect(result).toContain(
        S.withdrawn[code === "changed" ? "changing" : code],
      );
      expect(button(S.open)).toBeUndefined();
    }
    h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
    click(code === "pending" ? S.refresh : S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
    expect(render().html).toContain(S.withdrawn.redirected);
  },
);
