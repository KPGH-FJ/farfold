import { expect, it, vi } from "vitest";
import { chooseDirectory } from "./dialogs";

const open = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));

it("does not share a native picker or its failure, even with the same starting path", async () => {
  let reject!: (error: Error) => void;
  open.mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
  const first = chooseDirectory("/shared");
  const second = chooseDirectory("/shared");
  const results = Promise.allSettled([first, second]);
  const failure = new Error("picker failed");
  reject(failure);
  expect(await results).toEqual([
    { status: "rejected", reason: failure },
    { status: "fulfilled", value: null },
  ]);
  expect(open).toHaveBeenCalledOnce();

  open.mockResolvedValueOnce(null).mockResolvedValueOnce("/chosen");
  expect(await chooseDirectory()).toBeNull();
  expect(await chooseDirectory("/other")).toBe("/chosen");
  expect(open).toHaveBeenLastCalledWith({
    directory: true,
    multiple: false,
    defaultPath: "/other",
  });
});
