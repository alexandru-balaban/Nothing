"""Rebuild the 17 November 2026 Zürich passenger rail replay.

Run python tools/prepare-rail.py --cache DIR --quarters QUARTERS.geojson.
Input quarters must be the city statistical quarters in WGS84. Dependencies:
requests, numpy, scipy, shapely, networkx. Raw transport downloads are national.
"""
import argparse
import csv
import gzip
import io
import json
import math
import zipfile
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

import networkx as nx
import numpy as np
import requests
from scipy.spatial import cKDTree
from shapely import make_valid
from shapely.geometry import LineString, Point, box, shape
from shapely.ops import unary_union

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--cache', type=Path, required=True)
parser.add_argument('--quarters', type=Path, required=True)
args = parser.parse_args()
args.cache.mkdir(parents=True, exist_ok=True)
base = 'https://data.opentransportdata.swiss/dataset/'
ops = {d: base + '2091d9b2-8012-4d70-bf90-214ee6a9b458/resource/' + resource +
       f'/download/2026-11-{d}_istdaten.csv' for d, resource in
       [(16, 'eb657756-cfff-431c-84e5-53e24d001c7e'), (17, '578dcfae-129e-40b6-ba4a-3812a196ea07')]}
gtfs_url = base + '3d2c18f9-9ef1-463f-a249-5c67604efd74/resource/c19fcd23-d911-4a7d-8f61-2d7d4dff23d1/download/gtfs_fp2026_20261114.zip'
overpass = 'https://overpass.osm.ch/api/interpreter'
route_query = 'rel["route"="train"](47.31,8.43,47.44,8.64);'
queries = {
    'approach': 'way["railway"="rail"]["service"!~"."](47.20,8.25,47.56,8.85);',
    'main': 'way["railway"="rail"]["usage"="main"](46.56,7.35,47.88,9.76);',
    'outer': 'way["railway"="rail"]["usage"="branch"](47.04,8.03,47.73,9.06);',
    'relways': route_query + 'way(r)["railway"="rail"];',
    'cityrelations': route_query,
}
bounds = [8.435, 47.305, 8.635, 47.45]
scale = np.array([75330., 111170.])
origin = np.array([8.53, 47.37])
region = box(*((np.array(bounds).reshape(2, 2) - origin) * scale).flatten())
nearby = region.buffer(1800)
diagnostics = Counter()

def cached(name, url, params=None):
    destination = args.cache / name
    if not destination.exists():
        partial = destination.with_suffix('.part')
        with requests.get(url, params=params, stream=True, timeout=(20, 220)) as reply, partial.open('wb') as out:
            reply.raise_for_status()
            for block in reply.iter_content(1024 * 1024):
                out.write(block)
        partial.replace(destination)
    return destination

def archive(day):
    destination = args.cache / f'cst-oprail-{day}.csv.gz'
    if not destination.exists():
        partial = destination.with_suffix('.part')
        with requests.get(ops[day], stream=True, timeout=(20, 150)) as reply, gzip.open(partial, 'wb', compresslevel=2) as out:
            reply.raise_for_status()
            for i, line in enumerate(reply.iter_lines(chunk_size=256*1024)):
                if i == 0 or b';zug;' in line.lower() or b';train;' in line.lower():
                    out.write(line + b'\n')
        partial.replace(destination)
    return destination

def osm(key):
    out = 'out body;' if key == 'cityrelations' else 'out geom;'
    query = '[out:json][timeout:165];' + queries[key] + out
    result = json.loads(cached(f'cst-rail-{key}.json', overpass, {'data': query}).read_text())
    if result.get('remark'):
        raise RuntimeError(result['remark'])
    return result['elements']

# The same metric projection is used for route length, clipping and JS replay.
station_xy, station_names = {}, {}
with zipfile.ZipFile(cached('cst-rail-nov.zip', gtfs_url)) as gtfs:
    for s in csv.DictReader(io.TextIOWrapper(gtfs.open('stops.txt'), 'utf-8-sig')):
        key = s['didok']
        if key and (key not in station_xy or s['location_type'] == '1'):
            station_xy[key] = (np.array([float(s['stop_lon']), float(s['stop_lat'])]) - origin) * scale
            station_names[key] = s['stop_name']
local = {s for s, xy in station_xy.items() if region.covers(Point(xy))}
near = {s for s, xy in station_xy.items() if nearby.covers(Point(xy))}

ways = {w['id']: w for name in ('main', 'outer', 'approach', 'relways') for w in osm(name)}
relations = osm('cityrelations')
coords, edges_by_way = {}, {}
for wid, way in ways.items():
    ids = way['nodes']
    if len(ids) != len(way['geometry']):
        continue  # Swiss extract can include references outside its coverage.
    for n, p in zip(ids, way['geometry']):
        coords[n] = ((p['lon'] - origin[0])*scale[0], (p['lat'] - origin[1])*scale[1])
    edges_by_way[wid] = [(a, b, math.dist(coords[a], coords[b])) for a, b in zip(ids, ids[1:])]

def make_network(wayids, stops):
    graph = nx.Graph()
    for wid in wayids:
        graph.add_weighted_edges_from(edges_by_way.get(wid, ()))
    nodes = sorted(graph)
    stop_nodes = sorted(set(graph) & stops)
    return (graph, cKDTree([coords[n] for n in nodes]) if nodes else None, nodes,
            cKDTree([coords[n] for n in stop_nodes]) if stop_nodes else None, stop_nodes)

def normalize_ref(s):
    return s.upper().replace(' ', '')

relations_by_ref = defaultdict(list)
for r in relations:
    relations_by_ref[normalize_ref(r['tags'].get('ref', ''))].append(r)

@lru_cache(None)
def network(ref):
    if ref == '*':
        return make_network(ways, set())
    rels = relations_by_ref.get(ref, [])
    ids = {m['ref'] for r in rels for m in r['members']
           if m['type'] == 'way' and not m['role'].startswith(('stop', 'platform'))}
    stops = {m['ref'] for r in rels for m in r['members']
             if m['type'] == 'node' and m['role'].startswith('stop')}
    return make_network(ids, stops)

def candidates(xy, tree, nodes, stree, stops):
    # Passenger route stop_position nodes encode actual station platforms.
    # Try several: selecting only the closest parallel track can require a
    # multi-kilometre turnaround at the nearest points.
    if tree is None:
        return []
    if stree is not None:
        distances, indices = stree.query(xy, k=min(15, len(stops)))
        ds, ix = np.atleast_1d(distances), np.atleast_1d(indices)
        if ds[0] < 520:
            return [(float(d), stops[i]) for d,i in zip(ds,ix) if d <= min(530, ds[0]+210)]
    distances, indices = tree.query(xy, k=min(48,len(nodes)))
    ds, ix = np.atleast_1d(distances), np.atleast_1d(indices)
    return [(float(d), nodes[i]) for d,i in zip(ds,ix) if d <= min(560,ds[0]+110)]

def find_path(ref, a, b):
    graph, tree, nodes, stree, stops = network(ref)
    aa = candidates(station_xy[a], tree, nodes, stree, stops)
    bb = candidates(station_xy[b], tree, nodes, stree, stops)
    if not aa or not bb:
        return None
    # A virtual endpoint can choose any matching platform. No synthetic
    # connector enters the resulting geometry. All retained edges are tracks.
    va, vb = -1, -2
    graph.add_weighted_edges_from([(va,n,3*d) for d,n in aa] + [(n,vb,3*d) for d,n in bb])
    try:
        def estimate(n, goal):
            return 0 if n < 0 else math.dist(coords[n], station_xy[b])
        path = nx.astar_path(graph, va, vb, heuristic=estimate, weight='weight')[1:-1]
    except nx.NetworkXNoPath:
        return None
    finally:
        graph.remove_nodes_from((va,vb))
    if len(path)<2:
        return None
    geom = LineString([coords[n] for n in path]).simplify(2)
    direct = math.dist(station_xy[a], station_xy[b])
    if geom.length > max(direct*2.7, direct+3500):
        return None
    return geom

def ll(xy):
    return [round(float(v), 6) for v in (np.array(xy)/scale + origin)]

colors = {'S': '#77c7d6', 'IC': '#f0ab69', 'IR': '#e5c577', 'RE': '#a5c88b',
          'ICE': '#f1a690', 'EC': '#e7aa97', 'NJ': '#ac9bdd', 'TGV': '#d28fbc', 'RJX': '#cbb6e5'}
lines, line_index = [], {}
failed_pairs = Counter()

@lru_cache(None)
def pieces_for(ref, a, b):
    geom = find_path(ref, a, b)
    basis = 'rail-network' if ref=='*' else 'passenger-route'
    if geom is None:
        basis = 'rail-network'
        geom = find_path('*', a, b)
    if geom is None:
        return None
    # Clip each original rail edge parametrically and retain its original
    # distance offset. A planar polygon intersection could split track at an
    # overpass or reassign distances when a route crosses itself in projection.
    chunks = []
    distance = 0.
    xmin,ymin,xmax,ymax = region.bounds
    for p0,p1 in zip(geom.coords,list(geom.coords)[1:]):
        dx,dy = p1[0]-p0[0], p1[1]-p0[1]
        length = math.hypot(dx,dy)
        lo, hi = 0., 1.
        for delta, slack in ((-dx,p0[0]-xmin),(dx,xmax-p0[0]),(-dy,p0[1]-ymin),(dy,ymax-p0[1])):
            if delta < 0:
                lo = max(lo,slack/delta)
            elif delta > 0:
                hi = min(hi,slack/delta)
            elif slack < 0:
                hi = -1
        if lo < hi and length > 0:
            start, end = distance + lo*length, distance + hi*length
            first, last = (p0[0]+lo*dx,p0[1]+lo*dy),(p0[0]+hi*dx,p0[1]+hi*dy)
            if chunks and abs(chunks[-1][1]-start) < .01:
                chunks[-1][1] = end
                chunks[-1][2].append(last)
            else:
                chunks.append([start,end,[first,last]])
        distance += length
    pieces = []
    for start,end,points in chunks:
        if end-start < 2:
            continue
        x,y = start/distance,end/distance
        path = [ll(pt) for pt in points]
        key = (a, b, tuple(map(tuple, path)))
        if key not in line_index:
            index = line_index[key] = len(lines)
            visible_stops = []
            for sid, on_path, path_index in ((a, x < .000001, 0), (b, y > .999999, len(path)-1)):
                if on_path and sid in local:
                    visible_stops.append(dict(id=sid, name=station_names[sid], pathIndex=path_index,
                                              lon=path[path_index][0], lat=path[path_index][1]))
            lines.append(dict(id=f'p{index}', name=f'{station_names[a]} – {station_names[b]}',
                              path=path, geometryBasis=basis, color='#79acbd', stations=visible_stops))
        pieces.append((line_index[key], x, y))
    return pieces

@lru_cache(None)
def seconds(value):
    if not value:
        return None
    date, time = value.split()
    h, m, *s = [int(n) for n in time.split(':')]
    return (int(date[:2])-17)*86400 + h*3600 + m*60 + (s[0] if s else 0)

def event(row, prefix, schedule):
    status = row[prefix + '_PROGNOSE_STATUS']
    source_time = row[prefix + '_PROGNOSE']
    if source_time and status in ('REAL', 'PROGNOSE', 'GESCHAETZT', 'FORECAST', 'ESTIMATED', ''):
        return seconds(source_time), 0 if status=='REAL' else 1
    return seconds(row[schedule]), 2

def get_records(day):
    rows = defaultdict(list)
    with gzip.open(archive(day), 'rt', encoding='utf-8-sig') as f:
        for r in csv.DictReader(f, delimiter=';'):
            sid = r['BPUIC']
            arr, dep = event(r, 'AN', 'ANKUNFTSZEIT'), event(r, 'AB', 'ABFAHRTSZEIT')
            schedule = (seconds(r['ANKUNFTSZEIT']), seconds(r['ABFAHRTSZEIT']))
            # Raw archive ordering is provider-specific. Sort on published
            # sequence times rather than real times to detect inversions.
            order = next((v for v in (*schedule, arr[0], dep[0]) if v is not None), None)
            if order is None:
                continue
            rows[r['FAHRT_BEZEICHNER']].append((
                order, sid, arr, dep, schedule, r['FAELLT_AUS_TF'].lower() == 'true',
                r['BETREIBER_ABK'], r['LINIEN_TEXT'] or r['VERKEHRSMITTEL_TEXT'], r['VERKEHRSMITTEL_TEXT'],
                r['HALTESTELLEN_NAME'], r['DURCHFAHRT_TF'].lower() == 'true'))
    return rows

stations, station_index = [], {}
def st_index(sid):
    if sid not in station_index:
        station_index[sid] = len(stations)
        stations.append(dict(id=sid, name=station_names[sid], xy=ll(station_xy[sid])))
    return station_index[sid]

def times_intersect_today(t0, t1):
    return 0 <= t1 and t0 < 86400 and t0 <= t1

trips = []
for day in (16, 17):
    rows = get_records(day)
    for tid, records in rows.items():
        if not any(row[1] in near for row in records):
            continue
        records.sort(key=lambda row: row[0])
        # Day-16 journeys can extend beyond 24:00. Drop entirely off-day runs.
        if day == 16 and not any(t is not None and t >= 0 for row in records for t in (row[2][0], row[3][0])):
            continue
        diagnostics['cancelledLocalCalls'] += sum(1 for r in records if r[5] and r[1] in local and 0<=r[0]<86400)
        # Operators may append cancelled stops from an original itinerary to
        # a diverted train. Join the next two operated calls only when their
        # times are reported; infer the track from the network for that gap.
        indexed = [(i,r) for i,r in enumerate(records) if not r[5]]
        if not indexed:
            continue
        gaps = {i for i in range(len(indexed)-1) if indexed[i+1][0] > indexed[i][0]+1}
        records = [r for _,r in indexed]
        op, label, category = records[0][6:9]
        intervals, dwell = [], []
        for i, row in enumerate(records):
            _, sid, arrival, departure, _, cancelled = row[:6]
            t0, ar = arrival if arrival[0] is not None else departure
            t1, dr = departure if departure[0] is not None else arrival
            if sid in local and not row[10] and t0 is not None and times_intersect_today(t0, t1):
                # The archive may have just one terminal event. Do not invent
                # time parked before departure or after arrival.
                following = records[i+1][1] if i+1<len(records) else sid
                dwell.append([t0, t1, st_index(sid), st_index(following) if following in station_xy else st_index(sid), max(ar, dr)])
            if i+1 == len(records):
                continue
            nxt = records[i+1]
            eid = nxt[1]
            if (sid not in near and eid not in near) or sid==eid:
                continue
            start, quality_a = departure
            end, quality_b = nxt[2]
            if start is None or end is None or not times_intersect_today(start, end):
                continue
            if arrival[0] is not None and arrival[0] > start:
                diagnostics['conflictingDepartureLegsOmitted'] += 1
                continue
            if i in gaps and max(quality_a, quality_b) == 2:
                continue
            if end == start or sid not in station_xy or eid not in station_xy:
                diagnostics['unresolvedTimeOrStationLegs'] += 1
                continue
            a, b = sorted([sid, eid])
            rev = sid != a
            pcs = pieces_for('*' if i in gaps else normalize_ref(label), a, b)
            if pcs is None:
                failed_pairs[(label, station_names[a], station_names[b])] += 1
                continue
            for index, u, v in pcs:
                left, right = (1-v, 1-u) if rev else (u,v)
                enter, leave = int(round(start + (end-start)*left)), int(round(start + (end-start)*right))
                if enter >= leave or not times_intersect_today(enter, leave):
                    continue
                intervals.append([enter, leave, index, int(rev), max(quality_a, quality_b), st_index(sid), st_index(eid)])
        if intervals or dwell:
            trips.append(dict(id=f'2026-11-{day}/{tid}', line=label, category=category, operator=op,
                              color=colors.get(category,'#9fc4ce'), headsign=records[-1][9],
                              segments=sorted(intervals), calls=sorted(dwell)))

# Match duplicate operational portions only for the exact same timed movement
# at *both* recorded endpoints; separate trains sharing a platform stay visible.
ranked = sorted(trips, key=lambda t: (-len(t['segments']), t['id']))
seen_segments, seen_calls = set(), set()
for trip in ranked:
    retained = []
    duplicate_endpoints = set()
    for s in trip['segments']:
        signature = (s[0], s[1], s[5], s[6])
        if signature in seen_segments:
            diagnostics['identicalTimedLegsRemoved'] += 1
            duplicate_endpoints.update(((s[0],s[5]), (s[1],s[6])))
        else:
            seen_segments.add(signature)
            retained.append(s)
    trip['segments'] = retained
    calls = []
    for c in trip['calls']:
        key = (c[0], c[1], c[2])
        if key in seen_calls and ((c[0],c[2]) in duplicate_endpoints or (c[1],c[2]) in duplicate_endpoints):
            diagnostics['identicalCallsRemoved'] += 1
            continue
        calls.append(c)
        seen_calls.add(key)
    trip['calls'] = calls
trips = [t for t in ranked if t['calls'] or t['segments']]
trips.sort(key=lambda t: t['id'])
quarters = json.loads(args.quarters.read_text())
# The published WGS84 rounded quarters can contain tiny topological slivers.
polygons = [make_valid(shape(f['geometry'])).buffer(.000015) for f in quarters['features']]
city = unary_union(polygons).buffer(-.000015)
if city.geom_type == 'MultiPolygon':
    city = max(city.geoms, key=lambda g: g.area)
boundary = [[round(x,6),round(y,6)] for x,y in city.simplify(.000035).exterior.coords]
diagnostics['unroutedLegsNearExtent'] = sum(failed_pairs.values())
count_basis = Counter(s[4] for t in trips for s in t['segments'])
count_calls = Counter(c[4] for t in trips for c in t['calls'])
coverage = dict(services=len(trips), lines=len({t['line'] for t in trips}), operators=dict(Counter(t['operator'] for t in trips)),
                stationCalls=sum(count_calls.values()), movementSegments=sum(count_basis.values()),
                movementTiming=dict(zip(['recorded','forecast','scheduled'],[count_basis[i] for i in range(3)])),
                callTiming=dict(zip(['recorded','forecast','scheduled'],[count_calls[i] for i in range(3)])),
                **diagnostics)
output = dict(date='2026-11-17', timezone='Europe/Zurich', serviceDates=['2026-11-16','2026-11-17'],
              source='Swiss Open Data Platform Mobility, Ist-Daten V2 operating-day archives; © OpenStreetMap contributors',
              scope='Passenger services reported in the Swiss operating archive with stops on or near the displayed Zürich extent. The city outline distinguishes municipal from approach traffic. The archive does not provide continuous GPS, unreported trains, freight movements, depot runs or terminal parking durations.',
              geometryNote='Positions interpolate time at constant distance along a mapped passenger-route relation or a plausible route on connected OSM tracks. Terminal and platform tracks, tunnel levels and precise between-stop speeds are uncertain. Unroutable movements are omitted. Service counts refer to operating journey identifiers; coupled sets and timetable continuations cannot always be distinguished.',
              sources=dict(operations=ops[17], previousOperations=ops[16], dataCatalog='https://data.opentransportdata.swiss/dataset/ist-daten-v2',
                           fieldGuide='https://opentransportdata.swiss/en/cookbook/historic-and-statistics-cookbook/actual-data/',
                           timetable=gtfs_url, railwayGeometry='https://www.openstreetmap.org/copyright',
                           extraction=overpass, queries=queries, boundary='https://data.stadt-zuerich.ch/dataset/geo_statistische_quartiere'),
              bounds=bounds, boundary=boundary, coverage=coverage, lines=lines, stations=stations, trips=trips)
destination = Path(__file__).resolve().parents[1] / 'public/data/rail.json'
destination.write_text(json.dumps(output, separators=(',', ':'), ensure_ascii=False))
print(json.dumps(coverage, indent=2))
print('Unmatched station pairs:', failed_pairs.most_common(20))
