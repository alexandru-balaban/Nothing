import csv
import io
import json
import os
import sqlite3
from collections.abc import Sequence
from contextlib import AbstractContextManager, closing
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import Response


def create_app(database: Path) -> FastAPI:
    """Create a read-only API over the generated Zurich registry."""
    application = FastAPI(title="Zurich building registry", version="1", root_path=os.environ.get("ZURICH_API_ROOT_PATH", ""))

    def connection() -> AbstractContextManager[sqlite3.Connection]:
        """Open an existing database without creating or modifying files."""
        return closing(sqlite3.connect(f"{database.resolve().as_uri()}?mode=ro", uri=True))

    def selected(district: int | None, gklas: int | None, limit: int | None = None, offset: int = 0) -> Sequence[dict]:
        """Bind caller filters and preserve deterministic EGID pagination."""
        clauses, values = [], []
        if district is not None:
            clauses.append("district=?")
            values.append(district)
        if gklas is not None:
            clauses.append("gklas=?")
            values.append(gklas)
        query = "SELECT record FROM buildings"
        if clauses:
            query += " WHERE " + " AND ".join(clauses)
        query += " ORDER BY egid"
        if limit is not None:
            query += " LIMIT ? OFFSET ?"
            values.extend((limit, offset))
        with connection() as opened:
            return [json.loads(row[0]) for row in opened.execute(query, values)]

    @application.get("/health", response_model=dict[str, str | int])
    def health() -> dict:
        """Check database availability and schema compatibility."""
        try:
            with connection() as opened:
                version = opened.execute("PRAGMA user_version").fetchone()[0]
                if version != 1:
                    raise HTTPException(status_code=503, detail="Unsupported registry schema")
                count = opened.execute("SELECT count(*) FROM buildings").fetchone()[0]
        except sqlite3.OperationalError as error:
            raise HTTPException(status_code=503, detail="Registry database unavailable") from error
        return {"status": "ok", "schemaVersion": version, "buildings": count}

    @application.get("/coverage", response_model=dict)
    def coverage() -> dict:
        """Expose measured registry coverage and exact source snapshots."""
        with connection() as opened:
            return {key: json.loads(value) for key, value in opened.execute("SELECT key,value FROM metadata")}

    @application.get("/buildings", response_model=list[dict])
    def buildings(
        district: Annotated[int | None, Query(ge=1, le=12)] = None,
        gklas: Annotated[int | None, Query(ge=1)] = None,
        limit: Annotated[int, Query(ge=1, le=1000)] = 100,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> Sequence[dict]:
        """Return filtered records, including unmatched official buildings."""
        return selected(district, gklas, limit, offset)

    @application.get("/buildings/{egid}", response_model=dict)
    def building(egid: int) -> dict:
        """Return one official building and all sourced entrances."""
        if egid <= 0:
            raise HTTPException(status_code=422, detail="EGID must be positive")
        with connection() as opened:
            row = opened.execute("SELECT record FROM buildings WHERE egid=?", (egid,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail="Building not found")
            record = json.loads(row[0])
            record["entrances"] = [
                json.loads(door[0]) for door in opened.execute("SELECT record FROM entrances WHERE egid=? ORDER BY edid", (egid,))
            ]
        return record

    @application.get("/export.csv", response_model=None)
    def export_csv(
        district: Annotated[int | None, Query(ge=1, le=12)] = None, gklas: Annotated[int | None, Query(ge=1)] = None
    ) -> Response:
        """Export filtered buildings without converting unknown values to zero."""
        records = selected(district, gklas)
        fields = [
            "egid",
            "index",
            "gklas",
            "gkat",
            "area",
            "floors",
            "lon",
            "lat",
            "easting",
            "northing",
            "district",
            "address",
            "postalCode",
            "grossFloorAreaProxy",
            "inbound",
            "outbound",
        ]
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        for record in records:
            safe = {
                key: "'" + value if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")) else value
                for key, value in record.items()
            }
            writer.writerow(safe)
        return Response(
            output.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="zurich-buildings.csv"'}
        )

    @application.get("/export.geojson", response_model=dict)
    def export_geojson(
        district: Annotated[int | None, Query(ge=1, le=12)] = None, gklas: Annotated[int | None, Query(ge=1)] = None
    ) -> dict:
        """Export WGS84 points, preserving records without coordinates as null geometries."""
        features = []
        for record in selected(district, gklas):
            geometry = (
                {"type": "Point", "coordinates": [record["lon"], record["lat"]]}
                if record["lon"] is not None and record["lat"] is not None
                else None
            )
            features.append({"type": "Feature", "id": record["egid"], "geometry": geometry, "properties": record})
        return {"type": "FeatureCollection", "features": features}

    return application


app = create_app(Path(os.environ.get("ZURICH_REGISTRY_DB", Path(__file__).resolve().parents[1] / ".local/zurich/zurich.sqlite3")))
