// Confirm locations of one Qoder list page using the official local SDK.
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const MAX_EXPLICIT_LOCATIONS = 32;
const MAX_DEFAULT_LOCATIONS = 128;

const uuid = (id) =>
  typeof id === "string" &&
  id.length === 36 &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

const validLocation = (cwd) =>
  typeof cwd === "string" &&
  cwd.startsWith("/") &&
  !cwd.includes("\0") &&
  Buffer.byteLength(cwd, "utf8") <= 4096;

async function request() {
  const input = createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of input) {
      if (line.length > 32768) break;
      const { cwd, nativeIds } = JSON.parse(line);
      const maxLocations =
        cwd === null ? MAX_DEFAULT_LOCATIONS : MAX_EXPLICIT_LOCATIONS;
      if (
        (cwd === null || (typeof cwd === "string" && cwd.startsWith("/"))) &&
        Array.isArray(nativeIds) &&
        nativeIds.length > 0 &&
        nativeIds.length <= maxLocations &&
        nativeIds.every(uuid) &&
        new Set(nativeIds).size === nativeIds.length
      )
        return { cwd, nativeIds };
      break;
    }
  } finally {
    input.close();
    process.stdin.pause();
  }
  throw new Error();
}

try {
  const { cwd, nativeIds } = await request();
  const { getSessionInfo } = await import(pathToFileURL(process.argv[1]).href);
  const locations = [];
  for (const id of nativeIds) {
    try {
      // Without a directory the SDK only enumerates top-level project folders.
      const info =
        cwd === null
          ? await getSessionInfo(id)
          : await getSessionInfo(id, { dir: cwd, includeWorktrees: false });
      if (info?.sessionId !== id) continue;
      const directory = info.cwd;
      if (cwd === null ? validLocation(directory) : directory === cwd)
        locations.push({ sessionId: id, cwd: directory });
    } catch {
      // An unavailable original file contributes no claimed location.
    }
  }
  const result =
    cwd === null
      ? { locations }
      : { cwd, nativeIds: locations.map(({ sessionId }) => sessionId) };
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch {
  process.exitCode = 1;
}
