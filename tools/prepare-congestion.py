"""Rebuild the directional congestion observations and overlap matrices.

Install requests, numpy, scipy and shapely. Requires pdftotext (Poppler).
Published canton route-level time statistics are numeric summaries, not probe traces.
Run after prepare-network.py. Optional argument is a temporary download cache directory.
"""
import concurrent.futures
import gzip
import json
import math
import re
import subprocess
import sys
import tempfile
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np
import requests
from scipy.spatial import cKDTree
from shapely.geometry import LineString

OUT = Path(__file__).resolve().parents[1] / "public/data"
CACHE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(tempfile.gettempdir()) / "subterra-congestion"
CACHE.mkdir(parents=True, exist_ok=True)
WMS = "https://maps.zh.ch/wms/AFVReisezeitenZH"
LAYER = "reisezeitrouten-GPS"
COMMON = {"service": "WMS", "version": "1.1.1", "layers": LAYER, "styles": ""}
PERIODS = {"am": "MSP", "off": "NVZ", "pm": "ASP"}
METRES = np.array([75330., 111170.])

def download(file, url, params=None):
    if not file.exists():
        result = requests.get(url, params=params, timeout=40)
        result.raise_for_status()
        file.write_bytes(result.content)
    return file.read_bytes()

def parse_seconds(value):
    minutes, seconds = map(int, value.split(":"))
    if seconds >= 60:
        raise ValueError(value)
    return minutes + seconds / 60

def read_corridor(pair):
    oid, coords = pair
    x, y = coords[len(coords) // 2]
    delta = .001
    params = {**COMMON, "request": "GetFeatureInfo", "srs": "EPSG:4326", "bbox": f"{x-delta},{y-delta},{x+delta},{y+delta}",
              "width": 301, "height": 301, "x": 150, "y": 150, "format": "image/png",
              "query_layers": LAYER, "info_format": "text/plain", "feature_count": 80}
    text = download(CACHE / f"{oid}-info.txt", WMS, params).decode()
    section = re.search(rf"Feature {oid}:\s*(.*?)(?:\n  Feature |\Z)", text, re.S).group(1)
    attr = dict(re.findall(r"(\w+) = '(.*?)'", section, re.S))
    url = attr["docurl"]
    fname = CACHE / f"{oid}.pdf"
    download(fname, url)
    report = subprocess.check_output(["pdftotext", "-f", "1", "-l", "1", "-layout", str(fname), "-"], text=True)
    table = report.split("Tageszeit Mo-Fr",1)[-1].split("Zeitscheiben",1)[0]
    pairs = re.findall(r"([0-9]+:[0-9]{2})\s*min\s+([0-9]+:[0-9]{2})\s*min", table)
    if len(pairs) != 3:
        print("Incomplete published medians:", oid, url)
        return None
    rows = {k: [round(parse_seconds(v), 4) for v in pair] for k, pair in zip(PERIODS, pairs)}
    source, dest = re.split(r"\s+--\s+", " ".join(attr["routentext"].split()))
    year = int(re.search(r"Erhebung\s+(20\d\d)", report).group(1))
    collection = re.search(r"Erfassungszeitraum:\s*([^\n]+)", report).group(1).strip()
    length = float(re.search(r"Routenlänge:\s*([\d.]+)\s*km", report).group(1))
    shape = np.array(coords)
    reduced = np.asarray(LineString(shape * METRES).simplify(8, preserve_topology=False).coords) / METRES
    short = lambda s: s.split(",")[0]
    return {"id": attr["routennummer"], "name": f"{short(source)} → {short(dest)}", "from": source, "to": dest,
            **{key: med for key, (med, _) in rows.items()}, "iqr": {key: spread for key, (_, spread) in rows.items()},
            "km": length, "path": np.round(reduced, 5).tolist(),"source": url, "year": year,"collection": collection}

def observations():
    limits = "2660000,1220000,2737000,1290000"
    raw = download(CACHE / "routes-zh.kml", WMS, {**COMMON, "request":"GetMap", "srs":"EPSG:2056","bbox":limits,
                                               "width":1800,"height":1800,"format":"application/vnd.google-earth.kml+xml"})
    sources = []
    for p in ET.fromstring(raw).findall(".//{*}Placemark"):
        oid = p.find("{*}name").text.split(".")[-1]
        coordinates = p.find(".//{*}coordinates").text.strip().split()
        points = [tuple(map(float, pair.split(",")[:2])) for pair in coordinates]
        if len(p.findall(".//{*}LineString")) != 1:
            # Disconnected geometry cannot be treated as a continuous line.
            print(f"Skipping multipart KML feature {oid}", flush=True)
            continue
        sources.append((oid, points))
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        rows = [r for r in pool.map(read_corridor, sources) if r]
    return rows

def overlap_lengths(rows, lines):
    # Index 16 m samples along each directional route. Reuse closest compatible
    # heading on each nearby corridor, then the median of matched ratios.
    # Multiplying only the spatially covered road length avoids applying a
    # whole-corridor ratio to an entire supermarket tour.
    samples, tangents, codes = [], [], []
    for code, r in enumerate(rows):
        points = np.asarray(r["path"]) * METRES
        for start, end in zip(points, points[1:]):
            delta=end-start
            length=np.linalg.norm(delta)
            if length<1: continue
            n=math.ceil(length/16)
            for j in range(n):
                samples.append(start+delta*((j+.5)/n))
                tangents.append(delta/length)
                codes.append(code)
    tree=cKDTree(np.asarray(samples))
    tangents=np.array(tangents)
    codes=np.array(codes)
    # A corridor median applies to an overlapping road section only as a
    # planning proxy. No segment-specific speed is asserted by this matching.
    factors=np.array([[max(0,r["am"]/r["off"]-1),max(0,r["pm"]/r["off"]-1)] for r in rows])
    results=np.zeros((len(lines),4))
    for i,points in enumerate(lines):
        coords=np.asarray(points,dtype=float)*METRES
        diffs=coords[1:]-coords[:-1];lens=np.linalg.norm(diffs,axis=1)
        valid=lens>0.1
        if not valid.any():continue
        start=coords[:-1][valid];diffs=diffs[valid];lens=lens[valid]
        n=np.ceil(lens/28).astype(int)
        counts=np.repeat(np.arange(len(n)),n)
        offsets=np.arange(n.sum())-np.repeat(np.cumsum(n)-n,n)
        weights=lens[counts]/n[counts]
        loc=start[counts]+diffs[counts]*((offsets+.5)/n[counts])[:,None]
        bearing=diffs[counts]/lens[counts,None]
        candidates=tree.query_ball_point(loc,27)
        results[i,0]=lens.sum()
        for j, nearby in enumerate(candidates):
            if not nearby:continue
            cand=np.asarray(nearby,dtype=int)
            directs=cand[(tangents[cand]@bearing[j])>=.87]
            if len(directs)==0: continue
            ids=np.unique(codes[directs])
            mult=np.median(factors[ids],axis=0)
            results[i,1:]+=weights[j]*np.array([1,*mult])
    return results

def detector_lookup(rows, detectors):
    sums=overlap_lengths(rows,[c["path"] for c in detectors])
    ratios=np.divide(sums[:,1:],sums[:,0,None],out=np.zeros_like(sums[:,1:]),where=sums[:,0,None]>0)
    return {c["id"]: dict(zip(("covered","am","pm"),np.round(values,4).tolist()))
            for c,values in zip(detectors,ratios) if values[0]>0}

def build_lookup(rows, network):
    lines=[np.asarray(encoded,dtype=float).reshape(-1,2)/1e5+np.array([8.3,47.2]) for encoded in network["segments"]]
    results=overlap_lengths(rows,lines)
    trees=network["trees"][0]; size=len(trees)
    out=np.zeros((3,size,size),dtype=np.int32)
    for a,(parents,terminals) in enumerate(trees):
        acc=np.zeros((len(parents),4))
        for b,(parent,segment) in enumerate(parents):
            if b>0: acc[b]=acc[parent]+results[segment]
        sums=acc[np.asarray(terminals)]
        # Factors are normalized by local geometry length. Snap offsets remain
        # part of total door-to-door distance and therefore slightly dilute ratios.
        fractions=np.divide(sums[:,1:],sums[:,0,None],out=np.zeros_like(sums[:,1:]),where=sums[:,0,None]>0)
        out[:,a,:]=np.rint(fractions.T*10000).astype(int)
    return {"scale":10000,"covered":out[0].tolist(),"am":out[1].tolist(),"pm":out[2].tolist(),
            "note":"Directional road overlap and excess time fractions; normalized by routed geometry. Snap links excluded."}

def main():
    rows=observations()
    year=max(r["year"] for r in rows)
    rows=sorted([r for r in rows if r["year"]==year and r["to"].startswith("Zürich,")],key=lambda r:float(r["id"]))
    if not rows:raise RuntimeError("No Zürich-bound observations")
    payload={"source":"https://geolion.zh.ch/geodatensatz/2850","mapSource":"https://maps.zh.ch/?topic=AFVReisezeitenZH","year":year,
             "sample":rows[0]["collection"],"periods":{"am":"07:00–08:00","off":"09:00–11:00","pm":"17:00–18:00"},
             "sourceAgency":"Kanton Zürich, Amt für Mobilität. TomTom GPS travel-time monitoring.",
             "coverage":"Published directional monitored approaches terminating in Zürich. Weekday medians, sampled in September.",
             "uncertainty":"IQR is the observed middle-50% spread in travel time, not a confidence interval. Off-peak is a comparison period and can itself be congested.",
             "freightMethod":"On motor-vehicle route portions within 27 m of monitored geometry and within 30° of its travel direction, use the observed peak/off-peak ratio with a floor of 1. Overlapping monitors use the median of ratios. Other links retain the assumed off-peak speed. Passenger-car corridor ratios transferred to delivery vehicles are a scenario proxy.",
             "corridors":rows}
    (OUT/"congestion.json").write_text(json.dumps(payload,ensure_ascii=False,separators=(",",":")))
    print("Exported",len(rows),"routes",year,flush=True)
    network=json.loads(gzip.decompress((OUT/"street-paths.gz").read_bytes()))
    links=build_lookup(rows,network)
    detectors=json.loads((OUT/"traffic.json").read_text())["corridors"]
    links["detectors"]=detector_lookup(rows,detectors)
    (OUT/"congestion-links.json").write_text(json.dumps(links,separators=(",",":")))
    print("Pairs with directional overlaps",int(np.count_nonzero(links["covered"])),flush=True)

if __name__=="__main__": main()
