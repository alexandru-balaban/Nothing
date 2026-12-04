"""Cache an illustrative regional driving route for the reference consolidation point.

Run python tools/prepare-regional-road.py. The scenario retains its independent
39 km one-way distance assumption. The car routing profile supplies road shapes.
"""
import json
from datetime import date
from math import hypot
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = [8.035, 47.392]
GATEWAY = [8.427205, 47.367799]
coordinates = ';'.join(','.join(map(str, point)) for point in [ORIGIN, GATEWAY, ORIGIN])
url = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/' + coordinates + '?' + urlencode({
    'geometries': 'geojson', 'steps': 'true', 'overview': 'false', 'continue_straight': 'false',
})
request = Request(url, headers={'User-Agent':'Zurich freight research simulator (https://github.com/alexandru-balaban/Nothing)'})
with urlopen(request, timeout=30) as response:
    response_data = json.load(response)
    legs = response_data['routes'][0]['legs']

def simplify(path, tolerance_km=0.005):
    """Preserve endpoints, removing bends smaller than five metres on the screen map."""
    points = [(lon*75.33, lat*111.17) for lon, lat in path]
    keep = {0, len(path)-1}
    intervals = [(0,len(path)-1)]
    while intervals:
        lo, hi = intervals.pop()
        x,y = points[lo]
        dx,dy = points[hi][0]-x, points[hi][1]-y
        squared = dx*dx+dy*dy
        furthest = tolerance_km
        split = None
        for j in range(lo+1,hi):
            ax,ay = points[j][0]-x, points[j][1]-y
            t = min(1,max(0,(ax*dx+ay*dy)/squared)) if squared else 0
            distance = hypot(ax-t*dx,ay-t*dy)
            if distance > furthest:
                furthest, split = distance, j
        if split is not None:
            keep.add(split)
            intervals.extend([(lo,split),(split,hi)])
    return [path[i] for i in sorted(keep)]


def section(leg, start, end):
    path = [start]
    for step in leg['steps']:
        for point in step['geometry']['coordinates']:
            if point != path[-1]:
                path.append(point)
    if end != path[-1]:
        path.append(end)
    return {'path': simplify(path), 'mappedKm': leg['distance'] / 1000}

result = {
    'origin': ORIGIN, 'gateway': GATEWAY, 'originSnapKm': response_data['waypoints'][0]['distance']/1000,
    'outbound': section(legs[0], ORIGIN, GATEWAY),
    'inbound': section(legs[1], GATEWAY, ORIGIN),
    'retrieved': date.today().isoformat(), 'query': url,
    'source': '© OpenStreetMap contributors, ODbL. FOSSGIS OSRM car profile.',
    'provider': 'https://routing.openstreetmap.de/about.html',
    'map': 'https://www.openstreetmap.org/',
    'note': 'Mapped driving alignment with short endpoint connectors. Truck height, weight and loading restrictions have not been verified.',
}
(ROOT / 'public/data/regional-road.json').write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
