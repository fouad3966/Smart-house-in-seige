"""
Offline "Wireshark-style" analysis of a lab capture -> JSON used by the presentation.
Reproduces what we show by hand in Wireshark:
  Statistics > I/O Graph, Protocol Hierarchy, Conversations, Follow TCP Stream, MQTT CONNECT credentials.

Run (from lab/):
  docker run --rm -v "%cd%/captures:/captures" -v "%cd%/tools:/tools" -v "%cd%/../website/data:/out" iotlab-ml \
      python /tools/analyze_pcap.py /captures/run_ids.pcap /out/evidence_ids.json
"""
import json
import sys
from collections import Counter, defaultdict

from scapy.all import IP, TCP, UDP, PcapReader

src, out = sys.argv[1], sys.argv[2]
io = defaultdict(Counter)        # second -> category -> packets
proto = Counter()
convs = Counter()
creds, subs, pubs = [], [], []
streams = defaultdict(bytes)     # telnet streams (client<->server) ordered
t0 = None
n = 0


def mqtt_str(b, i):
    ln = int.from_bytes(b[i:i + 2], "big")
    return b[i + 2:i + 2 + ln].decode(errors="replace"), i + 2 + ln


def remaining_len(b, i):
    mult, val = 1, 0
    while True:
        d = b[i]
        val += (d & 127) * mult
        i += 1
        if not d & 128:
            return val, i
        mult *= 128


for pkt in PcapReader(src):
    if IP not in pkt:
        continue
    n += 1
    ts = float(pkt.time)
    t0 = t0 if t0 is not None else ts
    sec = int(ts - t0)
    ip = pkt[IP]
    cat = "other"
    if TCP in pkt:
        t = pkt[TCP]
        syn_only = t.flags & 0x02 and not t.flags & 0x10
        if 1883 in (t.sport, t.dport):
            handshake_noise = (t.flags & 0x02 or t.flags & 0x04) and not bytes(t.payload)
            cat = "flood" if (handshake_noise and "172.30.0.66" in (ip.src, ip.dst)) else "mqtt"
            proto["TCP / MQTT"] += 1
        elif 23 in (t.sport, t.dport):
            cat = "telnet"
            proto["TCP / Telnet"] += 1
        elif 80 in (t.sport, t.dport):
            cat = "scan"
            proto["TCP / HTTP"] += 1
        else:
            cat = "scan"
            proto["TCP / other ports"] += 1
        payload = bytes(t.payload)
        if payload and 1883 == t.dport:
            ptype = payload[0] >> 4
            try:
                if ptype == 1:  # CONNECT
                    rl, i = remaining_len(payload, 1)
                    pname, i = mqtt_str(payload, i)
                    flags = payload[i + 1]
                    i += 4
                    cid, i = mqtt_str(payload, i)
                    user = pwd = None
                    if flags & 0x04:
                        _, i = mqtt_str(payload, i); _, i = mqtt_str(payload, i)
                    if flags & 0x80:
                        user, i = mqtt_str(payload, i)
                    if flags & 0x40:
                        pwd, i = mqtt_str(payload, i)
                    creds.append({"t": round(ts - t0, 2), "src": ip.src, "client_id": cid, "user": user, "password": pwd})
                elif ptype == 8:  # SUBSCRIBE
                    rl, i = remaining_len(payload, 1)
                    i += 2
                    topic, i = mqtt_str(payload, i)
                    subs.append({"t": round(ts - t0, 2), "src": ip.src, "topic": topic})
                elif ptype == 3:  # PUBLISH
                    rl, i = remaining_len(payload, 1)
                    start = i
                    topic, i = mqtt_str(payload, i)
                    if payload[0] & 0x06:
                        i += 2
                    msg = payload[i:start + rl].decode(errors="replace")
                    if topic.endswith("/set"):
                        pubs.append({"t": round(ts - t0, 2), "src": ip.src, "topic": topic, "msg": msg})
            except (IndexError, ValueError):
                pass
        if payload and 23 in (t.sport, t.dport):
            client = ip.src if t.dport == 23 else ip.dst
            key = (client, t.sport if t.dport == 23 else t.dport)
            streams[key] += (b">> " if t.dport == 23 else b"") + payload
    elif UDP in pkt:
        proto["UDP"] += 1
    convs[tuple(sorted((ip.src, ip.dst)))] += 1
    io[sec][cat] += 1

secs = max(io) + 1 if io else 0
cats = ["mqtt", "telnet", "scan", "flood", "other"]
success = next((v for v in streams.values() if b"BusyBox" in v), b"")
result = {
    "file": src.split("/")[-1], "packets": n, "duration_s": secs,
    "io": {c: [io[s][c] for s in range(secs)] for c in cats},
    "protocols": proto.most_common(),
    "conversations": [{"a": a, "b": b, "packets": c} for (a, b), c in convs.most_common(8)],
    "mqtt_credentials": creds[:12], "mqtt_subscriptions": subs[:12], "mqtt_commands": pubs[:12],
    "telnet_sessions": len(streams),
    "telnet_success_transcript": success.decode(errors="replace")[:1600],
}
json.dump(result, open(out, "w"), indent=1)
print(f"{n} packets, {secs}s, {len(creds)} MQTT logins, {len(streams)} telnet sessions -> {out}")
