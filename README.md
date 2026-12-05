# Zürich freight planner

Compare the cost, service and street traffic implications of serving Zürich supermarkets by direct truck or via a proposed Cargo sous terrain hub. The Three.js map replays the simulated deliveries alongside historical road counts and Swiss passenger train records. The editable Blender fleet is in [tools/Zurich freight fleet.blend](tools/Zurich%20freight%20fleet.blend).

![Annual operator result, chosen tunnel and modeled road traffic for Zürich Zentrum](docs/overview.jpg)

## Run

Use Node.js 22.12 or later. This static frontend serves its bundled data, maps, models and fonts locally. It needs no runtime Python, API server, database, Docker, or data API keys.

```sh
npm ci
npm test
npm run dev
```

Open <http://127.0.0.1:5173/> when Vite uses its default port; otherwise use the printed address. Append `/?view=rail#network` to open the train replay at 08:00 on 17 November 2026.

For production, `npm run build` generates `dist/`. Deploy the contents of `dist/` to static hosting. Use `npm run preview` to check the build locally.

## Run an experiment

1. On **Overview**, choose a hub or use **Place a hub on map** to price a new location. New sites start with land and building assumptions from the nearest reference site. Change retailer or scenario settings to price a different delivery day. The **customer price** is the full door-to-door charge per pallet. By default it equals the modeled direct-truck cost, rounded to cents.
2. Read the annual site result. Revenue equals customer price × annual site pallets. Profit deducts last-mile vehicles, handling, hub costs and this volume’s share of annualized tunnel costs. Price edits hold demand fixed. Expand **Cost breakdown** to see the shared network throughput assumption. **Demand and traffic data** contains the retailer estimates, observed corridor times and exports.
3. Open **See traffic comparison**. The two maps replay the same seed, orders and clock under direct trucking and tunnel delivery. Inspect end-to-end and municipal freight vehicle-km, modeled freight congestion minutes, trip counts and an example store delivery. At matched directional counters, the model assumes observed hourly counts already contain the direct grocery trucks, subtracts those crossings and adds the tunnel fleet’s crossings. The maps share the residual background traffic and report match coverage. **Explore city in 3D** opens the street, train and delivery views.
4. Use **Edit this location** or **Designs** to move a hub, redraw a tunnel, change floor areas, buy or lease land, or edit throughput and capital assumptions. Inspect the selected row’s costs and click **Replay this design**. You can export inputs and results. Edits rerun the delivery day, compare every site, alignment and floor-area combination, and trace both fleets for your selection. **Run full simulation** repeats this pipeline with the current inputs and seed. The planner recommends the cheapest feasible combination. Use **Replay excluded design** to inspect a testable option that fails a planning constraint.

![Matched delivery scenarios on the regional road map at 08:00](docs/traffic-comparison.jpg)

At **08:00**, the replay reconstructs **29 passenger trains inside Zürich and 16 on its approaches**. All 45 use recorded stop timing. Three are dwelling at Zürich HB. At 03:00 the archive yields zero active services in the mapped extent. The extract contains 2,226 journey IDs and 51 service labels across SBB, SZU, SOB and Thurbo. Both day boundaries were checked at one-minute intervals. [Swiss operating records and field definitions](https://opentransportdata.swiss/en/cookbook/historic-and-statistics-cookbook/actual-data/)

## What the default case estimates

The search tested 18 combinations. Zürich Zentrum with a 900 m² hub and 39.0 km corridor-weighted tunnel was the least expensive feasible design in that set. At 62% site coverage the implied plot is about 1,452 m². Estimated infrastructure capital was CHF 1.773 billion, including CHF 5.11 million for the hub. At the assumed two million shared network EUP per year, the all-in delivery cost was **CHF 76.01/EUP**, versus **CHF 44.03/EUP by direct truck**. Changing shared throughput to one million EUP/year switched the preferred location to Urdorf. The model applies earlier engineering benchmarks to a hypothetical alignment. See the site-access, groundwater, loading-space and comparator critique in [the planning review](PLANNING_REVIEW.md). [Federal planning sheet](https://www.bav.admin.ch/dam/de/sd-web/6P5sfEsZmPWQ/ob-1-1-zuerich-limmattal.pdf) · [Tunnel engineering benchmark, p. 141](https://www.bav.admin.ch/dam/de/sd-web/te93mlK6cnaI/sug-erlaeuterungsbericht-cst.pdf#page=141)

Retailer rankings depend on the measure. A 2024 Swiss household sample counted 800 Migros and 566 Coop receipts and reported overrepresentation of Migros. This dataset does not establish Zürich customer footfall. [Receipt study, table 3](https://www.ernaehrungsatlas.ch/en/_files/ugd/d0b047_04d2cd40241345bcaff6fed4d919064a.pdf#page=15)

At the default reference price of CHF 44.03/pallet and 83,850 modeled site pallets/year, Zentrum earns about CHF 3.69 million revenue and incurs CHF 6.37 million annual cost including its share of infrastructure. The indicated loss is CHF 2.68 million/year before tax. The same 279.5 pallets require about 2,493 motor-vehicle km/day by direct truck and 806 via the hub. Inside the municipal boundary the corresponding distances are 527 and 806 km. More local delivery tours can accompany fewer regional truck km. These figures apply to the modeled freight, and the price is an assumption.

Coop has the most mapped supermarkets here, 60 across its included banners versus 34 for Migros. With the default inputs, estimated eligible demand is about 105 EUP/day for Coop and 56 for Migros. Receipt frequency, store format mix and take-up drive those figures. Retailer manifests, customer visits and freight contract rates would allow empirical validation. Coop’s existing Hardfeld rail-and-truck distribution is a material comparator for a pilot. [Basel freight study, pp. 45–46](https://media.bs.ch/original_file/ae2ad92a743f124bae0e8af462342a304ce745a8/staedtisches-gueterverkehrskonzept-basel-stadt.pdf#page=46) · [Coop annual report](https://report.coop.ch/en/milestones-2025/)

## Data and model

| Input | Observation | Model use and uncertainty |
|---|---|---|
| [Zürich counters](https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031) and [Rosengartenbrücke detector](https://data.stadt-zuerich.ch/dataset/ugz_verkehrsdaten_stundenwerte_rosengartenbruecke) | Hourly passages at 81 sites on 17 Nov 2026, including 76,695 passages from 08:00 to 09:00. Vehicle classes are observed at one bridge. | 127 mapped directional sections at 68 sites. Vehicle positions and off-bridge class mixes are sampled. One vehicle can cross multiple counters. |
| [Canton GPS travel times](https://geolion.zh.ch/geodatensatz/2850) | September 2025 weekday medians and interquartile ranges on 19 monitored inbound approaches. | The selected AM, off-peak or PM period is held across the freight day as a scenario. Matched road portions receive measured peak/off-peak factors. Road-symbol speeds and density use the same profile. Junction phases, queues and traffic induced by a new hub require additional observations. |
| [Swiss public transport IST archive](https://data.opentransportdata.swiss/dataset/ist-daten-v2) | Passenger operating records for 17 Nov and previous service-day spillover. Operator and time-quality codes travel with each run. | Map and train list use the same timestamps, service IDs and municipal boundary. Positions between stops are interpolated on representative tracks. Includes stopping and through passenger trains with usable archive records and geometry. Freight trains, trams and depot movements have separate reporting needs. |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) and [city residents by quarter](https://data.stadt-zuerich.ch/dataset/bev_bestand_jahr_quartier_od3240) | 166 mapped stores, 1,942 nearby activity POIs and 452,421 residents across 34 quarters in 2025. | Combines equal store weights, catchment residents and nearby activity. Default weights are 50%, 40% and 10%. Low/high drop-size scenarios are sensitivity bounds. Simulated orders are rounded to half pallets by retailer. |
| [Swiss OpenStreetMap extract](https://overpass.osm.ch/) and [FOSSGIS routing](https://routing.openstreetmap.de/about.html) | 240,382 regional routing nodes covering through roads and a denser western-corridor and city street network. The archived reference driving alignment measures 42.86 km outbound and 42.44 km inbound. | The reference scenario prices 39 km each way. Moved points use separate outward and return routes. The short parcel-to-network gap remains an estimate. |
| [Federal planning areas](https://www.bav.admin.ch/dam/de/sd-web/6P5sfEsZmPWQ/ob-1-1-zuerich-limmattal.pdf) and [CST status](https://www.cst.ch/en/status/) | Mapped search areas and historical engineering estimates. The Swiss project’s planning and authorization process was suspended in 2025. | A 300 m grid search prices alignment length and distance outside the planning envelope. For a moved hub or origin, the planner finds a connected road node and computes directional access using the offline OpenStreetMap network. Each endpoint reports its road-access gap and the configured limit. An estimated connector is labeled if routing fails. Site availability, subsurface engineering, permits and operator participation are unverified. |

**Sources & assumptions** in the app records the units, data vintage, calculation and editable settings. The ambient day, corridor monitoring period, population year and 2023 construction benchmarks are displayed separately.

## Reproduction and neural model

Python preparation scripts run offline to update bundled assets; they are not needed to run or deploy the website. See [registry and activity preparation](docs/zurich-freight-intelligence.md#run-and-reproduce) for snapshot commands and requirements.

- [Routing engine](src/engine.js) generates seeded orders and capacity-limited delivery tours with receiving windows. [Infrastructure search](src/infrastructure.js) reuses that routing calculation for each site and alignment. It tests a finite set of sites, route options and sizes. A mathematical global optimum across all parcels and possible tunnels is outside this search.
- [Train preparation](tools/prepare-rail.py) assembles the official operating-day archives, timetable stop coordinates and OSM railway paths. The compact output includes source URLs, coverage, quality counts and boundary geometry. [Traffic](tools/prepare-traffic.py), [congestion](tools/prepare-congestion.py), [demand](tools/prepare-demand.py) and [network](tools/prepare-network.py) preparation scripts document their inputs. The public GeoJSON inputs for the street routing tables are included in `data-inputs/`.
- [Neural training](tools/train-surrogate.py) fits a two-layer ReLU cost surrogate to 3,500 simulated days and holds out 800 entire days. Run `python tools/train-surrogate.py` with NumPy, scikit-learn and Node installed. The bundled model achieved CHF 1.13/EUP held-out mean absolute error and 87.4% agreement on the cheapest reference hub. It estimates the simulator’s operating costs. The planner uses explicit costs and constrained routing to select designs, including new locations outside the network’s training set.
- The basemap uses [OpenStreetMap contributors and ODbL](https://www.openstreetmap.org/copyright), [OpenFreeMap](https://openfreemap.org/), [Mapzen elevation](https://www.mapzen.com/projects/elevation/) and [©swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices), including [SWISSIMAGE](https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10) for the regional rail backdrop. Building footprints are mapped and heights are inferred where tags are missing. Font licenses accompany the local font files. The original START Hack case documents are distributed by the event organizer.
