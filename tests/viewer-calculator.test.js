// The city viewer's calculator copies the app's best-site numbers so it can run without the
// route optimisation. This test recomputes them from the app's model and fails if they drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createDefaultPlan, optimizeInfrastructure, paybackYears} from '../src/infrastructure.js';
import {DEFAULTS, SCENARIOS, compute, railPerPallet} from '../src/viewer/calculator.js';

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
  near((DEFAULTS.tunnelCapital + DEFAULTS.tunnelRunning) * 1e6, fixed, 1e4, 'tunnel fixed cost');
  near(DEFAULTS.tunnelCapital * 1e6, row.tunnelCapitalPerYear, 1e4, 'tunnel capital');
  near(DEFAULTS.capex * 1e6, row.totalCapex, 1e6, 'capex');
  near(DEFAULTS.lineCapacity, row.annualLineCapacity / days, 1, 'line capacity');
});

test('calculator results match the app at several volumes', () => {
  for (const perDay of [500, 2000, 6667, 16577, 32400, 60000]) {
    const mine = compute(DEFAULTS, perDay), theirs = app(perDay);
    near(mine.tunnel, theirs.tunnel, .01, `tunnel @${perDay}`);
    near(mine.total, theirs.total, .01, `total @${perDay}`);
    const pb = paybackYears(row, perDay * days, credit);
    if (Number.isFinite(pb.years)) near(mine.payback, pb.years, pb.years * .01, `payback @${perDay}`);
    else assert.equal(mine.payback, Infinity);
  }
  near(compute(DEFAULTS, 6667).breakEven, 16577, 2, 'break-even');
});

test('discounted payback is never shorter than simple payback, and the existing scenario prices rail', () => {
  for (const k of ['new', 'existing']) for (const perDay of [1000, 6667, 20000]) {
    const r = compute(SCENARIOS[k], perDay);
    assert.ok(r.discounted >= r.payback, `${k} @${perDay}`);
  }
  near(SCENARIOS.existing.tunnelVariable, railPerPallet(), 1e-9, 'rail cost used');
  near(railPerPallet(), 46 * .5 * .128 * .94, 1e-9, 'rail cost formula');
  assert.equal(compute(DEFAULTS, 6667).discounted, Infinity);   // PV of the surplus never covers CHF 1.77 bn at 4%
  assert.ok(compute(DEFAULTS, 40000).over);
});
