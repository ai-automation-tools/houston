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

.EXAMPLE
    pwsh -NoProfile -File scripts\Register-HoustonCore.ps1 -StartNow

.EXAMPLE
    pwsh -NoProfile -File scripts\Register-HoustonCore.ps1 -Unregister
#>
[CmdletBinding()]
param(
    [string] $TaskPath = '\Houston\',
    [string] $TaskName = 'Houston Core',
    [switch] $StartNow,
    [switch] $Unregister,
    [switch] $StopForUpdate
)
$ErrorActionPreference = 'Stop'

if (-not $TaskPath.EndsWith('\')) { $TaskPath += '\' }
$existing = Get-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction SilentlyContinue
$root = Split-Path -Parent $PSScriptRoot
$main = Join-Path $root 'core\main.js'
# Installed: <install dir>\resources\app\scripts\ beside <install dir>\Houston.exe.
$exe = Join-Path (Split-Path -Parent (Split-Path -Parent $root)) 'Houston.exe'
$installed = Test-Path $exe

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

if ($StopForUpdate) {
    if (-not $existing -or $existing.State -ne 'Running') { Write-Output 'No Core task running.'; return }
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
    if ($null -eq $sessions) { Write-Output "Couldn't ask the Core whether an agent session is running: $($ctl.StandardError.ReadToEnd().Trim()) Stop its sessions or end the '$TaskName' task, then update."; exit 2 }
    if ($sessions -gt 0) { Write-Output "$sessions agent session(s) running. Let them finish or stop them, then update."; exit 2 }
    Stop-CoreTask
    Write-Output 'Stopped the Core for the update.'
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
    $dataDir = if ($env:HOUSTON_CORE_DATA) { $env:HOUSTON_CORE_DATA } else { Join-Path $env:LOCALAPPDATA 'houston-core' }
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
