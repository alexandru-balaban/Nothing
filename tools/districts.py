import json
from dataclasses import dataclass
from pathlib import Path

import shapely
import shapely.geometry


@dataclass
class Districts:
    """Official LV95 boundary and validated district geometry."""

    city: shapely.Geometry
    polygons: list[tuple[int, shapely.Geometry]]

    def district(self, point: shapely.Point) -> int | None:
        """Leave shared boundaries and overlapping district membership ambiguous."""

        # Shared edges must not acquire an arbitrary district owner.
        matches = [number for number, polygon in self.polygons if polygon.covers(point)]
        return matches[0] if len(matches) == 1 else None


def read(source: Path) -> Districts:
    """Require exactly twelve distinct, valid, nonempty official LV95 polygons."""

    # Reject malformed source structure rather than inferring geometry or coordinates.
    geography = json.loads(source.read_bytes())
    try:
        if geography["crs"]["properties"]["name"] != "urn:ogc:def:crs:EPSG::2056":
            raise ValueError("District source must explicitly declare EPSG:2056")
        polygons = []
        numbers = set()
        for feature in geography["features"]:
            name = feature["properties"]["name"]
            if isinstance(name, bool) or (name not in range(1, 13) and str(name) not in {str(number) for number in range(1, 13)}):
                raise ValueError("Invalid official district number")
            number = int(name)
            geometry = feature["geometry"]
            if not isinstance(geometry, dict) or geometry.get("type") not in {"Polygon", "MultiPolygon"}:
                raise ValueError("Expected official district polygon geometry")
            polygon = shapely.geometry.shape(geometry)
            if number in numbers or polygon.geom_type not in {"Polygon", "MultiPolygon"} or not polygon.is_valid or polygon.is_empty:
                raise ValueError("Duplicate, invalid or empty official district polygon")
            numbers.add(number)
            polygons.append((number, polygon))
    except (KeyError, TypeError, ValueError, shapely.errors.GEOSException) as error:
        raise ValueError("Malformed official district source; expected EPSG:2056 district polygons") from error
    if len(polygons) != 12:
        raise ValueError("Expected twelve valid official Zurich district polygons")
    city = shapely.union_all([polygon for _, polygon in polygons])
    return Districts(city=city, polygons=polygons)
