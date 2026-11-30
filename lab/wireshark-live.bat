@echo off
REM ---------------------------------------------------------------------------
REM  Live Wireshark capture of the smart-home bridge (br-iot) inside Docker.
REM  tcpdump runs in the iot-ml container and streams pcap to Wireshark's stdin.
REM  Filter hides the lab's own control traffic (presentation server, WebSocket).
REM ---------------------------------------------------------------------------
set WS="C:\Program Files\Wireshark\Wireshark.exe"
if not exist %WS% (
  echo Wireshark not found at %WS% - install it from https://www.wireshark.org/download.html
  pause
  exit /b 1
)
docker exec iot-ml tcpdump -i br-iot -U -s 0 -w - "ip and not host 172.30.0.1 and not port 8080 and not port 9000 and not udp port 5005" | %WS% -k -i -
