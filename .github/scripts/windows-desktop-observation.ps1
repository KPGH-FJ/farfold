using namespace System.Windows.Automation
param([switch]$Folders, [switch]$Draft)
# Only the blank Windows hosted runner for this one verified, unsigned build.
# This records an application outcome, never a user-device delivery receipt.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version Latest
$setupHash = '82b1efbfc83204da03638a38f5b41adaaef421d159676011229819ca17c96e97'
$mainHash = '1e18a1c68f8f51dac3367b58e63631fb11e6883e024d5aaadf38e0bc4ff3fea0'
$id = 'ai.farfold.desktop'
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
$report = [ordered]@{
    source = 'a9afd27f4d1f0703582c7abf06733953da789e72'
    installer = $setupHash
    application = $mainHash
    folders = [bool]$Folders
    build = [Environment]::OSVersion.Version.Build
    interactive = [Environment]::UserInteractive
    fresh = $false
    installed = $false
    shortcutVerified = $false
    startListed = $false
    processVerified = $false
    windowVerified = $false
    document = $false
    settingsInvoked = $false
    soundOff = $false
    permissionBefore = 'unobserved'
    testInvoked = $false
    firstResult = 'unobserved'
    lastResult = 'unobserved'
    exitedNormally = $false
    stage = 'preflight'
    failed = $false
}
function Assert-Owned([bool]$condition) {
    if (!$condition) {
        $report.callerLine = $MyInvocation.ScriptLineNumber
        $report.caller = [IO.Path]::GetFileName($MyInvocation.ScriptName)
        throw 'Desktop precondition or observation failed'
    }
}
function Get-Digest([string]$file) {
    $item = Get-Item -LiteralPath $file
    Assert-Owned (!$item.PSIsContainer -and !($item.Attributes -band [IO.FileAttributes]::ReparsePoint))
    return (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Read-Setting([string]$appId = $id) {
    $phase = 'activation'
    try {
        $manager = [Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
        $notifier = $manager::CreateToastNotifier($appId)
        $phase = 'setting'
        $setting = $notifier.get_Setting()
        if ($null -ne $setting) { return "setting-$([int]$setting)" }
        return 'setting-unknown'
    } catch {
        return ('{0}-0x{1:X8}' -f $phase, $_.Exception.GetBaseException().HResult)
    }
}
function Find-Named([string]$name) {
    $condition = [PropertyCondition]::new([AutomationElement]::NameProperty, $name)
    return $window.FindAll([TreeScope]::Descendants, $condition)
}
function Find-Button([string]$label) {
    $matchesFound = @(Find-Named $label | Where-Object { $_.Current.ControlType -eq [ControlType]::Button })
    Assert-Owned ($matchesFound.Count -le 1)
    if ($matchesFound.Count -eq 1 -and $matchesFound[0].Current.IsEnabled) { return $matchesFound[0] }
}
function Show-OwnedButton($button) {
    Assert-Owned (!$app.HasExited -and $window.Current.ProcessId -eq $app.Id)
    $scroll = $null
    if ($button.Current.IsOffscreen -and $button.TryGetCurrentPattern([ScrollItemPattern]::Pattern, [ref]$scroll)) {
        $scroll.ScrollIntoView()
        Start-Sleep -Milliseconds 300
    }
    Assert-Owned ($button.Current.IsEnabled)
}
function Invoke-OwnedButton($button) {
    Show-OwnedButton $button
    $button.GetCurrentPattern([InvokePattern]::Pattern).Invoke()
}
function Read-Label($labels) {
    foreach ($key in $labels.Keys) {
        if (@(Find-Named $labels[$key]).Count -gt 0) { return $key }
    }
    return 'unobserved'
}
$messages = [ordered]@{
    itemNotFound = '读取通知设置时，Windows 提示找不到所需项目。请从开始菜单打开已安装的 Farfold，再检查系统通知。'
    startFailed = '无法启动 Windows 桌面提醒。请从开始菜单重新打开 Farfold 后再检查。'
    settingFailed = '无法读取 Windows 通知设置。请在系统设置中检查通知后重试。'
    rejected = 'Windows 未能显示这条测试提醒。请检查系统通知设置后再试。'
    prepareFailed = '测试提醒未能准备好。请重新打开 Farfold 后再试。'
    denied = '系统尚未允许通知。请在提醒设置中检查许可后再测试。'
    submitted = '已交给系统，请查看是否收到。点击提醒可回到这里。'
    unknown = '尚不能确认系统是否收到这条测试提醒，没有自动重发。再次点击会发送一条新的测试提醒。'
    suppressed = '本次测试提醒未发送，提醒设置或窗口状态可能已变化。'
    unavailable = '系统通知暂不可用，请重新检查后再测试。'
    notSent = '本次测试提醒未发送，请重新检查后再测试。'
    preferencesUnavailable = '提醒设置未能读取，请重新检查设置后再测试。'
}
function Start-VerifiedApplication([bool]$fromFinish = $false) {
    $report.stage = 'launch'
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $null = [AutomationElement]::RootElement
    Assert-Owned ((Get-Digest $main) -ceq $mainHash)
    $entry = (New-Object -ComObject WScript.Shell).CreateShortcut($start)
    Assert-Owned ($entry.TargetPath -ieq $main -and !$entry.Arguments)
    if ($fromFinish) {
        Assert-Owned ($Draft -and $report.runChecked -and $report.wizardExitedNormally)
    } else {
        Assert-Owned ([Diagnostics.Process]::GetProcessesByName('farfold').Count -eq 0)
        Start-Process -FilePath $start -WorkingDirectory $destination
    }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 300
        $all = [Diagnostics.Process]::GetProcessesByName('farfold')
        if ($all.Count -eq 1) {
            Assert-Owned ($all[0].SessionId -eq $session -and $all[0].MainModule.FileName -ieq $main)
            $script:app = $all[0]
            $null = $app.Handle
        }
    } until ($app -or $timer.Elapsed.TotalSeconds -gt 25)
    Assert-Owned ($null -ne $app -and (Get-Digest $app.MainModule.FileName) -ceq $mainHash)
    $report.processVerified = $true
    $report.stage = 'window'
    do {
        Start-Sleep -Milliseconds 300
        $app.Refresh()
        Assert-Owned (!$app.HasExited)
    } until ($app.MainWindowHandle -ne [IntPtr]::Zero -or $timer.Elapsed.TotalSeconds -gt 45)
    $script:window = [AutomationElement]::FromHandle($app.MainWindowHandle)
    Assert-Owned ($window.Current.ProcessId -eq $app.Id -and $app.MainWindowTitle -ceq 'Farfold')
    $report.windowVerified = $true
}
function Get-WizardWindow {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 350
        Assert-Owned (!$wizard.HasExited -and $wizard.SessionId -eq $session -and $wizard.MainModule.FileName -ieq $setup)
        $owned = @([AutomationElement]::RootElement.FindAll([TreeScope]::Children,[PropertyCondition]::new([AutomationElement]::ProcessIdProperty,[int]$wizard.Id)) | Where-Object { $_.Current.IsEnabled -and !$_.Current.IsOffscreen })
    } until ($owned.Count -eq 1 -or $watch.Elapsed.TotalSeconds -gt 30)
    $report.installerWindows = $owned.Count
    Assert-Owned ($owned.Count -eq 1)
    return $owned[0]
}
function Read-WizardChildren($frame, $kind) {
    Assert-Owned ($frame.Current.ProcessId -eq $wizard.Id -and !$wizard.HasExited)
    return $frame.FindAll([TreeScope]::Descendants,[PropertyCondition]::new([AutomationElement]::ControlTypeProperty,$kind))
}
function Invoke-WizardStep([string]$regex) {
    $waitForPage = [Diagnostics.Stopwatch]::StartNew()
    do {
        $frame = Get-WizardWindow
        $buttons = @(Read-WizardChildren $frame ([ControlType]::Button) | Where-Object { $_.Current.Name -match $regex -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen })
    } until ($buttons.Count -eq 1 -or $waitForPage.Elapsed.TotalSeconds -gt 26)
    $report.buttonCount = $buttons.Count
    $report.knownStep = @('安装','下一步','完成','关闭','继续') | Where-Object {
        $prefix = '^' + $_
        @(Read-WizardChildren $frame ([ControlType]::Button) | Where-Object { $_.Current.Name -match $prefix }).Count -gt 0
    }
    Assert-Owned ($buttons.Count -eq 1 -and $buttons[0].Current.ProcessId -eq $wizard.Id)
    $buttons[0].GetCurrentPattern([InvokePattern]::Pattern).Invoke()
    Start-Sleep -Milliseconds 600
}
function Test-InteractiveSetup {
    $report.stage = 'language'
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    Assert-Owned ($report.fresh -and !(Test-Path -LiteralPath $destination) -and (Get-Digest $setup) -ceq $setupHash)
    $wizard = Start-Process -FilePath $setup -PassThru
    # Keep the original process handle alive through exit-code inspection.
    $null = $wizard.Handle
    $dialog = Get-WizardWindow
    Assert-Owned ($dialog.Current.Name -ceq 'Installer Language')
    $choices = @(Read-WizardChildren $dialog ([ControlType]::ComboBox))
    Assert-Owned ($choices.Count -eq 1)
    $dropdown = $choices[0].GetCurrentPattern([ExpandCollapsePattern]::Pattern)
    $dropdown.Expand()
    Start-Sleep -Milliseconds 450
    $options = @(Read-WizardChildren $choices[0] ([ControlType]::ListItem))
    $report.options = $options.Count
    $chinese = @($options | Where-Object { $_.Current.Name -ceq '中文(简体)' })
    Assert-Owned ($chinese.Count -eq 1)
    $chinese[0].GetCurrentPattern([SelectionItemPattern]::Pattern).Select()
    if ($dropdown.Current.ExpandCollapseState -ne [ExpandCollapseState]::Collapsed) { $dropdown.Collapse() }
    Invoke-WizardStep '^OK$'
    $report.stage = 'welcome'
    Invoke-WizardStep '^下一步'
    $report.chineseWizard = $true
    $report.stage = 'destination'
    $frame = Get-WizardWindow
    $dirs = @(Read-WizardChildren $frame ([ControlType]::Edit) | Where-Object { !$_.Current.IsOffscreen })
    $report.directoryCount = $dirs.Count
    Assert-Owned ($dirs.Count -eq 1 -and $dirs[0].GetCurrentPattern([ValuePattern]::Pattern).Current.Value -ieq $destination)
    Assert-Owned (!(Test-Path -LiteralPath $destination))
    $report.defaultPath = $true
    # This NSIS build still defines the Start menu page but skips it at runtime.
    $report.directoryNext = @(Read-WizardChildren $frame ([ControlType]::Button) | Where-Object { $_.Current.Name -match '^下一步' -and $_.Current.IsEnabled }).Count -eq 1
    Invoke-WizardStep '^(安装|下一步)'
    $report.stage = 'finish'
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        $frame = Get-WizardWindow
        $run = @(Read-WizardChildren $frame ([ControlType]::CheckBox) | Where-Object { $_.Current.Name -match '^运行 Farfold' })
        $continue = @(Read-WizardChildren $frame ([ControlType]::Button) | Where-Object { $_.Current.Name -match '^下一步' -and $_.Current.IsEnabled })
        if ($run.Count -eq 0 -and $continue.Count -eq 1 -and (Test-Path -LiteralPath $main)) {
            Assert-Owned ((Get-Digest $main) -ceq $mainHash)
            Invoke-WizardStep '^下一步'
        }
    } until ($run.Count -ge 1 -or $wait.Elapsed.TotalSeconds -gt 50)
    $report.mainExists = Test-Path -LiteralPath $main -PathType Leaf
    $report.runCount = $run.Count
    Assert-Owned ($run.Count -eq 1 -and (Get-Digest $main) -ceq $mainHash)
    $startOption = $run[0].GetCurrentPattern([TogglePattern]::Pattern)
    $report.runChecked = $startOption.Current.ToggleState -eq [ToggleState]::On
    Assert-Owned ($report.runChecked -and [Diagnostics.Process]::GetProcessesByName('farfold').Count -eq 0)
    $report.stage = 'closeWizard'
    $lastPage = Get-WizardWindow
    $finish = @(Read-WizardChildren $lastPage ([ControlType]::Button) | Where-Object { $_.Current.Name -match '^完成' -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen })
    Assert-Owned ($finish.Count -eq 1 -and $finish[0].Current.ProcessId -eq $wizard.Id)
    $report.defaultButton = $finish[0].Current.AutomationId -ceq '1'
    $report.desktopShortcut = @(Read-WizardChildren $lastPage ([ControlType]::CheckBox) | Where-Object { $_.Current.Name -match '桌面' -and $_.GetCurrentPattern([TogglePattern]::Pattern).Current.ToggleState -eq [ToggleState]::On }).Count -eq 1
    Add-Type -AssemblyName System.Windows.Forms
    $finish[0].SetFocus()
    Start-Sleep -Milliseconds 400
    $focused = [AutomationElement]::FocusedElement
    Assert-Owned ($focused.Current.ProcessId -eq $wizard.Id -and $focused.Current.Name -match '^完成' -and [Automation]::Compare($focused,$finish[0]))
    [System.Windows.Forms.SendKeys]::SendWait(' ')
    $stopwatch = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 350
        $wizard.Refresh()
    } until ($wizard.HasExited -or $stopwatch.Elapsed.TotalSeconds -gt 24)
    $report.wizardExited = $wizard.HasExited
    if ($report.wizardExited) {
        $report.wizardExitCode = $wizard.ExitCode
    } else {
        $report.ownWindows = [AutomationElement]::RootElement.FindAll([TreeScope]::Children,[PropertyCondition]::new([AutomationElement]::ProcessIdProperty,[int]$wizard.Id)).Count
        $report.appCount = [Diagnostics.Process]::GetProcessesByName('farfold').Count
        $report.responding = $wizard.Responding
        $report.startShortcut = Test-Path -LiteralPath $start
        $report.desktopExists = Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Farfold.lnk')
        $visible = Get-WizardWindow
        $report.stillOnFinish = @(Read-WizardChildren $visible ([ControlType]::Button) | Where-Object { $_.Current.Name -match '^完成' -and $_.Current.IsEnabled }).Count -gt 0
        $report.otherActions = @(Read-WizardChildren $visible ([ControlType]::Button) | Where-Object { $_.Current.IsEnabled -and !$_.Current.IsOffscreen }).Count
    }
    Assert-Owned ($report.wizardExited -and $wizard.ExitCode -eq 0)
    $report.wizardExitedNormally = $true
}
function Wait-TrialInput {
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 350
        Assert-Owned (!$app.HasExited -and $window.Current.ProcessId -eq $app.Id)
        $areas = @(Find-Named '对话内容' | Where-Object { $_.Current.ControlType -eq [ControlType]::Edit -and $_.Current.IsEnabled })
    } until ($areas.Count -eq 1 -or $wait.Elapsed.TotalSeconds -gt 24)
    $report.editCount = $areas.Count
    Assert-Owned ($areas.Count -eq 1)
    $pattern = $areas[0].GetCurrentPattern([ValuePattern]::Pattern)
    Assert-Owned (!$pattern.Current.IsReadOnly)
    return $pattern
}
function Test-TrialDraft {
    # Only the fresh installed app. Never dispatch a key, launch an Agent, or submit a message.
    $report.stage = 'blankDraft'
    $field = Wait-TrialInput
    Assert-Owned ($field.Current.Value -ceq '')
    $report.draftInitiallyBlank = $true
    $report.stage = 'writeDraft'
    $sample = '内部试用 Windows 草稿 ' + [Guid]::NewGuid().ToString('N')
    $field.SetValue($sample)
    Start-Sleep -Milliseconds 2000
    Assert-Owned ($field.Current.Value -ceq $sample)
    $report.draftEntered = $true
    $report.stage = 'exitWithDraft'
    Assert-Owned (!$app.HasExited -and $app.MainModule.FileName -ieq $main -and $app.CloseMainWindow())
    Assert-Owned ($app.WaitForExit(30000) -and $app.ExitCode -eq 0)
    $report.draftExitedNormally = $true
    $script:app = $null
    $script:window = $null
    $report.processVerified = $false
    $report.windowVerified = $false
    Start-VerifiedApplication
    $report.stage = 'readDraft'
    $again = Wait-TrialInput
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 450
        $report.draftRestored = $again.Current.Value -ceq $sample
    } until ($report.draftRestored -or $wait.Elapsed.TotalSeconds -gt 12)
    Assert-Owned ($report.draftRestored)
    $report.stage = 'close'
}
$app = $null
try {
    Assert-Owned ($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and
        $env:GITHUB_REPOSITORY -ceq 'KPGH-FJ/farfold' -and $env:GITHUB_ACTOR -ceq 'flynvn' -and
        $env:GITHUB_REF -ceq 'refs/heads/codex/windows-verify-20261214' -and $report.interactive -and $session -gt 0)
    Assert-Owned (@(Get-Process explorer | Where-Object SessionId -eq $session).Count -gt 0)
    Assert-Owned ([Diagnostics.Process]::GetProcessesByName('farfold').Count -eq 0)
    $task = Join-Path $env:RUNNER_TEMP ('observation-' + [Guid]::NewGuid().ToString('N'))
    $destination = Join-Path $task 'installed'
    $main = Join-Path $destination 'farfold.exe'
    $start = Join-Path ([Environment]::GetFolderPath('Programs')) 'Farfold.lnk'
    foreach ($path in @($task, $start, (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Farfold.lnk'),
        (Join-Path $env:APPDATA $id), (Join-Path $env:LOCALAPPDATA $id), (Join-Path $env:LOCALAPPDATA 'Farfold'))) {
        Assert-Owned (!(Test-Path -LiteralPath $path))
    }
    foreach ($root in @('HKCU:\Software', 'HKLM:\Software', 'HKLM:\Software\WOW6432Node')) {
        Assert-Owned (!(Test-Path -LiteralPath "$root\Classes\AppUserModelId\$id"))
        $uninstall = "$root\Microsoft\Windows\CurrentVersion\Uninstall"
        if (Test-Path -LiteralPath $uninstall) {
            foreach ($key in Get-ChildItem -LiteralPath $uninstall) {
                Assert-Owned ($key.PSChildName -ine 'Farfold' -and $key.GetValue('DisplayName') -ine 'Farfold')
            }
        }
    }
    $runtimeVersion = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv
    $runtime = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) "Microsoft\EdgeWebView\Application\$runtimeVersion\msedgewebview2.exe"
    Assert-Owned (Test-Path -LiteralPath $runtime -PathType Leaf)
    $report.fresh = $true
    $report.stage = 'installation'
    $setup = Join-Path $env:RUNNER_TEMP 'selected-installer\Farfold_0.1.7_x64-setup.exe'
    Assert-Owned ((Get-Digest $setup) -ceq $setupHash)
    if ($Draft) {
        $destination = Join-Path $env:LOCALAPPDATA 'Farfold'
        $main = Join-Path $destination 'farfold.exe'
        Test-InteractiveSetup
    } else {
        $shared = Get-Digest '.github/scripts/windows-job-query-observer.py'
        $record = Join-Path $task 'receipt'
        New-Item -ItemType Directory -Path $task | Out-Null
        & python -I -S -B .github/scripts/windows-install-owned.py --phase install --executable $setup --install-dir $destination --exe-sha256 $setupHash --shared-sha256 $shared --timeout 180 --expected-exit 0 --output $record *> $null
        Assert-Owned ($LASTEXITCODE -eq 0)
        $install = Get-Content -LiteralPath (Join-Path $record 'result.json') -Raw | ConvertFrom-Json
        Assert-Owned ($install.passed -and !$install.forced -and $install.terminalProof -and $install.handlesClosed -and $install.naturalExitCode -eq 0)
    }
    Assert-Owned ((Get-Digest $main) -ceq $mainHash)
    if (!$Draft) { Assert-Owned ([Diagnostics.Process]::GetProcessesByName('farfold').Count -eq 0) }
    $report.installed = $true
    $report.stage = 'shortcut'
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($start)
    $shell = New-Object -ComObject Shell.Application
    $item = $shell.Namespace((Split-Path $start)).ParseName('Farfold.lnk')
    Assert-Owned ($link.TargetPath -ieq $main -and !$link.Arguments -and $item.ExtendedProperty('System.AppUserModel.ID') -ceq $id)
    $report.shortcutVerified = $true
    try {
        $report.startListed = @(Get-StartApps | Where-Object AppID -ceq $id).Count -eq 1
    } catch { $report.startListed = $null }
    Start-VerifiedApplication -fromFinish ([bool]$Draft)
    if ($Draft) {
        $report.launchedByInstaller = $true
        Assert-Owned (!$Folders)
        Test-TrialDraft
    } elseif ($Folders) {
        $report.gitOverride = @(Get-ChildItem Env: | Where-Object { $_.Name -like 'GIT_*' -and $_.Name -notin @('GIT_EDITOR','GIT_PAGER','GIT_SEQUENCE_EDITOR','GIT_TERMINAL_PROMPT') }).Count -gt 0
        . "$PSScriptRoot/windows-folder-observation.ps1"
        Invoke-WorktreeObservation
    } else {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $report.stage = 'openSettings'
        $doc = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty, [ControlType]::Document)
        $expanded = $false
        $timer.Restart()
        do {
            Start-Sleep -Milliseconds 500
            $report.document = $null -ne $window.FindFirst([TreeScope]::Descendants, $doc)
            $settings = Find-Button '设置'
            if (!$settings -and !$expanded) {
                $expand = Find-Button '展开导航'
                if ($expand) { Invoke-OwnedButton $expand; $expanded = $true }
            }
        } until ($settings -or $timer.Elapsed.TotalSeconds -gt 45)
        Assert-Owned ($null -ne $settings)
        Invoke-OwnedButton $settings
        $report.settingsInvoked = $true
        $report.stage = 'testButton'
        $timer.Restart()
        do {
            Start-Sleep -Milliseconds 500
            $test = Find-Button '发送测试提醒'
        } until ($test -or $timer.Elapsed.TotalSeconds -gt 30)
        Assert-Owned ($null -ne $test)
        Show-OwnedButton $test
        $timer.Restart()
        do {
            Start-Sleep -Milliseconds 300
            $report.soundOff = @(Find-Named '当前声音已关闭，这条测试提醒不会请求响铃。').Count -gt 0
        } until ($report.soundOff -or $timer.Elapsed.TotalSeconds -gt 5)
        Assert-Owned ($report.soundOff -and (Read-Label $messages) -eq 'unobserved')
        $report.permissionBefore = Read-Label ([ordered]@{
            unknown = '系统通知许可尚未确认，请重新检查。'
            allowed = '系统已允许通知。'
            denied = '系统未允许通知。请在系统设置中允许 Farfold 通知，再重新检查。'
        })
        $report.stage = 'readOutcome'
        Invoke-OwnedButton $test
        $report.testInvoked = $true
        $timer.Restart()
        do {
            Start-Sleep -Milliseconds 800
            $outcome = Read-Label $messages
            if ($outcome -ne 'unobserved' -and $report.firstResult -eq 'unobserved') { $report.firstResult = $outcome }
            $report.lastResult = $outcome
        } until ($timer.Elapsed.TotalSeconds -gt 20)
        Assert-Owned ($report.lastResult -ne 'unobserved')
        $report.stage = 'close'
    }
} catch {
    $report.failed = $true
    $report.errorScript = [IO.Path]::GetFileName($_.InvocationInfo.ScriptName)
    $report.errorLine = $_.InvocationInfo.ScriptLineNumber
    $report.errorType = $_.Exception.GetBaseException().GetType().Name
} finally {
    if ($app -and $report.processVerified) {
        try {
            $app.Refresh()
            if (!$app.HasExited -and $app.MainModule.FileName -ieq $main -and $app.CloseMainWindow() -and $app.WaitForExit(30000)) {
                $report.exitedNormally = $app.ExitCode -eq 0
            }
        } catch { $report.failed = $true }
    }
    if (!$report.exitedNormally) { $report.failed = $true }
    if (!$report.failed) { $report.stage = 'observed' }
    Write-Output ('DESKTOP_OBSERVATION ' + ($report | ConvertTo-Json -Compress))
}
if ($report.shortcutVerified) {
    try {
        $listed = @(Get-StartApps | Where-Object AppID -ceq $id).Count -eq 1
        Write-Output ('START_LISTED_AFTER ' + $listed)
    } catch { Write-Output 'START_LISTED_AFTER unobserved' }
    Write-Output ('INDEPENDENT_QUERY ' + (Read-Setting))
    # Read settings only for named built-in applications present in this
    # ephemeral runner's Start list. No notifications, activation or writes.
    if (!$Folders) {
        try {
            $listedIds = @(Get-StartApps | ForEach-Object { $_.AppID })
            $controls = [ordered]@{
                explorer = 'Microsoft.Windows.Explorer'
                shell = 'Microsoft.Windows.PowerShell'
                settings = 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel'
                server = 'Microsoft.Windows.ServerManager'
            }
            foreach ($key in $controls.Keys) {
                if ($listedIds -contains $controls[$key]) {
                    Write-Output ('CONTROL_QUERY ' + $key + ' ' + (Read-Setting $controls[$key]))
                }
            }
        } catch { Write-Output 'CONTROL_QUERY unavailable' }
    }
}
if ($report.failed) { exit 1 }
