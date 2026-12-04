"""Build the offline OSM access graph for moved facilities in the Swiss planning region.

Run from any directory: python tools/prepare-access-network.py
Dependencies: requests, numpy, scipy, shapely. Roads © OpenStreetMap contributors, ODbL.
"""
import gzip
import json
from collections import Counter
from datetime import date
from pathlib import Path

import numpy as np
import requests
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from shapely.geometry import LineString

DATA = Path(__file__).resolve().parents[1] / 'public/data'
SOURCE = 'https://overpass.osm.ch/api/interpreter'
THROUGH = 'motorway|trunk|primary|secondary|tertiary|unclassified|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link'
CITY = THROUGH + '|residential|living_street|service|cycleway'
REGION_BOX = '47.10,7.50,47.65,8.80'
CITY_BOX = '47.302,8.391,47.449,8.632'
WEST_BOX = '47.32,7.98,47.47,8.409'
LOCAL = 'residential|living_street|service|cycleway'
SCALE = np.array([75330, 111170])
LICENSE = 'https://www.openstreetmap.org/copyright'


def extract(name, classes, bounds):
    cache = Path('/tmp') / name
    if not cache.exists():
        query = f'[out:json][timeout:150];way["highway"~"^({classes})$"]({bounds});out geom;'
        response = requests.get(SOURCE, params={'data': query}, timeout=175)
        response.raise_for_status()
        cache.write_bytes(response.content)
    return json.loads(cache.read_bytes())['elements']


def permissions(tags):
    deny = {'private', 'no'}
    if tags.get('access') in deny or tags.get('area') == 'yes' or tags.get('service') in {'parking_aisle','driveway','drive-through'}:
        return 0, 0, 0
    road = tags['highway']
    motorway = road in {'motorway','motorway_link','trunk','trunk_link'} or tags.get('motorroad') == 'yes'
    implicit = tags.get('junction') in {'roundabout','circular'} or road in {'motorway','motorway_link'}
    oneway = tags.get('oneway','yes' if implicit else 'no')
    bike_oneway = tags.get('oneway:bicycle', oneway)
    if any('opposite' in tags.get(k,'') for k in ['cycleway','cycleway:left','cycleway:right']):
        bike_oneway = 'no'
    motor = road != 'cycleway' and tags.get('motor_vehicle',tags.get('vehicle')) not in deny and tags.get('hgv') not in deny
    bike = not motorway and tags.get('bicycle') not in deny
    mask = int(motor) | (2 * int(bike))
    forward = int(motor and oneway != '-1') | (2 * int(bike and bike_oneway != '-1'))
    reverse = int(motor and oneway not in {'yes','true','1'}) | (2 * int(bike and bike_oneway not in {'yes','true','1'}))
    return forward, reverse, 0 if motorway else mask


ways = {w['id']: w for w in extract('cst-regional-access-ways.json', THROUGH, REGION_BOX)}
ways.update({w['id']: w for w in extract('cst-access-west-locals.json', LOCAL, WEST_BOX)})
ways.update({w['id']: w for w in extract('cst_drive_ways.json', CITY, CITY_BOX)})
ways = [(w, permissions(w['tags'])) for w in ways.values()]
ways = [(w, masks) for w, masks in ways if masks[0] or masks[1]]
count = Counter(n for way, _ in ways for n in way['nodes'])
ids = {}
coords = []
snap = []
edges = {}


def node(osm_id, point, allowed):
    if osm_id not in ids:
        ids[osm_id] = len(coords)
        coords.append([point['lon'], point['lat']])
        snap.append(0)
    index = ids[osm_id]
    snap[index] |= allowed
    return index


for way, (forward, reverse, allowed) in ways:
    nodes, points = way['nodes'], way['geometry']
    start = 0
    for end in range(1, len(nodes)):
        if end < len(nodes)-1 and count[nodes[end]] == 1:
            continue
        # Preserve all OSM junctions and the road curvature to 5 m. Retain a
        # node at least every 100 m of existing geometry for facility snapping.
        block = points[start:end+1]
        if None not in block:
            xy = [(p['lon']*SCALE[0], p['lat']*SCALE[1]) for p in block]
            bends = set(LineString(xy).simplify(5.0).coords) if len(xy)>2 else set(xy)
            previous = node(nodes[start], block[0], allowed)
            walked = 0
            for j in range(1,len(xy)):
                walked += np.hypot(xy[j][0]-xy[j-1][0],xy[j][1]-xy[j-1][1])
                if xy[j] not in bends and walked < 100:
                    continue
                current = node(nodes[start+j], block[j], allowed)
                if current != previous:
                    if forward:
                        edges[previous,current] = edges.get((previous,current),0) | forward
                    if reverse:
                        edges[current,previous] = edges.get((current,previous),0) | reverse
                previous, walked = current, 0
        start = end

# Snapping to the main strongly connected component guarantees a return route.
size = len(coords)
xy = np.array(coords)
source, target = np.asarray(list(edges),dtype=np.int32).T
flags = np.asarray(list(edges.values()), dtype=np.uint8)
snappable = np.array(snap, dtype=np.uint8)
for mode in [1,2]:
    mask = (flags & mode) != 0
    graph = coo_matrix((np.ones(mask.sum(),dtype=bool),(source[mask],target[mask])),shape=(size,size)).tocsr()
    _, labels = connected_components(graph, directed=True, connection='strong')
    main = labels == np.bincount(labels).argmax()
    snappable[~main] &= 255 ^ mode
    flags[~(main[source] & main[target])] &= 255 ^ mode

use = flags != 0
source, target, flags = source[use], target[use], flags[use]
order = np.lexsort((target, source))
source,target,flags = source[order],target[order],flags[order]
counts = np.bincount(source,minlength=size)
anchors = sorted(json.loads((DATA/'hubs.json').read_text()) + json.loads((DATA/'stores.json').read_text()),key=lambda a:a['index'])
anchor_xy = np.array([[a['lon'],a['lat']] for a in anchors])*SCALE
anchor_nodes = []
for mode in [1,2]:
    allowed = np.flatnonzero(snappable & mode)
    _, local = cKDTree(xy[allowed]*SCALE).query(anchor_xy)
    anchor_nodes.append(allowed[local].tolist())

# Integer centimetre-scale coordinates and CSR adjacency keep the offline archive small.
coords_int = np.rint((xy - np.array([7.50,47.10]))*1e6).astype(int)
result = dict(source='© OpenStreetMap contributors',license=LICENSE,provider=SOURCE,fetched=date.today().isoformat(),
              region=REGION_BOX,city=CITY_BOX,west=WEST_BOX,regionClasses=THROUGH,cityClasses=CITY,westClasses=LOCAL,nodes=size,edges=len(source),
              origin=[7.5,47.1],units=1000000,coords=coords_int.ravel().tolist(),snap=snappable.tolist(),
              degree=counts.tolist(),edgesWithMode=(target.astype(np.int64)*4+flags).tolist(),anchorNodes=anchor_nodes)
with gzip.GzipFile(DATA/'access-network.gz','wb',compresslevel=8,mtime=0) as output:
    output.write(json.dumps(result,separators=(',',':')).encode())
print(size,'nodes,',len(source),'directed edges; bytes:',(DATA/'access-network.gz').stat().st_size)
