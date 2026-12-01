// Live link between the Docker lab (WebSocket /ws) and the 3D scene + HUD.
// If the lab is not reachable (file:// or server down) a faithful SIMULATION of the
// same scenario runs instead, so the presentation never breaks.

// true when the page is served from the Internet (GitHub Pages...) rather than by the local lab
export const HOSTED = !['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname);

const IP2NODE = {
  '172.30.0.5': 'app', '172.30.0.10': 'hub', '172.30.0.21': 'thermostat', '172.30.0.22': 'doorlock',
  '172.30.0.23': 'camera', '172.30.0.24': 'plug', '172.30.0.66': 'attacker',
};
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export class Live {
  constructor(scene) {
    this.scene = scene;
    this.mode = 'connecting';
    this.ips = false;
    this.mlHist = [];
    this.counters = { alerts: 0, blocked: 0, dropped: 0 };
    this.bindUi();
    this.connect();
  }

  // ------------------------------------------------------------------ transport
  connect() {
    if (location.protocol === 'file:') return this.startSim('opened from disk');
    // Hosted copy (e.g. GitHub Pages): there is no lab behind this server, go straight to the replay
    if (HOSTED) return this.startSim('hosted online - the Docker lab only runs locally');
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    let opened = false;
    const fallback = setTimeout(() => { if (!opened) { ws.close(); this.startSim('lab not reachable'); } }, 2500);
    ws.onopen = () => {
      opened = true; clearTimeout(fallback);
      if (this.sim) { // the lab came back: drop the simulation so the buttons drive the REAL lab again
        this.sim.stop(); this.sim = null;
        clearInterval(this.retry); this.retry = null;
        $('#atk-feed').innerHTML = ''; $('#alert-feed').innerHTML = '';
        this.attackerBlocked = false;
      }
      this.setMode('live');
    };
    ws.onmessage = (e) => this.handle(JSON.parse(e.data));
    ws.onclose = () => {
      clearTimeout(fallback);
      if (opened && this.mode === 'live') { this.setMode('reconnecting'); setTimeout(() => this.connect(), 2000); }
      else if (!opened && this.mode !== 'sim') this.startSim('lab not reachable');
    };
    this.ws = ws;
  }

  async api(path) {
    if (this.mode === 'sim') return this.sim.api(path);
    try { await fetch(path, { method: 'POST' }); } catch (e) { console.warn(e); }
  }
  attack(name) { return this.api(`/api/attack/${name}`); }
  setIps(on) { return this.api(`/api/ips/${on ? 'on' : 'off'}`); }
  reset() { return this.api('/api/reset'); }
  retrainMl() { return this.api('/api/ml/retrain'); }
  redraw() { this.drawGauge(this._meter || 0, this._anom); this.drawSpark(); }

  setMode(m, why = '') {
    this.mode = m;
    const p = $('#mode-pill');
    p.className = 'pill ' + (m === 'live' ? 'live' : m === 'sim' ? 'sim' : '');
    p.textContent = m === 'live' ? 'LIVE LAB' : m === 'sim' ? (HOSTED ? 'ONLINE REPLAY' : 'SIMULATION') : m.toUpperCase();
    p.title = m === 'sim' ? `Simulated replay (${why}). Start the Docker lab and open http://localhost:8080 for the real thing.` : 'Connected to the Docker lab';
  }

  startSim(why) {
    if (this.sim) return;
    this.setMode('sim', why);
    this.sim = new Sim((m) => this.handle(m));
    // keep looking for the lab (e.g. page opened while Docker was still starting): switch to LIVE as soon as it answers
    if (location.protocol !== 'file:' && !HOSTED && !this.retry) {
      this.retry = setInterval(() => {
        if (this.sim && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) this.connect();
      }, 4000);
    }
  }

  // ------------------------------------------------------------------ message handling
  handle(m) {
    switch (m.type) {
      case 'hello':
        this.applyDevices(m.state.devices);
        this.setIpsUi(m.state.ips === 'on');
        this.counters.alerts = m.state.alerts || 0;
        this.counters.blocked = m.state.blocked || 0;
        this.counters.dropped = m.state.dropped_packets || 0;
        if (m.state.ips === 'on' && (m.state.blocked_hosts || []).includes('172.30.0.66')) {
          this.attackerBlocked = true;
          this.scene.setLabel('attacker', 'BLOCKED by IPS', true);
        }
        (m.history || []).forEach(a => this.alert(a, true));
        this.renderCounters();
        break;
      case 'flows': this.flows(m.items); break;
      case 'device': this.applyDevices(m.devices); break;
      case 'alert': this.alert(m); break;
      case 'attack': this.attackLog(m); break;
      case 'ml': this.ml(m); break;
      case 'ips': this.setIpsUi(m.mode === 'on'); break;
      case 'block':
        this.attackerBlocked = true;
        this.counters.blocked = m.blocked_total ?? this.counters.blocked + 1;
        this.renderCounters();
        this.feed('#alert-feed', `<span class="sev">IPS</span> iptables DROP ${esc(m.ip)} <span class="muted">← sid ${m.sid}</span>`, 'al blk');
        this.scene.shieldHit(); this.scene.flash('attacker', 0x4c8dff); this.scene.setLabel('attacker', 'BLOCKED by IPS', true);
        break;
      case 'dropstats': this.counters.dropped = m.packets; this.renderCounters(); break;
      case 'reset':
        this.attackerBlocked = false;
        $('#alert-feed').innerHTML = ''; $('#atk-feed').innerHTML = '';
        this.counters = { alerts: 0, blocked: 0, dropped: 0 }; this.renderCounters();
        this.scene.setLabel('attacker', 'Mirai-like attacker');
        this.scene.setLabel('camera', 'telnet:23 open');
        break;
    }
  }

  flows(items) {
    let budget = 140;
    for (const f of items) {
      const a = IP2NODE[f.s], b = IP2NODE[f.d];
      if (!a || !b || budget <= 0) continue;
      const n = Math.min(f.n, f.p === 'syn' ? 28 : f.p === 'scan' ? 10 : 5, budget);
      budget -= n;
      const blocked = this.attackerBlocked && (a === 'attacker' || b === 'attacker');
      if (blocked && b === 'attacker') continue; // victims never answer a blocked host
      this.scene.packet(a, b, f.p, n, { speed: f.p === 'syn' ? 1.6 : 1, blocked });
    }
  }

  applyDevices(d) {
    if (!d) return;
    const t = d.thermostat || {};
    if (t.c !== undefined) {
      const hot = t.target > 30;
      $('#dev-temp').textContent = `${Number(t.c).toFixed(1)}°`;
      $('#dev-temp').parentElement.classList.toggle('bad', hot);
      this.scene.setLabel('thermostat', `${Number(t.c).toFixed(1)} °C → target ${t.target}`, hot);
    }
    const lock = (d.doorlock || {}).lock;
    if (lock) {
      const open = lock === 'UNLOCKED';
      $('#dev-door').textContent = open ? 'OPEN' : 'LOCKED';
      $('#dev-door').parentElement.classList.toggle('bad', open);
      this.scene.setLabel('doorlock', lock, open);
      if (open !== this._doorOpen) { this._doorOpen = open; this.scene.setDoor(open); if (open) this.scene.flash('doorlock'); }
    }
    const p = d.plug || {};
    if (p.state) { $('#dev-plug').textContent = p.state === 'ON' ? `${Math.round(p.w)} W` : 'OFF'; this.scene.setLabel('plug', `${p.state} · ${Math.round(p.w || 0)} W`); }
    const c = d.camera || {};
    if (c.motion !== undefined) $('#dev-cam').textContent = c.motion ? 'MOTION' : 'idle';
  }

  alert(a, quiet = false) {
    const blk = a.action === 'blocked';
    const pol = /cleartext/i.test(a.sig);
    const cnt = a.count > 1 ? ` <span class="muted">×${a.count}</span>` : '';
    this.feed('#alert-feed',
      `<span class="sev">${blk ? 'DROP' : 'ALERT'}</span> ${esc(a.sig.replace('IOTLAB ', ''))}${cnt}<br><span class="muted">${esc(a.src)} → ${esc(a.dst)}:${a.dport ?? ''} · sid ${a.sid}</span>`,
      'al' + (blk ? ' blk' : '') + (pol ? ' pol' : ''));
    if (quiet) return;
    this.counters.alerts = a.total ?? this.counters.alerts + (a.count || 1);
    if (blk) this.counters.blocked = a.blocked_total ?? this.counters.blocked + 1;
    this.renderCounters();
    this.scene.flash('sensor', 0xa78bfa);
    const victim = IP2NODE[a.src] === 'attacker' ? IP2NODE[a.dst] : IP2NODE[a.src];
    if (victim && victim !== 'attacker') this.scene.flash(victim);
    if (/BusyBox|SUCCESS/i.test(a.sig)) this.scene.setLabel('camera', 'COMPROMISED (root shell)', true);
  }

  attackLog(m) {
    this.feed('#atk-feed', `<b>[${esc(m.stage)}]</b> ${esc(m.msg)}`, m.level);
    if (m.level === 'start') this.scene.flash('attacker');
  }

  ml(m) {
    const ph = $('#ml-phase');
    if (m.phase === 'learning') {
      ph.innerHTML = `<em>learning baseline ${Math.round(m.progress * 100)}%</em>`;
      $('#ml-reason').textContent = 'Observing normal traffic of the house (no labels needed)…';
      this.drawGauge(0, false);
      return;
    }
    if (m.phase === 'armed') { ph.innerHTML = '<em class="green">armed</em>'; $('#ml-reason').textContent = `Model trained on ${m.windows} one-second windows`; return; }
    if (m.phase !== 'detect') return;
    this.mlHist.push(m.meter); if (this.mlHist.length > 90) this.mlHist.shift();
    ph.innerHTML = m.anomaly ? '<em class="red">ANOMALY</em>' : '<em class="green">normal</em>';
    $('#ml-reason').innerHTML = m.anomaly
      ? `<b>${esc(m.by)}</b>: ${esc(m.top_feature)} = ${m.top_value} <span>(baseline ${m.top_baseline})</span>`
      : `IF score ${m.if_score} / threshold ${m.if_threshold}`;
    this._meter = m.meter; this._anom = m.anomaly;
    this.drawGauge(m.meter, m.anomaly);
    this.drawSpark();
  }

  // ------------------------------------------------------------------ UI
  bindUi() {
    document.querySelectorAll('[data-attack]').forEach(b => b.addEventListener('click', () => this.attack(b.dataset.attack)));
    $('#btn-ips').addEventListener('click', () => this.setIps(!this.ips));
    $('#btn-reset').addEventListener('click', () => this.reset());
    this.drawGauge(0, false);
  }

  setIpsUi(on) {
    this.ips = on;
    $('#btn-ips').classList.toggle('on', on);
    $('#btn-ips').textContent = on ? 'IPS: ON (blocking)' : 'IPS: OFF (detect only)';
    $('#ips-pill').className = 'pill' + (on ? ' ips-on' : '');
    $('#ips-pill').textContent = on ? 'IPS MODE' : 'IDS MODE';
    this.scene.setShield(on);
    if (!on) { this.attackerBlocked = false; this.scene.setLabel('attacker', 'Mirai-like attacker'); }
  }

  renderCounters() {
    $('#c-alerts').textContent = this.counters.alerts;
    $('#c-blocked').textContent = this.counters.blocked;
    $('#c-dropped').textContent = this.counters.dropped.toLocaleString();
  }

  feed(sel, html, cls = '') {
    const el = $(sel);
    const d = document.createElement('div');
    d.className = cls; d.innerHTML = html;
    d.title = d.textContent;
    el.prepend(d);
    while (el.children.length > 40) el.lastChild.remove();
  }

  drawGauge(v, bad) {
    const c = $('#ml-gauge'), x = c.getContext('2d');
    const W = c.width = c.clientWidth * 2, H = c.height = c.clientHeight * 2;
    x.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H * 0.92, r = Math.min(W / 2, H) * 0.82;
    x.lineWidth = r * 0.22; x.lineCap = 'round';
    x.strokeStyle = 'rgba(255,255,255,.08)';
    x.beginPath(); x.arc(cx, cy, r, Math.PI, 2 * Math.PI); x.stroke();
    const g = x.createLinearGradient(cx - r, 0, cx + r, 0);
    g.addColorStop(0, '#34f5a4'); g.addColorStop(0.5, '#ffb020'); g.addColorStop(1, '#ff3b5c');
    x.strokeStyle = g;
    x.beginPath(); x.arc(cx, cy, r, Math.PI, Math.PI + Math.PI * Math.max(0.01, Math.min(1, v / 100))); x.stroke();
    x.fillStyle = bad ? '#ff3b5c' : '#e7eefc';
    x.font = `800 ${r * 0.5}px Inter, Segoe UI, sans-serif`; x.textAlign = 'center';
    x.fillText(Math.round(v), cx, cy - r * 0.12);
  }

  drawSpark() {
    const c = $('#ml-spark'), x = c.getContext('2d');
    const W = c.width = c.clientWidth * 2, H = c.height = c.clientHeight * 2;
    x.clearRect(0, 0, W, H);
    const h = this.mlHist, n = 90;
    x.strokeStyle = 'rgba(255,59,92,.35)'; x.setLineDash([6, 6]); x.lineWidth = 2;
    const thrY = H - (40 / 100) * H; x.beginPath(); x.moveTo(0, thrY); x.lineTo(W, thrY); x.stroke(); x.setLineDash([]);
    const grad = x.createLinearGradient(0, 0, 0, H); grad.addColorStop(0, 'rgba(167,139,250,.55)'); grad.addColorStop(1, 'rgba(167,139,250,0)');
    x.beginPath();
    h.forEach((v, i) => { const px = (i + n - h.length) / (n - 1) * W, py = H - (v / 100) * H * 0.95 - 2; i ? x.lineTo(px, py) : x.moveTo(px, py); });
    x.strokeStyle = '#a78bfa'; x.lineWidth = 3; x.stroke();
    x.lineTo(W, H); x.lineTo((n - h.length) / (n - 1) * W, H); x.fillStyle = grad; x.fill();
  }
}

// ==================================================================== SIMULATION
// Mirrors what the Docker lab produces (same message types, same timings, same alert names).
class Sim {
  constructor(emit) {
    this.emit = emit;
    this.ips = false; this.blocked = false; this.busy = false; this.alerts = 0; this.blk = 0;
    this.temp = 21; this.target = 21; this.lock = 'LOCKED'; this.plug = 'ON'; this.t0 = Date.now();
    this.extra = null; // traffic features injected by attacks
    this.timers = [setInterval(() => this.normal(), 250), setInterval(() => this.mlTick(), 1000)];
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.gen = (this.gen || 0) + 1; // abort any scripted attack still running
    this.emit = () => {};           // and silence it
  }

  api(path) {
    const [, , kind, arg] = path.split('/');
    if (kind === 'attack') this.run(arg);
    if (kind === 'ml') { this.t0 = Date.now(); this.armed = false; }
    if (kind === 'ips') { this.ips = arg === 'on'; if (!this.ips) this.blocked = false; this.emit({ type: 'ips', mode: arg }); }
    if (kind === 'reset') {
      this.gen = (this.gen || 0) + 1; // aborts any running scripted attack
      this.ips = false; this.blocked = false; this.alerts = this.blk = 0; this.lock = 'LOCKED'; this.target = 21;
      this.emit({ type: 'reset' }); this.emit({ type: 'ips', mode: 'off' }); this.devices();
    }
  }

  devices() {
    this.emit({ type: 'device', devices: {
      thermostat: { c: this.temp, target: this.target }, doorlock: { lock: this.lock },
      plug: { state: this.plug, w: this.plug === 'ON' ? 38 + Math.random() * 9 : 0 }, camera: { motion: Math.random() < 0.2 } } });
  }

  normal() {
    this.n = (this.n || 0) + 1;
    const items = [];
    const add = (s, d, p, n = 1) => items.push({ s, d, p, n });
    if (this.n % 8 === 0) { add('172.30.0.21', '172.30.0.10', 'mqtt', 2); add('172.30.0.10', '172.30.0.5', 'mqtt'); }
    if (this.n % 12 === 3) { add('172.30.0.24', '172.30.0.10', 'mqtt', 2); add('172.30.0.10', '172.30.0.5', 'mqtt'); }
    if (this.n % 16 === 5) add('172.30.0.23', '172.30.0.10', 'mqtt', 2);
    if (this.n % 40 === 7) add('172.30.0.22', '172.30.0.10', 'mqtt');
    if (this.n % 100 === 50) { add('172.30.0.5', '172.30.0.10', 'mqtt'); add('172.30.0.10', '172.30.0.24', 'mqtt'); this.plug = this.plug === 'ON' ? 'OFF' : 'ON'; }
    if (items.length) this.emit({ type: 'flows', items });
    if (this.n % 8 === 0) { this.temp += (this.target - this.temp) * 0.15 + (Math.random() - 0.5) * 0.3; this.devices(); }
  }

  mlTick() {
    const el = (Date.now() - this.t0) / 1000, learn = 12;
    if (el < learn) return this.emit({ type: 'ml', phase: 'learning', progress: el / learn });
    if (!this.armed) { this.armed = true; return this.emit({ type: 'ml', phase: 'armed', windows: learn - 2 }); }
    const e = this.extra;
    const meter = e ? e.meter * (0.85 + Math.random() * 0.3) : 6 + Math.random() * 9;
    this.emit({ type: 'ml', phase: 'detect', meter: Math.min(100, meter), anomaly: !!e && e.meter > 40,
      by: e?.by || '', top_feature: e?.feat || 'packets/s', top_value: e ? Math.round(e.val * (0.9 + Math.random() * 0.2)) : 4, top_baseline: e?.base ?? 4,
      if_score: (0.55 + Math.random() * 0.05 + (e ? e.meter / 300 : 0)).toFixed(3), if_threshold: 0.72 });
  }

  async wait(ms) {
    await sleep(ms);
    if ((this.gen || 0) !== this.runGen) throw new Error('aborted');
  }

  say(stage, msg, level = 'info') { this.emit({ type: 'attack', stage, msg, level }); }

  alert(sid, sig, src, dst, dport, count = 1) {
    this.alerts += count;
    this.emit({ type: 'alert', sid, sig, src, dst, dport, count, action: 'allowed', total: this.alerts, blocked_total: this.blk });
    if (this.ips && !this.blocked && sid !== 1000007) {
      this.blocked = true;
      this.blk += 1;
      this.emit({ type: 'block', ip: '172.30.0.66', sid, reason: sig, blocked_total: this.blk });
    }
  }

  atk(dst, p, n) { this.emit({ type: 'flows', items: [{ s: '172.30.0.66', d: dst, p, n }] }); }
  reply(src, p, n) { if (!this.blocked) this.emit({ type: 'flows', items: [{ s: src, d: '172.30.0.66', p, n }] }); }

  async run(name) {
    if (this.busy) return this.say(name, 'another attack is still running - wait');
    this.busy = true;
    this.runGen = this.gen || 0;
    try {
      if (name === 'full') { for (const s of ['recon', 'bruteforce', 'hijack', 'flood']) { await this[s](); await this.wait(1500); } }
      else await this[name]();
    } catch (e) {
      if (e.message === 'aborted') this.say(name, 'aborted by Reset', 'done'); else throw e;
    } finally { this.busy = false; this.extra = null; }
  }

  async recon() {
    this.say('recon', 'Scanning 172.30.0.0/24 for exposed IoT services (Mirai looks for 23/2323)...', 'start');
    this.extra = { meter: 78, by: 'Isolation Forest + baseline', feat: 'distinct destination ports', val: 12, base: 1 };
    const hosts = ['172.30.0.10', '172.30.0.21', '172.30.0.22', '172.30.0.23', '172.30.0.24'];
    for (let i = 0; i < 8; i++) {
      hosts.forEach(h => this.atk(h, 'scan', 3));
      if (i === 1) this.alert(1000002, 'IOTLAB Telnet connection to an IoT device (Mirai vector)', '172.30.0.66', '172.30.0.23', 23);
      if (i === 3) this.alert(1000001, 'IOTLAB Recon - TCP port scan against the IoT subnet', '172.30.0.66', '172.30.0.10', 554);
      await this.wait(300);
    }
    if (this.blocked) { this.say('recon', '172.30.0.10 open: [1883]', 'found'); this.say('recon', 'Telnet exposed on: nothing', 'done'); }
    else { this.say('recon', '172.30.0.10 open: [1883]', 'found'); this.say('recon', '172.30.0.23 open: [23, 80]', 'found'); this.say('recon', "Telnet exposed on: ['172.30.0.23']", 'done'); }
    this.extra = null;
  }

  async bruteforce() {
    const cam = '172.30.0.23';
    this.say('bruteforce', `Telnet dictionary attack on ${cam}:23 using Mirai's default-credential list`, 'start');
    if (this.blocked) { this.atk(cam, 'telnet', 3); await this.wait(1500); return this.say('bruteforce', 'connection to 172.30.0.23:23 failed (TimeoutError) - blocked?', 'blocked'); }
    this.extra = { meter: 62, by: 'baseline z-score', feat: 'Telnet packets/s', val: 15, base: 0 };
    const creds = ['root:xc3511', 'root:admin', 'admin:admin', 'root:888888', 'root:xmhdipc', 'root:default', 'root:juantech', 'root:123456', 'root:54321', 'support:support', 'root:<empty>', 'admin:password', 'root:root', 'root:12345', 'user:user', 'admin:<empty>', 'root:pass', 'admin:admin1234', 'root:1111', 'admin:smcadmin'];
    this.alert(1000002, 'IOTLAB Telnet connection to an IoT device (Mirai vector)', '172.30.0.66', cam, 23);
    for (let i = 0; i < creds.length; i++) {
      if (this.blocked) { await this.wait(1200); return this.say('bruteforce', 'session error TimeoutError - blocked?', 'blocked'); }
      this.atk(cam, 'telnet', 3); this.reply(cam, 'telnet', 2);
      this.say('bruteforce', `tried ${creds[i]} - incorrect`, 'try');
      if (i === 3) this.alert(1000003, 'IOTLAB Telnet brute force - repeated Login incorrect', cam, '172.30.0.66', 52344);
      await this.wait(330);
    }
    this.atk(cam, 'telnet', 4); this.reply(cam, 'telnet', 4);
    this.say('bruteforce', 'SUCCESS  root:vizxv  -> root shell on the camera', 'found');
    this.alert(1000004, 'IOTLAB Telnet login SUCCESS - BusyBox root shell on IoT device', cam, '172.30.0.66', 52370);
    await this.wait(500);
    this.alert(1000005, 'IOTLAB Mirai signature - /bin/busybox ECCHI check', '172.30.0.66', cam, 23);
    await this.wait(400);
    this.alert(1000006, 'IOTLAB Credential leak - MQTT password read from device config', cam, '172.30.0.66', 52370);
    this.say('bruteforce', 'Looted /etc/config/mqtt.conf -> MQTT creds home:S3cretHome!', 'found');
    this.extra = null;
  }

  async hijack() {
    this.say('hijack', "Connecting to broker 172.30.0.10:1883 as 'home' (plaintext MQTT, no TLS, no ACL)", 'start');
    if (this.blocked) { this.atk('172.30.0.10', 'mqtt', 3); await this.wait(1500); return this.say('hijack', 'broker unreachable (TimeoutError) - blocked?', 'blocked'); }
    this.atk('172.30.0.10', 'mqtt', 3);
    this.alert(1000007, 'IOTLAB MQTT credentials sent in cleartext (no TLS)', '172.30.0.66', '172.30.0.10', 1883);
    await this.wait(600);
    this.say('hijack', "Subscribed to '#' - eavesdropping on the whole house for 6 s...");
    this.alert(1000008, 'IOTLAB MQTT wildcard # subscription - eavesdropping', '172.30.0.66', '172.30.0.10', 1883);
    for (let i = 0; i < 12; i++) { if (this.blocked) break; this.reply('172.30.0.10', 'mqtt', 2); await this.wait(500); }
    if (this.blocked) return this.say('hijack', 'Nothing received - subscription was blocked', 'blocked');
    ['home/camera/motion = {"motion": false}', 'home/door/lock/state = LOCKED', 'home/livingroom/temperature = {"c": 21.04, "target": 21.0}', 'home/plug/power = {"state": "ON", "w": 44.1}']
      .forEach(t => this.say('hijack', `captured  ${t}`, 'found'));
    this.say('hijack', 'Publishing  home/door/lock/set = UNLOCK');
    this.atk('172.30.0.10', 'mqtt', 3);
    this.alert(1000009, 'IOTLAB MQTT door UNLOCK command from a non-app client', '172.30.0.66', '172.30.0.10', 1883);
    await this.wait(400);
    this.emit({ type: 'flows', items: [{ s: '172.30.0.10', d: '172.30.0.22', p: 'mqtt', n: 2 }, { s: '172.30.0.10', d: '172.30.0.21', p: 'mqtt', n: 2 }] });
    this.lock = 'UNLOCKED'; this.target = 35; this.devices();
    this.say('hijack', 'Door UNLOCK + thermostat 35 C sent', 'done');
  }

  async flood() {
    this.say('flood', 'SYN flood -> 172.30.0.10:1883 for 12s (~2500 pkt/s, rate-limited lab version)', 'start');
    this.extra = { meter: 100, by: 'Isolation Forest + baseline', feat: 'new TCP connections (SYN)/s', val: 2480, base: 0 };
    let sent = 0, dropped = 0;
    for (let i = 0; i < 48; i++) {
      this.atk('172.30.0.10', 'syn', 600); sent += 625;
      if (i === 3) this.alert(1000010, 'IOTLAB DDoS - SYN flood against the MQTT broker', '172.30.0.66', '172.30.0.10', 1883, 1);
      if (this.blocked) { dropped += 625; if (i % 4 === 0) this.emit({ type: 'dropstats', packets: dropped }); }
      if (i % 8 === 7) this.say('flood', `${sent} SYN packets sent`);
      await this.wait(250);
    }
    this.say('flood', `done - ${sent} packets`, 'done');
    this.extra = null;
  }
}
