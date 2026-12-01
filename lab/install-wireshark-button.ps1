# Makes the "Open live Wireshark" button of the presentation work on this PC.
#
# A web page is not allowed to start programs, so we register a custom link type,
# iotlab-wireshark:  ->  runs lab\wireshark-live.bat
# It is stored for the current Windows user only (HKCU, no admin rights needed).
# The first time you click the button, the browser asks "Open ...?" - tick
# "Always allow localhost to open links of this type" and confirm.
#
#   Install  : powershell -ExecutionPolicy Bypass -File .\lab\install-wireshark-button.ps1
#   Uninstall: powershell -ExecutionPolicy Bypass -File .\lab\install-wireshark-button.ps1 -Uninstall
#
# It also puts a shortcut in your Windows Startup folder so the helper behind the
# button (lab\wireshark-helper.ps1, 127.0.0.1:8091 only) starts at every login,
# even when Docker brings the lab back by itself after a reboot.
param([switch]$Uninstall)

$key = "HKCU:\Software\Classes\iotlab-wireshark"
$startup = [Environment]::GetFolderPath("Startup")
if (-not $startup) { $startup = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup" }
$lnk = Join-Path $startup "IoT lab - Wireshark helper.lnk"

if ($Uninstall) {
  if (Test-Path $key) { Remove-Item $key -Recurse -Force }
  if (Test-Path $lnk) { Remove-Item $lnk -Force }
  Write-Host "Removed the iotlab-wireshark: link handler and the helper auto-start." -ForegroundColor Green
  exit 0
}

# --- auto-start the helper at login
$helper = Join-Path $PSScriptRoot "wireshark-helper.ps1"
$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut($lnk)
$s.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$s.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$helper`""
$s.WorkingDirectory = $PSScriptRoot
$s.WindowStyle = 7   # minimized
$s.Description = "Helper for the 'Open live Wireshark' button of the IoT lab presentation"
$s.Save()
Write-Host "Helper will start automatically at login: $lnk" -ForegroundColor Green

$bat = Join-Path $PSScriptRoot "wireshark-live.bat"
if (-not (Test-Path $bat)) { Write-Host "wireshark-live.bat not found next to this script." -ForegroundColor Red; exit 1 }
$batQuoted = $bat.Replace("'", "''")   # path may contain spaces or '&': pass it inside single quotes

New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name "(Default)" -Value "URL:IoT lab live Wireshark"
Set-ItemProperty -Path $key -Name "URL Protocol" -Value ""
New-Item -Path "$key\shell\open\command" -Force | Out-Null
$cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command `"Start-Process -FilePath '$batQuoted' -WindowStyle Minimized`""
Set-ItemProperty -Path "$key\shell\open\command" -Name "(Default)" -Value $cmd

Write-Host "Done. The 'Open live Wireshark' button now starts:" -ForegroundColor Green
Write-Host "  $bat"
Write-Host "If you move the project folder, run this script again."
