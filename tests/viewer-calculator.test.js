// The city viewer's calculator uses the app's cost formulas and best-site numbers so it can run
// without the route optimisation. Set to the app's own 39 km alignment (no train leg, no storage),
// it must reproduce the app; the 3 km Vorbahnhof → Europaallee case then only changes inputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createDefaultPlan, optimizeInfrastructure, paybackYears} from '../src/infrastructure.js';
import {DEFAULTS, compute, derive, line, stateFor, breakEvenHours, railPerPallet} from '../src/viewer/calculator.js';
// The app's setting: 40% of inbound pallets go back out, line open 18 h, no storage income.
const ROW_KM = 1322893782.8172 / 32e6;   // the app's shell km incl. its outside-corridor penalty
const APP = {...DEFAULTS, storagePrice: 0, rail: 0, tunnelKm: ROW_KM, hubCapex: 5.1058, urbanPremium: 0, outboundFill: 100};
const appState = perDay => ({inDay: perDay, outDay: perDay * .4, hours: 18});

const file = name => readFileSync(new URL('../public/data/' + name, import.meta.url));
const read = name => JSON.parse(file(name + '.json'));
const data = {origin: {id: 'origin', lon: 8.035, lat: 47.392}, stores: read('stores'), hubs: read('hubs'),
  distances: read('distances'), geometry: JSON.parse(gunzipSync(file('street-paths.gz'))),
  context: read('demand-context'), congestionLinks: read('congestion-links'), regionalRoad: read('regional-road'),
  accessNetwork: JSON.parse(gunzipSync(file('access-network.gz')))};
const row = optimizeInfrastructure(data, {}, createDefaultPlan(data.hubs, data.origin), read('planning-corridors')).best;
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);

// Same formulas as decision-overview.js (atVolume, breakEvenDay); that module imports CSS, so not importable here.
const days = row.operatingDays, v = row.tunnelVariablePerEup;
const fixed = row.annualTunnelCost - row.annualNetworkEup * v;
const credit = .4 * (25.63 - 14);
const app = perDay => {
  const n = perDay * days, tunnel = fixed / n + v;
  return {tunnel, total: row.totalPerEup - row.tunnelPerEup + tunnel - credit};
};

test('calculator defaults match the app model for the best site', () => {
  near(DEFAULTS.direct, row.directPerEup, .005, 'direct');
  near(DEFAULTS.road + DEFAULTS.handling + DEFAULTS.hub, row.totalPerEup - row.tunnelPerEup, .005, 'chain');
  const d = derive(APP);
  near(d.tunnelCapex, row.tunnelCapex, 1e4, 'tunnel investment');
  near(d.capital + d.upkeep, fixed, 1e4, 'tunnel fixed cost');
  near(d.capital, row.tunnelCapitalPerYear, 1e4, 'tunnel capital');
  near(d.capex, row.totalCapex, 1e5, 'capex');
  near(line(DEFAULTS, 18).perDirection * days, row.annualLineCapacity, 1, 'line capacity');
  near(DEFAULTS.rail, railPerPallet(), 1e-3, 'train cost');
});

test('calculator results match the app at several volumes', () => {
  for (const perDay of [500, 2000, 6667, 16577, 32400]) {
    const mine = compute(APP, appState(perDay)), theirs = app(perDay);
    near(mine.tunnel, theirs.tunnel, .01, `tunnel @${perDay}`);
    near(mine.total, theirs.total, .01, `total @${perDay}`);
    const pb = paybackYears(row, perDay * days, credit);
    if (Number.isFinite(pb.years)) near(mine.payback, pb.years, pb.years * .01, `payback @${perDay}`);
    else assert.equal(mine.payback, Infinity);
  }
  near(compute(APP, appState(6667)).breakEven, 16577, 2, 'break-even');
});

test('line: one carrier every 2 s at 36 km/h fills 3 km with 150 pallets per direction', () => {
  const l = line(DEFAULTS, 2);
  near(l.spacing, 20, 1e-9, 'spacing'); assert.equal(l.slots, 150); assert.equal(l.perDirection, 3600);
  const r = compute(DEFAULTS, {inDay: 1800, outDay: 1800, hours: 2});
  near(r.needHours, 1, 1e-9, 'hours needed'); assert.equal(r.stored, 300);
  near(r.storageYear, 300 * DEFAULTS.storagePrice * DEFAULTS.days, 1e-6, 'storage income');
  assert.equal(compute(DEFAULTS, {inDay: 1800, outDay: 1800, hours: 24}).stored, 0);   // never stops, nothing parked
  // fewer hours cost less to run
  assert.ok(compute(DEFAULTS, {inDay: 1800, outDay: 1800, hours: 2}).running < compute(DEFAULTS, {inDay: 1800, outDay: 1800, hours: 18}).running);
});

test('discounted payback is never shorter than simple payback', () => {
  for (const h of [4, 8, 12, 18]) {
    const r = compute(DEFAULTS, stateFor(DEFAULTS, h));
    assert.ok(r.discounted >= r.payback, `@${h} h`);
  }
  assert.equal(compute(APP, appState(6667)).discounted, Infinity);
});

test('volume is 1,800 pallets an hour each way times the hours the line runs', () => {
  assert.deepEqual(stateFor(DEFAULTS, 8), {inDay: 14400, outDay: 14400, hours: 8});
  const be = breakEvenHours(DEFAULTS);
  assert.ok(be > 1.5 && be < 4, `3 km tunnel break-even ${be} h`);
  const beApp = breakEvenHours(APP);
  assert.ok(beApp > 5 && beApp < 8, `39 km tunnel break-even ${beApp} h`);
  near(derive(DEFAULTS).tunnelCapex, (32 * 2.5 * 3 * 1.22 + 154) * 1e6, 1, '3 km investment');
  const p = compute(DEFAULTS, stateFor(DEFAULTS, 4)).payback;
  assert.ok(p > 13 && p < 17, `payback at 4 h ${p}`);
  near(compute(DEFAULTS, stateFor(DEFAULTS, be)).total, DEFAULTS.direct, .01, 'cost equals truck at break-even');
});
