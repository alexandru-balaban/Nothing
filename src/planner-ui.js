import {createDefaultPlan, PARAMETER_INFO, SITE_PARAMETER_INFO, paybackYears} from './infrastructure.js';
import {createPlannerMap} from './planner-map.js';
import {getVolume,onVolume} from './volume.js';
import {atVolume} from './decision-overview.js';
import './planner.css';

const localKey='subterra.infrastructure.v1';
const money=new Intl.NumberFormat('en-CH',{maximumFractionDigits:2,minimumFractionDigits:2});
const whole=new Intl.NumberFormat('en-CH',{maximumFractionDigits:0});
const clone=value=>JSON.parse(JSON.stringify(value));
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const display=n=>Number.isFinite(n)?whole.format(n):'–';
const price=n=>Number.isFinite(n)?money.format(n):'–';
const shortCapital=n=>!Number.isFinite(n)?'–':n>=1e9?(n/1e9).toFixed(2)+' bn':n>=1e6?(n/1e6).toFixed(1)+' m':display(n);
const routeNames={direct:'Direct reference',corridor:'Corridor search',custom:'My alignment'};
const federal='https://www.bav.admin.ch/de/sachplan-verkehr-teil-unterirdischer-guetertransport-sug-geoiv-id-226';
const archive='https://www.bav.admin.ch/dam/de/sd-web/te93mlK6cnaI/sug-erlaeuterungsbericht-cst.pdf#page=141';
const handbook='CST case workbook, 3_Hub_Space';
function inRing(point,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [a,b]=ring[i],[c,d]=ring[j];
    if((b>point[1])!==(d>point[1]) && point[0]<(c-a)*(point[1]-b)/(d-b)+a) inside=!inside;
  }
  return inside;
}
// Two interior probes per official search polygon. Site access is checked by the optimizer.
function probes(hub){
  const polys=hub.perimeter||[],points=polys.flat(2);
  if(!points.length)return [];
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
  const inside=p=>polys.some(([outer,...holes])=>inRing(p,outer)&&!holes.some(r=>inRing(p,r)));
  const pool=[];
  for(let i=2;i<23;i++)for(let j=2;j<23;j++){
    const q=[x0+(x1-x0)*i/24,y0+(y1-y0)*j/24];
    if(inside(q))pool.push(q);
  }
  const chosen=[],dist=(a,b)=>Math.hypot((a[0]-b[0])*75.33,(a[1]-b[1])*111.17);
  for(let n=0;n<2&&pool.length;n++){
    const refs=[[hub.lon,hub.lat],...chosen];
    pool.sort((a,b)=>Math.min(...refs.map(p=>dist(b,p)))-Math.min(...refs.map(p=>dist(a,p))));
    chosen.push(pool.shift());
  }
  return chosen;
}
function accessDescription(entry) {
  if(!entry)return 'Unavailable';
  const kinds={'reference':'Reference access','regional-road':'Mapped regional roads','estimated-connector':'Estimated connector'};
  const gap=Number.isFinite(entry.connectorKm)?price(entry.connectorKm)+' km access gap':'';
  return [kinds[entry.kind]||'Road access',gap,entry.anchorName].filter(Boolean).join(' · ');
}
function numberInput(label,key,value,attributes=''){
 return '<label class="pl-field"><span>'+esc(label)+'</span><input type="number" step="any" data-k="'+esc(key)+'" value="'+esc(value)+'" '+attributes+'></label>';
}
// Same bounds as the optimiser's planning region; points outside it would block the whole comparison.
const inRegion=(lon,lat)=>Number.isFinite(lon)&&Number.isFinite(lat)&&lon>=7.50&&lon<=8.80&&lat>=47.10&&lat<=47.65;
const OUTSIDE='That point is outside the Zürich planning region.';
function safeLoad(base,raw){
  if(!raw||raw.version!==1||!Array.isArray(raw.sites)||raw.sites.length<1||raw.sites.length>24)throw new Error('Expected a version 1 plan with 1–24 sites.');
  const p=clone(base),point=(lon,lat)=>Number.isFinite(lon)&&Number.isFinite(lat)&&Math.abs(lon)<=180&&Math.abs(lat)<85;
  if(!point(raw.origin?.lon,raw.origin?.lat))throw new Error('Origin must have valid longitude and latitude.');
  p.origin={...p.origin,lon:raw.origin.lon,lat:raw.origin.lat};
  const setVals=(to,from,info)=>{for(const [key,meta] of Object.entries(info||{})){if(!(key in from)||typeof to[key]!=='number')continue;const v=from[key];if(!Number.isFinite(v)||(meta.min!=null&&v<meta.min)||(meta.max!=null&&v>meta.max))throw new Error('Invalid '+key);to[key]=v;}};
  setVals(p.parameters,raw.parameters||{},PARAMETER_INFO);
  const ids=new Set();
  p.sites=raw.sites.map((s,i)=>{
    const source=p.sites.find(v=>v.id===s.id)||p.sites[0];
    if(!s.id||typeof s.id!=='string'||ids.has(s.id)||!point(s.lon,s.lat)||!['lease','build'].includes(s.tenure))throw new Error('Invalid site or duplicate site ID.');
    ids.add(s.id);
    if(!Array.isArray(s.areas)||!s.areas.length||s.areas.length>14||s.areas.some(v=>!Number.isFinite(v)||v<=0))throw new Error('Floor area must contain 1–14 positive sizes.');
    if(!Array.isArray(s.routes)||s.routes.some(k=>!Object.hasOwn(routeNames,k)))throw new Error('Invalid alignment options.');
    if(!Array.isArray(s.customPath)||s.customPath.length>100||s.customPath.some(c=>!Array.isArray(c)||!point(c[0],c[1])))throw new Error('Invalid route waypoints.');
    const dest={...clone(source),id:s.id,name:String(s.name||'Site '+(i+1)).slice(0,100),lon:s.lon,lat:s.lat,tenure:s.tenure,routes:[...new Set(s.routes)],areas:[...new Set(s.areas)].sort((a,b)=>a-b),customPath:s.customPath.map(v=>v.slice(0,2))};
    setVals(dest,s,SITE_PARAMETER_INFO);return dest;
  });
  // Drop saved sites or waypoints that fall outside the region instead of failing every design.
  p.sites=p.sites.filter(s=>inRegion(s.lon,s.lat)).map(s=>({...s,customPath:s.customPath.filter(c=>inRegion(c[0],c[1]))}));
  if(!p.sites.length||!inRegion(p.origin.lon,p.origin.lat))throw new Error(OUTSIDE);
  return p;
}

function paybackCell(a){
  const pb=paybackYears(a,a.annualNetworkEup,a.returnCredit||0),perDay=Math.round(a.annualNetworkEup/(a.operatingDays||300));
  const vol=perDay.toLocaleString('en-CH')+' pallets/day';
  if(!pb)return '';
  const yrs=pb.years,ok=Number.isFinite(yrs);
  const text=!ok?'Never <em>at this volume</em>':yrs>100?'100+ <em>years</em>':(yrs<10?yrs.toFixed(1):Math.round(yrs))+' <em>years</em>';
  return '<div class="pl-payback '+(ok&&yrs<=30?'good':ok?'slow':'bad')+'" title="Undiscounted: initial investment divided by the yearly surplus when every tunnel pallet is priced at the direct-truck cost and only running costs (no capital charges) are paid."><small>Payback (ROI)</small><strong>'+text+'</strong><span>At '+vol+' through the tunnel</span></div>';
}
export function initPlannerUI(container,options={}){
  if(!container)throw new Error('Missing infrastructure planner element');
  container.classList.add('pl-card');
  container.innerHTML=`
  <header class="pl-header">
    <div><span class="pl-label">Selected design</span><h2 data-role="design-title">Comparing designs…</h2><p data-role="design-context"></p></div>
    <div class="pl-header-actions"><button type="button" data-a="run" class="pl-btn">Run full simulation</button><button type="button" data-a="edit" class="pl-btn" aria-expanded="false" aria-controls="plan-editor">Edit sites and tunnels</button>
    <button type="button" data-a="apply" class="pl-btn pl-primary" disabled>Show in City</button></div>
  </header>
  <div class="pl-kpis" data-role="kpis"></div>
  <div class="pl-body">
    <div class="pl-map-wrap"><div class="pl-map" data-role="map">
      <div class="pl-map-prompt" data-role="map-prompt" hidden><span></span><button type="button" class="pl-link" data-a="finish-pick">Done</button></div>
      <div class="pl-map-btns"><button type="button" data-a="zoom-in" aria-label="Zoom planning map in">+</button><button type="button" data-a="zoom-out" aria-label="Zoom planning map out">−</button><button type="button" data-a="fit" aria-label="Fit all planning sites">Fit</button></div>
      <a class="pl-credit" target="_blank" rel="noreferrer" href="https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices">©swisstopo</a></div>
      <div class="pl-map-caption"><span><b class="pl-line"></b>Selected tunnel</span><span><b class="pl-zone"></b>Federal planning area</span></div>
    </div>
    <div class="pl-ranking"><div class="pl-rank-head"><h3>Compare designs</h3><label><select data-role="rank-filter" aria-label="Designs shown"><option value="sites">One per site</option><option value="all">All designs</option><option value="feasible">Feasible only</option><option value="excluded">Excluded only</option></select></label></div>
      <p class="pl-table-hint" data-role="table-hint">Select a design to inspect its route and costs.</p>
      <div data-role="ranking" class="pl-rank-scroll"></div>
      <div class="pl-table-foot"><span data-role="count"></span><button type="button" data-a="export-results" class="pl-link">Download comparison</button></div>
    </div>
  </div>
  <div class="pl-result-details" data-role="detail"></div>
  <div id="plan-editor" data-role="editor" class="pl-editor" hidden>
    <div class="pl-tools"><h3>Edit sites and tunnels</h3><div><button type="button" data-a="generate-sites" class="pl-btn">Search within areas</button><button type="button" data-a="add-site" class="pl-btn">Add site</button></div></div>
    <div class="pl-editor-grid"><section class="pl-box"><h4>Hub site</h4><div data-role="site-fields"></div></section><section class="pl-box"><h4>Tunnel route</h4><div data-role="route-fields"></div></section></div>
    <details class="pl-fold"><summary>Shared construction and financing assumptions</summary><div data-role="global-fields" class="pl-parameters"></div></details>
    <details class="pl-fold"><summary>Save, load or reset a plan</summary><div class="pl-inline pl-files"><button type="button" data-a="export" class="pl-btn">Download plan</button><button type="button" data-a="import" class="pl-btn">Load plan</button><button type="button" data-a="reset" class="pl-link">Restore defaults</button><input data-role="file" type="file" accept="application/json,.json" hidden></div></details>
    <div class="pl-save"><small>Edits are saved here and rerun the freight simulation automatically.</small><button type="button" data-a="finish-edit" class="pl-btn pl-primary">Done editing</button></div>
  </div>
  <div class="pl-bottom"><span data-role="status" role="status" aria-live="polite">Preparing inputs…</span><details class="pl-sources"><summary>Planning sources and limits</summary><div data-role="sources"></div></details></div>`;
  const get=k=>container.querySelector('[data-role="'+k+'"]');
  let base=null,plan=null,results=null,context=null,siteId='',chosenId=null,mode='pan',pending=false,revision=0,timer=0,editing=false,disposed=false;
  let filter='sites',applyPending=false;
  const msg=t=>get('status').textContent=t;
  const current=()=>plan?.sites.find(s=>s.id===siteId)||plan?.sites[0];
  const inspected=()=>results?.alternatives.find(a=>a.id===chosenId);
  function visibleRows(){
    const rows=results?.alternatives||[];
    if(filter==='all')return rows;
    if(filter==='sites'){
      // The optimizer ranks feasible designs first, then by delivered cost.
      const sites=new Set();
      return rows.filter(row=>{
        if(sites.has(row.siteId))return false;
        sites.add(row.siteId);return true;
      });
    }
    return rows.filter(row=>row.feasible===(filter==='feasible'));
  }
  function chooseRow(row){
    chosenId=row?.id??null;
    if(row)siteId=row.siteId;
  }
  function reveal(el){
    el.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  function setStore(){try{localStorage.setItem(localKey,JSON.stringify(plan))}catch{/* Inputs remain available in this session. */}}
  function overlay(){
    if(!plan)return;
    const site=current(),row=inspected(),origin=plan.origin,selected=editing?site:(row?plan.sites.find(s=>s.id===row.siteId):site)||site;
    const paths=[];
    if(results){
      const rows=results.alternatives.filter(r=>r.siteId===selected.id);const seen=new Set();
      for(const a of rows){
        if(seen.has(a.routeId))continue;seen.add(a.routeId);
        paths.push({id:a.routeId,name:a.routeName,path:a.path,selected:a.routeId===(row?.siteId===selected.id?row.routeId:rows[0]?.routeId)});
      }
    }
    if(!paths.length){
      const line=[[origin.lon,origin.lat],[selected.lon,selected.lat]];
      if(selected.routes.includes('direct'))paths.push({id:'direct',name:'Direct reference',path:line,selected:!selected.routes.includes('custom')});
      if(selected.routes.includes('custom'))paths.push({id:'custom',name:'My alignment',path:[line[0],...selected.customPath,line[1]],selected:true});
    }
    map.update({origin,sites:plan.sites,siteId:selected.id,paths,waypoints:editing?selected.customPath:[]});
    options.onOverlay?.({hub:{lon:selected.lon,lat:selected.lat,name:selected.name},paths});
  }
  function mapClick([lon,lat]){
    if(!editing||!plan||mode==='pan')return;
    if(!inRegion(lon,lat)){msg(OUTSIDE);return;}
    const site=current();
    if(mode==='waypoint'){
      if(site.customPath.length>=100){msg('This alignment already has 100 waypoints.');return;}
      site.customPath.push([lon,lat]);if(!site.routes.includes('custom'))site.routes.push('custom');
    }else if(mode==='origin'){plan.origin.lon=lon;plan.origin.lat=lat;mode='pan';}
    else {site.lon=lon;site.lat=lat;mode='pan';}
    changed();
  }
  const map=createPlannerMap(get('map'),mapClick);
  function parameterHTML(values,info,scope){
    return Object.entries(info||{}).filter(([key])=>typeof values[key]==='number').map(([key,m])=>{
      const originalSite=base.sites.find(ref=>values.id===ref.id||String(values.id||'').startsWith(ref.id+'-probe-'));
      const reference=scope==='global'?base.parameters[key]:originalSite?.[key];
      const changed=reference!=null&&values[key]!==reference;
      const provenance=changed?'User override · default '+price(reference)+' · ':(!originalSite&&scope==='site'?'Scenario copy · ':'');
      const label=String(m.label||key),unit=m.unit?' ('+m.unit+')':'';
      return '<label class="pl-field pl-param"><span>'+esc(label+unit)+'</span><input type="number" step="any" data-scope="'+scope+'" data-k="'+esc(key)+'" value="'+esc(values[key])+'" '+(m.min!=null?'min="'+esc(m.min)+'" ':'')+(m.max!=null?'max="'+esc(m.max)+'"':'')+'><small>'+esc(provenance)+esc(m.kind||'Scenario input')+' · '+(m.url?'<a href="'+esc(m.url)+'" target="_blank" rel="noreferrer">'+esc(m.source)+'</a>':esc(m.source||'Editable assumption'))+'</small></label>';
    }).join('');
  }
  function editor(){
    get('editor').hidden=!editing;
    const btn=container.querySelector('[data-a="edit"]');btn.textContent=editing?'Close editor':'Edit sites and tunnels';btn.setAttribute('aria-expanded',String(editing));
    get('map').classList.toggle('pl-picking',editing&&mode!=='pan');
    const prompt=get('map-prompt');
    prompt.hidden=!editing||mode==='pan';
    if(!prompt.hidden)prompt.querySelector('span').textContent=mode==='site'?'Click to place the hub':mode==='origin'?'Click to place the origin':'Click to add tunnel waypoints';
    if(!plan||!editing)return;
    const s=current();
    const openFolds=[...get('editor').querySelectorAll('details[data-fold][open]')].map(el=>el.dataset.fold);
    get('site-fields').innerHTML='<label class="pl-field"><span>Candidate site</span><select data-k="site-id">'+plan.sites.map(x=>'<option value="'+esc(x.id)+'" '+(x.id===s.id?'selected':'')+'>'+esc(x.name)+'</option>').join('')+'</select></label>'+
      '<label class="pl-field"><span>Floor areas to test (m², comma-separated)</span><input type="text" data-k="areas" value="'+esc(s.areas.join(', '))+'"></label>'+
      '<label class="pl-field"><span>Site tenure</span><select data-k="tenure"><option value="lease" '+(s.tenure==='lease'?'selected':'')+'>Lease floor space</option><option value="build" '+(s.tenure==='build'?'selected':'')+'>Buy land and build</option></select></label>'+
      '<div class="pl-inline"><button type="button" data-a="pick-site" class="pl-btn '+(mode==='site'?'pl-active':'')+'">Place site on map</button></div>'+
      '<details class="pl-fold" data-fold="site-location"><summary>Site name and coordinates</summary><label class="pl-field"><span>Site name</span><input type="text" maxlength="100" data-k="name" value="'+esc(s.name)+'"></label>'+
      '<div class="pl-pair">'+numberInput('Longitude','lon',s.lon,'min="-180" max="180"')+numberInput('Latitude','lat',s.lat,'min="-84.9" max="84.9"')+'</div><button type="button" data-a="remove-site" class="pl-link" '+(plan.sites.length<2?'disabled':'')+'>Remove site</button></details>'+
      '<details class="pl-fold" data-fold="site-cost"><summary>Land, building and site constraints</summary>'+parameterHTML(s,SITE_PARAMETER_INFO,'site')+'</details>';
    get('route-fields').innerHTML='<p class="pl-hint">Select the routes to test for this site.</p><div class="pl-checks">'+Object.entries(routeNames).map(([k,v])=>'<label><input type="checkbox" data-route="'+k+'" '+(s.routes.includes(k)?'checked':'')+'> '+v+'</label>').join('')+'</div>'+
      '<div class="pl-inline"><button type="button" class="pl-btn '+(mode==='waypoint'?'pl-active':'')+'" data-a="pick-waypoint">'+(mode==='waypoint'?'Finish drawing':'Draw waypoints')+'</button><button type="button" class="pl-btn '+(mode==='origin'?'pl-active':'')+'" data-a="pick-origin">Place origin</button></div>'+
      '<details class="pl-fold" data-fold="coords"><summary>Origin and waypoint coordinates</summary><div class="pl-pair">'+numberInput('Origin longitude','origin-lon',plan.origin.lon)+numberInput('Origin latitude','origin-lat',plan.origin.lat)+'</div>'+
      '<label class="pl-field"><span>Waypoints in WGS84 (longitude, latitude per line)</span><textarea data-k="waypoints" rows="3" placeholder="8.205, 47.392">'+esc(s.customPath.map(p=>p.join(', ')).join('\n'))+'</textarea></label><div class="pl-inline"><button type="button" class="pl-link" data-a="undo-point" '+(s.customPath.length?'':'disabled')+'>Remove last point</button><button type="button" class="pl-link" data-a="clear-points" '+(s.customPath.length?'':'disabled')+'>Clear waypoints</button></div></details>';
    for(const fold of get('editor').querySelectorAll('details[data-fold]'))fold.open=openFolds.includes(fold.dataset.fold);
    get('global-fields').innerHTML=parameterHTML(plan.parameters,PARAMETER_INFO,'global');
  }
  function summary(){
    const best=results?.best,selected=inspected(),rows=visibleRows();
    const selectedStatus=selected?.id===best?.id?'Lowest-cost feasible design':selected?.feasible?'Feasible design':'Excluded design';
    get('design-title').textContent=selected?.siteName||(pending?'Comparing designs…':'No design selected');
    get('design-context').textContent=selected?selectedStatus+' · '+selected.routeName:
      results&&!best?'No design meets the current constraints. Inspect an excluded design or edit the inputs.':
      results?'Choose a different filter to inspect a design.':'';
    const apply=container.querySelector('[data-a="apply"]');
    apply.disabled=!selected||selected.replayable===false||pending||applyPending;
    container.querySelector('[data-a="run"]').disabled=pending;
    apply.textContent=applyPending?'Opening the city…':selected&&!selected.feasible?'Show excluded design in City':'Show in City';
    const kpis=get('kpis');kpis.hidden=!selected;
    if(selected){
      const a=atVolume(selected,getVolume().perDay);
      kpis.innerHTML=
        '<div><small>Delivered cost</small><strong>'+price(a.totalPerEup)+' <em>CHF / pallet</em></strong><span>Direct truck CHF '+price(a.directPerEup)+'</span></div>'+
        '<div><small>Hub floor area</small><strong>'+display(a.areaM2)+' <em>m²</em></strong><span>'+display(a.plotM2)+' m² plot</span></div>'+
        '<div><small>Tunnel length</small><strong>'+Number(a.km).toFixed(1)+' <em>km</em></strong><span>'+Number(a.outsideKm).toFixed(1)+' km outside corridor</span></div>'+
        '<div><small>Initial investment</small><strong>'+shortCapital(a.totalCapex)+' <em>CHF</em></strong><span>Tunnel and hub construction</span></div>'+paybackCell(a);
    }
    const bestBySite=filter==='sites';
    get('table-hint').textContent=bestBySite?'Lowest-cost feasible option per site, or its least-cost excluded option.':'Select a design to see its route and costs.';
    get('count').textContent=results?display(results.feasibleCount)+' feasible of '+display(results.testedCount)+' tested':'';
    const body=get('ranking');
    body.innerHTML=rows.length?'<table><thead><tr><th>Site and route</th><th>Floor m²</th><th>CHF / pallet</th></tr></thead><tbody>'+rows.map(a=>{
      const active=a.id===selected?.id;
      const identity=a.siteName+' · '+a.routeName+' · '+display(a.areaM2)+' m²';
      return '<tr class="'+(active?'pl-selected':'')+'" data-row="'+esc(a.id)+'"><td><button type="button" data-alt="'+esc(a.id)+'" aria-label="'+esc(identity)+'" aria-pressed="'+active+'">'+esc(a.siteName)+'</button><small>'+esc(a.routeName)+(a.feasible?'':' · excluded')+'</small></td><td>'+display(a.areaM2)+'</td><td>'+price(atVolume(a,getVolume().perDay).totalPerEup)+'</td></tr>';
    }).join('')+'</tbody></table>':'<p class="pl-hint">'+(results?'No designs match this filter.':'Loading the comparison…')+'</p>';
    const detail=get('detail');if(!selected){detail.innerHTML='';return;}
    const breakdownOpen=!!detail.querySelector('details[open]');
    const a=selected;
    detail.innerHTML='<details class="pl-fold pl-breakdown" '+(breakdownOpen?'open':'')+'><summary>Cost breakdown and service performance</summary>'+
      '<div class="pl-facts">'+[['Hub capital',shortCapital(a.hubCapex)+' CHF'],['Hub building',shortCapital(a.buildingCapex)+' CHF'],['Land',shortCapital(a.landCapex)+' CHF'],['Equipment',shortCapital(a.equipmentCapex)+' CHF'],['Plot required',display(a.plotM2)+' m²'],['Annual rent',shortCapital(a.annualRent)+' CHF'],['Tunnel shell & disposal',shortCapital(a.shellCapex)+' CHF'],['Tunnel fit-out allowance',shortCapital(a.fitoutCapex)+' CHF'],['Connections',shortCapital(a.connectionsCapex)+' CHF'],['Tunnel capital',shortCapital(a.tunnelCapex)+' CHF'],['Annual hub cost',shortCapital(a.annualHubCost)+' CHF'],['Annual tunnel cost',shortCapital(a.annualTunnelCost)+' CHF'],['Last mile',price(a.roadPerEup)+' CHF/pallet'],['Handling',price(a.handlingPerEup)+' CHF/pallet'],['Hub space & equipment',price(a.hubPerEup)+' CHF/pallet'],['Tunnel allocation',price(a.tunnelPerEup)+' CHF/pallet'],['Direct road alternative',price(a.directPerEup)+' CHF/pallet'],['Tunnel charge ceiling',price(a.ceiling)+' CHF/pallet'],['Mean lead time',display(a.leadMinutes)+' min'],['On time',price(a.onTimePct)+'%'],['Hub road access',accessDescription(a.access?.hub)],['Origin road access',accessDescription(a.access?.origin)],['Maximum access gap',price(plan.parameters.maxConnectorKm)+' km'],['Outside planning corridor',Number(a.outsideKm).toFixed(1)+' km']].map(([k,v])=>'<div><small>'+esc(k)+'</small><b>'+esc(v)+'</b></div>').join('')+'</div>'+
      '<p class="pl-hint">Annual hub costs use '+display(a.annualSiteEup)+' pallets per year. Shared tunnel costs use '+display(plan.parameters.annualNetworkEup)+' network pallets per year. Site lead times and delivery costs are recomputed for each alignment.</p></details>'+
      (!a.feasible?'<p class="pl-reasons">'+esc((a.reasons||[]).join(' · '))+'. '+(a.replayable===false?'Edit the inputs to generate delivery tours.':'This design is excluded from the recommendation. You can replay its modeled deliveries.')+'</p>':'');
  }
  function beginRun(){
    revision++;clearTimeout(timer);results=null;pending=true;
    options.onRankingChange?.(null,'pending');summary();overlay();
    msg('Generating the delivery day and routing the reference fleets…');
  }
  function failRun(reason){
    revision++;clearTimeout(timer);pending=false;results=null;summary();
    msg('Simulation failed · '+reason+'. Use Run full simulation to retry.');
  }
  function fullRun(){
    if(options.onRerun)options.onRerun();else runNow();
  }
  function changed(){
    setStore();beginRun();editor();timer=setTimeout(fullRun,340);
  }
  function reportReplay(row,stage){
    if(!results||!row||inspected()?.id!==row.id)return;
    const count=display(results.testedCount)+' designs tested. ';
    if(stage==='pending')msg(count+'Tracing direct trucks and tunnel deliveries for '+row.siteName+'…');
    if(stage==='ready')msg(count+'Both delivery days simulated for '+row.siteName+' using '+row.dailyEup.toLocaleString('en-CH')+' pallets per day.');
    if(stage==='error')msg(count+'Traffic replay failed for '+row.siteName+'. Use Run full simulation to retry.');
  }
  async function runNow(){
    if(!plan||!options.run||disposed)return;
    clearTimeout(timer);const request=++revision;pending=true;results=null;options.onRankingChange?.(null,'pending');summary();msg('Calculating comparable delivery days and infrastructure costs…');
    try{
      const data=await options.run(clone(plan));if(disposed||request!==revision)return;
      results=data;pending=false;
      const rows=visibleRows();
      chooseRow(editing?rows.find(r=>r.id===chosenId&&r.siteId===siteId)||rows.find(r=>r.siteId===siteId):
        rows.find(r=>r.id===chosenId)||rows[0]);
      summary();overlay();msg('Compared '+display(data.testedCount)+' designs.');
      options.onRankingChange?.(data,'ready','',inspected());
    }catch(e){
      if(disposed||request!==revision)return;pending=false;results=null;options.onRankingChange?.(null,'error',e?.message);summary();msg('Comparison unavailable · '+(e?.message||e));
    }
  }
  function render(){editor();summary();overlay();}
  onVolume(()=>{try{summary();}catch{/* plan still loading */}});
  function openEditor(open){
    editing=open;mode='pan';editor();overlay();
    if(editing){reveal(get('editor'));get('site-fields').querySelector('select')?.focus({preventScroll:true});}
    else{const toggle=container.querySelector('[data-a="edit"]');reveal(toggle);toggle.focus({preventScroll:true});}
  }
  function selectDesign(id,{edit=false}={}){
    const row=results?.alternatives.find(r=>r.id===id);
    if(!row)return false;
    if(!visibleRows().some(r=>r.id===id)){filter='all';get('rank-filter').value=filter;}
    mode='pan';chooseRow(row);render();
    if(edit)openEditor(true);
    return true;
  }

  function addSiteAt([lon,lat]){
    if(!plan||!base||!Number.isFinite(lon)||!Number.isFinite(lat))throw new Error('The planning map is still loading.');
    if(!inRegion(lon,lat))throw new Error(OUTSIDE);
    if(plan.sites.length>=24)throw new Error('The plan already has 24 sites. Remove a site on the Hub page to test a new location.');
    const distance=site=>Math.hypot((lon-site.lon)*75.33,(lat-site.lat)*111.17);
    const nearest=base.sites.reduce((a,b)=>distance(a)<distance(b)?a:b);
    const site={...clone(nearest),id:'site-'+crypto.randomUUID().slice(0,8),lon,lat,customPath:[]};
    let number=1;
    while(plan.sites.some(s=>s.name==='Map site '+number))number++;
    site.name='Map site '+number;
    plan.sites.push(site);siteId=site.id;mode='pan';chosenId=null;
    changed();
    return {id:site.id,name:site.name,assumptionsFrom:nearest.name};
  }

  function setContext(value){
    if(!value?.hubs?.length||!value.origin)return;
    context=value;
    if(value.corridors)map.setRegions(value.corridors);
    if(plan)return;
    base=createDefaultPlan(value.hubs,value.origin);plan=clone(base);
    try{const saved=localStorage.getItem(localKey);if(saved)plan=safeLoad(base,JSON.parse(saved));}catch{/* An incompatible saved plan can be replaced with defaults. */}
    siteId=plan.sites[0].id;render();runNow();
  }
  container.addEventListener('change',async e=>{
    const el=e.target;
    if(el===get('rank-filter')){
      const before=chosenId;
      filter=el.value;const rows=visibleRows();chooseRow(rows.find(r=>r.id===chosenId)||rows[0]);mode='pan';render();
      if(chosenId&&chosenId!==before)options.onInspect?.(inspected());
      return;
    }
    if(el===get('file')){
      try{const f=el.files?.[0];if(!f)return;if(f.size>300000)throw new Error('Plan file exceeds 300 kB.');plan=safeLoad(base,JSON.parse(await f.text()));siteId=plan.sites[0].id;mode='pan';changed();}
      catch(err){msg('Import failed · '+err.message);}finally{el.value='';}return;
    }
    if(!plan)return;
    const s=current(),k=el.dataset.k;
    if(el.dataset.route){const r=el.dataset.route;if(el.checked){if(!s.routes.includes(r))s.routes.push(r)}else s.routes=s.routes.filter(x=>x!==r);changed();return;}
    if(!k)return;
    if(k==='site-id'){
      siteId=el.value;mode='pan';chooseRow(visibleRows().find(a=>a.siteId===siteId));render();
      if(inspected())options.onInspect?.(inspected());
      return;
    }
    try{
      if(k==='name'){const name=el.value.trim();if(!name)throw new Error('Enter a site name.');s.name=name;}
      else if(k==='areas'){const a=[...new Set(el.value.split(',').map(x=>Number(x.trim())))];if(a.length>14||a.some(v=>!Number.isFinite(v)||v<=0))throw new Error('Enter 1–14 positive areas in m².');s.areas=a.sort((a,b)=>a-b);}
      else if(k==='waypoints'){
        const v=el.value.trim().split(/\n|;/).filter(x=>x.trim()).map(x=>x.trim().replace(/[\[\]]/g,'').split(',').map(x=>Number(x.trim())));
        if(v.length>100||v.some(p=>p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>=85))throw new Error('Use longitude, latitude on each line.');if(v.some(p=>!inRegion(p[0],p[1])))throw new Error(OUTSIDE);s.customPath=v;if(v.length&&!s.routes.includes('custom'))s.routes.push('custom');}
      else if(k==='tenure'){s.tenure=el.value;}
      else{
        const v=el.valueAsNumber;if(!Number.isFinite(v)||!el.checkValidity())throw new Error('Enter a value within the indicated input range.');
        const target=el.dataset.scope==='global'?plan.parameters:k.startsWith('origin-')?plan.origin:s;
        const key=k.replace('origin-','');
        if((key==='lon'&&Math.abs(v)>180)||(key==='lat'&&Math.abs(v)>=85))throw new Error('Enter valid WGS84 coordinates.');
        const next={lon:target.lon,lat:target.lat,[key]:v};if(target!==plan.parameters&&!inRegion(next.lon,next.lat))throw new Error(OUTSIDE);target[key]=v;
      }
      changed();
    }catch(err){el.setCustomValidity(err.message);el.reportValidity();el.setCustomValidity('');msg(err.message);}
  });
  container.addEventListener('click',async e=>{
    const button=e.target.closest('button'),row=e.target.closest('tr[data-row]');
    if(row){
      if(!selectDesign(row.dataset.row))return;
      options.onInspect?.(inspected());
      if(button) get('ranking').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
      return;
    }
    if(!button)return;
    const a=button.dataset.a;
    if(a==='zoom-in'){map.zoomIn();return;}if(a==='zoom-out'){map.zoomOut();return;}if(a==='fit'){map.fit();return;}
    if(a==='edit'||a==='finish-edit'){
      openEditor(a==='edit'&&!editing);return;
    }
    if(a==='finish-pick'){mode='pan';editor();reveal(get('editor'));return;}
    if(!plan)return;
    if(a==='run'){fullRun();return;}
    if(a==='apply'){
      const selected=inspected();if(!selected||selected.replayable===false||pending||applyPending)return;
      applyPending=true;summary();
      try{await options.applyWinner?.(clone(selected),clone(plan),results);msg('Applied '+selected.siteName+' · '+selected.routeName+' to the operational replay.');}
      catch(error){msg('Could not apply design · '+error.message);}finally{applyPending=false;summary();}return;
    }
    if(a==='pick-site'||a==='pick-origin'||a==='pick-waypoint'){
      const m=a==='pick-site'?'site':a==='pick-origin'?'origin':'waypoint';mode=mode===m?'pan':m;editor();
      if(mode!=='pan'){msg('Click the regional map to '+(m==='waypoint'?'append a waypoint.':m==='site'?'place the site.':'place the origin.'));reveal(get('map'));}return;
    }
    if(a==='undo-point'||a==='clear-points'){a==='undo-point'?current().customPath.pop():current().customPath=[];changed();return;}
    if(a==='generate-sites'){
      let count=0;
      for(const hub of context.hubs){
        const template=plan.sites.find(s=>s.id===hub.id)||base.sites.find(s=>s.id===hub.id);if(!template)continue;
        probes(hub).forEach(([lon,lat],i)=>{
          const id=hub.id+'-probe-'+(i+1);if(plan.sites.length>=24||plan.sites.some(s=>s.id===id))return;
          const site=clone(template);Object.assign(site,{id,name:hub.name+' · probe '+(i+1),lon:+lon.toFixed(6),lat:+lat.toFixed(6),customPath:[],routes:['direct','corridor']});plan.sites.push(site);count++;
        });
      }
      mode='pan';if(count){changed();msg('Testing '+count+' additional scenario sites inside federal areas. Land access still requires validation.');}else msg('Area probes already included, or the site limit is reached.');return;
    }
    if(a==='add-site'){
      if(plan.sites.length>=24){msg('A plan supports 24 alternative sites.');return;}
      const s=clone(current());s.id='site-'+crypto.randomUUID().slice(0,8);s.name='Additional site '+(plan.sites.length+1);s.customPath=[];plan.sites.push(s);siteId=s.id;mode='site';changed();reveal(get('map'));msg('New site added · choose its map location.');return;
    }
    if(a==='remove-site'&&plan.sites.length>1){plan.sites=plan.sites.filter(s=>s.id!==siteId);siteId=plan.sites[0].id;mode='pan';changed();return;}
    if(a==='reset'){if(!window.confirm('Replace the saved network design with the original three sites and default costs?'))return;plan=clone(base);siteId=plan.sites[0].id;mode='pan';changed();return;}
    if(a==='import'){get('file').click();return;}
    if(a==='export-results'){
      if(!results?.alternatives?.length){msg('Run a comparison before exporting results.');return;}
      const fields=['siteName','lon','lat','routeName','km','outsideKm','areaM2','requiredAreaM2','plotM2','feasible','reasons','totalPerEup','directPerEup','ceiling','annualNetworkEup','annualSiteEup','tunnelCapex','hubCapex','shellCapex','fitoutCapex','connectionsCapex','buildingCapex','landCapex','equipmentCapex','annualRent','annualHubCost','annualTunnelCost','onTimePct','leadMinutes','connectorKm','hubAccessType','originAccessType','originConnectorKm','accessLimitKm'];
      const csv=v=>'"'+String(Array.isArray(v)?v.join(' | '):v??'').replaceAll('"','""')+'"';
      const content=[fields,...results.alternatives.map(r=>{
        const withAccess={...r,hubAccessType:r.access?.hub?.kind,originAccessType:r.access?.origin?.kind,originConnectorKm:r.access?.origin?.connectorKm,accessLimitKm:plan.parameters.maxConnectorKm};
        return fields.map(f=>withAccess[f]);
      })].map(row=>row.map(csv).join(',')).join('\r\n');
      const url=URL.createObjectURL(new Blob(['\uFEFF',content],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='zurich-site-tunnel-comparison.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
    }
    if(a==='export'){
      const href=URL.createObjectURL(new Blob([JSON.stringify(plan,null,2)],{type:'application/json'})),link=document.createElement('a');link.href=href;link.download='zurich-network-design.json';link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
    }
  });
  get('sources').innerHTML='<p><a href="'+federal+'" target="_blank" rel="noreferrer">Federal Office of Transport</a> supplies the 2025 planning areas. Search within areas generates two additional interior test points per federal hub polygon. Site points, including those probes, and computed alignments are scenarios. The map is ©swisstopo.</p>'+
    '<p>The <a href="'+archive+'" target="_blank" rel="noreferrer">2023 CST report, p. 141</a> estimates CHF 32 million/km for shell and spoil disposal and CHF 77 million per connection for the earlier design. The '+handbook+' gives example urban and rural building costs with ±25% accuracy and benchmark rent ranges. Land, equipment and tax were excluded from its construction figures.</p>'+
    '<p>Floor demand, throughput, financing, fit-out, land, upkeep, handling, endpoints and the cost multiplier outside planning areas are editable assumptions. The result ranks only the tested designs. Surveying, geology, groundwater, title, loading bays, detailed shaft geometry and permits require site-specific assessment. <a href="https://www.cst.ch/en/status/" target="_blank" rel="noreferrer">CST project status</a>.</p>';
  fetch('/data/planning-corridors.json').then(r=>r.ok?r.json():null).then(geo=>{if(geo&&!disposed)map.setRegions(geo)}).catch(()=>{});
  if(options.hubs&&options.origin)setContext(options);
  return {setContext,selectDesign,addSiteAt,beginRun,failRun,reportReplay,refresh:runNow,getConfig:()=>plan?clone(plan):null,dispose(){disposed=true;clearTimeout(timer);map.dispose()}};
}
