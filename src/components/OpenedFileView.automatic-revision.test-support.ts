import { expect, it, vi, type Mock } from "vitest";
import type { VerifiedFile } from "../runtime/file_delivery";
import { FILE_OPEN_STRINGS as S } from "../runtime/file_open_strings";
import type { OpenedFileViewProps } from "./OpenedFileView";

export function registerAutomaticRevisionPreviewTests({
  h,
  receipt,
  click,
  getProps,
  ready,
  render,
}: {
  h: { checkRevision: Mock; inspectLink: Mock; readText: Mock };
  receipt: VerifiedFile;
  click: (label: string) => void;
  getProps: () => OpenedFileViewProps;
  ready: () => Promise<void>;
  render: (props?: OpenedFileViewProps) => { html: string };
}) {
  it("automatically displays a newly verified file without a second pathname inspection", async () => {
    vi.useFakeTimers();
    await ready();
    const next = { ...receipt, version: "auto-new", sha256: "new-hash" };
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    h.readText.mockResolvedValueOnce({
      file: next,
      text: "# Automatically updated",
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(render().html).toContain("Automatically updated");
    expect(render().html).not.toContain("Real disk content");
    expect(h.readText).toHaveBeenLastCalledWith(next);
    expect(h.inspectLink).toHaveBeenCalledOnce();
  });

  it("retains old contents with an explicit warning after automatic reread failure", async () => {
    vi.useFakeTimers();
    await ready();
    h.checkRevision.mockResolvedValueOnce({
      kind: "verified",
      file: { ...receipt, version: "auto-new" },
    });
    h.readText.mockRejectedValueOnce(new Error("private-file-error"));
    await vi.advanceTimersByTimeAsync(5000);
    const result = render().html;
    expect(result).toContain("Real disk content");
    expect(result).toContain(S.revisionNotices.refreshFailed);
    expect(result).not.toContain("private-file-error");
    await vi.advanceTimersByTimeAsync(120000);
    expect(h.checkRevision).toHaveBeenCalledOnce();
  });

  it("does not replace the content under an open version-specific opinion", async () => {
    vi.useFakeTimers();
    await ready();
    click(S.feedback);
    render();
    h.checkRevision.mockResolvedValueOnce({
      kind: "verified",
      file: { ...receipt, version: "auto-new" },
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(render().html).toContain("Real disk content");
    expect(render().html).toContain(S.revisionNotices.newVersion);
    expect(h.readText).toHaveBeenCalledOnce();
  });

  it("checks for a changed file when the content panel becomes active again", async () => {
    vi.useFakeTimers();
    await ready();
    render({ ...getProps(), active: false });
    await vi.advanceTimersByTimeAsync(10000);
    expect(h.checkRevision).not.toHaveBeenCalled();
    render({ ...getProps(), active: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenCalledWith(receipt, "content");
  });

  it("leaves selected HTML loading under explicit user control", async () => {
    vi.useFakeTimers();
    h.inspectLink.mockResolvedValue({ ...receipt, name: "page.html" });
    await ready();
    render({ ...getProps(), active: false });
    render({ ...getProps(), active: true });
    await vi.advanceTimersByTimeAsync(120000);
    expect(h.checkRevision).not.toHaveBeenCalled();
    expect(getProps().onOpenHtml).toHaveBeenCalledOnce();
  });

  it("keeps a deletion warning and does not automatically retry when the panel reopens", async () => {
    vi.useFakeTimers();
    await ready();
    h.checkRevision.mockRejectedValueOnce({ code: "missing" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(render().html).toContain(S.withdrawn.missing);
    render({ ...getProps(), active: false });
    render({ ...getProps(), active: true });
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.checkRevision).toHaveBeenCalledOnce();
  });
}
