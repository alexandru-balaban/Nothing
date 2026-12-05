# /// script
# requires-python = ">=3.11"
# dependencies = ["pyproj==3.8.0", "shapely==2.2.0"]
# ///

import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import tempfile
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import UTC, date, datetime
from pathlib import Path

import pyproj
import shapely

SOURCE_URL = "https://data.stadt-zuerich.ch/dataset/bau_gwr_gebaeude_best_od5501/download/BAU550OD5501.csv"
DATASET_URL = "https://data.stadt-zuerich.ch/dataset/bau_gwr_gebaeude_best_od5501"
CLASSES = {1230: "wholesale-retail", 1251: "industrial", 1252: "warehouse"}
WEBSITE_TAGS = ("website", "contact:website", "operator:website")
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
WEBSITE_QUERY = '[out:json][timeout:60];nwr[~"^(website|contact:website|operator:website)$"~"."](47.323,8.459,47.433,8.623);out body geom;'


def website_url(value: str) -> str | None:
    """Accept explicit public HTTP URLs without credentials or ambiguous separators."""

    # Preserve source paths; reject unsafe schemes and malformed source attributes.
    value = value.strip()
    if not value or any(character.isspace() or ord(character) < 32 for character in value):
        return None
    try:
        parts = urllib.parse.urlsplit(value)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme.lower() not in {"http", "https"} or not parts.hostname or parts.username is not None or parts.password is not None:
        return None
    if "." not in parts.hostname or ";" in parts.netloc or "\\" in value or port not in {None, 80, 443}:
        return None
    return urllib.parse.urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path, parts.query, parts.fragment))


def enrich_websites(payload: dict, footprints: Path, source: Path) -> None:
    """Associate source-tagged sites with footprints, without claiming ownership."""

    # Validate exact footprint identity before making any spatial association.
    footprint_bytes = footprints.read_bytes()
    if hashlib.sha256(footprint_bytes).hexdigest() != payload["footprintSha256"]:
        raise ValueError("Website enrichment requires the original footprint asset")
    structures = json.loads(gzip.decompress(footprint_bytes))
    polygons = [shapely.Polygon(ring) for _, ring in structures]
    tree = shapely.STRtree(polygons)
    selected = {record["index"] for record in payload["buildings"]}
    source_bytes = source.read_bytes()
    snapshot = json.loads(source_bytes)
    if snapshot.get("remark"):
        raise ValueError(f"Overpass returned a partial or failed result: {snapshot['remark']}")
    longitude_scale = 111320 * math.cos(math.radians(47.386))
    websites = []
    rejected = Counter()

    # Use strict POI containment or near-identical building geometry, never nearest neighbours.
    for element in sorted(snapshot["elements"], key=lambda element: (element["type"], element["id"])):
        tags = element.get("tags", {})
        if element["type"] == "node":
            point = shapely.Point((element["lon"] - 8.53) * longitude_scale, (47.386 - element["lat"]) * 111180)
            candidates = [int(index) for index in tree.query(point) if polygons[index].is_valid and polygons[index].contains(point)]
            match = "poi-strict-containment"
        elif element["type"] == "way" and tags.get("building") not in {None, "no"}:
            geometry = element.get("geometry", [])
            if len(geometry) < 4 or geometry[0] != geometry[-1]:
                rejected["open-building-geometry"] += 1
                continue
            polygon = shapely.Polygon([((point["lon"] - 8.53) * longitude_scale, (47.386 - point["lat"]) * 111180) for point in geometry])
            if not polygon.is_valid or polygon.area <= 0:
                rejected["invalid-building-geometry"] += 1
                continue
            candidates = []
            for index in tree.query(polygon):
                footprint = polygons[index]
                if not footprint.is_valid or footprint.area <= 0:
                    continue
                intersection = polygon.intersection(footprint).area
                if intersection / polygon.area >= 0.9 and intersection / footprint.area >= 0.9:
                    candidates.append(int(index))
            match = "building-mutual-overlap-at-least-90-percent"
        else:
            rejected["unsupported-feature"] += 1
            continue
        if len(candidates) != 1 or candidates[0] not in selected:
            rejected["ambiguous-or-no-selected-footprint"] += 1
            continue

        # Keep each tenant/site and each actual source tag explicit, including operator-only sites.
        for tag in WEBSITE_TAGS:
            raw = tags.get(tag)
            if raw is None:
                continue
            url = website_url(raw)
            if url is None:
                rejected["invalid-url"] += 1
                continue
            name = tags.get("operator") if tag == "operator:website" else tags.get("name") or tags.get("operator")
            if not name:
                rejected["unnamed-site"] += 1
                continue
            record = {
                "index": candidates[0],
                "name": name,
                "url": url,
                "source": f"https://www.openstreetmap.org/{element['type']}/{element['id']}",
                "sourceTag": tag,
                "sourceValue": raw,
                "match": match,
                "role": "operator" if tag == "operator:website" else "site",
            }
            if tags.get("operator"):
                record["operator"] = tags["operator"]
            websites.append(record)

    # Retain GWR provenance and statistics unchanged; OSM has a separate licence and match contract.
    payload["websites"] = sorted(websites, key=lambda record: (record["index"], record["source"], record["sourceTag"]))
    payload["websiteSource"] = {
        "url": snapshot.get("source", {}).get("url", OVERPASS_URL),
        "license": "ODbL-1.0",
        "attribution": "© OpenStreetMap contributors",
        "sha256": hashlib.sha256(source_bytes).hexdigest(),
        "timestamp": snapshot.get("osm3s", {}).get("timestamp_osm_base"),
        "upstream": snapshot.get("source"),
        "query": snapshot.get("source", {}).get("query", WEBSITE_QUERY),
        "matching": (
            "Named website-bearing POIs strictly inside exactly one footprint, or building ways with at least 90% overlap "
            "in both directions. Site/operator association, not ownership or legal-entity verification. "
            "Multiple tenants retained. Relations, open ways, unnamed sites and ambiguous matches excluded. "
            "URLs copied from explicit HTTP(S) source attributes; availability not verified. No runtime third-party requests."
        ),
        "stats": {
            "sourceElements": len(snapshot["elements"]),
            "websiteRecords": len(websites),
            "matchedPolygons": len({record["index"] for record in websites}),
            "largeMatchedPolygons": len(
                {record["index"] for record in websites}
                & {record["index"] for record in payload["buildings"] if record["area"] is not None and record["area"] >= 5000}
            ),
            "rejected": dict(sorted(rejected.items())),
        },
    }


def prepare(source: Path, retrieved: str, output: Path, footprints: Path, websites_source: Path | None = None) -> None:
    """Join existing GWR records to strictly containing, original-index map footprints."""

    # Validate the public CSV boundary before selecting existing buildings.
    source_bytes = source.read_bytes()
    reader = csv.DictReader(io.StringIO(source_bytes.decode("utf-8-sig")))
    required = {"EGID", "GSTAT", "GKLAS", "GAREA", "GKODE", "GKODN", "GEXPDAT"}
    if not required.issubset(reader.fieldnames or ()):
        raise ValueError(f"Missing GWR fields: {required.difference(reader.fieldnames or ())}")
    rows = list(reader)
    export_dates = {row["GEXPDAT"] for row in rows}
    if len(export_dates) != 1:
        raise ValueError("Expected exactly one GWR export date")
    existing = [row for row in rows if row["GSTAT"] == "1004"]
    selected = [row for row in existing if int(row["GKLAS"] or 0) in CLASSES]
    if len({row["EGID"] for row in existing}) != len(existing):
        raise ValueError("Duplicate EGIDs in the GWR source require review")

    # Preserve every footprint's source index; reject invalid geometry rather than repair it.
    footprint_bytes = footprints.read_bytes()
    footprint_json = gzip.decompress(footprint_bytes)
    structures = json.loads(footprint_json)
    polygons = [shapely.Polygon(ring) for _, ring in structures]
    invalid = [index for index, polygon in enumerate(polygons) if not polygon.is_valid]
    tree = shapely.STRtree(polygons)
    transformer = pyproj.Transformer.from_crs("EPSG:2056", "EPSG:4326", always_xy=True)
    longitude_scale = 111320 * math.cos(math.radians(47.386))
    matched = defaultdict(list)
    unmatched = []

    # Match all existing classes so mixed-use polygons cannot inherit an arbitrary target class.
    for row in existing:
        gklas = int(row["GKLAS"] or 0)
        record = {"egid": int(row["EGID"]), "gklas": gklas, "gstat": 1004, "area": float(row["GAREA"]) if row["GAREA"] else None}
        if not row["GKODE"] or not row["GKODN"]:
            if gklas in CLASSES:
                unmatched.append({**record, "reason": "missing-coordinate"})
            continue
        easting, northing = float(row["GKODE"]), float(row["GKODN"])
        if not (2480000 <= easting <= 2840000 and 1070000 <= northing <= 1300000):
            raise ValueError(f"Invalid LV95 coordinate for EGID {row['EGID']}")
        longitude, latitude = transformer.transform(easting, northing)
        x = (longitude - 8.53) * longitude_scale
        z = (47.386 - latitude) * 111180
        point = shapely.Point(x, z)
        candidates = sorted(int(index) for index in tree.query(point) if polygons[index].is_valid and polygons[index].contains(point))
        record.update({"x": round(x, 3), "z": round(z, 3)})
        if len(candidates) == 1:
            matched[candidates[0]].append(record)
        elif gklas in CLASSES:
            unmatched.append(
                {**record, "reason": "overlapping-footprints" if candidates else "no-containing-footprint", "indices": candidates}
            )

    # Keep same-class multi-record polygons explicit; withhold conflicting classifications.
    buildings = []
    conflicts = []
    multiple_records = []
    for index, records in sorted(matched.items()):
        targets = [record for record in records if record["gklas"] in CLASSES]
        if not targets:
            continue
        records.sort(key=lambda record: record["egid"])
        if len(records) > 1:
            multiple_records.append({"index": index, "records": records})
        if len({record["gklas"] for record in records}) > 1:
            conflicts.append({"index": index, "records": records})
            continue
        buildings.extend({"index": index, **record} for record in records)

    # Write stable JSON; checksums and the recorded retrieval date identify the exact inputs.
    conflict_targets = sum(record["gklas"] in CLASSES for conflict in conflicts for record in conflict["records"])
    payload = {
        "source": {
            "url": SOURCE_URL,
            "dataset": DATASET_URL,
            "license": "CC0-1.0",
            "retrieved": retrieved,
            "sha256": hashlib.sha256(source_bytes).hexdigest(),
        },
        "exportDate": next(iter(export_dates)),
        "footprintCount": len(structures),
        "footprintSha256": hashlib.sha256(footprint_bytes).hexdigest(),
        "footprintJsonSha256": hashlib.sha256(footprint_json).hexdigest(),
        "projection": "EPSG:2056 -> EPSG:4326 (PROJ); x=(lon-8.53)*111320*cos(47.386deg); z=(47.386-lat)*111180",
        "matching": (
            "Spatial association by strict point containment, not verified EGID geometry linkage. "
            "Boundaries, invalid polygons and overlapping matches excluded. Mixed GKLAS polygons withheld."
        ),
        "classes": CLASSES,
        "stats": {
            "sourceRecords": len(rows),
            "existingRecords": len(existing),
            "selectedRecords": len(selected),
            "matchedRecords": len(buildings),
            "matchedPolygons": len({record["index"] for record in buildings}),
            "matchedRecordsAtLeast5000": sum(record["area"] is not None and record["area"] >= 5000 for record in buildings),
            "matchedByClass": dict(sorted(Counter(record["gklas"] for record in buildings).items())),
            "unmatchedRecords": len(unmatched),
            "unmatchedByReason": dict(sorted(Counter(record["reason"] for record in unmatched).items())),
            "conflictingPolygons": len(conflicts),
            "conflictingTargetRecords": conflict_targets,
            "multipleRecordPolygons": len(multiple_records),
            "invalidFootprints": len(invalid),
        },
        "buildings": buildings,
        "unmatched": sorted(unmatched, key=lambda record: record["egid"]),
        "conflicts": conflicts,
        "multipleRecords": multiple_records,
        "invalidFootprintIndices": invalid,
    }
    if len(buildings) + len(unmatched) + conflict_targets != len(selected):
        raise ValueError("Selected record accounting does not balance")
    if websites_source is not None:
        enrich_websites(payload, footprints, websites_source)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")
    print(json.dumps(payload["stats"], indent=2))


def main() -> None:
    """Download a public export or reproduce a saved export with its retrieval date."""

    # Allow exact offline reproduction without checking a large source CSV into Git.
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description="Run with uv run tools/prepare-building-types.py; no GWR detail pages are scraped.")
    parser.add_argument("--source", type=Path, help="Previously downloaded BAU550OD5501.csv")
    parser.add_argument("--retrieved", help="Original retrieval date (YYYY-MM-DD); required with --source")
    parser.add_argument("--output", type=Path, default=root / "public/data/building-types.json")
    parser.add_argument("--websites-source", type=Path, help="Cached public OSM JSON with elements, geometry and original website tags")
    parser.add_argument("--fetch-websites", type=Path, help="Fetch public Overpass JSON into this cache before enrichment")
    parser.add_argument("--websites-only", action="store_true", help="Enrich the existing output without changing its GWR metadata")
    args = parser.parse_args()
    if args.fetch_websites is not None:
        request = urllib.request.Request(
            f"{OVERPASS_URL}?{urllib.parse.urlencode({'data': WEBSITE_QUERY})}",
            headers={"User-Agent": "CST-building-website-enrichment/1.0"},
        )
        with urllib.request.urlopen(request, timeout=90) as response:
            args.fetch_websites.write_bytes(response.read())
        args.websites_source = args.fetch_websites
    if args.websites_only:
        if args.websites_source is None:
            parser.error("--websites-only requires --websites-source or --fetch-websites")
        payload = json.loads(args.output.read_text())
        enrich_websites(payload, root / "public/data/map-structures.json.gz", args.websites_source)
        args.output.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")
        print(json.dumps(payload["websiteSource"], indent=2))
        return
    if args.source is not None and args.retrieved is None:
        parser.error("--source requires --retrieved to preserve provenance")
    retrieved = args.retrieved or datetime.now(UTC).date().isoformat()
    date.fromisoformat(retrieved)
    if args.source is not None:
        prepare(args.source, retrieved, args.output, root / "public/data/map-structures.json.gz", args.websites_source)
        return

    # Keep the full upstream download temporary; only the enrichment asset is committed.
    cache = Path(tempfile.gettempdir()) / "opencode"
    cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache) as directory:
        source = Path(directory) / "BAU550OD5501.csv"
        with urllib.request.urlopen(SOURCE_URL, timeout=120) as response:
            source.write_bytes(response.read())
        prepare(source, retrieved, args.output, root / "public/data/map-structures.json.gz", args.websites_source)


if __name__ == "__main__":
    main()
