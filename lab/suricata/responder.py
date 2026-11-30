"""
Active-response IPS: Suricata alert  ->  iptables DROP on the home gateway.

Reads /var/log/suricata/eve.json. When /shared/ips_mode == "on", every attack alert causes the
offending (non-trusted) host to be blocked in the DOCKER-USER chain for traffic crossing br-iot.
Switching IPS off removes all rules created here.
"""
import json
import os
import shlex
import socket
import subprocess
import sys
import time

EVE = "/var/log/suricata/eve.json"
MODE = "/shared/ips_mode"
TAG = "iotlab-ips"
TRUSTED = {"172.30.0.1", "172.30.0.5", "172.30.0.10", "172.30.0.21", "172.30.0.22", "172.30.0.23", "172.30.0.24"}
POLICY_ONLY = {1000007}  # "cleartext credentials" is a hygiene finding, not a reason to cut a device off
MONITOR = ("172.30.0.5", 5005)
udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
blocked = set()


def ipt(*args):
    r = subprocess.run(["iptables", *args], capture_output=True, text=True)
    if r.returncode != 0:  # never fail silently: an IPS that can't write rules must say so
        print(f"[ips] ERROR iptables {' '.join(args)} -> {r.stderr.strip()}", flush=True)
    return r


def flush():
    out = ipt("-S", "DOCKER-USER").stdout
    for line in out.splitlines():
        if TAG in line and line.startswith("-A"):
            ipt("-D", *shlex.split(line)[1:])  # shlex keeps quoted comments intact
    blocked.clear()


def block(ip, reason, sid):
    if ip in blocked or ip in TRUSTED:
        return
    for direction in ("-s", "-d"):
        ipt("-I", "DOCKER-USER", "-i", "br-iot", direction, ip, "-j", "DROP", "-m", "comment", "--comment", TAG)
    # keep the LAB CONTROL channel open (presentation buttons -> attacker API :9000, attacker logs -> :5005).
    # It is not part of the scenario; without it the demo could not show that the attack failed.
    for rule in (["-s", ip, "-d", "172.30.0.5", "-p", "udp", "--dport", "5005"],
                 ["-s", "172.30.0.5", "-d", ip, "-p", "tcp", "--dport", "9000"],
                 ["-s", ip, "-d", "172.30.0.5", "-p", "tcp", "--sport", "9000"]):
        ipt("-I", "DOCKER-USER", "-i", "br-iot", *rule, "-j", "ACCEPT", "-m", "comment", "--comment", TAG + "-control")
    blocked.add(ip)
    print(f"[ips] BLOCKED {ip}  (sid {sid}: {reason})", flush=True)
    udp.sendto(json.dumps({"type": "block", "ip": ip, "reason": reason, "sid": sid,
                           "rule": f"iptables -I DOCKER-USER -s {ip} -j DROP"}).encode(), MONITOR)


def mode():
    try:
        with open(MODE) as fh:
            return fh.read().strip()
    except OSError:
        return "off"


def main():
    if "--flush" in sys.argv:
        return flush()
    flush()
    while not os.path.exists(EVE):
        time.sleep(0.5)
    f = open(EVE, "r", errors="replace")
    f.seek(0, 2)
    ino = os.fstat(f.fileno()).st_ino
    last_mode = mode()
    last_stats = 0.0
    partial = ""
    while True:
        if blocked and time.time() - last_stats > 1.0:  # how many packets the firewall has eaten
            last_stats = time.time()
            out = ipt("-L", "DOCKER-USER", "-v", "-n", "-x").stdout
            pk = sum(int(l.split()[0]) for l in out.splitlines()
                     if TAG in l and "control" not in l and " DROP " in f" {l} " and l.split()[0].isdigit())
            udp.sendto(json.dumps({"type": "dropstats", "packets": pk, "hosts": sorted(blocked)}).encode(), MONITOR)
        m = mode()
        if m != last_mode:
            if m != "on":
                flush()
                print("[ips] IPS OFF - all block rules removed", flush=True)
            else:
                print("[ips] IPS ON - attack alerts will now be blocked", flush=True)
            last_mode = m
        line = partial + f.readline()
        partial = ""
        if line and not line.endswith("\n"):  # Suricata is still writing this line: finish it later
            partial = line
            line = ""
        if not line:
            try:
                if os.stat(EVE).st_ino != ino:
                    f.close()
                    partial = ""
                    f = open(EVE, "r", errors="replace")
                    ino = os.fstat(f.fileno()).st_ino
            except FileNotFoundError:
                pass
            time.sleep(0.1)
            continue
        if m != "on" or '"alert"' not in line:
            continue
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if ev.get("event_type") != "alert":
            continue
        sid = ev["alert"]["signature_id"]
        if sid in POLICY_ONLY:
            continue
        src, dst = ev.get("src_ip"), ev.get("dest_ip")
        offender = dst if src in TRUSTED else src
        block(offender, ev["alert"]["signature"], sid)


if __name__ == "__main__":
    main()
