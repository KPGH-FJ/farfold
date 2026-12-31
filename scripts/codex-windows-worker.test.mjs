import assert from "node:assert/strict";
import { it } from "vitest";
import { windowsDiskPath } from "../src-tauri/src/acp_client/codex_work/worker.mjs";

it("keeps exact Windows workspace spelling across the Rust and Node boundary", () => {
  const path = String.raw`C:\working folder\测试 2026`;
  assert.equal(windowsDiskPath(path), path);
  assert.equal(windowsDiskPath("\\\\?\\" + path), path);
  assert.notEqual(windowsDiskPath(path.toLowerCase()), path);
  assert.notEqual(windowsDiskPath(path + "\\other"), path);
});

it("does not turn namespaces, devices, aliases or streams into a local workspace", () => {
  for (const value of [
    undefined,
    false,
    3,
    "x",
    "C:relative",
    "C:/outside",
    "\\\\host\\share",
    "\\\\?\\UNC\\host\\share",
    "\\\\.\\C:\\dir",
    "C:\\unsafe\\..\\dir",
    "C:\\ok\\.",
    "C:\\bad.",
    "C:\\bad ",
    "C:\\x:stream",
    "C:\\NUL.txt",
    "D:\\LPT3",
    "D:\\x\\\\y",
    "D:\\x\\y\n",
  ]) {
    assert.equal(windowsDiskPath(value), undefined);
  }
});
