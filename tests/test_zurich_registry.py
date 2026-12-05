import gzip
import importlib.util
import json
import math
from pathlib import Path

import pyproj
import pytest


def test_source_validation_rejects_duplicate_egids_without_outputs(tmp_path: Path) -> None:
    """Detect silently overwritten official identities before publishing artifacts."""
    specification = importlib.util.spec_from_file_location(
        "registry_preparation", Path(__file__).resolve().parents[1] / "tools/prepare-zurich-registry.py"
    )
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    source, entrances = tmp_path / "buildings.csv", tmp_path / "entrances.csv"
    source.write_text(
        "EGID,GGDENR,GSTAT,GKLAS,GKAT,GAREA,GASTW,GKODE,GKODN,GEXPDAT\n1,261,1004,1220,1060,10,1,2680000,1240000,2026-12-04\n1,261,1004,1220,1060,10,1,2680000,1240000,2026-12-04\n"
    )
    entrances.write_text("EGID,EDID,STRNAME,DEINR,DPLZ4,DOFFADR,DEXPDAT\n1,0,Testweg,1,8000,1,2026-12-04\n")
    output = tmp_path / "output.gz"
    with pytest.raises(ValueError, match="Duplicate"):
        module.prepare(source, entrances, tmp_path / "absent-districts", tmp_path / "absent-footprints", output, "2026-12-05")
    assert not output.exists()


def test_preparation_keeps_mixed_classes_and_unmatched_official_records(tmp_path: Path) -> None:
    """Detect target-class filtering, lossy shared links and fabricated nearest matches."""
    specification = importlib.util.spec_from_file_location(
        "registry_preparation", Path(__file__).resolve().parents[1] / "tools/prepare-zurich-registry.py"
    )
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    source, entrances = tmp_path / "buildings.csv", tmp_path / "entrances.csv"
    source.write_text(
        "EGID,GGDENR,GSTAT,GKLAS,GKAT,GAREA,GASTW,GKODE,GKODN,GEXPDAT\n"
        "1,261,1004,1220,1060,100,3,2680000,1240000,2026-12-04\n"
        "2,261,1004,1122,1020,200,2,2680000,1240000,2026-12-04\n"
        "3,261,1004,1263,1060,,,2681000,1240000,2026-12-04\n"
        "4,262,1004,1220,1060,100,3,2680000,1240000,2026-12-04\n"
        "5,261,1004,1220,1060,100,3,2800000,1240000,2026-12-04\n"
    )
    entrances.write_text(
        "EGID,EDID,STRNAME,DEINR,DPLZ4,DOFFADR,DEXPDAT\n1,0,Testweg,1,8000,1,2026-12-04\n1,1,Testweg,3,8000,1,2026-12-04\n"
    )
    features = []
    for district in range(1, 13):
        west = 2679000 + (district - 1) * 2000
        features.append(
            {
                "type": "Feature",
                "properties": {"name": district},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[west, 1239000], [west + 2000, 1239000], [west + 2000, 1241000], [west, 1241000], [west, 1239000]]],
                },
            }
        )
    districts = tmp_path / "districts.json"
    districts.write_text(json.dumps({"crs": {"properties": {"name": "urn:ogc:def:crs:EPSG::2056"}}, "features": features}))
    transformer = pyproj.Transformer.from_crs(2056, 4326, always_xy=True)
    lon, lat = transformer.transform(2680000, 1240000)
    x = (lon - 8.53) * 111320 * math.cos(math.radians(47.386))
    z = (47.386 - lat) * 111180
    footprints = tmp_path / "footprints.gz"
    footprints.write_bytes(
        gzip.compress(json.dumps([[10, [[x - 10, z - 10], [x + 10, z - 10], [x + 10, z + 10], [x - 10, z + 10]]]]).encode())
    )
    output = tmp_path / "output.gz"
    module.prepare(source, entrances, districts, footprints, output, "2026-12-05")
    payload = json.loads(gzip.decompress(output.read_bytes()))
    records = payload["buildings"]
    assert [record["egid"] for record in records] == [1, 2, 3, 5]
    assert [record["index"] for record in records] == [0, 0, None, None]
    assert payload["coverage"]["mixedClassFootprints"] == 1
    assert records[0]["address"] is None
    assert records[0]["entranceCount"] == 2
    assert records[0]["grossFloorAreaProxy"] == 300
    assert payload["provenance"]["estimated"]["category"] == "ESTIMATED"
    assert all("provenance" not in record for record in records)
    assert records[2]["grossFloorAreaProxy"] is None
    assert records[2]["inbound"] is None
    assert records[2]["insideOfficialBoundary"] is True
    assert records[2]["district"] is None
    assert records[3]["insideOfficialBoundary"] is False
    assert records[3]["district"] is None
    assert payload["coverage"]["existingRecords"] == 4
    assert payload["sources"]["gwr"]["referenceDate"] == "2026-12-04"
    assert payload["sources"]["footprints"]["sha256"] == payload["footprintSha256"]
