# Tiny local helper behind the presentation's "Open live Wireshark" button.
#
# A web page cannot start programs, but it can call this helper:
#   GET http://127.0.0.1:8091/open   -> runs lab\wireshark-live.bat
# It listens on 127.0.0.1 only (not reachable from the network) and does nothing else.
# lab\start.ps1 starts it hidden automatically. To start it by hand:
#   powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File .\lab\wireshark-helper.ps1
param([int]$Port = 8091)

$bat = Join-Path $PSScriptRoot "wireshark-live.bat"
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
try { $listener.Start() } catch { Write-Host "Helper already running (port $Port busy)."; exit 0 }
Write-Host "Wireshark helper listening on http://127.0.0.1:$Port/open"

$last = [datetime]::MinValue
while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $stream = $client.GetStream()
    $reader = New-Object System.IO.StreamReader($stream)
    $requestLine = $reader.ReadLine()
    $status = "404 Not Found"; $body = "unknown"
    if ($requestLine -match '^GET /open') {
      # ignore double clicks (one launch per 3 s)
      if (((Get-Date) - $last).TotalSeconds -gt 3) {
        Start-Process -FilePath $bat -WindowStyle Minimized
        $last = Get-Date
      }
      $status = "200 OK"; $body = "opening Wireshark"
    } elseif ($requestLine -match '^GET /ping') {
      $status = "200 OK"; $body = "ok"
    }
    $resp = "HTTP/1.1 $status`r`nContent-Type: text/plain`r`nAccess-Control-Allow-Origin: *`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n$body"
    $bytes = [System.Text.Encoding]::ASCII.GetBytes($resp)
    $stream.Write($bytes, 0, $bytes.Length)
  } catch { } finally { $client.Close() }
}
