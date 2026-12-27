import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { vi } from "vitest";

function frame(value) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...value }));
  return Buffer.concat([
    Buffer.from(`Content-Length: ${body.length}\r\n\r\n`),
    body,
  ]);
}

export function fakeChild(
  handle,
  mcpInventory = () => ({ result: { servers: [] } }),
) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  child.kill = vi.fn(() => child.stdout.end());
  child.stdin.on("data", (data) => {
    const request = JSON.parse(data.subarray(data.indexOf("\r\n\r\n") + 4));
    const write = (...frames) => {
      const bytes = Buffer.concat(frames.map(frame));
      const split = bytes.length - 3;
      child.stdout.write(bytes.subarray(0, split));
      child.stdout.write(bytes.subarray(split));
    };
    if (request.method === "session.mcp.listConfigured")
      write({ id: request.id, ...mcpInventory(request.params) });
    else handle(request, write);
  });
  return child;
}
