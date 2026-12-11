<#
  Registers the "nukt-social daily" Windows scheduled task for the current user:
  - Monday-Friday at 12:30 (local time = PKT on this laptop), run as soon as
    possible after a missed start.
  - At logon (5-minute delay); the script skips Saturday/Sunday and any day
    whose run already completed.
  Removes the old "nukt-social weekly" task if it exists.

  The task starts launch-daily.ps1 from %LOCALAPPDATA%\nukt-social (on C:), which
  waits up to 60 minutes for the project drive, so a drive that is still locked or
  disconnected when the trigger fires no longer makes the task fail to start.
  Re-run this script after changing launch-daily.ps1.

  Run once:  powershell -ExecutionPolicy Bypass -File agents\social\register-task.ps1
#>
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$User = "$env:USERDOMAIN\$env:USERNAME"
$LauncherDir = Join-Path $env:LOCALAPPDATA 'nukt-social'
$Launcher = Join-Path $LauncherDir 'launch-daily.ps1'
New-Item -ItemType Directory -Force $LauncherDir | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'launch-daily.ps1') -Destination $Launcher -Force

if (Get-ScheduledTask -TaskName 'nukt-social weekly' -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName 'nukt-social weekly' -Confirm:$false
  Write-Output 'Removed the old "nukt-social weekly" task.'
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Launcher`" -ProjectRoot `"$Root`" -WeekdaysOnly" `
  -WorkingDirectory $LauncherDir

$weekdays = New-ScheduledTaskTrigger -Weekly -WeeksInterval 1 -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At '12:30'
$logon = New-ScheduledTaskTrigger -AtLogOn -User $User
$logon.Delay = 'PT5M'

$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -RunOnlyIfNetworkAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2)

Register-ScheduledTask -TaskName 'nukt-social daily' `
  -Description 'Writes the day''s Nukt social posts with Claude Code and pushes them.' `
  -Action $action -Trigger @($weekdays, $logon) -Settings $settings `
  -User $User -RunLevel Limited -Force | Out-Null

Write-Output 'Registered "nukt-social daily". Open Task Scheduler to review it.'
