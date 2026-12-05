# Building demand

The main viewer's **2D** mode shows building-level freight scenarios. Default map values are total mass-equivalent reference loads per site operating day, not physical pallet counts, observed shipment demand, CST data, or evidence of CST eligibility.

## Run and inspect

```sh
npm run dev
```

Open <http://127.0.0.1:5173/>, choose **2D**, then click a building. The compact popup shows available address, EGID, registered use, ground area, floors, mapped business names, and the modeled total. There is no freight sidebar.

- Open **Calculation and sources** for allocations, benchmark references, limitations, and researched profiles.
- Settings select median or mean, assumed commercial floors and area share, reference kg/EUP, and sensitivity factor. Changes recalculate the activity scenarios across the map.
- Close the popup with its close button, Escape, or an outside click. Panning closes selection.
- The existing 3D view, playback, calculator, and service-coverage calculations remain separate from this layer.

## Activity-based reference loads

[The scenario engine](../src/freight/scenario.js) transfers six published SVI 2019/003 Table 21 area-rate benchmarks from the [coefficient catalog](../public/data/freight-coefficients.json). Source rates describe total attraction plus production, in tonnes per 100 m² BGF per site operating day, at surveyed Swiss establishments without rail sidings.

| Modeled activity | Source coefficient ID |
|---|---|
| Retail | `t21-handel` |
| Restaurants and similar food/drink uses | `t21-gastro` |
| Hotels and similar accommodation | `t21-hotel` |
| Offices | `t21-buero` |
| Production/craft | `t21-produktion` |
| Warehousing | `t21-logistik` |

This OSM-tag crosswalk is a planning assumption, not verified NOGA classification or local applicability. Published medians are survey summaries; their local transfer remains a low-confidence, unvalidated scenario. Applicable mapped activities take precedence over registry-use proxies. Commercial GWR classes provide a fallback only when no mapped activities exist; mapped unsupported uses do not receive that fallback. Residential records without an applicable commercial activity remain unknown.

```text
assumed commercial BGF = GAREA × assumed commercial floors × commercial share
area per activity type = assumed commercial BGF ÷ distinct supported activity types
total tonnes/operating day = Σ(area per type ÷ 100 × published rate for that type)
reference EUP/operating day = total tonnes × 1,000 ÷ reference kg/EUP
```

Defaults use the published sample **median**, one assumed commercial floor, commercial share 1, and **500 kg/reference load**. One floor avoids multiplying by unverified commercial storeys; share 1 is an explicit full-ground-floor scenario, not measured commercial occupancy. Area is divided equally among distinct supported activity **types**, not tenants. Duplicate flags prevent repeated activity records from being counted; the engine never assigns the full building area to every POI.

The 500 kg value is an editable normalization, not an observed average payload, representative sector load, or pallet limit. No palletisation share is supplied or inferred. Physical pallet counts remain unknown. Changing the reference to 1,000 kg halves the displayed equivalents without changing modeled tonnes.

The chosen sensitivity factor defaults to 2: low/base/high are `base ÷ 2 / base / base × 2`. These are assumption sensitivities, not source quartiles, confidence intervals, or prediction bounds. The total is not automatically halved into inbound and outbound; neither direction is established.

The current default configuration produces reference-load scenarios for **7,236 footprints**. This is computed scenario coverage, not measured freight coverage or model validation. Source BGF, local sector applicability, rail status, allocation, palletisation, and payload remain unverified. Positive GAREA and one unambiguous GWR record are required; shared or missing records remain unknown. A rounded source median of zero does not establish zero freight.

## Researched-profile calculations

[The researched-profile engine](../src/freight/demand.js) accepts the following methods. Each produces low/base/high values independently. These profiles remain separate from the generic activity transfer.

| Method | EUP per operating day |
|---|---|
| `daily_pallets` | Supplied daily low/base/high values |
| `mass_per_day` | Tonnes/operating day × 1,000 × compatible share ÷ kg/EUP × flow ratio |
| `annual_pallets` | Annual EUP throughput ÷ operating days/year |
| `storage_turnover` | GAREA × usable-area fraction ÷ m²/pallet position ÷ turnover days |
| `deliveries` | Deliveries/week × EUP/delivery ÷ operating days/week |

Annual inputs must describe actual annual throughput, not storage or production capacity. Operating days are not automatically calendar days. Turnover days must use the same operating-day basis as the output.

Storage-turnover and delivery-frequency models are explicitly `ASSUMPTION` inputs. `GAREA` is building footprint, not total floor space, storage area, or sales area. A usable-area fraction models the share used for storage; its meaning, including utilisation where applicable, must come from the profile's rationale and source notes. It does not establish measured usable storage space.

Flows declare EUP as their output unit. Mass conversion requires explicit compatible-share, payload, and flow-ratio assumptions. The engine does not infer roll-container, parcel, or other cargo conversions. Two roll containers fitting a CST container does not establish their equivalence to one loaded Europallet.

## Published freight evidence

The separate [evidence dataset](../public/data/freight-evidence.json), accessed on 2026-12-05, contains nine public-source records. These do not replace the three numerical researched scenarios or resolve the 16 unknown building profiles.

- **Engrosmarkt:** 2026 sources report approximately 800 tonnes/day and 800 tonnes/night. These overlapping reports are not additive. The reported capability of 60–100 heavy trucks/night is not observed traffic; 60–70 trucks unloaded/day is a historical 2011 report, not a current count.
- **Herdern:** an undated case study reports approximately 300,000 rail pallet movements/year across goods receipt and dispatch, plus 15–25 rail wagons/day describing the same operation. Reporting year, operating days, and pallet standard are unknown. Site-wide traffic is not allocated to a selected footprint or the Pfingstweidstrasse 101 office.
- **Basel retail:** a 2016 report describes approximately 5–10 pallets/delivery for small branches, 15–25 for medium branches, and strictly more than 30 for large branches. These are external benchmarks, not observed Neumarkt demand or building-size assignments.

Source units and denominators remain unchanged. None of these records automatically establishes daily EUP demand: tonnes, vehicles, wagons, and unspecified pallets are not verified Europallets. Missing directions and dates remain unknown. The dataset retains unmapped sites and benchmarks without implying a building allocation; associated researched-profile sources appear under **Calculation and sources**.

## Researched-profile coverage

The [dataset](../public/data/building-demand.json), researched on 2026-12-05, covers 19 spatially associated GWR records with GAREA ≥ 5,000 m². Three have low-confidence numerical scenarios; 16 remain unknown. These 19 profiles take precedence: the generic activity transfer is not applied to their buildings. Their separate inbound/outbound scenarios appear in the popup disclosure, not as generic total map values. Smaller buildings have no researched profiles, but may receive activity-based reference-load scenarios.

| Scenario scope | Inbound EUP/operating day, low / base / high | Basis |
|---|---|---|
| Carmelo's Fleischshop only | 0.25 / 1 / 2 | One chosen replenishment batch/day; chosen EUP/batch |
| Neumarkt Altstetten: Migros and Denner only | 8 / 16 / 24 | Two identified supermarkets × one chosen batch/day × 4 / 8 / 12 EUP/batch |
| Zürcher Engrosmarkt: selected mass share | 250 / 666.67 / 1,500 | Reported mass × chosen compatible share ÷ chosen payload |

Carmelo's [website](https://www.carmelo-shop.ch) supports shop identity and activity, not delivery counts. The [Neumarkt tenant directory](https://www.neumarktaltstetten.ch/geschaefte) supports supermarket identity and opening days, not batch frequency or size. These scenarios do not estimate their whole buildings; other tenants and outbound flows remain unknown. A replenishment batch need not be a separate vehicle stop.

The [Engrosmarkt operator's 2026 report](https://zuercher-engrosmarkt.ch/news/news-archiv/fruehlingsgarten-2026-im-zuercher-engrosmarkt.html) states approximately 800 tonnes of food handled daily. This is reported throughput, not capacity or observed pallet counts. The scenario uses:

```text
EUP/operating day = 800 tonnes/day × 1,000 kg/tonne
                   × compatible share ÷ payload kg/EUP × flow ratio
low/base/high share:   25% / 50% / 75%
low/base/high payload: 800 / 600 / 400 kg/EUP
flow ratio:            1 for inbound and outbound
```

Shares, payloads, and equal inbound/outbound are assumptions. Equality treats reported handled mass as one-pass throughput without inventory change or spoilage; it does not establish two measured flows. Unconverted traffic is excluded from the numerical scenario, not assumed absent. This is whole-market source mass, not Zürich-city demand or a CST capture estimate. Payload is not a pallet or vehicle weight limit, and mass equivalence does not verify physical palletisation or cargo eligibility.

## Unknown, zero, and direction

`?` means unknown, not zero. Missing profiles, unsupported units or methods, capacity-only figures, and invalid inputs yield unknown demand. Valid explicit zero values remain zero.

Values must be finite, non-negative, and ordered `low ≤ base ≤ high`. Area-based estimates require positive GAREA; annual and weekly divisors must be positive and no greater than 366 and 7 respectively.

Inbound and outbound are separate flows. Do not add them as unique goods demand: the same goods may enter and leave a facility. Neither flow automatically represents cargo suitable for CST or a verified customer commitment.

When multiple GWR records share a footprint, the generic total remains unknown. The popup lists records separately and does not sum unverified allocations.

## Provenance and limits

[The viewer integration](../src/freight/view.js) loads version-1 demand profiles from `public/data/building-demand.json`, the full registry, OSM activity inventory, and coefficient catalog. Profiles identify the EGID and map index, name, rationale, confidence, flow inputs, and source links. Missing demand inputs do not establish zero freight.

Confidence is a profile label (`low`, `medium`, `high`, or `unknown`), not a calculated probability or validation of throughput. Read each rationale and source before reusing an estimate. A facility website can support identity or activity without establishing pallets/day; modeled rates remain assumptions.

Building classification uses [Zürich GWR](https://data.stadt-zuerich.ch/dataset/bau_gwr_gebaeude_best_od5501), dated 2026-12-04 in the map, for existing buildings (`GSTAT 1004`). Association is point-in-footprint, not verified EGID linkage; conflicting classes are excluded. OpenStreetMap website links identify possible occupants, not delivery volumes.

This layer does not establish route feasibility, operating schedules, cargo compatibility, or CST competitiveness. Those require separate operational and whole-chain cost models.
