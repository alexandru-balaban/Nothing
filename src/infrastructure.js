/** Finite candidate screening for shared tunnel infrastructure and last-mile hubs.
 * CHF ex VAT; metric geometry on a 300 m grid, with no geotechnical feasibility claim.
 */
import {preparePlanningDay,evaluatePlanningDay,WESTERN_ROAD_KM,CARRIERS_PER_HOUR} from './engine.js';
import {compareRoadImpact} from './design-impact.js';
import {MinHeap, routedAccess} from './regional-access.js';

const CST='CST planning report v6 (19 December 2023), §13.1 p.141, earlier design.';
const CST_URL='https://www.bav.admin.ch/dam/de/sd-web/te93mlK6cnaI/sug-erlaeuterungsbericht-cst.pdf#page=141';
const HUB='CST 2026 workbook, 3_Hub_Space, reference hub buildings and space rents.';
const ASSUMED='Editable engineering/economic screening assumption.';
const field=(label,unit,value,min,max,source=ASSUMED,kind='Assumption',url=null)=>({label,unit,default:value,min,max,source,kind,url});
export const PARAMETER_INFO={
  shellPerKm:field('Tunnel shell and spoil','CHF/km',32e6,1,1e9,CST,'Historic benchmark',CST_URL),
  fitoutPct:field('Tunnel equipment allowance','% of shell',22,0,200),
  shaftCost:field('Connection allowance','CHF/connection',77e6,0,1e9,CST,'Historic benchmark',CST_URL),
  connectionCount:field('Connections to fund','connections',2,0,20),
  tunnelLife:field('Tunnel financing life','years',60,1,150),
  hubLife:field('Hub financing life','years',40,1,150,HUB,'Case assumption'),
  discountPct:field('Real discount rate','%/year',4,0,35,HUB,'Case assumption'),
  maintenancePct:field('Tunnel fixed upkeep','% of capex/year',.75,0,20),
  hubUpkeepPct:field('Owned building/equipment upkeep','% of capex/year',1,0,20),
  annualNetworkEup:field('Shared tunnel throughput','EUP/year',2000000,1,5e7),
  operatingDays:field('Operating days','days/year',300,1,366),
  networkHours:field('Line operating hours','hours/day',18,1,24),
  tunnelVariablePerEup:field('Line energy and operations','CHF/EUP',1.25,0,100),
  baseFloorM2:field('Minimum support and dock space','m²',250,0,1e5),
  m2PerDailyEup:field('Handling and staging allowance','m² per daily EUP',2.0,.05,100),
  maxConnectorKm:field('Maximum modeled road-access link','km',2.5,.01,20),
  minOnTimePct:field('Minimum on-time pallets','%',95,0,100),
  outsidePenaltyPct:field('Outside-corridor shell premium','%',45,0,500),
  handlingPerEup:field('Extra transfers and unloading','CHF/EUP',7.75,0,200),
  equipmentPerM2:field('Hub equipment and charging','CHF/m²',320,0,20000),
  landCoveragePct:field('Floor-to-plot ratio (single storey)','%',62,1,100),
};
export const SITE_PARAMETER_INFO={
  rentPerM2:field('Annual rent','CHF/m²/year',205,0,5000,HUB,'Reference range / chosen rent'),
  buildPerM2:field('Building construction','CHF/m²',80280000/25940,1,100000,HUB+' Urban CHF 80.28m/25,940 m²; peripheral CHF 89.50m/30,281 m², ±25%. Excludes land, conveyors and charging.','Historic benchmark'),
  landPerM2:field('Land acquisition','CHF/m² of plot',1400,0,40000),
  maxFloorM2:field('Available gross floor area','m²',6000,1,150000),
};
export const createDefaultPlan=(hubs,origin)=>({
  version:1,origin:{lon:origin.lon,lat:origin.lat},
  sites:hubs.map(h=>({
    id:h.id,name:h.name,lon:h.lon,lat:h.lat,rentPerM2:h.rent,
    buildPerM2:Math.round(h.id==='urdorf'?89500000/30281:80280000/25940),
    landPerM2:h.id==='urdorf'?650:1400,maxFloorM2:6000,tenure:'build',
    areas:[900,1850,3200],routes:['direct','corridor'],customPath:[]
  })),
  parameters:Object.fromEntries(Object.entries(PARAMETER_INFO).map(([k,f])=>[k,f.default]))
});

const LON=75.33,LAT=111.17;
const pair=p=>[p.lon,p.lat];
const km=(a,b)=>Math.hypot((a[0]-b[0])*LON,(a[1]-b[1])*LAT);
const length=path=>path.reduce((l,p,i)=>l+(i?km(p,path[i-1]):0),0);
const currency=(n)=>Number(n);
function domainPoint(p) {
  return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)
    &&p[0]>=7.50&&p[0]<=8.80&&p[1]>=47.10&&p[1]<=47.65;
}
function requireNumber(value,description) {
  const n=currency(value);
  if(value==null||value===''||!Number.isFinite(n)||n<description.min||n>description.max)
    throw new Error(description.label+' must be between '+description.min+' and '+description.max+'.');
  return n;
}
export function annualFactor(ratePct,years){
  const r=ratePct/100;
  return r===0?1/years:r/(-Math.expm1(-years*Math.log1p(r)));
}
function gridPoint(grid,p){
  return [Math.round((p[0]-grid.west)*LON/grid.stepKm),Math.round((p[1]-grid.south)*LAT/grid.stepKm)];
}
function coordinates(grid,x,y){return [grid.west+x*grid.stepKm/LON,grid.south+y*grid.stepKm/LAT];}
function inGrid(g,x,y){return x>=0&&x<g.nx&&y>=0&&y<g.ny;}
function within(g,p){
  const [x,y]=gridPoint(g,p);return inGrid(g,x,y)&&g.rows[y][x]==='1';
}
function outsideDistance(path,grid){
  let out=0;
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],d=km(a,b),steps=Math.max(1,Math.ceil(d/.10));
    for(let j=0;j<steps;j++){
      const t=(j+.5)/steps;
      if(!within(grid,[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]))out+=d/steps;
    }
  }return out;
}
const neighborOffsets=[];
for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=2;dy++){
  if(Math.max(Math.abs(dx),Math.abs(dy))===1||Math.abs(dx*dy)===2)neighborOffsets.push([dx,dy,Math.hypot(dx,dy)]);
}
const geocache=new WeakMap();
function corridorPath(grid,start,end,penalty){
  let cache=geocache.get(grid);
  if(!cache){cache=new Map();geocache.set(grid,cache);}
  const key=JSON.stringify([start,end,penalty]);if(cache.has(key))return cache.get(key);
  const [sx,sy]=gridPoint(grid,start),[tx,ty]=gridPoint(grid,end);
  if(!inGrid(grid,sx,sy)||!inGrid(grid,tx,ty))return null;
  const n=grid.nx*grid.ny,initial=sy*grid.nx+sx,target=ty*grid.nx+tx;
  const prev=new Int32Array(n).fill(-1),dist=new Float64Array(n).fill(Infinity);
  const heap=new MinHeap();dist[initial]=0;heap.push([0,initial,0]);
  while(heap.items.length){
    const [,node,known]=heap.pop();if(known!==dist[node])continue;if(node===target)break;
    const x=node%grid.nx,y=(node/grid.nx)|0;
    for(const [dx,dy,weight] of neighborOffsets){
      const nx=x+dx,ny=y+dy;if(!inGrid(grid,nx,ny))continue;
      const next=ny*grid.nx+nx;
      const outside=(Number(grid.rows[y][x]!=='1')+Number(grid.rows[ny][nx]!=='1'))*.5;
      const nd=known+weight*(1+penalty/100*outside);
      if(nd>=dist[next])continue;
      dist[next]=nd;prev[next]=node;heap.push([nd+Math.hypot(tx-nx,ty-ny),next,nd]);
    }
  }
  if(!Number.isFinite(dist[target]))return null;
  const nodes=[];
  for(let k=target;k!==initial;k=prev[k])nodes.push([k%grid.nx,(k/grid.nx)|0]);
  nodes.push([sx,sy]);nodes.reverse();
  const path=[start];
  for(let i=1;i<nodes.length-1;i++){
    const [a,b,c]=nodes.slice(i-1,i+2);
    if((b[0]-a[0])*(c[1]-b[1])!==(b[1]-a[1])*(c[0]-b[0]))path.push(coordinates(grid,b[0],b[1]));
  }
  path.push(end);
  if(cache.size>200)cache.clear();cache.set(key,path);
  return path;
}

function closestAccess(data,position){
  let best=null,bestKm=Infinity;
  for(const anchor of [...data.hubs,...data.stores]){
    const dist=km(position,pair(anchor));if(dist<bestKm){bestKm=dist;best=anchor;}
  }
  return {anchor:best,connectorKm:bestKm};
}
function facilityAccess(data, position, origin = false) {
  const defaultOrigin = origin && km(position, pair(data.origin)) < 1e-8;
  const access = closestAccess(data, position);
  const anchor = defaultOrigin ? data.hubs.find(h => h.id === 'urdorf') : access.anchor;
  const endpoint = pair(anchor);
  if (defaultOrigin) {
    const archive = data.regionalRoad;
    if (archive) {
      return {anchor, motor: {
        kind:'reference', pricing:'reference-distance', connectorKm:archive.originSnapKm,
        roadKm:(archive.outbound.mappedKm + archive.inbound.mappedKm) / 2,
        outboundKm:WESTERN_ROAD_KM, inboundKm:WESTERN_ROAD_KM, outbound:archive.outbound.path, inbound:archive.inbound.path,
      }};
    }
    const alternate=routedAccess(data.accessNetwork,position,anchor);
    if(alternate)return {anchor,motor:{...alternate,pricing:'reference-distance',outboundKm:WESTERN_ROAD_KM,inboundKm:WESTERN_ROAD_KM}};
    return {anchor,motor:{
      kind:'estimated-connector', pricing:'reference-distance', connectorKm:km(position,endpoint),
      roadKm:0, outboundKm:WESTERN_ROAD_KM, inboundKm:WESTERN_ROAD_KM, outbound:[position,endpoint], inbound:[endpoint,position],
    }};
  }
  if (access.connectorKm < 1e-8) {
    return {anchor, motor: {kind:'reference', connectorKm:data.distances.snapMeters[0][anchor.index] / 1000,
      roadKm:0, outboundKm:0, inboundKm:0, outbound:[position,endpoint], inbound:[endpoint,position]}};
  }
  const detour = origin ? WESTERN_ROAD_KM / km(pair(data.origin), pair(data.hubs.find(h => h.id === 'urdorf'))) : 1;
  const fallback = {kind:'estimated-connector', connectorKm:access.connectorKm, roadKm:0,
    outboundKm:access.connectorKm * detour, inboundKm:access.connectorKm * detour,
    outbound:[position,endpoint], inbound:[endpoint,position]};
  const motor = routedAccess(data.accessNetwork, position, anchor) || fallback;
  const bike = origin ? null : (routedAccess(data.accessNetwork, position, anchor, true) || fallback);
  return {anchor, motor, bike};
}
function accessReport(access, limitKm) {
  const {kind,connectorKm,roadKm,outboundKm,inboundKm}=access.motor;
  const pricing=access.motor.pricing||(kind==='estimated-connector'?'estimated-distance':'routed-distance');
  return {kind,pricing,connectorKm,roadKm,outboundKm,inboundKm,limitKm,anchorName:access.anchor.name};
}
function directGateway(origin,access){
  return {...access.anchor,directOrigin:origin,trunk:access.motor};
}
function siteHub(row,site,origin,access){
  return {...site,id:site.id,name:site.name,index:access.anchor.index,rent:site.rentPerM2,
    accessLegs:access.bike ? [access.motor,access.bike] : null,
    tunnelKm:row.km,tunnelPath:row.path,origin};
}
const routeNames={direct:'Direct alignment',corridor:'Corridor-weighted path',custom:'Edited alignment'};
function makeAlignments(origin,site,grid,penalty){
  const a=pair(origin),b=pair(site),routes=[];
  for(const routeId of new Set(site.routes||[])){
    let path=null;
    if(routeId==='direct')path=[a,b];
    if(routeId==='corridor')path=corridorPath(grid,a,b,penalty);
    if(routeId==='custom'){
      if((site.customPath||[]).some(p=>!domainPoint(p)))throw new Error('A tunnel waypoint is outside the planning region.');
      path=[a,...(site.customPath||[]),b];
    }
    if(!path)continue;
    routes.push({routeId,routeName:routeNames[routeId],path,km:length(path),outsideKm:outsideDistance(path,grid)});
  }
  return routes;
}
function checks(params,site,area,need,annualSite,op,access,distance,annualLineCapacity){
  const reasons=[];
  if(distance<.05)reasons.push('Origin and hub must be distinct');
  if(area<need)reasons.push('Below required handling area');
  if(area>site.maxFloorM2)reasons.push('Above available floor area');
  for(const [key,label] of [['hub','Hub'],['origin','Origin']]){
    const leg=access[key];
    if(leg.connectorKm>params.maxConnectorKm)reasons.push(label+' road-access gap '+leg.connectorKm.toFixed(2)+' km exceeds '+params.maxConnectorKm.toFixed(2)+' km limit');
  }
  if(op.onTimePct+1e-8<params.minOnTimePct)reasons.push('Below on-time requirement');
  if(annualSite<=0)reasons.push('No modeled freight to serve');
  if(params.annualNetworkEup<annualSite)reasons.push('Allocated network throughput below site volume');
  if(params.annualNetworkEup>annualLineCapacity)reasons.push('Shared throughput exceeds one-direction line capacity');
  return reasons;
}
function validatePlan(plan){
  if(!domainPoint(pair(plan.origin)))throw new Error('Origin must be in the Zürich planning region.');
  if(!plan.sites?.length||plan.sites.length>24)throw new Error('Provide 1–24 candidate sites.');
  if(new Set(plan.sites.map(s=>s.id)).size!==plan.sites.length)throw new Error('Candidate identifiers must be unique.');
  const params={};
  for(const [key,field] of Object.entries(PARAMETER_INFO))params[key]=requireNumber(plan.parameters?.[key]??field.default,field);
  for(const site of plan.sites){
    if(!domainPoint(pair(site)))throw new Error('Candidate location is outside the planning region.');
    if(!['lease','build'].includes(site.tenure))throw new Error('Choose build or lease for each candidate.');
    for(const [key,field] of Object.entries(SITE_PARAMETER_INFO))requireNumber(site[key],field);
    if(!site.areas?.length || site.areas.length>14 || site.areas.some(x=>!Number.isFinite(x)||x<=0||x>150000))throw new Error('Floor areas must lie between 1 and 150,000 m² (up to 14 alternatives).');
    if(!site.routes?.length||site.routes.some(t=>!Object.hasOwn(routeNames,t)))throw new Error('Select at least one alignment for each candidate.');
    if(site.customPath?.length>100)throw new Error('Use at most 100 tunnel waypoints per candidate.');
  }
  return params;
}
export function optimizeInfrastructure(data,scenario,plan,corridors){
  const p=validatePlan(plan),grid=corridors.grid;
  const day=preparePlanningDay(data,scenario);
  const originAccess=facilityAccess(data,pair(plan.origin),true);
  const direct=evaluatePlanningDay(data,day,directGateway(plan.origin,originAccess),true);
  const baseline={costPerPallet:direct.costPerPallet,dailyCost:direct.dailyCost,leadMinutes:direct.leadMinutes,
    onTimePct:direct.onTimePct,tours:direct.tours,km:direct.km,totalPallets:direct.totalPallets};
  const dailyEup=direct.totalPallets,annualSiteEup=dailyEup*p.operatingDays;
  const carrierPayload=day.scenario.vehicleOverrides?.shuttle?.capacity??1;
  const annualLineCapacity=CARRIERS_PER_HOUR*carrierPayload*p.networkHours*p.operatingDays;
  const requiredAreaM2=Math.ceil(p.baseFloorM2+p.m2PerDailyEup*dailyEup);
  const alternatives=[];
  const tunnelFactor=annualFactor(p.discountPct,p.tunnelLife),hubFactor=annualFactor(p.discountPct,p.hubLife);
  for(const site of plan.sites){
    const access=facilityAccess(data,pair(site));
    const accessInfo={hub:accessReport(access,p.maxConnectorKm),origin:accessReport(originAccess,p.maxConnectorKm)};
    const accessSources={graph:Boolean(data.accessNetwork),reference:Boolean(data.regionalRoad)};
    for(const alignment of makeAlignments(plan.origin,site,grid,p.outsidePenaltyPct)){
      const {km:routeKm,outsideKm}=alignment;
      const hub=siteHub(alignment,site,plan.origin,access);
      const ops=evaluatePlanningDay(data,day,hub);
      const shellCapex=p.shellPerKm*(routeKm+outsideKm*p.outsidePenaltyPct/100);
      const fitoutCapex=shellCapex*p.fitoutPct/100;
      const connectionsCapex=p.shaftCost*p.connectionCount;
      const tunnelCapex=shellCapex+fitoutCapex+connectionsCapex;
      const annualTunnelCost=tunnelCapex*(tunnelFactor+p.maintenancePct/100)+p.annualNetworkEup*p.tunnelVariablePerEup;
      const tunnelPerEup=annualTunnelCost/p.annualNetworkEup;
      const roadPerEup=ops.breakdown.road/Math.max(.5,dailyEup);
      const handlingPerEup=p.handlingPerEup*day.scenario.wage;
      for(const areaM2 of new Set(site.areas)){
        const build=site.tenure==='build';
        const buildingCapex=build?areaM2*site.buildPerM2:0;
        const plotM2=areaM2/(p.landCoveragePct/100);
        const landCapex=build?plotM2*site.landPerM2:0;
        const equipmentCapex=areaM2*p.equipmentPerM2;
        const hubCapex=buildingCapex+landCapex+equipmentCapex;
        const annualRent=build?0:areaM2*site.rentPerM2;
        // Land is retained at terminal value: charge its real cost of capital,
        // without depreciating the land or charging rent on owned floor space.
        const annualHubCost=(buildingCapex+equipmentCapex)*(hubFactor+p.hubUpkeepPct/100)+landCapex*p.discountPct/100+annualRent;
        const hubPerEup=annualHubCost/Math.max(1,annualSiteEup);
        const totalPerEup=roadPerEup+handlingPerEup+hubPerEup+tunnelPerEup;
        const reasons=checks(p,site,areaM2,requiredAreaM2,annualSiteEup,ops,accessInfo,km(pair(site),pair(plan.origin)),annualLineCapacity);
        alternatives.push({...alignment,id:[site.id,alignment.routeId,areaM2].join('/'),siteId:site.id,siteName:site.name,
          lon:site.lon,lat:site.lat,origin:plan.origin,tenure:site.tenure,areaM2,requiredAreaM2,plotM2,
          hubCapex,buildingCapex,landCapex,equipmentCapex,annualRent,tunnelCapex,shellCapex,fitoutCapex,connectionsCapex,
          annualHubCost,annualTunnelCost,hubPerEup,tunnelPerEup,roadPerEup,handlingPerEup,totalPerEup,
          totalCapex:hubCapex+tunnelCapex,directPerEup:direct.costPerPallet,ceiling:direct.costPerPallet-roadPerEup-handlingPerEup-hubPerEup,
          onTimePct:ops.onTimePct,leadMinutes:ops.leadMinutes,tours:ops.tours,roadKm:ops.km,delayMinutes:ops.delayMinutes,
          connectorKm:accessInfo.hub.connectorKm,access:accessInfo,accessSources,accessName:access.anchor.name,replayable:dailyEup>0&&km(pair(plan.origin),pair(site))>=0.05,feasible:reasons.length===0,reasons,
          operatingDays:p.operatingDays,annualSiteEup,annualNetworkEup:p.annualNetworkEup,dailyEup,rentPerM2:site.rentPerM2,
          tunnelVariablePerEup:p.tunnelVariablePerEup,annualLineCapacity,
          // Yearly capital charges, kept apart so payback can use running costs only.
          tunnelCapitalPerYear:tunnelCapex*tunnelFactor,hubCapitalPerYear:(buildingCapex+equipmentCapex)*hubFactor+landCapex*p.discountPct/100});
      }
    }
  }
  alternatives.sort((a,b)=>Number(b.feasible)-Number(a.feasible)||a.totalPerEup-b.totalPerEup||a.id.localeCompare(b.id));
  return {best:alternatives.find(x=>x.feasible)||null,alternatives,baseline,
    testedCount:alternatives.length,feasibleCount:alternatives.filter(x=>x.feasible).length};
}
function operationsReplay(day,ops,baseline) {
  const {routes,deliveries,fleet,...selected}=ops;
  return {selected,baseline,routes,fleet,deliveries:deliveries.sort((a,b)=>a.minute-b.minute),
    totalStores:day.orders.length,totalPallets:selected.totalPallets,orders:day.orders,
    simulationStart:360,simulationEnd:Math.ceil(Math.max(645,...routes.map(r=>r.endMinute))/15)*15};
}

function evaluateDesign(data,scenario,row,includeDirectRoutes,exploratory=false) {
  if(!row?.feasible&&!(exploratory&&row?.replayable))throw new Error('Choose a feasible design or preview a computable excluded design.');
  // A recovered archive is used by the next ranking. A preview must replay
  // exactly the same graph or offline fallback that produced the selected row.
  if(row.accessSources){
    const {graph,reference}=row.accessSources;
    if((graph&&!data.accessNetwork)||(reference&&!data.regionalRoad))throw new Error('Recalculate the design after its road archive becomes available.');
    data={...data,accessNetwork:graph?data.accessNetwork:null,regionalRoad:reference?data.regionalRoad:null};
  }
  const day=preparePlanningDay(data,scenario);
  const site={id:row.siteId,name:row.siteName,lon:row.lon,lat:row.lat,rentPerM2:row.rentPerM2};
  const hub=siteHub(row,site,row.origin,facilityAccess(data,pair(site)));
  const direct=evaluatePlanningDay(data,day,directGateway(row.origin,facilityAccess(data,pair(row.origin),true)),true,includeDirectRoutes);
  const {routes,deliveries,fleet,...baseline}=direct;
  const tunnel=evaluatePlanningDay(data,day,hub,false,true);
  const q=tunnel.totalPallets;
  tunnel.costPerPallet=row.totalPerEup;
  tunnel.dailyCost=q*row.totalPerEup;
  tunnel.nonTunnelCost=q*(row.totalPerEup-row.tunnelPerEup);
  tunnel.ceiling=row.ceiling;
  tunnel.breakdown={road:tunnel.breakdown.road,space:q*row.hubPerEup,handling:q*row.handlingPerEup,tunnel:q*row.tunnelPerEup};
  return {tunnel:operationsReplay(day,tunnel,baseline), direct:includeDirectRoutes?operationsReplay(day,direct,baseline):null};
}

export function planOperations(data,scenario,row) {
  return evaluateDesign(data,scenario,row,false).tunnel;
}

export function designImpact(data,scenario,row,boundary,exploratory=false) {
  const {direct,tunnel}=evaluateDesign(data,scenario,row,true,exploratory);
  const impact=compareRoadImpact(direct,tunnel,boundary);
  return {direct,tunnel,impact};
}

// Simple payback: years for the running surplus to repay the initial investment.
// Every network pallet is priced at the direct-truck cost and costs this design's
// running cost per pallet (capital charges excluded). Undiscounted.
export function paybackYears(row,annualNetworkEup=row?.annualNetworkEup,credit=0){
  if(!row||!annualNetworkEup||!Number.isFinite(row.tunnelCapitalPerYear))return null;
  const n=annualNetworkEup,v=row.tunnelVariablePerEup??0;
  const fixedTunnelRun=row.annualTunnelCost-row.annualNetworkEup*v-row.tunnelCapitalPerYear;
  const hubRun=(row.annualHubCost-row.hubCapitalPerYear)/Math.max(1,row.annualSiteEup);
  const runPerEup=row.roadPerEup+row.handlingPerEup+hubRun+fixedTunnelRun/n+v-credit;
  const surplus=(row.directPerEup-runPerEup)*n;
  return surplus>0?{years:row.totalCapex/surplus,surplus,runPerEup}:{years:Infinity,surplus,runPerEup};
}
