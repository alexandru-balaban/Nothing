# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.1.1", "pyproj==3.8.0", "shapely==2.2.0"]
# ///

import argparse
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

import osmium
import pyproj
import shapely
import shapely.geometry
from footprints import Footprints

AMENITIES = {
    "restaurant",
    "cafe",
    "fast_food",
    "food_court",
    "bar",
    "pub",
    "biergarten",
    "ice_cream",
    "school",
    "kindergarten",
    "college",
    "university",
    "language_school",
    "music_school",
    "driving_school",
    "hospital",
    "clinic",
    "doctors",
    "dentist",
    "pharmacy",
    "veterinary",
    "nursing_home",
    "social_facility",
    "bank",
    "bureau_de_change",
    "post_office",
    "post_depot",
    "courthouse",
    "police",
    "fire_station",
    "townhall",
    "library",
    "community_centre",
    "arts_centre",
    "cinema",
    "theatre",
    "conference_centre",
    "events_venue",
    "marketplace",
    "fuel",
    "car_wash",
    "car_rental",
    "bicycle_rental",
    "animal_boarding",
    "animal_shelter",
    "crematorium",
    "funeral_hall",
    "recycling",
    "research_institute",
    "childcare",
}
TOURISM = {
    "hotel",
    "hostel",
    "motel",
    "guest_house",
    "apartment",
    "chalet",
    "camp_site",
    "caravan_site",
    "museum",
    "gallery",
    "zoo",
    "aquarium",
    "theme_park",
}
TAG_KEYS = {
    "name",
    "brand",
    "operator",
    "shop",
    "office",
    "craft",
    "industrial",
    "commercial",
    "amenity",
    "tourism",
    "healthcare",
    "healthcare:speciality",
    "man_made",
    "railway",
    "building",
    "cuisine",
    "product",
    "produce",
    "website",
    "contact:website",
    "brand:website",
    "opening_hours",
    "wheelchair",
    "delivery",
    "takeaway",
    "addr:street",
    "addr:housenumber",
    "addr:postcode",
    "addr:city",
    "addr:unit",
    "addr:place",
}


def selected(tags: dict[str, str]) -> bool:
    """Select mapped activity, not generic buildings or land-use polygons."""
    if any(
        tags.get(key) in {"yes", "construction", "proposed", "demolished", "abandoned"}
        for key in ("disused", "abandoned", "demolished", "construction", "proposed")
    ):
        return False
    return (
        any(
            tags.get(key, "") not in {"", "no", "vacant", "empty", "disused", "abandoned"}
            for key in ("shop", "office", "craft", "industrial", "commercial", "healthcare")
        )
        or tags.get("amenity") in AMENITIES
        or tags.get("tourism") in TOURISM
        or tags.get("man_made") in {"works", "water_works", "wastewater_plant"}
        or tags.get("railway") == "freight_terminal"
    )


def website(tags: dict[str, str]) -> str | None:
    """Keep only explicit, single HTTP(S) URLs without embedded credentials."""
    for key in ("website", "contact:website", "brand:website"):
        value = tags.get(key, "").strip()
        if not value or any(character.isspace() or ord(character) < 32 for character in value):
            continue
        try:
            parsed = urlsplit(value)
            valid = parsed.scheme in {"http", "https"} and parsed.hostname and not parsed.username and not parsed.password
            valid = valid and (parsed.port is None or 0 < parsed.port <= 65535)
        except ValueError:
            continue
        if valid and "\\" not in value:
            return value
    return None


class Establishments(osmium.SimpleHandler):
    """Stream actual OSM nodes and closed ways within official city geometry."""

    def __init__(self, districts: Path, footprints: Path) -> None:
        """Load the official boundary and original renderer footprint contract."""
        super().__init__()
        geography = json.loads(districts.read_bytes())
        if geography.get("crs", {}).get("properties", {}).get("name") != "urn:ogc:def:crs:EPSG::2056":
            raise ValueError("Official district geometry must explicitly declare EPSG:2056")
        self.districts = [
            (int(feature["properties"]["name"]), shapely.geometry.shape(feature["geometry"])) for feature in geography["features"]
        ]
        if len(self.districts) != 12 or {number for number, _ in self.districts} != set(range(1, 13)):
            raise ValueError("Expected all twelve official districts")
        if any(not geometry.is_valid or geometry.is_empty for _, geometry in self.districts):
            raise ValueError("Invalid official district geometry")
        self.city = shapely.union_all([geometry for _, geometry in self.districts])
        self.to_lv95 = pyproj.Transformer.from_crs(4326, 2056, always_xy=True)
        self.to_web = pyproj.Transformer.from_crs(2056, 4326, always_xy=True)
        self.footprints = Footprints(footprints)
        self.records = []
        self.skipped = Counter()

    def node(self, node: osmium.osm.Node) -> None:
        """Use the actual point of a selected mapped node."""
        tags = dict(node.tags)
        if not selected(tags):
            return
        if not node.location.valid():
            self.skipped["invalid-node-location"] += 1
            return
        easting, northing = self.to_lv95.transform(node.location.lon, node.location.lat)
        self.retain(node, tags, easting, northing, "osm-node")

    def way(self, way: osmium.osm.Way) -> None:
        """Use metric centroids only for complete, valid closed way polygons."""
        tags = dict(way.tags)
        if not selected(tags):
            return
        if len(way.nodes) < 4 or not way.is_closed():
            self.skipped["non-polygon-way"] += 1
            return
        if any(not node.location.valid() for node in way.nodes):
            self.skipped["incomplete-way-geometry"] += 1
            return
        ring = [self.to_lv95.transform(node.lon, node.lat) for node in way.nodes]
        polygon = shapely.Polygon(ring)
        if not polygon.is_valid or polygon.is_empty or polygon.area <= 0:
            self.skipped["invalid-way-polygon"] += 1
            return
        point = polygon.centroid
        self.retain(way, tags, point.x, point.y, "valid-way-metric-centroid")

    def retain(self, feature: osmium.osm.OSMObject, tags: dict[str, str], easting: float, northing: float, method: str) -> None:
        """Retain boundary-clipped points, without snapping or assigning tenant area."""
        point = shapely.Point(easting, northing)
        if not self.city.covers(point):
            self.skipped["outside-city-selected-node-or-way"] += 1
            return
        longitude, latitude = self.to_web.transform(easting, northing)
        x, z = self.footprints.project(longitude, latitude)
        matches = self.footprints.containing(x, z)
        districts = [number for number, polygon in self.districts if polygon.covers(point)]
        osm_type = "node" if isinstance(feature, osmium.osm.Node) else "way"
        address = {key.removeprefix("addr:"): value for key, value in tags.items() if key.startswith("addr:") and key in TAG_KEYS}
        self.records.append(
            {
                "id": f"osm:{osm_type}:{feature.id}",
                "osmType": osm_type,
                "osmId": feature.id,
                "name": tags.get("name") or None,
                "tags": {key: value for key, value in sorted(tags.items()) if key in TAG_KEYS},
                "website": website(tags),
                "index": matches[0] if len(matches) == 1 else None,
                "coordinates": {"lon": longitude, "lat": latitude, "easting": easting, "northing": northing},
                "address": address or None,
                "district": districts[0] if len(districts) == 1 else None,
                "employeeCount": None,
                "nogaCode": None,
                "potentialDuplicateIds": [],
                "provenance": {
                    "source": f"https://www.openstreetmap.org/{osm_type}/{feature.id}",
                    "version": feature.version,
                    "timestamp": feature.timestamp.isoformat(),
                    "location": method,
                    "match": "strict-containment"
                    if len(matches) == 1
                    else "ambiguous-footprints"
                    if matches
                    else "no-containing-footprint",
                    "footprintCandidates": matches,
                },
            }
        )


def prepare(
    source: Path, districts: Path, footprints: Path, output: Path, download_url: str | None = None, download_md5: str | None = None
) -> dict:
    """Produce a deterministic, provenance-linked limited OSM coverage asset."""
    if bool(download_url) != bool(download_md5):
        raise ValueError("A verified download URL and its published MD5 must be supplied together")
    if download_url:
        if website({"website": download_url}) != download_url:
            raise ValueError("Download provenance requires an explicit HTTP(S) URL")
        with source.open("rb") as stream:
            actual_md5 = hashlib.file_digest(stream, lambda: hashlib.md5(usedforsecurity=False)).hexdigest()
        if actual_md5 != download_md5:
            raise ValueError("Local source does not match the published download MD5")
    with osmium.io.Reader(str(source)) as reader:
        header = reader.header()
        reference = header.get("osmosis_replication_timestamp")
        replication = header.get("osmosis_replication_base_url")
    if not reference:
        raise ValueError("PBF lacks an actual replication timestamp; do not infer one from its filename")
    handler = Establishments(districts=districts, footprints=footprints)
    handler.apply_file(str(source), locations=True, idx="flex_mem")
    records = sorted(handler.records, key=lambda record: (record["osmType"], record["osmId"]))
    if not records or len({record["id"] for record in records}) != len(records):
        raise ValueError("Empty extract or duplicate typed OSM identity")

    # Flag nearby node/way representations with shared evidence; never merge or aggregate demand.
    points = [shapely.Point(record["coordinates"]["easting"], record["coordinates"]["northing"]) for record in records]
    tree = shapely.STRtree(points)
    for index, record in enumerate(records):
        for candidate in tree.query(points[index], predicate="dwithin", distance=10):
            other = records[candidate]
            if candidate <= index or record["osmType"] == other["osmType"]:
                continue
            same_name = record["name"] and other["name"] and record["name"].casefold() == other["name"].casefold()
            same_website = record["website"] and record["website"] == other["website"]
            if same_name or same_website:
                record["potentialDuplicateIds"].append(other["id"])
                other["potentialDuplicateIds"].append(record["id"])
    matches = Counter(record["provenance"]["match"] for record in records)
    linked = {record["index"] for record in records if record["index"] is not None}
    coverage = {
        "establishments": len(records),
        "matchedRecords": matches["strict-containment"],
        "matchedPolygons": len(linked),
        "unmatchedRecords": len(records) - matches["strict-containment"],
        "byMatch": dict(sorted(matches.items())),
        "byDistrict": dict(sorted(Counter(record["district"] for record in records).items(), key=lambda item: item[0] or 0)),
        "byOsmType": dict(Counter(record["osmType"] for record in records)),
        "withName": sum(record["name"] is not None for record in records),
        "withWebsite": sum(record["website"] is not None for record in records),
        "potentialDuplicateRecords": sum(bool(record["potentialDuplicateIds"]) for record in records),
        "skippedAcrossExtract": dict(sorted(handler.skipped.items())),
    }
    with source.open("rb") as stream:
        source_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    payload = {
        "version": 1,
        "source": {
            "name": "OpenStreetMap contributors / Geofabrik Switzerland extract",
            "url": "https://download.geofabrik.de/europe/switzerland.html",
            "verifiedDownloadUrl": download_url,
            "verifiedDownloadMd5": download_md5,
            "license": "ODbL-1.0",
            "attribution": "© OpenStreetMap contributors",
            "referenceTimestamp": reference,
            "replicationBaseUrl": replication,
            "retrieved": None,
            "retrievalNote": "Pre-existing local PBF; original retrieval time was not recorded. A verified download URL, if present, identifies matching bytes, not the original request.",
            "sha256": source_hash,
            "snapshotFilename": source.name,
        },
        "coverage": coverage,
        "scope": "Limited public OSM activity locations, not a census or a legal company registry. Shops, offices, crafts, industrial/commercial activities, healthcare, selected food/accommodation/education/public services and logistics. Generic buildings, land-use, parking, benches and worship are not activity evidence. Relations and incomplete/open way geometry are not included.",
        "matching": "Official twelve-district union in EPSG:2056 covers the actual node or valid closed-way metric centroid. Exactly one valid renderer footprint must strictly contain that point; no nearest matching. A geometric link is not proof of tenancy or ownership.",
        "duplicates": "Preserve every typed OSM identity. Nearby (<=10 m) node/way records sharing a name or explicit website are flagged, not merged. Flags are not proof of duplication. Never sum inferred establishment demand.",
        "unknown": ["employeeCount", "nogaCode", "UID", "tenantFloorArea", "companyOwnership", "freightDemand"],
        "districtSource": {
            "asset": "data-inputs/zurich-districts.geojson",
            "sha256": hashlib.sha256(districts.read_bytes()).hexdigest(),
            "crs": "EPSG:2056",
        },
        "footprintSha256": handler.footprints.sha256,
        "footprintJsonSha256": handler.footprints.json_sha256,
        "footprintCount": len(handler.footprints.polygons),
        "establishments": records,
    }

    # Fail closed on non-finite geometry and publish byte-reproducible compressed JSON.
    content = (json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(gzip.compress(content, mtime=0))
    return coverage


def main() -> None:
    """Prepare Zurich establishment evidence from a real cached Switzerland PBF."""
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description="Stream OSM nodes/ways and clip activity locations to official Zurich districts")
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--download-url")
    parser.add_argument("--download-md5")
    parser.add_argument("--districts", type=Path, default=root / "data-inputs/zurich-districts.geojson")
    parser.add_argument("--footprints", type=Path, default=root / "public/data/map-structures.json.gz")
    parser.add_argument("--output", type=Path, default=root / "public/data/zurich-establishments.json.gz")
    args = parser.parse_args()
    print(json.dumps(prepare(args.source, args.districts, args.footprints, args.output, args.download_url, args.download_md5), indent=2))


if __name__ == "__main__":
    main()
