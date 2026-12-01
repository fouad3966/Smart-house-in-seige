# 🏠 Smart Home Under Siege

**IoT Intrusion Detection: IDS/IPS, anomaly detection and traffic analysis with Wireshark.**
Master 2 IoT course project. Team: Rabahi Mohamed Fouad · Saidane Mohamed Elamine · Bensalah Merwane · Feraoun Mohammed Ali.

**▶ View the presentation online: https://fouad3966.github.io/Smart-house-in-seige/** (replay mode, nothing to install)
**📄 Project report (PDF): [`report/report.pdf`](report/report.pdf)**

A complete smart home runs in Docker on one laptop:
- an MQTT broker, a thermostat, a door lock, an IP camera and a smart plug
- a **Mirai-like attacker** that scans, brute-forces Telnet, hijacks MQTT to **unlock the door**, then floods the broker
- **Suricata 8** detects every step (IDS) and blocks the attacker (IPS)
- an **Isolation Forest** model spots the anomalies without any signature
- everything is shown live in an **interactive 3D presentation** in the browser

| Document | What's inside |
|---|---|
| [`SIMULATION.md`](SIMULATION.md) | how everything works: images, network, protocols, attack, IDS, IPS, ML, data flow |
| [`PRESENTATION_GUIDE.md`](PRESENTATION_GUIDE.md) | the 15-minute talk: who says what, slide by slide, demo runbook, Wireshark steps, Q&A |
| [`report/report.pdf`](report/report.pdf) | the full project report (54 pages): design, results with Wireshark evidence, references; LaTeX source in `report/` |

**Updating the online version:** commit your changes on `main`, then run `powershell -ExecutionPolicy Bypass -File .\publish-pages.ps1` (publishes `website/` to the `gh-pages` branch).

> ⚠️ **Educational use only.** All traffic stays inside an isolated Docker network (`172.30.0.0/24`). The weak passwords and open services are intentional and exist only in this lab. The attacker refuses any target outside that subnet.

---

## 1. Requirements

| | Needed | Notes |
|---|---|---|
| **Docker** | ✅ | Windows / macOS: [Docker Desktop](https://www.docker.com/products/docker-desktop/) (WSL2 backend on Windows). Linux: Docker Engine + the Compose plugin (`docker compose version` must work). |
| **Git** | ✅ | to clone the repo |
| **Browser** | ✅ | Chrome or Edge (WebGL for the 3D scene) |
| **Wireshark** | optional | for the live traffic-analysis part: [download](https://www.wireshark.org/download.html) |
| **Python 3** | optional | only for the offline backup mode (`serve-offline.bat`) |
| Hardware | | 8 GB RAM, ~3 GB free disk for the images; first build needs Internet |

Tested on **Windows 11 + Docker Desktop (Docker 29, WSL2)**. Linux should work the same way (see §3).

---

## 2. Run it on Windows (recommended path)

### Step 1: get the code
```powershell
git clone https://github.com/fouad3966/Smart-house-in-seige.git
cd Smart-house-in-seige
```

### Step 2: start Docker Desktop
Open Docker Desktop and wait until it says **Engine running**. The start script below can also start it for you.

### Step 3: start the lab
```powershell
powershell -ExecutionPolicy Bypass -File .\lab\start.ps1
```
The script:
1. starts Docker Desktop if needed
2. builds the 5 custom images and downloads `eclipse-mosquitto:2`, `python:3.11-slim` and `jasonish/suricata` (the **first run takes 3–5 minutes**; later starts take seconds)
3. starts the 9 containers
4. waits about **30 s** while the ML detector learns normal traffic
5. opens **http://localhost:8080**

### Step 4: present
In the browser, press **`F`** for fullscreen. The top-right pill must say **LIVE LAB** in green.

| Key | Action |
|---|---|
| `→` / `Space` / `PgDn` | next slide (a presenter clicker works) |
| `←` / `PgUp` | previous slide |
| `F` · `L` · `H` | fullscreen · hide labels · help |
| **On demo slides (9, 10, 16, 17)** | |
| `R` / `B` / `J` / `D` | Recon / Brute force / Hijack MQTT / SYN flood |
| `A` | full kill chain (~45 s) |
| `I` | IPS on/off |
| `0` | reset the house (also stops a running attack) |
| `M` | re-learn the ML baseline (30 s) |
| `W` | open live Wireshark (same as the button, see Step 5) |

You can also use the buttons in the "Attack console" panel. Drag to rotate the 3D house, scroll to zoom.

### Step 5 (optional): live Wireshark
With Wireshark installed in `C:\Program Files\Wireshark`, either double-click `lab\wireshark-live.bat`, or use the **🦈 Open live Wireshark** button on the demo slides (key `W`).

A web page isn't allowed to start programs by itself, so the button asks a tiny local helper, `lab\wireshark-helper.ps1` (listens on `127.0.0.1:8091` only). **`start.ps1` starts it automatically.** If you started the lab another way, start it by hand:
```powershell
powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File .\lab\wireshark-helper.ps1
```
**Recommended, once per PC:** run `powershell -ExecutionPolicy Bypass -File .\lab\install-wireshark-button.ps1`. It makes the helper **start automatically at every Windows login** (a shortcut in your Startup folder), so the button keeps working even when Docker brings the lab back by itself after a reboot. It also registers an `iotlab-wireshark:` link as a fallback, used when the helper isn't running (the browser asks for confirmation the first time). Everything is per-user, needs no admin rights, and is removed with `-Uninstall`. Clicking the button writes `[wireshark] …` in the attacker terminal, so you can see the click was received.

Wireshark opens and captures the smart-home network live. Try the filters `mqtt`, `mqtt.msgtype == 1`, `telnet`, `tcp.flags.syn==1 && tcp.flags.ack==0`. You can also open the recorded captures: `website/assets/captures/smart-home-attack.pcap` (attack with IPS off) and `lab/captures/run_ips.pcap` (IPS on).

If the packet list seems to **freeze** after you click a packet or change a filter, the capture is still running: Wireshark only stopped auto-scrolling. Re-enable it with **View → Auto Scroll in Live Capture**, or press **Ctrl+End** to jump to the newest packets. The status bar's packet counter keeps going up.

### Step 6: stop
```powershell
docker compose -f .\lab\docker-compose.yml down
```

---

## 3. Run it on Linux / macOS

```bash
git clone https://github.com/fouad3966/Smart-house-in-seige.git
cd Smart-house-in-seige/lab
docker compose up -d --build          # first run: 3-5 min
docker logs -f iot-ml                 # wait for "model trained" (~30 s), then Ctrl+C
curl -X POST http://localhost:8080/api/reset
# open http://localhost:8080
```
Live Wireshark (Linux):
```bash
docker exec iot-ml tcpdump -i br-iot -U -s 0 -w - \
  "ip and not host 172.30.0.1 and not port 8080 and not port 9000 and not udp port 5005" | wireshark -k -i -
```
Stop: `docker compose down`.
On Linux, `sudo` may be needed for Docker. The lab uses the host's `iptables` (`DOCKER-USER` chain) for the IPS; the rules it adds are removed when IPS is switched off or the lab stops.

---

## 4. Backup: presentation without Docker

If Docker can't run, the website still works in **SIMULATION** mode: same scenario, same alerts, replayed in the browser.
```powershell
.\website\serve-offline.bat          # Windows, needs Python 3, opens http://localhost:8000
```
```bash
cd website && python3 -m http.server 8000     # Linux/macOS
```
Opening `index.html` by double-click does **not** work, because browsers block JavaScript modules from `file://`. Always use one of the servers.

---

## 5. Lab HTTP API

The slide buttons call these; you can also use them from a terminal (`curl -X POST ...`).
```
POST /api/attack/{recon|bruteforce|hijack|flood|full}
POST /api/ips/{on|off}
POST /api/reset                 also stops a running attack
POST /api/ml/retrain            ML sensor learns the baseline again (30 s)
GET  /api/state
WS   /ws            live JSON stream (flows, alerts, ML scores, device states)
```

---

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| Pill shows **SIMULATION** | the lab isn't reachable: run `docker compose -f lab/docker-compose.yml ps`; all 9 containers must be `Up`. Reload the page. |
| `port 8080 is already allocated` | another program uses 8080: stop it, or change `"127.0.0.1:8080:8080"` in `lab/docker-compose.yml` to `"127.0.0.1:8081:8080"` and open http://localhost:8081 |
| Can't open the page from another computer / phone | by design: the lab is published on `127.0.0.1` only, so nobody on the classroom network can launch attacks. Present from the laptop running Docker |
| The ML panel flags normal traffic | the baseline was learned while something abnormal happened: press `M` on a demo slide (re-learns for 30 s) |
| `iot-suricata` keeps restarting | `docker logs iot-suricata`; make sure Docker is a Linux engine (not Windows containers) |
| `exec /entry.sh: no such file` or `\r` errors | the `.sh` files got Windows line endings: `git config core.autocrlf false`, then clone again (`.gitattributes` normally prevents this) |
| ML panel says "learning" forever | `docker logs iot-ml`; it needs normal MQTT traffic, so check the devices with `docker logs iot-thermostat` |
| Attacker stays blocked | IPS is still on: press `I` or `0` |
| Door already open / messy counters | press `0` (reset) |
| Wireshark bat: "Wireshark not found" | install Wireshark, or edit the path at the top of `lab/wireshark-live.bat` |
| Rebuild everything from scratch | `docker compose -f lab/docker-compose.yml down -v` then run the start script again |

---

## 7. Project structure

```
├── README.md                 ← you are here
├── SIMULATION.md             ← how the whole simulation works
├── PRESENTATION_GUIDE.md     ← speaker scripts + demo runbook
├── lab/
│   ├── docker-compose.yml    ← the 9 containers and the br-iot network
│   ├── start.ps1 / start.sh  ← one-command start
│   ├── wireshark-live.bat    ← live Wireshark on the smart-home network
│   ├── wireshark-helper.ps1  ← local helper behind the slide's Wireshark button (started by start.ps1)
│   ├── install-wireshark-button.ps1 ← optional fallback link for that button
│   ├── record.bat            ← record a .pcap into lab/captures
│   ├── hub/                  ← Mosquitto config (weak on purpose)
│   ├── devices/device.py     ← thermostat, door lock, camera (Telnet!), plug
│   ├── attacker/attacker.py  ← recon · brute force · MQTT hijack · SYN flood
│   ├── suricata/
│   │   ├── rules/ids.rules   ← our 12 detection rules
│   │   ├── rules/ips.rules   ← inline "drop" variant (reference)
│   │   ├── entrypoint.sh     ← starts Suricata on br-iot
│   │   └── responder.py      ← IPS: alert → iptables DROP
│   ├── ml/detector.py        ← Isolation Forest anomaly detector
│   ├── monitor/monitor.py    ← home app + WebSocket + web server
│   ├── tools/analyze_pcap.py ← Wireshark-style stats for the slides
│   └── captures/             ← run_ips.pcap (IPS run); new recordings land here
└── website/
    ├── index.html            ← the 23 slides
    ├── css/style.css
    ├── js/scene.js           ← Three.js 3D house
    ├── js/live.js            ← live link + offline simulation
    ├── js/charts.js          ← evidence charts, Isolation Forest animation
    ├── js/deck.js            ← slide engine
    ├── data/evidence.js      ← generated from the captures
    ├── assets/captures/      ← pcap for the audience challenge
    └── vendor/three/         ← Three.js r170 (MIT), bundled for offline use
```

### Regenerating the evidence slides from a new capture
```powershell
cd lab
.\record.bat run_ids            # run the attack in the browser, then Ctrl+C  (do the same for run_ips)
docker run --rm -v "${PWD}\captures:/captures" -v "${PWD}\tools:/tools" -v "${PWD}\..\website\data:/out" iotlab-ml python /tools/analyze_pcap.py /captures/run_ids.pcap /out/evidence_ids.json
cd ..\website\data
python -c "import json;d={'ids':json.load(open('evidence_ids.json')),'ips':json.load(open('evidence_ips.json'))};open('evidence.js','w').write('window.EVIDENCE = '+json.dumps(d)+';')"
```

---

## 8. Credits

- [Suricata](https://suricata.io/) (OISF), [Eclipse Mosquitto](https://mosquitto.org/), [Eclipse Paho](https://eclipse.dev/paho/), [Scapy](https://scapy.net/), [scikit-learn](https://scikit-learn.org/), [Three.js](https://threejs.org/) (MIT license, bundled in `website/vendor/three`)
- Mirai credential list and behaviour based on the public [Mirai source code](https://github.com/jgamblin/Mirai-Source-Code) and Antonakakis et al., *Understanding the Mirai Botnet*, USENIX Security 2017
- Full reference list: last slide of the presentation
