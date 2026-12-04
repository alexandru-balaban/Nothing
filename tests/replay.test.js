import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {runScenario} from '../src/engine.js';
import {createDefaultPlan,optimizeInfrastructure,planOperations} from '../src/infrastructure.js';
import {passengerTrainsAt} from '../src/rail.js';
import {roadReplaySpeed,trafficAt} from '../src/traffic.js';

const file = name => readFileSync(new URL('../public/data/'+name,import.meta.url));
const read = name => JSON.parse(file(name+'.json'));
const data = {stores:read('stores'),hubs:read('hubs'),distances:read('distances'),model:read('surrogate'),
  context:read('demand-context'),congestionLinks:read('congestion-links'),geometry:JSON.parse(gunzipSync(file('street-paths.gz'))),
  regionalRoad:read('regional-road'),accessNetwork:JSON.parse(gunzipSync(file('access-network.gz'))),
  origin:{id:'origin',lon:8.035,lat:47.392}};
const corridors = read('planning-corridors');
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);

test('the applied design uses the priced alignment, hub, orders and cost components',() => {
  const plan = createDefaultPlan(data.hubs,data.origin);
  plan.sites = [plan.sites[0]];
  const site = plan.sites[0];
  site.routes=['custom']; site.customPath=[[8.16,47.44],[8.27,47.42]]; site.areas=[1850];
  site.lon+=.006; site.tenure='lease';
  const scenario = {chain:'Coop',vehicleOverrides:{truck:{kmRate:3}},transferMinutes:20};
  const reference = runScenario(data,scenario);
  const {best} = optimizeInfrastructure(data,scenario,plan,corridors);
  assert.ok(best?.feasible);
  const replay = planOperations(data,scenario,best);
  assert.deepEqual(replay.orders,reference.orders);
  close(replay.selected.costPerPallet,best.totalPerEup);
  close(replay.selected.dailyCost,Object.values(replay.selected.breakdown).reduce((sum,n)=>sum+n,0));
  close(replay.selected.leadMinutes,best.leadMinutes);
  close(replay.baseline.costPerPallet,best.directPerEup);
  assert.deepEqual(replay.routes.find(r=>r.type==='shuttle').path,best.path);
  for (const route of replay.routes.filter(r=>r.type!=='shuttle')) assert.deepEqual(route.path[0],[site.lon,site.lat]);
  assert.equal(reference.neural.inDomain,false);
  site.areas=[1];
  assert.equal(optimizeInfrastructure(data,scenario,plan,corridors).best,null);
});

test('rush-hour rail lists unique runs, tracks city membership and preserves source timing',() => {
  const rail=read('rail'), trains=passengerTrainsAt(rail,480), city=trains.filter(t=>t.inCity);
  assert.equal(new Set(trains.map(t=>t.id)).size,trains.length);
  assert.ok(city.length>20 && city.length<trains.length);
  assert.ok(city.some(t=>t.atStation && t.station.includes('Zürich HB')));
  assert.ok(city.some(t=>t.line.startsWith('IC')) && city.some(t=>t.operator==='SZU'));
  assert.ok(trains.every(t=>['recorded','forecast','scheduled'].includes(t.timingBasis)));
  for (const minute of [0,180,480,1020,1439]) {
    const active=passengerTrainsAt(rail,minute);
    assert.equal(new Set(active.map(t=>t.id)).size,active.length);
    assert.ok(active.every(t=>Number.isFinite(t.lon) && Number.isFinite(t.lat)));
  }
});

test('hourly passages stay historical while the traffic scenario changes modeled speeds',() => {
  const traffic=read('traffic');
  assert.equal(trafficAt(traffic,480).vehiclesPerHour,76695);
  const congestion=Object.values(data.congestionLinks.detectors).find(v=>v.am>0);
  const segment={congestion};
  assert.ok(roadReplaySpeed(segment,{period:'am'})<roadReplaySpeed(segment,{period:'off'}));
  close(roadReplaySpeed(segment,{period:'pm',traffic:1.25})*1.25,roadReplaySpeed(segment,{period:'pm'}));
});
