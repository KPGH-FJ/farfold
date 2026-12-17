import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir, release } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const app = "/Applications/Farfold.app";
const executable = `${app}/Contents/MacOS/farfold`;
const bundleId = "ai.farfold.desktop";
const browserHelperModes = new Set([
  "--farfold-browser-mcp-helper",
  "--farfold-browser-mcp-channel",
]);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const statFields = ["dev", "ino", "size", "mtimeMs", "ctimeMs"];
const sameFile = (left, right) =>
  statFields.every((key) => left[key] === right[key]);

async function readStable(file, maxBytes, onChunk = () => {}) {
  const before = statSync(file);
  if (!before.isFile() || before.size > maxBytes)
    throw new Error("Unexpected evidence file type or size.");
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Evidence exceeded its size bound.");
    hash.update(chunk);
    onChunk(chunk);
  }
  const after = statSync(file);
  if (!sameFile(before, after) || size !== before.size)
    throw new Error("Evidence changed while being read.");
  return { stat: after, sha256: hash.digest("hex") };
}

function text(program, args) {
  return execFileSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

export function processIdentity(inode, read = text) {
  const rows = read("/bin/ps", ["-axo", "pid=,comm="]).split("\n");
  const match = rows
    .map((row) => row.trim().match(/^(\d+)\s+(.+)$/))
    .filter((row) => row?.[2] === executable)
    .filter((row) => {
      // The bundled browser helper exits before Tauri startup when its first
      // argument selects a helper mode. Its parent can be the external Agent.
      const [command, mode] = read("/bin/ps", [
        "-ww",
        "-p",
        row[1],
        "-o",
        "args=",
      ]).split(/\s+/, 2);
      if (command !== executable)
        throw new Error(
          "Could not identify the launch mode of the installed Farfold process.",
        );
      return !browserHelperModes.has(mode);
    });
  if (match.length !== 1)
    throw new Error("Expected one running formal Farfold process.");
  const pid = Number(match[0][1]);
  const loaded = read("/usr/sbin/lsof", [
    "-w",
    "-nP",
    "-a",
    "-p",
    String(pid),
    "-d",
    "txt",
    "-Ffin",
  ]);
  const matches = loaded.split("\nf").filter((record) => {
    const fields = record.split("\n");
    return fields.includes(`n${executable}`) && fields.includes(`i${inode}`);
  });
  if (matches.length !== 1)
    throw new Error("Running Farfold does not match the installed executable.");
  return {
    pid,
    started: read("/bin/ps", ["-p", String(pid), "-o", "lstart="]),
  };
}

async function observeRollout(threadDigest) {
  const vault = path.join(
    homedir(),
    "Library/Application Support",
    bundleId,
    "codex-app-server/sessions",
  );
  const matches = readdirSync(vault, {
    recursive: true,
    withFileTypes: true,
  }).flatMap((entry) => {
    if (!entry.isFile()) return [];
    const match =
      /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/.exec(
        entry.name,
      );
    if (!match || sha256(match[1]) !== threadDigest) return [];
    return [{ file: path.join(entry.parentPath, entry.name), id: match[1] }];
  });
  if (matches.length !== 1 || realpathSync(matches[0].file) !== matches[0].file)
    throw new Error("Exact owned rollout missing, ambiguous, or linked.");
  const { file, id } = matches[0];
  let firstLine = Buffer.alloc(0);
  let complete = false;
  const result = await readStable(file, 16 * 1024 * 1024, (chunk) => {
    if (complete) return;
    const end = chunk.indexOf(10);
    firstLine = Buffer.concat([
      firstLine,
      end < 0 ? chunk : chunk.subarray(0, end),
    ]);
    if (firstLine.length > 64 * 1024)
      throw new Error("Rollout metadata exceeded its size bound.");
    complete = end >= 0;
  });
  const meta = JSON.parse(firstLine.toString("utf8"));
  if (
    !complete ||
    meta.type !== "session_meta" ||
    meta.payload?.id !== id ||
    !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(meta.payload.cli_version ?? "")
  )
    throw new Error(
      "Rollout metadata does not identify the selected thread and program version.",
    );
  return {
    threadSha256: threadDigest,
    sha256: result.sha256,
    agentVersion: meta.payload.cli_version,
  };
}

// CIM only selects candidates. Some Windows desktops cannot implement
// Win32_Process.GetOwnerSid even for the current user's own processes.
// Keep token data in the child. No user names, command lines or output assembly.
const windowsQuery = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$self = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($null -eq $self.User -or [Security.Principal.WindowsPrincipal]::new($self).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 1 }
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
if ($session -le 0) { exit 1 }
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\Farfold')
if ($null -eq $key) { exit 1 }
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;

public sealed class DesktopImage {
    [DllImport("kernel32.dll")]
    static extern SafeProcessHandle OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")]
    static extern uint WaitForSingleObject(SafeProcessHandle process, uint milliseconds);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(SafeProcessHandle process, int flags, StringBuilder path, ref int length);
    [DllImport("kernel32.dll")]
    static extern bool GetProcessTimes(SafeProcessHandle process, out long start, out long end, out long kernel, out long user);
    [DllImport("advapi32.dll")]
    static extern bool OpenProcessToken(SafeProcessHandle process, int access, out SafeAccessTokenHandle token);
    [DllImport("advapi32.dll")]
    static extern bool GetTokenInformation(SafeAccessTokenHandle token, int kind, IntPtr buffer, int capacity, out int length);

    static bool SameUser(SafeProcessHandle process, SecurityIdentifier expected) {
        const int TOKEN_QUERY = 8, TokenUser = 1, TokenElevation = 20;
        SafeAccessTokenHandle token;
        if (!OpenProcessToken(process, TOKEN_QUERY, out token)) throw new UnauthorizedAccessException();
        using (token) {
            // TOKEN_USER starts with a SID pointer. Keep its backing buffer
            // alive until SecurityIdentifier has copied and compared the SID.
            int capacity = 2 * IntPtr.Size + SecurityIdentifier.MaxBinaryLength;
            IntPtr buffer = Marshal.AllocHGlobal(capacity);
            try {
                int length;
                if (!GetTokenInformation(token, TokenUser, buffer, capacity, out length) ||
                    length < IntPtr.Size || length > capacity) throw new UnauthorizedAccessException();
                if (!expected.Equals(new SecurityIdentifier(Marshal.ReadIntPtr(buffer)))) return false;
                // TOKEN_ELEVATION is one DWORD. The fixed-size query can
                // reject the larger buffer length used for TokenUser above.
                return GetTokenInformation(token, TokenElevation, buffer, sizeof(int), out length) &&
                    length == sizeof(int) && Marshal.ReadInt32(buffer) == 0;
            } finally { Marshal.FreeHGlobal(buffer); }
        }
    }

    public readonly DateTime Started;
    public readonly string VisiblePath;

    public DesktopImage(int pid, int session, string name, SecurityIdentifier user, DateTime before, string expectedPath) {
        const int PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, SYNCHRONIZE = 0x100000;
        const uint WAIT_TIMEOUT = 258;
        using (var handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, false, pid))
        using (var process = Process.GetProcessById(pid)) {
            long created, end, kernel, cpu;
            if (handle.IsInvalid || process.SessionId != session ||
                !GetProcessTimes(handle, out created, out end, out kernel, out cpu))
                throw new InvalidOperationException();
            Started = DateTime.FromFileTimeUtc(created);
            // Reject a recycled PID before querying its token. A process that
            // exits during the PID-based window lookup also invalidates this pass.
            if (Started >= before) throw new InvalidOperationException();
            var image = new StringBuilder(32768);
            int length = image.Capacity;
            if (!QueryFullProcessImageName(handle, 0, image, ref length) ||
                !String.Equals(Path.GetFileName(image.ToString()), name, StringComparison.OrdinalIgnoreCase) ||
                !String.Equals(image.ToString(), expectedPath, StringComparison.OrdinalIgnoreCase) ||
                !SameUser(handle, user)) throw new UnauthorizedAccessException();
            if (String.Equals(name, "farfold.exe", StringComparison.OrdinalIgnoreCase) &&
                process.MainWindowHandle != IntPtr.Zero) VisiblePath = image.ToString();
            if (WaitForSingleObject(handle, 0) != WAIT_TIMEOUT) throw new InvalidOperationException();
        }
    }
}
'@
$install = $key.GetValue('InstallLocation')
if ($install -isnot [string] -or $install -notmatch '^"[^"]+"$') { exit 1 }
$appPath = [IO.Path]::Combine($install.Substring(1, $install.Length - 2), 'farfold.exe')
$shellPath = [IO.Path]::Combine([Environment]::GetFolderPath('Windows'), 'explorer.exe')
$desktop = $false
$apps = @()
$before = [DateTime]::UtcNow
foreach ($item in (Get-CimInstance Win32_Process -Property ProcessId,SessionId,Name -Filter "SessionId=$session AND (Name='farfold.exe' OR Name='explorer.exe')")) {
  if ($item.SessionId -ne $session -or $item.ProcessId -le 0 -or $item.Name -notin @('explorer.exe','farfold.exe')) { exit 1 }
  $expected = if ($item.Name -eq 'explorer.exe') { $shellPath } else { $appPath }
  $image = [DesktopImage]::new($item.ProcessId, $session, $item.Name, $self.User, $before, $expected)
  if ($item.Name -eq 'explorer.exe') { $desktop = $true; continue }
  if ($null -ne $image.VisiblePath) {
    $apps += @{ pid = $item.ProcessId; path = $image.VisiblePath; started = $image.Started.ToString('yyyy-MM-ddTHH:mm:ss.fffffffZ', [Globalization.CultureInfo]::InvariantCulture) }
  }
}
@{ desktop = $desktop; apps = $apps; binary = $key.GetValue('MainBinaryName')
  install = $install; version = $key.GetValue('DisplayVersion')
} | ConvertTo-Json -Compress -Depth 4
`;

export function readWindowsProcess(
  previous,
  run = spawnSync,
  root = process.env.SystemRoot,
) {
  const result = run(
    path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", windowsQuery],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 15000,
      windowsHide: true,
    },
  );
  if (result.error || result.signal || result.status !== 0)
    throw new Error("Windows desktop identity unavailable.");
  const current = windowsProcessIdentity(JSON.parse(result.stdout));
  if (previous && JSON.stringify(current) !== JSON.stringify(previous))
    throw new Error("Installed Windows process changed during observation.");
  return current;
}

const localPath = (file) =>
  typeof file === "string" &&
  /^[A-Za-z]:\\[^<>:"|?*\x00-\x1f/]+$/u.test(file) &&
  path.win32.normalize(file) === file;

export function windowsProcessIdentity({
  desktop,
  apps,
  install,
  version,
  binary,
}) {
  if (desktop !== true || !Array.isArray(apps) || apps.length !== 1)
    throw new Error(
      "Expected one running Farfold window on the current desktop.",
    );
  const [{ pid, started, path: installedPath }] = apps;
  if (
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    typeof started !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$/.test(started) ||
    !Number.isFinite(Date.parse(started)) ||
    !localPath(installedPath) ||
    binary !== "farfold.exe" ||
    path.win32.basename(installedPath) !== binary ||
    install !== '"' + path.win32.dirname(installedPath) + '"' ||
    typeof version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(version)
  )
    throw new Error(
      "Running Farfold does not match the per-user installation.",
    );
  return { installedPath, version, running: { pid, started } };
}

async function observeWindowsApp(installerPath) {
  if (!localPath(installerPath) || !/\.exe$/i.test(installerPath))
    throw new Error("Supply the original local Windows installer.");
  const before = readWindowsProcess();
  const { installedPath, version, running } = before;
  const manifest = path.join(
    path.dirname(installedPath),
    "release-manifest.json",
  );
  const files = [installedPath, installerPath, manifest];
  if (
    installedPath.toLowerCase() === installerPath.toLowerCase() ||
    files.some((file) => realpathSync(file) !== file)
  )
    throw new Error("Linked Windows package path.");
  const chunks = [];
  const evidence = [
    await readStable(installedPath, 1024 ** 3),
    await readStable(installerPath, 1024 ** 3),
    await readStable(manifest, 64 * 1024, (chunk) => chunks.push(chunk)),
  ];
  readWindowsProcess(before);
  if (
    JSON.parse(Buffer.concat(chunks).toString("utf8")).version !== version ||
    files.some(
      (file, i) =>
        realpathSync(file) !== file ||
        !sameFile(statSync(file), evidence[i].stat),
    )
  )
    throw new Error(
      "Installed Windows package changed or has the wrong version.",
    );
  return {
    observedAt: new Date().toISOString(),
    platform: "windows-x64",
    kernel: release(),
    app: { bundleId, version, binarySha256: evidence[0].sha256, installedPath },
    installerPath,
    installerSha256: evidence[1].sha256,
    // Compare all seven FILETIME digits above; retain the existing UTC
    // millisecond format required by the installed evidence schema.
    running: {
      pid: running.pid,
      started: new Date(running.started).toISOString(),
    },
    rollout: null,
  };
}

export async function observeInstalledApp(threadDigest, installerPath) {
  if (
    process.platform === "win32" &&
    process.arch === "x64" &&
    threadDigest === undefined
  )
    return observeWindowsApp(installerPath);
  if (installerPath !== undefined)
    throw new Error(
      "Windows installer observations require native Windows x64 without a thread override.",
    );
  if (
    process.platform !== "darwin" ||
    (threadDigest !== undefined && !/^[a-f0-9]{64}$/.test(threadDigest))
  )
    throw new Error(
      "Use observe-installed-app.mjs [owned-Codex-thread-SHA256] on macOS.",
    );
  const exe = await readStable(executable, 1024 * 1024 * 1024);
  const running = processIdentity(exe.stat.ino);
  text("/usr/bin/codesign", ["--verify", "--strict", "--deep", app]);
  const signature = spawnSync("/usr/bin/codesign", ["-d", "--verbose=4", app], {
    encoding: "utf8",
  });
  const cdHash = /^CDHash=([a-f0-9]{40})$/m.exec(signature.stderr ?? "")?.[1];
  if (
    signature.status !== 0 ||
    !cdHash ||
    !/^Identifier=ai\.farfold\.desktop$/m.test(signature.stderr)
  )
    throw new Error("Installed bundle signature identity unavailable.");
  const version = text("/usr/libexec/PlistBuddy", [
    "-c",
    "Print CFBundleShortVersionString",
    `${app}/Contents/Info.plist`,
  ]);
  const rollout =
    threadDigest === undefined ? null : await observeRollout(threadDigest);
  if (
    !sameFile(statSync(executable), exe.stat) ||
    JSON.stringify(processIdentity(exe.stat.ino)) !== JSON.stringify(running)
  )
    throw new Error("Formal application changed during observation.");
  return {
    observedAt: new Date().toISOString(),
    platform: `macos-${process.arch}`,
    kernel: release(),
    app: { bundleId, version, binarySha256: exe.sha256, installedPath: app },
    cdHash,
    running,
    rollout,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length > 3)
      throw new Error(
        "Supply only one installer path or owned thread SHA-256.",
      );
    if (process.platform === "win32") {
      const { app, installerSha256, platform, observedAt } =
        await observeInstalledApp(undefined, process.argv[2]);
      console.log(
        JSON.stringify(
          {
            platform,
            observedAt,
            version: app.version,
            binarySha256: app.binarySha256,
            installerSha256,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        JSON.stringify(await observeInstalledApp(process.argv[2]), null, 2),
      );
    }
  } catch (error) {
    // Do not print child-process output, rollout JSON, or account paths.
    console.error(
      error instanceof SyntaxError
        ? "Invalid evidence JSON."
        : error.code
          ? "Could not safely observe local evidence."
          : error.message,
    );
    process.exitCode = 1;
  }
}
