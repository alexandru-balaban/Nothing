import * as THREE from 'three';
import {LineSegments2} from 'three/examples/jsm/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/examples/jsm/lines/LineMaterial.js';
import {createParticles, createDotModel} from './particles.js';

const params = new URLSearchParams(location.search);
const STILL = params.has('still');
const PRESENTER = params.has('presenter');
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPEED = 0.55, MOVE = 2.2 * SPEED, JUMP = 0.6;
const ACCENT = new THREE.Color('#36D399'), OFF = new THREE.Color('#8c99a6'), BG = '#0b1118';

const slides = [...document.querySelectorAll('.slide')];
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('nothing-pitch') : null;
let current = 0;

/* ------------------------------------------------------------------ presenter view */
if (PRESENTER) {
  document.body.classList.add('presenter');
  const view = document.getElementById('presenter');
  view.hidden = false;
  const t0 = performance.now();
  const show = n => {
    current = n;
    const s = slides[n], next = slides[n + 1];
    view.querySelector('[data-p=title]').textContent = (n + 1) + ' / ' + slides.length + ' · ' + s.dataset.title;
    view.querySelector('[data-p=notes]').innerHTML = s.querySelector('.notes')?.innerHTML || '';
    view.querySelector('[data-p=next]').textContent = next ? 'Next: ' + next.dataset.title : 'End';
  };
  setInterval(() => {
    const s = Math.floor((performance.now() - t0) / 1000);
    view.querySelector('[data-p=timer]').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }, 250);
  channel && (channel.onmessage = e => show(e.data.slide));
  addEventListener('keydown', e => {
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) channel?.postMessage({go: current + 1});
    if (['ArrowLeft', 'PageUp'].includes(e.key)) channel?.postMessage({go: current - 1});
  });
  show(parseInt((location.hash.match(/\d+/) || [1])[0]) - 1);
  throw new Error('presenter view only');
}

/* ------------------------------------------------------------------ renderer */
const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({canvas, antialias: true, preserveDrawingBuffer: STILL});
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
const scene = new THREE.Scene();
scene.background = new THREE.Color(BG);
scene.fog = new THREE.Fog(BG, 28, 135);
const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 400);
const mats = [];
function mat(color, width, opacity = 1) {
  const m = new LineMaterial({color, linewidth: width, transparent: true, opacity, depthWrite: false});
  m.fog = true; mats.push(m); return m;
}
function lines(arr, material) {
  const g = new LineSegmentsGeometry(); g.setPositions(arr);
  const l = new LineSegments2(g, material); l.computeLineDistances(); return l;
}
function boxEdges(w, h, d, ox = 0, oy = 0, oz = 0) {
  const x = w / 2, z = d / 2, p = [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z], [-x, h, -z], [x, h, -z], [x, h, z], [-x, h, z]];
  const e = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  return e.flatMap(([a, b]) => [p[a][0] + ox, p[a][1] + oy, p[a][2] + oz, p[b][0] + ox, p[b][1] + oy, p[b][2] + oz]);
}
function ring(r, cx, cy, z, n = 40, from = 0, to = Math.PI * 2) {
  const a = [];
  for (let i = 0; i < n; i++) {
    const t0 = from + (to - from) * i / n, t1 = from + (to - from) * (i + 1) / n;
    a.push(cx + Math.cos(t0) * r, cy + Math.sin(t0) * r, z, cx + Math.cos(t1) * r, cy + Math.sin(t1) * r, z);
  }
  return a;
}

/* ------------------------------------------------------------------ models */
const MOUTH = 14, TUNNEL_END = -150, R = 2.5, CY = 2.5;
// tunnel: rings, cable, floor, accent stripe
const mTunnel = mat('#5b6b78', 1.3, .55), mStripe = mat(ACCENT, 2, .9), mFloor = mat('#2a3742', 1, .8);
{
  const a = [];
  for (let z = MOUTH; z > TUNNEL_END; z -= 4) a.push(...ring(R, 0, CY, z, 44, -0.35, Math.PI + 0.35));
  a.push(0, CY + 1.9, MOUTH, 0, CY + 1.9, TUNNEL_END);
  const fl = Math.sin(-0.35) * R + CY;
  a.push(-R * Math.cos(-0.35), fl, MOUTH, -R * Math.cos(-0.35), fl, TUNNEL_END, R * Math.cos(-0.35), fl, MOUTH, R * Math.cos(-0.35), fl, TUNNEL_END);
  scene.add(lines(a, mTunnel));
  scene.add(lines([-R * .82, fl + .02, MOUTH, -R * .82, fl + .02, TUNNEL_END], mStripe));
  // portal frame
  scene.add(lines([...ring(R + .45, 0, CY, MOUTH, 44, -0.35, Math.PI + 0.35), -R - .4, fl - 0.05, MOUTH, R + .4, fl - .05, MOUTH], mat('#9fb0bd', 2.2, .9)));

}
// container (hero object): frame + pallet + hanger
const mBox = mat(OFF, 2.6, 1);
function containerEdges() {
  const a = boxEdges(1.35, 1.15, 1.6, 0, 0, 0);
  for (const x of [-.5, 0, .5]) a.push(x, .12, -.7, x, .12, .7);          // pallet slats
  a.push(-.6, .12, -.7, .6, .12, -.7, -.6, .12, .7, .6, .12, .7);
  a.push(-.3, 1.15, 0, 0, 1.75, 0, .3, 1.15, 0, 0, 1.75, 0);               // hanger to cable
  return a;
}
const CONT_GEO = (() => {const g = new LineSegmentsGeometry(); g.setPositions(containerEdges()); return g;})();
const containers = [];
const contGroup = new THREE.Group(); scene.add(contGroup);
const own = m => {const c = m.clone(); c.fog = true; mats.push(c); return c;};
const ramp = (v, w) => Math.min(1, Math.max(0, v / w));
for (let i = 0; i < 64; i++) {const l = new LineSegments2(CONT_GEO, own(mBox)); l.position.set(0, CY + 1.9 - 1.75, 0); contGroup.add(l); containers.push(l);}
const mBoxRet = mat('#5aa2ff', 2.8, 0), retContainers = [];
for (let i = 0; i < 26; i++) {const l = new LineSegments2(CONT_GEO, own(mBoxRet)); l.position.set(0, CY + 1.9 - 1.75, 0); contGroup.add(l); retContainers.push(l);}

// trucks on the motorway, parallel to the tunnel
const ROAD_X = 13;
const mTruck = mat('#c9d2da', 1.8, 0), mRoad = mat('#3c4955', 1.2, 0);
function truckEdges() {
  const a = boxEdges(2.3, 2.7, 7.2, 0, .55, -1.2);              // trailer
  a.push(...boxEdges(2.3, 2.2, 1.9, 0, .55, 3.4));              // cab
  for (const z of [-3.8, -2.6, 1.2, 3.6]) for (const x of [-1.16, 1.16]) {
    const w = []; for (let i = 0; i < 8; i++) {const t0 = i / 8 * Math.PI * 2, t1 = (i + 1) / 8 * Math.PI * 2; w.push(x, .5 + Math.sin(t0) * .5, z + Math.cos(t0) * .5, x, .5 + Math.sin(t1) * .5, z + Math.cos(t1) * .5);} a.push(...w);
  }
  return a;
}
const TRUCK_GEO = (() => {const g = new LineSegmentsGeometry(); g.setPositions(truckEdges()); return g;})();
const trucks = [];
const truckGroup = new THREE.Group(); scene.add(truckGroup);
for (let i = 0; i < 22; i++) {
  const l = new LineSegments2(TRUCK_GEO, own(mTruck));
  l.userData = {lane: i % 2 ? 2.2 : -2.2, z0: 30 - i * 10.5 + (i % 2) * 4, keep: i === 9 || i === 14};
  truckGroup.add(l); trucks.push(l);
}
{
  const a = [];
  for (const x of [-4.6, 4.6]) a.push(ROAD_X + x, .01, 90, ROAD_X + x, .01, -150);
  for (let z = 90; z > -150; z -= 6) a.push(ROAD_X, .01, z, ROAD_X, .01, z - 3);
  scene.add(lines(a, mRoad));
}

// Zürich: hub building and city blocks
const mHub = mat(OFF, 2.2, 0), mCity = mat('#5a6a76', 1.1, 0), mVan = mat(ACCENT, 1.8, 0);
scene.add(lines([...boxEdges(14, 6, 11, 0, 0, 22), ...boxEdges(6, 2.5, 4, -4, 6, 22)], mHub));
const HUB = new THREE.Vector3(0, 0, 22);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const blocks = [];
{
  const a = [];
  for (let i = 0; i < 90; i++) {
    const x = (rnd() - .5) * 110, z = 30 + rnd() * 70;
    if (Math.abs(x) < 10 && z < 36) continue;
    if (Math.abs(x - ROAD_X) < 6) continue;
    const w = 3 + rnd() * 6, d = 3 + rnd() * 6, h = 2 + rnd() * rnd() * 14;
    a.push(...boxEdges(w, h, d, x, 0, z)); blocks.push(new THREE.Vector3(x, 0, z));
  }
  scene.add(lines(a, mCity));
}
const VAN_GEO = (() => {const g = new LineSegmentsGeometry(); g.setPositions([...boxEdges(1.4, 1.5, 2.6, 0, .25, 0), ...boxEdges(1.4, 1, 1, 0, .25, 1.8)]); return g;})();
const vans = [];
for (let i = 0; i < 18; i++) {
  const l = new LineSegments2(VAN_GEO, mVan);
  l.userData = {to: blocks[(i * 5) % blocks.length].clone(), phase: rnd()};
  scene.add(l); vans.push(l);
}


const particles = createParticles(scene, REDUCED ? 2600 : 5200);
// cover hero: one CST container, built from dots, then drawn in lines
const HERO_POS = new THREE.Vector3(70, 6, -40);
const hero = new THREE.Group(); hero.position.copy(HERO_POS); hero.scale.setScalar(3.4); scene.add(hero);
const mHero = mat(ACCENT, 3.2, 0);
hero.add(new LineSegments2(CONT_GEO, mHero));
{ // floor tile under the hero
  const a = []; for (let i = -3; i <= 3; i++) a.push(i * .5, 0, -1.5, i * .5, 0, 1.5, -1.5, 0, i * .5, 1.5, 0, i * .5);
  hero.add(lines(a, mat('#2a3a46', 1, .9)));
  hero.add(lines([-2.6, 1.75, 0, 2.6, 1.75, 0], mat('#8c99a6', 1.6, .8)));
}
const heroDots = createDotModel(scene, containerEdges(), REDUCED ? 1400 : 2800);

/* ------------------------------------------------------------------ choreography */
// cam, tgt, lit (container glow), tunnel (opacity), trucks (opacity), collapse, flow (speed), density (containers), city, vans, hub
const TRACKS = [
  {cam: [88, 14, -21], tgt: [70, 8.5, -40], fov: 30, shift: .23, shiftY: .06, lit: 0, tunnel: 0, trucks: 0, truckN: 0, flow: 0, density: 0, city: 0, vans: 0, hub: 0, dots: 0, hero: 1, shape: 1},
  {cam: [-30, 66, 182], tgt: [14, 0, -14], fov: 46, fogFar: 460, shift: .22, shiftY: .04, lit: 0, tunnel: .2, trucks: .45, truckN: 22, flow: 0, density: 14, city: .45, vans: 0, hub: 0, dots: 1, hero: 0, shape: 0},
  {cam: [-16, 70, 170], tgt: [10, 0, -8], fov: 46, fogFar: 460, shift: .22, shiftY: .04, lit: 1, tunnel: .55, trucks: 0, truckN: 22, flow: 1.2, density: 48, city: .45, vans: 0, hub: 0, dots: 1, hero: 0, shape: 1},
  {cam: [-34, 64, 118], tgt: [8, 0, 44], fov: 44, fogFar: 420, shift: .2, shiftY: .02, lit: .8, tunnel: .4, trucks: 0, truckN: 22, flow: .8, density: 30, city: .5, vans: 0, hub: 1, dots: 1, hero: 0, shape: 2},
  {cam: [9, 4.6, -30], tgt: [-4, 2.4, -66], fov: 40, shift: .28, shiftY: .16, clipZ: -42, lit: 1, tunnel: .85, trucks: 0, truckN: 22, flow: 1, density: 26, city: 0, vans: 0, hub: 0, dots: 0, hero: 0, ret: 1, shape: 2},
  {cam: [-6, 150, 70], tgt: [-6, 0, 30], fov: 44, fogFar: 420, lit: .5, tunnel: 0, trucks: 0, truckN: 22, flow: .5, density: 0, city: .5, vans: 0, hub: 1, dots: .25, hero: 0, shape: 2},
  {cam: [-19, 7.5, -2], tgt: [9, 2.2, -22], lit: 1, tunnel: .9, trucks: 0, truckN: 22, flow: 1.2, density: 64, city: 0, vans: 0, hub: 0, dots: 0, hero: 0, shape: 2},
  {cam: [40, 110, -60], tgt: [0, 0, -20], lit: .25, tunnel: .25, trucks: 0, truckN: 22, flow: .4, density: 30, city: .3, vans: 0, hub: 0, dots: .18, hero: 0, shape: 1},
  {cam: [52, 26, -22], tgt: [4, 1, -112], fov: 38, shift: .3, shiftY: -.04, clipZ: -78, lit: 1, tunnel: .85, trucks: 1, truckN: 2, flow: 1.6, density: 64, city: 0, vans: 0, hub: 0, dots: 0, hero: 0, shape: 1},
  {cam: [2.2, 3.1, 24], tgt: [-.8, 2.7, -20], shift: .32, shiftY: .16, lit: 1, tunnel: .8, trucks: 0, truckN: 22, flow: 2.2, density: 64, city: 0, vans: 0, hub: 0, dots: 0, hero: 0, shape: 1},
  {cam: [60, 140, -40], tgt: [10, 0, -10], lit: .35, tunnel: .3, trucks: 0, truckN: 22, flow: .3, density: 24, city: .35, vans: 0, hub: 0, dots: .4, hero: 0, shape: 1}
];
TRACKS.forEach(t => {t.ret ??= 0; t.clipZ ??= 40; t.shift ??= 0; t.shiftY ??= 0; t.fov ??= 38; t.fogFar ??= 135;});
const KEYS = Object.keys(TRACKS[0]).filter(k => !['cam', 'tgt', 'shape'].includes(k));
const state = {cam: new THREE.Vector3(...TRACKS[0].cam), tgt: new THREE.Vector3(...TRACKS[0].tgt)};
KEYS.forEach(k => state[k] = TRACKS[0][k]);
let tween = null;
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function goTrack(n, jump) {
  const to = TRACKS[n];
  if (STILL || REDUCED) {state.cam.set(...to.cam); state.tgt.set(...to.tgt); KEYS.forEach(k => state[k] = to[k]); tween = null; return;}
  tween = {start: performance.now(), dur: (jump ? JUMP : MOVE) * 1000, fromCam: state.cam.clone(), fromTgt: state.tgt.clone(), from: Object.fromEntries(KEYS.map(k => [k, state[k]])), to};
}

/* ------------------------------------------------------------------ frame */
let flowOffset = 0, last = performance.now(), clock = 0;
function resize() {
  const w = innerWidth, h = innerHeight, s = Math.min(w / 1600, h / 900);
  const W = 1600 * s, H = 900 * s;
  renderer.setSize(W, H, false);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  document.documentElement.style.setProperty('--scale', s);
  mats.forEach(m => m.resolution.set(W * renderer.getPixelRatio(), H * renderer.getPixelRatio()));
  particles?.setScale(H * renderer.getPixelRatio() * .9);
  heroDots?.setScale(H * renderer.getPixelRatio() * .9);
}
addEventListener('resize', resize); resize();

function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now; clock += dt;
  if (tween) {
    const t = Math.min(1, (now - tween.start) / tween.dur), e = ease(t);
    state.cam.lerpVectors(tween.fromCam, new THREE.Vector3(...tween.to.cam), e);
    state.tgt.lerpVectors(tween.fromTgt, new THREE.Vector3(...tween.to.tgt), e);
    KEYS.forEach(k => state[k] = tween.from[k] + (tween.to[k] - tween.from[k]) * e);
    if (t >= 1) tween = null;
  }
  camera.position.copy(state.cam); camera.lookAt(state.tgt);
  if (camera.fov !== state.fov) {camera.fov = state.fov; camera.updateProjectionMatrix();}
  scene.fog.far = state.fogFar;
  camera.setViewOffset(1600, 900, -state.shift * 1600, -state.shiftY * 900, 1600, 900);
  // glow
  mBox.color.copy(OFF).lerp(ACCENT, state.lit); mBox.linewidth = 2 + state.lit * 1.4;
  mHub.color.copy(OFF).lerp(ACCENT, state.lit * .6); mHub.opacity = state.hub;
  mTunnel.opacity = state.tunnel * (state.clipZ < -60 ? .35 : 1); mStripe.opacity = .3 + state.lit * .7;
  mTruck.opacity = state.trucks; mRoad.opacity = state.trucks * .85;
  mCity.opacity = state.city * .7; mCity.visible = state.city > .01; mHub.visible = state.hub > .01; mVan.opacity = state.vans;
  // containers: flow toward the city (+z), spacing set by density
  flowOffset += dt * state.flow * 6;
  const L = MOUTH - TUNNEL_END, n = Math.round(state.density), sp = L / Math.max(1, n);
  containers.forEach((c, i) => {
    c.visible = i < n;
    if (!c.visible) return;
    const z = TUNNEL_END + ((i * sp + flowOffset) % L);
    c.position.z = i === 0 && state.flow < .5 ? MOUTH - 4 : z;
    c.position.x = -state.ret * 1.05; c.scale.setScalar(1 - state.ret * .28);
    const f = ramp(state.clipZ - c.position.z, 7) * ramp(c.position.z - TUNNEL_END, 14) * ramp(MOUTH - c.position.z, 4);
    c.material.color.copy(mBox.color); c.material.linewidth = mBox.linewidth; c.material.opacity = f;
    c.visible = f > .003;
  });
  mBoxRet.opacity = state.ret;
  retContainers.forEach((c, i) => {
    c.visible = state.ret > .01; c.position.x = state.ret * 1.05; c.scale.setScalar(.72);
    const sp2 = L / retContainers.length;
    c.position.z = MOUTH - ((i * sp2 + sp2 / 2 + flowOffset) % L);
    const f = ramp(state.clipZ - c.position.z, 7) * ramp(c.position.z - TUNNEL_END, 14) * ramp(MOUTH - c.position.z, 4);
    c.material.opacity = state.ret * f;
    c.visible = c.visible && f > .003;
  });
  trucks.forEach(tr => {
    const d = tr.userData, z = ((d.z0 + clock * 4 + 160) % 170) - 140;
    tr.position.set(ROAD_X + d.lane, 0, z); const f = (state.clipZ > 0 ? 1 : ramp(state.clipZ + 12 - z, 10)) * ramp(z + 140, 12) * ramp(30 - z, 10);
    tr.material.opacity = state.trucks * f;
    tr.visible = state.trucks > .01 && (state.truckN > 12 || d.keep) && f > .003;
  });
  // vans shuttle between the hub and city blocks
  vans.forEach(v => {
    const u = (Math.sin((clock * .25 + v.userData.phase) * Math.PI * 2) + 1) / 2;
    v.position.lerpVectors(HUB, v.userData.to, u); v.position.y = 0;
    v.lookAt(v.userData.to.x, 0, v.userData.to.z);
    v.visible = state.vans > .01;
  });
  particles.update(clock, Math.pow(state.dots, 2.5));
  hero.rotation.y = .5 + clock * .22; hero.visible = state.hero > .01; hero.updateMatrixWorld();
  const k = heroDots.update(state.hero, hero.matrixWorld);
  mHero.opacity = state.hero * Math.min(1, Math.max(0, (k - .62) / .3));
  renderer.render(scene, camera);
  if (!STILL) requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ dot-matrix reveals (playbook 23) */
function makeReveal(canvas, src, {step = 9, tint = [54, 211, 153], dur = 1.9, keepDots = false} = {}) {
  const img = new Image(); img.src = src;
  let samples = null, start = null, raf = 0;
  const ready = img.decode().then(() => {
    const W = canvas.width, H = canvas.height, off = document.createElement('canvas');
    off.width = W; off.height = H; const o = off.getContext('2d'); o.drawImage(img, 0, 0, W, H);
    const d = o.getImageData(0, 0, W, H).data; samples = [];
    for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) {
      const i = (Math.floor(y) * W + Math.floor(x)) * 4, r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3] / 255;
      const lum = (r * .3 + g * .59 + b * .11) / 255, sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      const w = keepDots ? lum * a : Math.min(1, .18 + Math.max(1 - lum, sat * 1.5));
      if (keepDots && w < .2) continue;
      samples.push({x, y, w, c: [r, g, b], k: Math.hypot(x - W / 2, y - H / 2) / W, j: Math.random()});
    }
  });
  function draw(t) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H); if (!samples) return;
    const s = t / dur, grow = Math.min(1, Math.max(0, (s - .05) / .55)), fade = keepDots ? Math.min(1, Math.max(0, (s - .85) / .3)) : Math.min(1, Math.max(0, (s - .58) / .37));
    if (fade < 1) {
      ctx.globalAlpha = 1 - fade;
      for (const p of samples) {
        const a = Math.min(1, Math.max(0, s * 2.6 - p.k * 2.2 - p.j * .25)); if (!a) continue;
        const e = ease(grow), m = keepDots ? 0 : e * .75;
        const r = keepDots ? step * .42 * (.35 + .65 * e) * a : (.7 + p.w * 3) * (.4 + .6 * e) * a;
        ctx.fillStyle = `rgba(${tint[0] + (p.c[0] - tint[0]) * m | 0},${tint[1] + (p.c[1] - tint[1]) * m | 0},${tint[2] + (p.c[2] - tint[2]) * m | 0},${keepDots ? .35 + .65 * e : .3 + .7 * p.w})`;
        if (keepDots) {const q = r * 1.6; ctx.fillRect(p.x - q / 2, p.y - q / 2, q, q);} else {ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill();}
      }
    }
    if (fade > 0) {ctx.globalAlpha = fade; ctx.drawImage(img, 0, 0, W, H);}
    ctx.globalAlpha = 1;
  }
  return {
    play() {
      cancelAnimationFrame(raf);
      ready.then(() => {
        if (STILL || REDUCED) {draw(dur * 2); return;}
        start = null;
        const loop = now => {if (start === null) start = now; const t = (now - start) / 1000; draw(t); if (t < dur * 1.25) raf = requestAnimationFrame(loop);};
        raf = requestAnimationFrame(loop);
      });
    },
    clear() {cancelAnimationFrame(raf); canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);}
  };
}
const reveals = {};
document.querySelectorAll('canvas[data-reveal]').forEach(c => {
  const kind = c.dataset.reveal;
  reveals[kind] = makeReveal(c, document.getElementById(kind + '-src').src, kind === 'qr' ? {step: 10, keepDots: true, tint: [233, 245, 238], dur: 1.4} : {});
});

/* ------------------------------------------------------------------ break-even card (slide 5) */
const curve = d => 29.06 + 1.25 + 45.70 * 6667 / d;
function buildCurve() {
  const svg = document.getElementById('be-curve'); if (!svg) return;
  const W = 520, H = 250, m = {l: 8, r: 8, t: 14, b: 26};
  const xs = d => m.l + Math.log(d / 3000) / Math.log(12) * (W - m.l - m.r), ys = y => m.t + (1 - Math.min(150, y) / 150) * (H - m.t - m.b);
  let p = ''; for (let i = 0; i <= 80; i++) {const d = 3000 * Math.pow(12, i / 80); p += (i ? 'L' : 'M') + xs(d).toFixed(1) + ' ' + ys(curve(d)).toFixed(1);}
  svg.innerHTML = `<line x1="${m.l}" x2="${W - m.r}" y1="${ys(44.03)}" y2="${ys(44.03)}" class="truck"/>
    <text x="${W - m.r}" y="${ys(44.03) - 8}" text-anchor="end" class="tl">TRUCK 44.03</text>
    <path d="${p}" class="hub" pathLength="1"/>
    <line x1="${xs(22195)}" x2="${xs(22195)}" y1="${m.t}" y2="${H - m.b}" class="be"/>
    <circle cx="${xs(22195)}" cy="${ys(44.03)}" r="7" class="dot"/>
    <text x="${xs(3000)}" y="${H - 6}" class="ax">3k</text><text x="${xs(6667)}" y="${H - 6}" class="ax" text-anchor="middle">6.7k</text><text x="${xs(22195)}" y="${H - 6}" class="ax" text-anchor="middle">22k</text><text x="${W - m.r}" y="${H - 6}" class="ax" text-anchor="end">36k</text>`;
}
buildCurve();
function runCounter() {
  const vol = document.getElementById('be-vol'), price = document.getElementById('be-price');
  if (!vol) return;
  const t0 = performance.now(), dur = STILL || REDUCED ? 0 : 1500;
  const step = now => {
    const t = dur ? Math.min(1, (now - t0 - 350) / dur) : 1, e = ease(Math.max(0, t));
    const d = 6667 * Math.pow(22195 / 6667, e);
    vol.textContent = Math.round(d).toLocaleString('de-CH');
    price.textContent = e >= 1 ? '44.03' : curve(d).toFixed(2);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ------------------------------------------------------------------ runtime */
function go(n, opts = {}) {
  n = Math.max(0, Math.min(slides.length - 1, n));
  const jump = Math.abs(n - current) > 1 || opts.back;
  slides[current].classList.remove('active', 'in');
  const prev = current; current = n;
  const s = slides[n];
  s.classList.add('active');
  requestAnimationFrame(() => requestAnimationFrame(() => s.classList.add('in')));
  goTrack(n, jump && !opts.first);
  particles.setShape(TRACKS[n].shape, !STILL && !REDUCED && !opts.first && !jump);
  if (n === 0) heroDots.play(STILL || REDUCED);
  Object.values(reveals).forEach(r => r.clear());
  s.querySelectorAll('canvas[data-reveal]').forEach(c => setTimeout(() => reveals[c.dataset.reveal].play(), STILL ? 0 : 250));
  if (s.dataset.counter !== undefined) runCounter();
  document.body.dataset.slide = n + 1;
  document.getElementById('progress').style.setProperty('--w', (n / (slides.length - 1) * 100) + '%');
  if (location.hash !== '#/' + (n + 1)) history.replaceState(null, '', location.pathname + location.search + '#/' + (n + 1));
  channel?.postMessage({slide: n});
  if (STILL) requestAnimationFrame(frame);
}
addEventListener('keydown', e => {
  if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) {e.preventDefault(); go(current + 1);}
  else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) {e.preventDefault(); go(current - 1, {back: true});}
  else if (e.key === 'Home') go(0); else if (e.key === 'End') go(slides.length - 1);
  else if (e.key === 'f' || e.key === 'F') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  else if (e.key === 's' || e.key === 'S') window.open(location.pathname + '?presenter=1#/' + (current + 1), 'nothing-presenter', 'width=900,height=640');
  else if ((e.key === 'r' || e.key === 'R')) go(current);
  else if (e.key === 'Escape' && !document.fullscreenElement && location.pathname.startsWith('/pitch')) location.href = '/';
});
let touchX = null;
addEventListener('touchstart', e => touchX = e.touches[0].clientX, {passive: true});
addEventListener('touchend', e => {if (touchX === null) return; const dx = e.changedTouches[0].clientX - touchX; if (Math.abs(dx) > 40) go(current + (dx < 0 ? 1 : -1), {back: dx > 0}); touchX = null;});
document.getElementById('deck').addEventListener('click', e => {if (e.target.closest('a')) return; go(current + 1);});
channel && (channel.onmessage = e => {if (typeof e.data.go === 'number') go(e.data.go, {back: e.data.go < current});});
addEventListener('hashchange', () => {const n = parseInt((location.hash.match(/\d+/) || [1])[0]) - 1; if (n !== current) go(n);});
if (STILL) document.body.classList.add('still');
const first = parseInt((location.hash.match(/\d+/) || [1])[0]) - 1;
current = first; go(first, {first: true});
goTrack(first, false);
const t = TRACKS[first]; state.cam.set(...t.cam); state.tgt.set(...t.tgt); KEYS.forEach(k => state[k] = t[k]); tween = null;
requestAnimationFrame(frame);
