# How the simulation works

This document explains **everything that runs behind the presentation**: where each piece of software comes from, how the devices talk, how the attack works, and how Suricata (IDS/IPS) and the ML detector catch it. Read it before the presentation so you can answer any technical question.

---

## 1. The big picture

The whole "smart home" is a set of **Docker containers** on one laptop. Docker gives each container its own small Linux system and its own IP address. We connect them with a private virtual network, so they behave like devices on a home Wi-Fi network, except nothing leaves the laptop.

```mermaid
flowchart LR
  subgraph LAN["Docker bridge br-iot · 172.30.0.0/24  (the 'home network')"]
    APP["iot-monitor<br/>172.30.0.5<br/>owner's phone app + web server"]
    HUB["iot-hub<br/>172.30.0.10<br/>MQTT broker (Mosquitto)"]
    T["iot-thermostat<br/>172.30.0.21"]
    L["iot-doorlock<br/>172.30.0.22"]
    C["iot-camera<br/>172.30.0.23<br/>Telnet 23 + HTTP 80"]
    P["iot-plug<br/>172.30.0.24"]
    A["iot-attacker<br/>172.30.0.66<br/>Mirai-like bot"]
  end
  subgraph GW["Gateway = the Docker host (network_mode: host)"]
    S["iot-suricata<br/>Suricata 8 IDS + IPS responder"]
    M["iot-ml<br/>ML anomaly detector + tcpdump"]
  end
  T & L & C & P & APP -- MQTT 1883 --> HUB
  A -. attacks .-> C & HUB
  S -. sniffs br-iot .- LAN
  M -. sniffs br-iot .- LAN
  S -- "UDP 5005: blocks" --> APP
  M -- "UDP 5005: flows + ML scores" --> APP
  A -- "UDP 5005: attack logs" --> APP
  APP -- "HTTP + WebSocket :8080" --> BROWSER["Browser<br/>3D presentation"]
```

There are **9 containers**:

| Container | IP | Image | What it is |
|---|---|---|---|
| `iot-hub` | 172.30.0.10 | `eclipse-mosquitto:2` | MQTT broker: the "brain" of the smart home that relays every message |
| `iot-thermostat` | 172.30.0.21 | built from `lab/devices` | sends the temperature, accepts a target temperature |
| `iot-doorlock` | 172.30.0.22 | built from `lab/devices` | accepts `LOCK` / `UNLOCK`, reports its state |
| `iot-camera` | 172.30.0.23 | built from `lab/devices` | sends motion events; **vulnerable**: Telnet with a default password |
| `iot-plug` | 172.30.0.24 | built from `lab/devices` | sends power consumption, accepts `ON` / `OFF` |
| `iot-monitor` | 172.30.0.5 | built from `lab/monitor` | the owner's phone app (a legitimate MQTT client), the bridge between the lab and the browser, and the web server for the presentation |
| `iot-attacker` | 172.30.0.66 | built from `lab/attacker` | Mirai-like bot that runs the 4 attack stages |
| `iot-suricata` | host network | built from `lab/suricata` | **Suricata 8.0.8** IDS plus our IPS responder |
| `iot-ml` | host network | built from `lab/ml` | ML anomaly detector; also hosts `tcpdump` for Wireshark |

Everything is declared in one file, `lab/docker-compose.yml`, so `docker compose up -d --build` creates the network, builds the images and starts the containers in the right order.

---

## 2. Where everything comes from

### 2.1 Docker images (downloaded from Docker Hub)

| Image | Publisher | Used for | Why this one |
|---|---|---|---|
| [`eclipse-mosquitto:2`](https://hub.docker.com/_/eclipse-mosquitto) | Eclipse Foundation (official image) | MQTT broker | Mosquitto is the reference open-source MQTT broker, widely used in real smart homes (Home Assistant, etc.) |
| [`python:3.11-slim`](https://hub.docker.com/_/python) | Docker official image (Debian 12 based) | base for devices, attacker, ML, monitor | small Linux + Python; we install our libraries on top |
| [`jasonish/suricata:8.0.8`](https://hub.docker.com/r/jasonish/suricata) | Jason Ish, a core developer at OISF (the foundation that makes Suricata) | IDS/IPS | the de-facto Suricata container; **pinned to 8.0.8** (AlmaLinux 9, AF_PACKET and NFQ support) so a future release can't change the behaviour the slides describe |

The 5 other images are **built locally** from the `Dockerfile` in each folder, on top of these bases. Docker Compose names them `iotlab-<service>` (for example `iotlab-ml`).

### 2.2 Software installed inside our images

| Package | Version | Source | Used by | Role |
|---|---|---|---|---|
| `paho-mqtt` | 2.1.0 | PyPI (Eclipse Paho) | devices, attacker, monitor | MQTT client library |
| `scapy` | 2.6.1 | PyPI | attacker, ML | builds raw packets (SYN flood), sniffs packets |
| `scikit-learn` | 1.5.2 | PyPI | ML | `IsolationForest` model |
| `numpy` | 2.1.3 | PyPI | ML | feature vectors |
| `aiohttp` | 3.10.10 | PyPI | monitor | web server + WebSocket |
| `tcpdump`, `libpcap` | Debian 12 | apt | ML container | packet capture for Wireshark and recordings |
| `iptables-nft` | AlmaLinux 9 | dnf | Suricata container | firewall rules for the IPS |
| Three.js | r170 | npm (`three`) | website | 3D rendering (copied into `website/vendor/three`, so it works offline) |

### 2.3 Code we wrote

| File | What it does |
|---|---|
| `lab/devices/device.py` | one script, 4 personalities (thermostat / doorlock / plug / camera), chosen by the `ROLE` variable |
| `lab/attacker/attacker.py` | the 4 attack stages plus a small HTTP API on port 9000 so the slides can launch them |
| `lab/suricata/rules/ids.rules` | our 12 detection rules |
| `lab/suricata/rules/ips.rules` | the inline `drop` version (reference only, not loaded; see §7.3) |
| `lab/suricata/entrypoint.sh` | configures and starts Suricata on the bridge |
| `lab/suricata/responder.py` | the IPS: turns alerts into firewall blocks |
| `lab/ml/detector.py` | the anomaly detector |
| `lab/monitor/monitor.py` | home app, WebSocket bridge, web server |
| `lab/tools/analyze_pcap.py` | Wireshark-style statistics from a `.pcap`, used for the evidence slides |
| `website/*` | the 3D presentation |

### 2.4 Real-world data we reused

- **Mirai credentials:** the passwords tried by the attacker come from the credential table in Mirai's `scanner.c`, public since 2016 ([source code archive](https://github.com/jgamblin/Mirai-Source-Code)). `root / vizxv` is one of them; it was a default for some DVR/camera firmwares.
- **Mirai's `/bin/busybox ECCHI` check:** after logging in, the real Mirai sends this command; on a real device BusyBox answers `ECCHI: applet not found`, which tells the bot it has a real shell. Our attacker does the same, and our fake camera answers the same way.
- **Mirai's post-login commands** `enable`, `system`, `shell`, `sh`, also taken from the source.

---

## 3. The network

### 3.1 The bridge `br-iot`
Docker creates a virtual switch (a Linux **bridge**) named `br-iot` with the subnet `172.30.0.0/24`. Each container is plugged into it with a virtual cable (a **veth** pair). The gateway `172.30.0.1` is the Docker host itself.

```
thermostat ─veth─┐
doorlock   ─veth─┤
camera     ─veth─┼── br-iot (virtual switch) ── host (172.30.0.1)
plug       ─veth─┤                               ├─ iot-suricata  (sniffs br-iot)
hub        ─veth─┤                               └─ iot-ml        (sniffs br-iot)
monitor    ─veth─┤
attacker   ─veth─┘
```

### 3.2 Why Suricata and the ML sensor use `network_mode: host`
A container on the bridge only sees **its own** traffic, just like a laptop on a switch. A security sensor must see **everyone's** traffic. So these two containers run in the **host's** network namespace, where the `br-iot` interface itself is visible. Capturing on `br-iot` is the equivalent of a **SPAN / mirror port** on a real switch: we see every frame between any two devices.

This also lets the Suricata container change the host's **firewall** (iptables), which is what the IPS needs.

### 3.3 How a packet crosses the bridge (and where the IPS acts)
```
camera ──► br-iot ──► [ Linux netfilter: FORWARD chain → DOCKER-USER chain ] ──► attacker
               ▲                                     ▲
     Suricata & ML copy it here          the IPS inserts "DROP 172.30.0.66" here
```
Docker has the kernel setting `bridge-nf-call-iptables = 1`, so packets switched between containers still go through the firewall's `FORWARD` chain. Docker reserves the `DOCKER-USER` chain for user rules. That is where our IPS adds its blocks.

### 3.4 Ports and traffic that exist in the lab

| Port / protocol | Between | Part of the scenario? |
|---|---|---|
| TCP 1883 (MQTT) | every device ↔ hub | ✅ normal traffic + hijack + flood target |
| TCP 23 (Telnet) | attacker → camera | ✅ brute force |
| TCP 80 (HTTP) | attacker → camera | ✅ found by the scan |
| many TCP ports | attacker → all | ✅ scan |
| TCP 9000 | monitor → attacker | ❌ lab control: the slide buttons start attacks; Reset calls `/stop` |
| UDP 5005 | attacker / Suricata / ML → monitor | ❌ lab control: logs, alerts and scores for the dashboard |
| UDP 5006 | monitor → ML sensor | ❌ lab control: "re-learn the baseline" command |
| TCP 8080 (HTTP + WebSocket) | browser → monitor | ❌ the presentation itself. Published on **127.0.0.1 only**, so nobody else on the classroom Wi-Fi can launch attacks or switch the firewall |

The **control traffic** is filtered out of Wireshark, the ML features and the 3D animation, so the audience only sees the scenario.

---

## 4. The protocols

### 4.1 MQTT: how the smart home talks
**MQTT** (Message Queuing Telemetry Transport) is the most common IoT messaging protocol. It is **publish / subscribe**:
- devices never talk to each other directly; they all connect to a **broker** (our `iot-hub`)
- a device **publishes** a message on a **topic** (a path such as `home/door/lock/set`)
- the broker forwards it to every client that **subscribed** to that topic

MQTT packet types we use (they are what you see in Wireshark's `mqtt.msgtype` field):

| Type | Code | Meaning | In our lab |
|---|---|---|---|
| CONNECT | 1 | open a session; can carry **username and password** | every device and the attacker; the password is in cleartext |
| CONNACK | 2 | broker accepts or refuses | |
| PUBLISH | 3 | send a message to a topic | temperatures, states, commands, `UNLOCK` |
| SUBSCRIBE | 8 | ask to receive a topic | the app subscribes to `home/+/+`; the attacker subscribes to `#` |
| PINGREQ/PINGRESP | 12/13 | keep-alive | every 30 s |

**Wildcards:** `+` matches one level (`home/+/power`), `#` matches **everything below** (`#` alone means every topic on the broker). Subscribing to `#` is how the attacker spies on the whole house.

**Our topics:**

| Topic | Publisher | Payload example |
|---|---|---|
| `home/livingroom/temperature` | thermostat, every ~2 s | `{"c": 21.04, "target": 21.0}` |
| `home/plug/power` | plug, every ~3 s | `{"state": "ON", "w": 44.1}` |
| `home/camera/motion` | camera, every ~4 s | `{"motion": false, "ts": 1795873622}` |
| `home/door/lock/state` | door lock, every ~10 s (retained) | `LOCKED` |
| `home/thermostat/set` | app (or attacker!) | `21` / `35` |
| `home/door/lock/set` | app (or attacker!) | `LOCK` / `UNLOCK` |
| `home/plug/set` | app, every ~18–30 s | `ON` / `OFF` |

Intervals are randomized by ±30 % so the traffic looks natural and the ML model sees some variance.

**The broker's weaknesses (deliberate, in `lab/hub/mosquitto.conf`):**
1. listens on **1883 without TLS**, so passwords and data are readable by anyone on the path
2. **one shared account** (`home / S3cretHome!`) for every device, so one leak opens the whole house
3. **no ACLs**, so any authenticated client can publish to any topic, including the door

The secure configuration would be MQTT over **TLS on port 8883**, one account or certificate per device, and ACLs such as "the camera may only publish to `home/camera/#`".

### 4.2 Telnet
A 1969 remote-shell protocol: plain text, no encryption. Every character, password included, travels in clear. Many cheap cameras and DVRs still expose it with factory passwords; this is exactly how Mirai spread. Our camera runs a small fake Telnet server: a login prompt (3 tries per connection), and after `root / vizxv` a fake **BusyBox** shell that understands `cat`, `ls`, `uname -a` and the Mirai checks. The file `/etc/config/mqtt.conf` contains the broker password in clear text.

### 4.3 HTTP
The camera also answers on port 80 with a tiny "IPCam-HD Web Admin" page (`Server: GoAhead-Webs`, a web server common on cheap cameras). It's only there so the scan finds a realistic second service.

### 4.4 TCP and the SYN flood
A TCP connection starts with the **3-way handshake**: `SYN` → `SYN-ACK` → `ACK`. In a **SYN flood**, the attacker sends thousands of `SYN`s and never completes them. The server must answer each one, which wastes resources and can fill its queue of half-open connections. On a closed port the target answers `RST`, which is how a **port scan** knows a port is closed.

---

## 5. The normal life of the house

When the lab starts:
1. `iot-hub` creates the account `home` and starts Mosquitto.
2. Each device connects to the hub (MQTT CONNECT with the password), subscribes to its `.../set` topic, then publishes its state periodically.
3. `iot-monitor` (the owner's app) connects, subscribes to `home/+/+` and `home/+/+/+`, keeps the latest state of every device, and sometimes toggles the plug like a real user would.
4. `iot-ml` watches this traffic for **30 seconds** and learns what "normal" looks like (§8).

This is Act 1 of the demo: cyan packets in the 3D scene, about 5 MQTT packets per second in Wireshark.

---

## 6. The attack (what `attacker.py` does)

The attacker exposes an HTTP API on port 9000. The slide buttons call `POST /api/attack/<stage>` on the monitor, which forwards the call to the attacker. Each stage sends its progress lines back to the dashboard over UDP 5005; that is the "Attacker terminal" panel.

**Reset (`0`)** calls the attacker's `POST /stop`: the running stage stops at its next check (within ~0.1 s) and the bot forgets everything it looted, so it can't unlock the door again after the reset.

**Safety:** a `guard()` function refuses any target outside `172.30.0.0/24`.

### Stage 1: Recon (`R`)
- For hosts `.2` to `.39`, tries a **TCP connect** on 12 ports typical of IoT: 21, 22, **23**, 80, 443, 554 (RTSP cameras), 1883, **2323** (Mirai's alternative Telnet), 5683 (CoAP), 7547 (TR-069 routers), 8080, 8883.
- Uses up to about 150 parallel threads with a 0.4 s timeout.
- Result: `172.30.0.10 open: [1883]`, `172.30.0.23 open: [23, 80]`, so Telnet is exposed on the camera.
- On the wire: a burst of `SYN`s to many ports, answered by `RST` (closed) or `SYN-ACK` (open).

### Stage 2: Brute force (`B`)
- Opens a Telnet connection to the Telnet host **found by the recon** (`172.30.0.23`; if recon wasn't run, it falls back to the camera seen in an "earlier scan") and tries 25 username/password pairs from Mirai's list, in order. The right one, `root:vizxv`, is number 21.
- Each failure returns `Login incorrect`. That string is what Suricata counts.
- After success it behaves like Mirai: `enable`, `system`, `shell`, `sh`, `/bin/busybox ECCHI`. Then it **loots** the device with `ls /etc/config` and `cat /etc/config/mqtt.conf`, and parses `mqtt_user=home` / `mqtt_pass=S3cretHome!`.

### Stage 3: Hijack (`J`)
- Connects to the broker with the **stolen credentials** (a cleartext CONNECT).
- Subscribes to **`#`** and records every message for 6 s: temperature, door state, plug power, camera motion.
- Publishes `home/door/lock/set = UNLOCK` and `home/thermostat/set = 35`.
- The door lock obeys, because the broker has no ACLs and the lock trusts any message on its topic. The 3D door swings open, and the heating target goes to 35 °C.

### Stage 4: SYN flood (`D`)
- Uses Scapy to pre-build 2,000 TCP `SYN` packets to `172.30.0.10:1883` with random source ports and sequence numbers.
- Sends them through a raw socket at **about 2,500 SYN/s for 12 s** (about 29,000 SYNs).
- **Kernel RSTs are suppressed.** Scapy's packets bypass the attacker's own TCP stack, so when the broker answers `SYN-ACK` the attacker's kernel would normally reply `RST`, which frees the broker's slot. That isn't a real SYN flood. During the flood the attacker adds `iptables -I OUTPUT -p tcp --tcp-flags RST RST -d 172.30.0.10 --dport 1883 -j DROP` (removed afterwards), so the broker keeps **thousands of half-open connections**, exactly like a real attack. On the wire this gives ~2,500 SYN/s from the bot plus ~2,500 SYN-ACK/s from the broker, about **5,000 packets/s** in total.
- It's deliberately rate-limited so the laptop stays usable. Real botnets send millions of times more: Aisuru reached 29.7 Tbps.

### Full chain (`A`)
Runs the 4 stages in order with 2 s pauses (about 45 s in total). If a stage finds nothing (for example, because the IPS blocked it), the next one still runs. Its failure is the proof that the IPS works.

---

## 7. Suricata: the IDS and the IPS

### 7.1 What Suricata is and how it processes a packet
**Suricata** is an open-source network IDS/IPS developed by the OISF. Version 8 was released in July 2025; we run **8.0.8**. For every packet it captures it goes through a pipeline:

```
capture (AF_PACKET on br-iot)
  → decode (Ethernet / IP / TCP / UDP)
  → flow tracking (which connection does this packet belong to?)
  → TCP stream reassembly (rebuild the byte stream in order)
  → application-layer parsing (detects and decodes MQTT, HTTP, DNS, TLS…)
  → detection engine (compares against the rules)
  → output: EVE JSON log (/var/log/suricata/eve.json)
```

Because Suricata **decodes MQTT itself**, our rules can say "the MQTT topic is `home/door/lock/set` and the message is `UNLOCK`" instead of searching raw bytes.

Started by `lab/suricata/entrypoint.sh`:
```
suricata -c lab.yaml --af-packet=br-iot -k none --set "vars.address-groups.HOME_NET=[172.30.0.0/24]"
```
- `HOME_NET` is narrowed to the smart-home subnet (Suricata's default is every private network)
- `--af-packet=br-iot` captures on the bridge (passive, like a mirror port)
- `-k none` disables checksum checks, because virtual interfaces offload checksums and would otherwise look "invalid"

### 7.2 Our 12 detection rules (`lab/suricata/rules/ids.rules`)

A rule has a **header** (`action protocol source port -> destination port`) and **options** in parentheses.

| SID | Detects | Kill-chain step | How |
|---|---|---|---|
| 1000001 | port scan | Recon | `flags:S` (pure SYN) seen **25 times in 5 s** from one source (`threshold`) to ports other than 1883/8080 |
| 1000002 | Telnet connection to a device | Infection vector | any SYN to port 23/2323 (alert at most once per 30 s per source) |
| 1000003 | Telnet brute force | Brute force | server says `Login incorrect` **3 times in 30 s** to the same client |
| 1000004 | Telnet login success | Compromise | server sends `BusyBox` (the shell banner) |
| 1000005 | Mirai signature | Compromise | client sends `/bin/busybox ECCHI` |
| 1000006 | credential leak | Abuse | server sends `mqtt_pass=` over Telnet |
| 1000007 | cleartext MQTT credentials | Policy | MQTT CONNECT with username + password flags (`mqtt.connect.flags`) |
| 1000008 | MQTT wildcard subscription | Abuse / spying | `mqtt.subscribe.topic` is exactly `#` (`content:"#"; bsize:1;`), so a scoped subscription like `home/camera/#` is **not** flagged |
| 1000009 | unauthorized UNLOCK | Abuse | `mqtt.publish.topic` is exactly `home/door/lock/set` (`bsize:18`) and `mqtt.publish.message` = `UNLOCK`, from any client except the app (`!172.30.0.5`) |
| 1000011 | unauthorized heating change | Abuse | any publish to exactly `home/thermostat/set` from a non-app client (the attacker's 35 °C) |
| 1000012 | unauthorized plug command | Abuse | any publish to exactly `home/plug/set` from a non-app client |
| 1000010 | SYN flood | DDoS | **200 SYNs in 2 s** to the broker (`threshold` by destination) |

Two families of rules:
- **content / protocol rules** (1000003–1000009, 1000011–1000012) look *inside* packets for a pattern, which makes them very precise
- **volumetric rules** (1000001, 1000010) *count* packets in a time window

Every alert is written to `eve.json` as a JSON line: timestamp, source/destination IP and port, protocol, signature, and `action` (`allowed` in IDS mode).

### 7.3 IPS mode: how the blocking works (`lab/suricata/responder.py`)

When you press **`I`**, the monitor writes `on` to the shared file `/shared/ips_mode`. The responder, which runs next to Suricata, does this:

1. It follows `eve.json` line by line, like `tail -f`.
2. For each **attack alert** (every SID except 1000007, which is only a hygiene warning) it finds the **offender**: the source IP, or the destination if the source is one of our trusted devices (for example, for "Login incorrect" the camera is the sender and the attacker is the receiver).
3. It never blocks a trusted device (hub, devices, app, gateway).
4. It inserts two firewall rules on the gateway:
   ```
   iptables -I DOCKER-USER -i br-iot -s 172.30.0.66 -j DROP
   iptables -I DOCKER-USER -i br-iot -d 172.30.0.66 -j DROP
   ```
   From that moment every packet from or to the attacker crossing the home network is **discarded by the kernel**.
5. It keeps the **lab control channel** open (ACCEPT rules for UDP 5005 and TCP 9000 between the attacker and the monitor). That's only so the buttons and the attacker terminal keep working; it isn't part of the scenario.
6. Every second it reads the DROP rules' packet counters, which is the "dropped pkts" number on the dashboard.
7. When IPS is switched off (or on reset) it deletes every rule it created.

**Timing:** in our test runs the first alert during the scan (SID 1000002, a Telnet SYN) blocked the attacker. The brute force then got `TimeoutError`, the hijack found the broker "unreachable", and the flood was dropped (29,508 packets dropped in the recorded run). The dashboard's **blocked** counter counts these block actions, and **dropped pkts** counts the packets eaten by the firewall. **The door stayed locked.**

#### Why "active response" and not "inline"?
A classic IPS is **inline**: the traffic physically passes *through* it, and it decides `accept` or `drop` for every packet. With Suricata on Linux this is done with **NFQUEUE**: an iptables rule sends packets to a queue, Suricata reads them, and the `drop` rules in `ips.rules` decide.

We implemented and tested this first. On Docker Desktop (Windows, WSL2 VM) the kernel **queued the bridged packets but never delivered them to Suricata**. The queue counters stayed at 0, and all traffic between devices froze. So we switched to the **active response** architecture: Suricata detects, and an automated responder pushes firewall rules. It's a real-world pattern (Suricata + fail2ban, or a SOAR playbook), but there's a small difference to explain honestly:

| | Inline IPS (NFQUEUE) | Our active response |
|---|---|---|
| Who blocks | Suricata itself, per packet | the kernel firewall, per host |
| The very first malicious packet | can be dropped | gets through (it's what triggered the alert), then everything after is dropped |
| Granularity | can drop one packet or one flow | blocks the whole attacker IP |
| Latency | adds processing to every packet | none on normal traffic |
| If the sensor crashes | fail-open or fail-closed choice | traffic continues, blocks stay in place |

`ips.rules` is kept in the repository as the inline version, for a real Linux gateway. It mirrors every attack rule of `ids.rules`, with two deliberate differences explained in its header: volumetric drops use `detection_filter` (drop **every** packet after the count; `threshold` would only limit how many alerts are logged), and the counts are lower so the attack is cut earlier. Rule 1000007 (cleartext credentials) is never a drop rule, because it would cut off every device.

---

## 8. The ML anomaly detector (`lab/ml/detector.py`)

### 8.1 Why
Signatures only detect **known** attacks. Anomaly detection learns what is **normal** and flags anything that is **different**, including attacks nobody has written a rule for yet (zero-days). The fish-tank casino hack in the presentation was caught this way.

### 8.2 Features (computed every 1 second)
Scapy sniffs `br-iot` (ignoring control traffic) and fills a window. Each second the window becomes a vector of **10 numbers**:

| Feature | Normal value | During the attack |
|---|---|---|
| packets/s | ~5 | thousands (flood) |
| bytes/s | ~600 | very high |
| SYN (new TCP connections)/s | ~0 | ~2,500 (flood), dozens (scan) |
| RST/s | ~0 | high during the scan |
| distinct destination ports | 1–2 | dozens (scan) |
| distinct host pairs | ~6 | more (scan) |
| Telnet packets/s | 0 | 10–30 (brute force) |
| MQTT packets/s | ~5 | changes |
| packets to unusual ports | 0 | scan |
| average packet size | ~100 B | 54 B (empty SYNs) |

### 8.3 Learning (unsupervised)
During the first **30 seconds** after start, the detector only collects windows. We never tell it what an attack looks like: that is **unsupervised** learning. It then trains:
1. an **Isolation Forest** (scikit-learn, 200 trees) on `log(1 + features)`. The log keeps huge values (thousands of packets) from crushing small ones.
2. a **baseline**: mean and standard deviation of every feature (with a minimum standard deviation so a feature that was always 0 doesn't divide by zero).
3. a **threshold**: the highest Isolation Forest score seen on normal data, plus a margin of 0.03.

**Retraining:** if the baseline was learned while something abnormal happened (for example an attack launched during the first 30 s), press **`M`** on a demo slide, or call `POST /api/ml/retrain`. The detector forgets its model and learns again for 30 s.

### 8.4 How Isolation Forest works
Each tree repeatedly picks a random feature and a random cut value, splitting the data until every point is alone. A **normal** point sits in a crowd and needs many cuts to be isolated. An **anomaly** is "few and different" and gets isolated in very few cuts. Averaged over 200 trees, a **short path length means a high anomaly score**. The animated chart on slide 19 shows exactly this.

### 8.5 Scoring (every second after training)
- `if_score`: the Isolation Forest anomaly score of the current window
- `z`: for each feature, how many standard deviations it is from the baseline; the largest one is the **explanation** ("Telnet packets/s = 14, baseline 0")
- **anomaly** if `if_score > threshold` **or** `max z > 6`
- the 0–100 **gauge** on the dashboard uses the same decision: with `s = max((if_score − threshold) / 0.1, (z − 6) / 6)` (0 means exactly on the boundary), the gauge is `40·(1+s)` below the boundary and `40 + 60·(1 − e^−s)` above it. So **the red dashed line at 40 is the anomaly threshold**: "ANOMALY" is shown exactly when the gauge is above the line.

### 8.6 What it caught in our runs
| Stage | Caught by ML? | Why |
|---|---|---|
| Recon | ✅ | distinct ports and unusual-port packets jump |
| Brute force | ✅ | Telnet packets/s goes from 0 to 13–31 |
| Hijack (MQTT) | ❌ | it's only a handful of normal-looking MQTT packets |
| SYN flood | ✅ | SYN/s ≈ 2,500 vs a baseline of 0 |

The hijack is the **perfect example** for the presentation: the ML misses it, but Suricata's signature (SID 1000008/1000009) catches it. Signatures and anomaly detection **complement** each other.

---

## 9. How the data reaches the presentation

```mermaid
sequenceDiagram
  participant D as Devices / Attacker
  participant S as Suricata + responder
  participant ML as ML detector
  participant MON as iot-monitor :8080
  participant B as Browser (3D deck)
  D->>D: MQTT / Telnet / scan / flood on br-iot
  ML->>MON: UDP 5005 {type:"flows"} every 250 ms
  ML->>MON: UDP 5005 {type:"ml", score, anomaly, reason} every 1 s
  S->>MON: eve.json (shared volume) → alerts
  S->>MON: UDP 5005 {type:"block"} / {type:"dropstats"}
  D->>MON: UDP 5005 {type:"attack", stage, msg} (attacker logs)
  MON->>MON: MQTT subscription → device states
  MON-->>B: WebSocket /ws (all of the above, JSON)
  B->>MON: POST /api/attack/... /api/ips/on /api/reset /api/ml/retrain
  MON->>D: POST :9000/<stage> (start attack)
```

- **Flows → 3D packets:** the ML sensor aggregates every packet it sees into `(source, destination, kind, count)` four times per second. The browser maps each IP to a 3D device and animates that many glowing dots along an arc. The colour depends on the kind: cyan = MQTT, yellow = scan, orange = Telnet, red = SYN flood, purple = HTTP.
- **Alerts:** the monitor tails `eve.json`, groups identical alerts (the flood would otherwise produce hundreds per second) and pushes them; the sensor and the targeted device flash in 3D.
- **Device states:** the monitor is a real MQTT client, so when the lock publishes `UNLOCKED` the 3D door opens. **The animation shows the real state of the device.**
- **IPS shield:** shown when IPS is on; once the attacker is blocked, its packets explode on the shield.

All messages are JSON. The browser accepts these types: `hello`, `flows`, `device`, `alert`, `attack`, `ml`, `ips`, `block`, `dropstats`, `reset`.

---

## 10. Wireshark

Wireshark runs on Windows, but the traffic lives inside the Docker VM. So we capture **inside** with `tcpdump` (in the `iot-ml` container, which sees `br-iot`) and **stream** the capture to Wireshark through a pipe (`lab/wireshark-live.bat`):

```
docker exec iot-ml tcpdump -i br-iot -U -s 0 -w - "<filter>"  |  Wireshark.exe -k -i -
```
- `-w -` writes the pcap to standard output, and `-U` flushes each packet immediately
- `-k -i -` makes Wireshark start capturing from standard input
- the filter removes control traffic: `ip and not host 172.30.0.1 and not port 8080 and not port 9000 and not udp port 5005`

`lab/record.bat <name>` saves the same stream to `lab/captures/<name>.pcap`.

**Recorded captures in the repository:**
| File | Content |
|---|---|
| `website/assets/captures/smart-home-attack.pcap` | the full chain in **IDS mode**: 58,609 packets, 53 s, 22 Telnet sessions (1 root shell), 1 attacker MQTT login, UNLOCK + 35 °C at ~27.3 s. Also used for the audience challenge |
| `lab/captures/run_ips.pcap` | the full chain in **IPS mode**: 29,859 packets, 0 root shells (one connection opened before the block, never past the login prompt), 0 attacker logins, 0 malicious commands |

`analyze_pcap.py` expects the IDS capture at `lab/captures/run_ids.pcap`; that is the same file as the website copy, which is the only one stored in Git, to avoid keeping a duplicate. Copy it back before re-running the analysis.

`lab/tools/analyze_pcap.py` re-does what Wireshark's menus do (I/O graph, Protocol Hierarchy, Conversations, Follow TCP Stream, and decoding MQTT CONNECT/SUBSCRIBE/PUBLISH) and writes `website/data/evidence.js`, which feeds the evidence slides.

---

## 11. Simulation mode (backup)

If the browser can't reach the lab's WebSocket (Docker stopped, or the site was opened with `website/serve-offline.bat`), `website/js/live.js` starts a **built-in simulation** after 2.5 s. The top-right pill turns orange: **SIMULATION**. It emits the **same message types** with the same alert names and the same timings as the real lab, so the slides, the 3D scene and the buttons behave identically. It's a safety net for the presentation, not a replacement: the real lab is what we demonstrate.

---

## 12. Differences from a real deployment (be honest about them)

| In our lab | In reality |
|---|---|
| devices are Python scripts | real firmware on ARM/MIPS chips |
| flat network: the attacker is inside the LAN | the attacker is on the Internet; Telnet is exposed through port forwarding / UPnP |
| one Mirai bot, ~2,500 SYN/s | hundreds of thousands of bots, terabits per second; must be absorbed upstream (ISP, CDN) |
| ML learns for 30 s | learns for days or weeks, handles concept drift, retrains |
| IPS = active response (host block) | inline IPS on the gateway (NFQUEUE / AF_PACKET IPS), plus a SIEM and a SOC |
| no encryption on purpose | with MQTT over TLS, payload rules stop working; detection moves to metadata and ML |

---

## 13. Glossary

| Term | Meaning |
|---|---|
| **IDS** | Intrusion Detection System: watches and alerts |
| **IPS** | Intrusion Prevention System: watches and **blocks** |
| **NIDS / HIDS** | network-based (on the wire) / host-based (on the device) |
| **Signature** | a pattern of a known attack (a rule) |
| **Anomaly detection** | a model of normal behaviour; flags deviations |
| **Broker** | the MQTT server that relays messages between clients |
| **Topic** | the "address" of an MQTT message, such as `home/door/lock/set` |
| **ACL** | Access Control List: who may publish or subscribe to which topic |
| **SPAN / TAP** | a switch port or device that copies traffic to a sensor |
| **NFQUEUE** | Linux mechanism to hand packets to a user-space program for an accept/drop verdict |
| **EVE JSON** | Suricata's output log format |
| **SID** | Signature ID, the unique number of a Suricata rule |
| **pcap** | packet capture file format (what Wireshark opens) |
| **Kill chain** | the sequence of steps of an attack (scan → access → abuse → impact) |
| **Isolation Forest** | unsupervised ML algorithm that isolates anomalies with random cuts |
| **z-score** | how many standard deviations a value is from its average |
