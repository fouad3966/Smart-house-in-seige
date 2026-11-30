#!/usr/bin/env bash
# Linux / macOS: start the IoT lab and print the presentation URL.
set -e
cd "$(dirname "$0")"
docker compose up -d --build
echo "Waiting for the ML sensor to learn the baseline (~30 s)..."
until docker logs iot-ml 2>&1 | grep -q "model trained"; do sleep 2; done
curl -s -X POST http://localhost:8080/api/reset > /dev/null
echo "Lab ready -> http://localhost:8080  (press F for fullscreen)"
