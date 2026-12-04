// 3D particle layer: truck routes (A) morph into tunnel + last-mile starburst (B).
import * as THREE from 'three';
import STORES from './stores.json';

export const ORIGIN = new THREE.Vector3(13, 0, -140);
export const TUNNEL_IN = new THREE.Vector3(0, 2.5, -140);
export const HUB = new THREE.Vector3(0, 0, 22);
const lerp = (a, b, t) => a + (b - a) * t;
export const STORE_PTS = STORES.map(([lon, lat]) => new THREE.Vector3((lon - 8.533) / 0.0625 * 46, 0, 28 + (47.426 - lat) / 0.1 * 66));

let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function path(pts) {
  const seg = []; let L = 0;
  for (let i = 1; i < pts.length; i++) {const d = pts[i].distanceTo(pts[i - 1]); seg.push(d); L += d;}
  return (t, out) => {
    t = ((t % 1) + 1) % 1; let r = t * L;
    for (let i = 0; i < seg.length; i++) {if (r <= seg[i]) return out.lerpVectors(pts[i], pts[i + 1], seg[i] ? r / seg[i] : 0); r -= seg[i];}
    return out.copy(pts[pts.length - 1]);
  };
}
function arc(a, b, lift, n = 18) {const p = []; for (let i = 0; i <= n; i++) {const t = i / n, v = new THREE.Vector3().lerpVectors(a, b, t); v.y += Math.sin(t * Math.PI) * lift; p.push(v);} return p;}

// A: 22 truck tours from the consolidation hub along the motorway into store clusters
const byAngle = [...STORE_PTS].sort((a, b) => Math.atan2(a.z - 60, a.x) - Math.atan2(b.z - 60, b.x));
const routesA = [];
for (let k = 0; k < 22; k++) {
  const lane = (k % 4 - 1.5) * 1.6;
  const grp = byAngle.filter((_, i) => i % 22 === k).sort((a, b) => a.z - b.z);
  const entry = new THREE.Vector3(ORIGIN.x + lane, .4, 10);
  const pts = [new THREE.Vector3(ORIGIN.x + lane, .4, ORIGIN.z), entry, ...arc(entry, grp[0], 2, 8).slice(1), ...grp.slice(1).map(p => p.clone().setY(.4))];
  routesA.push(path([...pts, ...[...pts].reverse().slice(1)]));
}
// B: tunnel stream + 98 short last-mile tours from the hub
const tunnel = path([TUNNEL_IN, new THREE.Vector3(0, 2.5, 14), new THREE.Vector3(0, 1.2, 20)]);
const routesB = [], kinds = [];
for (let k = 0; k < 98; k++) {
  const kind = k < 2 ? 'truck' : k < 71 ? 'van' : 'bike';
  const a = byAngle[(k * 5) % byAngle.length], b = byAngle[(k * 5 + 1) % byAngle.length];
  const s = kind === 'bike' ? .6 : 1;
  const pa = new THREE.Vector3().lerpVectors(HUB, a, s).setY(.4), pb = new THREE.Vector3().lerpVectors(HUB, b, s).setY(.4);
  routesB.push(path([HUB.clone().setY(.4), ...arc(HUB, pa, 3, 10).slice(1), pb, ...arc(pb, HUB, 3, 10).slice(1)]));
  kinds.push(kind);
}
const C = {truck: new THREE.Color('#ff6a4d'), tunnel: new THREE.Color('#36D399'), van: new THREE.Color('#c9f5d9'), bike: new THREE.Color('#64d4e0'), ltruck: new THREE.Color('#f2c46b'), store: new THREE.Color('#dfe7e3')};

export function createParticles(scene, count) {
  const N = count, geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.NormalBlending,
    uniforms: {opacity: {value: 1}, scale: {value: 600}},
    vertexShader: `attribute float size; varying vec3 vColor; varying float vFog; uniform float scale;
      void main(){ vColor=color; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=size*scale/(-mv.z); gl_Position=projectionMatrix*mv; vFog=smoothstep(180.0,460.0,-mv.z); }`,
    fragmentShader: `varying vec3 vColor; varying float vFog; uniform float opacity;
      void main(){ vec2 c=gl_PointCoord-.5; float d=length(c); if(d>.5) discard; float a=smoothstep(.5,.1,d); gl_FragColor=vec4(vColor, a*opacity*(1.0-vFog*.85)); }`,
    vertexColors: true
  });
  const points = new THREE.Points(geo, material); points.frustumCulled = false; scene.add(points);
  const P = [];
  for (let i = 0; i < N; i++) {
    const isStore = i < STORE_PTS.length * 3;
    const ka = Math.floor(rnd() * 98);
    const tun = !isStore && i % 100 < 34;
    const a = isStore ? null : routesA[i % 22], b = isStore ? null : tun ? tunnel : routesB[ka];
    const cb = isStore ? C.store : tun ? C.tunnel : C[kinds[ka] === 'truck' ? 'ltruck' : kinds[ka]];
    const r = 22 + rnd() * 52, th = rnd() * Math.PI * 2, ph = (rnd() - .5) * 1.4;
    P.push({a, b, cb, store: isStore ? STORE_PTS[i % STORE_PTS.length] : null, ua: rnd(), ub: rnd(), spd: .012 + rnd() * .02,
      sc: new THREE.Vector3(14 + Math.cos(th) * r, 16 + Math.sin(ph) * 18 + rnd() * 8, 20 + Math.sin(th) * r * .9),
      gx: (i % 80) / 80, gy: Math.floor(i / 80) / Math.ceil(N / 80), size: isStore ? 2.1 : 1.05 + rnd() * .8, j: rnd()});
  }
  const ea = new THREE.Vector3(), eb = new THREE.Vector3(), tmp = new THREE.Vector3(), cA = new THREE.Color(), cB = new THREE.Color();
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, out = t => 1 - Math.pow(1 - t, 3);
  let shape = 1, morph = null, grid = null;
  // grid: a flat dot-matrix sheet laid over the map, resolving into the current shape
  function gridPos(p, o) {return o.set(lerp(-70, 70, p.gx), .2, lerp(-150, 100, p.gy));}
  return {
    points, material,
    setShape(s, animate) {if (s === shape && !morph) return; if (!animate) {shape = s; morph = null; return;} morph = {from: shape, to: s, t0: performance.now()}; shape = s;},
    resolveFromGrid(animate) {grid = animate ? {t0: performance.now()} : null;},
    setScale(px) {material.uniforms.scale.value = px;},
    update(t, opacity) {
      material.uniforms.opacity.value = opacity;
      points.visible = opacity > .01;
      if (!points.visible) return;
      let m = 1, g = 1;
      if (morph) {m = Math.min(1, (performance.now() - morph.t0) / 1700); if (m >= 1) morph = null;}
      if (grid) {g = Math.min(1, (performance.now() - grid.t0) / 2000); if (g >= 1) grid = null;}
      for (let i = 0; i < N; i++) {
        const p = P[i];
        let x, c;
        if (p.store) {tmp.copy(p.store).setY(.3 + Math.sin(t * 2 + p.j * 9) * .05); c = C.store;}
        else {
          const A = p.a(p.ua + t * p.spd * .3, ea), B = p.b(p.ub + t * p.spd * (p.b === tunnel ? .25 : .55), eb);
          const fromIsA = morph ? morph.from === 0 : shape === 0;
          if (!morph) {tmp.copy(shape === 0 ? A : B); c = shape === 0 ? C.truck : p.cb;}
          else {
            const S0 = fromIsA ? A : B, S1 = fromIsA ? B : A, c0 = fromIsA ? C.truck : p.cb, c1 = fromIsA ? p.cb : C.truck;
            if (m < .32) {tmp.lerpVectors(S0, p.sc, out(m / .32)); c = c0;}
            else if (m < .44) {const d = (m - .32) / .12; tmp.copy(p.sc); tmp.x += Math.sin(t * 3 + p.ua * 9) * 2 * d; tmp.y += Math.cos(t * 3 + p.ub * 9) * 2 * d; c = cA.copy(c0).lerp(c1, d * .4);}
            else {tmp.lerpVectors(p.sc, S1, ease((m - .44) / .56)); c = cA.copy(c0).lerp(c1, .4 + .6 * ease((m - .44) / .56));}
          }
        }
        if (g < 1) {
          const k = Math.min(1, Math.max(0, (g * 1.5 - p.gy * .5)));
          gridPos(p, eb); tmp.lerpVectors(eb, tmp, ease(k));
          c = cB.copy(C.tunnel).multiplyScalar(.55).lerp(c, ease(k));
        }
        pos[i * 3] = tmp.x; pos[i * 3 + 1] = tmp.y; pos[i * 3 + 2] = tmp.z;
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
        size[i] = p.size * (g < 1 ? .8 + .4 * g : 1);
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.attributes.size.needsUpdate = true;
    }
  };
}
