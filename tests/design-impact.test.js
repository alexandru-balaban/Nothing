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
  context:read('demand-context'),congestionLinks:read('congestion-links'),regionalRoad:read('regional-road')};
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
  assert.ok(direct.routes.every(r=>r.approachGeometry==='estimated-connector'));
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
