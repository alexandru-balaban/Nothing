// "Area covered": the city goes grey and still, a circle opens around the Europaallee hub, and every
// business inside it is counted into pallets per day. Drag the circle's edge or use the slider.
//
// Demand per day, three parts:
//   supermarkets   166 stores (OpenStreetMap), 279.5 pallets/day in total on the app's simulated day
//   other places   1,942 restaurants, cafés, hotels, schools, hospitals (OpenStreetMap) at the app's
//                  assumed pallets per place (restaurant 0.3, café 0.15, hotel 1, school 0.3, hospital 5)
//   all other businesses  estimated from building floor area inside the city (offices, shops, workshops):
//                  ILLUSTRATIVE — the rate is set so that the whole city needs about 23,300 pallets a
//                  day (first calibrated against the 39 km tunnel's break-even; kept fixed since, because
//                  demand doesn't depend on which tunnel is built).
import * as T from 'three';
import {DEFAULTS, breakEvenHours, compute, stateFor, int, money} from './calculator.js';

const GREEN = '#da291c';   // brand accent
const STORE_PALLETS = 279.5 / 166;
const RATES = {restaurant: .3, cafe: .15, hotel: 1, school: .3, hospital: 5};
const FLOOR_PER_BUSINESS = 450;   // m² of floor area per estimated business (assumption)
const CITY_DEMAND = 23300;        // pallets a day for the whole city (illustrative, see above)

function hull(points) {   // convex hull (monotone chain) of [x, z]
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) {while (lo.length > 1 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q);}
  for (const q of p.reverse()) {while (hi.length > 1 && cross(hi.at(-2), hi.at(-1), q) <= 0) hi.pop(); hi.push(q);}
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
function insidePoly(x, z, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}

export function createCoverage({scene, camera, controls, canvas, terrain, map, stores, pois, project, center, onToggle = () => {}}) {
  // ---------- demand points ----------
  const real = [];   // {x, z, pallets, kind}
  for (const s of stores) real.push({x: s.x, z: s.z, pallets: STORE_PALLETS, kind: 'store'});
  for (const p of pois) {const r = RATES[p.category]; if (!r) continue; const [x, z] = project(+p.lon, +p.lat); real.push({x, z, pallets: r, kind: p.category});}
  const city = hull(real.map(r => [r.x, r.z]));
  // Buildings inside the city: floor area as a proxy for all other businesses.
  const bx = [], bz = [], bArea = [];
  for (const [height, ring] of map.buildings) {
    if (height < 6 || ring.length < 3) continue;
    let a = 0, cx = 0, cz = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; cx += ring[i][0]; cz += ring[i][1];}
    cx /= ring.length; cz /= ring.length;
    if (!insidePoly(cx, cz, city)) continue;
    bx.push(cx); bz.push(cz); bArea.push(Math.abs(a) / 2 * Math.max(1, Math.round(height / 3.3)));
  }
  const realTotal = real.reduce((s, r) => s + r.pallets, 0);
  const floorTotal = bArea.reduce((s, a) => s + a, 0);
  const breakEvenDay = (breakEvenHours(DEFAULTS) ?? 24) * DEFAULTS.ratePerHour;
  const cityDemand = CITY_DEMAND;
  const perFloor = Math.max(0, cityDemand - realTotal) / floorTotal;   // pallets per m² of floor per day (illustrative)

  // ---------- visuals: grey city outside the circle ----------
  const uniforms = {coverOn: {value: 0}, coverCenter: {value: new T.Vector2(center.x, center.z)}, coverRadius: {value: 0}};
  terrain.buildings.traverse(o => {
    if (!o.material) return;
    const prev = o.material.onBeforeCompile;
    o.material.onBeforeCompile = (shader, r) => {
      prev?.call(o.material, shader, r);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = 'varying vec2 covW;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ncovW=(modelMatrix*vec4(position,1.)).xz;');
      shader.fragmentShader = 'varying vec2 covW;uniform float coverOn;uniform vec2 coverCenter;uniform float coverRadius;\n' + shader.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if(coverOn>0.){
          float d=distance(covW,coverCenter);
          float l=dot(gl_FragColor.rgb,vec3(.3,.59,.11));
          float outside=smoothstep(coverRadius-25.,coverRadius+25.,d);
          gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(l*.6+.03),outside*coverOn);
        }`);
    };
    o.material.customProgramCacheKey = () => 'coverage';
    o.material.needsUpdate = true;
  });
  const group = new T.Group(); group.visible = false; scene.add(group);
  const mat = (o, c = GREEN) => new T.MeshBasicMaterial({color: c, transparent: true, opacity: o, depthWrite: false, depthTest: false, side: T.DoubleSide, fog: false});
  const disc = new T.Mesh(new T.CircleGeometry(1, 128), mat(.08)); disc.rotation.x = -Math.PI / 2;
  const rim = new T.Mesh(new T.RingGeometry(.985, 1, 160), mat(.95)); rim.rotation.x = -Math.PI / 2;
  const handle = new T.Mesh(new T.SphereGeometry(1, 16, 12), mat(1, '#ffffff'));
  disc.renderOrder = 40; rim.renderOrder = 41; handle.renderOrder = 42;
  const dotGeo = new T.BufferGeometry();
  const dots = new T.Points(dotGeo, new T.PointsMaterial({color: GREEN, size: 5, sizeAttenuation: false, depthTest: false, transparent: true, opacity: .95, fog: false}));
  dots.renderOrder = 43;
  group.add(disc, rim, handle, dots);
  const baseY = center.y + 25;
  group.position.set(center.x, 0, center.z);

  // ---------- panel ----------
  const panel = document.createElement('div');
  panel.className = 'cover'; panel.hidden = true;
  panel.innerHTML = `
    <div class="cover-head"><small>AREA COVERED</small><button class="cover-x" aria-label="Close area covered" title="Close (G)">×</button></div>
    <label class="cover-r"><span>Radius <b data-c="km"></b> around Europaallee</span><input type="range" min="300" max="9000" step="50" aria-label="Radius around Europaallee in metres"></label>
    <div class="cover-big"><div><b data-c="biz"></b><span>businesses</span></div><div><b data-c="pal"></b><span>pallets a day</span></div></div>
    <div class="cover-share"><span><b data-c="share"></b> of Zürich's demand</span></div>
    <div class="cover-meter"><i data-c="fill"></i><s data-c="be"></s></div>
    <div class="cover-meter-row"><span data-c="status"></span><span>break-even <b data-c="beval"></b></span></div>
    <div class="cover-run"><div><b data-c="hours"></b><span>tunnel runs a day</span></div><div><b data-c="payback"></b><span>payback</span></div></div>
    <div class="cover-split">
      <div><span>Supermarkets</span><b data-c="sm"></b></div>
      <div><span>Restaurants, cafés, hotels, schools, hospitals</span><b data-c="poi"></b></div>
      <div><span>Offices, shops &amp; other businesses</span><b data-c="est"></b></div>
    </div>
    <p class="cover-note">Supermarkets and places from OpenStreetMap. Pallets per place and all other businesses (from building floor area) are our estimates.</p>`;
  document.body.append(panel);
  const c = k => panel.querySelector(`[data-c="${k}"]`), range = panel.querySelector('input');

  let open = false, radius = 2500, shown = 0, dirty = true, anim = null, dragging = false;
  function count() {
    const r2 = radius * radius;
    let sm = 0, smN = 0, poi = 0, poiN = 0, floor = 0; const pos = [];
    for (const r of real) {
      if ((r.x - center.x) ** 2 + (r.z - center.z) ** 2 > r2) continue;
      if (r.kind === 'store') {sm += r.pallets; smN++;} else {poi += r.pallets; poiN++;}
      pos.push(r.x - center.x, terrain.height(r.x, r.z) + 18, r.z - center.z);
    }
    for (let i = 0; i < bx.length; i++) if ((bx[i] - center.x) ** 2 + (bz[i] - center.z) ** 2 <= r2) floor += bArea[i];
    const est = floor * perFloor, estN = floor / FLOOR_PER_BUSINESS;
    return {sm, smN, poi, poiN, est, estN, total: sm + poi + est, n: smN + poiN + estN, pos};
  }
  function render() {
    const d = count();
    c('km').textContent = (radius / 1000).toFixed(1) + ' km';
    c('biz').textContent = int(d.n); c('pal').textContent = int(d.total);
    const share = d.total / cityDemand;
    c('share').textContent = Math.round(Math.min(1, share) * 100) + '%';
    const top = cityDemand;
    c('fill').style.width = Math.min(100, d.total / top * 100) + '%';
    c('be').style.left = breakEvenDay / top * 100 + '%';
    const ok = d.total >= breakEvenDay;
    c('fill').className = ok ? 'good' : d.total >= breakEvenDay * .75 ? 'warn' : 'bad';
    c('status').textContent = ok ? 'Financially viable' : d.total >= breakEvenDay * .75 ? 'Close to break-even' : 'Not viable yet';
    c('status').className = ok ? 'good' : d.total >= breakEvenDay * .75 ? 'warn' : 'bad';
    c('beval').textContent = int(breakEvenDay);
    const hours = Math.min(23.5, d.total / DEFAULTS.ratePerHour);
    const r = hours > 0 ? compute(DEFAULTS, stateFor(DEFAULTS, hours)) : null;
    c('hours').textContent = hours < 1 ? Math.round(hours * 60) + ' min' : hours.toFixed(1) + ' h';
    c('payback').textContent = !r || !Number.isFinite(r.payback) ? 'never' : r.payback >= 100 ? '100+ yrs' : r.payback.toFixed(1) + ' yrs';
    c('payback').className = r && r.payback <= 30 ? 'good' : 'bad';
    c('sm').textContent = `${int(d.smN)} · ${int(d.sm)} pallets`;
    c('poi').textContent = `${int(d.poiN)} · ${int(d.poi)} pallets`;
    c('est').textContent = `~${int(d.estN)} · ${int(d.est)} pallets`;
    dotGeo.setAttribute('position', new T.Float32BufferAttribute(d.pos, 3)); dotGeo.computeBoundingSphere();
    range.value = radius;
  }
  range.oninput = () => {radius = +range.value; dirty = true;};
  panel.querySelector('.cover-x').onclick = () => api.toggle(false);
  panel.addEventListener('keydown', e => e.stopPropagation());

  // Drag the circle's edge to resize; anywhere else the map moves as usual.
  const ray = new T.Raycaster(), ndc = new T.Vector2(), plane = new T.Plane(new T.Vector3(0, 1, 0), -baseY), hit = new T.Vector3();
  const groundAt = e => {const b = canvas.getBoundingClientRect(); ndc.set((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1); ray.setFromCamera(ndc, camera); return ray.ray.intersectPlane(plane, hit) ? Math.hypot(hit.x - center.x, hit.z - center.z) : null;};
  canvas.addEventListener('pointerdown', e => {
    if (!open || e.button !== 0) return;
    const d = groundAt(e); if (d == null || Math.abs(d - radius) > Math.max(120, radius * .07)) return;
    dragging = true; controls.enabled = false; canvas.setPointerCapture?.(e.pointerId); e.stopImmediatePropagation();
  }, {capture: true});
  canvas.addEventListener('pointermove', e => {
    if (!open) return;
    const d = groundAt(e);
    if (dragging && d != null) {radius = Math.max(300, Math.min(9000, d)); dirty = true;}
    canvas.style.cursor = dragging || (d != null && Math.abs(d - radius) <= Math.max(120, radius * .07)) ? 'ew-resize' : '';
  });
  const stop = () => {if (dragging) {dragging = false; controls.enabled = true;}};
  canvas.addEventListener('pointerup', stop); canvas.addEventListener('pointercancel', stop);

  const api = {
    get open() {return open;},
    toggle(on = !open) {
      if (on === open) return; open = on; panel.hidden = !on; group.visible = on;
      anim = {t0: performance.now(), from: on ? 0 : shown, to: on ? radius : 0, grey0: uniforms.coverOn.value, grey1: on ? 1 : 0};
      if (on) dirty = true;
      document.getElementById('cover-btn')?.setAttribute('aria-pressed', String(on));
      onToggle(on);
    },
    update(now) {
      if (!open && !anim) return;   // nothing to do while closed
      if (anim) {
        const k = Math.min(1, (now - anim.t0) / 1100), e = 1 - Math.pow(1 - k, 3);
        uniforms.coverOn.value = anim.grey0 + (anim.grey1 - anim.grey0) * Math.min(1, k * 2);
        shown = anim.from + ((open ? radius : 0) - anim.from) * Math.max(0, (k - .25) / .75) ** .8;   // grey first, then the circle opens
        if (k >= 1) {anim = null; shown = open ? radius : 0; if (!open) group.visible = false;}
      } else if (open) shown += (radius - shown) * .35;
      if (dirty && open) {render(); dirty = false;}
      uniforms.coverRadius.value = shown;
      const s = Math.max(1, shown);
      disc.scale.set(s, s, 1); rim.scale.set(s, s, 1);
      disc.position.y = rim.position.y = baseY;
      handle.position.set(s, baseY, 0); handle.scale.setScalar(Math.max(18, camera.position.distanceTo(controls.target) * .008));
    },
  };
  return api;
}
