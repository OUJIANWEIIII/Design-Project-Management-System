$ErrorActionPreference = "Stop"

$TaskName = "IndustrialDesignOpsAutoRepair"
$Root = Split-Path -Parent $PSScriptRoot
$Supervisor = Join-Path $PSScriptRoot "supervise-system.mjs"
$NodePath = Join-Path $Root ".tools\node-v20.19.5-win-x64\node.exe"
if (!(Test-Path -LiteralPath $NodePath)) {
  $NodePath = (Get-Command node -CommandType Application).Source
}

$Account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$Principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType S4U -RunLevel Limited
$Action = New-ScheduledTaskAction -Execute $NodePath -Argument "`"$Supervisor`"" -WorkingDirectory $Root
$Triggers = @(
  New-ScheduledTaskTrigger -AtStartup
  New-ScheduledTaskTrigger -AtLogOn -User $Account
  New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
)
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Triggers -Principal $Principal -Settings $Settings -Description "Runs and monitors the local Industrial Design Ops service without a desktop window." -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "Background service supervisor installed: $TaskName"
Write-Host "System address: http://localhost:3000"
