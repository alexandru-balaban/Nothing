"""Build offline WGS84 routing tables from the supplied store and planning GeoJSONs.

Usage: python tools/prepare-network.py [data-inputs] [/tmp/cst_drive_ways.json]
Requires requests, numpy, scipy, shapely. OSM data © OpenStreetMap contributors, ODbL.
"""
import json
import gzip
import sys
from collections import Counter
from pathlib import Path

import numpy as np
import requests
from shapely.geometry import LineString, Point, shape
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

root = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "data-inputs"
target = Path(__file__).resolve().parents[1] / "public/data"
target.mkdir(parents=True, exist_ok=True)
raw = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("/tmp/cst_drive_ways.json")
if not raw.exists():
    tags = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|cycleway|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link"
    query = f'[out:json][timeout:85];way["highway"~"^({tags})$"](47.302,8.391,47.449,8.632);out geom;'
    response = requests.get("https://overpass.osm.ch/api/interpreter", params={"data": query}, timeout=120)
    response.raise_for_status()
    raw.write_bytes(response.content)
with raw.open() as file:
    ways = json.load(file)["elements"]
stores = []
for feature in json.loads((root / "zurich_supermarket_points.geojson").read_text())["features"]:
    p = feature["properties"]
    lon, lat = feature["geometry"]["coordinates"]
    address = " ".join(filter(None,[p.get("addr:street"),p.get("addr:housenumber")]))
    stores.append(dict(id=f"osm-{p['osm_id']}", name=p["name"] or p["brand"] or 'Supermarket',
                       brand=p["brand"] or "", lon=lon,lat=lat,district=p['district_id'],quarter=p['quarter_name'],address=address))
hubs = []
settings = {"Zürich Zentrum":("zentrum",205,46), "Zürich Oerlikon":("oerlikon",150,50), "Urdorf":("urdorf",110,36)}
for feature in json.loads((root / "zurich_hub_planning_areas.geojson").read_text())["features"]:
    p=feature["properties"]; geometry=shape(feature["geometry"])
    identifier, rent, tunnel= settings[p["name"]]
    pt = geometry.representative_point()
    hubs.append(dict(id=identifier,name=p["name"],lon=round(pt.x,6),lat=round(pt.y,6),rent=rent,tunnelKm=tunnel,
                     status=p["coordination_status_de"],areaType="Suburban" if identifier=="urdorf" else "Urban",
                     perimeter=feature["geometry"]["coordinates"]))
hubs.sort(key=lambda h:["zentrum","oerlikon","urdorf"].index(h["id"]))
points=stores+hubs
for k,p in enumerate(points): p['index']=k
def write(name,data):
    (target/name).write_text(json.dumps(data,separators=(',',':'),ensure_ascii=False))
write("stores.json",stores)
write("hubs.json",hubs)

# Build separate directed graphs. Use road geometry with real OSM node topology.
# Obstacles, turns, bridge clearances, signed local exceptions and loading doors
# need a truck profile audit before planning a physical delivery.
coords={}
profiles=[{},{}]
NO={"private","no"}
for way in ways:
    tags=way["tags"]
    road=tags["highway"]
    if tags.get("access") in NO or tags.get("area")=="yes":continue
    if tags.get("service") in {"parking_aisle","driveway","drive-through"}:continue
    allow_motor=road!="cycleway" and tags.get("motor_vehicle",tags.get("vehicle")) not in NO and tags.get("hgv") not in NO
    allow_bike=road not in {"motorway","motorway_link","trunk","trunk_link"} and tags.get("bicycle") not in NO and tags.get("motorroad")!="yes"
    implicit_oneway=tags.get("junction") in {"roundabout","circular"} or road in {"motorway","motorway_link"}
    oneway=tags.get("oneway", "yes" if implicit_oneway else "no")
    bike_oneway=tags.get("oneway:bicycle",oneway)
    if any("opposite" in tags.get(k,"") for k in ["cycleway","cycleway:left","cycleway:right"]):bike_oneway="no"
    for osm_id, geom in zip(way["nodes"],way['geometry']):
        if geom is not None: coords[osm_id]=(geom['lon'],geom['lat'])
    for s,t in zip(way["nodes"],way["nodes"][1:]):
        if s==t or s not in coords or t not in coords:continue
        for profile,allowed,one in zip(profiles,[allow_motor,allow_bike],[oneway,bike_oneway]):
            if not allowed:continue
            if one!="-1":profile[s,t]=1
            if one not in {"yes","true","1"}:profile[t,s]=1

location=np.array([[p['lon'],p['lat']] for p in points])
scale=np.array([75330.0,111170.0])
segments=[]
segment_lookup={}
trees=[]
matrices=[]
snaps=[]
for profile in profiles:
    ids=list({i for edge in profile for i in edge}); idx={j:i for i,j in enumerate(ids)}; xy=np.array([coords[i] for i in ids])
    start=np.fromiter((idx[a] for a,b in profile),int); end=np.fromiter((idx[b] for a,b in profile),int)
    weights=np.linalg.norm((xy[end]-xy[start])*scale,axis=1)
    graph=csr_matrix((np.maximum(weights,.1),(start,end)),shape=(len(ids),len(ids)))
    count,labels=connected_components(graph,directed=True,connection="strong")
    cluster=np.flatnonzero(labels==np.bincount(labels).argmax())
    tree=cKDTree(xy[cluster]*scale); snap_dist,local=tree.query(location*scale); sources=cluster[local]
    snaps.append(np.round(snap_dist).astype(int).tolist())
    paths=[];meters=[]
    for s in sources:
        distances,pred=dijkstra(graph,directed=True,indices=int(s),return_predecessors=True)
        meters.append(np.round(distances[sources]).astype(int).tolist())
        # A compact shortest-path tree spanning the destination nodes for this source.
        parent={int(s):-1}
        children=Counter()
        for dest in sources:
            v=int(dest)
            while v not in parent:
                prev=int(pred[v]);assert prev>=0
                parent[v]=prev;children[prev]+=1;v=prev
        critical=set(map(int,sources)) | {v for v,n in children.items() if n>1}
        encoded=[[-1,-1]];positions={int(s):0}
        def visit(v):
            if v in positions:return positions[v]
            chain=[v];p=parent[v]
            while p not in critical:
                chain.append(p);p=parent[p]
            ancestor=visit(p);chain.append(p);chain.reverse()
            key=tuple(ids[k] for k in chain)
            if key not in segment_lookup:
                pts=xy[chain]
                if len(pts)>2:
                    simplified=np.asarray(LineString(pts*scale).simplify(3.0).coords)/scale
                else:simplified=pts
                encoded_pts=np.round((simplified-[8.3,47.2])*100000).astype(int).ravel().tolist()
                segment_lookup[key]=len(segments);segments.append(encoded_pts)
            ix=len(encoded);encoded.append([ancestor,segment_lookup[key]]);positions[v]=ix
            return ix
        paths.append([encoded,[visit(int(d)) for d in sources]])
    trees.append(paths);matrices.append(meters)
    print("profile",len(cluster),"vertices, worst snap",max(snaps[-1]),"metres",flush=True)
write("distances.json",{"meters":matrices,"snapMeters":snaps})
with gzip.open(target/'street-paths.gz','wt',compresslevel=8,encoding='utf-8') as f:
    json.dump({"segments":segments,"trees":trees},f,separators=(',',':'))
print("road segments",len(segments),"file bytes",(target/'street-paths.gz').stat().st_size)
