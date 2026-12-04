const $ = id => document.getElementById(id);
const nf = new Intl.NumberFormat('en-CH',{maximumFractionDigits:0});
const fmt = n => Number.isFinite(n)?nf.format(n):'–';
const dec = n => Number.isFinite(n)?n.toFixed(1):'–';
const colors={Coop:'#df794c',Migros:'#e8a036',Denner:'#bd5c64',Aldi:'#5b91a6',Lidl:'#7b78a3',Other:'#829085'};
const periods={am:'07:00–08:00',off:'09:00–11:00',pm:'17:00–18:00'};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function exportCSV(file,headers,rows){
  const cell=x=>'"'+String(x??'').replaceAll('"','""')+'"';
  const csv='\uFEFF'+[headers,...rows].map(r=>r.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=file;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function jsonFile(name){
  const r=await fetch('/data/'+name);
  if(!r.ok)throw new Error('Could not read '+name);
  return r.json();
}

export function createEstimatorUI({getScene,apply,inspect,notify}){
  let data=null,context=null,rankingFn=null,result=null,state={period:'am',chain:'all',eligibleShare:15},geo=null,district='all',selectedStore=null;
  const settings=key=>state[key];
  function setSide(value){
    $('places-panel').hidden=value!=='places';$('fleet-rows').hidden=value!=='fleet';$('trains-panel').hidden=value!=='trains';
    document.querySelectorAll('[data-side]').forEach(n=>{n.classList.toggle('active',n.dataset.side===value);n.setAttribute('aria-pressed',String(n.dataset.side===value));});
  }
  function ranked(){return data&&rankingFn?rankingFn(data,settings('period')):[]}
  function drawCorridors(){
    const period=settings('period');
    $('period-clock').textContent=periods[period]||'';
    document.querySelectorAll('[data-period]').forEach(b=>{b.classList.toggle('active',b.dataset.period===period);b.setAttribute('aria-pressed',String(b.dataset.period===period));});
    const list=$('corridor-list');list.replaceChildren();const all=ranked();
    if(!all.length){list.textContent='Loading measured travel times…';return;}
    const first=all[0];
    $('metric-delay').textContent=dec(Math.max(0,first.delayMinutes));$('metric-delay-note').textContent=period==='off'?'Off-peak reference period':(period==='am'?'Morning':'Evening')+' peak · '+(data.year||2025)+' weekday medians';
    for(const row of all.slice(0,4)){
      const b=document.createElement('button');b.type='button';b.className='corr-row';
      const level=row.index>1.3?'heavy':row.index>1.1?'moderate':'low';
      b.innerHTML='<span class="corr-label"><span class="severity '+level+'"></span><span>'+esc(row.from&&row.to?row.from+' → '+row.to:row.name)+'</span></span><span class="corr-time">+'+dec(Math.max(0,row.delayMinutes))+' min</span><span class="corr-sub">'+dec(row.minutes)+' min trip · '+Number(row.index).toFixed(2)+'× off-peak</span>';
      b.onclick=()=>inspect({kind:'corridor',id:row.id});list.append(b);
    }
    const year=data.year||2025;
    $('delay-evidence').innerHTML='September '+esc(year)+' weekday GPS medians on selected Zürich approaches. Delay is for the full corridor. <a href="https://geolion.zh.ch/geodatensatz/2850" target="_blank" rel="noreferrer">Canton data</a>';
  }
  function drawDemand(){
    $('retailer-filter').value=settings('chain');$('eligible-share').value=String(settings('eligibleShare'));
    const demand=result?.demandEstimate;const tb=$('demand-ranking');tb.replaceChildren();if(!demand)return;
    const sorted=[...demand.byChain].sort((a,b)=>b.eligible-a.eligible);
    for(const row of sorted){
      const tr=document.createElement('tr');if(row.chain===settings('chain'))tr.className='chosen';
      tr.innerHTML='<td><button class="chain-choice"><i style="background:'+(colors[row.chain]||colors.Other)+'"></i>'+esc(row.chain)+'</button></td><td>'+fmt(row.stores)+'</td><td><b>'+fmt(row.eligible)+'</b></td><td>'+fmt(row.low)+'–'+fmt(row.high)+'</td>';
      tr.querySelector('button').onclick=()=>apply({chain:row.chain});tb.append(tr);
    }
    $('demand-evidence').textContent='Expected daily Euro-pallets. This seed routes '+dec(result.totalPallets)+' EUP across '+fmt(result.totalStores)+' stores. Low–high varies drop size.';
    $('kpi-demand').textContent=fmt(demand.eligible);$('kpi-stores').textContent=fmt(demand.low)+'–'+fmt(demand.high)+' scenario range · '+settings('eligibleShare')+'% eligible';
  }
  function drawPlaces(){
    const demand=result?.demandEstimate;if(!demand)return;
    const quarters=(context?.quarters||demand.quarters||[]).filter(q=>district==='all'||String(q.district)===district);
    const places=(context?.pois||[]).filter(p=>district==='all'||String(p.district)===district);
    const rows=demand.stores.filter(s=>district==='all'||String(s.district)===district).sort((a,b)=>b.eligible-a.eligible);
    const population=quarters.reduce((n,q)=>n+(Number(q.population)||0),0);
    $('poi-counts').innerHTML='<span><b>'+fmt(population)+'</b> residents</span><span><b>'+fmt(places.length)+'</b> mapped POIs</span>';
    const parent=$('place-results');parent.replaceChildren();
    const title=document.createElement('div');title.className='place-title';title.textContent='Highest estimated store demand';parent.append(title);
    for(const store of rows.slice(0,4)){
      const button=document.createElement('button');button.type='button';button.className='place-row';
      button.innerHTML='<span><b>'+esc(store.name)+'</b><small>'+esc(store.address||store.quarter)+'</small></span><strong>'+dec(store.eligible)+' <small>EUP/d</small></strong>';
      button.onclick=()=>{selectedStore=store.id;inspect({kind:'store',id:store.id});$('places-foot').textContent=store.name+' · '+fmt(store.nearbyPoiCount)+' mapped POIs within 500 m · '+fmt(store.residentsAllocated)+' residents allocated.'};
      parent.append(button);
    }
    if(!rows.length){const p=document.createElement('p');p.className='evidence-note';p.textContent='No mapped store for this retailer in this district.';parent.append(p);}
    $('places-foot').textContent='POIs include restaurants, cafés, hotels, schools and hospitals. Freight demand is modeled for supermarkets.';
  }
  function toMap(scene){
    if(!scene)return;
    if(data)scene.setCongestionData?.(data,state.period);
    if(result?.demandEstimate){
      scene.setDemandPoints?.({stores:result.demandEstimate.stores,pois:context?.pois||[]});scene.setRetailerFilter?.(state.chain);
    }
  }
  function selectPOI(p){
    if(!p)return;
    const s=result?.demandEstimate?.stores?.find(v=>String(v.id)===String(p.id));
    if(!s)return;
    setSide('places');$('places-foot').textContent=s.name+' · '+dec(s.eligible)+' expected EUP/day ('+dec(s.low)+'–'+dec(s.high)+') · '+dec(result.orders.find(o=>o.id===s.id)?.pallets||0)+' routed on this day.';selectedStore=s.id;
  }
  for(let i=1;i<=12;i++){const node=new Option('District '+i,String(i));$('place-district').append(node);}
  $('place-district').onchange=e=>{district=e.target.value;drawPlaces()};
  $('retailer-filter').onchange=e=>apply({chain:e.target.value});
  $('eligible-share').onchange=e=>apply({eligibleShare:Number(e.target.value)});
  document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{state={...state,period:b.dataset.period};drawCorridors();getScene()?.setCongestionData?.(data,b.dataset.period);apply({period:b.dataset.period});});
  document.querySelectorAll('[data-side]').forEach(b=>b.onclick=()=>setSide(b.dataset.side));
  $('download-stores').onclick=()=>{
    const d=result?.demandEstimate;if(!d){notify('Store estimates are loading');return;}
    exportCSV('zurich-store-demand-'+state.chain+'.csv',['OSM id','Store','Banner group','District','Quarter','Longitude','Latitude','Allocated residents (model)','POIs within 500 m','Gross modeled EUP/day','Eligible share %','Low eligible EUP/day','Base eligible EUP/day','High eligible EUP/day','Demand scale %','Assumed deliveries/store/day','Routed EUP on selected seed','Demand seed'],d.stores.map(s=>[s.id,s.name,s.chain,s.district,s.quarter,s.lon,s.lat,s.residentsAllocated,s.nearbyPoiCount,s.gross,state.eligibleShare,s.low,s.eligible,s.high,state.demand,state.deliveriesPerDay||1,result.orders.find(o=>o.id===s.id)?.pallets||0,state.seed]));notify('Store estimates exported');
  };
  $('download-delays').onclick=()=>{
    const rows=ranked();if(!rows.length){notify('Corridor observations are loading');return;}
    exportCSV('zurich-corridor-delay-'+state.period+'.csv',['Corridor','Origin','Destination','Period','Observed minutes','Off-peak minutes','Extra minutes','Travel-time index','Observation year'],rows.map(r=>[r.name,r.from,r.to,state.period,r.minutes,r.off,r.delayMinutes,r.index,data.year||2025]));notify('Corridor estimates exported');
  };
  return {
    async load(){
      const [[congestion,code],demand]=await Promise.all([Promise.all([jsonFile('congestion.json'),import('./congestion.js')]),jsonFile('demand-context.json')]);data=congestion;rankingFn=code.corridorRanking;context=demand;drawCorridors();drawPlaces();
    },
    update(next,s,g){result=next;state={...s};geo=g;drawCorridors();drawDemand();drawPlaces();},
    setSide,toMap,selectPOI,
    congestionData:()=>data
  };
}
