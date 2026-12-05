import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateFlow, estimateRecord, footprintDemand, readDemandProfiles, safeUrl} from '../src/freight/demand.js';
import {evidenceForBuilding, readFreightEvidence} from '../src/freight/evidence.js';
import {geometryArea, matchesBuilding, readBuildingRegistry, readEstablishments} from '../src/freight/buildings.js';
import {activityScenario, readScenarioCoefficients, scenarioDefaults} from '../src/freight/scenario.js';
import {readFileSync} from 'node:fs';

const scenarioCoefficients = readScenarioCoefficients(JSON.parse(readFileSync(new URL('../public/data/freight-coefficients.json', import.meta.url))));

test('commercial scenario uses 100 m² BGF denominator and total flow without inventing directional halves', () => {
    const building = {records: [{area: 100, gklas: 1230}]};
    const estimate = activityScenario(building, [], scenarioCoefficients);
    assert.equal(estimate.tonnes, 0.63);
    assert.equal(estimate.base, 1.26);
    assert.equal(estimate.direction, 'total');
    assert.equal(estimate.inbound, undefined);
    assert.equal(estimate.outbound, undefined);
    assert.equal(activityScenario(building, [], scenarioCoefficients, {...scenarioDefaults, payloadKg: 1000}).base, 0.63);
    assert.equal(activityScenario(building, [], scenarioCoefficients, {...scenarioDefaults, statistic: 'mean'}).tonnes, 16.12);
});

test('mixed office footprint shares one area among distinct commercial activities and excludes duplicate representations', () => {
    const building = {records: [{area: 300, gklas: 1220}]};
    const entries = [
        {id: 'osm:node:1', tags: {shop: 'supermarket'}, potentialDuplicateIds: ['osm:way:2']},
        {id: 'osm:way:2', tags: {shop: 'supermarket'}},
        {id: 'osm:node:3', tags: {shop: 'supermarket'}},
        {id: 'osm:node:4', tags: {amenity: 'food_court'}},
        {id: 'osm:node:5', tags: {office: 'government'}}
    ];
    const estimate = activityScenario(building, entries, scenarioCoefficients);
    assert.equal(estimate.excludedDuplicates, 1);
    assert.equal(estimate.allocation.length, 3);
    assert.equal(estimate.allocation.reduce((sum, entry) => sum + entry.areaM2, 0), 300);
    assert.ok(Math.abs(estimate.tonnes - 0.69) < 1e-10);
    assert.equal(activityScenario(building, [...entries, entries[0]], scenarioCoefficients).tonnes, estimate.tonnes);
    const residentialShop = activityScenario({records: [{area: 100, gklas: 1122}]}, [entries[0]], scenarioCoefficients);
    assert.equal(residentialShop.base, 1.26);
});

test('unknown activity, missing or overlapping areas and invalid assumptions do not become zero demand', () => {
    for (const building of [{records: []}, {records: [{area: 100, gklas: 1122}]},
        {records: [{area: null, gklas: 1230}]}, {records: [{area: 100, gklas: 1230}, {area: 100, gklas: 1220}]}]) {
        assert.equal(activityScenario(building, [], scenarioCoefficients).status, 'unknown');
    }
    const building = {records: [{area: 100, gklas: 1230}]};
    for (const change of [{payloadKg: 0}, {payloadKg: NaN}, {floors: -1}, {areaShare: 2}, {statistic: 'q1'},
        {sensitivityFactor: 0.5}, {sensitivityFactor: Number.MAX_VALUE}]) {
        assert.equal(activityScenario(building, [], scenarioCoefficients, {...scenarioDefaults, ...change}).status, 'unknown');
    }
    assert.equal(activityScenario(building, [], scenarioCoefficients, {...scenarioDefaults, areaShare: 0}).base, 0);
    const zero = new Map(scenarioCoefficients);
    zero.set('retail', {...zero.get('retail'), median: 0});
    const estimate = activityScenario(building, [], zero);
    assert.equal(estimate.base, 0);
    assert.equal(estimate.roundedBenchmarkZero, true);
});

test('researched waterworks and unsupported mapped uses cannot fall back to industrial freight', () => {
    const building = {records: [{egid: 123, area: 100, gklas: 1251}]};
    const reviewed = new Map([[123, {name: 'Waterworks', rationale: 'Piped water is not pallet freight.'}]]);
    assert.equal(activityScenario(building, [], scenarioCoefficients, scenarioDefaults, reviewed).status, 'unknown');
    for (const tags of [{industrial: 'water_works'}, {amenity: 'hospital'}, {amenity: 'school'}]) {
        assert.equal(activityScenario(building, [{id: 'osm:node:1', tags}], scenarioCoefficients).status, 'unknown');
    }
});

test('full registry retains mixed classes and unmatched identities but rejects broken associations', () => {
    const residential = {egid: 1, index: 0, gklas: 1122, gstat: 1004, area: 80};
    const office = {egid: 2, index: 0, gklas: 1220, gstat: 1004, area: 6000};
    const unmatched = {egid: 3, index: null, gklas: null, gstat: 1004, area: null};
    const data = {footprintCount: 2, buildings: [residential, office, unmatched]};
    const records = readBuildingRegistry(data, 2);
    assert.equal(records, data.buildings);
    const shared = {records: records.slice(0, 2)};
    assert.equal(matchesBuilding(shared, 'residential', false), true);
    assert.equal(matchesBuilding(shared, 'office', true), true);
    assert.equal(shared.records.length, 2);
    assert.equal(matchesBuilding({records: [residential]}, 'residential', true), false);
    assert.equal(matchesBuilding({records: []}, 'all', false), true);
    assert.equal(matchesBuilding({records: []}, 'unknown', false), true);
    assert.equal(matchesBuilding({records: []}, 'unknown', true), false);
    for (const invalid of [{...office, index: 2}, {...office, egid: 1}, {...office, area: -1}]) {
        assert.throws(() => readBuildingRegistry({...data, buildings: [residential, invalid]}, 2));
    }
    assert.throws(() => readBuildingRegistry(data, 3));
});

test('derived footprint area does not replace missing official GAREA or create freight', () => {
    const ring = [[10, 20], [14, 20], [14, 23], [10, 23]];
    assert.equal(geometryArea(ring), 12);
    assert.equal(geometryArea([...ring].reverse()), 12);
    const building = {egid: 123, area: null, geometryArea: geometryArea(ring)};
    assert.equal(estimateRecord(building, undefined, 10).inbound.status, 'unknown');
});

test('establishment imports preserve unlinked source entries but cannot attach out-of-range geometry', () => {
    const entry = {id: 'osm:node:123', name: null, index: null, tags: {shop: 'bakery'}, employeeCount: null};
    const entries = [entry, {...entry, id: 'osm:way:456', index: 1}];
    assert.equal(readEstablishments({footprintCount: 2, establishments: entries}, 2), entries);
    assert.equal(entries[0].employeeCount, null);
    assert.throws(() => readEstablishments({footprintCount: 2, establishments: [{...entry, index: 2}]}, 2));
    assert.throws(() => readEstablishments({footprintCount: 2, establishments: [{...entry, tags: {shop: 3}}]}, 2));
    assert.throws(() => readEstablishments({footprintCount: 2, establishments: [{...entry, id: 'javascript:123'}]}, 2));
});

const daily = {method: 'daily_pallets', unit: 'EUP', low: 4, base: 8, high: 12};
const record = {egid: 123, index: 7, gklas: 1252, area: 5000};

test('reported mass converts through explicit scenario shares, payloads and a separate directional ratio', () => {
    const flow = {method: 'mass_per_day', unit: 'EUP', quantityKind: 'scenario', sourceCategory: 'DERIVED',
        tonnesPerOperatingDay: 800, compatibleShare: {low: 0.25, base: 0.5, high: 0.75},
        payloadKgPerEup: {low: 800, base: 600, high: 400}, flowRatio: 1};
    const inbound = calculateFlow(flow);
    assert.equal(inbound.status, 'estimated');
    assert.equal(inbound.low, 250);
    assert.ok(Math.abs(inbound.base - 666.6666666666666) < 1e-10);
    assert.equal(inbound.high, 1500);
    assert.equal(calculateFlow({...flow, flowRatio: 0.5}).high, 750);
    assert.equal(calculateFlow({...flow, flowRatio: 0}).base, 0);
    for (const invalid of [
        {tonnesPerOperatingDay: NaN}, {tonnesPerOperatingDay: -1}, {flowRatio: undefined},
        {flowRatio: -1}, {flowRatio: Infinity}, {quantityKind: 'capacity'}, {sourceCategory: 'PUBLIC_DATA'},
        {compatibleShare: {...flow.compatibleShare, base: 1.1}},
        {compatibleShare: {...flow.compatibleShare, low: -0.1}},
        {payloadKgPerEup: {...flow.payloadKgPerEup, base: 0}},
        {payloadKgPerEup: {...flow.payloadKgPerEup, base: Infinity}}
    ]) {
        assert.equal(calculateFlow({...flow, ...invalid}).status, 'unknown');
    }
});

test('annual actual pallet throughput uses operating days, not calendar days or storage capacity', () => {
    const flow = {method: 'annual_pallets', unit: 'EUP', quantityKind: 'throughput',
        operatingDaysPerYear: 250, low: 2500, base: 5000, high: 7500};
    assert.deepEqual(calculateFlow(flow), {status: 'estimated', low: 10, base: 20, high: 30});
    assert.equal(calculateFlow({...flow, quantityKind: 'capacity'}).status, 'unknown');
    assert.equal(calculateFlow({...flow, unit: 'roll containers'}).status, 'unknown');
    assert.equal(calculateFlow({...flow, operatingDaysPerYear: 0}).status, 'unknown');
    assert.equal(calculateFlow({...flow, operatingDaysPerYear: 367}).status, 'unknown');
    assert.equal(calculateFlow({...flow, base: '5000'}).status, 'unknown');
});

test('storage turnover requires explicit assumptions and valid usable footprint', () => {
    const flow = {method: 'storage_turnover', unit: 'EUP', sourceCategory: 'ASSUMPTION',
        usableAreaFraction: 0.5, squareMetresPerPalletPosition: 5,
        turnoverDays: {low: 20, base: 10, high: 5}};
    assert.deepEqual(calculateFlow(flow, 1000), {status: 'estimated', low: 5, base: 10, high: 20});
    for (const area of [null, 0, -1, Infinity, NaN, '1000']) {
        assert.equal(calculateFlow(flow, area).status, 'unknown');
    }
    assert.equal(calculateFlow({...flow, sourceCategory: 'PUBLIC_DATA'}, 1000).status, 'unknown');
    assert.equal(calculateFlow({...flow, usableAreaFraction: 2}, 1000).status, 'unknown');
});

test('delivery-based demand models drops and pallet loads without treating cages as pallets', () => {
    const flow = {method: 'deliveries', unit: 'EUP', sourceCategory: 'ASSUMPTION', operatingDaysPerWeek: 6,
        deliveriesPerWeek: {low: 6, base: 12, high: 18}, palletsPerDelivery: {low: 2, base: 3, high: 4}};
    assert.deepEqual(calculateFlow(flow), {status: 'estimated', low: 2, base: 6, high: 12});
    assert.equal(calculateFlow({...flow, unit: 'cages'}).status, 'unknown');
    assert.equal(calculateFlow({...flow, operatingDaysPerWeek: 0}).status, 'unknown');
});

test('missing or malformed demand stays unknown while explicitly evidenced zero remains zero', () => {
    for (const flow of [null, {...daily, low: -1}, {...daily, base: Infinity}, {...daily, low: 9},
        {...daily, high: NaN}, {...daily, method: 'storage_capacity'}]) {
        assert.equal(calculateFlow(flow).status, 'unknown');
    }
    assert.deepEqual(calculateFlow({...daily, low: 0, base: 0, high: 0}),
        {status: 'estimated', low: 0, base: 0, high: 0});
});

test('an editable inbound override recalculates demand without changing outbound or mutating evidence', () => {
    const profile = {inbound: daily, outbound: {...daily, low: 1, base: 2, high: 3}};
    const estimate = estimateRecord(record, profile, 10);
    assert.deepEqual(estimate.inbound, {status: 'estimated', low: 50, base: 50, high: 50, override: true});
    assert.deepEqual(estimate.outbound, {status: 'estimated', low: 1, base: 2, high: 3});
    assert.equal(estimateRecord(record, profile).inbound.base, 8);
    assert.equal(estimateRecord(record, profile, NaN).inbound.status, 'unknown');
    assert.equal(estimateRecord({...record, area: 0}, profile, 10).inbound.status, 'unknown');
    assert.equal(estimateRecord(record, profile, 0).inbound.base, 0);
});

test('a shared footprint never double-counts records even if both have estimates', () => {
    const second = {...record, egid: 124};
    const profiles = new Map([[123, {inbound: daily}], [124, {inbound: daily}]]);
    assert.equal(footprintDemand([record], profiles, new Map()).base, 8);
    assert.equal(footprintDemand([record, second], profiles, new Map()).status, 'unknown');
    assert.equal(footprintDemand([{...record, egid: 999}], profiles, new Map()).status, 'unknown');
});

test('demand boundary rejects duplicate associations and unsafe source links', () => {
    const profile = {egid: 123, index: 7, name: 'Synthetic warehouse', rationale: 'Synthetic fixture',
        confidence: 'low', sources: [{label: 'Public reference', url: 'https://example.org/report'}],
        inbound: daily, outbound: null};
    assert.equal(readDemandProfiles({version: 1, buildings: [profile]}).get(123).inbound.base, 8);
    for (const buildings of [[profile, profile], [{...profile, index: -1}],
        [{...profile, sources: [{label: 'Unsafe', url: 'javascript:alert(1)'}]}]]) {
        assert.throws(() => readDemandProfiles({version: 1, buildings}));
    }
    assert.equal(safeUrl('https://user:secret@example.org'), null);
    assert.equal(safeUrl('data:text/html,broken'), null);
});

const published = {id: 'synthetic-mass', name: 'Synthetic site', buildingEgids: [123], kind: 'site',
    metricLabel: 'Reported throughput', value: 800, unit: 'tonnes/day', scope: 'Whole market',
    direction: 'Throughput; direction unspecified', referencePeriod: '2026 report', publicationDate: null,
    sourceUrl: 'https://example.org/report', sourceTitle: 'Public report', sourceCategory: 'PUBLIC_DATA',
    accessed: '2026-12-05', notes: ['Approximate mass, not observed Europallet counts.']};

test('published mass and per-delivery benchmarks cannot become daily Europallet demand', () => {
    const records = readFreightEvidence({version: 1, records: [published,
        {...published, id: 'synthetic-benchmark', kind: 'benchmark', buildingEgids: [], value: undefined,
            low: 5, high: 10, unit: 'pallets/delivery', scope: 'Basel retail comparison, not Zürich'}]});
    assert.equal(calculateFlow(records[0]).status, 'unknown');
    assert.equal(calculateFlow(records[1]).status, 'unknown');
    assert.deepEqual(evidenceForBuilding(records, 123).map((entry) => entry.id), ['synthetic-mass']);
    assert.deepEqual(evidenceForBuilding(records, 124), []);
    assert.equal(estimateRecord(record, {inbound: daily}).inbound.base, 8);
});

test('published evidence rejects invalid quantities, unsafe links and ambiguous site assignments', () => {
    for (const change of [
        {value: -1}, {value: Infinity}, {value: '800'}, {value: null},
        {value: undefined, low: 10, high: 5}, {value: undefined, low: 5},
        {low: 5, high: 10}, {sourceUrl: 'javascript:alert(1)'},
        {buildingEgids: ['123']}, {kind: 'benchmark'}, {lowerBoundExclusive: true}, {value: undefined}
    ]) {
        assert.throws(() => readFreightEvidence({version: 1, records: [{...published, ...change}]}));
    }
    const unknown = readFreightEvidence({version: 1, records: [{...published, direction: null}]});
    assert.equal(unknown[0].direction, null);
    const bound = readFreightEvidence({version: 1,
        records: [{...published, value: undefined, lowerBound: 30, lowerBoundExclusive: true, unit: 'pallets/delivery'}]});
    assert.equal(bound[0].lowerBound, 30);
    assert.equal(calculateFlow(bound[0]).status, 'unknown');
});
