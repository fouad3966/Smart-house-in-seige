@echo off
REM Record the smart-home traffic to lab\captures\<name>.pcap  (Ctrl+C to stop)
REM usage:  record.bat my_run
set NAME=%1
if "%NAME%"=="" set NAME=capture_%RANDOM%
echo Recording to captures\%NAME%.pcap  - press Ctrl+C to stop
docker exec iot-ml tcpdump -i br-iot -U -s 0 -w /captures/%NAME%.pcap "ip and not host 172.30.0.1 and not port 8080 and not port 9000 and not udp port 5005"
