// Store-level freight estimates. Volumes are estimates, never observed retailer orders.
export const RETAILERS = Object.freeze(['Coop','Migros','Denner','Aldi','Lidl','Other']);


export function retailer(store) {
  // Cluster the banner on the sign. Keep independent partner formats in Other.
  const raw=(store.brand || store.name || '').trim().toLowerCase();
  if (raw==='coop' || raw==='coop city') return 'Coop';
  if (raw==='migros' || raw==='outlet migros') return 'Migros';
  if (raw==='denner') return 'Denner';
  if (raw==='aldi' || raw==='aldi suisse') return 'Aldi';
  if (raw==='lidl' || raw==='lidl schweiz') return 'Lidl';
  return 'Other';
}

const rollup = () => ({stores:0,gross:0,eligible:0,low:0,high:0});
function add(into, site) {
  into.stores++;
  for(const key of ['gross','eligible','low','high']) into[key]+=site[key];
}

/** Daily ranges are alternative shipment-size assumptions, not probability intervals. */
export function estimateDemand(data, scenario) {
  const {context}=data;
  const smallShare=(scenario.smallStoreShare??70)/100;
  const benchmark={low:5,base:smallShare*7.5+(1-smallShare)*20,high:25};
  const allChains=new Map(RETAILERS.map(chain=>[chain,{chain,...rollup()}]));
  const allQuarters=new Map(context.quarters.map(q=>[q.quarter,{...q,...rollup()}]));
  const totals=rollup(), selected=[];
  const deliveries=scenario.deliveriesPerDay*scenario.demand/100;
  const fraction=scenario.eligibleShare/100;
  for(const store of data.stores){
    const site=context.sites[store.id],chain=retailer(store);
    const daily=deliveries*site.intensity;
    const gross=benchmark.base*daily;
    const row={...store,...site,chain,gross,eligible:gross*fraction,palletsPerDay:gross*fraction,
      low:benchmark.low*daily*fraction,high:benchmark.high*daily*fraction};
    add(allChains.get(chain),row);
    if(scenario.chain!=='all'&&scenario.chain!==chain) continue;
    add(totals,row);add(allQuarters.get(store.quarter),row);selected.push(row);
  }
  return {...totals,stores:selected,mappedStores:totals.stores,summary:context.summary,byChain:[...allChains.values()],
    quarters:[...allQuarters.values()],benchmark,deliveriesPerDay:scenario.deliveriesPerDay,eligibleShare:scenario.eligibleShare,
    dates:{population:2025,poi:context.sources.poiExtractDate},sources:context.sources};
}

/** Convert expected fractions to half-pallet drops while preserving each banner's total
 * to the nearest half pallet. A seeded perturbation redistributes the day's volume among
 * its branches. Filtering the view to one banner preserves those same store orders.
 */
export function dailyQuantities(estimate, seed, hash) {
  const amounts=new Map();
  for(const group of estimate.byChain){
    const sites=estimate.stores.filter(s=>s.chain===group.chain);
    if(!sites.length) continue;
    const target=Math.round(2*group.eligible);
    const weights=sites.map(s=>s.eligible*(.75+.5*hash(seed,s.index,887)));
    const sum=weights.reduce((a,b)=>a+b,0);
    const entries=sites.map((s,i)=>{
      const halfUnits=sum?target*weights[i]/sum:0;
      return {id:s.id,base:Math.floor(halfUnits),remainder:halfUnits%1};
    });
    const extra=target-entries.reduce((n,e)=>n+e.base,0);
    entries.sort((a,b)=>b.remainder-a.remainder||a.id.localeCompare(b.id));
    entries.forEach((e,i)=>amounts.set(e.id,(e.base+(i<extra?1:0))/2));
  }
  return amounts;
}
