import {freightCongestion} from './congestion.js';
import {VEHICLES, activeVehicles, normalizeOperating, changedOperating} from './operating-profiles.js';
export {VEHICLES};
/** Zurich grocery logistics. All coordinates are WGS84; times are minutes after midnight.
 * Rates are CHF ex VAT. Synthetic demand is deterministic for a given day seed.
 */
import {estimateDemand,dailyQuantities,RETAILERS} from './demand.js';

export const DEFAULTS = Object.freeze({
  demand: 100, traffic: 1, wage: 1, bikeShare: 25, seed: 42, hubId: 'auto', tunnelTariff: 3,
  chain:'all', eligibleShare:15, deliveriesPerDay:1, smallStoreShare:70, period:'am',
});
const ORIGIN = {id:'origin', name:'Western consolidation', lon:8.035, lat:47.392};
const RELEASE = [360,510,645];
export const WESTERN_ROAD_KM = 39;
const CARRIER_LAUNCH_SECONDS = 2;
const CARRIERS_PER_MINUTE = 60 / CARRIER_LAUNCH_SECONDS;
export const CARRIERS_PER_HOUR = 60 * CARRIERS_PER_MINUTE;
const HUB_AREA_M2 = 1850;
const HUB_OPERATING_DAYS = 300;
const HUB_HANDLING_PER_PALLET = 7.75;
const clamp = (x,min,max) => Math.max(min,Math.min(max,x));
const coord = p => [p.lon,p.lat];


export async function loadData(baseURL = new URL(import.meta.env?.BASE_URL || '/', globalThis.location.origin)) {
  const directory = new URL('data/', baseURL);
  async function read(name) {
    const response = await fetch(new URL(name, directory));
    if (!response.ok) throw new Error(`Missing ${name} (${response.status})`);
    return response;
  }
  const json = async (name) => (await read(name)).json();
  const streetPaths = async () => {
    const resource = await read('street-paths.gz');
    const bytes = new Uint8Array(await resource.arrayBuffer());
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
    const decoded = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(decoded).json();
  };
  const [stores,hubs,distances,geometry,model,traffic,congestionLinks,context] = await Promise.all([
    json('stores.json'),json('hubs.json'),json('distances.json'),streetPaths(),json('surrogate.json'),json('traffic.json'),json('congestion-links.json'),json('demand-context.json'),
  ]);
  return {stores,hubs,distances,geometry,model,traffic,congestionLinks,context,origin:ORIGIN};
}

function hash(seed, i, salt) {
  let a = (Math.imul(i+1,0x85ebca6b) ^ Math.imul(seed+1,0x27d4eb2f) ^ salt) >>> 0;
  a = Math.imul(a ^ (a >>> 16),0x7feb352d);
  a = Math.imul(a ^ (a >>> 15),0x846ca68b);
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296;
}

function normalize(options) {
  const s = {...DEFAULTS,...options,...normalizeOperating(options)};
  for (const [key,lo,hi] of [['smallStoreShare',0,100],['eligibleShare',1,100],['deliveriesPerDay',.5,3],['demand',25,250],['traffic',.6,2.5],['wage',.6,2],['bikeShare',0,100],['tunnelTariff',0,60],['seed',0,2147483646]]) {
    const n=Number(s[key]);
    s[key]=Number.isFinite(n)?clamp(n,lo,hi):DEFAULTS[key];
  }
  s.seed = Math.trunc(s.seed);
  s.chain=RETAILERS.includes(s.chain)?s.chain:'all';
  s.period=['am','off','pm'].includes(s.period)?s.period:'am';
  return s;
}

function makeOrders(data,s,estimate=estimateDemand(data,s)) {
  const amounts=dailyQuantities(estimate,s.seed,hash);
  const orders=[];
  for(const store of estimate.stores){
    const pallets=amounts.get(store.id);
    if(!pallets)continue;
    const i=store.index;
    const r=hash(s.seed,i,103);
    const wave=r<.52?0:r<.80?1:2;
    const open=RELEASE[wave]+65+Math.round(hash(s.seed,i,104)*45);
    const close=open+95+Math.round(hash(s.seed,i,105)*95);
    orders.push({...store,pallets,wave,open,close,bikeAffinity:hash(s.seed,i,106)});
  }
  return orders;
}

// Matrix includes actual directed shortest OSM street paths. The extra off-road
// connection is the short gap between a shop and its snapped street node.
function distance(data,a,b,bike=false) {
  const mode = bike ? 1 : 0;
  const connectorKm = (a.accessLegs?.[mode].outboundKm || 0) + (b.accessLegs?.[mode].inboundKm || 0);
  if(a.index===b.index) return connectorKm;
  const net=data.distances;
  return (net.meters[mode][a.index][b.index]+net.snapMeters[mode][a.index]+net.snapMeters[mode][b.index])/1000+connectorKm;
}

// Mapped flags describe the incoming edge at each point. The two access links
// joining a marker to the first or last road node remain explicitly estimated.
function approachShape(points, mapped) {
  return {points, mapped:points.map((_,i)=>mapped && i>1 && i<points.length-1)};
}

function pathBetween(data,a,b,bike=false) {
  const geo = data.geometry, mode = bike ? 1 : 0;
  const outbound = a.accessLegs?.[mode], inbound = b.accessLegs?.[mode];
  const points = [], mapped = [];
  function append(point,isMapped) {
    const last=points.at(-1);
    if(last && Math.abs(last[0]-point[0])+Math.abs(last[1]-point[1])<1e-9)return;
    points.push(point);mapped.push(isMapped);
  }
  function approach(line,kind) {
    const shape=approachShape(line,kind==='regional-road');
    shape.points.forEach((point,i)=>append(point,shape.mapped[i]));
  }
  append(coord(a),false);
  if(outbound)approach(outbound.outbound,outbound.kind);
  if(a.index!==b.index) {
    const [tree,terminal]=geo.trees[mode][a.index];
    const trail=[];
    for(let n=terminal[b.index];n>0;n=tree[n][0]) trail.push(geo.segments[tree[n][1]]);
    let enteredStreet=false;
    for(let k=trail.length-1;k>=0;k--) {
      const segment=trail[k];
      for(let j=0;j<segment.length;j+=2) {
        append([8.3+segment[j]/1e5,47.2+segment[j+1]/1e5],enteredStreet);
        enteredStreet=true;
      }
    }
  }
  if(inbound)approach(inbound.inbound,inbound.kind);
  append(coord(b),false);
  return {points,mapped};
}

function roadMinutes(km,profile,traffic,bike=false) {
  // Bicycles remain sensitive to junction congestion, but less than motor vehicles.
  return 60*km/profile.speed*(bike?1+.15*(traffic-1):traffic);
}

function planLoads(data,hub,orders,s,direct,vehicles) {
  const groups={truck:[[],[],[]],van:[[],[],[]],bike:[[],[],[]]};
  for(const order of orders) {
    let type='truck';
    if(!direct) {
      const bikeEligible=order.pallets<=1.5 && order.bikeAffinity<s.bikeShare/100 &&
        distance(data,hub,order,true)<=4.5;
      if(bikeEligible) type='bike';
      else if(order.pallets<=2.5 && distance(data,hub,order)<=9) type='van';
    }
    // Split each order into quantities the selected vehicle can actually carry.
    const cap=vehicles[type].capacity;
    let remaining=order.pallets;
    while(remaining>1e-8) {
      const pallets=Math.min(cap,remaining);
      groups[type][order.wave].push({...order,pallets});
      remaining-=pallets;
    }
  }
  return groups;
}

function buildBatches(data,stops,type,cap) {
  const bike=type==='bike', batches=[];
  let waiting=[...stops].sort((a,b)=>a.close-b.close||a.index-b.index);
  while(waiting.length) {
    const route=[waiting.shift()];
    let load=route[0].pallets;
    while(load<cap && waiting.length) {
      const last=route[route.length-1];
      let best=-1,least=Infinity;
      for(let i=0;i<waiting.length;i++) {
        const next=waiting[i];
        if(load+next.pallets>cap+1e-8)continue;
        const score=distance(data,last,next,bike)+Math.max(0,next.close-route[0].close)*.035;
        if(score<least){best=i;least=score;}
      }
      if(best<0)break;
      const [next]=waiting.splice(best,1);route.push(next);load+=next.pallets;
    }
    batches.push(route);
  }
  return batches;
}

function computeTrip(data,depot,stops,type,depart,s,direct,profile) {
  const bike=type==='bike';
  let now=depart+profile.load, km=0, delayMinutes=0, matchedKm=0;
  function movingMinutes(from,to,length) {
    if (bike) return roadMinutes(length,profile,s.traffic,true);
    const routedKm=data.distances.meters[0][from.index][to.index]/1000;
    const match=freightCongestion(data.congestionLinks,from.index,to.index,s.period,routedKm,profile.speed,s.traffic);
    matchedKm+=match.matchedKm;
    delayMinutes+=match.delayMinutes;
    return roadMinutes(length,profile,s.traffic)+match.delayMinutes;
  }
  const legs=[], deliveries=[];
  let from=depot;
  const roadStart=now;
  const outboundKm=direct?(depot.trunk?.outboundKm??WESTERN_ROAD_KM):0;
  const inboundKm=direct?(depot.trunk?.inboundKm??WESTERN_ROAD_KM):0;
  const trunkMinutePerKm=60/s.trunkSpeed*(1+.3*(s.traffic-1));
  const outboundMinutes=outboundKm*trunkMinutePerKm, inboundMinutes=inboundKm*trunkMinutePerKm;
  now+=outboundMinutes;km+=outboundKm;
  for(const stop of stops) {
    const length=distance(data,from,stop,bike);
    const travel=movingMinutes(from,stop,length);
    legs.push({from,to:stop,km:length,begin:now,arrive:now+travel});
    km+=length;
    now=Math.max(now+travel,stop.open)+profile.stop+stop.pallets*1.1;
    deliveries.push({id:stop.id,name:stop.name,brand:stop.brand,pallets:stop.pallets,
      lon:stop.lon,lat:stop.lat,minute:now,onTime:now<=stop.close,window:[stop.open,stop.close],
      leadMinutes:now-RELEASE[stop.wave],type});
    from=stop;
  }
  const length=distance(data,from,depot,bike);
  const travel=movingMinutes(from,depot,length);
  legs.push({from,to:depot,km:length,begin:now,arrive:now+travel});
  now+=travel+inboundMinutes;km+=length+inboundKm;
  const hourly=profile.hourRate+profile.labor*(s.wage-1);
  return {km,delayMinutes,matchedKm,direct,outboundKm,inboundKm,outboundMinutes,inboundMinutes,startMinute:depart,roadStart,endMinute:now,pallets:stops.reduce((v,o)=>v+o.pallets,0),
    cost:km*profile.kmRate+(now-depart)/60*hourly,legs,deliveries};
}

function physicalLength(a,b) {
  return Math.hypot((a[0]-b[0])*75.33,(a[1]-b[1])*111.17);
}

function animateTrip(data,trip,type,hub,id,vehicleId) {
  const path=[], timeline=[], distanceSpans=[];
  const origin=coord(hub.directOrigin||data.origin||ORIGIN), gateway=coord(hub);
  const mark=(minute,point,mappedRoad=false)=>timeline.push({minute,lon:point[0],lat:point[1],mappedRoad});
  const trunk=hub.trunk;
  const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
  const mappedTrunk=trunk?.kind==='regional-road'||(trunk?.kind==='reference'&&trunk.outbound.length>2);
  function trace(line,begin,end,km){
    const shape=line.points;
    const distances=[0];
    for(let i=1;i<shape.length;i++)distances.push(distances[i-1]+physicalLength(shape[i-1],shape[i]));
    const total=distances.at(-1);
    if(!path.length||!same(path.at(-1),shape[0]))path.push(shape[0]);
    const start=path.length-1;
    for(let i=0;i<shape.length;i++) {
      const fraction=total?distances[i]/total:0;
      mark(begin+(end-begin)*fraction,shape[i],line.mapped[i]);
      if(!same(path.at(-1),shape[i]))path.push(shape[i]);
    }
    distanceSpans.push({start,end:path.length-1,km});
  }
  mark(trip.startMinute,trip.direct?origin:gateway);
  if(trip.direct)trace(approachShape(trunk?.outbound||[origin,gateway],mappedTrunk),trip.roadStart,trip.roadStart+trip.outboundMinutes,trip.outboundKm);
  for(const leg of trip.legs)trace(pathBetween(data,leg.from,leg.to,type==='bike'),leg.begin,leg.arrive,leg.km);
  if(trip.direct)trace(approachShape(trunk?.inbound||[gateway,origin],mappedTrunk),trip.endMinute-trip.inboundMinutes,trip.endMinute,trip.inboundKm);
  mark(trip.endMinute,trip.direct?origin:gateway);
  return {id,type,vehicleId,path,timeline,distanceSpans,stops:trip.deliveries,pallets:trip.pallets,km:trip.km,
    startMinute:trip.startMinute,endMinute:trip.endMinute,delayMinutes:trip.delayMinutes,matchedKm:trip.matchedKm,
    drivingMinutes:trip.legs.reduce((sum,leg)=>sum+leg.arrive-leg.begin,trip.outboundMinutes+trip.inboundMinutes),
    approachGeometry:trip.direct?(mappedTrunk?'mapped-driving-route':'estimated-connector'):null};
}

function makeShuttle(hub,wave,pallets,profile,transferMinutes) {
  const startMinute=RELEASE[wave]+transferMinutes;
  const endMinute=startMinute+hub.tunnelKm/profile.speed*60;
  const path=hub.tunnelPath||[coord(ORIGIN),coord(hub)];
  let covered=0;
  const lengths=path.map((p,i)=>i?physicalLength(path[i-1],p):0);
  const total=lengths.reduce((a,b)=>a+b,0);
  const timeline=path.map(([lon,lat],i)=>{
    covered+=lengths[i];
    return {lon,lat,minute:startMinute+(endMinute-startMinute)*(total?covered/total:0)};
  });
  return {id:'shuttle-'+wave,type:'shuttle',vehicleId:'shuttle-'+wave,path,startMinute,endMinute,
    km:hub.tunnelKm,pallets:Math.min(profile.capacity,pallets),wavePallets:pallets,stops:[],
    timeline};
}

function evaluate(data,hub,orders,s,direct=false,detail=false) {
  const vehicles=activeVehicles(s);
  const groups=planLoads(data,hub,orders,s,direct,vehicles);
  const totalPallets=orders.reduce((v,o)=>v+o.pallets,0);
  const waves=RELEASE.map((_,i)=>orders.filter(o=>o.wave===i).reduce((v,o)=>v+o.pallets,0));
  const waveSlots=waves.map(p=>Math.ceil(p/vehicles.shuttle.capacity));
  const lineMinutes=hub.tunnelKm/vehicles.shuttle.speed*60;
  const fleet=[],routes=[],deliveries=[];
  let roadCost=0,km=0,tours=0,delayMinutes=0,matchedKm=0;
  for(const type of ['truck','van','bike']) {
    const drivers=[];let tourCount=0,truckKm=0,carried=0,stopsCount=0;
    for(let w=0;w<3;w++) {
      // A wave is available at the urban hub once all its containers have entered
      // the line, completed the trip and passed receiving. Service during handling
      // is conservatively modeled as a common release time for the wave.
      const arrival=direct?RELEASE[w]:(RELEASE[w]+s.transferMinutes+waveSlots[w]/CARRIERS_PER_MINUTE+lineMinutes+s.transferMinutes);
      const batches=buildBatches(data,groups[type][w],type,vehicles[type].capacity);
      for(let b=0;b<batches.length;b++) {
        let stops=batches[b];
        let fresh=computeTrip(data,hub,stops,type,arrival,s,direct,vehicles[type]);
        // Open another tour if continuing a chain of stops would miss a window.
        // A receiver unreachable even by a dedicated vehicle is reported as late.
        const miss=fresh.deliveries.findIndex((drop,i)=>i>0&&!drop.onTime);
        if(miss>0) {
          batches.splice(b+1,0,stops.slice(miss));
          stops=stops.slice(0,miss);
          fresh=computeTrip(data,hub,stops,type,arrival,s,direct,vehicles[type]);
        }
        // An existing vehicle can cover another tour when its shift and the
        // remaining deadline slack allow it. A new vehicle starts otherwise.
        const slack=Math.min(...fresh.deliveries.map((d,i)=>stops[i].close-d.minute));
        let slot=-1,bestStart=Infinity;
        for(let d=0;d<drivers.length;d++) {
          const start=Math.max(arrival,drivers[d].next);
          if(start-arrival>Math.max(0,slack) || start+fresh.endMinute-arrival>drivers[d].first+s.shiftHours*60) continue;
          if(start<bestStart){slot=d;bestStart=start;}
        }
        if(slot<0){slot=drivers.length;drivers.push({first:arrival,next:arrival});bestStart=arrival;}
        const trip=bestStart===arrival?fresh:computeTrip(data,hub,stops,type,bestStart,s,direct,vehicles[type]);
        drivers[slot].next=trip.endMinute+5;
        const id=type+'-'+(tourCount+1);
        if(detail) routes.push(animateTrip(data,trip,type,hub,id,type+'-'+(slot+1)));
        for(const d of trip.deliveries)deliveries.push({...d,routeId:id});
        delayMinutes+=trip.delayMinutes;matchedKm+=trip.matchedKm;
        tours++;tourCount++;truckKm+=trip.km;carried+=trip.pallets;stopsCount+=stops.length;roadCost+=trip.cost;
      }
    }
    km+=truckKm;
    fleet.push({type,name:VEHICLES[type].name,count:drivers.length,tours:tourCount,
      stops:stopsCount,pallets:carried,km:truckKm});
  }
  if(!direct) {
    for(let w=0;w<3;w++)if(detail && waves[w]>0)routes.push(makeShuttle(hub,w,waves[w],vehicles.shuttle,s.transferMinutes));
    const slots=waveSlots.reduce((v,p)=>v+p,0);
    const shuttleCycleMinutes=2*lineMinutes+2*s.transferMinutes;
    const inventoryEvents=[];
    for(let w=0;w<waves.length;w++) {
      for(let k=0;k<waveSlots[w];k++) {
        const depart=RELEASE[w]+s.transferMinutes+k/CARRIERS_PER_MINUTE;
        inventoryEvents.push([depart,1],[depart+shuttleCycleMinutes,-1]);
      }
    }
    let active=0,peak=0;
    for(const [,delta] of inventoryEvents.sort((a,b)=>a[0]-b[0]||a[1]-b[1])) {
      active+=delta;peak=Math.max(peak,active);
    }
    fleet.push({type:'shuttle',name:VEHICLES.shuttle.name,count:peak,tours:slots,stops:waves.filter(Boolean).length,
      pallets:totalPallets,km:hub.tunnelKm*slots});
  }
  const space=direct?0:HUB_AREA_M2*hub.rent/HUB_OPERATING_DAYS;
  const handling=direct?0:totalPallets*HUB_HANDLING_PER_PALLET*s.wage;
  const nonTunnelCost=roadCost+space+handling;
  const tariff=direct?0:totalPallets*s.tunnelTariff;
  const dailyCost=nonTunnelCost+tariff;
  const onTimePallets=deliveries.reduce((v,o)=>v+(o.onTime?o.pallets:0),0);
  const leadMinutes=deliveries.reduce((v,o)=>v+o.leadMinutes*o.pallets,0)/Math.max(totalPallets,1);
  return {...hub,id:direct?'direct':hub.id,name:direct?'Direct road':hub.name,
    totalPallets,dailyCost,costPerPallet:dailyCost/Math.max(totalPallets,1),tours,km,onTimePct:100*onTimePallets/Math.max(totalPallets,1),
    leadMinutes,delayMinutes,matchedKm,fleet,routes,deliveries,nonTunnelCost,
    breakdown:{road:roadCost,space,handling,tunnel:tariff},ceiling:null};
}

function metrics(item) {
  const {routes,deliveries,fleet,perimeter,...rest}=item;
  return rest;
}

function compare(data,orders,s) {
  const gateway=data.hubs.find(h=>h.id==='urdorf');
  const baseline=metrics(evaluate(data,gateway,orders,s,true));
  const comparisons=data.hubs.map(h=>{
    const row=metrics(evaluate(data,h,orders,s));
    row.ceiling=baseline.costPerPallet-row.nonTunnelCost/Math.max(1,row.totalPallets);
    return row;
  });
  // Cost ranks only compare an equal order set. On-time percentage is independently reported.
  const best=comparisons.reduce((a,b)=>a.costPerPallet<=b.costPerPallet?a:b);
  return {baseline,comparisons,best};
}

// Inputs use the candidate location, orders and scenario; no solved tour features.
function modelFeatures(data,s,h,orders) {
  const volume=orders.reduce((sum,o)=>sum+o.pallets,0);
  const divisor=Math.max(1,volume), count=Math.max(1,orders.length);
  let loadKm=0,storeKm=0,small=0,early=0,bike=0;
  for(const o of orders) {
    const km=distance(data,h,o);
    loadKm+=o.pallets*km;storeKm+=km;
    if(o.pallets<=2.5)small+=o.pallets;
    if(o.wave===0)early+=o.pallets;
    if(o.pallets<=1.5 && o.bikeAffinity<s.bikeShare/100 && distance(data,h,o,true)<=4.5)bike+=o.pallets;
  }
  return [Math.log1p(volume),Math.log1p(count),volume/count,count/divisor,loadKm/divisor,storeKm/count,
    small/divisor,bike/divisor,early/divisor,s.traffic,s.wage,h.tunnelKm,
    Number(s.period==='am'),Number(s.period==='pm'),...['zentrum','oerlikon','urdorf'].map(k=>Number(h.id===k)),
    ...RETAILERS.map(k=>Number(s.chain===k))];
}

function formulaCost(h,s,volume) {
  const dailySpace=HUB_AREA_M2*h.rent/HUB_OPERATING_DAYS;
  return dailySpace/Math.max(1,volume)+HUB_HANDLING_PER_PALLET*s.wage;
}

function neuralEstimate(model,x) {
  let a=x.map((v,i)=>(v-model.mean[i])/model.scale[i]);
  for(let l=0;l<model.weights.length;l++) {
    const z=[...model.biases[l]],w=model.weights[l];
    for(let i=0;i<a.length;i++)for(let j=0;j<z.length;j++)z[j]+=a[i]*w[i][j];
    a=l===model.weights.length-1?z:z.map(v=>Math.max(0,v));
  }
  return a[0]*model.yScale+model.yMean;
}

export function trainingRows(data,options) {
  const s=normalize({...options,tunnelTariff:0});
  const orders=makeOrders(data,s);
  return data.hubs.map(hub=>{
    const h=evaluate(data,hub,orders,s);
    const known=formulaCost(h,s,h.totalPallets);
    return {x:modelFeatures(data,s,h,orders),y:h.costPerPallet-known,known,hub:h.id,seed:s.seed};
  });
}

export function runScenario(data,options={}) {
  const s=normalize(options),demandEstimate=estimateDemand(data,s),orders=makeOrders(data,s,demandEstimate);
  const {baseline,comparisons,best}=compare(data,orders,s);
  const choice=comparisons.find(h=>h.id===s.hubId)||best;
  const detailed=evaluate(data,data.hubs.find(h=>h.id===choice.id),orders,s,false,true);
  const totalPallets=detailed.totalPallets;
  const curves=[...new Set([50,75,100,125,150,175,200,s.demand])].sort((a,b)=>a-b).map(demand=>{
    const test={...s,demand};
    const result=demand===s.demand?{baseline,comparisons}:compare(data,makeOrders(data,test),test);
    return {demand,pallets:result.baseline.totalPallets,direct:result.baseline.costPerPallet,
      ...Object.fromEntries(result.comparisons.map(h=>[h.id,h.costPerPallet]))};
  });
  const profileInDomain=!s.customInfrastructure && !changedOperating(s);
  const predictions=Object.fromEntries(comparisons.map(h=>{
    if(data.model.version!==2 || !profileInDomain) return [h.id,null];
    const road=neuralEstimate(data.model,modelFeatures(data,s,h,orders));
    return [h.id,Math.max(0,road)+formulaCost(h,s,totalPallets)+s.tunnelTariff];
  }));
  const ranked=[...comparisons].sort((a,b)=>predictions[a.id]-predictions[b.id]);
  const arrivals=detailed.deliveries.sort((a,b)=>a.minute-b.minute);
  const end=Math.max(...detailed.routes.map(r=>r.endMinute),...arrivals.map(d=>d.minute),RELEASE[2]);
  return {selected:choice,best,comparisons,baseline,curves,orders,demandEstimate,fleet:detailed.fleet,
    routes:detailed.routes,deliveries:arrivals,totalPallets,totalStores:orders.length,
    simulationStart:360,simulationEnd:Math.ceil(end/15)*15,scenario:s,
    neural:{predictions,bestId:predictions[ranked[0].id]==null?null:ranked[0].id,mae:data.model.validation.mae,
      validation:data.model.validation,selectedPrediction:predictions[choice.id],
      inDomain:profileInDomain && data.model.version===2 && s.eligibleShare>=5 && s.eligibleShare<=45 && s.deliveriesPerDay>=.5 && s.deliveriesPerDay<=2 && s.demand>=50&&s.demand<=180&&s.traffic>=.8&&s.traffic<=1.6&&s.wage>=.8&&s.wage<=1.3&&s.bikeShare<=60},
    assumptions:ASSUMPTIONS};
}

export const ASSUMPTIONS = [
  'Peak scenarios apply the selected September 2025 weekday GPS period to a full delivery day as a stress test. Only motor road segments aligned within 27 m and 30 degrees of monitored inbound approaches receive a peak/off-peak uplift. The out-of-map 39 km line haul has no matched speed data. Bicycle speed uses its own scenario assumptions. The displayed delay is extra driving time; waiting and route changes can alter net operating cost.',
  'Store proxies combine 166 mapped supermarkets, 2025 registered neighborhood population and mapped activity points. No retailer manifests are supplied.',
  'Editable benchmark mix (default): 70% small at 7.5 and 30% medium at 20 pallets per receipt, based on Basel retail interviews (5–10 and 15–25). Default one receipt/day and 15% tunnel-eligible. Low/high use 5 and 25 per receipt. These are scenarios, not confidence intervals; large stores and multiple daily receipts can exceed the upper scenario.',
  'Store intensity weights 50% equally, 40% by share of residents and 10% by share of nearby mapped activities. Residents are shared equally among mapped stores in each quarter; Seefeld is shared among three nearby stores. Each contextual POI is shared inversely with distance plus 150 m among three closest stores. POIs represent activity, not orders supplied by supermarkets. Banner totals are rounded to half-pallet units for tour planning.',
  'Coop has an operating rail/truck hub at Hardfeld serving over 70 outlets; the common all-road benchmark is a counterfactual. VOI and migrolino partner banners are reported under Other; Coop City and the Migros outlet are included with their named banners.',
  'Candidate points lie in federal planning perimeters. Zentrum models a single demonstration site within the wider study area.',
  'Reference vehicle defaults, editable in Scenario settings. Ambient goods at 120 kg/EUP. Cargo bikes carry decanted crates up to 0.5 EUP (60 kg). Vans carry 4 EUP and trucks 16 EUP.',
  'Routing uses directed OpenStreetMap streets, one-way rules and basic mode permissions. Short access links connect mapped stores. Turn restrictions, bridge clearances and specific loading doors need local verification.',
  'Every comparison uses identical orders and origin. Direct trucks use a 39 km western approach to Urdorf plus urban roads. Tunnel assumptions are 36 km to Urdorf, 46 km to Zentrum and 50 km to Oerlikon at 36 km/h.',
  'Reference tunnel defaults. Three release waves, 12 minutes handling at each end, one pallet container every two seconds. Rendered shuttles represent waves of individual pallet carriers. Carrier inventory uses round-trip travel and 24 minutes of turnaround.',
  'Scenario hub cost: 1,850 m² at 110/150/205 CHF per m²/year (Urdorf/Oerlikon/Zentrum), 300 operating days and 7.75 CHF per pallet for both transfers and unloading. No separate construction CAPEX charged.',
  'Reference operating defaults. Own-fleet kilometres and paid tour hours include the driver. Electric truck 1.23 CHF/km + 97.68 CHF/h; electric van 0.48 + 69.02; cargo bike assumed 0.14 + 39. Idle intervals between assigned tours are excluded. An eight-hour shift bounds vehicle reuse.',
  'Routes are a deadline-aware nearest-neighbour heuristic with capacities and soft receiving windows; daily best means lowest modeled cost among the three sites, with service quality shown separately.',
  'The neural surrogate learns simulated road cost per EUP from orders, catchment, site and period. Known hub costs and tariff are then added. Predictions approximate synthetic operating scenarios and have not been validated against observed retailer shipments.',
];

// The site-screening model shares order generation and constrained tour costs with
// the operational dashboard. Infrastructure capital recovery is computed separately.
export function preparePlanningDay(data, options={}) {
  const scenario=normalize({...options,tunnelTariff:0});
  return {scenario,orders:makeOrders(data,scenario)};
}
export function evaluatePlanningDay(data, day, hub, direct=false, detail=false) {
  return evaluate(data,hub,day.orders,day.scenario,direct,detail);
}
