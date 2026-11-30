"""
Simulated smart-home device. One script, four personalities (ROLE env var):

  thermostat : publishes temperature, obeys home/thermostat/set
  doorlock   : publishes lock state, obeys home/door/lock/set  (LOCK / UNLOCK)
  plug       : publishes power draw, obeys home/plug/set       (ON / OFF)
  camera     : publishes motion events AND exposes the classic IoT mistakes:
                 - Telnet (23/tcp) with a factory-default password (Mirai dictionary entry)
                 - a tiny HTTP admin page (80/tcp)
                 - the MQTT credentials stored in clear text in /etc/config/mqtt.conf

Educational lab only - these services listen exclusively inside the isolated Docker network.
"""
import json
import os
import random
import socketserver
import threading
import time

import paho.mqtt.client as mqtt

ROLE = os.environ.get("ROLE", "thermostat")
BROKER = os.environ.get("BROKER", "172.30.0.10")
MQTT_USER, MQTT_PASS = "home", "S3cretHome!"

state = {
    "thermostat": {"temp": 21.0, "target": 21.0},
    "doorlock": {"lock": "LOCKED"},
    "plug": {"power": "ON", "watts": 42.0},
    "camera": {"motion": False},
}[ROLE]


def log(*a):
    print(f"[{ROLE}]", *a, flush=True)


# ----------------------------------------------------------------------------- MQTT
def on_connect(client, userdata, flags, rc, props=None):
    log("connected to broker rc=", rc)
    if ROLE == "thermostat":
        client.subscribe("home/thermostat/set")
    elif ROLE == "doorlock":
        client.subscribe("home/door/lock/set")
    elif ROLE == "plug":
        client.subscribe("home/plug/set")


def on_message(client, userdata, msg):
    payload = msg.payload.decode(errors="replace").strip()
    log("command", msg.topic, payload)
    if ROLE == "doorlock" and payload.upper() in ("LOCK", "UNLOCK"):
        state["lock"] = "LOCKED" if payload.upper() == "LOCK" else "UNLOCKED"
        publish_state(client)
    elif ROLE == "thermostat":
        try:
            state["target"] = float(payload)
        except ValueError:
            pass
    elif ROLE == "plug" and payload.upper() in ("ON", "OFF"):
        state["power"] = payload.upper()
        publish_state(client)


def publish_state(client):
    if ROLE == "thermostat":
        client.publish("home/livingroom/temperature", json.dumps({"c": round(state["temp"], 2), "target": state["target"]}))
    elif ROLE == "doorlock":
        client.publish("home/door/lock/state", state["lock"], retain=True)
    elif ROLE == "plug":
        client.publish("home/plug/power", json.dumps({"state": state["power"], "w": round(state["watts"], 1)}))
    elif ROLE == "camera":
        client.publish("home/camera/motion", json.dumps({"motion": state["motion"], "ts": int(time.time())}))


def mqtt_loop():
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"{ROLE}-01")
    client.username_pw_set(MQTT_USER, MQTT_PASS)
    client.on_connect = on_connect
    client.on_message = on_message
    while True:
        try:
            client.connect(BROKER, 1883, keepalive=30)
            break
        except OSError:
            time.sleep(2)
    client.loop_start()
    period = {"thermostat": 2.0, "doorlock": 10.0, "plug": 3.0, "camera": 4.0}[ROLE]
    while True:
        if ROLE == "thermostat":
            state["temp"] += (state["target"] - state["temp"]) * 0.15 + random.uniform(-0.15, 0.15)
        elif ROLE == "plug":
            state["watts"] = (random.uniform(38, 47) if state["power"] == "ON" else 0.0)
        elif ROLE == "camera":
            state["motion"] = random.random() < 0.2
        publish_state(client)
        time.sleep(period * random.uniform(0.7, 1.3))  # jitter = realistic, gives the ML baseline some variance


# ----------------------------------------------------------------------------- camera: weak Telnet
TELNET_USER, TELNET_PASS = "root", "vizxv"  # real default of some DVR/camera firmwares - present in Mirai's list
FAKE_FILES = {
    "/etc/config/mqtt.conf": f"broker=172.30.0.10\nport=1883\nmqtt_user={MQTT_USER}\nmqtt_pass={MQTT_PASS}\n",
    "/etc/passwd": "root:x:0:0:root:/root:/bin/sh\n",
}


class TelnetHandler(socketserver.StreamRequestHandler):
    timeout = 30

    def w(self, s):
        self.wfile.write(s.encode())

    def readline(self):
        line = self.rfile.readline(256)
        if not line:
            raise ConnectionError
        return line.decode(errors="replace").strip()

    def handle(self):
        try:
            for _ in range(3):
                self.w("\r\nIPCam-HD login: ")
                user = self.readline()
                self.w("Password: ")
                pwd = self.readline()
                if user == TELNET_USER and pwd == TELNET_PASS:
                    log("TELNET LOGIN SUCCESS from", self.client_address[0])
                    return self.shell()
                time.sleep(0.3)
                self.w("\r\nLogin incorrect\r\n")
        except (ConnectionError, OSError):
            pass

    def shell(self):
        self.w("\r\n\r\nBusyBox v1.19.4 (2015-03-12) built-in shell (ash)\r\n# ")
        while True:
            cmd = self.readline()
            if cmd in ("exit", "quit"):
                return
            if cmd.startswith("cat "):
                out = FAKE_FILES.get(cmd[4:].strip(), "cat: can't open file\n")
            elif cmd.startswith("/bin/busybox"):
                word = cmd.split()[-1] if len(cmd.split()) > 1 else ""
                out = f"{word}: applet not found\n"
            elif cmd in ("enable", "system", "shell", "sh", ""):
                out = ""
            elif cmd == "uname -a":
                out = "Linux ipcam 3.10.14 #1 PREEMPT armv7l GNU/Linux\n"
            elif cmd == "ls /etc/config":
                out = "mqtt.conf  network.conf  wifi.conf\n"
            else:
                out = f"sh: {cmd.split()[0]}: not found\n"
            self.w(out.replace("\n", "\r\n") + "# ")


class HttpHandler(socketserver.StreamRequestHandler):
    timeout = 5

    def handle(self):
        try:
            self.rfile.readline(1024)
            body = "<html><title>IPCam-HD Web Admin</title><body><h3>IPCam-HD v2.1</h3>login: admin / admin</body></html>"
            self.wfile.write(
                (f"HTTP/1.0 200 OK\r\nServer: GoAhead-Webs\r\nContent-Type: text/html\r\n"
                 f"Content-Length: {len(body)}\r\n\r\n{body}").encode())
        except OSError:
            pass


class TS(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    if ROLE == "camera":
        threading.Thread(target=TS(("0.0.0.0", 23), TelnetHandler).serve_forever, daemon=True).start()
        threading.Thread(target=TS(("0.0.0.0", 80), HttpHandler).serve_forever, daemon=True).start()
        log("telnet :23 and http :80 listening (weak defaults!)")
    mqtt_loop()
