<#
.SYNOPSIS
    Starts the harness's Core at logon, with no window, through a Scheduled Task.

.DESCRIPTION
    Registers a task for the current user that runs `node core/main.js` from this checkout
    when the user logs on. In an installed Houston (the script beside Houston.exe's
    resources\app), it runs core\main.js on Houston.exe's own Node instead (ADR-006). It runs under `conhost.exe --headless`, so no console window
    appears, at the user's normal (not elevated) level, with no time limit and one copy at a
    time. With no console, the Core's start line and any failure to start go to core.log in
    its data folder (%LOCALAPPDATA%\houston-core by default).

    Ending the task (or -Unregister) stops the Core cleanly: it stops its sessions, writes
    core.stop and exits within a few seconds (it watches for its conhost to go).
    Killing node.exe itself is a crash instead: the sessions' containers end with it and the
    next start records them as interrupted.

.PARAMETER TaskPath
    The Task Scheduler folder. Default: \Houston\

.PARAMETER TaskName
    Default: Houston Core

.PARAMETER StartNow
    Also start the task now and wait for the Core's start line in core.log.

.PARAMETER Unregister
    Stop and remove the task instead.

.PARAMETER StopForUpdate
    For the installer: stop the Core so its files can be replaced. Exits 2, and stops
    nothing, while any agent session runs.

.PARAMETER BackupForUpdate
    For the installer, after the Core is stopped and before the new one starts: copy the Core's
    database and the window's own files (settings, layout, workspaces, bookmarks, chats and
    Project Hub's config, for every profile) to backups\pre-update-<time> in the Core's data
    folder. The newest three are kept. Never the vault's key, the audit log, transcripts or
    remote.json (the paired devices). Does nothing while a Core has the database open.

.PARAMETER RestoreBackup
    Put a backup back: the newest pre-update one, or the one -Backup names. Close Houston first.
    Stops the Core (exit 2, and nothing changed, while an agent session runs or Houston's window
    is open), keeps what is there now as backups\pre-restore-<time>, copies the backup's files
    over it, and leaves the Core a note, so its next start records a db.restored audit event.
    The audit log is never restored. Starts the Core again if it was running.

.PARAMETER Backup
    With -RestoreBackup: the backup folder's name, as listed under backups\.

.EXAMPLE
    pwsh -NoProfile -File scripts\Register-HoustonCore.ps1 -StartNow

.EXAMPLE
    pwsh -NoProfile -File scripts\Register-HoustonCore.ps1 -RestoreBackup

.EXAMPLE
    pwsh -NoProfile -File scripts\Register-HoustonCore.ps1 -Unregister
#>
[CmdletBinding()]
param(
    [string] $TaskPath = '\Houston\',
    [string] $TaskName = 'Houston Core',
    [switch] $StartNow,
    [switch] $Unregister,
    [switch] $StopForUpdate,
    [switch] $BackupForUpdate,
    [switch] $RestoreBackup,
    [string] $Backup
)
$ErrorActionPreference = 'Stop'

if (-not $TaskPath.EndsWith('\')) { $TaskPath += '\' }
$existing = Get-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction SilentlyContinue
$root = Split-Path -Parent $PSScriptRoot
$main = Join-Path $root 'core\main.js'
# Installed: <install dir>\resources\app\scripts\ beside <install dir>\Houston.exe.
$exe = Join-Path (Split-Path -Parent (Split-Path -Parent $root)) 'Houston.exe'
$installed = Test-Path $exe
$dataDir = [IO.Path]::GetFullPath($(if ($env:HOUSTON_CORE_DATA) { $env:HOUSTON_CORE_DATA } else { Join-Path $env:LOCALAPPDATA 'houston-core' }))
$windowDir = [IO.Path]::GetFullPath($(if ($env:HOUSTON_USER_DATA) { $env:HOUSTON_USER_DATA } else { Join-Path $env:APPDATA 'ai-command-center' }))
$backups = Join-Path $dataDir 'backups'

function Stop-CoreTask {
    Stop-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName
    # The Core notices its conhost is gone within about 2 s, then stops its sessions.
    for ($i = 0; $i -lt 30 -and @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*$main*--exit-with-parent*" }).Count; $i++) { Start-Sleep -Milliseconds 500 }
}

if ($Unregister) {
    if (-not $existing) { Write-Output "No task $TaskPath$TaskName."; return }
    Stop-CoreTask
    Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Confirm:$false
    # Its folder too, once nothing else is in it, so an uninstall leaves no trace in Task Scheduler.
    if (-not (Get-ScheduledTask -TaskPath $TaskPath -ErrorAction SilentlyContinue)) {
        try { $svc = New-Object -ComObject Schedule.Service; $svc.Connect(); $svc.GetFolder('\').DeleteFolder($TaskPath.Trim('\'), 0) } catch { Write-Verbose "Task folder kept: $_" }
    }
    Write-Output "Removed $TaskPath$TaskName. A Core it started has ended."
    return
}

# Stops the Core unless an agent session runs. Returns why not, or nothing once it is stopped (or wasn't running).
function Stop-CoreIfIdle {
    if (-not $existing -or $existing.State -ne 'Running') { return }
    # Never replace files under a running session (ADR-006): ask the Core first.
    # Through Process, not &: PowerShell neither waits for nor reads a GUI program like Houston.exe.
    $psi = [System.Diagnostics.ProcessStartInfo]::new($(if ($installed) { $exe } else { (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source }))
    $psi.Arguments = "`"$(Join-Path $root 'core\ctl.js')`" core.status"
    $psi.UseShellExecute = $false; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.CreateNoWindow = $true
    if ($installed) { $psi.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1' }
    $ctl = [System.Diagnostics.Process]::Start($psi)
    $status = $ctl.StandardOutput.ReadToEnd()
    $null = $ctl.WaitForExit(30000)
    # Fails closed: a Core that can't say how many sessions it runs isn't stopped under them.
    $sessions = if ($ctl.ExitCode -eq 0) { ($status | ConvertFrom-Json).sessions } else { $null }
    if ($null -eq $sessions) { return "Couldn't ask the Core whether an agent session is running: $($ctl.StandardError.ReadToEnd().Trim()) Stop its sessions or end the '$TaskName' task, then try again." }
    if ($sessions -gt 0) { return "$sessions agent session(s) running. Let them finish or stop them, then try again." }
    Stop-CoreTask
}

if ($StopForUpdate) {
    if (-not $existing -or $existing.State -ne 'Running') { Write-Output 'No Core task running.'; return }
    $blocked = Stop-CoreIfIdle
    if ($blocked) { Write-Output $blocked; exit 2 }
    Write-Output 'Stopped the Core for the update.'
    return
}

# A running Core holds core.db open to itself alone (its single-instance lock), so this says whether one runs on this data folder.
function Test-DatabaseFree {
    $db = Join-Path $dataDir 'core.db'
    if (-not (Test-Path $db)) { return $true }
    try { [IO.File]::Open($db, 'Open', 'ReadWrite', 'None').Dispose(); return $true } catch { return $false }
}

# The window's own files, for the default profile and each other one: its .json files, its chats and
# Project Hub's config. Not remote.json: a restore must never bring back a device that was revoked.
# Not the browser's folders (cookies, cache, extensions), which are large and Chromium's to manage.
function Get-WindowFiles {
    $roots = @($windowDir) + @(Get-ChildItem (Join-Path $windowDir 'profiles') -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    foreach ($r in $roots) {
        Get-ChildItem $r -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -eq '.json' -and $_.Name -ne 'remote.json' }
        Get-ChildItem (Join-Path $r 'chats') -File -Recurse -ErrorAction SilentlyContinue
        Get-ChildItem (Join-Path $r 'projecthub') -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -eq '.json' }
    }
}

# Copies the database and the window's files to backups\<kind>-<UTC time>, keeps the newest three of
# that kind, and returns the folder's name (nothing when there is nothing to copy yet).
function Save-Backup([string] $Kind) {
    $files = @(Get-WindowFiles)
    if (-not (Test-Path (Join-Path $dataDir 'core.db')) -and -not $files.Count) { return }
    $now = (Get-Date).ToUniversalTime()
    $name = "$Kind-$($now.ToString('yyyy-MM-ddTHH-mm-ss-fffZ'))"
    $dest = Join-Path $backups $name
    New-Item -ItemType Directory -Path $dest -Force | Out-Null
    foreach ($f in 'core.db', 'core.db-wal', 'core.db-shm') {
        $from = Join-Path $dataDir $f
        if (Test-Path $from) { Copy-Item -LiteralPath $from -Destination $dest }
    }
    foreach ($f in $files) {
        $to = Join-Path (Join-Path $dest 'window') $f.FullName.Substring($windowDir.Length).TrimStart('\')
        New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
        Copy-Item -LiteralPath $f.FullName -Destination $to
    }
    $version = try { (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version } catch { '' }
    @{ kind = $Kind; at = $now.ToString('o'); version = "$version" } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dest 'backup.json') -Encoding ASCII
    Get-ChildItem $backups -Directory -Filter "$Kind-*" | Sort-Object Name -Descending | Select-Object -Skip 3 | Remove-Item -Recurse -Force
    $name
}

if ($BackupForUpdate) {
    if (-not (Test-DatabaseFree)) { Write-Output 'A Core has the database open, so no backup was taken.'; return }
    $name = Save-Backup 'pre-update'
    Write-Output $(if ($name) { "Backed up to $(Join-Path $backups $name)." } else { 'Nothing to back up yet.' })
    return
}

if ($RestoreBackup) {
    if ($Backup -and $Backup -notmatch '^[\w.-]+$') { throw "-Backup takes a folder's name under $backups, not a path." }
    $pick = if ($Backup) { Join-Path $backups $Backup } else {
        Get-ChildItem $backups -Directory -Filter 'pre-update-*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1 | ForEach-Object { $_.FullName }
    }
    if (-not $pick -or -not (Test-Path (Join-Path $pick 'backup.json'))) {
        $have = @(Get-ChildItem $backups -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'backup.json') } | ForEach-Object { $_.Name })
        Write-Output "No such backup. In $backups`: $(if ($have.Count) { $have -join ', ' } else { 'none' })."
        exit 1
    }
    # Chromium keeps a lockfile in the profile while the window runs; an open window would write its own files back over the restored ones.
    if (Test-Path (Join-Path $windowDir 'lockfile')) { Write-Output 'Houston is open. Quit it (File > Quit, or the tray icon), then restore.'; exit 2 }
    $wasRunning = $existing -and $existing.State -eq 'Running'
    $blocked = Stop-CoreIfIdle
    if ($blocked) { Write-Output $blocked; exit 2 }
    if (-not (Test-DatabaseFree)) { Write-Output 'A Core still has the database open. Stop it, then restore.'; exit 2 }
    # What is there now is kept first, so a restore can itself be undone.
    $kept = Save-Backup 'pre-restore'
    foreach ($f in 'core.db', 'core.db-wal', 'core.db-shm') {
        Remove-Item -LiteralPath (Join-Path $dataDir $f) -Force -ErrorAction SilentlyContinue
        $from = Join-Path $pick $f
        if (Test-Path $from) { Copy-Item -LiteralPath $from -Destination $dataDir }
    }
    $window = Join-Path $pick 'window'
    foreach ($f in @(Get-ChildItem $window -File -Recurse -ErrorAction SilentlyContinue)) {
        $to = Join-Path $windowDir $f.FullName.Substring($window.Length).TrimStart('\')
        New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
        Copy-Item -LiteralPath $f.FullName -Destination $to -Force
    }
    # For the Core's next start: it records the restore as a db.restored audit event and removes this.
    @{ backup = (Split-Path -Leaf $pick); at = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dataDir 'restore.json') -Encoding ASCII
    if ($wasRunning) { Start-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName }
    Write-Output "Restored $(Split-Path -Leaf $pick).$(if ($kept) { " What was there is in $kept." }) The audit log was left as it is; the Core's next start records the restore.$(if (-not $wasRunning) { ' Start the Core to finish.' })"
    return
}

if (-not (Test-Path $main)) { throw "No core\main.js under $root." }
if (-not (Test-Path (Join-Path $root 'node_modules\@microsoft\mxc-sdk'))) { throw "Dependencies aren't installed in $root. Run 'npm install' there first." }
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$user = "$env:USERDOMAIN\$env:USERNAME"

# Ending the task ends conhost but not the Core, so --exit-with-parent makes the Core stop when conhost goes.
if ($installed) {
    # Houston.exe is Node only with ELECTRON_RUN_AS_NODE, which a task can't set, so cmd sets it;
    # the Core then watches cmd's parent, conhost.
    $node = $exe
    $action = New-ScheduledTaskAction -Execute $conhost -WorkingDirectory $root `
        -Argument "--headless cmd.exe /d /c `"set ELECTRON_RUN_AS_NODE=1&& `"$exe`" `"$main`" --exit-with-parent`""
} else {
    $node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $action = New-ScheduledTaskAction -Execute $conhost -Argument "--headless `"$node`" `"$main`" --exit-with-parent" -WorkingDirectory $root
}
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$description = "Houston's Core (the agent harness), started at logon with no window from $root. Its log: core.log in its data folder. Made by scripts\Register-HoustonCore.ps1."
Register-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal `
    -Settings $settings -Description $description -Force | Out-Null
Write-Output "$(if ($existing) { 'Updated' } else { 'Registered' }) $TaskPath$TaskName`: at logon, $node $main"

if ($StartNow) {
    $log = Join-Path $dataDir 'core.log'
    if ((Get-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName).State -eq 'Running') { Write-Output 'The task is already running; the Core keeps going.'; return }
    $before = @(if (Test-Path $log) { Get-Content $log }).Count
    Start-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $new = @(if (Test-Path $log) { Get-Content $log | Select-Object -Skip $before })
        if ($new.Count) { Write-Output "core.log: $($new[-1])"; return }
        Start-Sleep -Milliseconds 500
    }
    throw "The task started but the Core wrote nothing to $log in 30 s. Run 'npm run core' in $root to see why."
}
