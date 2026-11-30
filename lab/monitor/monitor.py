"""
Home-app + SOC bridge + presentation web server  (http://localhost:8080)

  - serves the presentation website (mounted at /website)
  - /ws        : WebSocket pushing live flows, Suricata alerts, ML scores, device states
  - /api/...   : buttons of the presentation (launch attack stage, IPS on/off, reset house)
  - acts as the legitimate smartphone app of the house (MQTT client 172.30.0.5)
"""
import asyncio
import json
import os
import random
import socket
import threading
import time
from collections import defaultdict

import aiohttp
import paho.mqtt.client as mqtt
from aiohttp import web

WEBSITE = os.environ.get("WEBSITE", "/website")
EVE = os.environ.get("EVE", "/suricata/eve.json")
MODE_FILE = "/shared/ips_mode"
ATTACKER = "http://172.30.0.66:9000"

clients: set = set()
loop: asyncio.AbstractEventLoop = None
state = {
    "devices": {"thermostat": {}, "doorlock": {"lock": "LOCKED"}, "plug": {}, "camera": {}},
    "ips": "off", "alerts": 0, "blocked": 0, "ml": {"phase": "starting"},
}
history = []  # last alerts (for late-joining browsers)


_ctl = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)  # commands to the ML sensor


async def _send(ws, data):
    try:
        await ws.send_str(data)
    except Exception:  # browser closed mid-send: just forget it
        clients.discard(ws)


def broadcast(obj):
    data = json.dumps(obj)
    for ws in list(clients):
        if not ws.closed:
            asyncio.ensure_future(_send(ws, data))


def bcast_threadsafe(obj):
    if loop:
        loop.call_soon_threadsafe(broadcast, obj)


# ------------------------------------------------------------------ MQTT home app
mq = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="home-app")
mq.username_pw_set("home", "S3cretHome!")


def on_connect(c, u, f, rc, p=None):
    c.subscribe([("home/+/+", 0), ("home/+/+/+", 0)])  # no '#' wildcard: the app only asks for what it needs


def on_message(c, u, m):
    payload = m.payload.decode(errors="replace")
    t, d = m.topic, state["devices"]
    try:
        if t == "home/livingroom/temperature":
            d["thermostat"] = json.loads(payload)
        elif t == "home/door/lock/state":
            d["doorlock"] = {"lock": payload}
        elif t == "home/plug/power":
            d["plug"] = json.loads(payload)
        elif t == "home/camera/motion":
            d["camera"] = json.loads(payload)
        else:
            return
    except ValueError:
        return
    snapshot = {k: dict(v) for k, v in d.items()}  # never hand the live dict to the asyncio thread
    bcast_threadsafe({"type": "device", "topic": t, "devices": snapshot})


def mqtt_thread():
    mq.on_connect, mq.on_message = on_connect, on_message
    while True:
        try:
            mq.connect("172.30.0.10", 1883, keepalive=30)
            break
        except OSError:
            time.sleep(2)
    mq.loop_start()
    while True:  # normal life: the owner sometimes toggles the plug from the phone
        time.sleep(random.uniform(18, 30))
        mq.publish("home/plug/set", random.choice(["ON", "OFF", "ON"]))


# ------------------------------------------------------------------ UDP from ML sensor & attacker
class Udp(asyncio.DatagramProtocol):
    def datagram_received(self, data, addr):
        try:
            obj = json.loads(data)
        except ValueError:
            return
        t = obj.get("type")
        if t == "ml":
            state["ml"] = obj
        elif t == "block":
            hosts = state.setdefault("blocked_hosts", [])
            if obj["ip"] not in hosts:
                hosts.append(obj["ip"])
            state["blocked"] += 1          # one IPS block action (host cut off by the gateway)
            obj["blocked_total"] = state["blocked"]
        elif t == "dropstats":
            state["dropped_packets"] = obj["packets"]
        broadcast(obj)


# ------------------------------------------------------------------ Suricata eve.json tail
async def tail_eve():
    pending = defaultdict(lambda: {"n": 0})
    pos, inode = 0, None
    try:  # monitor (re)started while Suricata keeps running: don't replay old alerts
        st0 = os.stat(EVE)
        pos, inode = st0.st_size, st0.st_ino
    except FileNotFoundError:
        pass
    last_flush = time.time()
    while True:
        try:
            st = os.stat(EVE)
            if st.st_ino != inode or st.st_size < pos:
                inode, pos = st.st_ino, 0
            if st.st_size > pos:
                with open(EVE, "rb") as f:
                    f.seek(pos)
                    chunk = f.read(4_000_000)
                # only consume complete lines; a line Suricata is still writing is read next time
                end = chunk.rfind(b"\n")
                if end < 0:
                    chunk = b""
                else:
                    chunk = chunk[:end + 1]
                    pos += end + 1
                for line in chunk.decode(errors="replace").splitlines():
                    if '"event_type":"alert"' not in line and '"event_type": "alert"' not in line:
                        continue
                    try:
                        ev = json.loads(line)
                    except ValueError:
                        continue
                    a = ev["alert"]
                    key = (a["signature_id"], ev.get("src_ip"), a.get("action"))
                    p = pending[key]
                    p["n"] += 1
                    p.update(sig=a["signature"], sid=a["signature_id"], sev=a.get("severity", 3),
                             action=a.get("action", "allowed"), src=ev.get("src_ip"), dst=ev.get("dest_ip"),
                             dport=ev.get("dest_port"), proto=ev.get("app_proto") or ev.get("proto"),
                             cat=a.get("category", ""), ts=ev.get("timestamp"))
        except FileNotFoundError:
            pos, inode = 0, None
        except Exception as e:  # never die
            print("eve error", e, flush=True)
        if pending and time.time() - last_flush > 0.3:
            for p in pending.values():
                state["alerts"] += p["n"]
                if p["action"] == "blocked":
                    state["blocked"] += p["n"]
                msg = {"type": "alert", "count": p["n"], **{k: v for k, v in p.items() if k != "n"},
                       "total": state["alerts"], "blocked_total": state["blocked"]}
                history.append(msg)
                broadcast(msg)
            del history[:-60]
            pending.clear()
            last_flush = time.time()
        await asyncio.sleep(0.2)


# ------------------------------------------------------------------ HTTP
async def ws_handler(request):
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(request)
    clients.add(ws)
    await ws.send_str(json.dumps({"type": "hello", "state": state, "history": history[-20:]}))
    try:
        async for _ in ws:
            pass
    finally:
        clients.discard(ws)
    return ws


async def attack(request):
    name = request.match_info["name"]
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=3)) as s:
            async with s.post(f"{ATTACKER}/{name}") as r:
                return web.json_response(await r.json(), status=r.status)
    except Exception as e:
        return web.json_response({"error": str(e)}, status=502)


async def ips(request):
    mode = "on" if request.match_info["mode"] == "on" else "off"
    with open(MODE_FILE, "w") as f:
        f.write(mode)
    state["ips"] = mode
    broadcast({"type": "ips", "mode": mode})
    return web.json_response({"ips": mode})


async def reset(request):
    # 1) abort any attack still running (and make the bot forget looted credentials)
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=2)) as s:
            async with s.post(f"{ATTACKER}/stop") as r:
                await r.read()
    except Exception as e:
        print("attacker stop failed:", e, flush=True)
    await asyncio.sleep(0.3)
    mq.publish("home/door/lock/set", "LOCK")
    mq.publish("home/thermostat/set", "21")
    with open(MODE_FILE, "w") as f:
        f.write("off")
    state.update(alerts=0, blocked=0, ips="off", blocked_hosts=[], dropped_packets=0)
    history.clear()
    broadcast({"type": "reset"})
    broadcast({"type": "ips", "mode": "off"})
    return web.json_response({"reset": True})


async def ml_retrain(request):
    # the ML sensor runs in the host network namespace = the bridge gateway 172.30.0.1
    _ctl.sendto(b"retrain", ("172.30.0.1", 5006))
    return web.json_response({"retrain": True})


async def get_state(request):
    return web.json_response(state)


async def index(request):
    return web.FileResponse(os.path.join(WEBSITE, "index.html"))


@web.middleware
async def nocache(request, handler):
    resp = await handler(request)
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def main():
    global loop
    loop = asyncio.get_running_loop()
    try:
        state["ips"] = open(MODE_FILE).read().strip() or "off"
    except OSError:
        os.makedirs("/shared", exist_ok=True)
        open(MODE_FILE, "w").write("off")
    threading.Thread(target=mqtt_thread, daemon=True).start()
    await loop.create_datagram_endpoint(Udp, local_addr=("0.0.0.0", 5005))
    asyncio.ensure_future(tail_eve())
    app = web.Application(middlewares=[nocache])
    app.add_routes([
        web.get("/ws", ws_handler),
        web.post("/api/attack/{name}", attack),
        web.post("/api/ips/{mode}", ips),
        web.post("/api/reset", reset),
        web.post("/api/ml/retrain", ml_retrain),
        web.get("/api/state", get_state),
        web.get("/", index),
        web.static("/", WEBSITE, show_index=False),
    ])
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", 8080).start()
    print("monitor on :8080", flush=True)
    await asyncio.Event().wait()


if __name__ == "__main__":
    asyncio.run(main())
