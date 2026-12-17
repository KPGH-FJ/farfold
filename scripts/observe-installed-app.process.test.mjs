import { describe, expect, it } from "vitest";
import {
  processIdentity,
  readWindowsProcess,
  windowsProcessIdentity,
} from "./observe-installed-app.mjs";

const executable = "/Applications/Farfold.app/Contents/MacOS/farfold";
const appPid = 100;
const inode = 200;
const started = "Fri Dec 11 11:00:00 2026";

function processReads(processes, loadedInode = inode) {
  return (command, args) => {
    if (command === "/bin/ps" && args[0] === "-axo") {
      return Object.keys(processes)
        .map((pid) => `${pid} ${executable}`)
        .join("\n");
    }
    if (command === "/bin/ps" && args.at(-1) === "args=") {
      const launch = processes[args[2]];
      return Array.isArray(launch) ? [executable, ...launch].join(" ") : launch;
    }
    if (command === "/usr/sbin/lsof" && args[4] === String(appPid)) {
      return `p${appPid}\nftxt\ni${loadedInode}\nn${executable}`;
    }
    if (command === "/bin/ps" && args.at(-1) === "lstart=") return started;
    throw new Error("Unexpected process identity query.");
  };
}

describe("formal Farfold process identity", () => {
  it("excludes both bundled browser helper entry points", () => {
    const read = processReads({
      [appPid]: [],
      101: ["--farfold-browser-mcp-helper", "/tmp/local.sock"],
      102: ["--farfold-browser-mcp-channel", "scoped-channel", "100"],
    });
    expect(processIdentity(inode, read)).toEqual({ pid: appPid, started });
  });

  it.each([
    { args: [] },
    { args: ["--farfold-browser-mcp-helper-unknown"] },
    { args: ["--other", "--farfold-browser-mcp-helper"] },
  ])(
    "rejects a second application process with arguments $args",
    ({ args }) => {
      const read = processReads({ [appPid]: [], 101: args });
      expect(() => processIdentity(inode, read)).toThrow(
        "Expected one running formal Farfold process.",
      );
    },
  );

  it("does not treat a helper as the application", () => {
    const read = processReads({ 101: ["--farfold-browser-mcp-helper"] });
    expect(() => processIdentity(inode, read)).toThrow(
      "Expected one running formal Farfold process.",
    );
  });

  it.each(["", "/other/argv0 --farfold-browser-mcp-channel"])(
    "rejects a candidate whose launch mode could not be identified (%j)",
    (launch) => {
      const read = processReads({ [appPid]: launch });
      expect(() => processIdentity(inode, read)).toThrow(
        "Could not identify the launch mode of the installed Farfold process.",
      );
    },
  );

  it("rejects an application still running from a replaced executable", () => {
    const read = processReads({ [appPid]: [] }, inode + 1);
    expect(() => processIdentity(inode, read)).toThrow(
      "Running Farfold does not match the installed executable.",
    );
  });
});

describe("per-user Windows NSIS desktop", () => {
  const app = {
    pid: 70,
    started: "2026-10-25T00:00:00.0001234Z",
    path: "C:\\Local user\\Farfold\\farfold.exe",
  };
  const snapshot = {
    desktop: true,
    apps: [app],
    install: '"C:\\Local user\\Farfold"',
    binary: "farfold.exe",
    version: "0.1.7",
  };
  it("binds the exact visible process to its registration", () => {
    expect(windowsProcessIdentity(snapshot)).toEqual({
      running: { pid: app.pid, started: app.started },
      installedPath: app.path,
      version: snapshot.version,
    });
  });
  const root = "C:\\Windows";
  const success = { status: 0, stdout: JSON.stringify(snapshot) };
  it("checks every desktop candidate before filtering out Explorer and windowless helpers", () => {
    const read = (_program, args, options) => {
      expect(args.slice(0, 3)).toEqual([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
      ]);
      expect(options).toMatchObject({
        timeout: 15000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const query = args[3];
      expect(query).toContain(
        "IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
      );
      expect(query).toContain(
        "SessionId=$session AND (Name='farfold.exe' OR Name='explorer.exe')",
      );
      expect(query).not.toMatch(
        /Invoke-CimMethod|CommandLine|GetOwner\b|\.User\.Value|OutputAssembly|Get-Process/i,
      );
      expect(query).toContain(
        "OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, false, pid)",
      );
      expect(query).toContain(
        "OpenProcessToken(process, TOKEN_QUERY, out token)",
      );
      expect(query).toContain("GetTokenInformation(token, TokenUser,");
      expect(query).toContain("expected.Equals(new SecurityIdentifier(");
      expect(query).toContain(
        "GetTokenInformation(token, TokenElevation, buffer, sizeof(int), out length)",
      );
      expect(query).toContain("Marshal.ReadInt32(buffer) == 0");
      expect(query).toContain("GetFolderPath('Windows'), 'explorer.exe'");
      expect(query).toContain("$install.Length - 2), 'farfold.exe'");
      expect(query).toContain("String.Equals(image.ToString(), expectedPath,");
      expect(query).toContain("process.SessionId != session");
      expect(query).toContain("Started >= before");
      expect(query).toMatch(
        /!SameUser\(handle, user\)[\s\S]*process\.MainWindowHandle[\s\S]*WaitForSingleObject\(handle, 0\) != WAIT_TIMEOUT/,
      );
      expect(query).toMatch(
        /\[DesktopImage\]::new\([^\n]+\$self\.User[^\n]+\)\s+if \(\$item\.Name -eq 'explorer\.exe'\)/,
      );
      return success;
    };
    expect(readWindowsProcess(undefined, read, root)).toEqual(
      windowsProcessIdentity(snapshot),
    );
  });

  it.each([
    { status: 1 },
    { status: null },
    { error: new Error("unavailable") },
    { signal: "SIGTERM" },
  ])(
    "rejects a failed or interrupted native check even with plausible stdout (%j)",
    (failure) => {
      expect(() =>
        readWindowsProcess(undefined, () => ({ ...success, ...failure }), root),
      ).toThrow("Windows desktop identity unavailable.");
    },
  );

  it("rejects a recycled PID even when it starts in the same millisecond", () => {
    const first = readWindowsProcess(undefined, () => success, root);
    expect(readWindowsProcess(first, () => success, root)).toEqual(first);
    const second = { ...app, started: "2026-10-25T00:00:00.0001235Z" };
    expect(Date.parse(second.started)).toBe(Date.parse(app.started));
    expect(() =>
      readWindowsProcess(
        first,
        () => ({
          status: 0,
          stdout: JSON.stringify({ ...snapshot, apps: [second] }),
        }),
        root,
      ),
    ).toThrow("Installed Windows process changed during observation.");
  });
  it.each([
    { desktop: false },
    { apps: [] },
    { apps: [app, app] },
    { apps: [{ ...app, pid: 0 }] },
    { apps: [{ ...app, started: "" }] },
    { apps: [{ ...app, started: "2026-10-25T00:00:00.000Z" }] },
    { apps: [{ ...app, path: "D:\\Other\\farfold.exe" }] },
    { binary: "different.exe" },
    { version: "not-a-version" },
    {
      install: '"..\\Farfold"',
      apps: [{ ...app, path: "..\\Farfold\\farfold.exe" }],
    },
  ])("rejects missing, ambiguous or mismatched observations %j", (change) => {
    expect(() => windowsProcessIdentity({ ...snapshot, ...change })).toThrow();
  });
});
