using namespace System.Windows.Automation
# Use only the runner's new local fixture. No remote, agent, adoption or deletion.
function Wait-Button([string]$label) {
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 400
        $button = Find-Button $label
        if (!$button -and $label -ceq '目标父文件夹') { $button = Find-Button '选择目标父文件夹' }
    } until ($null -ne $button -or $wait.Elapsed.TotalSeconds -gt 25)
    Assert-Owned ($null -ne $button)
    return $button
}
function Set-OwnedText($control, [string]$value) {
    Assert-Owned (!$app.HasExited -and $window.Current.ProcessId -eq $app.Id -and $control.Current.IsEnabled)
    $pattern = $control.GetCurrentPattern([ValuePattern]::Pattern)
    Assert-Owned (!$pattern.Current.IsReadOnly)
    $pattern.SetValue($value)
    Start-Sleep -Milliseconds 300
    Assert-Owned ($pattern.Current.Value -ceq $value)
}
function Set-FormField([string]$name, [string]$text) {
    $items = @(Find-Named $name | Where-Object { $_.Current.ControlType -eq [ControlType]::Edit })
    Assert-Owned ($items.Count -eq 1)
    Show-OwnedButton $items[0]
    Set-OwnedText $items[0] $text
}
function Select-OwnedFolder([string]$buttonName, [string]$directory) {
    Assert-Owned (($directory -ceq $repo -or $directory -ceq $parentDir) -and (Test-Path -LiteralPath $directory -PathType Container))
    $pidCondition = [PropertyCondition]::new([AutomationElement]::ProcessIdProperty,[int]$app.Id)
    $classCondition = [PropertyCondition]::new([AutomationElement]::ClassNameProperty,'#32770')
    $both = [AndCondition]::new($pidCondition,$classCondition)
    $root = [AutomationElement]::RootElement
    Assert-Owned ($null -eq $root.FindFirst([TreeScope]::Children,$both))
    Invoke-OwnedButton (Wait-Button $buttonName)
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 400
        $dialogs = $root.FindAll([TreeScope]::Children,$both)
        if ($dialogs.Count -eq 0) { $dialogs = $window.FindAll([TreeScope]::Descendants,$both) }
    } until ($dialogs.Count -gt 0 -or $wait.Elapsed.TotalSeconds -gt 20)
    Assert-Owned ($dialogs.Count -eq 1)
    $picker = $dialogs[0]
    Assert-Owned ($picker.Current.ProcessId -eq $app.Id)
    $closed = $false
    try {
        # Native file picker buttons and its file-name edit can be absent from
        # the UI Automation view. Only navigate inside the verified shell picker.
        $hwnd = [IntPtr]$picker.Current.NativeWindowHandle
        Assert-Owned ($hwnd -ne [IntPtr]::Zero)
        Start-Sleep -Milliseconds 500
        $report.addressForeground = [PickerFocus]::GetForegroundWindow() -eq $hwnd
        Assert-Owned $report.addressForeground
        $report.hasConfirm = [PickerFocus]::GetDlgItem($hwnd,1) -ne [IntPtr]::Zero
        $report.hasNameCombo = [PickerFocus]::GetDlgItem($hwnd,1148) -ne [IntPtr]::Zero
        $report.initialEdit = [PickerFocus]::OwnEdit($hwnd)
        # Common dialog initially focuses the folder field.
        if (!$report.initialEdit -or ![PickerFocus]::IsNameField($hwnd)) {
            [System.Windows.Forms.SendKeys]::SendWait('%d')
            Start-Sleep -Milliseconds 500
            $report.method = 'address'
        } else { $report.method = 'filename' }
        $report.focusIsEdit = [PickerFocus]::OwnEdit($hwnd)
        Assert-Owned ($report.focusIsEdit -and $directory -cmatch '^[A-Za-z]:\\[a-zA-Z0-9 _\\.-]+$')
        [System.Windows.Forms.SendKeys]::SendWait('^a')
        Assert-Owned ([PickerFocus]::OwnEdit($hwnd))
        [System.Windows.Forms.SendKeys]::SendWait($directory)
        Start-Sleep -Milliseconds 400
        Assert-Owned ([PickerFocus]::OwnEdit($hwnd))
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        Start-Sleep -Milliseconds 1100
        if ([PickerFocus]::GetForegroundWindow() -eq $hwnd) {
            $named = @($picker.FindAll([TreeScope]::Descendants,[Condition]::TrueCondition) | Where-Object { $_.Current.Name -like "*$directory*" -or $_.Current.Name -ceq (Split-Path $directory -Leaf) })
            $report.addressReadback = $named.Count -gt 0
            Assert-Owned ($report.addressReadback -and [PickerFocus]::GetForegroundWindow() -eq $hwnd)
            Assert-Owned ([PickerFocus]::ConfirmFolder($hwnd))
        }
        $wait.Restart()
        do {
            Start-Sleep -Milliseconds 350
            $closed = $null -eq $root.FindFirst([TreeScope]::Children,$both) -and $null -eq $window.FindFirst([TreeScope]::Descendants,$both)
        } until ($closed -or $wait.Elapsed.TotalSeconds -gt 8)
        Assert-Owned $closed
    } finally {
        if (!$closed -and !$app.HasExited -and $picker.Current.ProcessId -eq $app.Id) {
            $picker.GetCurrentPattern([WindowPattern]::Pattern).Close()
            Start-Sleep -Milliseconds 650
        }
    }
}
function Test-PathShown([string]$expected) {
    foreach ($name in @($expected, ('\\?\' + $expected))) {
        if (@(Find-Named $name).Count -gt 0) { return $true }
    }
    # Chromium can expose the enclosing label as the button name.
    $documents = $window.FindAll([TreeScope]::Descendants, [PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::Document))
    foreach ($document in $documents) {
        $text = $null
        if ($document.TryGetCurrentPattern([TextPattern]::Pattern, [ref]$text)) {
            $visible = $text.DocumentRange.GetText(65536)
            $boundary = '(?m)(?:^|\s)(?:\\\\\?\\)?' + [regex]::Escape($expected) + '(?:\s|$)'
            if ($visible -cmatch $boundary) { return $true }
        }
    }
    return $false
}
function Open-WorktreeDialog {
    $report.stage = 'openWorktrees'
    $open = Wait-Button '工作树'
    Show-OwnedButton $open
    $expand = $null
    $invoke = $null
    if ($open.TryGetCurrentPattern([ExpandCollapsePattern]::Pattern, [ref]$expand)) {
        $report.openPattern = 'expand'
        $expand.Expand()
    } elseif ($open.TryGetCurrentPattern([InvokePattern]::Pattern, [ref]$invoke)) {
        $report.openPattern = 'invoke'
        $invoke.Invoke()
    } else {
        $report.openPattern = 'focused-space'
        Add-Type -AssemblyName System.Windows.Forms
        $open.SetFocus()
        Start-Sleep -Milliseconds 200
        Assert-Owned ($open.Current.HasKeyboardFocus -and [Automation]::Compare($open,[AutomationElement]::FocusedElement))
        [System.Windows.Forms.SendKeys]::SendWait(' ')
    }
    $report.document = $null -ne $window.FindFirst([TreeScope]::Descendants,[PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::Document))
}
function Invoke-WorktreeObservation {
    $report.stage = 'pickerSupport'
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PickerFocus {
    [StructLayout(LayoutKind.Sequential)]
    struct Gui {
        public int size, flags;
        public IntPtr active, focus, capture, menu, move, caret;
        public int left, top, right, bottom;
    }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr item);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui info);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr item,StringBuilder name,int size);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr item, uint message, IntPtr w, IntPtr l);
    public static bool ConfirmFolder(IntPtr dialog) {
        IntPtr confirm=GetDlgItem(dialog,1);
        var name=new StringBuilder(100);
        if (confirm==IntPtr.Zero || !IsChild(dialog, confirm) || GetForegroundWindow()!=dialog) return false;
        GetClassName(confirm,name,100);
        const uint BM_CLICK=0xF5;
        return name.ToString()=="Button" && PostMessage(confirm,BM_CLICK,IntPtr.Zero,IntPtr.Zero);
    }
    static IntPtr Field(IntPtr dialog) {
        var g = new Gui { size=Marshal.SizeOf(typeof(Gui)) };
        if (GetForegroundWindow()!=dialog || !GetGUIThreadInfo(0,ref g) || !IsChild(dialog,g.focus)) return IntPtr.Zero;
        var name = new StringBuilder(100);
        GetClassName(g.focus,name,100);
        return name.ToString().Equals("Edit",StringComparison.OrdinalIgnoreCase) ? g.focus : IntPtr.Zero;
    }
    public static bool OwnEdit(IntPtr dialog) { return Field(dialog)!=IntPtr.Zero; }
    public static bool IsNameField(IntPtr dialog) {
        var field = Field(dialog);
        var combo = GetDlgItem(dialog,1148);
        return field!=IntPtr.Zero && (field==GetDlgItem(dialog,1152) || (combo!=IntPtr.Zero && IsChild(combo,field)));
    }
}
'@
    $report.stage = 'ownRepository'
    $repo = Join-Path $task 'source project'
    $parentDir = Join-Path $task 'selected parent'
    $directoryName = '工作 副本'
    $target = Join-Path $parentDir $directoryName
    $branchName = 'observation-branch'
    $fileName = 'sample.txt'
    $original = Join-Path $repo $fileName
    New-Item -ItemType Directory -Path $repo, $parentDir | Out-Null
    [IO.File]::WriteAllText($original, 'Farfold synthetic folder selection')
    $sampleHash = Get-Digest $original
    & git init -b main $repo *> $null
    Assert-Owned ($LASTEXITCODE -eq 0)
    [IO.File]::WriteAllText((Join-Path $repo '.gitignore'), 'generated.txt')
    & git -C $repo add -- $fileName .gitignore *> $null
    Assert-Owned ($LASTEXITCODE -eq 0)
    & git -C $repo -c user.name=Fixture -c user.email=fixture@example.invalid commit -m fixture *> $null
    Assert-Owned ($LASTEXITCODE -eq 0)
    $head = & git -C $repo rev-parse HEAD
    Assert-Owned ($LASTEXITCODE -eq 0 -and $head -match '^[a-f0-9]{40}$')
    Open-WorktreeDialog
    $report.stage = 'pickRepository'
    Select-OwnedFolder '选择仓库文件夹' $repo
    $report.stage = 'inspectRepository'
    $null = Wait-Button '目标父文件夹'
    Assert-Owned (Test-PathShown $repo)
    $report.repositoryInspected = $true
    $report.stage = 'pickParent'
    Select-OwnedFolder '目标父文件夹' $parentDir
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 400
        $selected = Test-PathShown $parentDir
    } until ($selected -or $wait.Elapsed.TotalSeconds -gt 10)
    Assert-Owned $selected
    $report.parentSelected = $true
    $report.stage = 'newBranch'
    Set-FormField '新分支名称' $branchName
    $report.stage = 'newFolder'
    Set-FormField '新文件夹名称' $directoryName
    $report.stage = 'createWorktree'
    Assert-Owned (!(Test-Path -LiteralPath $target) -and (Test-PathShown $repo) -and (Test-PathShown $parentDir))
    Invoke-OwnedButton (Wait-Button '创建工作树')
    $report.creationInvoked = $true
    $report.stage = 'creationOutcome'
    $wait.Restart()
    do {
        Start-Sleep -Milliseconds 700
        $created = @(Find-Named '创建或接入完成').Count -gt 0
    } until ($created -or $wait.Elapsed.TotalSeconds -gt 80)
    $report.locationReady = $created
    $report.stage = 'verifyDirectory'
    Assert-Owned ((Get-Digest $original) -ceq $sampleHash)
    Assert-Owned ((Get-Digest (Join-Path $target $fileName)) -ceq $sampleHash)
    Assert-Owned ((Get-Item -Force -LiteralPath (Join-Path $target '.git')).PSIsContainer -eq $false)
    $report.materialized = $true
    foreach ($path in @($target, $repo)) {
        $actual = & git -C $path rev-parse HEAD
        Assert-Owned ($LASTEXITCODE -eq 0 -and $actual -ceq $head)
        $branch = & git -C $path branch --show-current
        $expected = if ($path -ceq $repo) { 'main' } else { $branchName }
        Assert-Owned ($LASTEXITCODE -eq 0 -and $branch -ceq $expected)
    }
    $report.sourceAndTargetVerified = $true
    Assert-Owned $created
    $report.stage = 'syntheticChanges'
    $files = [ordered]@{}
    foreach ($name in @($fileName,'draft.txt','generated.txt')) {
        $file = Join-Path $target $name
        if ($name -ne $fileName) { Assert-Owned (!(Test-Path -LiteralPath $file)) }
        [IO.File]::WriteAllText($file, "Farfold synthetic working copy $name")
        $files[$file] = Get-Digest $file
    }
    & git -C $target check-ignore --quiet generated.txt
    Assert-Owned ($LASTEXITCODE -eq 0)
    $report.stage = 'manageCreatedBranch'
    Invoke-OwnedButton (Wait-Button '管理与恢复')
    $wait.Restart()
    do {
        Start-Sleep -Milliseconds 400
        $controls = @(
            foreach ($branchLabel in @($branchName, "refs/heads/$branchName")) {
                foreach ($display in @($target, ('\\?\' + $target))) {
                    Find-Named "管理 $branchLabel · $display"
                }
            }
        )
    } until ($controls.Count -gt 0 -or $wait.Elapsed.TotalSeconds -gt 10)
    $report.ownerControls = $controls.Count
    Assert-Owned ($controls.Count -eq 1)
    Show-OwnedButton $controls[0]
    $expander = $null
    if ($controls[0].TryGetCurrentPattern([ExpandCollapsePattern]::Pattern,[ref]$expander)) {
        $expander.Expand()
    } else {
        Invoke-OwnedButton $controls[0]
    }
    $report.stage = 'inspectArchive'
    Invoke-OwnedButton (Wait-Button '归档并保留文件')
    Confirm-OwnMove '确认归档' '工作树已归档，文件保留在下方位置'
    Assert-Owned (!(Test-Path -LiteralPath $target) -and (Get-Digest $original) -ceq $sampleHash)
    $report.archiveVerified = $true
    $report.stage = 'exitAfterArchive'
    Assert-Owned (!$app.HasExited -and $app.MainModule.FileName -ieq $main -and $app.CloseMainWindow())
    Assert-Owned ($app.WaitForExit(30000) -and $app.ExitCode -eq 0)
    $report.archiveExitedNormally = $true
    $script:app = $null
    $script:window = $null
    $report.processVerified = $false
    $report.windowVerified = $false
    Assert-Owned (!(Test-Path -LiteralPath $target))
    Start-VerifiedApplication
    $report.coldLaunch = $true
    Open-WorktreeDialog
    $report.stage = 'coldManage'
    Invoke-OwnedButton (Wait-Button '管理与恢复')
    $null = Wait-Button '核对位置'
    Assert-Owned ((Test-PathShown $target) -and !(Test-Path -LiteralPath $target))
    $report.coldArchiveFound = $true
    $report.stage = 'inspectRestore'
    if (@(Find-Named '位置尚未确认，请先核对。核对不会移动文件。').Count -gt 0) {
        Invoke-OwnedButton (Wait-Button '核对位置')
        $report.coldRechecked = $true
    }
    $restore = Wait-Button '恢复原位置'
    $report.stage = 'occupyAfterCheck'
    Assert-Owned ($report.coldArchiveFound -and !(Test-Path -LiteralPath $target))
    $parked = Join-Path $parentDir 'separate occupied folder'
    Assert-Owned (!(Test-Path -LiteralPath $parked))
    New-Item -ItemType Directory -Path $target -ErrorAction Stop | Out-Null
    $conflict = Join-Path $target $fileName
    $bytes = [Text.Encoding]::UTF8.GetBytes('Synthetic new file after archive, must not be replaced')
    $out = [IO.File]::Open($conflict, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $out.Write($bytes, 0, $bytes.Length) } finally { $out.Dispose() }
    $conflictDigest = Get-Digest $conflict
    Assert-Owned ($conflictDigest -cne $sampleHash -and $conflictDigest -cne $files[$conflict])
    $report.stage = 'inspectOccupied'
    Invoke-OwnedButton $restore
    $wait.Restart()
    do {
        Start-Sleep -Milliseconds 400
        $reason = @(Find-Named '原位置已有文件夹，请先处理或移走该文件夹，再重新检查。').Count -gt 0
        $retry = Find-Button '重新检查影响'
        $confirm = @(Find-Named '确认恢复原位置' | Where-Object { $_.Current.ControlType -eq [ControlType]::Button })
    } until (($reason -and $retry -and $confirm.Count -eq 1) -or $wait.Elapsed.TotalSeconds -gt 25)
    $report.occupiedReason = $reason
    # targetExists rejects inspection before an impact or waiver can be offered.
    $report.occupiedRetry = $null -ne $retry
    $report.occupiedDisabled = $confirm.Count -eq 1 -and !$confirm[0].Current.IsEnabled
    $report.occupiedAckAbsent = $window.FindAll([TreeScope]::Descendants, [PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::CheckBox)).Count -eq 0
    if (!$reason) { Read-Review }
    Assert-Owned ($reason -and $report.occupiedRetry -and $report.occupiedDisabled -and $report.occupiedAckAbsent -and $report.coldArchiveFound)
    Assert-Owned ((Get-Digest $original) -ceq $sampleHash -and (Get-Digest $conflict) -ceq $conflictDigest)
    Assert-Owned (!([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReparsePoint) -and
        [IO.Directory]::GetFileSystemEntries($target).Length -eq 1 -and !(Test-Path -LiteralPath $parked))
    $report.stage = 'retryAfterConflict'
    [IO.Directory]::Move($target, $parked)
    $parkedFile = Join-Path $parked $fileName
    Assert-Owned (!(Test-Path -LiteralPath $target) -and (Get-Digest $parkedFile) -ceq $conflictDigest)
    Invoke-OwnedButton (Wait-Button '重新检查影响')
    $wait.Restart()
    do {
        Start-Sleep -Milliseconds 300
        $blocked = @(Find-Named '原位置已有文件夹，请先处理或移走该文件夹，再重新检查。').Count -gt 0
    } until (!$blocked -or $wait.Elapsed.TotalSeconds -gt 15)
    Assert-Owned (!$blocked)
    Confirm-OwnMove '确认恢复原位置' '已恢复原位置，未更改草稿'
    Assert-Owned ((Get-Digest $parkedFile) -ceq $conflictDigest)
    $report.conflictFilePreserved = $true
    $report.stage = 'restoreContent'
    foreach ($file in $files.Keys) {
        Assert-Owned ((Get-Digest $file) -ceq $files[$file])
    }
    Assert-Owned ((Get-Digest $original) -ceq $sampleHash)
    $restored = & git -C $target rev-parse HEAD
    Assert-Owned ($LASTEXITCODE -eq 0 -and $restored -ceq $head)
    $restoredBranch = & git -C $target branch --show-current
    Assert-Owned ($LASTEXITCODE -eq 0 -and $restoredBranch -ceq $branchName)
    $report.restoreVerified = $true
    $report.stage = 'close'
}
function Read-Review {
    # Allowlist application states only, never output paths or UI contents.
    $known = [ordered]@{
        gitUnavailable = '找不到可用的Git程序。'
        unsupportedGit = '当前Git不具备所需操作。'
        bare = '此仓库没有普通工作文件夹。'
        unborn = '此仓库还没有提交。'
        detached = '当前未选定本地分支。'
        filters = '此仓库需要额外的文件转换程序。'
        partialClone = '此仓库可能需要下载尚未保存在本机的内容。'
        sparseCheckout = '此仓库仅检出了部分目录。'
        submodules = '此仓库包含子模块。'
        locked = '此工作树已锁定。'
        unsafePath = '此路径无法按当前安全条件处理。'
        tooLarge = '仓库信息超出当前处理范围。'
        environmentOverride = '当前Git环境有额外位置设置。'
        unavailable = '暂时无法核实仓库状态。'
        inspectionExpired = '仓库检查已过期，请重新选择仓库文件夹。'
        invalidRef = '分支名称或起点无效，请重新选择。'
        branchExists = '同名分支已经存在，请改名或选择已有分支。'
        branchInUse = '此分支正在另一工作树中使用。'
        targetExists = '目标文件夹已经存在，请选择其他新名称。'
        changed = '仓库或目标位置已变化，请重新检查。'
        capacity = '工作树清单已满，可先移除不再需要的清单记录。'
        busy = '另一项工作树操作尚未结束，请先核查其结果。'
        cancelled = '操作已取消，未开始创建。'
        waitExpired = '等待已结束，实际结果仍需重新核查。'
        storageUnknown = '保存结果尚未确认，请核查这次操作。'
        cleanupUnknown = '资料检查未能确认结束，请保留工作文件，退出并重新打开应用后再核查。'
        storageConflict = '工作树记录已变化，请刷新清单。'
        operationConflict = '这次操作的信息与原记录不同，请核查原操作后再继续。'
        recheckRequired = '使用前需要重新核查此位置。'
        alreadyKnown = '此位置已在清单中，请在已有工作树中选择。'
        maintenanceBusy = '正在维护工作文件，请先核查这次操作。'
        draftChanged = '未发送内容在检查后发生变化，请重新检查影响。'
        unsentWork = '相关位置还有未发送内容，请先保留并处理。'
        unknownDrafts = '未能核实未发送内容，请先恢复读取后再继续。'
        notOwned = '此位置不属于由这里创建的工作树，不能通过这里归档。'
        notLinked = '只能归档另行创建的工作树，不能移动仓库主目录。'
        archived = '此工作树已归档，请从已归档清单恢复原位置。'
        missingArchive = '没有找到保留的工作树，请核查原位置与保留位置。'
        archiveParentChanged = '保留位置的父目录已变化，请重新检查。'
        materialChanged = '工作文件在检查后发生变化，请重新检查。'
        materialLimit = '工作文件超出当前核查范围，尚未移动。'
        nestedRepository = '此目录中另有仓库，暂不能通过这里归档。'
        specialFile = '此目录包含暂不能完整核查的文件，尚未移动。'
        uncommittedMaterial = '工作文件与已提交内容不同，可能有改动、未跟踪或被忽略的材料。请先保留并处理，不能继续删除。'
        dirtyTracked = '已跟踪文件还有改动，请先保留并处理。'
        untrackedMaterial = '还有未跟踪的材料，请先保留并处理。'
        ignoredMaterial = '还有被忽略的材料，请先保留并处理。'
        unprovenPrivateCommits = '尚不能完整保护此工作树的本地提交，请保留原归档。'
        recoveryLimit = '提交恢复副本超出当前处理范围，请保留原归档。'
        missingRecovery = '恢复副本尚未核实，请先重新核验恢复副本，再选择恢复位置。'
        recoveryInvalid = '提交恢复副本未通过实际恢复核验，不能继续删除。'
        recoveryChanged = '提交恢复副本在检查后发生变化，不能继续删除。'
        confirmationRequired = '删除工作文件需要再次明确确认。'
        connectionUnconfirmed = '相关程序是否已结束尚未确认，请先处理其工作。'
        unknownFailure = '暂时无法核实工作树，请重新核查或选择已有文件夹。'
        pending = '请先核查当前操作，再开始另一项操作。'
        reading = '正在读取工作位置…'
    }
    $text = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::Text)
    $names = @($window.FindAll([TreeScope]::Descendants,$text) | ForEach-Object { $_.Current.Name })
    $report.reviewStates = @($known.Keys | Where-Object { $known[$_] -cin $names })
}
function Confirm-OwnMove([string]$confirm, [string]$success) {
    # Only this newly created, verified synthetic worktree. All own writes and
    # foreground Git commands have finished; no external applications use it.
    $wait = [Diagnostics.Stopwatch]::StartNew()
    $checkType = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::CheckBox)
    do {
        Start-Sleep -Milliseconds 650
        $allBoxes = @($window.FindAll([TreeScope]::Descendants,$checkType))
        $check = @($allBoxes | Where-Object { $_.Current.Name.Trim() -ceq '我已停止其他程序使用这个工作树' })
        $blocked = @(Find-Named '仍有需要处理的内容或活动，请先查看原因。').Count -gt 0
        if ($wait.Elapsed.TotalSeconds -gt 8 -and !$check) {
            Read-Review
            if (@($report.reviewStates | Where-Object { $_ -ne 'reading' }).Count -gt 0) { break }
        }
    } until ($check.Count -gt 0 -or $blocked -or $wait.Elapsed.TotalSeconds -gt 90)
    $report.blocked = $blocked
    $report.checkCount = $check.Count
    $report.boxCount = $allBoxes.Count
    $report.reviewTarget = Test-PathShown $target
    $report.reviewOpen = @(Find-Named $confirm).Count -gt 0
    Read-Review
    Assert-Owned (!$blocked -and $check.Count -eq 1 -and $report.reviewTarget -and $report.sourceAndTargetVerified)
    Show-OwnedButton $check[0]
    $toggle = $check[0].GetCurrentPattern([TogglePattern]::Pattern)
    Assert-Owned ($toggle.Current.ToggleState -eq [ToggleState]::Off)
    $toggle.Toggle()
    $confirmButton = Wait-Button $confirm
    Assert-Owned ($toggle.Current.ToggleState -eq [ToggleState]::On)
    if ($confirm -eq '确认归档') {
        foreach ($file in $files.Keys) { Assert-Owned ((Get-Digest $file) -ceq $files[$file]) }
        $report.stage = 'archive'
    } else {
        Assert-Owned ($confirm -eq '确认恢复原位置' -and $report.archiveVerified -and !(Test-Path -LiteralPath $target))
        $report.stage = 'restore'
    }
    Invoke-OwnedButton $confirmButton
    $wait.Restart()
    do {
        Start-Sleep -Milliseconds 650
        $ready = @(Find-Named $success).Count -gt 0
        $failed = @(Find-Named '未完成此次文件维护，请查看原因。').Count -gt 0
    } until ($ready -or $failed -or $wait.Elapsed.TotalSeconds -gt 75)
    $report.moveFailure = $failed
    if (!$ready -or $failed) { Read-Review }
    Assert-Owned ($ready -and !$failed)
}
