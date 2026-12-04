// Replay the operating-day archive in Europe/Zurich civil time. Each leg stores
// its entry and exit seconds at the geographic edge of the displayed network.
const cache = new WeakMap();
const LON_METRES = 75330;
const LAT_METRES = 111170;
const timing = ['recorded', 'forecast', 'scheduled'];

function insideBoundary([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
  }
  return inside;
}

function prepare(data) {
  if (cache.has(data)) return cache.get(data);
  const tracks = data.lines.map(line => {
    const distances = [0];
    for (let i = 1; i < line.path.length; i++) {
      const a = line.path[i - 1], b = line.path[i];
      distances.push(distances[i - 1] + Math.hypot((b[0] - a[0]) * LON_METRES, (b[1] - a[1]) * LAT_METRES));
    }
    return {line, distances};
  });
  // Only inspect journeys with at least one event in the requested minute.
  const buckets = Array.from({length: 1440}, () => []);
  for (const trip of data.trips) {
    const occupied = new Set();
    for (const [start, end] of [...trip.segments, ...trip.calls]) {
      const first = Math.max(0, Math.floor(start / 60));
      const last = Math.min(1439, Math.floor(end / 60));
      for (let minute = first; minute <= last; minute++) occupied.add(minute);
    }
    for (const minute of occupied) buckets[minute].push(trip);
  }
  const prepared = {buckets, tracks};
  cache.set(data, prepared);
  return prepared;
}

function pointOnTrack(track, fraction, reverse) {
  const {line, distances} = track;
  const d = distances.at(-1) * Math.min(1, Math.max(0, reverse ? 1 - fraction : fraction));
  let low = 1, high = distances.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (distances[middle] < d) low = middle + 1;
    else high = middle;
  }
  const a = line.path[low - 1], b = line.path[low];
  const t = (d - distances[low - 1]) / (distances[low] - distances[low - 1] || 1);
  const dx = (b[0] - a[0]) * LON_METRES, dy = (b[1] - a[1]) * LAT_METRES;
  const bearing = (360 + (reverse ? 180 : 0) + Math.atan2(dx, dy) * 180 / Math.PI) % 360;
  return {lon: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, bearing, pathKey: line.id};
}

export function passengerTrainsAt(data, minute) {
  if (!data?.stations || !Number.isFinite(minute) || minute < 0 || minute >= 1440) return [];
  const {buckets, tracks} = prepare(data);
  const now = minute * 60, output = [];
  for (const trip of buckets[Math.floor(minute)]) {
    const call = trip.calls.find(c => c[0] <= now && now <= c[1]);
    const leg = trip.segments.find(s => s[0] <= now && now <= s[1]);
    let location, station, nextStation, quality;
    if (call) {
      [, , station, nextStation, quality] = call;
      // Use the stop position of the connected departure or arrival track.
      const departing = trip.segments.find(s => s[5] === station && Math.abs(s[0] - call[1]) <= 1);
      const arriving = trip.segments.find(s => s[6] === station && Math.abs(s[1] - call[0]) <= 1);
      const adjacent = departing || arriving;
      if (adjacent) location = pointOnTrack(tracks[adjacent[2]], departing ? 0 : 1, adjacent[3]);
      else {
        const [lon, lat] = data.stations[station].xy;
        location = {lon, lat, bearing: 0, pathKey: null};
      }
    } else if (leg) {
      const [from, to, index, reverse] = leg;
      [, , , , quality, station, nextStation] = leg;
      location = pointOnTrack(tracks[index], (now - from) / (to - from), reverse);
    } else continue;
    output.push({...location, id: trip.id, line: trip.line, headsign: trip.headsign, operator: trip.operator,
      color: trip.color, category: trip.category, atStation: Boolean(call), timingBasis: timing[quality],
      station: data.stations[station].name, nextStation: data.stations[nextStation].name,
      inCity: insideBoundary([location.lon, location.lat], data.boundary)});
  }
  return output;
}
