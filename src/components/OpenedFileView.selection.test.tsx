import { expect, it } from "vitest";
import {
  h,
  receipt,
  props,
  render,
  button,
  click,
  drain,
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
