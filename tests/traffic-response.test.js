import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateTrafficResponse} from '../src/traffic-response.js';

const point=(x,y=0)=>[8.53+x/75330,47.38+y/111170];
const record=(minute,x,y=0,mappedRoad=true)=>({minute,lon:point(x,y)[0],lat:point(x,y)[1],mappedRoad});
const route=(timeline,type='truck')=>({type,timeline});
const trip=(depart=468,y=0,type='truck')=>route([record(depart,-50,y),record(depart+4,50,y)],type);
const series=Array(24).fill(100);
function sample({volume=series, includeAmbiguous=false}={}){
  const station={id:'Z1',name:'Station',lon:point(0)[0],lat:point(0)[1]};
  const base={stationId:station.id,series:volume,headingMethod:'modeled from detector direction'};
  const east={...base,id:'east',path:[point(-55),point(55)],directionLabel:'east'};
  const west={...base,id:'west',path:[point(55),point(-55)],directionLabel:'west'};
  return {stations:[station],corridors:[east,west,...(includeAmbiguous?[{...east,id:'e2'}]:[])]};
}
const replay=(direct,tunnel)=>({direct:{routes:direct},tunnel:{routes:tunnel}});

test('directional crossings use archived hour, observed residual, signed change and independent daily coverage',()=>{
  const data=sample(),saved=JSON.stringify(data);
  const direct=route([record(478,-50),record(480,0),record(481,0),record(483,50),
    record(493,-50),record(505,50)]);
  const result=estimateTrafficResponse(data,replay([direct],[trip(478,0,'van')]));
  const at=(id,hour)=>result.rows.find(r=>r.sectionId===id&&r.hour===hour);
  assert.equal(at('east',7),undefined);
  assert.deepEqual([at('east',8).direct,at('east',8).tunnel,at('east',8).modeled],[2,1,99]);
  assert.deepEqual([at('west',8).direct,at('west',8).tunnel,at('west',8).modeled],[1,0,99]);
  assert.equal(result.adjustmentByDirection.get('east')[8],98);
  assert.equal(result.largest.sectionId,'east');
  assert.deepEqual(result.direct,{matchedTours:1,motorTours:1});
  assert.deepEqual(result.tunnel,{matchedTours:1,motorTours:1});
  assert.equal(result.matchedSites,1);
  assert.equal(JSON.stringify(data),saved);
});

test('unsupported headings, distant and perpendicular streets, connectors, bikes, shuttles and next-day events do not generate crossings',()=>{
  const d=sample();
  d.corridors.push({...d.corridors[0],id:'unknown',headingMethod:'illustrative, paired opposing streams'});
  const movement=[trip(470,24),route([record(470,0,-80),record(475,0,80)]),
    route([record(470,-50),record(475,50,0,false)]),trip(470,0,'bike'),trip(470,0,'shuttle'),trip(1439)];
  const result=estimateTrafficResponse(d,replay(movement,[]));
  assert.equal(result.rows.length,0);
  assert.deepEqual(result.direct,{matchedTours:0,motorTours:4});
  assert.equal(result.eligibleDirections,2);
});

test('suppress repeated crossings from tiny trace jitter and omit overlapping ambiguous directions',()=>{
  const jitter=route([record(470,-10),record(471,1),record(472,-1),record(473,2),record(474,20)]);
  const r=estimateTrafficResponse(sample(),replay([jitter],[]));
  assert.equal(r.rows.find(g=>g.sectionId==='east').direct,1);
  assert.equal(r.rows.find(g=>g.sectionId==='west'),undefined);
  const ambiguous=estimateTrafficResponse(sample({includeAmbiguous:true}),replay([trip()],[]));
  assert.equal(ambiguous.eligibleDirections,1);
  assert.equal(ambiguous.rows.length,0);
});

test('exclude impossible or missing measured volume instead of inventing negative background traffic',()=>{
  const r=estimateTrafficResponse(sample({volume:Array(24).fill(0)}),replay([trip()],[]));
  assert.equal(r.rows.length,0);
  assert.equal(r.inconsistentHours,1);
  assert.equal(r.adjustmentByDirection.size,0);
  assert.equal(estimateTrafficResponse(null,replay([],[])),null);
});
