param(
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$LogDir = Join-Path $Root ".logs"
if (!(Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir | Out-Null }

$OutLog = Join-Path $LogDir "next-dev.out.log"
$ErrLog = Join-Path $LogDir "next-dev.err.log"
$NodePath = Join-Path $Root ".tools\node-v20.19.5-win-x64\node.exe"
if (!(Test-Path $NodePath)) {
  $NodeCommand = Get-Command node -ErrorAction SilentlyContinue
  if (!$NodeCommand) { throw "Node.js was not found. Install Node.js 20, or keep the bundled .tools runtime." }
  $NodePath = $NodeCommand.Source
}

function Test-SystemReady($TimeoutSec) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:3000/api/bootstrap" -TimeoutSec $TimeoutSec
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Start-LocalSystem {
  Write-Host "Checking port 3000..."
  $connections = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
  $serverPath = Join-Path $Root "node_modules\next\dist\server\lib\start-server.js"
  $serviceIds = @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
  foreach ($serviceId in $serviceIds) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $serviceId"
    if ($process -and ($process.Name -ne "node.exe" -or $process.CommandLine -notlike "*$serverPath*")) {
      throw "Port 3000 is in use by a different service (PID $serviceId)."
    }
  }
  if ($serviceIds.Count -gt 0 -and (Test-SystemReady 20)) { return }
  foreach ($serviceId in $serviceIds) {
    Write-Host "Stopping stale project service PID $serviceId"
    Stop-Process -Id $serviceId -Force -ErrorAction SilentlyContinue
  }

  Write-Host "Checking database columns..."
  & $NodePath "scripts\add-round-reminder-column.mjs" | Out-Host
  & $NodePath "scripts\add-reminder-dedupe-key.mjs" | Out-Host

  Write-Host "Starting system..."
  $server = Start-Process -FilePath $NodePath -ArgumentList ".\node_modules\next\dist\bin\next", "dev", "-H", "127.0.0.1", "-p", "3000" -WorkingDirectory $Root -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog -WindowStyle Hidden -PassThru

  Write-Host "Waiting for service..."
  $timer = [System.Diagnostics.Stopwatch]::StartNew()
  while (!$server.HasExited -and $timer.Elapsed.TotalSeconds -lt 120) {
    $remaining = [Math]::Ceiling(120 - $timer.Elapsed.TotalSeconds)
    if (Test-SystemReady ([Math]::Max(1, [Math]::Min(20, $remaining)))) { return }
    Start-Sleep -Seconds 2
  }
  Write-Host "Startup failed or timed out. Recent logs:"
  if (Test-Path $OutLog) { Get-Content $OutLog -Tail 40 | Out-Host }
  if (Test-Path $ErrLog) { Get-Content $ErrLog -Tail 40 | Out-Host }
  throw "The system did not become ready. See the startup logs above."
}

$startupLock = [System.Threading.Mutex]::new($false, "Global\IndustrialDesignOpsStartup3000")
$hasLock = $false
try {
  try {
    $hasLock = $startupLock.WaitOne([TimeSpan]::FromMinutes(3))
  } catch [System.Threading.AbandonedMutexException] {
    $hasLock = $true
  }
  if (!$hasLock) { throw "Another system startup is still in progress." }
  Start-LocalSystem
} finally {
  if ($hasLock) { $startupLock.ReleaseMutex() }
  $startupLock.Dispose()
}

Write-Host "System is ready: http://127.0.0.1:3000"
if (!$NoBrowser) { Start-Process "http://127.0.0.1:3000" }
