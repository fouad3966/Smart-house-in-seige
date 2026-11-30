// 3D smart home: devices, attacker, Suricata sensor, IPS shield and animated packets.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export const KIND_COLORS = {
  mqtt: 0x3ee6ff, telnet: 0xffb020, scan: 0xffe066, syn: 0xff3b5c, http: 0xb18cff,
  tcp: 0x7d8cab, udp: 0x7d8cab, ip: 0x7d8cab,
};

const SHIELD_R = 9.6;

const CAMS = {
  title:    { pos: [15, 9, 19], target: [-2.5, 2.5, -2], rotate: true },
  split:    { pos: [13, 11, 19], target: [-7.5, 2, -2] },
  wide:     { pos: [18, 14, 24], target: [-2, 1, -2], rotate: true },
  attacker: { pos: [9, 8, 12], target: [-6, 5, -12] },
  camera:   { pos: [11, 5.5, 2], target: [2.5, 2.5, -3.5] },
  door:     { pos: [6, 4, 13], target: [-2, 1.5, 3] },
  top:      { pos: [-3, 28, 9], target: [-3, 0, -2] },
  demo:     { pos: [0.5, 17, 33], target: [0.5, 2.2, -3] },
  shield:   { pos: [0.5, 15, 36], target: [0.5, 2.5, -3] },
};

function glowMat(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, toneMapped: false });
}

export class Scene3D {
  constructor(canvas, labelHost) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.labelRenderer = new CSS2DRenderer({ element: labelHost });
    this.labelRenderer.setSize(window.innerWidth, window.innerHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04060c);
    this.scene.fog = new THREE.FogExp2(0x04060c, 0.022);

    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 400);
    this.camera.position.set(...CAMS.title.pos);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(...CAMS.title.target);
    this.controls.maxDistance = 60;
    this.controls.minDistance = 4;
    this.camGoal = null;
    this.autoRotate = true;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.85, 0.45, 0.12);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.clock = new THREE.Clock();
    this.nodes = {};
    this.effects = [];
    this.buildWorld();
    this.buildPackets();

    window.addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ---------------------------------------------------------------- world
  buildWorld() {
    const s = this.scene;
    s.add(new THREE.AmbientLight(0x6688cc, 0.5));
    const key = new THREE.DirectionalLight(0x9fc3ff, 1.2);
    key.position.set(8, 16, 10);
    s.add(key);

    const grid = new THREE.GridHelper(140, 70, 0x1b3a66, 0x0c1a30);
    grid.position.y = -0.01;
    s.add(grid);
    const floorGlow = new THREE.Mesh(new THREE.CircleGeometry(11, 64), new THREE.MeshBasicMaterial({ color: 0x0a2140, transparent: true, opacity: 0.55 }));
    floorGlow.rotation.x = -Math.PI / 2;
    s.add(floorGlow);

    // house slab + glowing wire walls
    const slab = new THREE.Mesh(new THREE.BoxGeometry(12, 0.25, 9), new THREE.MeshStandardMaterial({ color: 0x0e1a2e, roughness: 0.8, metalness: 0.2 }));
    slab.position.y = 0.12;
    s.add(slab);
    const wallMat = new THREE.LineBasicMaterial({ color: 0x3ee6ff, transparent: true, opacity: 0.55 });
    const walls = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(12, 3.6, 9)), wallMat);
    walls.position.y = 2.05;
    s.add(walls);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(12, 3.6, 9), new THREE.MeshBasicMaterial({ color: 0x1a5cff, transparent: true, opacity: 0.035, side: THREE.DoubleSide, depthWrite: false }));
    glass.position.y = 2.05;
    s.add(glass);
    // roof (prism)
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-6, 0); roofShape.lineTo(0, 2.4); roofShape.lineTo(6, 0); roofShape.lineTo(-6, 0);
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 9, bevelEnabled: false });
    roofGeo.translate(0, 3.85, -4.5);
    s.add(new THREE.LineSegments(new THREE.EdgesGeometry(roofGeo), new THREE.LineBasicMaterial({ color: 0x3ee6ff, transparent: true, opacity: 0.3 })));
    // interior wall
    const inner = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.05, 3.6, 4.5)), new THREE.LineBasicMaterial({ color: 0x3ee6ff, transparent: true, opacity: 0.18 }));
    inner.position.set(-1.5, 2.05, -2.25);
    s.add(inner);

    // door (front wall), pivot at hinge
    this.doorPivot = new THREE.Group();
    this.doorPivot.position.set(-0.8, 0.25, 4.5);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.08), new THREE.MeshStandardMaterial({ color: 0x15304f, emissive: 0x0a2a4a, roughness: 0.4 }));
    door.position.set(0.8, 1.3, 0);
    const doorEdge = new THREE.LineSegments(new THREE.EdgesGeometry(door.geometry), new THREE.LineBasicMaterial({ color: 0x3ee6ff }));
    doorEdge.position.copy(door.position);
    this.doorPivot.add(door, doorEdge);
    s.add(this.doorPivot);
    this.doorOpen = 0; this.doorGoal = 0;

    // ---- devices
    this.addNode('hub', [0, 1.0, 0], this.makeHub(), 'Smart hub · MQTT broker', '172.30.0.10 : 1883');
    this.addNode('thermostat', [-4.2, 2.1, -4.35], this.makeDisc(0xffb020), 'Thermostat', '21.0 °C');
    this.addNode('doorlock', [1.15, 1.45, 4.62], this.makeLock(), 'Smart door lock', 'LOCKED');
    this.addNode('camera', [5.4, 3.3, -4.0], this.makeCam(), 'IP camera', 'telnet:23 open');
    this.addNode('plug', [4.2, 0.55, 2.8], this.makePlug(), 'Smart plug', '42 W');
    this.addNode('app', [-4.2, 1.1, 2.6], this.makePhone(), 'Owner phone app', '172.30.0.5');
    this.addNode('sensor', [2.6, 0.7, -1.6], this.makeSensor(), 'Suricata NIDS + ML sensor', 'listening on br-iot');
    this.addNode('attacker', [-7, 8, -17], this.makeAttacker(), 'Bot 172.30.0.66', 'Mirai-like attacker');
    this.nodes.attacker.tag.classList.add('attacker');
    this.nodes.sensor.tag.classList.add('sensor');

    // dashed Wi-Fi links to the hub
    const linkMat = new THREE.LineDashedMaterial({ color: 0x2a6fb0, dashSize: 0.18, gapSize: 0.14, transparent: true, opacity: 0.6 });
    for (const id of ['thermostat', 'doorlock', 'camera', 'plug', 'app']) {
      const g = new THREE.BufferGeometry().setFromPoints([this.nodes[id].pos, this.nodes.hub.pos]);
      const l = new THREE.Line(g, linkMat);
      l.computeLineDistances();
      s.add(l);
    }

    // IPS shield (hemisphere)
    const shieldGeo = new THREE.SphereGeometry(SHIELD_R, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2);
    this.shieldMat = new THREE.MeshBasicMaterial({ color: 0x4c8dff, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
    this.shield = new THREE.Mesh(shieldGeo, this.shieldMat);
    this.shieldWire = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.SphereGeometry(SHIELD_R, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2)),
      new THREE.LineBasicMaterial({ color: 0x4c8dff, transparent: true, opacity: 0.0, toneMapped: false }));
    s.add(this.shield, this.shieldWire);
    this.shieldOn = false; this.shieldLevel = 0; this.shieldFlash = 0;

    // sensor "listening" ripple
    this.ripple = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.58, 64), glowMat(0xa78bfa, 0.6));
    this.ripple.rotation.x = -Math.PI / 2;
    this.ripple.position.set(2.6, 0.27, -1.6);
    s.add(this.ripple);

    // starfield / internet dust
    const pts = new Float32Array(1500 * 3);
    for (let i = 0; i < 1500; i++) {
      const r = 40 + Math.random() * 80, th = Math.random() * Math.PI * 2, ph = Math.random() * Math.PI * 0.5;
      pts.set([r * Math.cos(th) * Math.sin(ph), r * Math.cos(ph) * 0.6 + 2, r * Math.sin(th) * Math.sin(ph)], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    s.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x3a5a8c, size: 0.25, transparent: true, opacity: 0.7 })));
  }

  makeHub() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, 0.5, 32), new THREE.MeshStandardMaterial({ color: 0x1a2c48, metalness: 0.6, roughness: 0.3 }));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 8, 48), glowMat(0x3ee6ff));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.2;
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9), glowMat(0x3ee6ff));
    ant.position.set(0.3, 0.6, 0);
    g.add(body, ring, ant);
    g.userData.glow = ring;
    return g;
  }
  makeDisc(c) {
    const g = new THREE.Group();
    const d = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.1, 32), new THREE.MeshStandardMaterial({ color: 0x1c2638 }));
    d.rotation.x = Math.PI / 2;
    const r = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 8, 40), glowMat(c));
    r.position.z = 0.06;
    g.add(d, r); g.userData.glow = r;
    return g;
  }
  makeLock() {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.45, 0.12), new THREE.MeshStandardMaterial({ color: 0x223355 }));
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 16), glowMat(0x34f5a4));
    l.position.z = 0.07;
    g.add(b, l); g.userData.glow = l;
    return g;
  }
  makeCam() {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.36, 0.36), new THREE.MeshStandardMaterial({ color: 0xd9e2f2, roughness: 0.4 }));
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 24), new THREE.MeshStandardMaterial({ color: 0x050a12 }));
    lens.rotation.z = Math.PI / 2; lens.position.x = -0.4;
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 12), glowMat(0xff3b5c));
    led.position.set(-0.37, 0.12, 0.12);
    g.add(b, lens, led);
    g.rotation.y = -0.7; g.rotation.z = -0.35;
    g.userData.glow = led;
    // view cone
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.6, 32, 1, true), new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.025, side: THREE.DoubleSide, depthWrite: false }));
    cone.rotation.z = -Math.PI / 2; cone.position.x = -1.7;
    g.add(cone);
    return g;
  }
  makePlug() {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 0.45), new THREE.MeshStandardMaterial({ color: 0xe8eef8, roughness: 0.5 }));
    const led = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.025, 8, 24), glowMat(0x34f5a4));
    led.position.z = 0.24;
    g.add(b, led); g.userData.glow = led;
    return g;
  }
  makePhone() {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.8, 0.05), new THREE.MeshStandardMaterial({ color: 0x111827 }));
    const sc = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.7), glowMat(0x3ee6ff, 0.55));
    sc.position.z = 0.03;
    g.add(b, sc); g.rotation.y = 0.6; g.userData.glow = sc;
    return g;
  }
  makeSensor() {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.35, 0.6), new THREE.MeshStandardMaterial({ color: 0x241a44, metalness: 0.5, roughness: 0.35 }));
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 20), glowMat(0xa78bfa));
    eye.position.y = 0.3;
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.025, 8, 40), glowMat(0xa78bfa));
    halo.position.y = 0.3;
    g.add(b, eye, halo); g.userData.glow = eye; g.userData.spin = halo;
    return g;
  }
  makeAttacker() {
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9, 0), new THREE.MeshStandardMaterial({ color: 0x3a0612, emissive: 0x5a0a1a, flatShading: true }));
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.25, 1)), new THREE.LineBasicMaterial({ color: 0xff3b5c, toneMapped: false }));
    g.add(core, wire); g.userData.glow = core; g.userData.spin = wire;
    // other bots of the botnet, faint
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.18, 0), glowMat(0xff3b5c, 0.5));
      const a = Math.random() * Math.PI * 2, r = 2.5 + Math.random() * 4;
      m.position.set(Math.cos(a) * r - 2, (Math.random() - 0.3) * 3, Math.sin(a) * r);
      g.add(m);
    }
    return g;
  }

  addNode(id, pos, obj, name, sub) {
    obj.position.set(...pos);
    this.scene.add(obj);
    const div = document.createElement('div');
    div.className = 'tag';
    div.innerHTML = `<b>${name}</b><small>${sub}</small>`;
    const label = new CSS2DObject(div);
    label.position.set(0, 0.45, 0);
    obj.add(label);
    this.nodes[id] = { obj, pos: new THREE.Vector3(...pos), tag: div, name, flash: 0 };
  }

  setLabel(id, sub, bad = false) {
    const n = this.nodes[id];
    if (!n) return;
    n.tag.querySelector('small').textContent = sub;
    n.tag.classList.toggle('bad', bad);
  }

  // ---------------------------------------------------------------- packets
  buildPackets() {
    this.MAX = 900;
    const geo = new THREE.SphereGeometry(0.085, 10, 10);
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.pmesh = new THREE.InstancedMesh(geo, mat, this.MAX);
    this.pmesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pmesh.frustumCulled = false;
    this.packets = [];
    const m = new THREE.Matrix4().makeScale(0, 0, 0);
    const c = new THREE.Color();
    for (let i = 0; i < this.MAX; i++) { this.pmesh.setMatrixAt(i, m); this.pmesh.setColorAt(i, c); }
    this.scene.add(this.pmesh);
    this.free = [...Array(this.MAX).keys()];
    this._m = new THREE.Matrix4(); this._v = new THREE.Vector3(); this._c = new THREE.Color();
  }

  /** animate n packets from node a to node b */
  packet(a, b, kind = 'mqtt', n = 1, opts = {}) {
    const A = this.nodes[a], B = this.nodes[b];
    if (!A || !B || a === b) return;
    const color = KIND_COLORS[kind] ?? 0x7d8cab;
    const blockable = !!opts.blocked;
    for (let k = 0; k < n && this.free.length; k++) {
      const i = this.free.pop();
      const start = A.pos.clone(), end = B.pos.clone();
      const jitter = new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.5);
      if (n > 1) { start.add(jitter); end.add(jitter.multiplyScalar(0.5)); }
      const mid = start.clone().lerp(end, 0.5);
      mid.y += 1 + start.distanceTo(end) * 0.18;
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      let stopAt = 1;
      if (blockable) { // find where the curve crosses the shield
        const outsideStart = start.length() > SHIELD_R;
        for (let t = 0; t <= 1; t += 0.02) {
          const p = curve.getPoint(t);
          if ((p.length() > SHIELD_R) !== outsideStart) { stopAt = t; break; }
        }
        if (stopAt === 1) stopAt = 0.5;
      }
      this.pmesh.setColorAt(i, this._c.setHex(color));
      this.packets.push({ i, curve, t: -Math.random() * (n > 1 ? 0.35 : 0.05), speed: (opts.speed ?? 0.9) * (0.8 + Math.random() * 0.4) / Math.max(4, start.distanceTo(end)) * 4, stopAt, blocked: blockable, color });
    }
    this.pmesh.instanceColor.needsUpdate = true;
  }

  burst(pos, color = 0xff3b5c, size = 1) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.16, 32), glowMat(color, 0.9));
    m.position.copy(pos);
    m.lookAt(this.camera.position);
    this.scene.add(m);
    this.effects.push({ m, life: 0, max: 0.6, size });
  }

  flash(id, color = 0xff3b5c) {
    const n = this.nodes[id];
    if (!n) return;
    n.flash = 1;
    this.burst(n.pos, color, 3.5);
  }

  setDoor(open) { this.doorGoal = open ? -1.35 : 0; const g = this.nodes.doorlock.obj.userData.glow; g.material.color.setHex(open ? 0xff3b5c : 0x34f5a4); }
  setShield(on) { this.shieldOn = on; }
  shieldHit() { this.shieldFlash = 1; }

  goto(name) {
    const c = CAMS[name] || CAMS.split;
    this.camGoal = { pos: new THREE.Vector3(...c.pos), target: new THREE.Vector3(...c.target) };
    this.autoRotate = !!c.rotate;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
  }

  // ---------------------------------------------------------------- loop
  tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.camGoal) {
      const k = 1 - Math.pow(0.02, dt);
      this.camera.position.lerp(this.camGoal.pos, k);
      this.controls.target.lerp(this.camGoal.target, k);
      if (this.camera.position.distanceTo(this.camGoal.pos) < 0.05) this.camGoal = null;
    } else if (this.autoRotate) {
      const tg = this.controls.target;
      const off = this.camera.position.clone().sub(tg);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.05);
      this.camera.position.copy(tg).add(off);
    }
    this.controls.update();

    // nodes idle animation + flash
    for (const [id, n] of Object.entries(this.nodes)) {
      const glow = n.obj.userData.glow;
      if (n.obj.userData.spin) n.obj.userData.spin.rotation.y += dt * (id === 'attacker' ? 0.6 : 1.5);
      if (id === 'attacker') n.obj.position.y = n.pos.y + Math.sin(t * 1.3) * 0.25;
      if (glow && n.flash > 0) {
        n.flash = Math.max(0, n.flash - dt * 1.2);
        glow.scale.setScalar(1 + n.flash * 1.4);
      } else if (glow) glow.scale.setScalar(1 + Math.sin(t * 3 + n.pos.x) * 0.06);
    }
    // ripple
    const rp = (t * 0.45) % 1;
    this.ripple.scale.setScalar(1 + rp * 9);
    this.ripple.material.opacity = 0.5 * (1 - rp);

    // door
    this.doorOpen += (this.doorGoal - this.doorOpen) * Math.min(1, dt * 3);
    this.doorPivot.rotation.y = this.doorOpen;

    // shield
    const goal = this.shieldOn ? 1 : 0;
    this.shieldLevel += (goal - this.shieldLevel) * Math.min(1, dt * 2.5);
    this.shieldFlash = Math.max(0, this.shieldFlash - dt * 2.2);
    this.shieldMat.opacity = this.shieldLevel * (0.05 + this.shieldFlash * 0.12);
    this.shieldWire.material.opacity = this.shieldLevel * (0.16 + this.shieldFlash * 0.5);
    this.shieldWire.rotation.y += dt * 0.03;

    // packets
    const keep = [];
    let dirty = false;
    for (const p of this.packets) {
      p.t += dt * p.speed;
      if (p.t < 0) { keep.push(p); continue; }
      if (p.t >= p.stopAt) {
        const pos = p.curve.getPoint(p.stopAt);
        if (p.blocked) { if (Math.random() < 0.35) this.burst(pos, 0x4c8dff, 1.4); this.shieldHit(); }
        this._m.makeScale(0, 0, 0);
        this.pmesh.setMatrixAt(p.i, this._m);
        this.free.push(p.i);
        dirty = true;
        continue;
      }
      p.curve.getPoint(p.t, this._v);
      this._m.makeTranslation(this._v.x, this._v.y, this._v.z);
      this.pmesh.setMatrixAt(p.i, this._m);
      dirty = true;
      keep.push(p);
    }
    this.packets = keep;
    if (dirty) this.pmesh.instanceMatrix.needsUpdate = true;

    // effects
    this.effects = this.effects.filter(e => {
      e.life += dt;
      const k = e.life / e.max;
      e.m.scale.setScalar(1 + k * 6 * e.size);
      e.m.material.opacity = 0.9 * (1 - k);
      if (k >= 1) { this.scene.remove(e.m); e.m.geometry.dispose(); e.m.material.dispose(); return false; }
      return true;
    });

    this.composer.render();
    this.labelRenderer.render(this.scene, this.camera);
  }
}
