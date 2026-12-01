#!/usr/bin/env bash
# Linux / macOS: start the IoT lab and print the presentation URL.
set -e
cd "$(dirname "$0")"
# offline, --build may fail while checking Docker Hub: fall back to the already-built images
docker compose up -d --build || { echo "Build step failed (no Internet?) - starting the already-built lab"; docker compose up -d; }
echo "Waiting for the ML sensor to learn the baseline (~30 s)..."
ready=""
for _ in $(seq 1 60); do               # 60 x 3 s = 3 min max
  sleep 3
  if curl -s --max-time 3 http://localhost:8080/api/state | grep -Eq '"phase": "(armed|detect)"'; then ready=1; break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' iot-ml 2>/dev/null)" != "true" ]; then
    echo "iot-ml is not running - check: docker logs iot-ml"; exit 1
  fi
done
[ -n "$ready" ] || echo "ML not ready after 3 minutes - the lab still works; check: docker logs iot-ml"
curl -s -X POST http://localhost:8080/api/reset > /dev/null || true
echo "Lab ready -> http://localhost:8080  (press F for fullscreen)"
