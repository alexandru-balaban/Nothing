import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createDefaultPlan,designImpact,optimizeInfrastructure} from '../src/infrastructure.js';
import {compareRoadImpact} from '../src/design-impact.js';

const file=name=>readFileSync(new URL('../public/data/'+name,import.meta.url));
const read=name=>JSON.parse(file(name+'.json'));
const data={origin:{id:'origin',lon:8.035,lat:47.392},stores:read('stores'),hubs:read('hubs'),
  distances:read('distances'),geometry:JSON.parse(gunzipSync(file('street-paths.gz'))),
  context:read('demand-context'),congestionLinks:read('congestion-links'),regionalRoad:read('regional-road'),
  accessNetwork:JSON.parse(gunzipSync(file('access-network.gz')))};
const geometry=read('planning-corridors');
const boundary=read('rail').boundary;
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);

test('both traffic cases deliver the same orders and replay the journeys used for the financial ranking',()=>{
  const ranked=optimizeInfrastructure(data,{},createDefaultPlan(data.hubs,data.origin),geometry);
  const center=ranked.best, suburb=ranked.alternatives.find(row=>row.siteId==='urdorf'&&row.feasible);
  const first=designImpact(data,{},center,boundary);
  const second=designImpact(data,{},suburb,boundary);
  assert.deepEqual(first.impact.direct,second.impact.direct);
  assert.notEqual(first.impact.tunnel.motorKm,second.impact.tunnel.motorKm);
  for(const [result,row] of [[first,center],[second,suburb]]){
    assert.deepEqual(result.direct.orders,result.tunnel.orders);
    for(const replay of [result.direct,result.tunnel]){
      close(replay.deliveries.reduce((sum,d)=>sum+d.pallets,0),row.dailyEup);
    }
    close(result.direct.selected.costPerPallet,row.directPerEup);
    close(result.tunnel.selected.costPerPallet,row.totalPerEup);
    const before=result.impact.direct, after=result.impact.tunnel;
    close(before.motorKm,result.direct.selected.km);
    close(after.motorKm,result.tunnel.fleet.filter(f=>['truck','van'].includes(f.type)).reduce((sum,f)=>sum+f.km,0));
    close(after.congestionMinutes,row.delayMinutes);
    close(before.congestionMinutes,result.direct.baseline.delayMinutes);
    assert.ok(after.motorKm>=after.cityMotorKm && after.cityMotorKm>0);
    assert.ok(before.motorDriveHours<=before.motorTourHours);
    assert.ok(after.motorDriveHours<=after.motorTourHours);
    assert.deepEqual(result.tunnel.routes.find(r=>r.type==='shuttle').path,row.path);
    for(const r of result.direct.routes){
      assert.equal(r.type,'truck');
      assert.equal(r.approachGeometry,'mapped-driving-route');
      assert.deepEqual(r.path[0],data.regionalRoad.origin);
      assert.deepEqual(r.path.at(-1),data.regionalRoad.origin);
      assert.deepEqual(r.path[r.distanceSpans[0].end],data.regionalRoad.gateway);
      close(r.distanceSpans.reduce((sum,s)=>sum+s.km,0),r.km);
      for(let i=1;i<r.timeline.length;i++)assert.ok(r.timeline[i].minute+1e-6>=r.timeline[i-1].minute);
    }
    const sample=result.impact.exampleDelivery;
    const store=result.direct.orders.find(o=>o.id===sample.id);
    assert.deepEqual([sample.lon,sample.lat],[store.lon,store.lat]);
    close(sample.directArrivalMinute, Math.max(...result.direct.deliveries.filter(d=>d.id===store.id).map(d=>d.minute)));
    close(sample.tunnelArrivalMinute, Math.max(...result.tunnel.deliveries.filter(d=>d.id===store.id).map(d=>d.minute)));
    assert.ok(result.direct.routes.some(r=>sample.directRouteIds.includes(r.id)));
    assert.ok(result.tunnel.routes.some(r=>sample.tunnelRouteIds.includes(r.id)));
  }
  assert.ok(first.impact.direct.motorKm>first.impact.tunnel.motorKm);
  assert.ok(first.impact.direct.cityMotorKm<first.impact.tunnel.cityMotorKm);
});

test('changing the design origin moves both the priced truck approach and the tunnel endpoints',()=>{
  const plan=createDefaultPlan(data.hubs,data.origin);
  plan.origin={lon:8.18,lat:47.39};
  const {best}=optimizeInfrastructure(data,{chain:'Coop'},plan,geometry);
  const {direct,tunnel}=designImpact(data,{chain:'Coop'},best,boundary);
  const origin=[plan.origin.lon,plan.origin.lat];
  assert.deepEqual(tunnel.routes.find(r=>r.type==='shuttle').path[0],origin);
  assert.ok(direct.routes.every(r=>r.approachGeometry==='mapped-driving-route'));
  assert.equal(best.access.origin.kind,'regional-road');
  assert.ok(best.access.origin.connectorKm < best.access.origin.roadKm);
  for(const route of direct.routes){assert.deepEqual(route.path[0],origin);assert.deepEqual(route.path.at(-1),origin);}
  close(direct.selected.costPerPallet,best.directPerEup);
});

test('inner-city kilometers clip a through-route with both endpoints outside the city',()=>{
  const box=[[8.45,47.35],[8.55,47.35],[8.55,47.45],[8.45,47.45],[8.45,47.35]];
  const replay={orders:[],deliveries:[],totalPallets:0,selected:{leadMinutes:0},routes:[{
    type:'truck',path:[[8.40,47.40],[8.60,47.40]],distanceSpans:[{start:0,end:1,km:15}],
    km:15,startMinute:0,endMinute:40,drivingMinutes:33,delayMinutes:2,matchedKm:3,
  }]};
  close(compareRoadImpact(replay,replay,box).direct.cityMotorKm,7.5);
  assert.equal(compareRoadImpact(replay,replay,null).direct.cityMotorKm,null);
});


test('four moved sites and a moved origin replay on actual roads while an explicit access limit still excludes all 24 designs',()=>{
  const plan=createDefaultPlan(data.hubs,data.origin);
  plan.origin={lon:8.18,lat:47.39};
  const points=[[8.38,47.402],[8.36,47.405],[8.35,47.395],[8.39,47.402]];
  plan.sites=points.map(([lon,lat],i)=>({...plan.sites[0],id:'relocated-'+i,lon,lat}));
  const regional=optimizeInfrastructure(data,{},plan,geometry);
  assert.equal(regional.testedCount,24);
  assert.ok(regional.best);
  // All four sites are farther than 2.5 km from every old store and reference hub.
  for(const row of regional.alternatives){
    const oldGap=Math.min(...[...data.stores,...data.hubs].map(p=>Math.hypot((row.lon-p.lon)*75.33,(row.lat-p.lat)*111.17)));
    assert.ok(oldGap>2.5);
    assert.equal(row.access.hub.kind,'regional-road');
    assert.ok(row.access.hub.connectorKm<2.5);
    assert.ok(row.access.hub.outboundKm>oldGap);
    assert.equal(row.access.origin.kind,'regional-road');
  }

  plan.parameters.maxConnectorKm=.01;
  const screened=optimizeInfrastructure(data,{},plan,geometry);
  assert.equal(screened.best,null);
  assert.equal(screened.testedCount,24);
  assert.equal(screened.feasibleCount,0);
  for(const row of screened.alternatives){
    assert.ok(row.replayable);
    assert.ok(row.reasons.some(r=>r.startsWith('Hub road-access gap')));
    assert.ok(row.reasons.some(r=>r.startsWith('Origin road-access gap')));
  }
  const row=screened.alternatives[0];
  assert.throws(()=>designImpact(data,{},row,boundary),/computable excluded design/);
  const trial=designImpact(data,{},row,boundary,true);
  assert.equal(row.feasible,false);
  assert.deepEqual(trial.direct.orders,trial.tunnel.orders);
  close(trial.direct.totalPallets,trial.tunnel.totalPallets);
  close(trial.direct.selected.costPerPallet,row.directPerEup);
  close(trial.tunnel.selected.costPerPallet,row.totalPerEup);
  const truck=trial.direct.routes[0];
  close(truck.distanceSpans[0].km,row.access.origin.outboundKm);
  close(truck.distanceSpans.at(-1).km,row.access.origin.inboundKm);
  assert.equal(truck.approachGeometry,'mapped-driving-route');
  assert.ok(truck.timeline.some(e=>e.mappedRoad));
  assert.ok(!truck.timeline[1].mappedRoad);
  const delivery=trial.tunnel.routes.find(r=>r.type==='truck'||r.type==='van');
  assert.deepEqual(delivery.path[0],[row.lon,row.lat]);
  assert.deepEqual(delivery.path.at(-1),[row.lon,row.lat]);
  assert.ok(!delivery.timeline[1].mappedRoad);
});

test('missing regional network exposes and screens estimated off-network travel',()=>{
  const missing={...data,accessNetwork:null};
  const plan=createDefaultPlan(data.hubs,data.origin);
  plan.origin={lon:8.18,lat:47.39};
  const result=optimizeInfrastructure(missing,{},plan,geometry);
  assert.equal(result.feasibleCount,0);
  const row=result.alternatives[0];
  assert.equal(row.access.origin.kind,'estimated-connector');
  assert.ok(row.access.origin.connectorKm>row.access.origin.limitKm);
  assert.equal(row.access.origin.roadKm,0);
  const {direct}=designImpact(missing,{},row,boundary,true);
  for(const route of direct.routes){
    assert.equal(route.approachGeometry,'estimated-connector');
    assert.ok(!route.timeline[2].mappedRoad);
    close(route.distanceSpans[0].km,row.access.origin.outboundKm);
  }
});

test('a missing reference alignment keeps benchmark pricing, labels the available geometry and preserves the data used for ranking',()=>{
  const plan=createDefaultPlan(data.hubs,data.origin);
  const mapped=optimizeInfrastructure({...data,regionalRoad:null},{},plan,geometry);
  assert.equal(mapped.best.access.origin.kind,'regional-road');
  assert.equal(mapped.best.access.origin.pricing,'reference-distance');
  assert.equal(mapped.best.access.origin.outboundKm,39);
  const missing={...data,accessNetwork:null,regionalRoad:null};
  const limited=optimizeInfrastructure(missing,{},plan,geometry);
  const row=limited.alternatives[0];
  assert.equal(limited.best,null);
  assert.equal(row.access.origin.kind,'estimated-connector');
  assert.equal(row.access.origin.outboundKm,39);
  assert.equal(row.access.origin.roadKm,0);
  assert.ok(row.access.origin.connectorKm>2.5);
  const restored=designImpact(data,{},row,boundary,true);
  assert.equal(restored.direct.routes[0].approachGeometry,'estimated-connector');
  close(restored.direct.selected.costPerPallet,row.directPerEup);
});
