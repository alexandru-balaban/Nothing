import gzip
import json
import math
import osmium
import pyproj
import pytest
import importlib.util
import shapely.geometry
from pathlib import Path
from datetime import UTC, datetime

SPEC = importlib.util.spec_from_file_location(
    "establishments", Path(__file__).resolve().parents[1] / "tools/prepare-zurich-establishments.py"
)
establishments = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(establishments)


def test_real_stream_preserves_identity_and_unmatched_evidence(tmp_path: Path) -> None:
    """Catch radius clipping, duplicate merging, unsafe URLs and nearest-footprint matches."""
    to_lv95 = pyproj.Transformer.from_crs(4326, 2056, always_xy=True)
    easting, northing = to_lv95.transform(8.54, 47.38)
    districts = tmp_path / "districts.json"
    districts.write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "crs": {"properties": {"name": "urn:ogc:def:crs:EPSG::2056"}},
                "features": [
                    {
                        "type": "Feature",
                        "properties": {"name": str(index + 1)},
                        "geometry": shapely.geometry.mapping(
                            shapely.geometry.box(
                                easting - 100 + index % 4 * 200,
                                northing - 100 + index // 4 * 200,
                                easting + 100 + index % 4 * 200,
                                northing + 100 + index // 4 * 200,
                            )
                        ),
                    }
                    for index in range(12)
                ],
            }
        )
    )
    x = (8.54 - 8.53) * 111320 * math.cos(math.radians(47.386))
    z = (47.386 - 47.38) * 111180
    footprints = tmp_path / "footprints.gz"
    footprints.write_bytes(
        gzip.compress(
            json.dumps(
                [
                    [1, [[x - 8, z - 8], [x + 8, z - 8], [x + 8, z + 8], [x - 8, z + 8]]],
                    [1, [[x + 15, z - 8], [x + 35, z - 8], [x + 35, z + 8], [x + 15, z + 8]]],
                    [1, [[x + 20, z - 8], [x + 40, z - 8], [x + 40, z + 8], [x + 20, z + 8]]],
                ]
            ).encode()
        )
    )
    header = osmium.io.Header()
    header.set("osmosis_replication_timestamp", "2026-12-01T20:58:13Z")
    pbf = tmp_path / "fixture.osm.pbf"
    timestamp = datetime(2026, 12, 1, tzinfo=UTC)
    with osmium.SimpleWriter(str(pbf), header=header) as writer:
        for identity, longitude, latitude, tags in [
            (1, 8.54, 47.38, {"shop": "bakery", "name": "Fixture bakery", "website": "javascript:alert(1)"}),
            (2, 8.54035, 47.38, {"office": "accountant", "website": "https://example.org/"}),
            (3, 8.5407, 47.38, {"craft": "carpenter"}),
            (4, 8.59, 47.38, {"shop": "bakery"}),
            (5, 8.54, 47.38, {"amenity": "bench"}),
            (10, 8.53999, 47.37999, {}),
            (11, 8.54001, 47.37999, {}),
            (12, 8.54001, 47.38001, {}),
            (13, 8.53999, 47.38001, {}),
        ]:
            node = osmium.osm.mutable.Node(id=identity, location=(longitude, latitude), tags=tags, version=1, timestamp=timestamp)
            writer.add_node(node)
        way = osmium.osm.mutable.Way(
            id=1, nodes=[10, 11, 12, 13, 10], tags={"shop": "bakery", "name": "Fixture bakery"}, version=1, timestamp=timestamp
        )
        writer.add_way(way)
        open_way = osmium.osm.mutable.Way(id=2, nodes=[10, 11, 12], tags={"office": "lawyer"}, version=1, timestamp=timestamp)
        writer.add_way(open_way)
    output = tmp_path / "output.gz"
    establishments.prepare(pbf, districts, footprints, output)
    payload = json.loads(gzip.decompress(output.read_bytes()))
    records = {record["id"]: record for record in payload["establishments"]}
    assert set(records) == {"osm:node:1", "osm:node:2", "osm:node:3", "osm:way:1"}
    assert records["osm:node:1"]["index"] == records["osm:way:1"]["index"] == 0
    assert records["osm:node:2"]["index"] is None
    assert records["osm:node:2"]["provenance"]["match"] == "ambiguous-footprints"
    assert records["osm:node:3"]["index"] is None
    assert records["osm:node:3"]["provenance"]["match"] == "no-containing-footprint"
    assert records["osm:node:1"]["potentialDuplicateIds"] == ["osm:way:1"]
    assert records["osm:node:1"]["website"] is None
    assert records["osm:node:2"]["website"] == "https://example.org/"
    assert all(record["employeeCount"] is None and record["nogaCode"] is None for record in records.values())
    assert payload["source"]["retrieved"] is None
    original = output.read_bytes()
    establishments.prepare(pbf, districts, footprints, output)
    assert output.read_bytes() == original


def test_rejects_false_download_provenance(tmp_path: Path) -> None:
    """Do not label unrelated cached bytes as an official download."""
    source = tmp_path / "source.pbf"
    source.write_bytes(b"unrelated cached content")
    output = tmp_path / "output.gz"
    with pytest.raises(ValueError, match="does not match"):
        establishments.prepare(
            source, tmp_path / "districts.json", tmp_path / "footprints.gz", output, "https://example.org/source.pbf", "0" * 32
        )
    assert not output.exists()
