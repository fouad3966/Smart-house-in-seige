@echo off
REM ---------------------------------------------------------------------------
REM  Live Wireshark capture of the smart-home bridge (br-iot) inside Docker.
REM  tcpdump runs in the iot-ml container and streams pcap to Wireshark's stdin.
REM  Filter hides the lab's own control traffic (presentation server, WebSocket).
REM  Run it ONCE; close the Wireshark window when done. Running it again first
REM  stops the old live streams (they keep running inside the lab otherwise).
REM ---------------------------------------------------------------------------
set WS="C:\Program Files\Wireshark\Wireshark.exe"
if not exist %WS% (
  echo Wireshark not found at %WS% - install it from https://www.wireshark.org/download.html
  pause
  exit /b 1
)
docker inspect -f "{{.State.Running}}" iot-ml 2>nul | findstr /i true >nul
if errorlevel 1 (
  echo The lab is not running. Start it first: powershell -ExecutionPolicy Bypass -File lab\start.ps1
  pause
  exit /b 1
)
REM stop leftover live streams from previous runs (recordings made with record.bat are kept)
docker exec iot-ml sh -c "for p in /proc/[0-9]*; do case $(tr '\0' ' ' < $p/cmdline 2>/dev/null) in tcpdump*-w\ -*) kill ${p#/proc/};; esac; done"
echo Capturing the smart-home network live - close Wireshark to stop.
REM -k start capturing now, -S update the list live, -l auto-scroll to the newest packets
docker exec iot-ml tcpdump -i br-iot -U -s 0 -w - "ip and not host 172.30.0.1 and not port 8080 and not port 9000 and not udp port 5005" | %WS% -k -S -l -i -
