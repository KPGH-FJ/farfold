import { describe, expect, it, vi } from "vitest";
import guard from "../src-tauri/src/acp_client/service_config/opencode/foreground.mjs";

// Synthetic calls shaped like the official OpenCode server plugin events.
// No plugin host, process, network or real credentials are involved.
const options = {
  url: "http://127.0.0.1:45678/v1/chat/completions",
  providerID: "chosen",
  proof: "this-connection",
};

async function install() {
  const tool = { hook: vi.fn() };
  const session = { hook: vi.fn() };
  await guard.setup({ tool, session, options });
  expect(tool.hook).toHaveBeenCalledWith(
    "execute.before",
    expect.any(Function),
  );
  expect(session.hook).toHaveBeenCalledWith(
    "http.request",
    expect.any(Function),
    {
      providerID: options.providerID,
    },
  );
  return {
    before: tool.hook.mock.calls[0][1],
    mark: session.hook.mock.calls[0][1],
  };
}

describe("OpenCode selected-service foreground commands", () => {
  it("never announces protection when the execution hook failed to register", async () => {
    const session = { hook: vi.fn() };
    const tool = { hook: vi.fn().mockRejectedValue(new Error("unavailable")) };
    await expect(guard.setup({ tool, session, options })).rejects.toThrow(
      "unavailable",
    );
    expect(session.hook).not.toHaveBeenCalled();
  });

  it("marks only the selected local request and leaves other headers alone", async () => {
    const { mark } = await install();
    for (const [url, method, proof] of [
      [options.url, "POST", options.proof],
      [options.url, "GET", null],
      [options.url + "?other", "POST", null],
      ["https://service.invalid/v1/chat/completions", "POST", null],
    ]) {
      const request = new Request(url, {
        method,
        headers: { "x-example": "original" },
      });
      mark({ request });
      expect(request.headers.get("x-farfold-foreground")).toBe(proof);
      expect(request.headers.get("x-example")).toBe("original");
    }
  });

  it("preserves the original foreground call but rejects detached or ambiguous execution", async () => {
    const { before } = await install();
    const input = Object.freeze({ command: "echo fixture", timeout: 1000 });
    for (const background of [true, "false", 1, null]) {
      expect(() =>
        before({ tool: "shell", input: { ...input, background } }),
      ).toThrow(/foreground/);
    }
    expect(() => before({ tool: "shell", input })).not.toThrow();
    expect(() =>
      before({ tool: "shell", input: { ...input, background: false } }),
    ).not.toThrow();
    // The durable shell can transfer the command on timeout even without
    // an explicit background request. Tool aliases expose the original name.
    expect(() =>
      before({
        tool: "alias",
        info: { name: "shell" },
        codemode: false,
        input,
      }),
    ).toThrow(/foreground/);
    expect(() =>
      before({ tool: "execute", codemode: false, input: { code: "" } }),
    ).toThrow(/foreground/);
    expect(() =>
      before({
        tool: "read",
        codemode: false,
        input: { filePath: "fixture.txt" },
      }),
    ).not.toThrow();
  });
});
