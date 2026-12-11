<#
  Task Scheduler launcher for run-daily.ps1. register-task.ps1 copies this file to
  %LOCALAPPDATA%\nukt-social\ (on C:) and points the task at the copy, so the task can
  always start even when the project drive is not available yet (for example a
  BitLocker data drive that is still locked after a restart).

  It waits up to 60 minutes for the project, then runs run-daily.ps1 with the same
  arguments. If the project never appears, it sends an alert through the Worker
  (NUKT_ALERT_URL / NUKT_ALERT_TOKEN) and exits 1. Nothing is posted that day unless a
  later trigger succeeds.

  -ProjectRoot  the repository folder (set by register-task.ps1)
  -WaitMinutes  how long to wait for it (default 60; tests use 0)
  Other arguments are passed through to run-daily.ps1 (e.g. -WeekdaysOnly).
#>
param([Parameter(Mandatory)] [string] $ProjectRoot, [switch] $WeekdaysOnly, [int] $WaitMinutes = 60)

$Script = Join-Path $ProjectRoot 'agents\social\run-daily.ps1'
$Deadline = (Get-Date).AddMinutes($WaitMinutes)
$LogDir = Join-Path $env:LOCALAPPDATA 'nukt-social'
New-Item -ItemType Directory -Force $LogDir | Out-Null
$Log = Join-Path $LogDir 'launcher.log'

function Write-LauncherLog([string] $Message) {
  Add-Content -Path $Log -Value ('[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message) -Encoding UTF8
}

if ($WeekdaysOnly -and (Get-Date).DayOfWeek -in @('Saturday', 'Sunday')) { exit 0 }

$waited = $false
while (-not (Test-Path -LiteralPath $Script)) {
  if ((Get-Date) -ge $Deadline) {
    $message = "The project folder $ProjectRoot was not available for $WaitMinutes minutes (drive locked or disconnected?), so today's social posts were not written. Unlock or reconnect the drive and run the task again from Task Scheduler."
    Write-LauncherLog $message
    $url = [Environment]::GetEnvironmentVariable('NUKT_ALERT_URL', 'User')
    $token = [Environment]::GetEnvironmentVariable('NUKT_ALERT_TOKEN', 'User')
    if ($env:NUKT_ALERTS_OFF -eq '1') { Write-LauncherLog 'Alert not sent (NUKT_ALERTS_OFF).' }
    elseif ($url -and $token) {
      $body = @{ subject = "Daily run could not start ($(Get-Date -Format 'yyyy-MM-dd'))"; text = $message } | ConvertTo-Json
      try {
        Invoke-RestMethod -Method Post -Uri $url -ContentType 'application/json' -Headers @{ Authorization = "Bearer $token" } -Body ([Text.Encoding]::UTF8.GetBytes($body)) | Out-Null
        Write-LauncherLog 'Alert sent through the Worker.'
      } catch {
        Write-LauncherLog "Alert could not be sent: $($_.Exception.Message)"
      }
    }
    exit 1
  }
  if (-not $waited) { Write-LauncherLog "Waiting for $Script ..."; $waited = $true }
  Start-Sleep -Seconds 60
}

if ($waited) { Write-LauncherLog 'Project available; starting run-daily.ps1.' }
Set-Location -LiteralPath $ProjectRoot
$runArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $Script)
if ($WeekdaysOnly) { $runArgs += '-WeekdaysOnly' }
& powershell.exe @runArgs
exit $LASTEXITCODE
