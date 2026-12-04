# Zürich transport estimator

Compare the cost, service and street traffic implications of serving Zürich supermarkets by direct truck or via a proposed Cargo sous terrain hub. The Three.js map replays the simulated deliveries alongside historical road counts and Swiss passenger train records. The editable Blender fleet is in [tools/Zurich freight fleet.blend](tools/Zurich%20freight%20fleet.blend).

![Zürich passenger rail replay at 08:00, with 29 trains inside the city](docs/rail-replay.png)

## Run

Use Node.js 22.12 or later. The application serves its bundled data, maps, models and fonts locally. A running instance needs no data API keys.

```sh
npm ci
npm test
npm run dev
```

Open the local address printed by Vite. Append `/?view=rail#network` to open the train replay at 08:00 on 17 November 2026. For a production build, run `npm run build` and `npm run preview`.

## Run an experiment

1. Select a retailer, eligible freight share and traffic period. Use **Scenario settings** to change receiving frequency, format mix, fleet capacity, costs, speeds, transfer times, working hours and demand seed. Each hub and its direct-road comparator serve the same orders.
2. In **Network planner**, edit a site, add candidate sites inside the planning areas, move the origin or replace a tunnel by clicking its waypoints. Change floor areas, land price, tenure, building cost, fit-out, shared annual throughput and service constraints. The planner compares the feasible combinations by CHF per delivered Euro-pallet (EUP). Its regional map previews each design.
3. Choose **Apply to replay**. The city map, freight fleet, travel times and headline cost switch to the selected design together. Its label identifies the active site, alignment and area. The reference scenario uses a user-entered tunnel tariff. Applying a design uses annualized infrastructure cost per pallet. Edits to operating settings recalculate the reference day and infrastructure ranking. Export design inputs as JSON or download the cost, demand and corridor tables as CSV.
4. In **Network replay**, scrub the Zürich clock or press play. **Passenger rail** shows the municipal count, with cluster sizes where symbols overlap. Select a train to inspect its service, operator and stop-time basis. The historical traffic and passenger records provide the surroundings for the freight scenario.

At **08:00**, the replay reconstructs **29 passenger trains inside Zürich and 16 on its approaches**. All 45 use recorded stop timing. Three are dwelling at Zürich HB. At 03:00 the archive yields zero active services in the mapped extent. The extract contains 2,226 journey IDs and 51 service labels across SBB, SZU, SOB and Thurbo. Both day boundaries were checked at one-minute intervals. [Swiss operating records and field definitions](https://opentransportdata.swiss/en/cookbook/historic-and-statistics-cookbook/actual-data/)

## What the default case estimates

The search tested 18 combinations. Zürich Zentrum with a 900 m² hub and 39.0 km corridor-weighted tunnel was the least expensive feasible design in that set. At 62% site coverage the implied plot is about 1,452 m². Estimated infrastructure capital was CHF 1.773 billion, including CHF 5.11 million for the hub. At the assumed two million shared network EUP per year, the all-in delivery cost was **CHF 76.01/EUP**, versus **CHF 44.03/EUP by direct truck**. Changing shared throughput to one million EUP/year switched the preferred location to Urdorf. The model applies earlier engineering benchmarks to a hypothetical alignment. See the site-access, groundwater, loading-space and comparator critique in [the planning review](PLANNING_REVIEW.md). [Federal planning sheet](https://www.bav.admin.ch/dam/de/sd-web/6P5sfEsZmPWQ/ob-1-1-zuerich-limmattal.pdf) · [Tunnel engineering benchmark, p. 141](https://www.bav.admin.ch/dam/de/sd-web/te93mlK6cnaI/sug-erlaeuterungsbericht-cst.pdf#page=141)

Retailer rankings depend on the measure. A 2024 Swiss household sample counted 800 Migros and 566 Coop receipts and reported overrepresentation of Migros. This dataset does not establish Zürich customer footfall. [Receipt study, table 3](https://www.ernaehrungsatlas.ch/en/_files/ugd/d0b047_04d2cd40241345bcaff6fed4d919064a.pdf#page=15)

Coop has the most mapped supermarkets here, 60 across its included banners versus 34 for Migros. With the default inputs, estimated eligible demand is about 105 EUP/day for Coop and 56 for Migros. Receipt frequency, store format mix and take-up drive those figures. Retailer manifests, customer visits and freight contract rates would allow empirical validation. Coop’s existing Hardfeld rail-and-truck distribution is a material comparator for a pilot. [Basel freight study, pp. 45–46](https://media.bs.ch/original_file/ae2ad92a743f124bae0e8af462342a304ce745a8/staedtisches-gueterverkehrskonzept-basel-stadt.pdf#page=46) · [Coop annual report](https://report.coop.ch/en/milestones-2025/)

## Data and model

| Input | Observation | Model use and uncertainty |
|---|---|---|
| [Zürich counters](https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031) and [Rosengartenbrücke detector](https://data.stadt-zuerich.ch/dataset/ugz_verkehrsdaten_stundenwerte_rosengartenbruecke) | Hourly passages at 81 sites on 17 Nov 2026, including 76,695 passages from 08:00 to 09:00. Vehicle classes are observed at one bridge. | 127 mapped directional sections at 68 sites. Vehicle positions and off-bridge class mixes are sampled. One vehicle can cross multiple counters. |
| [Canton GPS travel times](https://geolion.zh.ch/geodatensatz/2850) | September 2025 weekday medians and interquartile ranges on 19 monitored inbound approaches. | The selected AM, off-peak or PM period is held across the freight day as a scenario. Matched road portions receive measured peak/off-peak factors. Road-symbol speeds and density use the same profile. Junction phases, queues and traffic induced by a new hub require additional observations. |
| [Swiss public transport IST archive](https://data.opentransportdata.swiss/dataset/ist-daten-v2) | Passenger operating records for 17 Nov and previous service-day spillover. Operator and time-quality codes travel with each run. | Map and train list use the same timestamps, service IDs and municipal boundary. Positions between stops are interpolated on representative tracks. Includes stopping and through passenger trains with usable archive records and geometry. Freight trains, trams and depot movements have separate reporting needs. |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) and [city residents by quarter](https://data.stadt-zuerich.ch/dataset/bev_bestand_jahr_quartier_od3240) | 166 mapped stores, 1,942 nearby activity POIs and 452,421 residents across 34 quarters in 2025. | Combines equal store weights, catchment residents and nearby activity. Default weights are 50%, 40% and 10%. Low/high drop-size scenarios are sensitivity bounds. Simulated orders are rounded to half pallets by retailer. |
| [Federal planning areas](https://www.bav.admin.ch/dam/de/sd-web/6P5sfEsZmPWQ/ob-1-1-zuerich-limmattal.pdf) and [CST status](https://www.cst.ch/en/status/) | Mapped search areas and historical engineering estimates. The Swiss project’s planning and authorization process was suspended in 2025. | A 300 m grid search prices alignment length and distance outside the planning envelope. Arbitrary new points use connectors to cached street anchors. Site availability, subsurface engineering, permits and operator participation are unverified. |

**Sources & assumptions** in the app records the units, data vintage, calculation and editable settings. The ambient day, corridor monitoring period, population year and 2023 construction benchmarks are displayed separately.

## Reproduction and neural model

- [Routing engine](src/engine.js) generates seeded orders and capacity-limited delivery tours with receiving windows. [Infrastructure search](src/infrastructure.js) reuses that routing calculation for each site and alignment. It tests a finite set of sites, route options and sizes. A mathematical global optimum across all parcels and possible tunnels is outside this search.
- [Train preparation](tools/prepare-rail.py) assembles the official operating-day archives, timetable stop coordinates and OSM railway paths. The compact output includes source URLs, coverage, quality counts and boundary geometry. [Traffic](tools/prepare-traffic.py), [congestion](tools/prepare-congestion.py), [demand](tools/prepare-demand.py) and [network](tools/prepare-network.py) preparation scripts document their inputs. The public GeoJSON inputs for the street routing tables are included in `data-inputs/`.
- [Neural training](tools/train-surrogate.py) fits a two-layer ReLU cost surrogate to 3,500 simulated days and holds out 800 entire days. Run `python tools/train-surrogate.py` with NumPy, scikit-learn and Node installed. The bundled model achieved CHF 1.13/EUP held-out mean absolute error and 87.4% agreement on the cheapest reference hub. It estimates the simulator’s operating costs. The planner uses explicit costs and constrained routing to select designs, including new locations outside the network’s training set.
- The basemap uses [OpenStreetMap contributors and ODbL](https://www.openstreetmap.org/copyright), [OpenFreeMap](https://openfreemap.org/), [Mapzen elevation](https://www.mapzen.com/projects/elevation/) and [©swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices), including [SWISSIMAGE](https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10) for the regional rail backdrop. Building footprints are mapped and heights are inferred where tags are missing. Font licenses accompany the local font files. The original START Hack case documents are distributed by the event organizer.
