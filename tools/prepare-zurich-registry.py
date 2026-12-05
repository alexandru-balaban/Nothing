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
import sqlite3
import urllib.request
from collections import Counter, defaultdict
from datetime import UTC, date, datetime
from pathlib import Path

import pyproj
import shapely
from footprints import Footprints

SOURCE_URL = "https://data.stadt-zuerich.ch/dataset/bau_gwr_gebaeude_best_od5501/download/BAU550OD5501.csv"
ENTRANCE_URL = "https://data.stadt-zuerich.ch/dataset/bau_gwr_gebeingaenge_best_od5502/download/BAU550OD5502.csv"
DISTRICT_URL = (
    "https://www.ogd.stadt-zuerich.ch/wfs/geoportal/Stadtkreise?"
    "SERVICE=WFS&REQUEST=GetFeature&VERSION=1.1.0&TYPENAME=adm_stadtkreise_a&outputFormat=application%2Fjson&SRSNAME=EPSG%3A2056"
)


def encode(value: object) -> str:
    """Serialize deterministic, finite JSON."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def read_csv(path: Path, required: set[str], date_field: str) -> tuple[list[dict], str]:
    """Validate an official CSV and its single reference date."""
    reader = csv.DictReader(io.StringIO(path.read_bytes().decode("utf-8-sig")))
    if not required.issubset(reader.fieldnames or ()):
        raise ValueError(f"Missing fields in {path.name}: {required.difference(reader.fieldnames or ())}")
    rows = list(reader)
    dates = {row[date_field] for row in rows}
    if len(dates) != 1:
        raise ValueError(f"Expected one export date in {path.name}")
    reference = dates.pop()
    date.fromisoformat(reference)
    return rows, reference


def number(value: str) -> float | None:
    """Reject malformed or non-finite source measurements."""
    if not value:
        return None
    result = float(value)
    if not math.isfinite(result) or result < 0:
        raise ValueError(f"Invalid nonnegative measurement: {value}")
    return result


def prepare(source: Path, entrances: Path, districts: Path, footprints: Path, output: Path, database: Path, retrieved: str) -> dict:
    """Retain every existing Zurich record and attach strictly evidenced spatial links."""
    date.fromisoformat(retrieved)
    rows, reference = read_csv(
        source, {"EGID", "GGDENR", "GSTAT", "GKLAS", "GKAT", "GAREA", "GASTW", "GKODE", "GKODN", "GEXPDAT"}, "GEXPDAT"
    )
    doors, door_reference = read_csv(entrances, {"EGID", "EDID", "STRNAME", "DEINR", "DPLZ4", "DOFFADR", "DEXPDAT"}, "DEXPDAT")
    selected = [row for row in rows if row["GGDENR"] == "261" and row["GSTAT"] == "1004"]
    if len({row["EGID"] for row in selected}) != len(selected):
        raise ValueError("Duplicate existing EGID")

    # Analyze official geometry in LV95; preserve the original renderer's exact containment contract.
    geography = json.loads(districts.read_bytes())
    if geography.get("crs", {}).get("properties", {}).get("name") != "urn:ogc:def:crs:EPSG::2056":
        raise ValueError("District source must explicitly declare EPSG:2056")
    district_polygons = [
        (int(feature["properties"]["name"]), shapely.geometry.shape(feature["geometry"])) for feature in geography["features"]
    ]
    if {district for district, _ in district_polygons} != set(range(1, 13)) or any(
        not polygon.is_valid for _, polygon in district_polygons
    ):
        raise ValueError("Expected twelve valid official Zurich district polygons")
    city = shapely.union_all([polygon for _, polygon in district_polygons])
    geometry = Footprints(footprints)
    to_web = pyproj.Transformer.from_crs(2056, 4326, always_xy=True)
    to_lv95 = pyproj.Transformer.from_crs(4326, 2056, always_xy=True)
    metric_areas = {}

    # Retain all entrances, selecting only a unique official address for the building summary.
    entrance_records = defaultdict(list)
    for row in doors:
        egid = int(row["EGID"])
        entrance_records[egid].append(
            {
                "egid": egid,
                "edid": int(row["EDID"]),
                "address": " ".join(part for part in (row["STRNAME"], row["DEINR"]) if part) or None,
                "postalCode": row["DPLZ4"] or None,
                "officialAddress": row["DOFFADR"] == "1",
                "easting": number(row.get("DKODE", "")),
                "northing": number(row.get("DKODN", "")),
                "source": "entrances",
                "referenceDate": door_reference,
                "category": "VERIFIED",
            }
        )
    records = []
    reasons = Counter()
    for row in sorted(selected, key=lambda row: int(row["EGID"])):
        egid = int(row["EGID"])
        easting, northing = number(row["GKODE"]), number(row["GKODN"])
        index = district = longitude = latitude = x = z = None
        inside = None
        reason = "missing-coordinate"
        if easting is not None and northing is not None:
            if not (2480000 <= easting <= 2840000 and 1070000 <= northing <= 1300000):
                raise ValueError(f"Invalid LV95 coordinates for EGID {egid}")
            longitude, latitude = to_web.transform(easting, northing)
            x, z = geometry.project(longitude, latitude)
            candidates = geometry.containing(x, z)
            reason = "strict-containment" if len(candidates) == 1 else "ambiguous-footprints" if candidates else "no-containing-footprint"
            index = candidates[0] if len(candidates) == 1 else None
            official_point = shapely.Point(easting, northing)
            inside = bool(city.covers(official_point))
            containing_districts = [district for district, polygon in district_polygons if polygon.covers(official_point)]
            district = containing_districts[0] if len(containing_districts) == 1 else None
        reasons[reason] += 1
        if index is not None and index not in metric_areas:
            ring = [(8.53 + px / geometry.longitude_scale, 47.386 - pz / 111180) for px, pz in geometry.structures[index][1]]
            metric_areas[index] = shapely.transform(shapely.Polygon(ring), to_lv95.transform, interleaved=False).area
        addresses = {(door["address"], door["postalCode"]) for door in entrance_records[egid] if door["officialAddress"]}
        address, postal_code = next(iter(addresses)) if len(addresses) == 1 else (None, None)
        area, floors = number(row["GAREA"]), int(row["GASTW"]) if row["GASTW"] else None
        if floors is not None and floors < 0:
            raise ValueError(f"Negative floors for EGID {egid}")
        records.append(
            {
                "egid": egid,
                "index": index,
                "gstat": 1004,
                "gklas": int(row["GKLAS"]) if row["GKLAS"] else None,
                "gkat": int(row["GKAT"]) if row["GKAT"] else None,
                "area": area,
                "floors": floors,
                "lon": longitude,
                "lat": latitude,
                "easting": easting,
                "northing": northing,
                "x": x,
                "z": z,
                "address": address,
                "postalCode": postal_code,
                "district": district,
                "insideOfficialBoundary": inside,
                "entranceCount": len(entrance_records[egid]),
                "height": None,
                "commercialArea": None,
                "employees": None,
                "grossFloorAreaProxy": area * floors if area is not None and floors is not None else None,
                "mappedFootprintArea": metric_areas.get(index),
                "match": reason,
                "inbound": None,
                "outbound": None,
            }
        )

    # Avoid multiplying shared map geometry or interpreting a floor-area proxy as usable tenant area.
    linked = Counter(record["index"] for record in records if record["index"] is not None)
    linked_classes = defaultdict(set)
    for record in records:
        if record["index"] is not None:
            linked_classes[record["index"]].add(record["gklas"])
    for record in records:
        record["sharedFootprintRecords"] = linked.get(record["index"], 0)
        record["provenance"] = {
            "verified": {
                "category": "VERIFIED",
                "source": "gwr",
                "referenceDate": reference,
                "fields": ["egid", "gstat", "gklas", "gkat", "area", "floors", "easting", "northing"],
            },
            "derived": {
                "category": "DERIVED",
                "fields": ["lon", "lat", "x", "z", "index", "district", "mappedFootprintArea"],
                "sources": ["gwr", "footprints", "districts"],
            },
            "estimated": {
                "category": "ESTIMATED",
                "fields": ["grossFloorAreaProxy"],
                "method": "GWR GAREA × GASTW; not measured gross or usable floor area; never allocated to tenants",
            },
            "unknown": ["height", "commercialArea", "employees", "inbound", "outbound"],
            "address": {
                "category": "DERIVED",
                "source": "entrances",
                "method": "Only a unique DOFFADR=1 address; all entrances retained in database",
            },
        }
    coverage = {
        "sourceRecords": len(rows),
        "existingRecords": len(records),
        "matchedRecords": sum(linked.values()),
        "matchedPolygons": len(linked),
        "unmatchedRecords": sum(record["index"] is None for record in records),
        "sharedFootprints": sum(count > 1 for count in linked.values()),
        "mixedClassFootprints": sum(len(classes) > 1 for classes in linked_classes.values()),
        "byMatch": dict(reasons),
        "outsideOfficialBoundary": sum(record["insideOfficialBoundary"] is False for record in records),
        "missingDistrict": sum(record["district"] is None for record in records),
        "recordsWithAddress": sum(record["address"] is not None for record in records),
        "recordsAtLeast5000": sum(record["area"] is not None and record["area"] >= 5000 for record in records),
        "matchedRecordsAtLeast5000": sum(
            record["index"] is not None and record["area"] is not None and record["area"] >= 5000 for record in records
        ),
        "byClass": dict(sorted(Counter(record["gklas"] for record in records).items(), key=lambda item: item[0] or 0)),
    }
    sources = {
        name: {
            "url": url,
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "retrieved": retrieved,
            "referenceDate": reference_date,
            "license": "CC0-1.0",
        }
        for name, url, path, reference_date in [
            ("gwr", SOURCE_URL, source, reference),
            ("entrances", ENTRANCE_URL, entrances, door_reference),
            ("districts", DISTRICT_URL, districts, None),
        ]
    }
    sources["districts"]["dataset"] = "https://data.stadt-zuerich.ch/dataset/geo_stadtkreise"
    sources["districts"]["referenceDateNote"] = "WFS has no per-feature reference date; retrieved date identifies snapshot"
    sources["footprints"] = {"asset": "map-structures.json.gz", "sha256": geometry.sha256, "jsonSha256": geometry.json_sha256}
    payload = {
        "version": 1,
        "source": sources["gwr"],
        "sources": sources,
        "exportDate": reference,
        "footprintSha256": sources["footprints"]["sha256"],
        "footprintJsonSha256": sources["footprints"]["jsonSha256"],
        "footprintCount": len(geometry.structures),
        "coverage": coverage,
        "scope": "GGDENR=261 and GSTAT=1004; retain official records outside district union and report discrepancies",
        "projection": "Analysis EPSG:2056; web EPSG:4326 via PROJ; renderer x=(lon-8.53)*111320*cos(47.386deg), z=(47.386-lat)*111180",
        "matching": "Exactly one valid original footprint strictly contains the point in renderer coordinates; no nearest match; mixed classes retained",
        "buildings": records,
    }

    # Publish a reproducible compressed web asset and a transactional local relational registry.
    output.parent.mkdir(parents=True, exist_ok=True)
    content = (encode(payload) + "\n").encode()
    output.write_bytes(gzip.compress(content, mtime=0) if output.suffix == ".gz" else content)
    database.parent.mkdir(parents=True, exist_ok=True)
    temporary = database.with_suffix(".tmp")
    temporary.unlink(missing_ok=True)
    migration = Path(__file__).resolve().parents[1] / "backend/migrations/001_registry.sql"
    with sqlite3.connect(temporary) as connection:
        connection.executescript(migration.read_text())
        connection.executemany(
            "INSERT INTO buildings VALUES(?,?,?,?)",
            ((record["egid"], record["district"], record["gklas"], encode(record)) for record in records),
        )
        connection.executemany(
            "INSERT INTO entrances VALUES(?,?,?)",
            ((record["egid"], door["edid"], encode(door)) for record in records for door in entrance_records[record["egid"]]),
        )
        connection.executemany("INSERT INTO metadata VALUES(?,?)", (("coverage", encode(coverage)), ("sources", encode(sources))))
    temporary.replace(database)
    return coverage


def main() -> None:
    """Download official source snapshots or reproduce specified local snapshots."""
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(
        description="Prepare all existing Zurich GWR buildings, local SQLite registry and compressed web asset"
    )
    parser.add_argument("--cache", type=Path, default=root / ".local/zurich/sources")
    parser.add_argument("--source", type=Path)
    parser.add_argument("--entrances", type=Path)
    parser.add_argument("--districts", type=Path)
    parser.add_argument("--retrieved")
    parser.add_argument("--output", type=Path, default=root / "public/data/zurich-buildings.json.gz")
    parser.add_argument("--database", type=Path, default=root / ".local/zurich/zurich.sqlite3")
    args = parser.parse_args()
    if any((args.source, args.entrances, args.districts)) and not args.retrieved:
        parser.error("Local snapshots require --retrieved YYYY-MM-DD")
    retrieved = args.retrieved or datetime.now(UTC).date().isoformat()
    args.cache.mkdir(parents=True, exist_ok=True)
    paths = []
    for supplied, name, url in [
        (args.source, "buildings.csv", SOURCE_URL),
        (args.entrances, "entrances.csv", ENTRANCE_URL),
        (args.districts, "districts.geojson", DISTRICT_URL),
    ]:
        path = supplied or args.cache / name
        if supplied is None:
            with urllib.request.urlopen(url, timeout=120) as response:  # noqa: S310 — fixed official HTTPS source URLs
                path.write_bytes(response.read())
        paths.append(path)
    coverage = prepare(*paths, root / "public/data/map-structures.json.gz", args.output, args.database, retrieved)
    print(json.dumps(coverage, indent=2))


if __name__ == "__main__":
    main()
