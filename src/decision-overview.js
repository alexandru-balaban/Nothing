import {createPlannerMap} from './planner-map.js';
import './decision-overview.css';
import {setVolume} from './volume.js';

const cents=new Intl.NumberFormat('en-CH',{minimumFractionDigits:2,maximumFractionDigits:2});
const count=new Intl.NumberFormat('en-CH',{maximumFractionDigits:0});
const decimal=new Intl.NumberFormat('en-CH',{maximumFractionDigits:1});
const compact=new Intl.NumberFormat('en-CH',{notation:'compact',maximumFractionDigits:2});
const annualVolume=new Intl.NumberFormat('en-CH',{notation:'compact',compactDisplay:'long',maximumFractionDigits:2});
const currency=value=>'CHF '+cents.format(value);
const annualMoney=value=>'CHF '+compact.format(Math.abs(value));

const DAY_MIN=500,DAY_MAX=60000;
const dayFromSlider=v=>DAY_MIN*Math.pow(DAY_MAX/DAY_MIN,v/1000);
const sliderFromDay=d=>Math.round(1000*Math.log(d/DAY_MIN)/Math.log(DAY_MAX/DAY_MIN));
const days=r=>r.operatingDays||300;
function tunnelFixed(r){const v=r.tunnelVariablePerEup??0;return Math.max(0,r.annualTunnelCost-r.annualNetworkEup*v);}
function tunnelAt(r,perDay){const v=r.tunnelVariablePerEup??0;return tunnelFixed(r)/(perDay*days(r))+v;}
// Return flow (hypothesis): share of inbound pallets that go back out as clean cardboard/PET in otherwise empty containers.
// Saved: the truck run out of the city (CST data-pack rates, 18 t diesel, ~50 km each way, 16 pallets) minus two extra handling moves.
export const RETURN_FLOW={share:.4,roadPerPallet:25.63,handling:14};
export const returnCredit=()=>RETURN_FLOW.share*Math.max(0,RETURN_FLOW.roadPerPallet-RETURN_FLOW.handling);
// Return flow (PET & cardboard back through the tunnel) is part of our proposition, always on.
let returnsOn=true;
export function atVolume(r,perDay){
  if(!r||!perDay)return r;
  const t=tunnelAt(r,perDay),credit=returnsOn?returnCredit():0;
  const n=perDay*days(r),fixed=tunnelFixed(r),v=r.tunnelVariablePerEup??0;
  return {...r,tunnelPerEup:t,totalPerEup:r.totalPerEup-r.tunnelPerEup+t-credit,returnCredit:credit,annualNetworkEup:n,annualTunnelCost:fixed+n*v};
}
function breakEvenDay(r){
  const v=r.tunnelVariablePerEup??0,room=r.directPerEup-(r.totalPerEup-r.tunnelPerEup)-v;
  return room>0?tunnelFixed(r)/room/days(r):null;
}
const tone=r=>r.feasible===false?'off':r.totalPerEup<=r.directPerEup?'ok':r.totalPerEup<=r.directPerEup*1.25?'near':'bad';
const toneColor={ok:'#36D399',near:'#f0b429',bad:'#ff6b57',off:'#7c8aa0'};

export function createDecisionOverview(container,{onDesigns,onSelection,onTraffic,onPlace}) {
  container.innerHTML=`
    <div class="decision-location" data-part="location" hidden>
      <label for="decision-location">Hub location</label>
      <select id="decision-location"></select>
      <button type="button" class="decision-link" data-part="edit">Edit</button>
    </div>
    <p class="decision-exclusion" data-part="exclusion" role="status" hidden></p>
    <div class="decision-top" data-part="content" hidden>
      <article class="decision-design" aria-labelledby="decision-site">
        <div class="decision-design-head">
          <div><p class="decision-label">Where a hub beats the truck · click a site</p><h2 id="decision-site"></h2></div>
          <div class="decision-legend" aria-hidden="true"><span><i class="ok"></i>Beats truck</span><span><i class="near"></i>Within 25%</span><span><i class="bad"></i>Loses</span></div>
        </div>
        <div class="decision-map" data-part="map">
          <div class="decision-map-tools"><button type="button" data-part="place" aria-pressed="false" aria-describedby="decision-pick-help">Place a hub on map</button><span id="decision-pick-help" data-part="pick-help" hidden>Click the new location. For coordinates, use Edit this location.</span></div>
          <aside class="decision-inspect" data-part="inspect" hidden aria-live="polite"></aside>
          <a href="https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices" target="_blank" rel="noreferrer">© swisstopo</a></div>
        <dl class="decision-specs"><div><dt>Tunnel length</dt><dd data-part="distance"></dd></div>
        <div><dt>Hub floor area</dt><dd data-part="area"></dd></div><div><dt>Initial investment</dt><dd data-part="capital"></dd></div></dl>
      </article>
      <article class="decision-volume" aria-labelledby="decision-volume-title">
        <p class="decision-label" id="decision-volume-title">Tunnel usage</p>
        <div class="decision-volume-value"><strong data-part="vol"></strong><span>pallets / day<br>through the tunnel</span></div>
        <input type="range" class="decision-slider" data-part="slider" min="0" max="1000" step="1" aria-labelledby="decision-volume-title">
        <p class="decision-capacity" data-part="capacity"></p>
        <div class="decision-prices">
          <div><small>With tunnel</small><b data-part="p-hub"></b><em>CHF / pallet</em></div>
          <div><small>Direct truck</small><b data-part="p-road"></b><em>CHF / pallet</em></div>
        </div>
        <p class="decision-verdict" data-part="verdict"></p>
        <svg class="decision-curve" data-part="curve" viewBox="0 0 420 170" role="img" aria-label="Cost per pallet against tunnel usage"></svg>
        <p class="decision-volume-note" data-part="be"></p>
      </article>
    </div>
    <div class="decision-grid" data-part="content2" hidden>
      <article class="decision-cost" aria-labelledby="decision-title">
        <p class="decision-label" data-part="result-label">Yearly result</p>
        <h2 id="decision-title" aria-live="polite"></h2>
        <dl class="decision-accounts">
          <div><dt>Revenue</dt><dd data-part="revenue"></dd></div>
          <div><dt>Cost</dt><dd data-part="cost"></dd></div>
        </dl>
        <div class="decision-rate">
          <label for="decision-price">Price per pallet</label>
          <div class="decision-price-input"><span aria-hidden="true">CHF</span><input type="number" min="0" step="0.01" inputmode="decimal" id="decision-price" aria-label="Customer price in CHF per delivered pallet"></div>
          <button type="button" class="decision-link" data-part="use-road" hidden>Use truck price</button>
        </div>
        <details class="decision-breakdown"><summary>Cost breakdown</summary>
          <dl><div><dt>Last-mile delivery</dt><dd data-part="last-mile"></dd></div>
          <div><dt>Handling</dt><dd data-part="handling"></dd></div>
          <div><dt>Hub space and equipment</dt><dd data-part="space"></dd></div>
          <div><dt>Allocated tunnel costs</dt><dd data-part="allocation"></dd></div></dl>
          <p data-part="volume"></p>
          <p class="decision-note" data-part="reason"></p><p class="decision-note" data-part="margin"></p><p class="decision-note" data-part="pricing-basis"></p>
        </details>
      </article>
      <article class="decision-impact" data-part="traffic" hidden aria-labelledby="decision-traffic-title">
        <div class="decision-impact-head"><div><p class="decision-label">Road traffic · one day of grocery deliveries</p><h2 id="decision-traffic-title" data-part="traffic-headline">Road traffic</h2></div><button type="button" class="decision-action" data-part="compare">Compare</button></div>
        <p class="decision-traffic-status" data-part="traffic-status"></p>
        <div data-part="traffic-data" hidden>
          <div class="tbars-legend"><span><i class="truck"></i>Trucks today</span><span><i class="tunnel"></i>With our tunnel</span></div>
          <div class="tbars" data-part="tbars"></div>
          <p class="decision-trips" data-part="trips"></p>
        </div>
      </article>
    </div>
    <article class="decision-message" data-part="message" aria-live="polite"><h2 data-part="state-title"></h2><p data-part="state-description"></p><button type="button" class="decision-action" data-part="review" hidden>Review hubs</button></article>`;
  const slot=document.createElement('div');slot.className='decision-location-slot';slot.dataset.workspace='overview';
  const part=key=>container.querySelector('[data-part="'+key+'"]')||slot.querySelector('[data-part="'+key+'"]');
  const headerActions=document.querySelector('.page-intro .actions');
  if(headerActions){document.querySelector('.decision-location-slot')?.remove();slot.append(part('location'));headerActions.prepend(slot);}
  const title=container.querySelector('#decision-title');
  const selector=part('location').querySelector('#decision-location');
  const input=container.querySelector('#decision-price');
  let ranking=null,row=null,selectedSite=null,selectedDesign=null,map,picking=false;
  let priceOverride=null,priceValid=true,perDay=null,inspected=null;
  function cancelOnEscape(event){
    if(event.key==='Escape'&&picking){
      setPicking(false);
      if(part('map').getClientRects().length){part('place').focus();event.preventDefault();}
    }
  }
  function setPicking(value) {
    picking=value;
    if(value)document.addEventListener('keydown',cancelOnEscape);
    else document.removeEventListener('keydown',cancelOnEscape);
    part('map').classList.toggle('decision-picking',value);
    part('place').textContent=value?'Cancel placement':'Place a hub on map';
    part('place').setAttribute('aria-pressed',String(value));
    part('pick-help').hidden=!value;
  }
  function pickLocation(point) {
    if(!picking)return;
    setPicking(false);
    onPlace?.(point);
  }
  part('place').onclick=()=>setPicking(!picking);
  function siteRows(){
    const best=new Map();
    for(const a of ranking?.alternatives||[]){
      const cur=best.get(a.siteId);
      if(!cur||(a.feasible&&!cur.feasible)||(a.feasible===cur.feasible&&a.totalPerEup<cur.totalPerEup))best.set(a.siteId,a);
    }
    if(row)best.set(row.siteId,row);
    return [...best.values()].map(r=>atVolume(r,perDay));
  }
  function renderMap(site) {
    const host=part('map');
    if(!map)map=createPlannerMap(host,pickLocation,id=>inspect(id));
    const rows=siteRows();
    const insp=rows.find(r=>r.siteId===inspected);
    map.update({origin:site.origin,
      sites:rows.map(r=>({id:r.siteId,name:r.siteName,lon:r.lon,lat:r.lat,color:toneColor[tone(r)],inspected:r.siteId===inspected})),
      siteId:site.siteId,
      paths:[...(insp&&insp.siteId!==site.siteId?[{path:insp.path,selected:false}]:[]),{path:site.path,selected:true}]});
    const canvas=host.querySelector('canvas');
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label','Modeled '+site.km.toFixed(1)+' km tunnel from the consolidation origin to '+site.siteName+'. Hub sites are coloured by cost per pallet against the direct truck.');
  }
  function tips(r){
    const parts=[['tunnel',r.tunnelPerEup],['last mile',r.roadPerEup],['hub space',r.hubPerEup],['handling',r.handlingPerEup]].sort((a,b)=>b[1]-a[1]);
    const be=breakEvenDay(r);
    const say={
      'tunnel':v=>be?'Tunnel share is '+currency(v)+'. Fill it: at '+count.format(be)+' pallets/day it beats the truck.':'Tunnel share is '+currency(v)+', but even a free tunnel loses here. Cut last-mile and hub costs first.',
      'last mile':v=>'Last mile is '+currency(v)+'. Bundle more shippers per stop or move small drops to cargo bikes.',
      'hub space':v=>'Hub space is '+currency(v)+'. Try a smaller floor area or a rented site.',
      'handling':v=>'Handling is '+currency(v)+'. Remove a transfer, e.g. roll containers straight into vans.'
    };
    return parts.slice(0,2).map(([k,v])=>say[k](v));
  }
  function inspect(siteId){
    inspected=siteId;
    const box=part('inspect');
    const r=siteRows().find(x=>x.siteId===siteId);
    if(!r){box.hidden=true;inspected=null;if(row)renderMap(row);return;}
    const t=tone(r),gap=r.directPerEup-r.totalPerEup,be=breakEvenDay(r);
    const seg=[['Last mile',r.roadPerEup,'#5b8c72'],['Handling',r.handlingPerEup,'#94b29f'],['Hub',r.hubPerEup,'#c6a86a'],['Tunnel',r.tunnelPerEup,'#6b4fc9']];
    const max=Math.max(r.totalPerEup,r.directPerEup)*1.05;
    box.innerHTML=`<button type="button" class="decision-inspect-close" aria-label="Close">×</button>
      <p class="decision-label">${r.siteId===row?.siteId?'Selected hub':'Hub site'}</p><h3>${r.siteName}</h3>
      <span class="decision-chip ${t}">${t==='off'?'Excluded':gap>=0?'Beats truck by '+currency(gap):currency(-gap)+' more than truck'}</span>
      <div class="decision-inspect-actions">${r.siteId!==row?.siteId?'<button type="button" class="decision-action" data-act="use">Use this hub</button>':''}<button type="button" class="decision-ghost" data-act="edit">Edit design</button>${r.siteId===row?.siteId?'<button type="button" class="decision-ghost" data-act="replay">Replay deliveries</button>':''}</div>
      <div class="decision-bar" role="img" aria-label="Cost per pallet breakdown">${seg.map(([n,v,c])=>`<i style="width:${v/max*100}%;background:${c}" title="${n} ${currency(v)}"></i>`).join('')}<b style="left:${r.directPerEup/max*100}%" title="Direct truck ${currency(r.directPerEup)}"></b></div>
      <ul class="decision-bar-key">${seg.map(([n,v,c])=>`<li><i style="background:${c}"></i>${n}<span>${cents.format(v)}</span></li>`).join('')}<li><i class="truck"></i>Truck<span>${cents.format(r.directPerEup)}</span></li></ul>
      <p class="decision-inspect-be">${be?'Break-even at <b>'+count.format(be)+'</b> pallets/day through the tunnel.':'No tunnel volume makes this site beat the truck.'}${r.feasible===false?' Excluded: '+r.reasons.join('. ')+'.':''}</p>
      <details class="decision-tips-fold"><summary>How to improve</summary><ul class="decision-tips">${tips(r).map(x=>'<li>'+x+'</li>').join('')}</ul></details>
`;
    box.hidden=false;
    box.querySelector('.decision-inspect-close').onclick=()=>{box.hidden=true;inspected=null;renderMap(row);};
    box.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>{
      const act=b.dataset.act;
      if(act==='use'){box.hidden=true;inspected=null;selector.value=siteId;selector.onchange();}
      else if(act==='edit'){const raw=ranking.alternatives.find(a=>a.id===r.id);onDesigns?.(raw||row);}
      else if(act==='replay'&&row)onTraffic?.(row);
    });
    renderMap(row);
  }
  function renderVolume(){
    if(!row)return;
    const r=atVolume(row,perDay);
    part('vol').textContent=count.format(perDay);
    const sl=part('slider');sl.value=sliderFromDay(perDay);sl.style.setProperty('--p',(sl.value/10)+'%');
    const lineDay=row.annualLineCapacity?row.annualLineCapacity/days(row):null;
    part('capacity').textContent=lineDay?decimal.format(perDay/lineDay*100)+'% of line capacity':decimal.format(perDay/60000*100)+'% of system capacity';
    part('p-hub').textContent=cents.format(r.totalPerEup);
    part('p-road').textContent=cents.format(r.directPerEup);
    if(part('returns-label'))part('returns-label').title=returnsOn?'(−'+currency(r.returnCredit)+' per pallet · '+count.format(Math.round(row.dailyEup*RETURN_FLOW.share))+' return pallets/day, ~'+count.format(Math.round(row.dailyEup*RETURN_FLOW.share/16))+' truck trips out of the city saved · hypothesis)':'(hypothesis, off)';
    const gap=r.directPerEup-r.totalPerEup,v=part('verdict');
    v.className='decision-verdict vgap '+(gap>=0?'ok':'bad');
    part('p-hub').style.color=gap>=0?'#36D399':'#ff6b57';
    // One track scaled to the higher price: green = tunnel chain, marker = truck, shaded = the gap.
    const top=Math.max(r.totalPerEup,r.directPerEup),pt=r.totalPerEup/top*100,pd=r.directPerEup/top*100,pct=Math.round(Math.abs(gap)/r.directPerEup*100);
    v.innerHTML='<div class="vgap-head"><b>'+(gap>=0?'−':'+')+cents.format(Math.abs(gap))+'</b><span>CHF / pallet '+(gap>=0?'cheaper':'dearer')+' than the truck · '+pct+'%</span></div>'+
      '<div class="vgap-track"><i class="vgap-fill" style="width:'+Math.min(pt,pd).toFixed(1)+'%"></i>'+
      '<i class="vgap-diff" style="left:'+Math.min(pt,pd).toFixed(1)+'%;width:'+Math.abs(pd-pt).toFixed(1)+'%"></i>'+
      '<i class="vgap-truck" style="left:'+pd.toFixed(1)+'%"></i></div>'+
      '<div class="vgap-scale"><span>0</span><span style="left:'+pd.toFixed(1)+'%">Truck '+cents.format(r.directPerEup)+'</span></div>';
    const be=breakEvenDay(atVolume(row,perDay));
    part('be').textContent=be?'Break-even at '+count.format(be)+' pallets/day'+(lineDay?' ('+decimal.format(be/lineDay*100)+'% of line capacity)':'')+'. Above that, the tunnel may cost up to '+currency(r.directPerEup-(r.totalPerEup-r.tunnelPerEup))+' per pallet in total.':'At this site no tunnel volume beats the truck: the hub, handling and last mile alone cost more than direct delivery.';
    // curve
    const W=420,H=170,m={l:34,r:8,t:10,b:24},xs=d=>m.l+Math.log(d/DAY_MIN)/Math.log(DAY_MAX/DAY_MIN)*(W-m.l-m.r);
    const pts=[];for(let i=0;i<=60;i++){const d=DAY_MIN*Math.pow(DAY_MAX/DAY_MIN,i/60);pts.push([d,atVolume(row,d).totalPerEup]);}
    const yMax=Math.ceil(Math.min(Math.max(row.directPerEup*3,60),Math.max(...pts.map(p=>p[1])))/20)*20;
    const ys=y=>m.t+(1-Math.min(yMax,y)/yMax)*(H-m.t-m.b);
    let g='';
    for(let y=0;y<=yMax;y+=yMax>100?40:20)g+=`<line x1="${m.l}" x2="${W-m.r}" y1="${ys(y)}" y2="${ys(y)}" class="grid"/><text x="${m.l-5}" y="${ys(y)+3}" text-anchor="end">${y}</text>`;
    [500,2000,6000,20000,60000].forEach(d=>g+=`<text x="${xs(d)}" y="${H-8}" text-anchor="middle">${d>=1000?d/1000+'k':d}</text>`);
    g+=`<polygon class="gain" points="${pts.map(([d,c])=>xs(d)+','+ys(Math.min(c,row.directPerEup))).join(' ')} ${[...pts].reverse().map(([d])=>xs(d)+','+ys(row.directPerEup)).join(' ')}"/>`;
    g+=`<line class="truck" x1="${m.l}" x2="${W-m.r}" y1="${ys(row.directPerEup)}" y2="${ys(row.directPerEup)}"/>`;
    g+=`<polyline class="hub" points="${pts.map(([d,c])=>xs(d)+','+ys(c)).join(' ')}"/>`;
    if(be&&be>=DAY_MIN&&be<=DAY_MAX)g+=`<line class="be" x1="${xs(be)}" x2="${xs(be)}" y1="${m.t}" y2="${H-m.b}"/>`;
    g+=`<line class="now" x1="${xs(perDay)}" x2="${xs(perDay)}" y1="${m.t}" y2="${H-m.b}"/><circle cx="${xs(perDay)}" cy="${ys(r.totalPerEup)}" r="4.5"/>`;
    part('curve').innerHTML=g;
  }
  function showMessage(heading,description,action=false) {
    part('exclusion').hidden=true;part('content').hidden=true;part('content2').hidden=true;part('traffic').hidden=true;
    part('message').hidden=false;
    part('state-title').textContent=heading;
    part('state-description').textContent=description;
    part('review').hidden=!action;
  }
  function renderEconomics() {
    const row=atVolume(rowBase(),perDay);
    const price=priceOverride??Math.round(row.directPerEup*100)/100;
    part('pricing-basis').textContent=priceOverride===null&&priceValid?'Matched to direct-truck cost, rounded to cents.':'Direct trucking costs '+currency(row.directPerEup)+' per pallet.';
    part('use-road').hidden=priceOverride===null&&priceValid;
    input.setAttribute('aria-invalid',String(!priceValid));
    const fullCost=row.totalPerEup;
    const annualCost=row.annualSiteEup*fullCost;
    const annualRevenue=row.annualSiteEup*price;
    const profit=annualRevenue-annualCost;
    part('allocation').textContent=currency(row.tunnelPerEup);
    part('cost').textContent=annualMoney(annualCost);
    part('cost').title=currency(annualCost)+' per year including allocated capital recovery';
    part('result-label').textContent='Yearly result at '+count.format(perDay)+' pallets / day';
    part('reason').textContent='At '+count.format(row.annualSiteEup)+' pallets per year, this hub needs '+currency(fullCost)+' per pallet to break even. The tunnel contributes '+currency(row.tunnelPerEup)+' per pallet at an assumed network volume of '+annualVolume.format(row.annualNetworkEup)+' pallets per year.';
    if(!priceValid){
      title.textContent='Enter a valid customer price';part('margin').textContent='Use a price of CHF 0 or more to estimate revenue.';
      part('revenue').textContent='—';part('revenue').removeAttribute('title');return;
    }
    title.textContent=Math.abs(profit)<.5?'Break-even':annualMoney(profit)+' '+(profit<0?'loss':'profit');
    title.classList.toggle('loss',profit<-.5);
    const difference=price-fullCost;
    part('margin').textContent=Math.abs(profit)<.5?'Annual revenue covers the modeled costs.':
      'The customer price is '+currency(Math.abs(difference))+' per pallet '+(difference<0?'below':'above')+' the full delivery cost.';
    part('revenue').textContent=annualMoney(annualRevenue);
    part('revenue').title=currency(annualRevenue)+' per year';
  }
  function rowBase(){return row;}
  function renderRow() {
    setPicking(false);
    if(!row){
      showMessage('No designs are available','Add a site or enable a tunnel alignment to run a comparison.',true);onSelection?.(null,'unavailable');return;
    }
    selector.value=row.siteId;
    if(row.replayable===false){
      const reason=row.reasons?.length?row.reasons.join('. ')+'.':'Review the site and service requirements.';
      showMessage('This design is excluded',reason+' Choose another location or edit this design.',true);
      onSelection?.(null,'unavailable');return;
    }
    part('exclusion').hidden=row.feasible;
    part('exclusion').textContent=row.feasible?'':'Exploratory estimate · '+row.reasons.join('. ')+'. This design is excluded from the recommendation.';
    part('message').hidden=true;part('content').hidden=false;part('content2').hidden=false;part('traffic').hidden=false;
    if(perDay===null){perDay=Math.round(row.annualNetworkEup/days(row));setVolume({perDay});}
    container.querySelector('#decision-site').textContent=row.siteName;
    part('distance').textContent=row.km.toFixed(1)+' km';
    part('area').textContent=count.format(row.areaM2)+' m²';
    part('capital').textContent=annualMoney(row.totalCapex);
    part('capital').title=currency(row.totalCapex)+' for the tunnel and hub';
    input.value=(priceOverride??row.directPerEup).toFixed(2);priceValid=true;
    part('last-mile').textContent=currency(row.roadPerEup);
    part('handling').textContent=currency(row.handlingPerEup);
    part('space').textContent=currency(row.hubPerEup);
    part('volume').textContent='Costs per delivered pallet include annualized capital and operations. Shared tunnel costs assume '+annualVolume.format(row.annualNetworkEup)+' pallets per year across the network.';
    renderEconomics();renderVolume();if(inspected)inspect(inspected);else renderMap(row);
    updateImpact(row.id,null,'pending');onSelection?.(row);
  }
  function update(next,status='pending',message='',inspectedId=null) {
    ranking=next;setPicking(false);
    if(!ranking){
      row=null;part('location').hidden=true;
      if(status==='error'||status==='failed')showMessage('The comparison is unavailable',message||'Review the design inputs and run the comparison again.',true);
      else showMessage('Evaluating hub locations…','Calculating delivery costs and checking site constraints.');
      onSelection?.(null,status==='error'||status==='failed'?'error':'pending');return;
    }
    if(inspectedId)selectedDesign=inspectedId;
    const options=new Map();
    for(const alt of ranking.alternatives)if(!options.has(alt.siteId))options.set(alt.siteId,alt.siteName);
    selector.replaceChildren(...Array.from(options,([id,name])=>new Option(name,id)));
    part('location').hidden=!options.size;
    const previousSite=ranking.alternatives.filter(candidate=>candidate.siteId===selectedSite);
    row=ranking.alternatives.find(candidate=>candidate.id===selectedDesign)
      ||previousSite.find(candidate=>candidate.feasible)||previousSite[0]||ranking.best||ranking.alternatives[0]||null;
    renderRow();
  }
  function preferSite(siteId){
    selectedSite=siteId;
    selectedDesign=null;
  }
  function updateSelection(rowId){
    selectedDesign=rowId??null;
    const match=ranking?.alternatives.find(candidate=>candidate.id===rowId);
    if(!match)return false;
    selectedSite=match.siteId;
    if(row!==match){row=match;renderRow();}
    return true;
  }
  function updateImpact(rowId,impact,status='ready',message=''){
    if(!row||row.replayable===false||row.id!==rowId)return;
    const ready=!!impact?.direct&&!!impact?.tunnel&&status!=='error';
    part('traffic-data').hidden=!ready;
    part('traffic-status').hidden=ready;
    part('compare').disabled=!ready;
    if(!ready){
      part('traffic-status').textContent=status==='error'?(message||'Could not calculate the traffic comparison for this design.'):'Routing the same deliveries by direct truck and through this hub…';return;
    }
    const {direct,tunnel}=impact;
    const rows=[
      ['Km driven, all roads',direct.motorKm,tunnel.motorKm,'km',count],
      ['Km driven inside Zürich',direct.cityMotorKm,tunnel.cityMotorKm,'km',count],
      ['Hours stuck in traffic',direct.congestionMinutes/60,tunnel.congestionMinutes/60,'h',decimal],
    ];
    part('tbars').innerHTML=rows.map(([label,before,after,unit,fmt])=>{
      const max=Math.max(before,after,1e-9),pct=after/(before||1e-9)*100-100;
      const better=after<before,change=Math.abs(pct)<.5?'same':(pct>0?'+':'−')+Math.round(Math.abs(pct))+'%';
      return '<div class="tbar"><div class="tbar-head"><span>'+label+'</span><b class="'+(better?'good':after>before?'bad':'')+'">'+change+'</b></div>'+
        '<div class="tbar-row"><i class="truck" style="width:'+(before/max*100).toFixed(1)+'%"></i><em>'+fmt.format(before)+' '+unit+'</em></div>'+
        '<div class="tbar-row"><i class="tunnel" style="width:'+(after/max*100).toFixed(1)+'%"></i><em>'+fmt.format(after)+' '+unit+'</em></div></div>';
    }).join('');
    const saved=direct.motorKm-tunnel.motorKm;
    part('traffic-headline').textContent=saved>0?count.format(saved)+' km less driving a day':count.format(-saved)+' km more driving a day';
    part('trips').innerHTML='<b>'+count.format(direct.truckTours)+' trucks</b> → <b>'+count.format(tunnel.truckTours)+' trucks</b> · '+count.format(tunnel.vanTours)+' vans · '+count.format(tunnel.bikeTours)+' cargo bikes';
  }
  selector.onchange=()=>{
    selectedDesign=null;selectedSite=selector.value;
    const siteRows=ranking.alternatives.filter(a=>a.siteId===selectedSite);
    row=siteRows.find(a=>a.feasible)||siteRows[0];renderRow();
  };
  input.oninput=()=>{
    const v=input.valueAsNumber;
    priceValid=input.value!==''&&input.validity.valid&&Number.isFinite(v)&&v>=0;
    if(priceValid)priceOverride=v;
    renderEconomics();
  };
  part('use-road').onclick=()=>{priceOverride=null;priceValid=true;input.value=row.directPerEup.toFixed(2);renderEconomics();};
  part('edit').onclick=()=>{setPicking(false);onDesigns?.(row);};
  part('review').onclick=()=>onDesigns?.(row);
  part('compare').onclick=()=>{if(row&&row.replayable!==false)onTraffic?.(row);};
  part('slider').oninput=e=>{perDay=Math.round(dayFromSlider(+e.target.value)/50)*50;setVolume({perDay});renderVolume();renderEconomics();if(inspected)inspect(inspected);else renderMap(row);};
  update(null);
  return {
    update,updateSelection,updateImpact,preferSite,
    getPricing:()=>row&&row.replayable!==false&&priceValid?{price:priceOverride??Math.round(row.directPerEup*100)/100,override:priceOverride!==null}:null,
  };
}
