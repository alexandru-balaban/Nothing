"""Create store catchments from an OSM context extract, official quarterly geography, and population.

Usage: python tools/prepare-demand.py POIS.json QUARTERS.geojson POPULATION.csv
The source query, URLs and extraction dates are embedded in demand-context.json.
"""
import argparse
import csv
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree
from shapely.geometry import Point, shape

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("pois", type=Path)
parser.add_argument("quarter_shapes", type=Path)
parser.add_argument("population", type=Path)
args = parser.parse_args()
public = Path(__file__).resolve().parents[1] / "public/data"
stores = json.loads((public / "stores.json").read_text())
features = json.loads(args.quarter_shapes.read_text())["features"]
quarters = {f["properties"]["qname"]: {
    "quarter": f["properties"]["qname"], "district": f["properties"]["knr"],
    "id": f["properties"]["qnr"], "poiCounts": Counter()
} for f in features}
shapes = {f["properties"]["qname"]: shape(f["geometry"]) for f in features}
with args.population.open(encoding="utf-8-sig") as source:
    for rec in csv.DictReader(source):
        if rec["StichtagDatJahr"] == "2025":
            quarters[rec["QuarLang"]]["population"] = int(rec["AnzBestWir"])
assert all("population" in q for q in quarters.values())

def xy(lon, lat):
    return ((lon - 8.53) * 75330, (lat - 47.386) * 111180)

def category(tags):
    amenity = tags.get("amenity")
    if amenity in {"school", "cafe", "restaurant", "hospital"}:
        return amenity
    return "hotel"

def clean_name(name):
    return re.sub(r"[^\w]", "", name.casefold())

def which_quarter(lon, lat):
    pt = Point(lon, lat)
    return next((name for name, poly in shapes.items() if poly.covers(pt)), None)

store_xy = np.array([xy(s["lon"], s["lat"]) for s in stores])
tree = cKDTree(store_xy)
residents = np.zeros(len(stores))
for name, q in quarters.items():
    indices = [i for i, s in enumerate(stores) if s["quarter"] == name]
    if not indices:
        # One quarter, Seefeld, contains no mapped shop=supermarket feature.
        centre = shapes[name].representative_point()
        _, indices = tree.query(xy(centre.x, centre.y), k=3)
    residents[indices] += q["population"] / len(indices)

poi_activity = np.zeros(len(stores))
nearby = [Counter() for _ in stores]
pois = []
named = defaultdict(list)
same_point = set()
dropped = Counter()
raw = json.loads(args.pois.read_text())["elements"]
for rec in sorted(raw, key=lambda o: (o["type"] != "node", o["type"], o["id"])):
    loc = rec.get("center", rec)
    lon, lat = loc["lon"], loc["lat"]
    kind = category(rec["tags"])
    name = rec["tags"].get("name", "")
    point = xy(lon, lat)
    key = (kind, clean_name(name))
    exact = (kind, name, lon, lat)
    if exact in same_point or (name and any(t != rec["type"] and math.dist(p, point) < 35
                                         for t, p in named[key])):
        dropped["possibleDuplicate"] += 1
        continue
    quarter = which_quarter(lon, lat)
    if not quarter:
        dropped["outsideByRepresentativePoint"] += 1
        continue
    same_point.add(exact)
    if name:
        named[key].append((rec["type"], point))
    district = quarters[quarter]["district"]
    pois.append(dict(id=f'{rec["type"]}/{rec["id"]}', category=kind, name=name or kind.title(),
                     lon=round(lon, 6), lat=round(lat, 6), quarter=quarter, district=district))
    quarters[quarter]["poiCounts"][kind] += 1
    # Share a mapped activity location between its three closest grocery sites.
    distances, indices = tree.query(point, k=3)
    weights = 1 / (distances + 150)
    poi_activity[indices] += weights / sum(weights)
    for idx in tree.query_ball_point(point, r=500):
        nearby[idx][kind] += 1

population = sum(q["population"] for q in quarters.values())
assert abs(sum(residents) - population) < 1e-6
assert abs(sum(poi_activity) - len(pois)) < 1e-6
site_data = {}
for i, store in enumerate(stores):
    # A normalization preserves the city average when local demand weights vary.
    factor = .5 + .4 * residents[i] / (population / len(stores)) + .1 * poi_activity[i] / (len(pois) / len(stores))
    site_data[store["id"]] = dict(residentsAllocated=round(residents[i], 3), activityWeight=round(poi_activity[i], 4),
                                  nearbyPois=dict(nearby[i]), nearbyPoiCount=sum(nearby[i].values()), intensity=round(factor, 7))
for q in quarters.values():
    q["poiCount"] = sum(q["poiCounts"].values())
summary = dict(population=population, populationYear=2025, observedPOIs=len(pois), rawPOIs=len(raw),
               dropped=dict(dropped), categories=dict(Counter(point["category"] for point in pois)))
src = dict(stores="https://www.openstreetmap.org/relation/1682248",
           poiQuery='[out:json];area(3601682248)->.z;(nwr["amenity"~"^(restaurant|cafe|hospital|school)$"](area.z);nwr["tourism"="hotel"](area.z););out center tags;',
           poiExtractDate="2026-12-04", mapLicense="© OpenStreetMap contributors, ODbL",
           population="https://data.stadt-zuerich.ch/dataset/bev_bestand_jahr_quartier_od3240",
           quarters="https://data.stadt-zuerich.ch/dataset/geo_statistische_quartiere",
           deliveryBenchmark="https://media.bs.ch/original_file/ae2ad92a743f124bae0e8af462342a304ce745a8/staedtisches-gueterverkehrskonzept-basel-stadt.pdf#page=46",
           coop="https://report.coop.ch/en/milestones-2025/",
           migros="https://jobs.migros.ch/de/unsere-unternehmen/migros-logistics/arbeiten-bei-uns/die-mvb-zahlen-fakten")
out = dict(summary=summary, sites=site_data, quarters=sorted(quarters.values(), key=lambda q:q["id"]), pois=pois, sources=src)
(public / "demand-context.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
print(summary)
