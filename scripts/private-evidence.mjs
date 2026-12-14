import { spawnSync } from "node:child_process";
import { lstat, mkdir, realpath } from "node:fs/promises";
import path from "node:path";

// Also reject case aliases on case-insensitive volumes. Only the exact
// lower-case spelling is covered by the repository ignore rule everywhere.
export const privateEvidence = (relative) =>
  /^output\/private(?:\/|$)/i.test(relative);

// POSIX mode bits do not represent Windows access grants. Query the current
// identity and inherited rules in one call. Do not copy names into diagnostics
// or change ACLs. System and local administrators already control the machine.
// A parent pwsh session can leave Windows PowerShell unable to autoload
// Get-Acl. Read the same owner and DACL directly, without importing modules.
const windowsPermissions = `
$ErrorActionPreference = 'Stop'
$owner = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$trusted = @($owner, 'S-1-5-18', 'S-1-5-32-544')
$paths = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
$sections = [Security.AccessControl.AccessControlSections]'Owner, Access'
foreach ($item in $paths) {
  $attributes = [IO.File]::GetAttributes($item)
  if ($attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
  if ($attributes -band [IO.FileAttributes]::Directory) {
    $acl = [IO.Directory]::GetAccessControl($item, $sections)
  } else {
    $acl = [IO.File]::GetAccessControl($item, $sections)
  }
  if ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $owner) { exit 1 }
  $rules = $acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])
  if ($rules.Count -eq 0) { exit 1 }
  foreach ($rule in $rules) {
    if ($rule.AccessControlType -eq 'Allow' -and $trusted -notcontains $rule.IdentityReference.Value) { exit 1 }
  }
}
`;

function runWindows(command, input) {
  const executable = path.join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  // Only fixed code goes on the command line. Never forward PowerShell
  // diagnostics containing private paths or receipt contents.
  const result = spawnSync(
    executable,
    ["-NoProfile", "-NonInteractive", "-Command", command],
    {
      input,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 10000,
    },
  );
  if (result.error || result.status !== 0)
    throw new Error("unsafe-private-acl");
}

function checkAccess(paths) {
  if (process.platform === "win32") {
    runWindows(
      windowsPermissions,
      Buffer.from(JSON.stringify(paths)).toString("base64"),
    );
  } else if (process.platform === "darwin") {
    // macOS can grant access via an extended ACL even on a mode-0700 directory.
    const checked = spawnSync("/bin/ls", ["-lde", ...paths], {
      stdio: "pipe",
      encoding: "utf8",
    });
    if (
      checked.status !== 0 ||
      checked.stderr ||
      /^\s*\d+: .*\ballow\b/m.test(checked.stdout)
    )
      throw new Error("unsafe-private-acl");
  }
}

// Use an owned, quiescent checkout. Check ancestors before creating a child,
// never follow a link, and never repair or reuse someone else's run directory.
export async function checkPrivatePath(
  root,
  relative,
  { directory = false, create = false, newLeaf = false } = {},
) {
  const parts = relative.split("/");
  if (
    !relative.startsWith("output/private/") ||
    parts.length < (directory ? 3 : 4) ||
    parts.some(
      (part) =>
        !part || [".", ".."].includes(part) || /[\\\x00-\x1f]/.test(part),
    ) ||
    (process.platform !== "win32" && !process.getuid)
  )
    throw new Error("unsafe-private-path");

  const inspected = [];
  let file = root;
  for (const [index, part] of parts.entries()) {
    file = path.join(file, part);
    const leaf = index === parts.length - 1;
    if (leaf && newLeaf) {
      try {
        await lstat(file);
      } catch (error) {
        if (error.code === "ENOENT") break; // caller must create exclusively
        throw error;
      }
      throw new Error("private-target-exists");
    }
    if (create && directory) {
      if (index) checkAccess([inspected.at(-1)]);
      try {
        await mkdir(file, { mode: 0o700 });
      } catch (error) {
        if (leaf || error.code !== "EEXIST") throw error;
      }
    }
    const entry = await lstat(file);
    const regular = leaf && !directory;
    if (
      (process.getuid &&
        (entry.uid !== process.getuid() ||
          (entry.mode & (index === 0 ? 0o022 : 0o077)) !== 0)) ||
      (regular ? !entry.isFile() || entry.nlink !== 1 : !entry.isDirectory()) ||
      (await realpath(file)) !== file
    )
      throw new Error("unsafe-private-path");
    inspected.push(file);
  }
  checkAccess(inspected);
}

// Elevated Windows sessions can assign Administrators as the default file
// owner, making a sealed receipt unreadable under the owner check above.
// Set the descriptor atomically on a new file only. Keep one exclusive handle
// from creation through the final byte. Never change an existing object's ACL.
const createReceipt = `
$ErrorActionPreference = 'Stop'
$parts = [Console]::In.ReadToEnd().Split(':')
if ($parts.Length -ne 3) { exit 1 }
$file = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[0]))
$bytes = [Convert]::FromBase64String($parts[2])
if ($bytes.Length -ne [int]$parts[1] -or [IO.Path]::GetFullPath($file) -cne $file) { exit 1 }
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$security = [Security.AccessControl.FileSecurity]::new()
$security.SetOwner($user)
$security.SetAccessRuleProtection($true, $false)
$security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user,'FullControl','Allow'))
$stream = [IO.FileStream]::new($file, [IO.FileMode]::CreateNew,
  [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None,
  4096, [IO.FileOptions]::None, $security)
try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
`;

export async function writeWindowsReceipt(root, relative, contents) {
  const target = path.join(root, relative);
  if (
    process.platform !== "win32" ||
    !target.isWellFormed() ||
    relative
      .split("/")
      .some(
        (part) =>
          /[:<>"|?*]|[. ]$/.test(part) ||
          /^(?:con|prn|aux|nul|conin[$]|conout[$]|(?:com|lpt)[0-9¹²³]) *(?:[.]|$)/i.test(
            part,
          ),
      )
  )
    throw new Error("unsafe-private-path");
  await checkPrivatePath(root, relative, { newLeaf: true });
  const file = Buffer.from(target).toString("base64");
  const bytes = Buffer.from(contents);
  runWindows(
    createReceipt,
    [file, bytes.length, bytes.toString("base64")].join(":"),
  );
  await checkPrivatePath(root, relative);
}
