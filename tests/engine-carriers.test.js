import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePlanningDay,evaluatePlanningDay} from '../src/engine.js';
import {loadPlanningData} from './helpers/planning-data.js';

const data=loadPlanningData();

test('a half-pallet wave waits for both quarter-pallet carriers and receiving before road dispatch',()=>{
  const day=preparePlanningDay(data,{vehicleOverrides:{shuttle:{capacity:.25}}});
  day.orders=[{...day.orders[0],pallets:.5,wave:0}];
  const hub={...data.hubs.find(h=>h.id==='urdorf'),tunnelKm:36};
  const result=evaluatePlanningDay(data,day,hub,false,true);
  const shuttle=result.fleet.find(f=>f.type==='shuttle');
  assert.equal(shuttle.tours,2);
  assert.equal(shuttle.pallets,.5);
  assert.equal(result.routes.find(r=>r.type!=='shuttle').startMinute,444+4/60);
  assert.equal(result.deliveries.reduce((sum,d)=>sum+d.pallets,0),.5);
});

test('a carrier returning exactly at the next wave departure is reused',()=>{
  const day=preparePlanningDay(data,{transferMinutes:0});
  day.orders=[0,1].map(wave=>({...day.orders[0],pallets:1,wave}));
  const hub={...data.hubs.find(h=>h.id==='urdorf'),tunnelKm:45};
  const result=evaluatePlanningDay(data,day,hub);
  const shuttle=result.fleet.find(f=>f.type==='shuttle');
  assert.equal(shuttle.tours,2);
  assert.equal(shuttle.count,1);
  assert.equal(shuttle.pallets,2);
});
