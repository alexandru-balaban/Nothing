// Allocate each modeled leg's distance by the fraction of its mapped route in Zürich.
// The map uses simplified lines, so summing their raw lengths would undercount travel.
const boundaryCache = new WeakMap();
const DEG_LON_KM = 75.33;
const DEG_LAT_KM = 111.17;
const latitudeBand = latitude => Math.floor(latitude * 500);

function boundaryClipper(ring) {
  if (!ring?.length) return null;
  if (boundaryCache.has(ring)) return boundaryCache.get(ring);
  const bands = new Map();
  const segmentCache = new Map();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (a[0] === b[0] && a[1] === b[1]) continue;
    const edge = [a, b];
    const first = latitudeBand(Math.min(a[1], b[1]));
    const last = latitudeBand(Math.max(a[1], b[1]));
    for (let band = first; band <= last; band++) {
      if (!bands.has(band)) bands.set(band, []);
      bands.get(band).push(edge);
    }
  }

  function inside(x, y) {
    let interior = false;
    for (const [a, b] of bands.get(latitudeBand(y)) || []) {
      if ((a[1] > y) === (b[1] > y)) continue;
      const crossingX = a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
      if (x < crossingX) interior = !interior;
    }
    return interior;
  }

  function clip(a, b) {
    const key = a[0] + ',' + a[1] + '|' + b[0] + ',' + b[1];
    if (segmentCache.has(key)) return segmentCache.get(key);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const km = Math.hypot(dx * DEG_LON_KM, dy * DEG_LAT_KM);
    const fractions = [0, 1];
    const first = latitudeBand(Math.min(a[1], b[1]));
    const last = latitudeBand(Math.max(a[1], b[1]));
    let edges = bands.get(first) || [];
    if (first !== last) {
      const crossed = new Set(edges);
      for (let band = first + 1; band <= last; band++) {
        for (const edge of bands.get(band) || []) crossed.add(edge);
      }
      edges = crossed;
    }
    // Intersect even when both endpoints are outside: a road can cross a city twice.
    for (const [p, q] of edges) {
      const ex = q[0] - p[0], ey = q[1] - p[1];
      const determinant = dx * ey - dy * ex;
      if (Math.abs(determinant) < 1e-16) continue;
      const px = p[0] - a[0], py = p[1] - a[1];
      const roadFraction = (px * ey - py * ex) / determinant;
      const edgeFraction = (px * dy - py * dx) / determinant;
      if (roadFraction > 0 && roadFraction < 1 && edgeFraction >= 0 && edgeFraction <= 1) {
        fractions.push(roadFraction);
      }
    }
    fractions.sort((x, y) => x - y);
    let insideFraction = 0;
    for (let i = 1; i < fractions.length; i++) {
      const midpoint = (fractions[i] + fractions[i - 1]) / 2;
      if (inside(a[0] + midpoint * dx, a[1] + midpoint * dy)) {
        insideFraction += fractions[i] - fractions[i - 1];
      }
    }
    const result = {km, insideKm: km * insideFraction};
    if (segmentCache.size > 250000) segmentCache.clear();
    segmentCache.set(key, result);
    return result;
  }
  boundaryCache.set(ring, clip);
  return clip;
}

function cityDistance(route, clip) {
  let modeledCityKm = 0;
  for (const span of route.distanceSpans) {
    let length = 0, city = 0;
    for (let i = span.start + 1; i <= span.end; i++) {
      const piece = clip(route.path[i - 1], route.path[i]);
      length += piece.km;
      city += piece.insideKm;
    }
    if (length) modeledCityKm += span.km * city / length;
  }
  return modeledCityKm;
}

function summarize(replay, clip) {
  const summary = {
    motorKm: 0, cityMotorKm: clip ? 0 : null, congestionMinutes: 0, matchedKm: 0,
    motorDriveHours: 0, motorTourHours: 0, meanLeadMinutes: replay.selected.leadMinutes,
    motorTours: 0, truckTours: 0, vanTours: 0, bikeTours: 0, totalPallets: replay.totalPallets,
  };
  for (const tour of replay.routes) {
    if (tour.type === 'bike') {
      summary.bikeTours++;
      continue;
    }
    if (tour.type !== 'truck' && tour.type !== 'van') continue;
    if (tour.type === 'truck') summary.truckTours++;
    else summary.vanTours++;
    summary.motorTours++;
    summary.motorKm += tour.km;
    if (clip) summary.cityMotorKm += cityDistance(tour, clip);
    summary.congestionMinutes += tour.delayMinutes;
    summary.matchedKm += tour.matchedKm;
    summary.motorDriveHours += tour.drivingMinutes / 60;
    summary.motorTourHours += (tour.endMinute - tour.startMinute) / 60;
  }
  return summary;
}

function storeReceipts(replay) {
  const stores = new Map();
  for (const drop of replay.deliveries) {
    if (!stores.has(drop.id)) {
      stores.set(drop.id, {id: drop.id, name: drop.name, pallets: 0, weighted: 0, lastArrival: drop.minute, routes: new Set()});
    }
    const entry = stores.get(drop.id);
    entry.weighted += drop.pallets * drop.leadMinutes;
    entry.pallets += drop.pallets;
    entry.lastArrival = Math.max(entry.lastArrival, drop.minute);
    entry.routes.add(drop.routeId);
  }
  return stores;
}

export function compareRoadImpact(direct, tunnel, boundary) {
  const clip = boundaryClipper(boundary);
  const before = storeReceipts(direct), after = storeReceipts(tunnel);
  // Pick the slowest baseline receiver, independent of whether the design helps it.
  const longest = [...before.values()].sort((a, b) => b.weighted / b.pallets - a.weighted / a.pallets || a.id.localeCompare(b.id))[0];
  const other = longest && after.get(longest.id);
  const store = longest && direct.orders.find(order => order.id === longest.id);
  const exampleDelivery = other ? {
    id: longest.id, name: longest.name, address: store?.address || '', quarter: store?.quarter || '', lon: store?.lon, lat: store?.lat,
    directArrivalMinute: longest.lastArrival, tunnelArrivalMinute: other.lastArrival,
    directLeadMinutes: longest.weighted / longest.pallets, tunnelLeadMinutes: other.weighted / other.pallets,
    directRouteIds: [...longest.routes], tunnelRouteIds: [...other.routes],
  } : null;
  return {direct: summarize(direct, clip), tunnel: summarize(tunnel, clip), exampleDelivery};
}
