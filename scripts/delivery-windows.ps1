# Windows x64. Only the checked candidate can produce a public delivery record.
$ErrorActionPreference = 'Stop'
$timer = [System.Diagnostics.Stopwatch]::StartNew()
$stage = '15'
try {
  Remove-Item Env:GITHUB_OUTPUT, Env:GITHUB_STEP_SUMMARY, Env:GITHUB_ENV, Env:GITHUB_STATE, Env:GITHUB_PATH -ErrorAction SilentlyContinue
  $fixturePython = (Get-Command python.exe -CommandType Application -ErrorAction Stop).Source
  & $fixturePython -c "import sys; assert sys.version_info >= (3, 9)" *> $null
  if ($LASTEXITCODE -ne 0) {
    $status = $LASTEXITCODE
    Write-Output ("step=15 ms={0} exit=failure" -f $timer.ElapsedMilliseconds)
    exit $status
  }
  $stage = '17'
  $timer.Restart()
  $head = (git rev-parse HEAD 2>$null).Trim()
  if ($LASTEXITCODE -ne 0 -or $head -cne $env:GITHUB_SHA) {
    Write-Output ("step=17 ms={0} exit=1" -f $timer.ElapsedMilliseconds)
    exit 1
  }
  $stage = '16'
  $timer.Restart()
  # Treat Node output as plain text, never as PowerShell streams.
  $start = [System.Diagnostics.ProcessStartInfo]::new()
  $start.FileName = @(Get-Command node.exe -CommandType Application -ErrorAction Stop)[0].Source
  $start.WorkingDirectory = (Get-Location).Path
  $start.UseShellExecute = $false
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  foreach ($arg in @('scripts/delivery-check.mjs', 'public', 'affected-windows', (Join-Path $env:RUNNER_TEMP 'delivery-windows.json'), $env:DELIVERY_BASE)) {
    $start.ArgumentList.Add($arg)
  }
  $child = [System.Diagnostics.Process]::Start($start)
  try {
    $discard = $child.StandardError.BaseStream.CopyToAsync([System.IO.Stream]::Null)
    while ($null -ne ($row = $child.StandardOutput.ReadLine())) {
      if ($row -cmatch '\Astep=(0[0-9]|1[0-4]) ms=[0-9]{1,9} exit=(0|1|2|101|failure|error|signal|invalid|deferred)\z') { Write-Output $row }
      if ($row -cmatch '\Arust-case=[1-9][0-9]{0,4}\z') { Write-Output $row }
    }
    $child.WaitForExit()
    $null = $discard.GetAwaiter().GetResult()
    exit $child.ExitCode
  } finally {
    $child.Dispose()
  }
} catch {
  Write-Output ("step={0} ms={1} exit=error" -f $stage, $timer.ElapsedMilliseconds)
  exit 1
}
