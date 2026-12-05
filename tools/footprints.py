import gzip
import hashlib
import json
import math
from pathlib import Path

import shapely


class Footprints:
    """Keep original footprint identities and strict valid-polygon containment together."""

    longitude_scale = 111320 * math.cos(math.radians(47.386))

    def __init__(self, path: Path) -> None:
        """Load and hash both compressed asset bytes and their original JSON bytes."""

        # Preserve every source position, including invalid polygons, without repairing geometry.
        compressed = path.read_bytes()
        content = gzip.decompress(compressed)
        self.sha256 = hashlib.sha256(compressed).hexdigest()
        self.json_sha256 = hashlib.sha256(content).hexdigest()
        self.structures = json.loads(content)
        self.polygons = [shapely.Polygon(ring) for _, ring in self.structures]
        self.tree = shapely.STRtree(self.polygons)

    def project(self, longitude: float, latitude: float) -> tuple[float, float]:
        """Convert WGS84 coordinates to the original renderer's exact local coordinates."""
        return (longitude - 8.53) * self.longitude_scale, (47.386 - latitude) * 111180

    def containing(self, x: float, z: float) -> list[int]:
        """Return all strict valid matches in STRtree order, leaving ambiguity to callers."""

        # Boundaries and invalid geometry must never establish a footprint association.
        point = shapely.Point(x, z)
        return [int(index) for index in self.tree.query(point) if self.polygons[index].is_valid and self.polygons[index].contains(point)]
