# Starts the IoT lab and opens the presentation.  Run from anywhere:
#   powershell -ExecutionPolicy Bypass -File "D:\3CS\IOT\project & presentation\lab\start.ps1"
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host "Starting Docker Desktop..." -ForegroundColor Yellow
  Start-Process "C:\Program Files\Docker\Docker\Docker Desktop.exe"
  do { Start-Sleep 3; docker info *> $null } until ($LASTEXITCODE -eq 0)
}

Write-Host "Building and starting the lab (first time takes a few minutes)..." -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw "docker compose failed" }

Write-Host "Waiting for the ML sensor to learn the baseline (~30 s)..." -ForegroundColor Cyan
do { Start-Sleep 2; $log = docker logs iot-ml 2>&1 | Out-String } until ($log -match "model trained")
Invoke-RestMethod -Method Post http://localhost:8080/api/reset | Out-Null

Write-Host "Lab ready -> http://localhost:8080  (press F for fullscreen)" -ForegroundColor Green
Start-Process "http://localhost:8080"
