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


def parse_mqtt(first_byte, body, t, src_ip):
    ptype = first_byte >> 4
    try:
        if ptype == 1:  # CONNECT
            pname, i = mqtt_str(body, 0)
            flags = body[i + 1]
            i += 4
            cid, i = mqtt_str(body, i)
            user = pwd = None
            if flags & 0x04:
                _, i = mqtt_str(body, i); _, i = mqtt_str(body, i)
            if flags & 0x80:
                user, i = mqtt_str(body, i)
            if flags & 0x40:
                pwd, i = mqtt_str(body, i)
            creds.append({"t": t, "src": src_ip, "client_id": cid, "user": user, "password": pwd})
        elif ptype == 8:  # SUBSCRIBE (first topic)
            topic, _ = mqtt_str(body, 2)
            subs.append({"t": t, "src": src_ip, "topic": topic})
        elif ptype == 3:  # PUBLISH
            topic, i = mqtt_str(body, 0)
            if first_byte & 0x06:
                i += 2
            if topic.endswith("/set"):
                pubs.append({"t": t, "src": src_ip, "topic": topic, "msg": body[i:].decode(errors="replace")})
    except (IndexError, ValueError):
        pass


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
            handshake = (t.flags & 0x02 or t.flags & 0x04) and not bytes(t.payload)
            # SYN / SYN-ACK / RST with the bot: flood candidate, decided per second below
            # (the scan's single probe and the hijack's own handshake are not flood traffic)
            cat = "synish" if (handshake and "172.30.0.66" in (ip.src, ip.dst)) else "mqtt"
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
            # one TCP segment can carry several MQTT control packets: walk them all
            i = 0
            while i < len(payload):
                try:
                    rl, body = remaining_len(payload, i + 1)
                except IndexError:
                    break
                parse_mqtt(payload[i], payload[body:body + rl], round(ts - t0, 2), ip.src)
                i = body + rl
        if payload and 23 in (t.sport, t.dport):
            client = ip.src if t.dport == 23 else ip.dst
            key = (client, t.sport if t.dport == 23 else t.dport)
            streams[key] += (b">> " if t.dport == 23 else b"") + payload
    elif UDP in pkt:
        proto["UDP"] += 1
    convs[tuple(sorted((ip.src, ip.dst)))] += 1
    io[sec][cat] += 1

FLOOD_MIN = 50  # handshake packets per second with the bot before we call it a flood
for sec, c in io.items():
    k = c.pop("synish", 0)
    c["flood" if k >= FLOOD_MIN else "mqtt"] += k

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
    "telnet_logins": sum(1 for v in streams.values() if b"BusyBox" in v),  # sessions that reached a root shell
    "telnet_success_transcript": success.decode(errors="replace")[:1600],
}
json.dump(result, open(out, "w"), indent=1)
print(f"{n} packets, {secs}s, {len(creds)} MQTT logins, {len(streams)} telnet sessions -> {out}")
