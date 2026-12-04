// Directed routes between editable facilities and the fixed city routing matrix.
// Both analyses use the same archived street graph and the same unverified access links.
const LONGITUDE_KM = 75.33, LATITUDE_KM = 111.17;
const metersPerDegree = [LONGITUDE_KM * 1000, LATITUDE_KM * 1000];
const preparedGraphs = new WeakMap();
const distance = (a, b) => Math.hypot((a[0] - b[0]) * LONGITUDE_KM, (a[1] - b[1]) * LATITUDE_KM);

export class MinHeap {
  constructor() { this.items = []; }
  push(value) {
    const entries = this.items;
    let i = entries.length;
    entries.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (entries[parent][0] <= value[0]) break;
      entries[i] = entries[parent];
      i = parent;
    }
    entries[i] = value;
  }
  pop() {
    const entries = this.items, top = entries[0], tail = entries.pop();
    if (!entries.length) return top;
    let i = 0;
    while (2 * i + 1 < entries.length) {
      let child = 2 * i + 1;
      if (child + 1 < entries.length && entries[child + 1][0] < entries[child][0]) child++;
      if (entries[child][0] >= tail[0]) break;
      entries[i] = entries[child];
      i = child;
    }
    entries[i] = tail;
    return top;
  }
}

function prepare(graph) {
  if (preparedGraphs.has(graph)) return preparedGraphs.get(graph);
  const offsets = new Uint32Array(graph.nodes + 1);
  for (let i = 0; i < graph.nodes; i++) offsets[i + 1] = offsets[i] + graph.degree[i];
  const x = new Float64Array(graph.nodes), y = new Float64Array(graph.nodes);
  for (let i = 0; i < graph.nodes; i++) {
    x[i] = graph.coords[2 * i] / graph.units * metersPerDegree[0];
    y[i] = graph.coords[2 * i + 1] / graph.units * metersPerDegree[1];
  }
  const model = {offsets, x, y, cache: new Map()};
  preparedGraphs.set(graph, model);
  return model;
}

function nearest(graph, compiled, point, mode) {
  let best = -1, bestSquared = Infinity;
  const px = (point[0] - graph.origin[0]) * metersPerDegree[0];
  const py = (point[1] - graph.origin[1]) * metersPerDegree[1];
  for (let i = 0; i < graph.nodes; i++) {
    if (!(graph.snap[i] & mode)) continue;
    const dx = px - compiled.x[i], dy = py - compiled.y[i];
    const squared = dx * dx + dy * dy;
    if (squared < bestSquared) { best = i; bestSquared = squared; }
  }
  return {node: best, gapKm: Math.sqrt(bestSquared) / 1000};
}

function shortest(graph, compiled, source, destination, mode) {
  const {x, y, offsets} = compiled;
  const toGoal = node => Math.hypot(x[node] - x[destination], y[node] - y[destination]);
  const pending = new MinHeap();
  const parent = new Int32Array(graph.nodes).fill(-1);
  const traveled = new Float64Array(graph.nodes).fill(Infinity);
  traveled[source] = 0;
  pending.push([toGoal(source), source, 0]);
  while (pending.items.length) {
    const [, node, meters] = pending.pop();
    if (traveled[node] !== meters) continue;
    if (node === destination) break;
    for (let i = offsets[node]; i < offsets[node + 1]; i++) {
      const edge = graph.edgesWithMode[i];
      if (!(edge & mode)) continue;
      const next = Math.floor(edge / 4);
      const nextMeters = meters + Math.hypot(x[node] - x[next], y[node] - y[next]);
      if (nextMeters >= traveled[next]) continue;
      traveled[next] = nextMeters;
      parent[next] = node;
      pending.push([nextMeters + toGoal(next), next, nextMeters]);
    }
  }
  if (!Number.isFinite(traveled[destination])) return null;
  const path = [];
  for (let node = destination; node >= 0; node = parent[node]) {
    path.push([graph.origin[0] + graph.coords[2 * node] / graph.units, graph.origin[1] + graph.coords[2 * node + 1] / graph.units]);
  }
  return {path: path.reverse(), km: traveled[destination] / 1000};
}

export function routedAccess(graph, point, anchor, bike = false) {
  if (!graph) return null;
  const compiled = prepare(graph), mode = bike ? 2 : 1;
  const key = [point[0],point[1],anchor.index,mode].join('/');
  if (compiled.cache.has(key)) return compiled.cache.get(key);
  const {node, gapKm} = nearest(graph, compiled, point, mode);
  const target = graph.anchorNodes[bike ? 1 : 0][anchor.index];
  if (node < 0 || target == null) return null;
  const out = shortest(graph, compiled, node, target, mode);
  const back = shortest(graph, compiled, target, node, mode);
  if (!out || !back) return null;
  const anchorPoint = [anchor.lon, anchor.lat];
  const anchorGap = distance(anchorPoint, out.path.at(-1));
  const result = {
    kind: 'regional-road', connectorKm: gapKm, roadKm: (out.km + back.km) / 2,
    outboundKm: out.km + gapKm + anchorGap, inboundKm: back.km + gapKm + anchorGap,
    outbound: [point, ...out.path, anchorPoint], inbound: [anchorPoint, ...back.path, point],
  };
  if (compiled.cache.size > 160) compiled.cache.clear();
  compiled.cache.set(key, result);
  return result;
}
