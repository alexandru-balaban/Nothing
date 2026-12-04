import {createPlannerMap} from './planner-map.js';
import './decision-overview.css';

const cents=new Intl.NumberFormat('en-CH',{minimumFractionDigits:2,maximumFractionDigits:2});
const count=new Intl.NumberFormat('en-CH',{maximumFractionDigits:0});
const decimal=new Intl.NumberFormat('en-CH',{maximumFractionDigits:1});
const compact=new Intl.NumberFormat('en-CH',{notation:'compact',maximumFractionDigits:2});
const annualVolume=new Intl.NumberFormat('en-CH',{notation:'compact',compactDisplay:'long',maximumFractionDigits:2});
const currency=value=>'CHF '+cents.format(value);
const annualMoney=value=>'CHF '+compact.format(Math.abs(value));

export function createDecisionOverview(container,{onDesigns,onSelection,onTraffic,onPlace}) {
  container.innerHTML=`
    <div class="decision-location" data-part="location" hidden>
      <label for="decision-location">Hub location</label>
      <select id="decision-location"></select>
      <button type="button" class="decision-link" data-part="edit">Edit this location</button>
    </div>
    <p class="decision-exclusion" data-part="exclusion" role="status" hidden></p>
    <div class="decision-grid" data-part="content" hidden>
      <article class="decision-cost" aria-labelledby="decision-title">
        <p class="decision-label">Estimated annual operator result at this hub</p>
        <h2 id="decision-title" aria-live="polite"></h2>
        <p class="decision-difference" data-part="margin"></p>
        <dl class="decision-accounts">
          <div><dt>Annual revenue</dt><dd data-part="revenue"></dd></div>
          <div><dt>Annual cost</dt><dd data-part="cost"></dd></div>
        </dl>
        <div class="decision-rate">
          <label for="decision-price">Customer price per delivered pallet</label>
          <div class="decision-price-input"><span aria-hidden="true">CHF</span><input type="number" min="0" step="0.01" inputmode="decimal" id="decision-price" aria-label="Customer price in CHF per delivered pallet"></div>
          <div class="decision-price-help"><span data-part="pricing-basis"></span><button type="button" class="decision-link" data-part="use-road" hidden>Use truck price</button></div>
        </div>
        <p class="decision-note" data-part="reason"></p>
        <details class="decision-breakdown"><summary>Cost breakdown</summary>
          <dl><div><dt>Last-mile delivery</dt><dd data-part="last-mile"></dd></div>
          <div><dt>Handling</dt><dd data-part="handling"></dd></div>
          <div><dt>Hub space and equipment</dt><dd data-part="space"></dd></div>
          <div><dt>Allocated tunnel costs</dt><dd data-part="allocation"></dd></div></dl>
          <p data-part="volume"></p>
        </details>
      </article>
      <article class="decision-design" aria-labelledby="decision-site">
        <div class="decision-design-head"><div><p class="decision-label">Modeled tunnel alignment</p><h2 id="decision-site"></h2></div></div>
        <div class="decision-map" data-part="map">
          <div class="decision-map-tools"><button type="button" data-part="place" aria-pressed="false" aria-describedby="decision-pick-help">Place a hub on map</button><span id="decision-pick-help" data-part="pick-help" hidden>Click the new location. For coordinates, use Edit this location.</span></div>
          <a href="https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices" target="_blank" rel="noreferrer">© swisstopo</a></div>
        <dl class="decision-specs"><div><dt>Tunnel length</dt><dd data-part="distance"></dd></div>
        <div><dt>Hub floor area</dt><dd data-part="area"></dd></div><div><dt>Initial investment</dt><dd data-part="capital"></dd></div></dl>
      </article>
    </div>
    <article class="decision-message" data-part="message" aria-live="polite"><h2 data-part="state-title"></h2><p data-part="state-description"></p><button type="button" class="decision-action" data-part="review" hidden>Review designs</button></article>
    <article class="decision-impact" data-part="traffic" hidden aria-labelledby="decision-traffic-title">
      <div class="decision-impact-head"><div><p class="decision-label">Grocery deliveries per modeled day</p><h2 id="decision-traffic-title">Change in road traffic</h2></div><button type="button" class="decision-action" data-part="compare">See traffic comparison</button></div>
      <p class="decision-traffic-status" data-part="traffic-status"></p>
      <div data-part="traffic-data" hidden>
        <dl class="decision-traffic-grid">
          <div><dt>Motor travel, full route</dt><dd data-part="motor-delta"></dd><p data-part="motor-pair"></p></div>
          <div><dt>Motor travel inside Zürich</dt><dd data-part="city-delta"></dd><p data-part="city-pair"></p></div>
          <div><dt>Freight time lost to congestion</dt><dd data-part="delay-delta"></dd><p data-part="delay-pair"></p></div>
        </dl>
        <p class="decision-trips" data-part="trips"></p>
      </div>
    </article>`;
  const part=key=>container.querySelector('[data-part="'+key+'"]');
  const title=container.querySelector('#decision-title');
  const selector=container.querySelector('#decision-location');
  const input=container.querySelector('#decision-price');
  let ranking=null,row=null,selectedSite=null,selectedDesign=null,map,picking=false;
  let priceOverride=null,priceValid=true;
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
  function renderMap(site) {
    const host=part('map');
    if(!map)map=createPlannerMap(host,pickLocation);
    map.update({origin:site.origin,sites:[{id:site.siteId,name:site.siteName,lon:site.lon,lat:site.lat}],siteId:site.siteId,paths:[{path:site.path,selected:true}]});
    const canvas=host.querySelector('canvas');
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label','Modeled '+site.km.toFixed(1)+' km tunnel from the consolidation origin to '+site.siteName+'.');
  }
  function showMessage(heading,description,action=false) {
    part('exclusion').hidden=true;part('content').hidden=true;part('traffic').hidden=true;
    part('message').hidden=false;
    part('state-title').textContent=heading;
    part('state-description').textContent=description;
    part('review').hidden=!action;
  }
  function renderEconomics() {
    const price=priceOverride??Math.round(row.directPerEup*100)/100;
    part('pricing-basis').textContent=priceOverride===null&&priceValid?'Matched to direct-truck cost, rounded to cents.':'Direct trucking costs '+currency(row.directPerEup)+' per pallet.';
    part('use-road').hidden=priceOverride===null&&priceValid;
    input.setAttribute('aria-invalid',String(!priceValid));
    const fullCost=row.totalPerEup;
    const annualCost=row.annualSiteEup*fullCost;
    const annualRevenue=row.annualSiteEup*price;
    const profit=annualRevenue-annualCost;
    part('cost').textContent=annualMoney(annualCost);
    part('cost').title=currency(annualCost)+' per year including allocated capital recovery';
    part('reason').textContent='At '+count.format(row.annualSiteEup)+' pallets per year, this hub needs '+currency(fullCost)+' per pallet to break even. The tunnel contributes '+currency(row.tunnelPerEup)+' per pallet at an assumed network volume of '+annualVolume.format(row.annualNetworkEup)+' pallets per year.';
    if(!priceValid){
      title.textContent='Enter a valid customer price';part('margin').textContent='Use a price of CHF 0 or more to estimate revenue.';
      part('revenue').textContent='—';part('revenue').removeAttribute('title');return;
    }
    title.textContent=Math.abs(profit)<.5?'Break-even':annualMoney(profit)+' '+(profit<0?'loss':'profit');
    const difference=price-fullCost;
    part('margin').textContent=Math.abs(profit)<.5?'Annual revenue covers the modeled costs.':
      'The customer price is '+currency(Math.abs(difference))+' per pallet '+(difference<0?'below':'above')+' the full delivery cost.';
    part('revenue').textContent=annualMoney(annualRevenue);
    part('revenue').title=currency(annualRevenue)+' per year';
  }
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
    part('message').hidden=true;part('content').hidden=false;part('traffic').hidden=false;
    container.querySelector('#decision-site').textContent=row.siteName;
    part('distance').textContent=row.km.toFixed(1)+' km';
    part('area').textContent=count.format(row.areaM2)+' m²';
    part('capital').textContent=annualMoney(row.totalCapex);
    part('capital').title=currency(row.totalCapex)+' for the tunnel and hub';
    input.value=(priceOverride??row.directPerEup).toFixed(2);priceValid=true;
    part('last-mile').textContent=currency(row.roadPerEup);
    part('handling').textContent=currency(row.handlingPerEup);
    part('space').textContent=currency(row.hubPerEup);
    part('allocation').textContent=currency(row.tunnelPerEup);
    part('volume').textContent='Costs per delivered pallet include annualized capital and operations. Shared tunnel costs assume '+annualVolume.format(row.annualNetworkEup)+' pallets per year across the network.';
    renderEconomics();renderMap(row);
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
    function setChange(prefix,before,after,unit,fmt){
      const saved=before-after;
      const precision=unit==='km'?1:.1;
      const amount=saved!==0&&Math.abs(saved)<precision?'<'+precision:fmt.format(Math.abs(saved));
      part(prefix+'-delta').textContent=amount==='0'?'No change':amount+' '+unit+' '+(saved>0?'less':'more');
      part(prefix+'-pair').textContent=fmt.format(before)+' '+unit+' direct · '+fmt.format(after)+' '+unit+' with tunnel';
    }
    setChange('motor',direct.motorKm,tunnel.motorKm,'km',count);
    setChange('city',direct.cityMotorKm,tunnel.cityMotorKm,'km',count);
    setChange('delay',direct.congestionMinutes/60,tunnel.congestionMinutes/60,'h',decimal);
    const tours=(n,vehicle)=>count.format(n)+' '+vehicle+(n===1?' tour':' tours');
    part('trips').textContent=tours(direct.truckTours,'direct truck')+(direct.truckTours===1?' is replaced by ':' are replaced by ')+tours(tunnel.truckTours,'local truck')+', '+tours(tunnel.vanTours,'van')+' and '+tours(tunnel.bikeTours,'cargo-bike')+'.';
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
  update(null);
  return {
    update,updateSelection,updateImpact,preferSite,
    getPricing:()=>row&&row.replayable!==false&&priceValid?{price:priceOverride??Math.round(row.directPerEup*100)/100,override:priceOverride!==null}:null,
  };
}
