import json
from pathlib import Path

import districts
import pytest
import shapely
import shapely.geometry


@pytest.fixture
def district_source(tmp_path: Path) -> Path:
    """Build adjacent districts with exact shared edges."""
    features = [
        {"properties": {"name": float(number)}, "geometry": shapely.geometry.mapping(shapely.box(number - 1, 0, number, 1))}
        for number in range(1, 13)
    ]
    source = tmp_path / "districts.json"
    source.write_text(json.dumps({"crs": {"properties": {"name": "urn:ogc:def:crs:EPSG::2056"}}, "features": features}))
    return source


def test_boundary_points_remain_inside_without_arbitrary_district(district_source: Path) -> None:
    """Preserve covers semantics while leaving shared-edge membership ambiguous."""
    boundary = districts.read(district_source)
    assert boundary.city.covers(shapely.Point(1, 0.5))
    assert boundary.district(shapely.Point(1, 0.5)) is None
    assert boundary.city.covers(shapely.Point(0, 0.5))
    assert boundary.district(shapely.Point(0, 0.5)) == 1
    assert boundary.district(shapely.Point(0.5, 0.5)) == 1
    assert not boundary.city.covers(shapely.Point(-0.1, 0.5))
    assert boundary.district(shapely.Point(-0.1, 0.5)) is None


@pytest.mark.parametrize("defect", ["duplicate", "empty", "invalid", "non-polygon", "missing-geometry", "wrong-crs", "missing-district"])
def test_rejects_sources_that_cannot_define_official_membership(district_source: Path, defect: str) -> None:
    """Reject corrupt boundaries before either caller makes retention decisions."""
    geography = json.loads(district_source.read_bytes())
    if defect == "duplicate":
        geography["features"].append(geography["features"][0])
    elif defect == "empty":
        geography["features"][0]["geometry"] = {"type": "Polygon", "coordinates": []}
    elif defect == "invalid":
        geography["features"][0]["geometry"] = {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]}
    elif defect == "non-polygon":
        geography["features"][0]["geometry"] = {"type": "Point", "coordinates": [0, 0]}
    elif defect == "missing-geometry":
        del geography["features"][0]["geometry"]
    elif defect == "wrong-crs":
        geography["crs"]["properties"]["name"] = "urn:ogc:def:crs:EPSG::4326"
    else:
        geography["features"].pop()
    district_source.write_text(json.dumps(geography))
    with pytest.raises(ValueError):
        districts.read(district_source)
