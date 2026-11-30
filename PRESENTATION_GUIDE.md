# Smart Home Under Siege: Presentation & Demo Guide

**Topic:** IoT Intrusion Detection: IDS/IPS, anomaly detection and traffic analysis with Wireshark
**Format:** 15 minutes, 4 speakers, 23 slides, interactive 3D website with a live demo
**Team:** Rabahi Mohamed Fouad · Saidane Mohamed Elamine · Bensalah Merwane · Feraoun Mohammed Ali

---

## 0. The big picture (read this first, everyone)

We built an isolated **smart home inside Docker** on Fouad's laptop and attack it live:

| Container | IP | Role |
|---|---|---|
| `iot-hub` | 172.30.0.10 | Mosquitto MQTT broker. **Weak on purpose:** port 1883 without TLS, one shared account (`home / S3cretHome!`), no ACLs |
| `iot-thermostat` | 172.30.0.21 | publishes the temperature, obeys `home/thermostat/set` |
| `iot-doorlock` | 172.30.0.22 | obeys `home/door/lock/set` = `LOCK` / `UNLOCK` |
| `iot-camera` | 172.30.0.23 | **the weak device:** Telnet 23 with the factory password `root / vizxv` (an entry from Mirai's real list), the MQTT password stored in cleartext in `/etc/config/mqtt.conf` |
| `iot-plug` | 172.30.0.24 | smart plug |
| `iot-monitor` | 172.30.0.5 | the owner's phone app (a legit MQTT client), and it also **serves the website** at http://localhost:8080 |
| `iot-attacker` | 172.30.0.66 | Mirai-like bot: recon → brute force → hijack → SYN flood |
| `iot-suricata` | (gateway) | **Suricata 8.0.8** sniffing the home bridge `br-iot` with our 12 rules. In **IPS mode** each attack alert becomes an `iptables DROP` on the gateway |
| `iot-ml` | (gateway) | **ML anomaly detector:** learns 30 s of normal traffic, then scores every second with Isolation Forest plus a per-feature baseline |

The attack chain we show is the real **Mirai kill chain**:

1. **Recon:** scan of 172.30.0.0/24. It finds Telnet on the camera.
2. **Brute force:** tries Mirai's default passwords until `root:vizxv` works. It then runs Mirai's real `/bin/busybox ECCHI` check and reads the camera config, which leaks the MQTT password.
3. **Hijack:** logs into the broker with the stolen password, subscribes to `#` (spies on the whole house), then publishes `UNLOCK` to the door and 35 °C to the heating.
4. **DDoS:** a SYN flood on the broker (~2,500 SYN/s, rate-limited). The bot never completes the handshakes, so the broker is left with thousands of half-open connections.

Everything was tested end to end. In IDS mode the door opens and every rule the scenario can trigger fires (11 of 12; the plug rule stays quiet because the attack never touches the plug). In IPS mode the attacker is blocked at its first Telnet packet, and the door stays locked.

### The one honest technical point you must know
Suricata **detects** on the bridge. In **IPS mode**, a "responder" turns each alert into a firewall `DROP` rule within about 0.3 s (the *Suricata + active response* pattern, like fail2ban or a SOAR playbook). We tried true inline mode first (NFQUEUE), but Docker Desktop's VM kernel never delivered the queued bridge packets to Suricata. The inline version of the rules (`drop` action) is still in `lab/suricata/rules/ips.rules` and is what you would use on a real Linux gateway. If the professor asks, say exactly this. It shows we understand both models.

---

## 1. Timing plan (15:00)

| Speaker | Slides | Time | Content |
|---|---|---|---|
| **1 · Rabahi Mohamed Fouad** | 1 → 6 | 3:30 | Title, plan, threat landscape, real incidents, OWASP vulnerabilities, kill chain |
| **2 · Saidane Mohamed Elamine** | 7 → 12 | 4:00 | IoT protocols, Wireshark, **LIVE Act 1 + Act 2**, Wireshark evidence |
| **3 · Bensalah Merwane** | 13 → 18 | 4:00 | IDS vs IPS, tools, Suricata rules, **LIVE Act 3 + Act 4**, limits |
| **4 · Feraoun Mohammed Ali** | 19 → 23 | 3:30 | ML anomaly detection, state of the art, defences & regulation, conclusion |

**Who drives the laptop:** Fouad (it's his machine). He presses the keys and types the Wireshark filters while Elamine and Merwane talk. The cue is simple: the speaker says *"let's launch the brute force"* and Fouad presses the key.

### Keyboard shortcuts (on the website)
| Key | Action |
|---|---|
| `→` / `Space` / `PgDn` | next slide (a presenter clicker works) |
| `←` / `PgUp` | previous slide |
| `F` | fullscreen · `L` hide or show the 3D labels · `H` help |
| **On demo slides only:** | |
| `R` | Recon |
| `B` | Brute force |
| `J` | Hijack MQTT |
| `D` | SYN flood (DDoS) |
| `A` | Full kill chain (all 4, about 45 s) |
| `I` | IPS on/off |
| `0` | Reset the house: stops any running attack, door locked, IPS off, counters cleared |
| `M` | Re-learn the ML baseline (30 s), if it was learned while something abnormal happened |
| `W` | Open live Wireshark (same as the 🦈 button) |

You can also click the buttons in the "Attack console" panel. The mouse rotates and zooms the 3D house.

---

## 2. Setup checklist (do it 30 minutes before; it takes 3 minutes)

1. **Install Wireshark once** (Npcap is already installed): https://www.wireshark.org/download.html. Untick "install Npcap" if it asks.
2. Start the lab:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\lab\start.ps1        # from the repo folder
   ```
   This starts Docker Desktop if needed, starts the lab, waits for the ML model to train, resets the house and opens http://localhost:8080.
3. Check the top-right pill says **LIVE LAB** in green. **SIMULATION** in orange means the lab isn't reachable (see §7).
4. On slide 10, press `R` once to check that packets fly, then press `0` to reset.
5. Open live Wireshark: click **🦈 Open live Wireshark** on a demo slide (or press `W`, or double-click **`lab\wireshark-live.bat`**). Wireshark opens and is already capturing the house. Keep it minimized until Act 1. *(The button works when the lab was started with `lab\start.ps1`, which also starts the small helper that opens Wireshark. The attacker terminal shows `[wireshark] opening live capture…` when it worked.)*
   - If the packet list seems to **freeze** after you click a packet or change a filter, the capture is still running: Wireshark only stopped auto-scrolling. Re-enable it with **View → Auto Scroll in Live Capture**, or press **Ctrl+End** to jump to the newest packets. The status bar's packet counter keeps going up.
6. Browser: Chrome or Edge, press `F` for fullscreen, zoom 100 %, display resolution 1920×1080 if the projector allows.
7. Turn off notifications (Windows Focus Assist) and plug in the charger: the 3D scene and Docker use the GPU and CPU.

To stop everything afterwards:
```powershell
docker compose -f .\lab\docker-compose.yml down
```

---

## 3. Speaker 1: Rabahi Mohamed Fouad (slides 1–6, ~3:30)

### Slide 1: Title (0:20)
> "Good morning. Imagine your front door unlocking itself because your security camera had a factory password. In the next 15 minutes we'll **attack a smart home live**, watch it in **Wireshark**, **detect** it with an IDS, **block** it with an IPS, and catch it with **machine learning**. What you see behind us is the real house running in our lab right now."

*(The 3D house slowly rotates. You can drag it with the mouse for effect.)*

### Slide 2: The plan (0:30)
- Four parts, one per speaker (read the four cards quickly).
- Stress that the lab is **isolated in Docker**: real software (Mosquitto, Suricata 8, Python), but nothing touches a real network. Educational use only.

### Slide 3: Threat landscape (0:40)
- **21.1 billion** IoT devices by end of 2025, 39 billion by 2030 (IoT Analytics).
- **29.7 Tbps:** record DDoS in 2025 from the **Aisuru** IoT botnet, later 31.4 Tbps (Cloudflare).
- **About 60** default username/password pairs were all Mirai needed.
- Key message: *"IoT devices are always on, rarely patched, often use default passwords, and are too small to run an antivirus. So we must detect attacks **on the network**. That's the whole idea of a network IDS."*

### Slide 4: Real attacks (1:00)
Go left to right along the timeline:
- **Sept 2016:** Mirai hits KrebsOnSecurity (~620 Gbps) and OVH (~1 Tbps). The authors publish the source code.
- **21 Oct 2016:** Dyn DNS goes down. *Point at the outage map:* Twitter, GitHub, Netflix and Reddit were unreachable in large parts of the US, caused by cameras and DVRs.
- **2017:** a casino is breached via a **fish-tank thermometer**; 10 GB exfiltrated. *"It was caught by anomaly detection, which is exactly what Speaker 4 will show."*
- **2021:** **Verkada**, 150,000 cameras, through a super-admin password found online.
- **2025–26:** **Aisuru/Kimwolf**, record DDoS attacks.
- The video card is optional. **Don't play it during the talk** (no time); mention it's there for later.
- Conclusion: *"Same pattern every time: credentials, exposed services, no monitoring."*

### Slide 5: Vulnerabilities, OWASP IoT Top 10 (0:30)
- Don't read the table. Point at the red rows: *"Our lab reproduces 6 of the 10: a default password on the camera, Telnet open, a broker without ACLs, plaintext MQTT, a password stored in a file, factory defaults."*
- Right card: why IoT is special, with **no room for host agents**, which is why we use network detection.

### Slide 6: Attack scenarios, the Mirai kill chain (0:30)
- Walk through the 6 steps: scan → brute force → report/load → abuse → C2 → DDoS.
- Mention the other families in one breath: sniffing/MitM, spoofing/injection, replay, CoAP/SSDP amplification, firmware tampering, radio attacks.
- Hand-off: *"Our attacker, 172.30.0.66, does steps 1, 2, 4 and 6 for real. Elamine will show you what it looks like on the wire."*

---

## 4. Speaker 2: Saidane Mohamed Elamine (slides 7–12, ~4:00)

### Slide 7: IoT protocols (0:40)
- MQTT = **publish/subscribe** through a broker (see the diagram). Topics like `home/door/lock/set`.
- MQTT on **1883 has no encryption**; the secure version is **TLS on port 8883** plus ACLs.
- CoAP = REST over UDP, so it is spoofable and can be used for **amplification** DDoS.
- Telnet/HTTP admin interfaces with default passwords are Mirai's entry door.
- Zigbee/BLE: radio attacks (key sniffing at pairing, replay).
- Key sentence: *"In our house, anyone who knows the one shared password can publish anything to anyone."*

### Slide 8: Wireshark in 60 seconds (0:40)
- The workflow: Capture → Filter → Dissect → Follow Stream → Statistics.
- Point at 3–4 filters we'll actually use: `mqtt.msgtype == 1`, `telnet`, `tcp.flags.syn==1 && tcp.flags.ack==0`, `ip.addr == 172.30.0.66`.
- Key sentence: *"Wireshark is perfect for investigating, but it's manual and after the fact. Nobody watches Wireshark 24/7. That's why we need an IDS."*

### Slide 9: LIVE DEMO, Act 1: normal life (0:30)
**Fouad switches to Wireshark** (Alt+Tab):
1. Type the filter `mqtt` and press Enter. Show the regular PUBLISH packets: thermostat, plug, camera.
2. **Statistics → Protocol Hierarchy:** almost 100 % MQTT. Close it.
3. *(Optional, very visual)* make a device reconnect so its login appears. In a PowerShell window run:
   ```powershell
   docker restart iot-thermostat
   ```
   Then filter `mqtt.msgtype == 1`, click the CONNECT packet and expand **MQ Telemetry Transport**. The **User Name** and **Password** are readable in cleartext.

**Back to the website** (Alt+Tab):
- *"The cyan dots are the real packets. The ML sensor on the right is already armed: it learned this normal behaviour in 30 seconds."*

### Slide 10: LIVE DEMO, Act 2: the attack (1:20)
Fouad presses the keys one by one, waiting a few seconds between them. Elamine narrates:

| Key | What happens on screen | What Elamine says | Wireshark (optional, if time allows) |
|---|---|---|---|
| `R` | yellow packets from the red bot to every device; terminal: `172.30.0.23 open: [23, 80]` | "Recon: the bot scans the house and finds **Telnet open on the camera**." | `tcp.flags.syn==1 && tcp.flags.ack==0` |
| `B` | orange Telnet packets; the terminal shows each password tried; the camera label turns **COMPROMISED** | "These are real passwords from Mirai's source code… and `root:vizxv` works. It even runs Mirai's ECCHI check, then **steals the MQTT password** from the config file." | `telnet`, then right-click → **Follow → TCP Stream** on the last session |
| `J` | the bot talks to the hub; **the 3D door swings open**; Heating jumps to 35 °C; Front door shows **OPEN** in red | "With the stolen password it spies on every topic using `#` and then publishes **UNLOCK**. The door is open." | `mqtt.topic contains "lock"` shows `UNLOCK` in clear text |
| `D` | a red wave hits the hub; ML gauge goes to 100 | "And the DDoS: a SYN flood on the broker." | **Statistics → I/O Graph:** the huge spike |

Close with: *"And all this time Suricata was in IDS mode, so it only watched. Look at the alert counter. Merwane will explain those alerts."*

> ⏱ If time is short, press **`A`** (full chain) once and narrate over it (about 45 s) instead of the 4 separate keys.

### Slide 11: What Wireshark revealed (0:30)
Six coloured cards, **one Wireshark filter per attack step**. This is the recap of what you just showed live:
- **0 Normal life:** `mqtt.msgtype == 1`, the thermostat's password in clear.
- **1 Recon:** the SYN-ACK filter, only 3 ports answered, including Telnet 23.
- **2 Brute force:** `telnet.data contains "vizxv"` → Follow TCP Stream.
- **3 Hijack:** the bot's `UNLOCK` on `home/door/lock/set`.
- **4 SYN flood:** thousands of SYNs per second, plus the I/O Graph.
- **5 IPS:** `ip.dst==172.30.0.66`, the house stops answering once the bot is blocked.

Each card has a **⧉ copy button**: click it, Alt+Tab to Wireshark, and paste with Ctrl+V into the filter bar. No typing mistakes on stage.
- *"The .pcap file is downloadable from the page; we have a challenge for you at the end."*

### Slide 12: I/O Graph & Conversations (0:20)
- The I/O graph uses a **log scale**: a flat cyan baseline, then yellow scan, orange brute force, and a red flood about 3 orders of magnitude higher.
- Conversations: one host, `172.30.0.66`, is in every top conversation.
- Hand-off: *"Wireshark showed us everything, but by hand, afterwards. Merwane will show how to detect it automatically."*

---

## 5. Speaker 3: Bensalah Merwane (slides 13–18, ~4:00)

### Slide 13: IDS vs IPS (0:50)
- **IDS:** passive. It gets a *copy* of the traffic (TAP/SPAN) and raises **alerts**. No added latency, but it can't stop anything.
- **IPS:** **inline**. Traffic goes *through* it, so it can **drop/reset/block**. The cost is latency, and a false positive means an outage.
- Three detection methods (NIST SP 800-94):
  - **Signatures:** known patterns. Precise, but blind to new attacks.
  - **Anomaly:** a model of normal behaviour. Catches zero-days, but produces false positives.
  - **Stateful protocol analysis:** checks that protocols follow their spec.
- Placement: we use a **NIDS on the gateway**, because IoT devices can't run host agents (HIDS).

### Slide 14: Tools (0:30)
- Snort 3 (Cisco Talos), Suricata 8 (OISF, released July 2025, multi-threaded, Rust parsers, **native MQTT parser**), Zeek (a network security monitor with rich logs, not signature-first).
- Our architecture (right card): Suricata 8.0.8 on bridge `br-iot` with 12 custom rules writing EVE JSON. IPS mode means active response with `iptables DROP` in about 0.3 s. The inline variant is in `ips.rules`.

### Slide 15: Anatomy of a Suricata rule (0:40)
- Walk the colours: **action** (alert/drop) · **protocol** (tcp, or an app layer like `mqtt`) · **header** (source → destination) · **options** (`content`, `flow`, `threshold`, `sid`).
- The UNLOCK rule uses **MQTT app-layer keywords**: Suricata decodes MQTT itself, so we match the topic and the message, not raw bytes.
- The SYN flood rule is **volumetric**: it counts packets (`threshold`) rather than matching content.
- *"Our 12 rules cover every step of the kill chain, including any command to the door, the heating or the plug that doesn't come from the owner's app."*

### Slide 16: LIVE DEMO, Act 3: detection (0:40)
No key to press: the alerts from Act 2 are already in the panel. Point at them:
- Every step produced an alert, with source, destination and rule id.
- Most critical: **"Telnet login SUCCESS – BusyBox root shell"** and **"Mirai signature ECCHI"**.
- Amber = a policy issue (cleartext MQTT), not an attack.
- *"But look: the door **still opened**. Detection alone is not protection. And how fast would a human react to these alerts at 3 a.m.?"*

### Slide 17: LIVE DEMO, Act 4: prevention (1:00)
Fouad presses:
1. **`0`** to reset. The door locks and the counters clear.
2. **`I`** to turn IPS ON. The **blue shield** appears around the house, and the top pill shows **IPS MODE**.
3. **`A`** for the full kill chain again.

What the audience sees:
- After the first Telnet SYN during the scan, the alert *"IPS iptables DROP 172.30.0.66"* appears, the attacker label says **BLOCKED by IPS**, and red packets **burst on the shield**.
- The terminal shows `connection ... failed (TimeoutError) - blocked?`, `broker unreachable`. The flood dies at the shield, and the "dropped pkts" counter climbs into the thousands.
- **The door stays LOCKED.**
- Point at the table on the slide (from our two recorded runs): **1 root shell → 0**, **1 attacker login → 0**, **2 malicious commands → 0**. If asked: in the IPS run one Telnet connection still opened, because the very first packet is what triggers the alert, but it never got past the login prompt.

### Slide 18: Limits (0:20)
Pick 3 and say one sentence each:
- **Encryption:** with TLS (which we recommend!) the IDS can't read `UNLOCK` anymore. You then rely on metadata, ML, or the broker.
- **Evasion:** slow scans, distributed bots, legitimate stolen credentials.
- **False positives:** an IPS that blocks the owner's phone is an outage, which is why we whitelist trusted devices.
- Hand-off: *"Signatures only know yesterday's attacks. For tomorrow's, Ali will show machine learning."*

---

## 6. Speaker 4: Feraoun Mohammed Ali (slides 19–23, ~3:30)

### Slide 19: Anomaly detection (1:00)
The left chart animates automatically; click it to replay.
- *"Isolation Forest builds random trees that cut the data at random. A normal point is surrounded by others, so it needs many cuts. An **anomaly is few and different**, so it's isolated in very few cuts. Short path means high anomaly score."*
- Our sensor (right card):
  1. computes **10 features every second** (packets, SYNs, distinct ports, Telnet/MQTT packets…)
  2. learns **30 s of normal** traffic, unsupervised, with no attack labels
  3. scores every second with Isolation Forest plus a per-feature baseline that **explains why**
  4. flagged the scan, the brute force and the flood (SYN/s around 2,500 vs a baseline of 0) **without any signature**
- Honest point that will impress the professor: *"It did **not** flag the MQTT hijack, because that's 5 normal-looking packets. The signature caught it. That's why real systems **combine** both."*

### Slide 20: State of the art (1:00)
- **Datasets:** N-BaIoT (2018, real devices infected by Mirai/BASHLITE), TON_IoT (UNSW), **CICIoT2023** (33 attacks, 105 devices: the current reference benchmark).
- **Models:** Kitsune (NDSS 2018, autoencoders on a Raspberry Pi), CNN/LSTM/Transformers, **Graph Neural Networks**, **LLMs** for alert triage and explanation (e.g. XG-NID 2024).
- **Deployment:** **federated learning** (DÏoT: devices share models, not data, which preserves privacy), **TinyML** (detection on the microcontroller), **eBPF/XDP** (drop at the network card at millions of packets/s), Suricata 8's experimental firewall mode.
- **Open problems:** generalisation (99 % on one dataset, collapse on another network), adversarial evasion, explainability, encrypted traffic.

### Slide 21: Defence in depth (0:50)
- Left, what would have stopped *our* attack: unique passwords, Telnet disabled, **MQTT TLS on 8883 plus per-device accounts and ACLs** (the camera can't publish to the door), an IoT VLAN, **MUD** profiles (RFC 8520), signed updates, NIDS/IPS plus ML into a SIEM.
- Right, regulation:
  - ETSI EN 303 645
  - UK PSTI (default passwords banned since April 2024)
  - **EU Cyber Resilience Act:** in force since Dec 2024. **Reporting exploited vulnerabilities and incidents has been mandatory since 11 September 2026** (so it's already law today), with full requirements from Dec 2027.
  - US Cyber Trust Mark

### Slide 22: Conclusion (0:30)
> "**See it** with Wireshark, **detect it** with Suricata, **stop it** with an IPS, and catch the **unknown** with machine learning. No single tool is enough. Together they protected our door."

- Challenge: *"Download our .pcap from this page. Find the attacker's IP, the password that opened the camera, and the second at which the door was unlocked."*
- "Thank you, questions?"

### Slide 23: References (0:10)
Only shown if asked, or left on screen during Q&A.

---

## 7. Backup plans

| Problem | Fix |
|---|---|
| Pill shows **SIMULATION** instead of LIVE LAB | The lab isn't running. Run `lab\start.ps1` and reload the page. **If there's no time:** keep going. The simulation replays the same scenario (same alerts, same timings), so the demo still works. |
| Docker won't start at all | Double-click `website\serve-offline.bat` (needs Python; it opens http://localhost:8000 in simulation mode). |
| Wireshark won't open live | Open the recorded file instead: `website\assets\captures\smart-home-attack.pcap` (attack in IDS mode) or `lab\captures\run_ips.pcap` (IPS run). The filters work the same. |
| The door is already open / the counters are messy | Press `0` (reset). |
| The attacker stays blocked | IPS is still ON. Press `I` to turn it off (that removes the firewall rules), or `0`. |
| The page is slow | Press `L` to hide the labels; close other apps; plug in the charger. |
| Container crashed | `docker compose -f lab\docker-compose.yml restart`, then wait 30 s for the ML to re-learn. |

---

## 8. Likely questions (prepare these)

**Q: Is the lab realistic?**
The software is real (Mosquitto 2, Suricata 8.0.8, real Mirai credential list, real Mirai `ECCHI` check, real SYN flood with Scapy). The devices are simulated in Python. The flood is rate-limited to about 2,500 SYN/s (≈ 5,000 pkt/s with the broker's SYN-ACKs). Like a real flooder, the bot suppresses its own kernel's RST replies so the broker keeps the half-open connections. A real botnet is millions of times bigger.

**Q: Is your IPS really inline?**
No, and we say so: Suricata detects, and an automated responder pushes `iptables DROP` rules on the gateway (active response). We tested NFQUEUE inline mode, but Docker Desktop's VM kernel doesn't hand bridged packets to Suricata. `ips.rules` contains the inline `drop` rules for a real Linux gateway.

**Q: Why Isolation Forest and not deep learning?**
It's unsupervised (no attack labels needed), fast, explainable enough, and works with 30 s of data. Deep models (autoencoders like Kitsune, LSTMs) need more data and compute; they're the state of the art we cite.

**Q: Your ML learned for only 30 s. Isn't that too short?**
For a demo, yes. A real deployment learns over days or weeks, handles **concept drift** (new devices, firmware updates), and re-trains periodically.

**Q: What if MQTT used TLS?**
Suricata could no longer see `UNLOCK` or the password; signature detection would be limited to metadata (TLS fingerprints JA3/JA4, flow sizes, timing). Anomaly detection on flow statistics would still see the scan and the flood. Plus, TLS with per-device certificates and ACLs would have **prevented** the hijack in the first place.

**Q: Snort or Suricata?**
Both are signature IDS/IPS with similar rule languages. We chose Suricata for its native MQTT parser, multi-threading, and EVE JSON output, which is easy to stream into our dashboard and SIEMs.

**Q: How do you avoid blocking legitimate devices?**
We whitelist trusted devices (`TRUSTED` in `responder.py`), don't block on "policy" alerts (cleartext creds), and tune thresholds. In production: alert-only for new rules first, then block.

**Q: What about Zigbee/BLE attacks, which never touch IP?**
A network IDS on IP won't see them. You need radio-level monitoring (Zigbee sniffers, wireless IDS), or detection at the hub where radio traffic becomes IP.

**Q: Ethics?**
Everything runs in an isolated Docker network. The attacker script refuses any target outside 172.30.0.0/24.

**Challenge answers** (for the end):
- Attacker IP: **172.30.0.66**
- Camera password: **root / vizxv**
- The door UNLOCK command: at about **27.3 s** into `smart-home-attack.pcap` (`mqtt.topic contains "lock"`)

---

## 9. Where things are

```
project & presentation/
├── PRESENTATION_GUIDE.md      ← this file
├── README.md                  ← technical overview
├── website/                   ← the presentation (served by the lab at http://localhost:8080)
│   ├── index.html             ← all 23 slides
│   ├── js/scene.js            ← Three.js 3D house, packets, IPS shield
│   ├── js/live.js             ← WebSocket to the lab + offline simulation
│   ├── js/charts.js           ← Wireshark evidence charts, Isolation Forest animation
│   ├── data/evidence.js       ← generated from our real captures
│   └── assets/captures/smart-home-attack.pcap
└── lab/
    ├── start.ps1              ← start everything
    ├── wireshark-live.bat     ← live Wireshark on the smart-home network
    ├── record.bat             ← record a new .pcap
    ├── docker-compose.yml
    ├── devices/device.py      ← thermostat, lock, camera (weak Telnet), plug
    ├── attacker/attacker.py   ← recon / bruteforce / hijack / flood
    ├── suricata/rules/ids.rules  ← our 12 detection rules
    ├── suricata/rules/ips.rules  ← inline "drop" variant
    ├── suricata/responder.py  ← IPS active response (alert → iptables DROP)
    ├── ml/detector.py         ← Isolation Forest anomaly detector
    ├── monitor/monitor.py     ← home app + WebSocket + web server
    ├── tools/analyze_pcap.py  ← Wireshark-style stats → website evidence
    └── captures/              ← run_ips.pcap (the IDS run is website/assets/captures/smart-home-attack.pcap)
```
