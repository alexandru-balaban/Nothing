// Zürich city viewer: the app's 3D Zürich with Cities: Skylines-style controls and a small
// simulation. "Today" sends trucks into the city along real streets; "With tunnel" shows trains
// arriving on today's rail at Vorbahnhof, the 3 km tunnel to Europaallee, then the many small
// van routes from both ends out to every store.
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {insidePolygon} from '../geometry.js';
import {loadMapFile, makeTerrain, project} from '../scene-terrain.js';
import {createCalculator} from './calculator.js';
import {createCoverage} from './coverage.js';
import {createBuildingFreight} from '../freight/view.js';

const GREEN = '#da291c', BLUE = '#7fb6ff', RED = '#ff9f1c', ORANGE = '#ffc061';   // GREEN = brand accent (now red); RED/ORANGE = traffic, now amber
// Approximate positions. Two hubs at the two ends of the tunnel; vans leave from both.
const HUBS = [
  {id: 'vb', name: 'Vorbahnhof', tag: 'RAIL HUB', lon: 8.5000, lat: 47.3885},
  {id: 'ea', name: 'Europaallee', tag: 'CITY HUB', lon: 8.5330, lat: 47.3768},
];
// Trains bring the pallets on today's rail line from the Limmattal to Vorbahnhof.
const RAIL_IN = [[8.371, 47.4085], [8.401, 47.4040], [8.425, 47.4010], [8.447, 47.3980], [8.468, 47.3945], [8.4875, 47.3912], [8.5000, 47.3885]];
// The tunnel: about 3 km along the track field, Vorbahnhof → Europaallee.
const MAIN = [[8.5000, 47.3885], [8.5075, 47.3872], [8.5175, 47.3855], [8.5265, 47.3812], [8.5330, 47.3768]];
const TRUCK_ENTRY = [8.385, 47.4055];     // where trucks from the consolidation hub reach the map
const DEPTH = 34, TRUCKS_TODAY = 40;

// ---------- renderer, camera, controls ----------
const stage = document.getElementById('stage');
const renderer = new T.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
let pixelRatio = Math.min(1.5, devicePixelRatio);   // full retina is too heavy with bloom; adapts below
renderer.setPixelRatio(pixelRatio);
stage.append(renderer.domElement);
const scene = new T.Scene();
scene.background = new T.Color('#0e1a24');
scene.fog = new T.FogExp2('#0e1a24', .000022);
const camera = new T.PerspectiveCamera(40, 1, 3, 260000);
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, {enableDamping: true, dampingFactor: .1, screenSpacePanning: false, maxPolarAngle: Math.PI * .47,
  minPolarAngle: .05, minDistance: 60, maxDistance: 40000, rotateSpeed: .55, zoomSpeed: .9});
controls.mouseButtons = {LEFT: T.MOUSE.PAN, MIDDLE: T.MOUSE.ROTATE, RIGHT: T.MOUSE.ROTATE};
controls.touches = {ONE: T.TOUCH.PAN, TWO: T.TOUCH.DOLLY_ROTATE};

const getJSON = f => fetch('/data/' + f).then(r => r.json());
const [map, structures, congestion, storeData] = await Promise.all([
  loadMapFile('map-city.json.gz'), loadMapFile('map-structures.json.gz').catch(() => null), getJSON('congestion.json'), getJSON('stores.json')]);
const demandContext = await getJSON('demand-context.json').catch(() => ({pois: []}));
// Cities: Skylines-style colours. Made up for the look: they do not show real building use.
const PALETTE = {
  tall: {roof: '#8fb8e8', wall: '#4a6f9c'},                       // towers: office blue
  low: [{roof: '#9fd6a4', wall: '#4f7d5a'}, {roof: '#e8c48a', wall: '#8a6a3e'}, {roof: '#e89a86', wall: '#8a4d42'},
    {roof: '#b8a6e0', wall: '#5f5288'}, {roof: '#86d4cf', wall: '#3f7672'}, {roof: '#d9d3c4', wall: '#77705f'}],
};
const terrain = makeTerrain(map, structures, {palette: PALETTE, towers: .07, windowRange: 1800, windowLit: .72, windowGlow: '#ffd27a'});
scene.add(terrain.group);
const {x: EX, z: EZ, step: ES, nx: ENX, nz: ENZ} = map.elevation;
const inMap = (x, z) => x > EX && x < EX + (ENX - 1) * ES && z > EZ && z < EZ + (ENZ - 1) * ES;
const ground = (x, z, up = 0) => new T.Vector3(x, terrain.height(x, z) + up, z);
const point = (lon, lat, up = 0) => {const [x, z] = project(lon, lat); return ground(x, z, up);};

const lineMats = [];
function thickLines(positions, color, width, opts = {}) {
  const g = new LineSegmentsGeometry(); g.setPositions(positions);
  const m = new LineMaterial({color, linewidth: width, transparent: true, opacity: opts.opacity ?? 1, depthTest: opts.depthTest ?? true, depthWrite: false, fog: false});
  lineMats.push(m);
  const l = new LineSegments2(g, m); l.renderOrder = opts.order ?? 5; return l;
}

// ---------- street graph (for truck and van routes along real roads) ----------
const WEIGHT = {motorway: .55, trunk: .6, primary: .75, secondary: .85, tertiary: .95, minor: 1.15};
const nodeId = new Map(), nodeXZ = [], adj = [];
const node = (x, z) => {const k = x + ',' + z; let i = nodeId.get(k); if (i === undefined) {i = nodeXZ.length; nodeId.set(k, i); nodeXZ.push([x, z]); adj.push([]);} return i;};
for (const [kind, path] of map.roads) {
  const w = WEIGHT[kind]; if (!w) continue;
  for (let i = 1; i < path.length; i++) {
    const a = node(...path[i - 1]), b = node(...path[i]);
    const len = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) * w;
    adj[a].push(b, len); adj[b].push(a, len);
  }
}
function nearestNode(x, z, ok) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < nodeXZ.length; i++) {if (ok && !ok(i)) continue; const d = (nodeXZ[i][0] - x) ** 2 + (nodeXZ[i][1] - z) ** 2; if (d < bd) {bd = d; best = i;}}
  return best;
}
function dijkstra(src) {
  const n = nodeXZ.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
  const heap = [[0, src]]; dist[src] = 0;
  const push = it => {heap.push(it); let i = heap.length - 1; while (i) {const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;}};
  const pop = () => {const top = heap[0], last = heap.pop(); if (heap.length) {heap[0] = last; let i = 0; for (;;) {const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;}} return top;};
  while (heap.length) {
    const [d, u] = pop(); if (d > dist[u]) continue;
    const e = adj[u];
    for (let k = 0; k < e.length; k += 2) {const v = e[k], nd = d + e[k + 1]; if (nd < dist[v]) {dist[v] = nd; prev[v] = u; push([nd, v]);}}
  }
  return {dist, prev};
}
function pathTo(tree, target, up) {
  const out = []; for (let v = target; v !== -1; v = tree.prev[v]) out.push(ground(nodeXZ[v][0], nodeXZ[v][1], up));
  return out.reverse();
}
// Measure a polyline once so movers can sample it by distance.
function measured(pts) {
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return {pts, cum, len: cum.at(-1) || 0};
}
function at(path, d, out = new T.Vector3()) {
  const {pts, cum, len} = path; d = Math.max(0, Math.min(len, d));
  let lo = 1, hi = cum.length - 1; while (lo < hi) {const m = (lo + hi) >> 1; if (cum[m] < d) lo = m + 1; else hi = m;}
  const a = pts[lo - 1], b = pts[lo] || a, t = (d - cum[lo - 1]) / ((cum[lo] - cum[lo - 1]) || 1);
  return out.lerpVectors(a, b, t);
}
const segPositions = (pts) => {const p = []; for (let i = 1; i < pts.length; i++) p.push(pts[i - 1].x, pts[i - 1].y, pts[i - 1].z, pts[i].x, pts[i].y, pts[i].z); return p;};

// Stores inside the map.
const stores = (Array.isArray(storeData) ? storeData : storeData.stores)
  .map(s => {const [x, z] = project(+s.lon, +s.lat); return {...s, x, z};}).filter(s => inMap(s.x, s.z));
const hbPoint = (() => {const [x, z] = project(8.5403, 47.3779); return nearestNode(x, z);})();
const mainNet = dijkstra(hbPoint).dist, connected = i => Number.isFinite(mainNet[i]);
for (const s of stores) s.node = nearestNode(s.x, s.z, connected);

// ---------- a livelier city: trees in woods and parks, everyday traffic ----------
// Decoration only: tree positions are random points inside mapped woods and parks.
let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const treeSpots = [];
for (const [kind, ring] of map.green) {
  const per = kind === 'wood' ? 900 : kind === 'grass' ? 2600 : 0; if (!per || ring.length < 3) continue;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of ring) {x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);}
  const tries = Math.min(400, Math.round((x1 - x0) * (z1 - z0) / per));
  for (let i = 0; i < tries && treeSpots.length < 45000; i++) {
    const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0);
    if (inMap(x, z) && insidePolygon(x, z, ring)) treeSpots.push([x, z, kind === 'wood']);
  }
}
const treeGeo = new T.IcosahedronGeometry(1, 0); treeGeo.translate(0, 1, 0);
const trees = new T.InstancedMesh(treeGeo, new T.MeshBasicMaterial({vertexColors: false}), treeSpots.length);
{
  const shades = ['#2f7d4f', '#3c9a5c', '#2a6b48', '#4daa63', '#5a9e48'].map(c => new T.Color(c));
  const m = new T.Matrix4(), sc = new T.Vector3(), pos = new T.Vector3(), rot = new T.Quaternion();
  treeSpots.forEach(([x, z, wood], i) => {
    const r = (wood ? 7 : 5) + rand() * 5;
    sc.set(r, r * (1.3 + rand() * .6), r); pos.set(x, terrain.height(x, z) - 1, z);
    rot.setFromAxisAngle(new T.Vector3(0, 1, 0), rand() * 6.28);
    trees.setMatrixAt(i, m.compose(pos, rot, sc));
    trees.setColorAt(i, shades[Math.floor(rand() * shades.length)].clone().multiplyScalar(.75 + rand() * .4));
  });
}
terrain.group.add(trees);

// ---------- made-up countryside around the real map, so zooming out never shows a void ----------
// Everything outside the mapped area (hills, fields, forests, villages, roads) is invented scenery.
const X0 = EX, X1 = EX + (ENX - 1) * ES, Z0 = EZ, Z1 = EZ + (ENZ - 1) * ES;
const CX = (X0 + X1) / 2, CZ = (Z0 + Z1) / 2, OUT = 90000;
const hash2 = (x, z) => {const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return v - Math.floor(v);};
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi, u = xf * xf * (3 - 2 * xf), w = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
}
const fbm = (x, z) => vnoise(x / 9000, z / 9000) * .6 + vnoise(x / 3500 + 7, z / 3500) * .28 + vnoise(x / 1200 + 3, z / 1200 - 5) * .12;
const edgeDist = (x, z) => Math.hypot(Math.max(X0 - x, 0, x - X1), Math.max(Z0 - z, 0, z - Z1));
let edgeMean = 0; {let k = 0; for (let i = 0; i <= 20; i++) for (const [x, z] of [[X0 + (X1 - X0) * i / 20, Z0], [X0 + (X1 - X0) * i / 20, Z1], [X0, Z0 + (Z1 - Z0) * i / 20], [X1, Z0 + (Z1 - Z0) * i / 20]]) {edgeMean += terrain.height(x, z); k++;} edgeMean /= k;}
function fillerHeight(x, z) {
  const d = edgeDist(x, z);
  if (d <= 0) return terrain.height(x, z) - 40;          // under the real map
  const edge = terrain.height(Math.min(X1, Math.max(X0, x)), Math.min(Z1, Math.max(Z0, z)));
  const t = Math.min(1, d / 5000), t2 = t * t * (3 - 2 * t);
  const hills = edgeMean - 40 + fbm(x, z) * 520 * (.4 + .6 * Math.min(1, d / 20000));
  return edge * (1 - t2) + hills * t2 - 1.5;
}
// Painted in the real map's own colours (ground, fields, woods, roads) so the edge doesn't show.
const forests = [];   // [x, z, r] patches, shared by the texture and the trees
for (let i = 0; forests.length < 2600 && i < 20000; i++) {
  const x = CX + (rand() * 2 - 1) * OUT, z = CZ + (rand() * 2 - 1) * OUT;
  if (edgeDist(x, z) < 300 || vnoise(x / 2600 + 11, z / 2600 - 4) < .52) continue;
  const n = 3 + Math.floor(rand() * 6), r0 = 150 + rand() * 450;
  for (let k = 0; k < n; k++) forests.push([x + (rand() - .5) * r0 * 2.2, z + (rand() - .5) * r0 * 2.2, r0 * (.5 + rand() * .7)]);
}
const TEX = 4096, toPx = (x, z) => [(x - CX + OUT) / (2 * OUT) * TEX, (z - CZ + OUT) / (2 * OUT) * TEX];
const canvas = document.createElement('canvas'); canvas.width = canvas.height = TEX;
const ctx2 = canvas.getContext('2d');
ctx2.fillStyle = '#192c37'; ctx2.fillRect(0, 0, TEX, TEX);
{ // field parcels in strips of similar direction, like the Swiss plateau
  const fieldCols = ['#22363a', '#1f3337', '#213538', '#24383a', '#1c3036'];
  for (let i = 0; i < 70000; i++) {
    const x = CX + (rand() * 2 - 1) * OUT, z = CZ + (rand() * 2 - 1) * OUT;
    if (edgeDist(x, z) < 50) continue;
    const [px, pz] = toPx(x, z), ang = vnoise(x / 6000, z / 6000) * 3.1, w = 8 + rand() * 16, h = 5 + rand() * 9;
    ctx2.save(); ctx2.translate(px, pz); ctx2.rotate(ang); ctx2.fillStyle = fieldCols[Math.floor(rand() * fieldCols.length)];
    ctx2.fillRect(-w / 2, -h / 2, w, h); ctx2.restore();
  }
  ctx2.fillStyle = '#162d32';
  for (const [x, z, r] of forests) {const [px, pz] = toPx(x, z); ctx2.beginPath(); ctx2.arc(px, pz, r / (2 * OUT) * TEX, 0, 6.29); ctx2.fill();}
  // the real map rectangle stays plain ground underneath
  const [ax, az] = toPx(X0, Z0), [bx, bz] = toPx(X1, Z1); ctx2.fillStyle = '#192c37'; ctx2.fillRect(ax, az, bx - ax, bz - az);
}
const landTex = new T.CanvasTexture(canvas); landTex.colorSpace = T.SRGBColorSpace; landTex.anisotropy = 8;
{
  const N = 360, g = new T.PlaneGeometry(OUT * 2, OUT * 2, N, N); g.rotateX(-Math.PI / 2); g.translate(CX, 0, CZ);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), y = fillerHeight(x, z); pos.setY(i, y);
    const slope = Math.min(.33, Math.max(-.23, (fillerHeight(x - 60, z - 30) - y) / 80));   // same hill shading as the real terrain
    const k = 1 + slope + Math.min(.12, Math.max(0, y / 2500)); col.set([k, k, k], i * 3);
  }
  g.setAttribute('color', new T.BufferAttribute(col, 3));
  const land = new T.Mesh(g, new T.MeshBasicMaterial({map: landTex, vertexColors: true})); land.renderOrder = -1; scene.add(land);
}
// Villages and forests on the invented land.
const villages = [];
for (let i = 0; villages.length < 70 && i < 2000; i++) {
  const x = CX + (rand() * 2 - 1) * OUT * .8, z = CZ + (rand() * 2 - 1) * OUT * .8;
  if (edgeDist(x, z) < 1200 || vnoise(x / 2600 + 11, z / 2600 - 4) > .5) continue;
  villages.push({x, z, r: 250 + rand() * (villages.length < 8 ? 1400 : 600)});
}
{
  const spots = [];
  for (const v of villages) {
    const n = Math.round(v.r * v.r / 9000);
    for (let i = 0; i < n; i++) {const a = rand() * 6.28, r = Math.sqrt(rand()) * v.r; spots.push([v.x + Math.cos(a) * r, v.z + Math.sin(a) * r, v.r > 900]);}
  }
  const houses = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1).translate(0, .5, 0), new T.MeshBasicMaterial(), spots.length);
  const m = new T.Matrix4(), pos = new T.Vector3(), sc = new T.Vector3(), rot = new T.Quaternion(), Yax = new T.Vector3(0, 1, 0);
  const cols = [...PALETTE.low.map(p => p.roof), PALETTE.tall.roof].map(c => new T.Color(c));
  spots.forEach(([x, z, town], i) => {
    const big = town && rand() < .15, w = 12 + rand() * (big ? 30 : 14);
    sc.set(w, (big ? 24 + rand() * 50 : 7 + rand() * 12) * 1.95, w * (.7 + rand() * .8)); pos.set(x, fillerHeight(x, z) - 2, z);
    houses.setMatrixAt(i, m.compose(pos, rot.setFromAxisAngle(Yax, rand() * 3.14), sc));
    houses.setColorAt(i, cols[Math.floor(rand() * cols.length)].clone().multiplyScalar(.7 + rand() * .3));
  });
  scene.add(houses);
  const woods = [];
  for (const [x, z, r] of forests) {
    const n = Math.min(40, Math.round(r * r / 9000));
    for (let k = 0; k < n && woods.length < 70000; k++) {const a2 = rand() * 6.28, rr = Math.sqrt(rand()) * r; const wx = x + Math.cos(a2) * rr, wz = z + Math.sin(a2) * rr; if (edgeDist(wx, wz) > 100) woods.push([wx, wz]);}
  }
  const wood = new T.InstancedMesh(treeGeo, new T.MeshBasicMaterial(), woods.length);
  const shades = ['#2a6b48', '#2f7d4f', '#24603f', '#3a8a53'].map(c => new T.Color(c));
  woods.forEach(([x, z], i) => {const r = 9 + rand() * 7; sc.set(r, r * 1.5, r); pos.set(x, fillerHeight(x, z) - 2, z);
    wood.setMatrixAt(i, m.compose(pos, rot.identity(), sc)); wood.setColorAt(i, shades[Math.floor(rand() * shades.length)]);});
  scene.add(wood);
  // Country roads: each village to its nearest neighbour and the bigger towns towards the city.
  const rp = [], seg = (a, b) => {const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 300); for (let k = 0; k < n; k++) {
    const p0 = [a.x + (b.x - a.x) * k / n, a.z + (b.z - a.z) * k / n], p1 = [a.x + (b.x - a.x) * (k + 1) / n, a.z + (b.z - a.z) * (k + 1) / n];
    if (edgeDist(...p0) < 50 || edgeDist(...p1) < 50) continue;
    rp.push(p0[0], fillerHeight(...p0) + 3, p0[1], p1[0], fillerHeight(...p1) + 3, p1[1]);}};
  for (const v of villages) {
    let best = null, bd = Infinity; for (const o of villages) {const d = Math.hypot(o.x - v.x, o.z - v.z); if (o !== v && d < bd) {bd = d; best = o;}}
    if (best) seg(v, best);
    if (v.r > 900) seg(v, {x: Math.min(X1, Math.max(X0, v.x)), z: Math.min(Z1, Math.max(Z0, v.z))});
  }
  const rg = new T.BufferGeometry(); rg.setAttribute('position', new T.Float32BufferAttribute(rp, 3));
  scene.add(new T.LineSegments(rg, new T.LineBasicMaterial({color: '#4a6470'})));
}

// Sky: a dark gradient dome with a faint glow at the horizon.
{
  const sky = new T.Mesh(new T.SphereGeometry(95000, 32, 16), new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false,
    uniforms: {top: {value: new T.Color('#05080d')}, horizon: {value: new T.Color('#1b3a44')}},
    vertexShader: 'varying vec3 w; void main(){ w = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 horizon; varying vec3 w; void main(){ float t = pow(clamp(w.y * 3.2, 0., 1.), .55); gl_FragColor = vec4(mix(horizon, top, t), 1.); }'}));
  sky.position.set(CX, 0, CZ); sky.renderOrder = -10; scene.add(sky);
}
// Street lights: warm dots every ~70 m along the main city streets.
{
  const pts = [], LIT = new Set(['primary', 'secondary', 'tertiary', 'trunk']);
  for (const [k, path] of map.roads) {
    if (!LIT.has(k)) continue;
    let carry = rand() * 70;
    for (let i = 1; i < path.length; i++) {
      const [ax, az] = path[i - 1], [bx, bz] = path[i], len = Math.hypot(bx - ax, bz - az);
      for (let d = carry; d < len; d += 70) {const x = ax + (bx - ax) * d / len, z = az + (bz - az) * d / len; if (inMap(x, z)) pts.push(x, terrain.height(x, z) + 7, z);}
      carry = (carry - len) % 70; if (carry < 0) carry += 70;
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
  scene.add(new T.Points(g, new T.PointsMaterial({color: '#ffcf7a', size: 2.2, sizeAttenuation: false, transparent: true, opacity: .85, depthWrite: false})));
}

// Everyday traffic: small cars shuttling along city streets (not the freight model).
const CAR_ROADS = new Set(['primary', 'secondary', 'tertiary', 'minor', 'trunk']);
const carPaths = map.roads.filter(([k, p]) => CAR_ROADS.has(k) && p.length > 1 && inMap(...p[0]))
  .map(([, p]) => measured(p.map(([x, z]) => ground(x, z, 4)))).filter(p => p.len > 120);
const CARS = Math.min(1400, carPaths.length);
const carGeo = new T.BoxGeometry(7, 5, 13);
const cars = new T.InstancedMesh(carGeo, new T.MeshBasicMaterial(), CARS);
const carState = [];
{
  const tints = ['#f4f1e8', '#ffd166', '#9ad7ff', '#ff9e7a', '#c8d0d8'].map(c => new T.Color(c));
  for (let i = 0; i < CARS; i++) {
    const path = carPaths[Math.floor(rand() * carPaths.length)];
    carState.push({path, d: rand() * path.len * 2, v: 25 + rand() * 20});
    cars.setColorAt(i, tints[Math.floor(rand() * tints.length)]);
  }
}
scene.add(cars);

// ---------- red lines: measured rush-hour delay corridors ----------
const redGroup = new T.Group(); scene.add(redGroup);
const corridorLines = [];
for (const c of congestion.corridors) {
  const ratio = (+c.am) / (+c.off); if (!(ratio > 1.04)) continue;
  const pts = c.path.map(([lon, lat]) => project(lon, lat)).filter(([x, z]) => inMap(x, z)).map(([x, z]) => ground(x, z, 9));
  if (pts.length < 2) continue;
  const strength = Math.min(1, (ratio - 1) / .45);
  const col = new T.Color('#ffd27a').lerp(new T.Color(RED), strength);
  const l = thickLines(segPositions(pts), col, 3 + 5 * strength, {opacity: .9, order: 6});
  redGroup.add(l); corridorLines.push(l);
}

// ---------- today: trucks along real roads from the motorway entry to stores ----------
const entry = (() => {const [x, z] = project(...TRUCK_ENTRY); return nearestNode(x, z, connected);})();
const fromEntry = dijkstra(entry);
const truckStores = stores.filter((_, i) => i % Math.ceil(stores.length / TRUCKS_TODAY) === 0).slice(0, TRUCKS_TODAY);
const truckGeo = new T.BoxGeometry(26, 22, 70), truckMat = new T.MeshBasicMaterial({color: ORANGE, fog: false});
const trucks = truckStores.map((s, i) => {
  const path = measured(pathTo(fromEntry, s.node, 10));
  const trail = thickLines(segPositions(path.pts), RED, 4, {opacity: .95, order: 7});
  trail.geometry.instanceCount = 0; redGroup.add(trail);
  const mesh = new T.Mesh(truckGeo, truckMat); mesh.visible = false; scene.add(mesh);
  return {path, trail, mesh, start: 330 + i * 2.5};  // staggered departures from 05:30
}).filter(t => t.path.len > 0);

// ---------- tunnel: underground tube and a surface "route" line for the sim ----------
const tunnel = new T.Group(); scene.add(tunnel);
const under = arr => arr.map(([lon, lat]) => {const p = point(lon, lat); p.y -= DEPTH; return p;});
const curves = [new T.CatmullRomCurve3(under(MAIN), false, 'centripetal')];
const tubeMat = new T.MeshBasicMaterial({color: BLUE, transparent: true, opacity: .4, depthWrite: false, fog: false});
const coreMat = new T.MeshBasicMaterial({color: BLUE, fog: false});
for (const c of curves) tunnel.add(new T.Mesh(new T.TubeGeometry(c, 500, 9, 14, false), tubeMat), new T.Mesh(new T.TubeGeometry(c, 500, 2.2, 8, false), coreMat));
const lens = curves.map(c => c.getLength());
const MAINCOUNT = Math.floor(lens[0] / 40);
const boxes = new T.InstancedMesh(new T.BoxGeometry(10, 9, 13), new T.MeshBasicMaterial({color: GREEN, fog: false}), MAINCOUNT);
tunnel.add(boxes);
const hubPts = HUBS.map(h => point(h.lon, h.lat));
const hubMid = hubPts[0].clone().lerp(hubPts[1], .5);
for (const p of hubPts) {
  const cav = new T.Mesh(new T.BoxGeometry(160, 24, 70), new T.MeshBasicMaterial({color: GREEN, transparent: true, opacity: .32, depthWrite: false, fog: false}));
  cav.position.set(p.x, p.y - DEPTH, p.z); tunnel.add(cav);
  const shaft = new T.Mesh(new T.CylinderGeometry(11, 11, DEPTH + 30, 14, 1, true), new T.MeshBasicMaterial({color: GREEN, transparent: true, opacity: .45, depthWrite: false, side: T.DoubleSide, fog: false}));
  shaft.position.set(p.x, p.y - DEPTH / 2 + 15, p.z); tunnel.add(shaft);
  const beacon = new T.Mesh(new T.CylinderGeometry(6, 16, 380, 14, 1, true), new T.MeshBasicMaterial({color: GREEN, transparent: true, opacity: .22, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false}));
  beacon.position.set(p.x, p.y + 190, p.z); scene.add(beacon); p.beacon = beacon;
}
// Tunnel mode, drawn above ground: first today's rail line in (white), then the 3 km tunnel (blue).
const railCurve = new T.CatmullRomCurve3(RAIL_IN.map(([lon, lat]) => point(lon, lat, 24)), false, 'centripetal');
const routeLine = thickLines(segPositions(railCurve.getPoints(220)), '#dfe8ee', 4, {depthTest: false, order: 20, opacity: .85});
const branchLine = thickLines(segPositions(new T.CatmullRomCurve3(MAIN.map(([lon, lat]) => point(lon, lat, 30)), false, 'centripetal').getPoints(80)), BLUE, 10, {depthTest: false, order: 21});
scene.add(routeLine, branchLine);
const ROUTE_SEGS = routeLine.geometry.attributes.instanceStart.count, BRANCH_SEGS = branchLine.geometry.attributes.instanceStart.count;
// A freight train running in on the rail line.
const railLen = railCurve.getLength(), WAGONS = 14;
const train = new T.InstancedMesh(new T.BoxGeometry(16, 14, 26), new T.MeshBasicMaterial({color: '#dfe8ee', fog: false, depthTest: false}), WAGONS);
train.renderOrder = 22; scene.add(train);

// ---------- the "many small lines": last mile from the nearer hub to every store ----------
const hubTrees = hubPts.map(p => dijkstra(nearestNode(p.x, p.z, connected)));
const lastMile = stores.map(s => {
  const h = hubTrees[0].dist[s.node] <= hubTrees[1].dist[s.node] ? 0 : 1;
  return {path: measured(pathTo(hubTrees[h], s.node, 14))};
}).filter(r => r.path.len > 0).sort((a, b) => a.path.len - b.path.len);
const lmPos = [], lmOffsets = [];
for (const r of lastMile) {lmOffsets.push(lmPos.length / 6); lmPos.push(...segPositions(r.path.pts));}
lmOffsets.push(lmPos.length / 6);
const lmLine = thickLines(lmPos, GREEN, 2.2, {opacity: .85, depthTest: false, order: 18});
scene.add(lmLine);
const vans = new T.InstancedMesh(new T.BoxGeometry(16, 14, 30), new T.MeshBasicMaterial({color: GREEN, fog: false, depthTest: false}), lastMile.length);
vans.count = 0; vans.renderOrder = 19; scene.add(vans);

// ---------- labels ----------
let mode = 'today', xray = false;
function label(html, cls, pos, when) {const el = document.createElement('div'); el.className = 'label ' + cls; el.innerHTML = html; document.body.append(el); return {el, pos, when};}
const labels = [
  ...HUBS.map((h, i) => Object.assign(label(`<small>${h.tag}</small>` + h.name, 'hub', hubPts[i].clone().setY(hubPts[i].y + 380)), {side: i ? -1 : 1})),
  label('<small>TUNNEL · 3 KM</small>Vorbahnhof → Europaallee', 'tunnel', point(...MAIN[2], 240), () => mode === 'tunnel' || xray),
  label('<small>TRAINS ARRIVE</small>on today\'s rail', 'tunnel', point(...RAIL_IN[3], 200), () => mode === 'tunnel'),
  label('<small>TRUCKS ENTER</small>from the motorway', 'tunnel', ground(...nodeXZ[entry], 220), () => mode === 'today'),
];
const v3 = new T.Vector3();
function placeLabels() {
  const w = innerWidth, h = innerHeight;
  for (const l of labels) {
    v3.copy(l.pos).project(camera);
    const show = (!l.when || l.when()) && v3.z > 0 && v3.z < 1 && Math.abs(v3.x) < 1.05 && Math.abs(v3.y) < 1.05;
    l.el.style.display = show ? 'block' : 'none';
    if (show) l.el.style.transform = `translate(${((v3.x + 1) * w / 2).toFixed(1)}px,${((1 - v3.y) * h / 2).toFixed(1)}px) translate(${l.side === 1 ? '0%' : l.side === -1 ? '-100%' : '-50%'},-100%)`;
  }
}

// ---------- X-ray ----------
const surface = []; terrain.group.traverse(o => {if (o.material) surface.push({o, opacity: o.material.opacity ?? 1, transparent: !!o.material.transparent, depthWrite: o.material.depthWrite});});
const buildingSet = new Set(terrain.buildings.children);
const $ = id => document.getElementById(id);
function setXray(on) {
  xray = on; $('xray').setAttribute('aria-pressed', String(on));
  for (const s of surface) {const m = s.o.material; m.transparent = on || s.transparent; m.opacity = on ? (buildingSet.has(s.o) ? .07 : .16) * (s.opacity || 1) : s.opacity; m.depthWrite = on ? false : s.depthWrite; m.needsUpdate = true;}
  tunnel.traverse(o => {if (o.material) {o.material.depthTest = !on; o.renderOrder = on ? 12 : 0; o.material.needsUpdate = true;}});
}

// ---------- simulation state ----------
let playing = false, speed = 1, minute = 326, tunnelT = 0;   // minute of day; tunnelT = seconds into the tunnel sequence
function toast(text) {const t = $('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600);}
function setPlaying(p) {playing = p; $('play').textContent = p ? '❚❚' : '▶'; $('play').setAttribute('aria-pressed', String(p)); $('play').setAttribute('aria-label', p ? 'Pause' : 'Play');}
function setMode(m) {
  mode = m; tunnelT = 0; minute = 326;
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  toast(m === 'today' ? 'Today: 40 trucks drive in from the motorway' : 'With the tunnel: trains to Vorbahnhof, 3 km under the city, vans from both ends');
  setPlaying(true);
}
$('play').onclick = () => setPlaying(!playing);
document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => {speed = +b.dataset.speed; document.querySelectorAll('[data-speed]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));});
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('xray').onclick = () => setXray(!xray);
// Pitch camera: each business slide flies the live city to its own view; the scene sits right of the text.
let fly = null;
let topDown = false, prior3D = null;
let mouseRotate = false;
/** Select the left-drag action; keep the chosen 3D mode while in 2D. */
function setMouseMode(rotate) {
  mouseRotate = rotate;
  const active = rotate && !topDown;
  controls.mouseButtons.LEFT = active ? T.MOUSE.ROTATE : T.MOUSE.PAN;
  $('mouse-pan').setAttribute('aria-pressed', String(!active));
  $('mouse-rotate').setAttribute('aria-pressed', String(active));
}
$('mouse-pan').onclick = () => setMouseMode(false);
$('mouse-rotate').onclick = () => setMouseMode(true);
controls.addEventListener('start', () => {fly = null;});
/** Switch map views without replacing the camera used by coverage and labels. */
function setView(top) {
  if (top === topDown) return;
  fly = null;
  controls.enableDamping = false; controls.update();
  if (top) {
    prior3D = {position: camera.position.clone(), target: controls.target.clone()};
    const distance = camera.position.distanceTo(controls.target);
    camera.position.copy(controls.target).add(new T.Vector3(0, distance, 0));
  } else if (prior3D) {
    camera.position.copy(prior3D.position); controls.target.copy(prior3D.target);
  }
  topDown = top;
  controls.enableRotate = !top;
  controls.minPolarAngle = top ? 0 : .05;
  controls.maxPolarAngle = top ? 0 : Math.PI * .47;
  controls.touches.TWO = top ? T.TOUCH.DOLLY_PAN : T.TOUCH.DOLLY_ROTATE;
  controls.update(); controls.enableDamping = true;
  $('view-2d').setAttribute('aria-pressed', String(top));
  $('view-3d').setAttribute('aria-pressed', String(!top));
  stage.setAttribute('aria-label', top ? '2D top-down map of Zürich' : '3D map of Zürich');
  document.querySelectorAll('[data-act="left"], [data-act="right"]').forEach(b => {b.disabled = top;});
  $('mouse-rotate').disabled = top;
  $('north').disabled = top;
  setMouseMode(mouseRotate);
}
$('view-2d').onclick = () => setView(true);
$('view-3d').onclick = () => setView(false);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
/** Move the existing camera to a guided viewpoint. */
function flyTo(target, offset, ms = 1600) {
  if (topDown) offset = new T.Vector3(0, offset.length(), 0);
  if (reducedMotion.matches) {fly = null; controls.target.copy(target); camera.position.copy(target).add(offset); controls.update(); return;}
  fly = {t0: performance.now(), ms, fromT: controls.target.clone(), fromP: camera.position.clone(), toT: target.clone(), toP: target.clone().add(offset)};
}
// One entry per business slide: simulation mode, x-ray, and where the camera flies.
const PITCH_VIEWS = [
  {mode: 'today', xray: false, go: () => flyTo(hubMid, new T.Vector3(-1500, 1500, 2100))},
  {mode: 'tunnel', xray: true, go: () => flyTo(point(8.512, 47.386), new T.Vector3(-1900, 2300, 3300))},
  {mode: 'today', xray: false, go: () => flyTo(point(8.47, 47.395), new T.Vector3(-3800, 6200, 8200))},
  {mode: 'tunnel', xray: true, go: () => flyTo(hubMid, new T.Vector3(-700, 900, 1100))},
  {mode: 'tunnel', xray: false, go: () => flyTo(point(8.45, 47.398), new T.Vector3(-5200, 7600, 10500))},
  {mode: 'tunnel', xray: false, go: () => flyTo(hubMid, new T.Vector3(-2600, 2200, 3000))},
  {mode: 'tunnel', xray: true, go: () => flyTo(hubMid, new T.Vector3(-1100, 700, 1400))},
];
// Area covered: grey city, a circle around the hubs, businesses and pallets counted inside.
let wasPlaying = true;
const coverage = createCoverage({scene, camera, controls, canvas: renderer.domElement, terrain, map, stores, pois: demandContext.pois || [], project,
  center: hubPts[1].clone(),   // centred on the Europaallee city hub
  onToggle: on => {
    document.body.classList.toggle('covering', on);
    if (on) {wasPlaying = playing; setPlaying(false); setXray(false); flyTo(hubPts[1].clone(), new T.Vector3(-3200, 9500, 6200));}
    else setPlaying(wasPlaying);
  }});
$('cover-btn').onclick = () => coverage.toggle();
const calc = createCalculator($('calc'), $('biz'), {
  onBiz: on => {
    document.body.classList.toggle('pitching', on);
    for (const el of document.body.children) {
      if (el.id !== 'biz' && el.id !== 'loading' && el.tagName !== 'SCRIPT') el.inert = on;
    }
    keys.clear();
    for (const act of Object.keys(hold)) hold[act] = false;
    controls.enabled = !on;
    if (on) {
      setView(false);
      coverage.toggle(false);
      controls.enableDamping = false; controls.update();
      camera.setViewOffset(innerWidth, innerHeight, innerWidth > 700 ? -innerWidth * .27 : 0, 0, innerWidth, innerHeight);
    } else {
      if (fly) {controls.target.copy(fly.toT); camera.position.copy(fly.toP); fly = null;}
      camera.clearViewOffset(); controls.update(); controls.enableDamping = true;
    }
  },
  onSlide: i => {
    const v = PITCH_VIEWS[i] || PITCH_VIEWS[0];
    if (mode !== v.mode) setMode(v.mode); setXray(v.xray); v.go();
  },
});
$('calc-btn').onclick = () => calc.toggle();
$('presentation-btn').onclick = () => calc.business(true);
const buildingFreight = createBuildingFreight({camera, controls, canvas: renderer.domElement, terrain, structures,
  enabled: () => !calc.bizOpen && !coverage.open, labelsEnabled: () => topDown});

let wheelTotal = 0, wheelTime = 0, wheelAdvanceTime = 0, wheelLocked = false;
$('biz').addEventListener('wheel', e => {
  if (!calc.bizOpen || e.ctrlKey || e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  for (let el = e.target; el && el !== $('biz'); el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
  }
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
  e.preventDefault();
  const now = performance.now();
  if (now - wheelTime > 220 && now - wheelAdvanceTime > 650) {wheelTotal = 0; wheelLocked = false;}
  wheelTime = now;
  if (wheelLocked) return;
  const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
  if (Math.sign(delta) !== Math.sign(wheelTotal)) wheelTotal = 0;
  wheelTotal += delta;
  if (Math.abs(wheelTotal) < 60) return;
  wheelLocked = true;
  wheelAdvanceTime = now;
  calc.slide(Math.sign(wheelTotal));
}, {passive: false});

// ---------- camera keys and buttons ----------
function home() {
  fly = null;
  controls.enableDamping = false; controls.update();
  controls.target.copy(hubMid);
  const offset = new T.Vector3(-5200, 4300, 5600);
  camera.position.copy(hubMid).add(topDown ? new T.Vector3(0, offset.length(), 0) : offset);
  controls.update(); controls.enableDamping = true;
}
home();
const keys = new Set();
// Full screen: buttons in the top bar and the presentation, or Shift+F.
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
function toggleFullscreen() {
  const el = document.documentElement;
  if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
}
document.querySelectorAll('[data-fullscreen]').forEach(b => b.addEventListener('click', toggleFullscreen));
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => {
  const on = !!fsElement();
  document.querySelectorAll('[data-fullscreen]').forEach(b => {
    b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    if (b.classList.contains('fs-btn')) b.textContent = on ? '⛶ Exit full screen' : '⛶ Full screen';
  });
});
addEventListener('keydown', e => {
  if (e.key === 'F' && e.shiftKey && !e.target.matches?.('input, textarea')) {e.preventDefault(); toggleFullscreen(); return;}
  const k = e.key.toLowerCase();
  if (e.target.matches('input, textarea, select, [contenteditable="true"]')) return;
  if (calc.bizOpen) {
    if (k === 'escape' || k === 'b') {e.preventDefault(); calc.business(false); return;}
    if (k === 'arrowright' || k === 'pagedown' || (k === ' ' && !e.target.closest('button'))) {e.preventDefault(); if (!e.repeat) calc.slide(1);}
    else if (k === 'arrowleft' || k === 'pageup') {e.preventDefault(); if (!e.repeat) calc.slide(-1);}
    return;
  }
  if (k === ' ') {if (e.target.closest('button')) return; e.preventDefault(); setPlaying(!playing); return;}
  if (k === 'x') return setXray(!xray);
  if (k === 'm') return calc.toggle();
  if (k === 'g') return coverage.toggle();
  if (k === 'b') return calc.business();
  if (k === 'escape' && calc.bizOpen) return calc.business(false);
  if (k === 'escape' && calc.isOpen) return calc.open(false);
  if (k === 'h') return home();
  if (k === 't') return setMode('today');
  if (k === 'y') return setMode('tunnel');
  if (k === '1' || k === '2' || k === '3') {document.querySelector(`[data-speed="${k === '3' ? 4 : k}"]`).click(); return;}
  keys.add(k);
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
const Y = new T.Vector3(0, 1, 0);
const orbit = a => {const off = camera.position.clone().sub(controls.target).applyAxisAngle(Y, a); camera.position.copy(controls.target).add(off);};
const zoom = f => {const off = camera.position.clone().sub(controls.target); camera.position.copy(controls.target).add(off.setLength(Math.min(controls.maxDistance, Math.max(controls.minDistance, off.length() * f))));};
/** Stop guided motion and drain damping before a camera button takes over. */
function interruptFlight() {
  fly = null;
  controls.enableDamping = false; controls.update(); controls.enableDamping = true;
}
$('north').onclick = () => {
  interruptFlight();
  const off = camera.position.clone().sub(controls.target);
  camera.position.copy(controls.target).add(new T.Vector3(0, off.y, Math.hypot(off.x, off.z)));
  controls.update();
};
const hold = {};
addEventListener('blur', () => {for (const act of Object.keys(hold)) hold[act] = false;});
document.querySelectorAll('.tools button').forEach(b => {
  const act = b.dataset.act; if (!act) return; if (act === 'home') {b.onclick = home; return;}
  b.addEventListener('pointerdown', e => {if (e.button !== 0) return; interruptFlight(); hold[act] = true;});
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => {hold[act] = false;});
  b.onclick = () => {
    interruptFlight();
    if (act === 'left' || act === 'right') orbit(act === 'left' ? Math.PI / 12 : -Math.PI / 12);
    else zoom(act === 'zin' ? .85 : 1 / .85);
    controls.update();
  };
});
const fwd = new T.Vector3(), rgt = new T.Vector3();
function moveByKeys(dt) {
  const s = camera.position.distanceTo(controls.target) * 1.1 * dt;
  if (topDown) fwd.set(0, 0, -1);
  else {camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();}
  rgt.crossVectors(fwd, Y);
  const st = new T.Vector3();
  if (keys.has('w') || keys.has('arrowup')) st.add(fwd);
  if (keys.has('s') || keys.has('arrowdown')) st.sub(fwd);
  if (keys.has('d') || keys.has('arrowright')) st.add(rgt);
  if (keys.has('a') || keys.has('arrowleft')) st.sub(rgt);
  if (st.lengthSq() || keys.has('q') || keys.has('e') || keys.has('r') || keys.has('f')) fly = null;
  if (st.lengthSq()) {st.setLength(s); camera.position.add(st); controls.target.add(st);}
  if (!topDown && (keys.has('q') || hold.left)) orbit(1.4 * dt);
  if (!topDown && (keys.has('e') || hold.right)) orbit(-1.4 * dt);
  if (keys.has('r') || hold.zin) zoom(Math.pow(.35, dt));
  if (keys.has('f') || hold.zout) zoom(Math.pow(1 / .35, dt));
}

// ---------- frame ----------
// Soft glow on the bright things: windows, street lights, lines, beacons.
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new T.Vector2(innerWidth, innerHeight), .55, .45, .55);
composer.addPass(bloom); composer.addPass(new OutputPass());
{const set = bloom.setSize.bind(bloom); bloom.setSize = (w, h) => set(Math.round(w / 2), Math.round(h / 2));}   // glow at half resolution
// Adaptive quality: if frames stay slow, render at a lower resolution (and drop the glow last).
let slowFrames = 0, quality = 2;
function adapt(dt) {
  slowFrames = dt > 1 / 40 ? slowFrames + 1 : Math.max(0, slowFrames - 2);
  if (slowFrames < 90 || quality === 0) return;
  slowFrames = 0; quality--;
  if (quality === 1) pixelRatio = 1; else bloom.enabled = false;
  renderer.setPixelRatio(pixelRatio); composer.setPixelRatio(pixelRatio); resize();
}
function resize() {if (calc?.bizOpen) camera.setViewOffset(innerWidth, innerHeight, innerWidth > 700 ? -innerWidth * .27 : 0, 0, innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); for (const m of lineMats) m.resolution.set(innerWidth, innerHeight);}
addEventListener('resize', resize); resize();
const m4 = new T.Matrix4(), q = new T.Quaternion(), ONE = new T.Vector3(1, 1, 1), Z = new T.Vector3(0, 0, 1), tmp = new T.Vector3(), tmp2 = new T.Vector3();
const KMH = 40 * 1000 / 60;   // 40 km/h in metres per simulated minute
const clockText = m => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(Math.floor(m % 60)).padStart(2, '0');
let last = performance.now();
renderer.setAnimationLoop(now => {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (fly) {const k = Math.min(1, (now - fly.t0) / fly.ms), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    controls.target.lerpVectors(fly.fromT, fly.toT, e); camera.position.lerpVectors(fly.fromP, fly.toP, e); if (k >= 1) fly = null;}
  adapt((now - (adapt.last ?? now)) / 1000); adapt.last = now;
  if (!calc.bizOpen) moveByKeys(dt);
  controls.update(); coverage.update(now); buildingFreight.update(now);
  if (playing) {minute = Math.min(12 * 60, minute + dt * 6 * speed); if (mode === 'tunnel') tunnelT += dt * speed;}
  $('clock').textContent = clockText(minute);
  const today = mode === 'today';

  // Trucks and their red trails (today only).
  let onRoad = 0;
  for (const t of trucks) {
    const travelled = (minute - t.start) * KMH, active = today && travelled > 0;
    t.trail.visible = active;
    if (!active) {t.mesh.visible = false; continue;}
    const d = Math.min(travelled, t.path.len);
    let idx = 1; while (idx < t.path.cum.length && t.path.cum[idx] < d) idx++;
    t.trail.geometry.instanceCount = Math.min(t.path.pts.length - 1, idx);
    t.mesh.visible = travelled < t.path.len;
    if (t.mesh.visible) {onRoad++; at(t.path, d, tmp); at(t.path, d + 20, tmp2); t.mesh.position.copy(tmp).setY(tmp.y + 6); t.mesh.lookAt(tmp2.x, tmp.y + 6, tmp2.z);}
  }
  for (const l of corridorLines) l.material.opacity = today ? .9 : .4;

  // Tunnel sequence: the rail line in (1.5 s), the tunnel (1.5 s), then the small van routes (5 s).
  const showTunnel = !today;
  routeLine.visible = branchLine.visible = lmLine.visible = vans.visible = train.visible = showTunnel;
  const p1 = Math.min(1, tunnelT / 3), p2 = Math.max(0, Math.min(1, (tunnelT - 3) / 5));
  routeLine.geometry.instanceCount = Math.floor(ROUTE_SEGS * Math.min(1, p1 * 2));
  branchLine.geometry.instanceCount = Math.floor(BRANCH_SEGS * Math.max(0, p1 * 2 - 1));
  if (showTunnel) {   // train loops along the rail line into Vorbahnhof
    const head = ((now / 1000) * speed * 260) % (railLen + 600);
    for (let w = 0; w < WAGONS; w++) {
      const d = Math.min(railLen, Math.max(0, head - w * 30)) / railLen;
      q.setFromUnitVectors(Z, railCurve.getTangentAt(d)); m4.compose(railCurve.getPointAt(d), q, ONE); train.setMatrixAt(w, m4);
    }
    train.instanceMatrix.needsUpdate = true;
  }
  const shown = Math.floor(lastMile.length * p2);
  lmLine.geometry.instanceCount = lmOffsets[shown];
  let vanCount = 0;
  if (showTunnel) for (let i = 0; i < shown; i++) {
    const r = lastMile[i], loop = r.path.len * 2, d = ((now / 1000) * speed * 180 + i * 97) % loop;
    const along = d < r.path.len ? d : loop - d;   // out to the store, back with returns
    at(r.path, along, tmp); at(r.path, Math.min(r.path.len, along + 15), tmp2);
    m4.lookAt(tmp2.setY(tmp.y), tmp, Y); q.setFromRotationMatrix(m4);
    m4.compose(tmp.setY(tmp.y + 6), q, ONE); vans.setMatrixAt(vanCount++, m4);
  }
  vans.count = vanCount; vans.instanceMatrix.needsUpdate = true;

  // Everyday traffic keeps moving; the freight sim speed applies.
  for (let i = 0; i < CARS; i++) {
    const c = carState[i], loop = c.path.len * 2; c.d = (c.d + c.v * dt * speed * (playing ? 1 : 0)) % loop;
    const along = c.d < c.path.len ? c.d : loop - c.d, back = c.d >= c.path.len;
    at(c.path, along, tmp); at(c.path, back ? along - 6 : along + 6, tmp2);
    m4.lookAt(tmp2.setY(tmp.y), tmp, Y); q.setFromRotationMatrix(m4);
    m4.compose(tmp, q, ONE); cars.setMatrixAt(i, m4);
  }
  cars.instanceMatrix.needsUpdate = true;

  // Containers in the tunnel (always flowing; seen from above in x-ray).
  let bi = 0; const flow = (now / 1000) * 30 * speed;
  for (let i = 0; i < MAINCOUNT; i++) {const t = ((i * 40 + flow) % lens[0]) / lens[0]; q.setFromUnitVectors(Z, curves[0].getTangentAt(t)); m4.compose(curves[0].getPointAt(t), q, ONE); boxes.setMatrixAt(bi++, m4);}
  boxes.count = bi; boxes.instanceMatrix.needsUpdate = true;
  for (const p of hubPts) p.beacon.material.opacity = .16 + .1 * Math.sin(now / 500);

  // Stats: the model's 279.5 pallets spread over the morning delivery window (05:30–12:00).
  const delivered = 279.5 * Math.max(0, Math.min(1, (minute - 330) / 390));
  $('s-trucks').textContent = today ? onRoad : (tunnelT > 3 ? 2 : 0);
  $('s-pallets').textContent = Math.round(delivered);
  $('s-tunnel').textContent = today ? 0 : Math.round(delivered);
  composer.render(); placeLabels();
});
window.__viewer = {camera, controls, setMode, setPlaying, trucks, lastMile, entry, nodes: nodeXZ.length, reach: fromEntry.dist.filter(Number.isFinite).length};
$('loading').style.opacity = 0; setTimeout(() => $('loading').remove(), 500);
setPlaying(true);
calc.business(true);
