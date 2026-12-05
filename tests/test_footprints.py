import gzip
import hashlib
import json
from pathlib import Path

from footprints import Footprints


def test_original_indices_exclude_boundaries_and_invalid_geometry_without_resolving_ambiguity(tmp_path: Path) -> None:
    """Catch repaired polygons, boundary matches, reindexing and arbitrary overlap selection."""
    structures = [
        [20, [[10, 0], [14, 4], [10, 4], [14, 0]]],
        [30, [[0, 0], [4, 0], [4, 4], [0, 4]]],
        [40, [[2, 2], [6, 2], [6, 6], [2, 6]]],
    ]
    content = (json.dumps(structures, indent=2) + "\n").encode()
    compressed = gzip.compress(content, mtime=123)
    path = tmp_path / "footprints.gz"
    path.write_bytes(compressed)
    footprints = Footprints(path)

    # Asset fingerprints include exact compressed and decompressed bytes, not reserialized JSON.
    assert footprints.sha256 == hashlib.sha256(compressed).hexdigest()
    assert footprints.json_sha256 == hashlib.sha256(content).hexdigest()
    assert len(footprints.polygons) == 3

    # Strict containment preserves source positions and all ambiguous candidates.
    assert footprints.containing(1, 1) == [1]
    assert footprints.containing(0, 2) == []
    assert footprints.containing(12, 3) == []
    assert footprints.containing(7, 7) == []
    assert set(footprints.containing(3, 3)) == {1, 2}

    # Keep exact renderer arithmetic, rather than an equivalent reordered expression.
    assert footprints.project(8.54, 47.38) == (753.6985298331244, 667.0800000000253)
