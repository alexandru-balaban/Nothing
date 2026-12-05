import * as T from 'three';
import {project} from './scene-terrain.js';

// Demand radius around our hub: drag on the 3D map (or use the slider) to set
// the radius; every store inside it is summed into pallets per day.
const GREEN = '#36D399';
const fmt1 = new Intl.NumberFormat('en-CH', {maximumFractionDigits: 1});
const fmt0 = new Intl.NumberFormat('en-CH', {maximumFractionDigits: 0});
const MIN = 300, MAX = 9000;
// Truck stop points at the edge of the car-free station area, read approximately off the
// city's white paper «Stadtraum Hauptbahnhof 2050» (map 'Gewerbe'). Approximate positions.
export const EDGE_POINTS = [
  {id: 'north', name: 'HB North · Museumstrasse', lon: 8.5397, lat: 47.3793},
  {id: 'west', name: 'HB West · Sihlquai', lon: 8.5358, lat: 47.3786},
  {id: 'south', name: 'HB South · Löwenstrasse', lon: 8.5378, lat: 47.3758},
  {id: 'east', name: 'HB East · Bahnhofquai', lon: 8.5433, lat: 47.3769},
];
// Assumed pallets per business per day (our assumption, editable in the panel; not from data).
const ASSUMED = {restaurant: ['Restaurants', .3], cafe: ['Cafés', .15], hotel: ['Hotels', 1], school: ['Schools (canteens)', .3], hospital: ['Hospitals', 5]};

export function createRadiusTool({element, canvas, camera, controls, terrain, planner}) {
  const group = new T.Group(); group.visible = false; group.renderOrder = 30;
  const basic = (o, extra = {}) => new T.MeshBasicMaterial({color: GREEN, transparent: true, opacity: o, depthWrite: false, depthTest: false, side: T.DoubleSide, fog: false, ...extra});
  const disc = new T.Mesh(new T.CircleGeometry(1, 96), basic(.10)); disc.rotation.x = -Math.PI / 2; disc.renderOrder = 30;
  const rim = new T.Mesh(new T.RingGeometry(.992, 1, 128), basic(.95)); rim.rotation.x = -Math.PI / 2; rim.renderOrder = 31;
  const handle = new T.Mesh(new T.SphereGeometry(1, 16, 12), basic(1, {color: '#ffffff'})); handle.renderOrder = 32;
  group.add(disc, rim, handle);
  // Stores inside the radius are lifted out as bright dots.
  const insideGeo = new T.BufferGeometry();
  const insideDots = new T.Points(insideGeo, new T.PointsMaterial({color: GREEN, size: 9, sizeAttenuation: false, depthTest: false, transparent: true, fog: false}));
  insideDots.renderOrder = 33; group.add(insideDots);

  let centre = 'hub';
  let active = false, radius = 2000, stores = [], pois = [], mode = 'city', dragging = false, dirty = true, includeOthers = true;
  const rate = Object.fromEntries(Object.entries(ASSUMED).map(([k, [, v]]) => [k, v]));

  const panel = document.createElement('div');
  panel.className = 'radius-panel'; panel.hidden = true;
  panel.innerHTML = `
    <div class="radius-head"><b>Demand radius</b><button type="button" class="radius-close" aria-label="Close demand radius">×</button></div>
    <label class="radius-centre"><span>Centre</span><select data-r="centre"><option value="hub">Our hub</option>${EDGE_POINTS.map(p => `<option value="${p.id}">Edge point · ${p.name}</option>`).join('')}</select></label>
    <div class="radius-total"><strong data-r="pallets">0</strong><span>pallets / day</span></div>
    <div class="radius-split"><div><span>Supermarkets</span><b data-r="sm"></b><em>modelled</em></div><div data-r="obox"><span>Other businesses</span><b data-r="ob"></b><em>assumed</em></div></div>
    <p class="radius-sub" data-r="stores"></p>
    <details class="radius-assume"><summary><label><input type="checkbox" data-r="others" checked> Count other businesses</label></summary>
      <p>Our assumption, pallets per business per day:</p>
      <div class="radius-rates">${Object.entries(ASSUMED).map(([k, [n, v]]) => `<label><span>${n} <i data-c="${k}"></i></span><input type="number" min="0" max="50" step="0.05" value="${v}" data-rate="${k}"></label>`).join('')}</div>
    </details>
    <label class="radius-slider"><span>Radius <b data-r="km"></b></span><input type="range" min="${MIN}" max="${MAX}" step="50" data-r="range" aria-label="Radius around our hub in metres"></label>
    <p class="radius-hint">Drag the circle's edge (or the white dot) to resize. The map still moves as usual.</p>`;
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.className = 'radius-toggle'; toggle.setAttribute('aria-pressed', 'false');
  toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2.5"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/></svg>Demand radius';
  element.append(toggle, panel);
  const q = k => panel.querySelector('[data-r="' + k + '"]');
  const range = q('range');

  function hubXZ() {
    if (centre !== 'hub') {const p = EDGE_POINTS.find(e => e.id === centre); if (p) {const [x, z] = project(p.lon, p.lat); return [x, z, terrain.height?.(x, z) ?? 0];}}
    const h = planner.hubPoint?.(); return h ? [h.x, h.z, h.y] : null;
  }
  // Edge point markers: small green pillars with labels, shown while the radius tool is open.
  const edgeGroup = new T.Group();
  const pillarMat = basic(.9);
  const edgeLabels = EDGE_POINTS.map(p => {
    const [x, z] = project(p.lon, p.lat), y = terrain.height?.(x, z) ?? 0;
    const pillar = new T.Mesh(new T.CylinderGeometry(9, 9, 140, 10), pillarMat); pillar.position.set(x, y + 70, z); pillar.renderOrder = 34; edgeGroup.add(pillar);
    const ring = new T.Mesh(new T.RingGeometry(26, 34, 40), basic(.9)); ring.rotation.x = -Math.PI / 2; ring.position.set(x, y + 12, z); ring.renderOrder = 34; edgeGroup.add(ring);
    const el = document.createElement('button'); el.type = 'button'; el.className = 'edge-tag'; el.innerHTML = '<b>Edge point</b>' + p.name.replace('HB ', '');
    el.onclick = ev => {ev.stopPropagation(); setCentre(p.id);};
    element.append(el);
    return {p, el, pos: new T.Vector3(x, y + 150, z)};
  });
  group.add(edgeGroup);
  // Fly the camera to the chosen centre, keeping the viewing direction; aim a bit east so the
  // circle sits left of the panel.
  function frame(h, dist) {
    const dir = camera.position.clone().sub(controls.target); dir.setLength(dist);
    const target = new T.Vector3(h[0] + dist * .18, h[2], h[1]);
    controls.target.copy(target); camera.position.copy(target).add(dir); controls.update?.();
  }
  function setCentre(id) {
    centre = id; q('centre').value = id;
    const h = hubXZ(); if (h) frame(h, id === 'hub' ? 7400 : 2600);
    if (id !== 'hub' && radius > 1500) radius = 500;   // an edge point serves a walkable catchment
    if (id === 'hub' && radius < 800) radius = 2000;
    refresh();
  }
  const tmp = new T.Vector3();
  function placeLabels() {
    const show = active && mode === 'city', w = element.clientWidth, h = element.clientHeight;
    for (const l of edgeLabels) {
      tmp.copy(l.pos).project(camera);
      const vis = show && tmp.z > 0 && tmp.z < 1 && Math.abs(tmp.x) < 1 && Math.abs(tmp.y) < 1;
      l.el.style.display = vis ? 'flex' : 'none';
      if (vis) {l.el.style.transform = 'translate(' + ((tmp.x + 1) * w / 2).toFixed(1) + 'px,' + ((1 - tmp.y) * h / 2).toFixed(1) + 'px) translate(-50%,-100%)'; l.el.classList.toggle('on', centre === l.p.id);}
    }
  }
  function stats() {
    const h = hubXZ(); if (!h) return {pallets: 0, inside: [], businesses: 0, total: 0};
    const r2 = radius * radius, inside = [];
    let pallets = 0, total = 0, businesses = 0, other = 0;const byCat = {};
    for (const s of stores) {
      const v = Number(s.palletsPerDay ?? s.eligible ?? 0) || 0; total += v;
      const [x, z] = project(s.lon, s.lat);
      if ((x - h[0]) ** 2 + (z - h[1]) ** 2 <= r2) {pallets += v; inside.push([x, z]);}
    }
    for (const p of pois) {
      if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
      const [x, z] = project(p.lon, p.lat);
      if ((x - h[0]) ** 2 + (z - h[1]) ** 2 <= r2) {businesses++;byCat[p.category] = (byCat[p.category] || 0) + 1;other += rate[p.category] || 0;}
    }
    return {pallets, inside, businesses, total, other, byCat};
  }
  function refresh() {
    const h = hubXZ();
    group.visible = active && mode === 'city' && !!h;
    toggle.hidden = mode !== 'city' || !h;
    if (!h) return;
    const y = h[2] + 14;
    for (const m of [disc, rim]) {m.position.set(h[0], y, h[1]); m.scale.setScalar(radius);}
    const s = stats();
    // Handle on the east edge of the circle.
    const hx = h[0] + radius, hz = h[1];
    handle.position.set(hx, (terrain.height?.(hx, hz) ?? h[2]) + 40, hz);
    handle.scale.setScalar(Math.max(18, radius / 60));
    const pos = new Float32Array(s.inside.length * 3);
    s.inside.forEach(([x, z], i) => {pos.set([x, (terrain.height?.(x, z) ?? h[2]) + 70, z], i * 3);});
    insideGeo.setAttribute('position', new T.BufferAttribute(pos, 3)); insideGeo.computeBoundingSphere();
    const other = includeOthers ? s.other : 0;
    q('pallets').textContent = fmt1.format(s.pallets + other);
    q('sm').textContent = fmt1.format(s.pallets);
    q('ob').textContent = includeOthers ? fmt1.format(s.other) : 'off';
    q('obox').classList.toggle('off', !includeOthers);
    q('stores').textContent = fmt0.format(s.inside.length) + ' supermarkets · ' + fmt0.format(s.businesses) + ' other businesses inside';
    for (const k of Object.keys(ASSUMED)) {const el = panel.querySelector('[data-c="' + k + '"]'); if (el) el.textContent = '×' + fmt0.format(s.byCat[k] || 0);}
    q('km').textContent = fmt1.format(radius / 1000) + ' km';
    range.value = String(radius);
    range.style.setProperty('--p', ((radius - MIN) / (MAX - MIN) * 100) + '%');
    dirty = false;
  }
  function setActive(on) {
    active = on; panel.hidden = !on; toggle.setAttribute('aria-pressed', String(on));
    canvas.style.cursor = '';
    refresh();
  }
  toggle.onclick = () => setActive(!active);
  panel.querySelector('.radius-close').onclick = () => setActive(false);
  range.oninput = () => {radius = +range.value; refresh();};
  q('centre').onchange = e => setCentre(e.target.value);
  q('others').onchange = e => {includeOthers = e.target.checked; refresh();};
  q('others').onclick = e => e.stopPropagation();
  panel.querySelectorAll('[data-rate]').forEach(inp => inp.oninput = () => {const v = Number(inp.value); if (Number.isFinite(v) && v >= 0) {rate[inp.dataset.rate] = v; refresh();}});

  // Drawing: in radius mode a drag on the map sets the radius to the pointer's distance from the hub.
  const raycaster = new T.Raycaster(), ndc = new T.Vector2();
  function groundDistance(e) {
    const h = hubXZ(); if (!h) return null;
    const rect = canvas.getBoundingClientRect();
    ndc.set(2 * (e.clientX - rect.left) / rect.width - 1, 1 - 2 * (e.clientY - rect.top) / rect.height);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(terrain.group.children[0], false)[0];
    let p = hit?.point;
    if (!p) {const plane = new T.Plane(new T.Vector3(0, 1, 0), -h[2]); p = raycaster.ray.intersectPlane(plane, new T.Vector3());}
    return p ? Math.hypot(p.x - h[0], p.z - h[1]) : null;
  }
  const nearEdge = d => d != null && Math.abs(d - radius) <= Math.max(160, radius * .14);
  const onDown = e => {
    if (!active || mode !== 'city' || e.button !== 0 || e.target !== canvas) return;
    const d = groundDistance(e); if (!nearEdge(d)) return;
    e.stopPropagation(); e.preventDefault();
    dragging = true; controls.enabled = false; canvas.setPointerCapture?.(e.pointerId);
    radius = Math.min(MAX, Math.max(MIN, d)); refresh();
  };
  const onMove = e => {
    if (!dragging) {
      if (active && mode === 'city' && e.target === canvas && !e.buttons) canvas.style.cursor = nearEdge(groundDistance(e)) ? 'ew-resize' : '';
      return;
    }
    e.stopPropagation();
    const d = groundDistance(e); if (d == null) return;
    radius = Math.min(MAX, Math.max(MIN, d)); refresh();
  };
  const onUp = e => {
    if (!dragging) return;
    e.stopPropagation(); dragging = false; controls.enabled = true;
    canvas.releasePointerCapture?.(e.pointerId);
  };
  element.addEventListener('pointerdown', onDown, {capture: true});
  element.addEventListener('pointermove', onMove, {capture: true});
  element.addEventListener('pointerup', onUp, {capture: true});
  element.addEventListener('pointercancel', onUp, {capture: true});

  return {
    group,
    setDemand(d) {stores = Array.isArray(d) ? d : (d?.stores || []); pois = Array.isArray(d) ? [] : (d?.pois || []); dirty = true; refresh();},
    setMode(m) {mode = m; refresh();},
    // Called every frame: follows the hub when the design changes.
    update() {placeLabels();const h = hubXZ(); const key = h ? h[0].toFixed(0) + ',' + h[1].toFixed(0) : ''; if (key !== this._key || dirty) {this._key = key; refresh();}},
    isActive: () => active && mode === 'city',
    dispose() {
      element.removeEventListener('pointerdown', onDown, {capture: true});
      element.removeEventListener('pointermove', onMove, {capture: true});
      element.removeEventListener('pointerup', onUp, {capture: true});
      element.removeEventListener('pointercancel', onUp, {capture: true});
      panel.remove(); toggle.remove(); for (const l of edgeLabels) l.el.remove();
    },
  };
}
