# Starts the IoT lab and opens the presentation.  Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File .\lab\start.ps1
# Note: no $ErrorActionPreference="Stop" here - in Windows PowerShell 5.1 it turns
# docker's normal stderr output (progress, "daemon not running") into fatal errors.
Set-Location $PSScriptRoot

function Test-Docker { cmd /c "docker info >nul 2>&1"; return ($LASTEXITCODE -eq 0) }

if (-not (Test-Docker)) {
  Write-Host "Starting Docker Desktop (can take up to a minute)..." -ForegroundColor Yellow
  $exe = "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
  if (-not (Test-Path $exe)) { Write-Host "Docker Desktop not found at $exe - install it or start it manually." -ForegroundColor Red; exit 1 }
  Start-Process $exe
  $t = 0
  while (-not (Test-Docker)) {
    Start-Sleep 3; $t += 3
    if ($t -ge 180) { Write-Host "Docker did not start within 3 minutes. Open Docker Desktop manually and retry." -ForegroundColor Red; exit 1 }
  }
}

Write-Host "Building and starting the lab (first time takes a few minutes)..." -ForegroundColor Cyan
cmd /c "docker compose up -d --build 2>&1"
if ($LASTEXITCODE -ne 0) {
  # Offline (e.g. in the classroom), --build may fail while checking Docker Hub for base images.
  # The images are already built on this laptop, so just start them.
  Write-Host "Build step failed (no Internet?) - starting the already-built lab instead..." -ForegroundColor Yellow
  cmd /c "docker compose up -d 2>&1"
  if ($LASTEXITCODE -ne 0) { Write-Host "docker compose failed - see the output above." -ForegroundColor Red; exit 1 }
}

# Ask the lab itself whether the ML model is ready (robust to container restarts and old logs)
Write-Host "Waiting for the ML sensor to learn the baseline (~30 s)..." -ForegroundColor Cyan
$t = 0; $phase = ""
while ($t -lt 180) {
  Start-Sleep 3; $t += 3
  try { $phase = (Invoke-RestMethod http://localhost:8080/api/state -TimeoutSec 3).ml.phase } catch { $phase = "" }
  if ($phase -in @("armed", "detect")) { break }
  $ml = cmd /c "docker inspect -f {{.State.Running}} iot-ml 2>nul"
  if ($ml -ne "true") { Write-Host "iot-ml is not running - check: docker logs iot-ml" -ForegroundColor Red; exit 1 }
}
if ($phase -notin @("armed", "detect")) {
  Write-Host "ML not ready after 3 minutes (phase: '$phase'). The lab still works; check: docker logs iot-ml" -ForegroundColor Yellow
}
try { Invoke-RestMethod -Method Post http://localhost:8080/api/reset | Out-Null } catch { }

# helper for the slides' "Open live Wireshark" button (127.0.0.1:8091 only; exits at once if already running)
Start-Process powershell.exe -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\wireshark-helper.ps1`""

Write-Host "Lab ready -> http://localhost:8080  (press F for fullscreen)" -ForegroundColor Green
Start-Process "http://localhost:8080"
