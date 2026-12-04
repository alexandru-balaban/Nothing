/** Measurements are hourly passages. Locations, spacing and on-road class mix are a modeled replay. */
const types = ['car','van','truck','bus','other'];
const hourFor = minute => Math.max(0,Math.min(23,Math.floor(minute/60)));
export function trafficAt(traffic,minute) {
  const hour=hourFor(minute),classes=traffic.classSeries[hour];
  const classTotal=types.reduce((total,key)=>total+classes[key],0);
  const shares=Object.fromEntries(types.map(k=>[k,classTotal?classes[k]/classTotal:0]));
  return {hour,vehiclesPerHour:traffic.series[hour],stationCount:traffic.stations.length,
    directionCount:traffic.observedDirections,classes,classTotal,shares,
    carShare:shares.car,vanShare:shares.van,truckShare:shares.truck,busShare:shares.bus,otherShare:shares.other,
    freightBodyShare:shares.van+shares.truck,date:traffic.date,sourceSite:traffic.classSite};
}

function hashUnit(a,b) {
  let x=Math.imul(a,2654435761)^Math.imul(b,2246822507);
  x=Math.imul(x^(x>>>16),0x7feb352d);
  return ((x^(x>>>15))>>>0)/4294967296;
}

/** Stable visual sample for one directional segment. With q vehicles/hour,
 * length L (km) and illustrative speed v (km/h), q*L/v are on it on average.
 * Display 1:8 to keep city view legible. Thinning preserves station-hour weights.
 * Progress is distance fraction along the path in the detector's visual direction.
 */
export function roadReplaySpeed(corridor,scenario={}) {
  const excess=corridor.congestion?.[scenario.period] || 0;
  return 30/((scenario.traffic || 1)*(1+excess));
}

export function sampleTraffic(corridor,traffic,minute,representation=8,scenario={}) {
  if(minute<0 || minute>=1440)return [];
  const hour=hourFor(minute),flow=corridor.series[hour],motion=[];
  const speed=roadReplaySpeed(corridor,scenario);
  const expected=flow*corridor.km/speed/representation;
  const salt=Number(String(corridor.id).replace(/\D/g,''))||1;
  const floor=Math.floor(expected);
  const n=floor+(hashUnit(salt,hour+1)<expected-floor?1:0);
  const counts=traffic.classSeries[hour];
  const classTotal=Object.values(counts).reduce((s,n)=>s+n,0);
  for(let i=0;i<n;i++) {
    const draw=hashUnit(salt,i+437)*classTotal;
    let cumulative=0,type='other';
    for(const key of types){cumulative+=counts[key];if(draw<cumulative){type=key;break;}}
    const offset=(i+hashUnit(salt,i+27))/Math.max(n,1);
    const progress=(minute*speed/(60*corridor.km)+offset)%1;
    motion.push({id:corridor.id+'-'+i,type,progress,representative:representation});
  }
  return motion;
}
