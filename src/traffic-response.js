// Intersect modeled motor tours with the cross-section of a directional road counter.
// Coordinates use a local Zürich metre grid, adequate for the short matching distances.
const METRES_LON = 75330;
const METRES_LAT = 111170;
const CELL_METRES = 350;
export const gateTolerance = Object.freeze({halfWidthMetres: 16, headingDegrees: 30, maxSnapMetres: 40});
const minimumCosine = Math.cos(gateTolerance.headingDegrees * Math.PI / 180);
const xy = (lon, lat) => [(lon - 8.53) * METRES_LON, (lat - 47.38) * METRES_LAT];
const indexes = new WeakMap();

function gateFor(section, station) {
  if (section.headingMethod !== 'modeled from detector direction') return null;
  const [sx, sy] = xy(station.lon, station.lat);
  let nearest = null;
  for (let i = 1; i < section.path.length; i++) {
    const [ax, ay] = xy(...section.path[i - 1]), [bx, by] = xy(...section.path[i]);
    const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy);
    if (!length) continue;
    const t = Math.max(0, Math.min(1, ((sx - ax) * dx + (sy - ay) * dy) / (length * length)));
    const x = ax + dx * t, y = ay + dy * t, offset = Math.hypot(x - sx, y - sy);
    if (!nearest || offset < nearest.offset) nearest = {x, y, ux: dx / length, uy: dy / length, offset};
  }
  if (!nearest || nearest.offset > gateTolerance.maxSnapMetres) return null;
  return {...nearest, section, station};
}

function cell(value) {return Math.floor(value / CELL_METRES);}
function indexFor(traffic) {
  if (indexes.has(traffic)) return indexes.get(traffic);
  const stations = new Map(traffic.stations.map(s => [s.id, s]));
  const buckets = new Map(), candidates = [];
  for (const section of traffic.corridors) {
    const station = stations.get(section.stationId);
    const gate = station && gateFor(section, station);
    if (gate) candidates.push(gate);
  }
  // Some station labels resolve to nearly identical inferred directions. Omit both
  // when the same vehicle could satisfy both gates at one physical detector.
  const ambiguousCosine = Math.cos(2 * gateTolerance.headingDegrees * Math.PI / 180);
  const gates = candidates.filter(g => !candidates.some(other => other !== g && other.station.id === g.station.id &&
    Math.hypot(g.x - other.x, g.y - other.y) <= 2 * gateTolerance.halfWidthMetres &&
    g.ux * other.ux + g.uy * other.uy >= ambiguousCosine));
  for (const gate of gates) {
    const key = cell(gate.x) + '/' + cell(gate.y);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(gate);
  }
  const index = {gates, buckets, eligibleSites: new Set(gates.map(g => g.station.id)).size};
  indexes.set(traffic, index);
  return index;
}

function countCrossings(routes, index, counts, world) {
  const radius = gateTolerance.halfWidthMetres;
  let motorTours = 0, matchedTours = 0;
  for (const route of routes) {
    if (route.type !== 'truck' && route.type !== 'van') continue;
    motorTours++;
    let matched = false, mappedMetres = 0;
    const lastCrossing = new Map();
    const events = route.timeline;
    for (let i = 1; i < events.length; i++) {
      const a = events[i - 1], b = events[i];
      if (!b.mappedRoad || b.minute <= a.minute || b.minute < 0 || a.minute >= 1440) continue;
      const [ax, ay] = xy(a.lon, a.lat), [bx, by] = xy(b.lon, b.lat);
      const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy);
      if (!length) continue;
      const startMetres = mappedMetres;
      mappedMetres += length;
      for (let x = cell(Math.min(ax, bx) - radius); x <= cell(Math.max(ax, bx) + radius); x++) {
        for (let y = cell(Math.min(ay, by) - radius); y <= cell(Math.max(ay, by) + radius); y++) {
          for (const gate of index.buckets.get(x + '/' + y) || []) {
            const forward = dx * gate.ux + dy * gate.uy;
            if (forward < length * minimumCosine) continue;
            const ahead = (ax - gate.x) * gate.ux + (ay - gate.y) * gate.uy;
            // Assign a crossing at a shared vertex only to the edge arriving there.
            if (ahead >= 0 || ahead + forward < 0) continue;
            const fraction = -ahead / forward;
            const lateral = -(ax + dx * fraction - gate.x) * gate.uy + (ay + dy * fraction - gate.y) * gate.ux;
            if (Math.abs(lateral) > radius) continue;
            const hour = Math.floor((a.minute + (b.minute - a.minute) * fraction) / 60);
            if (hour < 0 || hour > 23) continue;
            // Suppress a tiny back-and-forth wiggle at a stop, retaining genuine return visits.
            const chainage = startMetres + fraction * length;
            if (chainage - (lastCrossing.get(gate.station.id) ?? -Infinity) < 2 * radius) continue;
            lastCrossing.set(gate.station.id, chainage);
            const key = gate.section.id + '/' + hour;
            if (!counts.has(key)) counts.set(key, {gate, hour, direct: 0, tunnel: 0});
            counts.get(key)[world]++;
            matched = true;
          }
        }
      }
    }
    if (matched) matchedTours++;
  }
  return {motorTours, matchedTours};
}

/** Measured detector-hour passages D; road case calibrated to D; tunnel case D - direct + tunnel.
 * Exclude any direction-hour where the direct modeled freight would exceed measured passages.
 * The returned rows are directional crossings, which cannot be summed as unique city trips.
 */
export function estimateTrafficResponse(traffic, snapshot) {
  if (!traffic?.corridors || !traffic.stations || !snapshot?.direct?.routes || !snapshot?.tunnel?.routes) return null;
  const index = indexFor(traffic), counts = new Map();
  const direct = countCrossings(snapshot.direct.routes, index, counts, 'direct');
  const tunnel = countCrossings(snapshot.tunnel.routes, index, counts, 'tunnel');
  const adjustmentByDirection = new Map(), rows = [], sites = new Set();
  let inconsistentHours = 0;
  for (const {gate, hour, direct, tunnel} of counts.values()) {
    const observed = gate.section.series[hour];
    if (!Number.isFinite(observed) || observed < direct) {
      inconsistentHours++;
      continue;
    }
    const background = observed - direct;
    const row = {sectionId: gate.section.id, stationId: gate.station.id, stationName: gate.station.name,
      direction: gate.section.directionLabel, lon: 8.53 + gate.x / METRES_LON, lat: 47.38 + gate.y / METRES_LAT,
      hour, observed, direct, tunnel, modeled: background + tunnel, change: tunnel - direct};
    rows.push(row);
    sites.add(row.stationId);
    // Sample this one common residual background on both maps so replayed freight is separate.
    if (!adjustmentByDirection.has(row.sectionId)) adjustmentByDirection.set(row.sectionId, [...gate.section.series]);
    adjustmentByDirection.get(row.sectionId)[hour] = background;
  }
  rows.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || b.direct + b.tunnel - a.direct - a.tunnel ||
    a.hour - b.hour || a.sectionId.localeCompare(b.sectionId));
  return {rows, largest: rows[0] || null, matchedSites: sites.size, eligibleSites: index.eligibleSites,
    observedSites: traffic.stations.length, eligibleDirections: index.gates.length,
    inconsistentHours, direct, tunnel, adjustmentByDirection};
}
