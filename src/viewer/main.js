// Zürich city viewer: the app's 3D Zürich with Cities: Skylines-style camera controls
// and an X-ray mode that shows the freight tunnel underground.
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {loadMapFile, makeTerrain, project} from '../scene-terrain.js';

const GREEN = '#36D399', BLUE = '#7fb6ff';
// Tunnel route (approximate): enters from the Limmattal in the west and runs along the
// rail corridor to a hub under Hauptbahnhof / Europaallee, as in «Stadtraum HB 2050».
const ROUTE = [
  [8.371, 47.4085], [8.401, 47.4040], [8.425, 47.4010], [8.447, 47.3980], [8.468, 47.3945],
  [8.4875, 47.3912], [8.503, 47.3880], [8.517, 47.3850], [8.527, 47.3812], [8.5345, 47.3772],
];
const HUB = {name: 'Europaallee · Hauptbahnhof', lon: 8.5345, lat: 47.3772};
const DEPTH = 34;            // metres below ground (scene units are metres, vertically ×0.84)

const stage = document.getElementById('stage');
const renderer = new T.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
stage.append(renderer.domElement);
const scene = new T.Scene();
scene.background = new T.Color('#0b1118');
scene.fog = new T.FogExp2('#0e1a24', .000045);
const camera = new T.PerspectiveCamera(40, 1, 3, 100000);

const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, {enableDamping: true, dampingFactor: .1, screenSpacePanning: false, maxPolarAngle: Math.PI * .47,
  minPolarAngle: .05, minDistance: 60, maxDistance: 26000, rotateSpeed: .55, zoomSpeed: .9, panSpeed: 1});
// Cities: Skylines feel: left-drag moves the map, right-drag rotates the view.
controls.mouseButtons = {LEFT: T.MOUSE.PAN, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.ROTATE};
controls.touches = {ONE: T.TOUCH.PAN, TWO: T.TOUCH.DOLLY_ROTATE};

const [map, structures] = await Promise.all([loadMapFile('map-city.json.gz'), loadMapFile('map-structures.json.gz').catch(() => null)]);
const terrain = makeTerrain(map, structures);
scene.add(terrain.group);
const point = (lon, lat, above = 0) => {const [x, z] = project(lon, lat); return new T.Vector3(x, terrain.height(x, z) + above, z);};

// ---------- tunnel (underground) ----------
const tunnel = new T.Group(); scene.add(tunnel);
const pts = ROUTE.map(([lon, lat]) => {const p = point(lon, lat); p.y -= DEPTH; return p;});
const curve = new T.CatmullRomCurve3(pts, false, 'centripetal');
const tube = new T.Mesh(new T.TubeGeometry(curve, 600, 9, 16, false),
  new T.MeshBasicMaterial({color: BLUE, transparent: true, opacity: .35, depthWrite: false, fog: false}));
const core = new T.Mesh(new T.TubeGeometry(curve, 600, 2.2, 8, false), new T.MeshBasicMaterial({color: BLUE, fog: false}));
tunnel.add(tube, core);
// Rings every ~150 m read as a tunnel lining from a distance.
const ringGeo = new T.TorusGeometry(10, .9, 6, 24), ringMat = new T.MeshBasicMaterial({color: '#bcd8ff', transparent: true, opacity: .5, fog: false});
const len = curve.getLength();
for (let d = 0; d < len; d += 150) {
  const t = d / len, r = new T.Mesh(ringGeo, ringMat); r.position.copy(curve.getPointAt(t));
  r.lookAt(curve.getPointAt(Math.min(1, t + .001))); tunnel.add(r);
}
// Containers: one every ~120 m flowing toward the hub (the case's one-every-2-seconds line, compressed).
const COUNT = Math.floor(len / 120);
const boxes = new T.InstancedMesh(new T.BoxGeometry(10, 9, 13), new T.MeshBasicMaterial({color: GREEN, fog: false}), COUNT);
tunnel.add(boxes);
// Hub cavern under Europaallee and a shaft to the surface.
const hubP = point(HUB.lon, HUB.lat);
const cavern = new T.Mesh(new T.BoxGeometry(220, 26, 90), new T.MeshBasicMaterial({color: GREEN, transparent: true, opacity: .3, depthWrite: false, fog: false}));
cavern.position.set(hubP.x, hubP.y - DEPTH, hubP.z); cavern.rotation.y = Math.atan2(pts.at(-1).x - pts.at(-2).x, pts.at(-1).z - pts.at(-2).z) + Math.PI / 2;
const cavernEdges = new T.LineSegments(new T.EdgesGeometry(cavern.geometry), new T.LineBasicMaterial({color: GREEN, fog: false}));
cavernEdges.position.copy(cavern.position); cavernEdges.rotation.copy(cavern.rotation);
const shaft = new T.Mesh(new T.CylinderGeometry(12, 12, DEPTH + 30, 16, 1, true), new T.MeshBasicMaterial({color: GREEN, transparent: true, opacity: .45, depthWrite: false, side: T.DoubleSide, fog: false}));
shaft.position.set(hubP.x, hubP.y - DEPTH / 2 + 15, hubP.z);
tunnel.add(cavern, cavernEdges, shaft);
// Hub marker above ground (always visible).
const beacon = new T.Mesh(new T.CylinderGeometry(6, 18, 420, 16, 1, true), new T.MeshBasicMaterial({color: GREEN, transparent: true, opacity: .25, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false}));
beacon.position.set(hubP.x, hubP.y + 210, hubP.z); scene.add(beacon);

// ---------- labels ----------
function label(html, cls, pos) {
  const el = document.createElement('div'); el.className = 'label ' + cls; el.innerHTML = html; document.body.append(el);
  return {el, pos};
}
const labels = [
  label('<small>HUB 2050</small>' + HUB.name, 'hub', hubP.clone().setY(hubP.y + 440)),
  label('<small>TUNNEL</small>from the Limmattal', 'tunnel', pts[1].clone().setY(pts[1].y + DEPTH + 160)),
];
labels[1].xrayOnly = true;
const v = new T.Vector3();
function placeLabels() {
  const w = innerWidth, h = innerHeight;
  for (const l of labels) {
    v.copy(l.pos).project(camera);
    const show = (!l.xrayOnly || xray) && v.z > 0 && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
    l.el.style.display = show ? 'block' : 'none';
    if (show) l.el.style.transform = `translate(${((v.x + 1) * w / 2).toFixed(1)}px,${((1 - v.y) * h / 2).toFixed(1)}px) translate(-50%,-100%)`;
  }
}

// ---------- X-ray ----------
let xray = false;
const surface = [];
terrain.group.traverse(o => {if (o.material) surface.push({o, opacity: o.material.opacity ?? 1, transparent: !!o.material.transparent, depthWrite: o.material.depthWrite});});
function setXray(on) {
  xray = on;
  document.querySelector('.xray').setAttribute('aria-pressed', String(on));
  for (const s of surface) {
    const m = s.o.material, isBuilding = terrain.buildings.children.includes(s.o);
    m.transparent = on || s.transparent; m.opacity = on ? (isBuilding ? .07 : .16) * (s.opacity || 1) : s.opacity; m.depthWrite = on ? false : s.depthWrite; m.needsUpdate = true;
  }
  tunnel.visible = true;
  tube.material.opacity = on ? .55 : .35;
  // Normal view keeps the tunnel hidden under the ground; x-ray draws it on top.
  for (const o of [tube, core, cavern, shaft, boxes]) {o.material.depthTest = !on; o.renderOrder = on ? 10 : 0; o.material.needsUpdate = true;}
}
document.querySelector('.xray').onclick = () => setXray(!xray);

// ---------- camera: keys and buttons ----------
const HOME = {target: hubP.clone(), offset: new T.Vector3(-2600, 2300, 3400)};
function home() {controls.target.copy(HOME.target); camera.position.copy(HOME.target).add(HOME.offset); controls.update();}
home();
const keys = new Set();
addEventListener('keydown', e => {
  if (e.target.closest?.('input,select,textarea')) return;
  const k = e.key.toLowerCase();
  if (k === 'x') {setXray(!xray); return;}
  if (k === 'h') {home(); return;}
  keys.add(k);
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
function orbit(angle) {
  const off = camera.position.clone().sub(controls.target).applyAxisAngle(new T.Vector3(0, 1, 0), angle);
  camera.position.copy(controls.target).add(off);
}
function zoom(f) {
  const off = camera.position.clone().sub(controls.target);
  const d = Math.min(controls.maxDistance, Math.max(controls.minDistance, off.length() * f));
  camera.position.copy(controls.target).add(off.setLength(d));
}
const hold = {};
document.querySelectorAll('.tools button').forEach(b => {
  const act = b.dataset.act;
  if (act === 'home') {b.onclick = home; return;}
  const start = e => {e.preventDefault(); hold[act] = true;}, stop = () => {hold[act] = false;};
  b.addEventListener('pointerdown', start); b.addEventListener('pointerup', stop); b.addEventListener('pointerleave', stop);
});
const fwd = new T.Vector3(), right = new T.Vector3();
function moveByKeys(dt) {
  const dist = camera.position.distanceTo(controls.target), speed = dist * 1.1 * dt;
  camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize(); right.crossVectors(fwd, new T.Vector3(0, 1, 0));
  const step = new T.Vector3();
  if (keys.has('w') || keys.has('arrowup')) step.add(fwd);
  if (keys.has('s') || keys.has('arrowdown')) step.sub(fwd);
  if (keys.has('d') || keys.has('arrowright')) step.add(right);
  if (keys.has('a') || keys.has('arrowleft')) step.sub(right);
  if (step.lengthSq()) {step.setLength(speed); camera.position.add(step); controls.target.add(step);}
  if (keys.has('q') || hold.left) orbit(1.4 * dt);
  if (keys.has('e') || hold.right) orbit(-1.4 * dt);
  if (keys.has('r') || hold.zin) zoom(Math.pow(.35, dt));
  if (keys.has('f') || hold.zout) zoom(Math.pow(1 / .35, dt));
}

// ---------- loop ----------
function resize() {renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();}
addEventListener('resize', resize); resize();
const m4 = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 0, 1);
let last = performance.now();
renderer.setAnimationLoop(now => {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  moveByKeys(dt); controls.update();
  // Containers stream toward the hub.
  const shift = (now / 1000) * 30 / len;
  for (let i = 0; i < COUNT; i++) {
    const t = (i / COUNT + shift) % 1, p = curve.getPointAt(t), tan = curve.getTangentAt(t);
    q.setFromUnitVectors(up, tan); m4.compose(p, q, new T.Vector3(1, 1, 1)); boxes.setMatrixAt(i, m4);
  }
  boxes.instanceMatrix.needsUpdate = true;
  beacon.material.opacity = .18 + .1 * Math.sin(now / 500);
  renderer.render(scene, camera); placeLabels();
});
window.__viewer = {camera, controls};
document.getElementById("loading").style.opacity = 0;
setTimeout(() => document.getElementById('loading').remove(), 500);
