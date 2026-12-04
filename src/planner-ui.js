import {createDefaultPlan, PARAMETER_INFO, SITE_PARAMETER_INFO} from './infrastructure.js';
import {createPlannerMap} from './planner-map.js';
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
function numberInput(label,key,value,attributes=''){
 return '<label class="pl-field"><span>'+esc(label)+'</span><input type="number" step="any" data-k="'+esc(key)+'" value="'+esc(value)+'" '+attributes+'></label>';
}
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
  });return p;
}

export function initPlannerUI(container,options={}){
  if(!container)throw new Error('Missing infrastructure planner element');
  container.classList.add('pl-card');
  container.innerHTML=`
  <header class="pl-header"><div><h2>Hub &amp; tunnel planner</h2><p>Compare site, tunnel and floor-area combinations for the current demand scenario.</p></div><button type="button" data-a="edit" class="pl-btn pl-primary" aria-expanded="false">Edit network</button></header>
  <div class="pl-kpis" data-role="kpis"></div>
  <div class="pl-body">
    <div class="pl-map-wrap"><div class="pl-map" data-role="map"><div class="pl-map-btns"><button data-a="zoom-in" aria-label="Zoom planning map in">+</button><button data-a="zoom-out" aria-label="Zoom planning map out">−</button><button data-a="fit" aria-label="Fit all planning sites">Fit</button></div><a class="pl-credit" target="_blank" rel="noreferrer" href="https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices">©swisstopo</a></div>
      <div class="pl-map-caption"><span><b class="pl-zone"></b>Federal planning area</span><span><b class="pl-line"></b>Inspected alignment</span></div>
    </div>
    <div class="pl-ranking"><div class="pl-rank-head"><h3>Alternatives</h3><div class="pl-inline"><button type="button" data-a="export-results" class="pl-link">Export results</button><label><select data-role="rank-filter" aria-label="Alternative status"><option value="all">All</option><option value="feasible">Feasible</option><option value="excluded">Excluded</option></select></label></div></div>
      <div data-role="ranking" class="pl-rank-scroll"></div><div data-role="apply-bar" class="pl-applybar"></div>
    </div>
  </div>
  <div class="pl-result-details" data-role="detail"></div>
  <div data-role="editor" class="pl-editor" hidden>
   <div class="pl-tools"><h3>Design alternatives</h3><div><button type="button" data-a="generate-sites" class="pl-btn">Search within areas</button><button type="button" data-a="add-site" class="pl-btn">Add site</button><button type="button" data-a="export" class="pl-btn">Export inputs</button><button type="button" data-a="import" class="pl-btn">Import</button><input data-role="file" type="file" accept="application/json,.json" hidden></div></div>
   <div class="pl-editor-grid"><section class="pl-box"><h4>Surface site</h4><div data-role="site-fields"></div></section><section class="pl-box"><h4>Tunnel alignment</h4><div data-role="route-fields"></div></section></div>
   <details class="pl-fold"><summary>Shared infrastructure assumptions</summary><div data-role="global-fields" class="pl-parameters"></div></details>
   <div class="pl-save"><small>Edits are saved in this browser. Export the inputs to reproduce a comparison.</small><button type="button" data-a="reset" class="pl-btn">Restore defaults</button><button type="button" data-a="run" class="pl-btn pl-primary">Run comparison</button></div>
  </div>
  <div class="pl-bottom"><span data-role="status" role="status" aria-live="polite">Preparing inputs…</span><details class="pl-sources"><summary>Sources &amp; limits</summary><div data-role="sources"></div></details></div>`;
  const get=k=>container.querySelector('[data-role="'+k+'"]');
  let base=null,plan=null,results=null,context=null,siteId='',chosenId=null,mode='pan',pending=false,revision=0,timer=0,editing=false,disposed=false;
  let filter='all',applyPending=false,appliedId=null;
  const msg=t=>get('status').textContent=t;
  const current=()=>plan?.sites.find(s=>s.id===siteId)||plan?.sites[0];
  const inspected=()=>results?.alternatives?.find(a=>a.id===chosenId)||results?.best||results?.alternatives?.[0];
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
    const btn=container.querySelector('[data-a="edit"]');btn.textContent=editing?'Close editor':'Edit network';btn.setAttribute('aria-expanded',String(editing));
    if(!plan||!editing)return;
    const s=current();
    const siteCostOpen=!!get('site-fields').querySelector('details[open]');
    get('site-fields').innerHTML='<label class="pl-field"><span>Candidate site</span><select data-k="site-id">'+plan.sites.map(x=>'<option value="'+esc(x.id)+'" '+(x.id===s.id?'selected':'')+'>'+esc(x.name)+'</option>').join('')+'</select></label>'+
      '<label class="pl-field"><span>Site name</span><input type="text" maxlength="100" data-k="name" value="'+esc(s.name)+'"></label>'+
      '<div class="pl-pair">'+numberInput('Longitude','lon',s.lon,'min="-180" max="180"')+numberInput('Latitude','lat',s.lat,'min="-84.9" max="84.9"')+'</div>'+
      '<div class="pl-inline"><button type="button" data-a="pick-site" class="pl-btn '+(mode==='site'?'pl-active':'')+'">Place site on map</button><button type="button" data-a="remove-site" class="pl-link" '+(plan.sites.length<2?'disabled':'')+'>Remove site</button></div>'+
      '<label class="pl-field"><span>Floor sizes to test (m², comma-separated)</span><input type="text" inputmode="text" data-k="areas" value="'+esc(s.areas.join(', '))+'"></label>'+
      '<label class="pl-field"><span>Occupancy</span><select data-k="tenure"><option value="lease" '+(s.tenure==='lease'?'selected':'')+'>Lease floor space</option><option value="build" '+(s.tenure==='build'?'selected':'')+'>Buy land and build</option></select></label>'+
      '<details class="pl-fold"><summary>Site cost and size inputs</summary>'+parameterHTML(s,SITE_PARAMETER_INFO,'site')+'</details>';
    const siteFold=get('site-fields').querySelector('details');if(siteFold)siteFold.open=siteCostOpen;
    get('route-fields').innerHTML='<p class="pl-hint">Enable the alternatives to compare. Choose only your alignment to replace the generated routes.</p><div class="pl-checks">'+Object.entries(routeNames).map(([k,v])=>'<label><input type="checkbox" data-route="'+k+'" '+(s.routes.includes(k)?'checked':'')+'> '+v+'</label>').join('')+'</div>'+
      '<div class="pl-pair">'+numberInput('Origin longitude','origin-lon',plan.origin.lon)+numberInput('Origin latitude','origin-lat',plan.origin.lat)+'</div>'+
      '<div class="pl-inline"><button type="button" class="pl-btn '+(mode==='origin'?'pl-active':'')+'" data-a="pick-origin">Place origin</button><button type="button" class="pl-btn '+(mode==='waypoint'?'pl-active':'')+'" data-a="pick-waypoint">'+(mode==='waypoint'?'Finish drawing':'Draw waypoints')+'</button></div>'+
      '<label class="pl-field"><span>Intermediate waypoints [longitude, latitude], one per line</span><textarea data-k="waypoints" rows="3" placeholder="8.205, 47.392">'+esc(s.customPath.map(p=>p.join(', ')).join('\n'))+'</textarea></label><div class="pl-inline"><button type="button" class="pl-link" data-a="undo-point" '+(s.customPath.length?'':'disabled')+'>Remove last point</button><button type="button" class="pl-link" data-a="clear-points" '+(s.customPath.length?'':'disabled')+'>Clear waypoints</button></div>'+
      '<p class="pl-hint">The origin and selected site are always the endpoints. Inputs are horizontal planning traces in WGS84.</p>';
    get('global-fields').innerHTML=parameterHTML(plan.parameters,PARAMETER_INFO,'global');
    get('map').classList.toggle('pl-picking',mode!=='pan');
  }
  function summary(){
    const best=results?.best,selected=inspected();
    if(!results||!best){get('kpis').innerHTML='<div class="pl-empty">'+(pending?'Comparing site, route and size alternatives…':results?'No design meets the current feasibility constraints. Select an excluded row to see the reason.':'Waiting for the current demand scenario.')+'</div>';}
    else{get('kpis').innerHTML=
      '<div><small>Lowest feasible modeled cost</small><strong>'+price(best.totalPerEup)+' <em>CHF / EUP</em></strong><span>'+esc(best.siteName)+'</span></div>'+
      '<div><small>Hub floor area</small><strong>'+display(best.areaM2)+' <em>m²</em></strong><span>'+display(best.requiredAreaM2)+' m² required by scenario</span></div>'+
      '<div><small>Tunnel length</small><strong>'+Number(best.km).toFixed(1)+' <em>km</em></strong><span>'+esc(best.routeName)+'</span></div>'+
      '<div><small>Initial investment</small><strong>'+shortCapital(best.tunnelCapex+best.hubCapex)+' <em>CHF</em></strong><span>Tunnel and selected hub</span></div>';}
    const rows=(results?.alternatives||[]).filter(a=>filter==='all'||(filter==='feasible'?a.feasible:!a.feasible));
    const body=get('ranking');body.innerHTML=rows.length?'<table><thead><tr><th>Site and alignment</th><th>Floor m²</th><th>CHF / EUP</th></tr></thead><tbody>'+rows.map(a=>'<tr '+(a.id===selected?.id?'class="pl-selected"':'')+'><td><button type="button" data-alt="'+esc(a.id)+'">'+esc(a.siteName)+'</button><small>'+esc(a.routeName)+(a.feasible?'':' · excluded')+'</small></td><td>'+display(a.areaM2)+'</td><td>'+price(a.totalPerEup)+'</td></tr>').join('')+'</tbody></table>':'<p class="pl-hint">'+(results?'No alternatives in this group.':'Waiting for comparison.')+'</p>';
    get('apply-bar').innerHTML=selected?'<span>'+display(results.feasibleCount)+' feasible / '+display(results.testedCount)+' tested</span><button type="button" data-a="apply" class="pl-btn pl-primary" '+(!selected.feasible||pending||applyPending?'disabled':'')+'>'+(applyPending?'Applying…':appliedId===selected.id?'Apply again':'Apply to replay')+'</button>':'';
    const detail=get('detail');if(!selected){detail.innerHTML='';return;}
    const a=selected;
    detail.innerHTML='<details class="pl-fold pl-breakdown"><summary>Inspect '+esc(a.siteName)+' · '+esc(a.routeName)+' · '+display(a.areaM2)+' m²</summary>'+
      '<div class="pl-facts">'+[['Hub capital',shortCapital(a.hubCapex)+' CHF'],['Hub building',shortCapital(a.buildingCapex)+' CHF'],['Land',shortCapital(a.landCapex)+' CHF'],['Equipment',shortCapital(a.equipmentCapex)+' CHF'],['Plot required',display(a.plotM2)+' m²'],['Annual rent',shortCapital(a.annualRent)+' CHF'],['Tunnel shell & disposal',shortCapital(a.shellCapex)+' CHF'],['Tunnel fit-out allowance',shortCapital(a.fitoutCapex)+' CHF'],['Connections',shortCapital(a.connectionsCapex)+' CHF'],['Tunnel capital',shortCapital(a.tunnelCapex)+' CHF'],['Annual hub cost',shortCapital(a.annualHubCost)+' CHF'],['Annual tunnel cost',shortCapital(a.annualTunnelCost)+' CHF'],['Last mile',price(a.roadPerEup)+' CHF/EUP'],['Handling',price(a.handlingPerEup)+' CHF/EUP'],['Hub space & equipment',price(a.hubPerEup)+' CHF/EUP'],['Tunnel allocation',price(a.tunnelPerEup)+' CHF/EUP'],['Direct road alternative',price(a.directPerEup)+' CHF/EUP'],['Tunnel charge ceiling',price(a.ceiling)+' CHF/EUP'],['Mean lead time',display(a.leadMinutes)+' min'],['On time',price(a.onTimePct)+'%'],['Site access connector',Number(a.connectorKm).toFixed(2)+' km'],['Outside planning corridor',Number(a.outsideKm).toFixed(1)+' km']].map(([k,v])=>'<div><small>'+esc(k)+'</small><b>'+esc(v)+'</b></div>').join('')+'</div>'+
      '<p class="pl-hint">Annual hub costs use '+display(a.annualSiteEup)+' site EUP. Shared tunnel costs use '+display(plan.parameters.annualNetworkEup)+' network EUP per year. Site lead times and delivery costs are recomputed for each alignment.</p></details>'+
      (!a.feasible?'<p class="pl-reasons">Excluded · '+esc((a.reasons||[]).join(' · '))+'</p>':'');
  }
  function dirty(){
    revision++;clearTimeout(timer);results=null;chosenId=null;appliedId=null;pending=true;setStore();summary();overlay();msg('Inputs changed · recalculating…');
  }
  function changed(){dirty();editor();timer=setTimeout(runNow,340);}
  async function runNow(){
    if(!plan||!options.run||disposed)return;
    clearTimeout(timer);const request=++revision;pending=true;results=null;chosenId=null;summary();msg('Calculating comparable delivery days and infrastructure costs…');
    try{
      const data=await options.run(clone(plan));if(disposed||request!==revision)return;
      results=data;pending=false;chosenId=data.best?.id||data.alternatives?.[0]?.id||null;
      if(!editing&&data.best)siteId=data.best.siteId;
      summary();overlay();msg('Compared '+display(data.testedCount)+' combinations under the current assumptions.');
    }catch(e){
      if(disposed||request!==revision)return;pending=false;results=null;summary();msg('Comparison unavailable · '+(e?.message||e));
    }
  }
  function render(){editor();summary();overlay();}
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
    if(el===get('rank-filter')){filter=el.value;summary();return;}
    if(el===get('file')){
      try{const f=el.files?.[0];if(!f)return;if(f.size>300000)throw new Error('Plan file exceeds 300 kB.');plan=safeLoad(base,JSON.parse(await f.text()));siteId=plan.sites[0].id;mode='pan';changed();}
      catch(err){msg('Import failed · '+err.message);}finally{el.value='';}return;
    }
    if(!plan)return;
    const s=current(),k=el.dataset.k;
    if(el.dataset.route){const r=el.dataset.route;if(el.checked){if(!s.routes.includes(r))s.routes.push(r)}else s.routes=s.routes.filter(x=>x!==r);changed();return;}
    if(!k)return;
    if(k==='site-id'){siteId=el.value;mode='pan';chosenId=results?.alternatives?.find(a=>a.siteId===siteId)?.id;render();return;}
    try{
      if(k==='name'){const name=el.value.trim();if(!name)throw new Error('Enter a site name.');s.name=name;}
      else if(k==='areas'){const a=[...new Set(el.value.split(',').map(x=>Number(x.trim())))];if(a.length>14||a.some(v=>!Number.isFinite(v)||v<=0))throw new Error('Enter 1–14 positive areas in m².');s.areas=a.sort((a,b)=>a-b);}
      else if(k==='waypoints'){
        const v=el.value.trim().split(/\n|;/).filter(x=>x.trim()).map(x=>x.trim().replace(/[\[\]]/g,'').split(',').map(x=>Number(x.trim())));
        if(v.length>100||v.some(p=>p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>=85))throw new Error('Use longitude, latitude on each line.');s.customPath=v;if(v.length&&!s.routes.includes('custom'))s.routes.push('custom');}
      else if(k==='tenure'){s.tenure=el.value;}
      else{
        const v=el.valueAsNumber;if(!Number.isFinite(v)||!el.checkValidity())throw new Error('Enter a value within the indicated input range.');
        const target=el.dataset.scope==='global'?plan.parameters:k.startsWith('origin-')?plan.origin:s;
        const key=k.replace('origin-','');
        if((key==='lon'&&Math.abs(v)>180)||(key==='lat'&&Math.abs(v)>=85))throw new Error('Enter valid WGS84 coordinates.');target[key]=v;
      }
      changed();
    }catch(err){el.setCustomValidity(err.message);el.reportValidity();el.setCustomValidity('');msg(err.message);}
  });
  container.addEventListener('click',async e=>{
    const button=e.target.closest('button');if(!button)return;
    const a=button.dataset.a;
    if(button.dataset.alt){chosenId=button.dataset.alt;siteId=inspected()?.siteId||siteId;render();return;}
    if(a==='zoom-in'){map.zoomIn();return;}if(a==='zoom-out'){map.zoomOut();return;}if(a==='fit'){map.fit();return;}
    if(a==='edit'){editing=!editing;mode='pan';editor();overlay();return;}
    if(!plan)return;
    if(a==='run'){runNow();return;}
    if(a==='apply'){
      const selected=inspected();if(!selected?.feasible||pending)return;
      applyPending=true;summary();
      try{await options.applyWinner?.(clone(selected),clone(plan),results);appliedId=selected.id;msg('Applied '+selected.siteName+' · '+selected.routeName+' to the operational replay.');}
      catch(error){msg('Could not apply design · '+error.message);}finally{applyPending=false;summary();}return;
    }
    if(a==='pick-site'||a==='pick-origin'||a==='pick-waypoint'){
      const m=a==='pick-site'?'site':a==='pick-origin'?'origin':'waypoint';mode=mode===m?'pan':m;editor();
      if(mode!=='pan'){msg('Click the regional map to '+(m==='waypoint'?'append a waypoint.':m==='site'?'place the site.':'place the origin.'));get('map').scrollIntoView({block:'nearest',behavior:'smooth'});}return;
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
      const s=clone(current());s.id='site-'+crypto.randomUUID().slice(0,8);s.name='Additional site '+(plan.sites.length+1);s.customPath=[];plan.sites.push(s);siteId=s.id;mode='site';changed();msg('New site added · choose its map location.');return;
    }
    if(a==='remove-site'&&plan.sites.length>1){plan.sites=plan.sites.filter(s=>s.id!==siteId);siteId=plan.sites[0].id;mode='pan';changed();return;}
    if(a==='reset'){if(!window.confirm('Replace the saved network design with the original three sites and default costs?'))return;plan=clone(base);siteId=plan.sites[0].id;mode='pan';changed();return;}
    if(a==='import'){get('file').click();return;}
    if(a==='export-results'){
      if(!results?.alternatives?.length){msg('Run a comparison before exporting results.');return;}
      const fields=['siteName','lon','lat','routeName','km','outsideKm','areaM2','requiredAreaM2','plotM2','feasible','reasons','totalPerEup','directPerEup','ceiling','annualNetworkEup','annualSiteEup','tunnelCapex','hubCapex','shellCapex','fitoutCapex','connectionsCapex','buildingCapex','landCapex','equipmentCapex','annualRent','annualHubCost','annualTunnelCost','onTimePct','leadMinutes','connectorKm'];
      const csv=v=>'"'+String(Array.isArray(v)?v.join(' | '):v??'').replaceAll('"','""')+'"';
      const content=[fields,...results.alternatives.map(r=>fields.map(f=>r[f]))].map(row=>row.map(csv).join(',')).join('\r\n');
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
  return {setContext,refresh:runNow,getConfig:()=>plan?clone(plan):null,dispose(){disposed=true;clearTimeout(timer);map.dispose()}};
}
