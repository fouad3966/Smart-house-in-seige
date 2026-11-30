"""
Anomaly-based NIDS sensor for the smart-home bridge (br-iot).

  * sniffs every packet on the bridge (passive, like a SPAN/TAP port)
  * every 1 s builds a feature vector of the traffic window
  * LEARNS the normal behaviour of the house during the first LEARN_SECONDS (no attack labels needed)
  * then scores each window with:
      - an Isolation Forest   (multivariate outlier detector, Liu et al. 2008)
      - a per-feature baseline (z-score -> explains WHICH feature is abnormal)
  * streams flows + scores to the presentation server over UDP
"""
import json
import os
import socket
import threading
import time
from collections import Counter, defaultdict

import numpy as np
from scapy.all import IP, TCP, UDP, AsyncSniffer
from sklearn.ensemble import IsolationForest

IFACE = os.environ.get("IFACE", "br-iot")
MONITOR = (os.environ.get("MONITOR_HOST", "172.30.0.5"), 5005)
LEARN = int(os.environ.get("LEARN_SECONDS", "30"))
Z_THR = 6.0  # a feature more than 6 standard deviations from its baseline is anomalous
BPF = "ip and not host 172.30.0.1 and not port 8080 and not port 9000 and not udp port 5005"

FEATURES = ["pkts", "bytes", "syn", "rst", "dst_ports", "conv_pairs", "telnet", "mqtt", "other_ports", "avg_size"]
NICE = {
    "pkts": "packets/s", "bytes": "bytes/s", "syn": "new TCP connections (SYN)/s", "rst": "TCP resets/s",
    "dst_ports": "distinct destination ports", "conv_pairs": "distinct host pairs", "telnet": "Telnet packets/s",
    "mqtt": "MQTT packets/s", "other_ports": "packets to unusual ports", "avg_size": "average packet size",
}

udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
lock = threading.Lock()
win = None
flows = Counter()


def new_window():
    return {"pkts": 0, "bytes": 0, "syn": 0, "rst": 0, "dports": set(), "pairs": set(),
            "telnet": 0, "mqtt": 0, "other": 0}


def send(obj):
    try:
        udp.sendto(json.dumps(obj).encode(), MONITOR)
    except OSError:
        pass


def label(pkt):
    if TCP in pkt:
        t = pkt[TCP]
        ports = (t.sport, t.dport)
        if 1883 in ports:
            return "syn" if (t.flags & 0x02 and not t.flags & 0x10 and t.dport == 1883) else "mqtt"
        if 23 in ports:
            return "telnet"
        if 80 in ports:
            return "http"
        if t.flags & 0x02 and not t.flags & 0x10:
            return "scan"
        return "tcp"
    if UDP in pkt:
        return "udp"
    return "ip"


def on_packet(pkt):
    if IP not in pkt:
        return
    ip = pkt[IP]
    with lock:
        w = win
        w["pkts"] += 1
        w["bytes"] += len(pkt)
        w["pairs"].add((ip.src, ip.dst))
        if TCP in pkt:
            t = pkt[TCP]
            w["dports"].add(t.dport)
            if t.flags & 0x02 and not t.flags & 0x10:
                w["syn"] += 1
            if t.flags & 0x04:
                w["rst"] += 1
            if 23 in (t.sport, t.dport):
                w["telnet"] += 1
            elif 1883 in (t.sport, t.dport):
                w["mqtt"] += 1
            elif t.dport not in (80,) and t.sport not in (80,):
                w["other"] += 1
        flows[(ip.src, ip.dst, label(pkt))] += 1


def vectorize(w):
    return np.array([w["pkts"], w["bytes"], w["syn"], w["rst"], len(w["dports"]), len(w["pairs"]),
                     w["telnet"], w["mqtt"], w["other"], (w["bytes"] / w["pkts"]) if w["pkts"] else 0.0], float)


def flow_pusher():
    """4x per second, push aggregated flows (for the 3D packet animation)."""
    global flows
    while True:
        time.sleep(0.25)
        with lock:
            items, flows = flows, Counter()
        if items:
            send({"type": "flows", "items": [{"s": s, "d": d, "p": p, "n": n} for (s, d, p), n in items.most_common(40)]})


def main():
    global win
    win = new_window()
    sniffer = AsyncSniffer(iface=IFACE, filter=BPF, prn=on_packet, store=False)
    sniffer.start()
    threading.Thread(target=flow_pusher, daemon=True).start()
    print(f"[ml] sniffing {IFACE}; learning normal behaviour for {LEARN}s", flush=True)

    retrain = threading.Event()

    def control():  # POST /api/ml/retrain on the monitor sends "retrain" here (UDP 5006)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.bind(("0.0.0.0", 5006))
        while True:
            if s.recv(64).strip() == b"retrain":
                retrain.set()

    threading.Thread(target=control, daemon=True).start()

    baseline, model, mu, sd, if_thr = [], None, None, None, None
    t_start = time.time()
    while True:
        time.sleep(1.0)
        if retrain.is_set():  # e.g. the baseline was learned while an attack was running
            retrain.clear()
            baseline, model, t_start = [], None, time.time()
            print(f"[ml] retrain requested: learning normal behaviour again for {LEARN}s", flush=True)
        with lock:
            w, win = win, new_window()
        x = vectorize(w)
        if model is None:
            baseline.append(x)
            elapsed = int(time.time() - t_start)
            send({"type": "ml", "phase": "learning", "progress": min(elapsed / LEARN, 1.0),
                  "features": dict(zip(FEATURES, x.round(1).tolist()))})
            if elapsed >= LEARN and len(baseline) >= 10:
                B = np.array(baseline[2:])  # drop first windows (start-up noise)
                # Isolation Forest works on log-scaled counts (traffic volumes are heavy-tailed)
                model = IsolationForest(n_estimators=200, contamination="auto", random_state=7).fit(np.log1p(B))
                mu = B.mean(axis=0)
                sd = np.maximum(B.std(axis=0), 1.0 + 0.15 * np.abs(mu))  # floor: avoid /0 on constant features
                train = -model.score_samples(np.log1p(B))
                if_thr = float(train.max()) + 0.03
                print(f"[ml] model trained on {len(B)} windows, IF threshold {if_thr:.3f}", flush=True)
                send({"type": "ml", "phase": "armed", "windows": len(B),
                      "baseline": dict(zip(FEATURES, mu.round(1).tolist()))})
            continue

        if_score = float(-model.score_samples(np.log1p(x).reshape(1, -1))[0])
        z = (x - mu) / sd
        top = int(np.argmax(z))
        zmax = float(z[top])
        if_hit, z_hit = if_score > if_thr, zmax > Z_THR
        anomaly = if_hit or z_hit
        # 0..100 "threat meter". s = how far past the decision boundary we are (0 = exactly on it),
        # using the strongest of the two detectors. The meter is 40 exactly at the boundary, so the
        # red dashed line at 40 on the dashboard IS the anomaly threshold:
        #   normal  (s <= 0): 0..40        anomaly (s > 0): 40..100
        s = max((if_score - if_thr) / 0.1, (zmax - Z_THR) / Z_THR)
        meter = 40.0 * max(0.0, 1.0 + s) if s <= 0 else 40.0 + 60.0 * (1.0 - float(np.exp(-s)))
        msg = {"type": "ml", "phase": "detect", "if_score": round(if_score, 3), "if_threshold": round(if_thr, 3),
               "z_max": round(zmax, 1), "meter": round(meter, 1), "anomaly": bool(anomaly),
               "by": ("Isolation Forest + baseline" if if_hit and z_hit else "Isolation Forest" if if_hit else "baseline z-score" if z_hit else ""),
               "top_feature": NICE[FEATURES[top]], "top_value": round(float(x[top]), 1),
               "top_baseline": round(float(mu[top]), 1),
               "features": dict(zip(FEATURES, x.round(1).tolist()))}
        send(msg)
        if anomaly:
            print(f"[ml] ANOMALY ({msg['by']}) if={if_score:.3f}/{if_thr:.3f} z={zmax:.1f} on {FEATURES[top]}={x[top]:.0f} (baseline {mu[top]:.1f})", flush=True)


if __name__ == "__main__":
    main()
