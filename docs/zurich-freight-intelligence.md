# Zürich freight intelligence

This work separates a Zürich building inventory from evidence about freight operations. Building coverage is not shipment coverage. The main viewer's 2D building estimates remain scenarios, not a calibrated citywide freight model.

## Scope and implementation status

Status describes inspected repository artifacts, not the full platform brief. **Implemented** means the artifact exists; it does not imply empirical validation. **Partial** means only part of the requested scope exists.

| Deliverable | Status | Available scope and remaining work |
|---|---|---|
| Zürich building map and inspection | Implemented | All 42,103 bundled footprints are available for inspection; full-registry metadata is attached where spatial association succeeds. Unlinked geometry remains unlinked. |
| Building-level freight scenarios | Implemented | Activity/area transfers yield 7,236 default reference-load scenarios; nineteen researched profiles remain separate: three numerical and sixteen unknown. No measured or validated citywide demand. |
| Published freight evidence | Implemented | Nine source records with original units and explicit limitations; not a freight census. |
| Official-source research catalog | Implemented | Seventeen source records: five acquired, nine accessible-only, and three restricted. Verification scope is recorded per source. |
| SVI 2019/003 coefficient extraction | Partial | Thirty-two total-rate records plus a selected supplement; six area rates support explicitly assumed activity transfers, not exhaustive extraction or validated local application. |
| Full municipal GWR registry and API | Implemented | 54,169 existing buildings, compressed static asset, SQLite registry, and read-only FastAPI endpoints with district/class filtering. No PostGIS or public spatial-query endpoint. |
| Residential and office freight estimation | Partial | Office scenarios use an assumed area-rate transfer; residential uses without applicable mapped commercial activity remain unknown. |
| Operational establishment and tenant inventory | Partial | 11,510 public OSM activity locations; no exhaustive establishment register, verified tenancy, headcounts, or freight allocations. |
| Empirical freight-demand model and validation | Not implemented | No observed building-level training set or independently validated demand model. |
| Building-to-building origin–destination inference | Not implemented | No observed OD matrix, fitted OD probabilities, or validated allocation model. |
| Freight network and hub optimization | Partial | The existing grocery planner searches finite site/alignment scenarios; it is not a citywide OD optimizer. |
| National building or logistics inventory | Not implemented | This phase is Zürich-only. |
| Reproducible platform deployment | Implemented | Current web/API images, Compose startup, read-only database access, live API checks, and desktop/mobile browser checks pass. |

These deliverables do not complete the platform brief. Registry coverage, research coverage, operational evidence, predictive validation, and deployment verification are separate measures.

## Phase 1: research before estimation

Research must establish what each source measures before joining it to a building or applying a rate.

1. Record the publisher, dataset identifier, source URL, license or reuse conditions, publication/reference period, retrieval date, and access result.
2. Preserve source units, directions, geographic scope, and denominators. Distinguish actual throughput from storage, handling, or access capacity.
3. Determine whether a record describes a legal entity, establishment, entire site, individual building, or transport movement.
4. Check geographic coverage, identifiers, coordinate systems, suppression, and update frequency before linkage.
5. Record unsupported fields and failed access explicitly. A dataset landing page or searchable interface is not evidence of a downloaded, usable table.
6. Apply coefficients only when the population, activity definition, denominator, and target unit match. Preserve report page/table references and qualification notes.

The existing [published evidence](../public/data/freight-evidence.json) preserves source-specific quantities. The [building-demand documentation](building-demand.md) records the activity-transfer method, three numerical researched profiles, and source limitations.

The [official-source catalog](../public/data/zurich-data-catalog.json) records access checks and request procedures as of 2026-12-05. `acquired` identifies an inspected local snapshot; `accessible` means the stated endpoint or metadata was checked, not that a complete dataset was downloaded. `restricted` identifies an application, contract, eligibility, or licensing gate. Check each record's evidence; acquisition does not establish unrestricted redistribution.

### Evidence currently available

| Source | Supported use | Not established |
|---|---|---|
| [Zürich GWR](https://data.stadt-zuerich.ch/dataset/bau_gwr_gebaeude_best_od5501) | Registered building identity, status, location, classification, and available area attributes | Occupants, employee counts, deliveries, or usable logistics area |
| [Mapped footprints](../public/data/map-structures.json.gz) and [classification metadata](../public/data/building-types.json) | Map geometry and documented spatial associations | Exact cadastral geometry or verified building-to-tenant allocation |
| [Published freight evidence](../public/data/freight-evidence.json) | Reported Engrosmarkt and Herdern quantities; external Basel retail benchmarks | Daily building-level EUP observations or Zürich-wide coefficients |
| [Scenario profiles](../public/data/building-demand.json) | Explicit assumptions and calculations for selected buildings | Observed freight volumes or a representative sample |
| [SVI coefficient catalog](../public/data/freight-coefficients.json) | Selected national survey rates with denominators, descriptive statistics, sample sizes, and page/table references | Zürich calibration, building-level observations, or EUP coefficients |
| [OSM activity inventory](../public/data/zurich-establishments.json.gz) | Public activity tags, names, websites, and documented spatial associations | Legal identity, verified occupancy, employment, NOGA classification, or freight demand |
| Public operator pages and OSM website tags | Possible activity and site/operator identity | Ownership, current occupancy, warehouse operations, or shipment counts |

The Basel retail observations remain external benchmarks. They do not identify a Zürich store's size class, delivery frequency, or annual operating calendar.

### SVI 2019/003

The [research metadata](../data-inputs/research/svi-2019-003.json) records the 215-page report review. All embedded text was parsed and reviewed; page-image inspection was selective. This is not exhaustive OCR or table-image verification.

The main catalog transcribes 32 total attraction-plus-production rates for establishments **without rail sidings**, in tonnes or van/truck movements per FTE or 100 m² BGF per site operating day. FTE is not employee headcount; BGF is not GWR `GAREA`. Matching denominators, activity classifications, and siding status are required for empirical application; the implemented scenario transfer explicitly assumes, rather than verifies, these matches.

The [supplement](../data-inputs/research/svi-2019-003-supplement.json) preserves 16 selected attraction/production records, four road-movement rates at siding sites, and eight contextual establishment means. Attraction/production movements describe transport activity, not gate entries/exits; never halve total rates to invent a split. Source-label discrepancies and unextracted rows remain explicit. Quartiles describe sample spread, not confidence or prediction intervals. Catalog `automaticApplication` remains false: the separate scenario engine makes an explicit assumption-driven transfer, not an empirically justified automatic application. No statistical model was trained.

The [scenario engine](../src/freight/scenario.js) selects six Table 21 tonnes/100 m² BGF rates for retail, restaurants, hotels, offices, production/craft, and warehousing. It defaults to sample medians. An assumed commercial BGF proxy (`GAREA × commercial floors × commercial share`) is shared equally across distinct supported activity types, not tenants or POIs. Mapped activities override registry proxies; unsupported mapped uses do not fall back to a commercial registry class. Duplicate flags are respected, and the 19 researched profiles bypass this generic transfer.

Default commercial floors and share are both 1: a full-ground-floor scenario, not measured occupancy or BGF. Total modeled tonnes are converted to **reference EUP** using an editable **500 kg/reference load** normalization. This is not an observed average payload; no physical palletisation share or inbound/outbound split is invented. A chosen factor-2 sensitivity is not a confidence interval. The 7,236 default numerical footprints measure scenario availability only; measured building EUP coverage remains unchanged.

### Access and privacy

No inaccessible establishment-level data or privacy-restricted STATENT headcounts are assumed to have been acquired. Public aggregates must not be relabeled as individual business employment. Missing data remain unknown.

Where access requires authorization, request the minimum fields needed, a permitted geographic resolution, the reference period, suppression rules, and explicit reuse terms. Prefer non-personal aggregates or operator-consented operational extracts. Do not publish confidential manifests, personal contact details, or restricted records in static assets.

For operational validation, request establishment/site identifiers, verified delivery locations, observation dates, direction, load-carrier type, loaded/empty distinction, quantities, and annual operating days. Vehicle arrivals and shipment lines need a documented deduplication rule.

## Registry and spatial methodology

The [registry pipeline](../tools/prepare-zurich-registry.py) selects municipality `GGDENR=261` and existing status `GSTAT=1004`, including residential and office uses. The [compressed registry](../public/data/zurich-buildings.json.gz) contains 54,169 records from the 2026-12-04 export, retrieved on 2026-12-05.

It dissolves all twelve official `adm_stadtkreise_a` district polygons in EPSG:2056, checks municipal containment, and assigns districts. All retained records fall inside this boundary and have a district. District geometry has a retrieval date, not an invented feature reference date. Coordinates are explicitly transformed for map display.

| Coverage measure | Count |
|---|---:|
| Existing municipal GWR records | 54,169 |
| Records strictly associated with a footprint | 43,731 |
| Associated footprints | 40,991 |
| Records retained without a footprint association | 10,438 |
| Shared footprints / mixed-class footprints | 1,479 / 624 |
| Entrance records / buildings with unique address summaries | 56,960 / 52,343 |
| Records with `GAREA ≥ 5,000 m²` / associated records in that group | 139 / 82 |

Of the 10,438 unassociated records, 10,418 have no strictly containing footprint and 20 have ambiguous footprint candidates. These counts describe spatial linkage, not freight-model completeness.

Preserve EGID as the building identifier. Keep the input snapshot, retrieval time, checksum, rejected-row counts, duplicate checks, and unmatched records. Report registry counts separately from mapped-footprint counts and freight-evidence counts.

Registry association uses strict spatial containment rather than verified EGID-to-footprint identity. Ambiguous associations are preserved without forcing nearest-building matches. A map without a matching footprint is not proof that a registered building is absent.

GWR `GAREA` is ground/footprint area, not gross floor area, sales area, warehouse area, or usable storage area. Neither multiplying by inferred floors nor applying a usable-area fraction makes the result measured space.

Multi-building sites and multi-occupant buildings require explicit allocation evidence. Do not assign all site throughput to an office address, duplicate site volumes across footprints, or split unknown tenant shares equally.

A registered headquarters identifies a legal address, not an operational warehouse. Company identity, establishment location, building association, and verified logistics activity are separate claims.

### Public activity inventory

The [OSM preparation script](../tools/prepare-zurich-establishments.py) streams selected activity nodes and valid closed ways from a Switzerland PBF, clipped to the official district union. Relations, generic buildings, and unsupported/open geometry are excluded; this is not a census.

The output contains 11,510 activity records across all twelve districts: 9,846 linked to 6,088 footprints and 1,664 retained without a link, including 13 ambiguous matches. Websites are present on 7,372 records. Fourteen potential duplicate records are flagged, not merged. Neither a shared footprint nor a nearby name match proves tenancy or duplication.

The PBF header timestamp is **2026-12-01T20:58:13Z**. Its MD5 matches the official `switzerland-261201.osm.pbf` download. The local filename contains `20261202`, but does not establish the source date. Original retrieval time is unknown and remains null; source hashes identify the actual bytes.

## Units and provenance

A **physical pallet** is an actual load carrier or handling unit reported by a source. **EUP** is the model's Europallet unit; mass-equivalent EUP is not proof that freight is physically palletized or compatible with a proposed service.

- Preserve unspecified source “pallets” as pallets unless the standard and counting convention are verified.
- Do not treat mass-equivalent reference loads as observed EUP or physical pallet counts.
- Do not automatically convert parcels, cages, roll containers, trucks, or rail wagons to EUP.
- A mass scenario requires explicit compatible share, payload kg/EUP, direction, and flow ratio. Keep each assumption visible.
- Annual throughput becomes daily throughput only with explicit operating days/year; do not silently divide by 365 or a standard work year.
- Keep inbound and outbound separate. Their sum may count the same goods twice.
- Keep reported capacity separate from observed throughput. Preserve unknown as unknown, not zero.

The current demand schema uses these `sourceCategory` values:

| Value | Meaning |
|---|---|
| `PUBLIC_DATA` | Publicly documented input; not necessarily an independently measured observation |
| `ASSUMPTION` | Chosen scenario input or modeling parameter |
| `DERIVED` | Calculation from identified inputs; it inherits their limitations |

These provenance categories are not confidence scores. Profile labels `low`, `medium`, `high`, and `unknown` are qualitative, not probabilities. Low/base/high scenarios are not statistical confidence intervals.

Coefficient records must retain their original denominator. Employee-, floor-area-, establishment-, and shipment-based rates are not interchangeable. A published regression parameter is not a model fitted to this registry.

## Estimation and validation limits

The three existing numerical profiles cover Carmelo's Fleischshop, the identified Neumarkt supermarkets, and a selected mass share at Engrosmarkt. Their input assumptions are not observations of the buildings' total demand. Other occupants, unconverted freight, and unsupported directions remain unknown.

Empirical citywide coverage requires operational observations and independent validation of activity, area, allocation, and output units. The implemented transfer expands scenario availability only. It does not propagate the three researched profiles as fitted coefficients or supply missing residential demand.

Training inputs must be labeled as observations, assumptions, or simulator outputs. The existing [cost surrogate](../tools/train-surrogate.py) learns simulated operating costs; it is not an empirical building-demand or OD model.

Before reporting predictive accuracy, define the observed target, sample and exclusions, spatial/temporal holdout, leakage controls, baseline, metrics, and uncertainty. No new demand-model accuracy, calibrated probabilities, or coverage performance is claimed here.

OD estimation requires documented origin/destination evidence and marginal totals. Geographic proximity, shared company names, or matching activities do not establish shipments. Any future probabilistic allocations must remain separate from observed links.

Optimization additionally requires validated cargo compatibility, receiving windows, capacities, road access, handling, costs, and service constraints. Existing grocery simulations do not establish feasibility or superiority for all Zürich freight.

## Run and reproduce

Requires Node.js 22.12+, Python 3.11+, and `uv` for the registry script's pinned dependencies:

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:5173/> when Vite uses its default port; otherwise use the printed address. Choose **2D**, then click a building for its compact popup. **Calculation and sources** exposes assumptions, editable reference-load settings, and researched evidence. No freight sidebar, map search, or classification filters are provided; API classification filters remain available. The existing 3D view, playback, calculator, and service-coverage model are unchanged.

```sh
npm test
npm run build
```

Prepare fresh official snapshots, the static asset, and `.local/zurich/zurich.sqlite3`:

```sh
uv run tools/prepare-zurich-registry.py
```

To reproduce the existing snapshot without redownloading:

```sh
uv run tools/prepare-zurich-registry.py \
  --source .local/zurich/sources/buildings.csv \
  --entrances .local/zurich/sources/entrances.csv \
  --districts .local/zurich/sources/districts.geojson \
  --retrieved 2026-12-05
```

The default invocation downloads current sources; it does not silently reuse cached files. Retain the original snapshot files to reproduce historical output.

```sh
python3 -m venv .local/zurich/api-venv
.local/zurich/api-venv/bin/pip install -r backend/requirements.txt
.local/zurich/api-venv/bin/python -m backend.api \
  --database .local/zurich/zurich.sqlite3 --host 127.0.0.1 --port 8000
```

Direct API routes are `/health`, `/coverage`, `/buildings`, `/buildings/{egid}`, `/export.csv`, and `/export.geojson`. Lists support `district`, `gklas`, `limit`, and `offset`; exports support the two classification filters. GeoJSON exports building points, not footprints. `/health` returns HTTP 503 when the database is absent or incompatible.

The SQLite registry supports district/class filtering; current API routes do not expose bounding-box or polygon queries.

Schema version 1 is recorded in the [initial SQL migration](../backend/migrations/001_registry.sql); the preparation pipeline creates the database. It is not a PostgreSQL/PostGIS deployment.

Reproduce the public activity inventory from the verified local PBF:

```sh
uv run tools/prepare-zurich-establishments.py \
  --source /tmp/opencode/ch-osm-switzerland-20261202.osm.pbf \
  --download-url https://download.geofabrik.de/europe/switzerland-261201.osm.pbf \
  --download-md5 4c7ce3c8d3e64f694db82b2757054d5f
```

This command requires that local source file; it does not download the PBF. The download URL and MD5 document verified source identity, not an invented retrieval date.

```sh
docker compose up --build
```

After registry preparation, Compose mounts `.local/zurich` read-only and binds the web port to loopback only. Open <http://127.0.0.1:8080/>; set `ZURICH_WEB_PORT` to change the host port. API requests use `/api/`, which nginx strips before forwarding; `ZURICH_API_ROOT_PATH=/api` preserves `/api` in OpenAPI. Missing database files are not generated at container startup. Registry API payloads and exports do not include the browser's reference-load scenarios.

Verified for the current viewer integration:

- `npm test` passed all 31 current JavaScript tests; `npm run build` passed with the existing approximately 640 kB root-chunk warning.
- Current web and API Docker images rebuilt successfully. The live stack returned HTTP 200 for `/` and `/api/health`; the retired standalone building-map route returned HTTP 404.
- Root-viewer browser checks confirmed 2D modeled labels and a compact building popup without a freight sidebar. An inspected MAN Energy Solutions footprint showed EGID 302005080, 24,628 m² ground area, six floors, and an unknown generic total because researched evidence takes precedence.
- Wengistrasse 7 displayed 7.16 reference EUP/operating day at 500 kg/reference load and 3.58 at 1,000 kg. These are scenario normalization checks, not freight observations.
- Desktop/mobile checks covered popup bounds, panning, Escape, and close-button behavior; freight labels were hidden in 3D. Verification containers and browser tabs were closed afterward.

Previously verified registry/API checks retained for context:

- Registry and OSM asset counts were inspected directly; both preparation scripts' `--help` passed.
- Seven Python tests passed: five registry/API and two establishment tests. One AnyIO alias deprecation warning was reported.
- Web and API Docker targets built; the non-root API container served `/health` against the read-only database and reported 54,169 buildings.
- Compose configuration and a live stack on port 18080 passed API checks: `/api/health`, filtered `/api/buildings`, `/api/export.csv`, and `/api/openapi.json` returned HTTP 200; `limit=1001` correctly returned HTTP 422. OpenAPI advertised `/api`.
- The activity inventory contains 11,510 activities, 6,088 linked footprints, and 1,664 unlinked records; these are linkage counts, not numerical-demand counts.
- Prior inspection at Wengistrasse 7 associated EGID 2366129 with five OSM activities, retaining source links and the 2026-12-01 snapshot timestamp.
- `git diff --check` passed. These checks verify the implemented slice, not an empirical demand model or the full platform brief.
