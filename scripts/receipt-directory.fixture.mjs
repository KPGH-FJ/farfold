import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A private run may need setup plus four separate production PowerShell ACL
// checks. Keep the per-process limits and the ordinary test budget elsewhere.
export const privateReceiptOptions =
  process.platform === "win32" ? { timeout: 60_000 } : {};

export function receiptRoot(
  roots,
  { privateRun = false, extraGrant = false } = {},
) {
  // Windows TEMP can contain an 8.3 alias. Only canonicalize the fixture
  // parent, never an evidence path passed to the reader under test.
  const root = mkdtempSync(
    join(realpathSync.native(tmpdir()), "farfold-receipt-"),
  );
  roots.push(root);
  if (!privateRun) return root;
  if (process.platform !== "win32") {
    mkdirSync(join(root, "output/private/run"), {
      recursive: true,
      mode: 0o700,
    });
    return root;
  }

  // Create the three empty descendants with their own security descriptors.
  // Never change a pre-existing directory or use the runner's default owner.
  const create = `
$ErrorActionPreference = 'Stop'
$dir = (Get-Location).ProviderPath
if ([IO.Path]::GetFileName($dir) -notmatch '^farfold-receipt-[a-z0-9]{6}$' -or
    ([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) -or
    [IO.Directory]::GetFileSystemEntries($dir).Length) { exit 1 }
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($user)
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
  $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
foreach ($part in 'output', 'private', 'run') {
  $dir = [IO.Path]::Combine($dir, $part)
  if (Test-Path -LiteralPath $dir) { exit 1 }
  if (${extraGrant ? "$true" : "$false"} -and $part -eq 'run') {
    $everyone = [Security.Principal.SecurityIdentifier]::new('S-1-1-0')
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      $everyone, 'ReadAttributes', 'Allow'))
  }
  [void][IO.Directory]::CreateDirectory($dir, $acl)
  if ([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
}
`;
  execFileSync(
    join(
      process.env.SystemRoot,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    ["-NoProfile", "-NonInteractive", "-Command", create],
    { cwd: root, stdio: "pipe", timeout: 10_000 },
  );
  return root;
}
