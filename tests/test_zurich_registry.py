import csv
import gzip
import importlib.util
import json
import math
import sqlite3
from pathlib import Path

import pyproj
import pytest
from fastapi.testclient import TestClient

from backend.app import create_app


@pytest.fixture
def registry(tmp_path: Path) -> Path:
    """Build a small real database for API trust-boundary tests."""
    database = tmp_path / "registry.sqlite3"
    with sqlite3.connect(database) as connection:
        connection.executescript("""
            PRAGMA user_version=1;
            CREATE TABLE buildings(egid INTEGER PRIMARY KEY,district INTEGER,gklas INTEGER,record TEXT);
            CREATE TABLE entrances(egid INTEGER,edid INTEGER,record TEXT);
            CREATE TABLE metadata(key TEXT,value TEXT);
        """)
        records = [
            {"egid": 11, "district": 1, "gklas": 1220, "lon": 8.54, "lat": 47.37, "index": None, "address": "=1+1", "inbound": None},
            {"egid": 12, "district": 2, "gklas": 1122, "lon": None, "lat": None, "index": 4, "inbound": None},
        ]
        connection.executemany(
            "INSERT INTO buildings VALUES(?,?,?,?)",
            ((record["egid"], record["district"], record["gklas"], json.dumps(record)) for record in records),
        )
        connection.execute("INSERT INTO entrances VALUES(11,0,?)", (json.dumps({"edid": 0, "address": "Testweg 1"}),))
    return database


def test_filtered_pagination_preserves_unmatched_records_and_unknowns(registry: Path) -> None:
    """Detect lost unmatched records, ignored filters and unsafe pagination."""
    application = create_app(registry)
    with TestClient(application) as client:
        records = client.get("/buildings?district=1&gklas=1220&limit=1").json()
        assert [record["egid"] for record in records] == [11]
        assert records[0]["index"] is None
        assert records[0]["inbound"] is None
        assert client.get("/buildings?limit=1&offset=1").json()[0]["egid"] == 12
        assert client.get("/buildings/11").json()["entrances"] == [{"edid": 0, "address": "Testweg 1"}]
        assert client.get("/buildings/99").status_code == 404
        for query in ("limit=0", "limit=1001", "offset=-1", "district=13", "gklas=1%20OR%201=1"):
            assert client.get(f"/buildings?{query}").status_code == 422
    with sqlite3.connect(registry) as connection:
        assert connection.execute("SELECT count(*) FROM buildings").fetchone()[0] == 2


def test_exports_preserve_null_geometry_and_escape_spreadsheet_input(registry: Path) -> None:
    """Detect truncated exports, fabricated coordinates and CSV formula execution."""
    application = create_app(registry)
    with TestClient(application) as client:
        features = client.get("/export.geojson").json()["features"]
        assert [feature["id"] for feature in features] == [11, 12]
        assert features[1]["geometry"] is None
        response = client.get("/export.csv?district=1")
        rows = list(csv.DictReader(response.text.splitlines()))
        assert len(rows) == 1
        assert rows[0]["address"] == "'=1+1"
        assert rows[0]["inbound"] == ""


def test_missing_database_is_not_created(tmp_path: Path) -> None:
    """Detect accidental write/create behavior at the read-only boundary."""
    path = tmp_path / "missing.sqlite3"
    application = create_app(path)
    with TestClient(application, raise_server_exceptions=False) as client:
        assert client.get("/health").status_code == 503
    assert not path.exists()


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
    output, database = tmp_path / "output.gz", tmp_path / "output.sqlite3"
    with pytest.raises(ValueError, match="Duplicate"):
        module.prepare(source, entrances, tmp_path / "absent-districts", tmp_path / "absent-footprints", output, database, "2026-12-05")
    assert not output.exists()
    assert not database.exists()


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
        "3,261,1004,1263,1060,,,2680500,1240000,2026-12-04\n"
        "4,262,1004,1220,1060,100,3,2680000,1240000,2026-12-04\n"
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
    output, database = tmp_path / "output.gz", tmp_path / "output.sqlite3"
    module.prepare(source, entrances, districts, footprints, output, database, "2026-12-05")
    payload = json.loads(gzip.decompress(output.read_bytes()))
    records = payload["buildings"]
    assert [record["egid"] for record in records] == [1, 2, 3]
    assert [record["index"] for record in records] == [0, 0, None]
    assert payload["coverage"]["mixedClassFootprints"] == 1
    assert records[0]["address"] is None
    assert records[0]["entranceCount"] == 2
    assert records[0]["grossFloorAreaProxy"] == 300
    assert records[0]["provenance"]["estimated"]["category"] == "ESTIMATED"
    assert records[2]["grossFloorAreaProxy"] is None
    assert records[2]["inbound"] is None
    with sqlite3.connect(database) as connection:
        assert connection.execute("SELECT count(*) FROM entrances WHERE egid=1").fetchone()[0] == 2

    # Coverage must still expose populated provenance after removing redundant source storage.
    application = create_app(database)
    original_database = database.read_bytes()
    with TestClient(application) as client:
        coverage = client.get("/coverage").json()
        assert coverage["coverage"]["existingRecords"] == 3
        assert coverage["sources"] == payload["sources"]
        assert coverage["sources"]["gwr"]["referenceDate"] == "2026-12-04"
        assert coverage["sources"]["footprints"]["sha256"] == payload["footprintSha256"]
    assert database.read_bytes() == original_database
