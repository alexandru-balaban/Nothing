import './style.css';
import './workspace.css';
import './stage.css';
import {createWorkspace} from './workspace.js';
import {createDecisionOverview} from './decision-overview.js';
import {mountReplayControls,mountReplayInspector} from './replay-controls.js';
import {createEstimatorUI} from './estimator.js';
import {refreshIcons} from './icons.js';
import {renderChart} from './chart.js';
import {mountOperatingSettings} from './operating-settings.js';
import {createTrainList, timingLabel} from './train-list.js';
import {trafficAt} from './traffic.js';

const $=s=>document.querySelector(s);
const $$=s=>[...document.querySelectorAll(s)];
const defaults={demand:100,traffic:1,wage:1,bikeShare:25,seed:42,hubId:'auto',tariff:3,chain:'all',eligibleShare:15,period:'am',smallStoreShare:70,deliveriesPerDay:1};
const presets={base:{demand:100,traffic:1},light:{demand:70,traffic:.9},peak:{demand:150,traffic:1.35}};
const vehicles=[
  {type:'truck',title:'Electric truck'}, {type:'van',title:'Delivery van'},
  {type:'bike',title:'Cargo bike'}, {type:'shuttle',title:'Rail shuttle'}
];
const fields=[
  {key:'demand',label:'Pallet demand',min:50,max:180,step:5,format:v=>v+'% of base'},
  {key:'deliveriesPerDay',label:'Receipts per store per day',min:.5,max:3,step:.25,format:v=>Number(v).toFixed(2)},
  {key:'smallStoreShare',label:'Assumed small-format store share',min:0,max:100,step:5,format:v=>v+'%'},
  {key:'traffic',label:'Road travel time',min:.75,max:1.75,step:.05,format:v=>Number(v).toFixed(2)+'×'},
  {key:'wage',label:'Labor rates',min:.75,max:1.5,step:.05,format:v=>Number(v).toFixed(2)+'×'},
  {key:'bikeShare',label:'Cargo bike target',min:0,max:60,step:5,format:v=>v+'%'},
  {key:'tariff',label:'Tunnel charge',min:0,max:35,step:.5,format:v=>Number(v).toFixed(2)+' CHF / pallet'}
];
let state={...defaults},result,rawResult,geo,scene,worker,request=0,view='city',focus='truck';
let fraction=480/1439,playing=false,speedIndex=0;
let estimator,planner,renderEvidenceRegister,updateTrainList,readOperatingSettings;
let workspace,overview,viewControl,inspector,twin;
let display='compare',selectedRow=null,impactRequest=0,impactResult=null,impactPromise=null;
let pendingInspection=null,showSelectedInCity=false,impactStatus='pending';
let selectedTrainId=null, appliedRevision=0, calculating=false;
const rankedAt=new WeakMap();
const streetLegend=$('#map-legend').innerHTML;
let appliedPlan=null,plannerOverlay=null,referenceResult=null,plannerSeq=0;const planJobs=new Map();
let sceneLoading=false,viewFallback=false,toastTimeout,lastClock=0,lastFrame=0;
const speeds=[60,120,240,15];
let transport={traffic:null,rail:null}, ambientUIStamp='';
const layers={routes:true,stores:false,hubs:true,buildings:true,traffic:true,rail:false,congestion:true,demand:true,poi:true};
const fmt=v=>Number.isFinite(v)?v.toFixed(2):'–';
const whole=v=>Number.isFinite(v)?Math.round(v).toLocaleString('en-CH'):'–';
const percentage=v=>Number.isFinite(v)?Number(v.toFixed(1)).toString():'–';
const civil=minute=>{const m=Math.round(minute);return String(Math.floor(m/60)%24).padStart(2,'0')+':'+String((m%60+60)%60).padStart(2,'0')};
const replayCivil=minute=>(minute>=1440?'Day '+(Math.floor(minute/1440)+1)+' · ':'')+civil(Math.floor(minute));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function toast(message){
  const node=$('#toast');node.textContent=message;node.classList.add('show');clearTimeout(toastTimeout);toastTimeout=setTimeout(()=>node.classList.remove('show'),2700);
}
function showError(message,retry,simulation=false){
  document.querySelector('.status-error')?.remove();
  const alert=document.createElement('div');alert.className='status-error';if(simulation)alert.dataset.simulation='true';alert.setAttribute('role','alert');alert.textContent=message+' ';
  if(retry){const b=document.createElement('button');b.textContent='Retry';b.style.textDecoration='underline';b.onclick=()=>{alert.remove();retry()};alert.append(b);}
  $('#workspace-errors').append(alert);
}
function calc(){
  if(!worker)return;
  document.querySelector('.status-error[data-simulation]')?.remove();
  calculating=true;
  if(planner)planner.beginRun();else overview?.update(null,'pending');
  const token=++request;
  appliedRevision++;$('#replay-design').setAttribute('aria-busy','true');$('#replay-design').textContent='Recalculating freight routes and costs…';
  if(!result)$('#map-loading').hidden=false;
  $('.metrics').setAttribute('aria-busy','true');
  $('#hub-note').textContent='Calculating routes…';
  worker.postMessage({kind:geo?'run':'init',request:token,scenario:{...state,tunnelTariff:state.tariff}});
}
function updatePreset(){
  const demand=Number($('#setting-demand')?.value??state.demand);
  const traffic=Number($('#setting-traffic')?.value??state.traffic);
  $('#preset').value=Object.keys(presets).find(k=>presets[k].demand===demand&&presets[k].traffic===traffic)||'custom';
}
function drawFleet(){
  const parent=$('#fleet-rows');parent.replaceChildren();
  for(const v of vehicles){
    const info=result?.fleet?.find(f=>f.type===v.type);
    const button=document.createElement('button');button.className='fleet-row'+((view==='follow'||view==='tunnel')&&focus===v.type?' focused':'');button.type='button';button.setAttribute('aria-label','Follow '+v.title.toLowerCase());
    let text='Loading tours';
    if(info){text=v.type==='shuttle'?whole(info.pallets)+' pallets · main haul':whole(info.count)+' vehicles · '+whole(info.tours)+' tours';}
    button.innerHTML='<span class="asset asset-'+v.type+'"><img src="/models/'+v.type+'.png" alt=""></span><span><span class="fleet-name">'+v.title+'</span><span class="fleet-stat">'+text+'</span></span><i class="fleet-chevron" data-lucide="chevron-right"></i>';
    button.onclick=()=>{
      if(!result)return;
      const route=result.routes.find(r=>r.type===v.type);
      if(!route){toast('No '+v.title.toLowerCase()+' tour in this scenario');return;}
      focus=v.type;
      const minute=currentMinute();
      if(!result.routes.some(r=>r.type===v.type&&r.startMinute<=minute&&r.endMinute>=minute)){
        const first=result.routes.filter(r=>r.type===v.type).sort((a,b)=>a.startMinute-b.startMinute)[0];
        fraction=Math.max(0,Math.min(1,(first.startMinute+1-result.simulationStart)/(result.simulationEnd-result.simulationStart)));syncClock();
      }
      setView(v.type==='shuttle'?'tunnel':'follow');
    };
    parent.append(button);
  }
  refreshIcons();
}
function replayEnd(){
  return Math.max(1439,rawResult?.simulationEnd||0,impactResult?.direct.simulationEnd||0,impactResult?.tunnel.simulationEnd||0);
}
function drawResult(){
  if(!rawResult)return;
  const clockMinute=currentMinute();
  result={...rawResult,simulationStart:0,simulationEnd:replayEnd()};
  fraction=Math.min(clockMinute,result.simulationEnd)/result.simulationEnd;$('#scrubber').max=String(result.simulationEnd);
  $('#replay-design').setAttribute('aria-busy','false');
  $('#replay-design').textContent=appliedPlan?(appliedPlan.winner.feasible?'Applied design · ':'Exploratory design · ')+appliedPlan.winner.siteName+' · '+appliedPlan.winner.routeName+' · '+whole(appliedPlan.winner.areaM2)+' m² · CHF '+fmt(result.selected.costPerPallet)+'/pallet all-in':'Reference operation · '+result.selected.name+' · CHF '+fmt(result.selected.costPerPallet)+'/pallet including tariff';
  $('#replay-cost-title').textContent=appliedPlan?'Applied design, all-in cost':'Reference operating cost';
  $('#comparison-basis').textContent=appliedPlan?'All-in cost difference':'Operating cost difference';
  $('#kpi-demand').textContent=whole(result.totalPallets);
  $('#kpi-stores').textContent=whole(result.totalStores)+' modeled delivery stops';
  $('#kpi-cost').textContent=fmt(result.selected.costPerPallet);
  $('#kpi-cost-note').textContent=state.tariff?'Includes CHF '+fmt(state.tariff)+' tunnel charge':'Before the tunnel charge';
  $('#kpi-ceiling').textContent=fmt(result.selected.ceiling);
  $('#kpi-ontime').textContent=percentage(result.selected.onTimePct);
  $('#hub-selector').value=state.hubId;$('#reference-reset').hidden=!appliedPlan;
  $('#hub-note').textContent=appliedPlan?'Applied infrastructure plan · '+result.selected.name:(state.hubId==='auto'?'Lowest operating cost this day · ':'Selected site · ')+result.selected.name;
  const rows=[...result.comparisons].sort((a,b)=>a.costPerPallet-b.costPerPallet);
  $('#hub-ranking').replaceChildren();
  for(const r of rows){
    const tr=document.createElement('tr');
    tr.innerHTML='<td><button title="Select this hub">'+esc(r.name)+'</button>'+(r.id===result.selected.id?'<span class="active-dot" title="Selected hub"></span>':'')+'</td><td>'+fmt(r.costPerPallet)+'</td><td>'+percentage(r.onTimePct)+'%</td><td>'+whole(r.leadMinutes)+' min</td>';
    tr.querySelector('button').onclick=()=>pickHub(r.id);$('#hub-ranking').append(tr);
  }
  $('#baseline-note').textContent='Direct trucking costs CHF '+fmt(result.baseline.costPerPallet)+' per pallet · '+whole(result.baseline.leadMinutes)+' min average lead time.';
  renderChart($('#chart'),$('#chart-legend'),result);
  drawFleet();drawNotes();drawModelCheck();drawPlanning();estimator?.update(result,state,geo);
  $('.metrics').setAttribute('aria-busy','false');
  $('#start-time').textContent=civil(result.simulationStart);$('#end-time').textContent=replayCivil(result.simulationEnd);
  ambientUIStamp='';if(scene){scene.setResult(result);applyMapEstimates();scene.setTime(fraction);}
  if(appliedPlan){$('#kpi-cost-note').textContent='Includes allocated infrastructure cost';}
  $('#replay-design').textContent+=' · '+result.totalPallets.toLocaleString('en-CH')+' EUP routed this day';
  document.querySelector('.chart-card').hidden=!!appliedPlan;document.querySelector('.compare-card').hidden=!!appliedPlan;document.querySelector('.model-check').hidden=!!appliedPlan;
  syncClock();
}
function pickHub(id){
  if(!geo?.hubs?.some(h=>h.id===id)&&id!=='auto')return;
  showSelectedInCity=false;state.hubId=id;$('#hub-selector').value=id;calc();
}
function updateViewLabels(){
  viewControl?.setActive(view);
  const v=vehicles.find(v=>v.type===focus)?.title;
  $('#view-representation').textContent=view==='rail'?(selectedTrainId?'Following passenger train':'Zürich passenger rail'):view==='traffic'?'Observed road flow':view==='tunnel'?'Underground main haul':view==='follow'?'Following '+v.toLowerCase():viewFallback?'2D network':'3D network';
}
function sceneMode(){return view==='rail'&&!selectedTrainId?'rail-overview':view;}
function focusTrain(id){setView('rail',String(id));}
function setView(mode,trainId=null){
  selectedTrainId=mode==='rail'?trainId:null;
  if(mode==='rail')estimator?.setSide('trains');
  $('#map-legend').innerHTML=mode==='rail'?'<span class="rail-legend-chip">S / IC</span> Train service <span class="rail-legend-chip">3 trains</span> Nearby trains':streetLegend;
  view=mode;if(workspace?.current()==='replay'&&display==='city')workspace.setReplayMode(mode);if(mode==='tunnel')focus='shuttle';if(mode==='follow'||mode==='tunnel')estimator?.setSide('fleet');
  if(mode==='follow'&&focus==='shuttle')focus='truck';
  ensureAmbientFocus(mode);scene?.setFocusVehicle(focus);scene?.setMode(sceneMode());scene?.setRailFocus?.(selectedTrainId);scene?.setTime(fraction);updateAmbientUI();
  updateViewLabels();drawFleet();
}
async function loadScene(){
  if(!geo||scene||sceneLoading||workspace?.current()!=='replay'||display!=='city')return;sceneLoading=true;
  const el=$('#map-scene');
  try{
    const {createScene}=await import('./scene.js');
    scene=await createScene(el,{data:geo,onSelectPOI:poi=>estimator?.selectPOI(poi),onRailSelect:focusTrain,onSelectHub:pickHub,onError:m=>console.warn('Map:',m)});
  }catch(error){
    console.warn('3D renderer unavailable:',error);el.replaceChildren();
    try{const {createFallback}=await import('./fallback.js');scene=await createFallback(el,{data:geo,onSelectPOI:poi=>estimator?.selectPOI(poi),onRailSelect:focusTrain,onSelectHub:pickHub});viewFallback=true;}
    catch(e){showError('The map could not be displayed. '+e.message,()=>location.reload());}
  }
  sceneLoading=false;$('#map-loading').hidden=true;
  if(scene){if(result)scene.setResult(result);scene.setTransportData?.(transport);applyMapEstimates();scene.setAmbientTime?.(currentMinute());scene.setLayers(layers);scene.setFocusVehicle(focus);scene.setMode(sceneMode());scene.setRailFocus?.(selectedTrainId);scene.setTime(fraction);updateViewLabels();finishInspection();}
}
function finishInspection(){
  if(!scene||!pendingInspection)return;
  const item=pendingInspection;pendingInspection=null;
  if(item.kind==='corridor')scene.focusCorridor?.(item.id);else scene.focusPOI?.(item.id);
}
function currentMinute(){return Math.floor(fraction*(result?.simulationEnd??1439)*60+1e-6)/60;}
function syncClock(){const position=(fraction*100).toFixed(2)+'%';$('#scrubber').value=String(Math.floor(currentMinute()));$('#scrubber').style.setProperty('--pos',position);$('#clock').textContent=replayCivil(currentMinute());$('#scrubber').setAttribute('aria-valuetext',$('#clock').textContent);scene?.setTime(fraction);scene?.setAmbientTime?.(currentMinute());if(display==='compare'&&workspace?.current()==='replay')twin?.setTime(currentMinute());updateAmbientUI();}
function resetPlayButton(){
  $('#play-toggle').innerHTML='<i data-lucide="'+(playing?'pause':'play')+'"></i>';$('#play-toggle').setAttribute('aria-label',playing?'Pause simulation':'Play simulation');$('#play-toggle').title=playing?'Pause playback':'Play playback';
  $('#play-status').classList.toggle('paused',!playing);$('#play-status').innerHTML='<b></b>'+(playing?'PLAYING':'PAUSED');refreshIcons();
}
function tick(now){
  if(lastFrame&&playing&&result&&workspace?.current()==='replay'&&!document.hidden){
    fraction=(fraction+Math.min(now-lastFrame,120)*speeds[speedIndex]/(60000*(result.simulationEnd-result.simulationStart)))%1;
    if(now-lastClock>80){syncClock();lastClock=now;}
  }lastFrame=now;requestAnimationFrame(tick);
}

async function loadTransport(){
  async function read(path){const response=await fetch('/data/'+path);if(!response.ok)throw new Error(response.statusText);return response.json()}
  try{const [traffic,lookup]=await Promise.all([read('traffic.json'),read('congestion-links.json')]);
    transport.traffic={...traffic,corridors:traffic.corridors.map(c=>({...c,congestion:lookup.detectors?.[c.id]}))};refreshTransport();}catch(error){console.warn('Traffic archive unavailable',error);}
  try{const [rail,code]=await Promise.all([read('rail.json'),import('./rail.js')]);transport={...transport,rail,passengerTrainsAt:code.passengerTrainsAt};refreshTransport();}catch(error){console.warn('Rail archive unavailable',error);}
}
function refreshTransport(){
  updateTwinContext();
  ambientUIStamp='';scene?.setTransportData?.(transport);scene?.setAmbientTime?.(currentMinute());updateAmbientUI();drawNotes();
}
function trainsAt(minute){return transport.rail&&transport.passengerTrainsAt?transport.passengerTrainsAt(transport.rail,minute):[]}
function ensureAmbientFocus(mode){
  ambientUIStamp='';
  if((mode==='rail'||mode==='traffic')&&!layers[mode]){layers[mode]=true;document.querySelector('[data-layer="'+mode+'"]').checked=true;scene?.setLayers(layers);}
}
function updateAmbientUI(){
  const minute=currentMinute(),key=Math.round(minute*60)+'-'+view+'-'+focus+'-'+selectedTrainId+'-'+(result?.selected?.id||'');
  if(ambientUIStamp===key)return;ambientUIStamp=key;
  const road=transport.traffic&&minute<1440?trafficAt(transport.traffic,minute):null, trains=trainsAt(minute);
  $('#traffic-flow').textContent=road?whole(road.vehiclesPerHour):'–';$('#metric-road').textContent=road?whole(road.vehiclesPerHour):'–';$('#metric-road-note').textContent=road?'17 Nov 2026 · '+civil(road.hour*60)+'–'+civil((road.hour+1)*60)+' · 81 sites':'Hourly detector passages';
  $('#traffic-detail').textContent=road?road.stationCount+' sites · passages / h':'Counter passages / hour';
  $('#heavy-flow').textContent=road?whole(road.classes.truck):'–';
  $('#heavy-detail').textContent=road?whole(road.classes.car)+' cars · '+whole(road.classes.van)+' vans / h':'Recorded / hour';
  const cityTrains=trains.filter(t=>t.inCity!==false);
  if(selectedTrainId&&!trains.some(t=>String(t.id)===selectedTrainId)){selectedTrainId=null;scene?.setMode(sceneMode());scene?.setRailFocus?.(null);updateViewLabels();}
  const time=replayCivil(minute);updateTrainList?.(trains,selectedTrainId,time,!!transport.rail);
  $('#trains-now').textContent=transport.rail&&minute<1440?String(cityTrains.length):'–';
  $('#rail-detail').textContent=minute>=1440?'Beyond the archived day':transport.rail?'Inside Zürich municipality · '+time:'Loading rail records';
  $('#activity-date').textContent=minute>=1440?'Outside 17 November observation day':road?new Date(road.date+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Zurich'})+' · Zürich time':'Archive loading';
  const caption=$('#focus-caption');
  let text='';
  if(view==='city'&&result&&layers.routes){const active=result.routes.filter(r=>r.startMinute<=minute&&minute<=r.endMinute);text=active.filter(r=>r.type!=='shuttle').length+' active delivery tours · '+active.filter(r=>r.type==='shuttle').length+' CST waves · '+time;}
  if(view==='traffic'&&road){text='Measured '+civil(road.hour*60)+'–'+civil((road.hour+1)*60)+' · '+(result?.scenario?.period||state.period).toUpperCase()+' speed profile · modeled vehicle positions';}
  else if(view==='rail'){const train=trains.find(t=>String(t.id)===selectedTrainId);text=train?train.line+' · '+(train.atStation?'At '+train.station:train.station+' → '+train.nextStation)+' · '+timingLabel(train):transport.rail?cityTrains.length+' passenger trains in Zürich · 17 Nov 2026 · '+time:'Loading passenger records…';}
  else if(view==='tunnel'){const sh=result?.routes?.find(r=>r.type==='shuttle'&&r.startMinute<=minute&&r.endMinute>=minute);text=(sh?'Freight wave in transit':'No freight wave in transit')+' · proposed CST system';}
  else if(view==='follow'&&result){const active=result.routes.filter(r=>r.type===focus&&r.startMinute<=minute&&r.endMinute>=minute);const trip=active[0];if(trip){const stop=trip.stops.find(s=>s.minute>=minute);text=trip.vehicleId+' · '+(stop?'Next delivery: '+stop.name+' at '+civil(stop.minute):'Returning to hub');}else{text='No active '+(vehicles.find(v=>v.type===focus)?.title.toLowerCase()||'vehicle')+' tour';}}
  if(minute>=1440&&(view==='traffic'||view==='rail'))text='Outside the archived road and rail observation day';
  if(view==='rail'&&!layers.rail)text='Passenger rail layer hidden · '+cityTrains.length+' active in Zürich';
  caption.textContent=text;caption.hidden=!text;
}
function mobilityNotes(){
  const t=transport.traffic;
  const provenance=t?'<a href="'+esc(t.sourceCity)+'" target="_blank" rel="noreferrer">City road counters</a> and <a href="'+esc(t.sourceClasses)+'" target="_blank" rel="noreferrer">Rosengartenbrücke class counts</a>.':'';
  return '<h3 id="mobility-notes">Road observations and trains</h3><p>Road volumes are hourly crossings at 81 Zürich counting sites on 17 November 2026. A vehicle may pass more than one counter. The animation covers 68 matched sites and uses an assumed 30 km/h off-peak speed. Scenario traffic and matched directional peak delays change the speed and density of road symbols. Passenger-car, van, goods-truck and bus proportions come from the seven-lane Rosengartenbrücke detector. Applying those proportions elsewhere is a modeling assumption. Detector passage totals come from the selected historical hour. '+provenance+'</p>'+
    '<p>The mapped extract includes 2,226 journey IDs and 51 service labels from SBB, SZU, SOB and Thurbo. Passenger services are reconstructed from Swiss public transport stop records for 17 November 2026 and preceding service-day spillover. The train list shows each run’s timing basis. The city count uses the municipal boundary. Positions between stop events are interpolated along representative mapped tracks. Published records include SBB and other operators. The proposed CST freight shuttle runs on the modeled underground network. <a href="https://data.opentransportdata.swiss/dataset/ist-daten-v2" target="_blank" rel="noreferrer">Swiss operating records</a> · <a href="https://opentransportdata.swiss/en/cookbook/historic-and-statistics-cookbook/actual-data/" target="_blank" rel="noreferrer">Time and quality flags</a>.</p>';
}
function drawNotes(){
  const nn=result?.neural;
  const extra=nnSummary(nn);
  $('#notes-content').innerHTML=
   '<h3>Orders and geography</h3><p>The 166 points are mapped supermarkets across Zürich’s 12 districts. Each scenario generates reproducible store orders from the demand seed. Pallets, participation, time windows and receiving times are modeled inputs. The hub pins are illustrative access points inside federal planning areas. The Zentrum scenario uses a single access point.</p>'+
   '<h3>Costs and service</h3><p>Every candidate serves the same orders as the direct-road comparison. Hub cost includes space, handling and last-mile vehicle time and distance. The tunnel charge slider adds a price per pallet. The main-haul ceiling is direct-road cost minus the hub chain’s cost before that charge. A negative ceiling means road is cheaper even with free tunnel transit.</p>'+
   '<h3>Routing and playback</h3><p>The model builds capacity-limited tours and measures arrivals against receiving windows. Site rankings are the best found under these assumptions. Street geometry is simplified, and the underground alignment is illustrative. Playback shows a modeled delivery day. The operating cost comparison covers every order. The model adds vehicles to meet windows where feasible. Fleet caps, dock queues, legal loading bays, paid idle time and driver breaks need field validation. The reference operating comparison uses the tariff slider. The network planner adds capital recovery, and applying a design carries that full cost into the replay.</p>'+
   mobilityNotes()+
   '<h3>Neural cost estimate</h3><p>'+extra+'</p>'+
   ((result?.assumptions?.length)?'<details><summary>Parameters and model limits</summary><ul>'+result.assumptions.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul></details>':'')+
   '<h3>Sources</h3><p>Operating assumptions draw on the START Hack 2026 case handbook and workbook. Geography uses <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>, <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>, <a href="https://www.mapzen.com/projects/elevation/" target="_blank" rel="noreferrer">Mapzen terrain</a>, <a href="https://data.stadt-zuerich.ch/dataset/geo_statistische_quartiere" target="_blank" rel="noreferrer">Zürich statistical quarters</a> and <a href="https://www.bav.admin.ch/dam/de/sd-web/6P5sfEsZmPWQ/ob-1-1-zuerich-limmattal.pdf" target="_blank" rel="noreferrer">federal hub planning areas</a>.</p>';
}
function nnSummary(nn){
  if(!nn)return 'The displayed site ranking uses the routing calculation. A neural estimate, when available, is checked against that calculation.';
  return 'A small neural network learns cost from simulated demand days. Its estimates reflect the model’s assumptions. The dashboard ranks hubs using the routing calculation.'+(Number.isFinite(nn.mae)?' Held-out mean absolute error is CHF '+fmt(nn.mae)+' per pallet.':'');
}

function drawPlanning(){
  const fixed=(value,digits)=> (value>0?'+':'')+value.toFixed(digits);
  $('#cost-gap').textContent=fixed(result.selected.costPerPallet-result.baseline.costPerPallet,2);
  $('#lead-gap').textContent=fixed(result.selected.leadMinutes-result.baseline.leadMinutes,0);
  const movements=Array(24).fill(0);
  for(const route of result.routes.filter(r=>r.type!=='shuttle')){for(const time of [route.startMinute,route.endMinute])movements[Math.floor(time/60)%24]++;}
  const peak=Math.max(...movements), hour=movements.indexOf(peak);
  $('#curb-peak').textContent=String(peak);$('#staff-fleet').textContent=String(result.fleet.filter(f=>f.type!=='shuttle').reduce((sum,f)=>sum+f.count,0));
  $('#planning-note').textContent=whole(result.baseline.tours)+' direct truck tours vs '+whole(result.fleet.filter(f=>f.type==='truck'||f.type==='van').reduce((n,f)=>n+f.tours,0))+' hub truck/van tours and '+whole(result.fleet.find(f=>f.type==='bike')?.tours||0)+' bike tours. Peak '+civil(hour*60)+'–'+civil((hour+1)*60)+'. Dock queues and legal loading access need field validation.';
}
function drawModelCheck(){
  const n=result?.neural;if(!n)return;
  $('#nn-prediction').textContent=n.inDomain?fmt(n.selectedPrediction):'–';
  $('#nn-observed').textContent=fmt(result.selected.costPerPallet);
  $('#nn-fit').textContent=fmt(n.validation.mae);
  $('#nn-agree').textContent=percentage(n.validation.top1*100)+'%';
  $('#nn-note').textContent=result.selected.name+' · '+(n.inDomain?'Inputs within training range':'Inputs outside training range')+'. Held out '+n.validation.testDays+' complete synthetic days. Linear baseline error CHF '+fmt(n.validation.baselineMae)+'/pallet.';
}
function renderSettings(values){
  const parent=$('#settings-fields'),extra=$('#extra-settings-fields');parent.replaceChildren();extra.replaceChildren();
  for(const field of fields){
    const row=document.createElement('div');row.className='slider-field';const id='setting-'+field.key;
    row.innerHTML='<label for="'+id+'">'+field.label+'<output></output></label><input type="range" id="'+id+'" min="'+field.min+'" max="'+field.max+'" step="'+field.step+'">';
    const input=row.querySelector('input'),output=row.querySelector('output');input.value=String(values[field.key]);output.textContent=field.format(input.value);input.oninput=()=>{output.textContent=field.format(input.value);updatePreset()};(['demand','traffic'].includes(field.key)?parent:extra).append(row);
  }
  readOperatingSettings=mountOperatingSettings($('#operating-settings'),values);
  $('#setting-seed').value=String(values.seed);updatePreset();
}

function clearAppliedPlan(repaint=true){
  appliedRevision++;appliedPlan=null;plannerOverlay=null;scene?.setPlanOverlay?.(null);if(referenceResult){rawResult=referenceResult;if(repaint)drawResult();}
}
function planningRPC(kind,payload){
  const key=++plannerSeq;
  return new Promise((resolve,reject)=>{planJobs.set(key,{resolve,reject});worker.postMessage({kind,plannerRequest:key,scenario:{...state,tunnelTariff:state.tariff},...payload});});
}
async function initPlanner(){
  if(!geo||planner)return;
  const modules=import.meta.glob('./planner-ui.js');
  if(!modules['./planner-ui.js'])return;
  const {initPlannerUI}=await modules['./planner-ui.js']();
  if(planner)return;
  planner=initPlannerUI($('#infrastructure-planner'),{
    hubs:geo.hubs,origin:geo.origin,
    onRerun:calc,
    onRankingChange:(ranking,status,message,inspected)=>{
      if(ranking&&(calculating||rankedAt.get(ranking)!==request))return;
      overview.update(ranking,status,message,workspace.current()==='designs'?inspected?.id:null);
    },
    onInspect:row=>overview.updateSelection?.(row.id),
    run:async plan=>{const id=request;const ranking=await planningRPC('optimize',{plan});rankedAt.set(ranking,id);return ranking;},
    applyWinner:async(winner,plan,ranking)=>{
      if(calculating||rankedAt.get(ranking)!==request)throw new Error('The current scenario is being ranked. Select the design when its comparison is ready.');
      overview.updateSelection?.(winner.id);
      if(selectedRow?.id!==winner.id)chooseImpact(winner);
      const snapshot=await impactPromise;
      if(!snapshot||selectedRow?.id!==winner.id||rankedAt.get(ranking)!==request||JSON.stringify(planner.getConfig())!==JSON.stringify(plan))throw new Error('This design changed. Choose it from the current comparison.');
      openComparison(winner);
      toast('Replaying '+winner.siteName);
    }
  });
}
async function prepareEvidence(){
  const modules=import.meta.glob('./evidence.js');
  if(!modules['./evidence.js'])return;
  const {renderEvidence}=await modules['./evidence.js']();
  renderEvidenceRegister=()=>renderEvidence($('#evidence-register'),{scenario:state,result,pricing:overview?.getPricing?.(),design:selectedRow,rail:transport.rail,plan:planner?.getConfig?.(),
    onSettings:()=>{$('#notes-dialog').close();$('#configure').click()},
    onPlanner:()=>{$('#notes-dialog').close();workspace.go('designs');}
  });
  renderEvidenceRegister();
}
function applyMapEstimates(){
  if(!scene||!estimator)return;
  estimator.toMap(scene);if(plannerOverlay)scene.setPlanOverlay?.(plannerOverlay);
}
function updateTwinContext(){
  twin?.setContext({traffic:transport.traffic,rail:transport.rail,congestion:estimator?.congestionData(),period:state.period,scenario:state});
}
function applySelectedWorld(){
  if(!impactResult||!selectedRow||!referenceResult||appliedPlan?.winner===selectedRow)return;
  const winner=selectedRow;
  appliedPlan={winner,plan:planner?.getConfig()};
  rawResult={...referenceResult,...impactResult.tunnel};
  plannerOverlay={hub:{lon:winner.lon,lat:winner.lat,name:winner.siteName},paths:[{id:winner.routeId,name:winner.routeName,path:winner.path,selected:true}]};
  drawResult();
  scene?.setPlanOverlay?.(plannerOverlay);
}
function chooseImpact(row,emptyStatus='unavailable'){
  const token=++impactRequest;
  selectedRow=row;impactResult=null;impactPromise=null;
  if(appliedPlan&&showSelectedInCity)clearAppliedPlan();
  const waiting=!!row&&row.replayable!==false;
  impactStatus=waiting?'pending':emptyStatus;
  twin?.setData(null,row,impactStatus);
  if(!waiting)return;
  const scenarioId=request;
  planner?.reportReplay(row,'pending');
  const work=planningRPC('designImpact',{winner:row,exploratory:!row.feasible}).then(snapshot=>{
    if(token!==impactRequest||scenarioId!==request)return null;
    impactResult=snapshot;impactStatus='ready';
    planner?.reportReplay(row,'ready');
    overview.updateImpact(row.id,snapshot.impact,'ready');
    updateTwinContext();
    twin?.setData(snapshot,row,'ready');
    twin?.setTime(currentMinute());
    if(showSelectedInCity)applySelectedWorld();
    else if(result&&replayEnd()!==result.simulationEnd)drawResult();
    return snapshot;
  }).catch(error=>{
    if(token===impactRequest){
      impactStatus='error';
      planner?.reportReplay(row,'error');
      overview.updateImpact?.(row.id,null,'error',error.message);
      twin?.setData(null,row,'error');
    }
    return null;
  });
  impactPromise=work;
}
function setDisplay(next){
  display=next;
  const city=next==='city';
  $('#city-replay').hidden=!city;
  $('#paired-replay').hidden=city;
  $('#operating-analysis').hidden=!city;
  $$('[data-display]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.display===next)));
  twin?.setVisible(!city&&workspace?.current()==='replay');
  if(city){
    if(workspace?.current()==='replay'){workspace.setReplayMode(view);loadScene();}
    finishInspection();
  }else{
    if(workspace?.current()==='replay')workspace.setReplayMode(null);
    twin?.setTime(currentMinute());
  }
}
function openComparison(row){
  if(row&&row.id!==selectedRow?.id)overview.updateSelection(row.id);
  showSelectedInCity=true;
  if(impactResult)applySelectedWorld();
  display='compare';workspace.go('replay');setDisplay('compare');
}
async function loadTwin(){
  const modules=import.meta.glob('./twin-replay.js');
  if(!modules['./twin-replay.js'])return;
  const {createTwinReplay}=await modules['./twin-replay.js']();
  twin=createTwinReplay($('#paired-replay'),{onSeek:minute=>{
    const end=result?.simulationEnd??1439;
    fraction=Math.max(0,Math.min(end,minute))/end;
    playing=false;resetPlayButton();syncClock();
  }});
  updateTwinContext();
  twin.setData(impactResult,selectedRow,impactStatus);
  twin.setTime(currentMinute());
  twin.setVisible(display==='compare'&&workspace.current()==='replay');
}
function simulationFailed(reason,retry){
  calculating=false;planner?.failRun(reason);overview.update(null,'error',reason);
  $('.metrics').setAttribute('aria-busy','false');
  $('#replay-design').setAttribute('aria-busy','false');
  $('#replay-design').textContent='Freight simulation failed · '+reason;
  $('#map-loading').hidden=true;
  showError('Scenario calculation failed. '+reason,retry,true);
}
function init(){
  overview=createDecisionOverview($('#decision-overview'),{
    onDesigns:row=>{workspace.go('designs');if(row)planner?.selectDesign(row.id,{edit:true});},
    onTraffic:openComparison,
    onSelection:chooseImpact,
    onPlace:point=>{
      try{
        const placed=planner.addSiteAt(point);
        overview.preferSite(placed.id);
        toast(placed.name+' uses '+placed.assumptionsFrom+' site cost assumptions.');
      }catch(error){toast(error.message);}
    },
    onSettings:()=>$('#configure').click()
  });
  viewControl=mountReplayControls($('.view-tabs'),setView);
  inspector=mountReplayInspector($('.side-tabs'),side=>side==='trains'?setView('rail'):estimator.setSide(side));
  workspace=createWorkspace(({page,mode})=>{
    if(page==='replay'){
      setDisplay(mode?'city':'compare');
      if(mode)setView(mode);
    }else {
      if($('#map-card').classList.contains('expanded'))$('#expand-map').click();
      twin?.setVisible(false);
      if(playing){playing=false;resetPlayButton();}
    }
    if(page==='designs'&&selectedRow)planner?.selectDesign(selectedRow.id);
  });
  updateTrainList=createTrainList(focusTrain);
  estimator=createEstimatorUI({
    getScene:()=>scene,
    apply:changes=>{
      state={...state,...changes};updatePreset();calc();
      if(changes.period){const peakTime={am:450,off:600,pm:1050}[changes.period];fraction=peakTime/(result?.simulationEnd??1439);syncClock();scene?.setTime(fraction);}
      if(changes.chain!==undefined)scene?.setRetailerFilter?.(state.chain);
    },
    inspect:item=>{
      pendingInspection=item;
      workspace.go('replay','city');setDisplay('city');setView('city');finishInspection();
    },
    onSideChange:value=>inspector?.setActive(value),
    notify:toast
  });
  refreshIcons();resetPlayButton();drawFleet();drawNotes();
  $('#all-trains').onclick=()=>setView('rail');
  workspace.start();
  loadTwin().catch(e=>showError('Comparison maps could not load. '+e.message,()=>location.reload()));
  $$('[data-display]').forEach(b=>b.onclick=()=>{
    if(b.dataset.display==='city'&&display==='compare'){
      showSelectedInCity=true;
      applySelectedWorld();
    }
    setDisplay(b.dataset.display);
  });
  $('#configure').onclick=()=>{renderSettings(state);$('#settings-dialog').showModal()};
  $('#reset-settings').onclick=()=>renderSettings(defaults);
  $('#settings-form').onsubmit=e=>{e.preventDefault();for(const f of fields)state[f.key]=Number($('#setting-'+f.key).value);state.seed=Number($('#setting-seed').value);Object.assign(state,readOperatingSettings?.()||{});updatePreset();$('#settings-dialog').close();calc();toast('Scenario updated');};
  $('#detail-settings').open=false;
  $('#preset').onchange=e=>{const preset=presets[e.target.value];if(preset)for(const key of ['demand','traffic']){const input=$('#setting-'+key);input.value=preset[key];input.dispatchEvent(new Event('input'));}};
  $('#reference-reset').onclick=()=>{showSelectedInCity=false;clearAppliedPlan();toast('Reference hub costs restored');};
  $('#hub-selector').onchange=e=>pickHub(e.target.value);
  $('#play-toggle').onclick=()=>{playing=!playing;resetPlayButton()};
  $('#speed').onclick=()=>{speedIndex=(speedIndex+1)%speeds.length;$('#speed').textContent=speeds[speedIndex]+'×'};
  $('#scrubber').oninput=e=>{fraction=Number(e.target.value)/(result?.simulationEnd??1439);scene?.setTime(fraction);syncClock();};
  $$('[data-zoom]').forEach(b=>b.onclick=()=>scene?.zoom(Number(b.dataset.zoom)));
  $('#reset-view').onclick=()=>{setView('city');scene?.reset()};
  $('#expand-map').onclick=()=>{
    const card=$('#map-card'),button=$('#expand-map');
    const expanded=card.classList.toggle('expanded');
    const playback=$('#shared-playback');
    if(expanded)card.append(playback);else $('#city-replay').after(playback);
    button.innerHTML='<i data-lucide="'+(expanded?'minimize-2':'maximize-2')+'"></i>';
    button.title=expanded?'Minimize map':'Expand map';
    button.setAttribute('aria-label',button.title);
    refreshIcons();
  };
  $('#layer-control').onclick=e=>{e.stopPropagation();const menu=$('#layer-menu');menu.hidden=!menu.hidden;$('#layer-control').setAttribute('aria-expanded',String(!menu.hidden))};
  document.addEventListener('click',e=>{if(!e.target.closest('.map-popover,.layer-control')){$('#layer-menu').hidden=true;$('#layer-control').setAttribute('aria-expanded','false');}});
  $$('[data-layer]').forEach(b=>b.onchange=()=>{layers[b.dataset.layer]=b.checked;scene?.setLayers({...layers});ambientUIStamp='';updateAmbientUI()});
  const notes=()=>{if(renderEvidenceRegister)renderEvidenceRegister();else prepareEvidence();$('#notes-dialog').showModal();};$('#open-notes').onclick=notes;$('#traffic-info').onclick=notes;
  $$('[data-close]').forEach(b=>b.onclick=()=>document.getElementById(b.dataset.close).close());
  $$('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}}));
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#map-card').classList.contains('expanded'))$('#expand-map').click();if(e.key==='Escape'&&!$('#layer-menu').hidden)$('#layer-control').click()});
  worker=new Worker(new URL('./simulation-worker.js',import.meta.url),{type:'module'});
  worker.onmessage=({data:m})=>{
    if(m.kind==='plannerResult'||m.kind==='plannerError'){
      const job=planJobs.get(m.plannerRequest);if(job){planJobs.delete(m.plannerRequest);if(m.kind==='plannerError')job.reject(new Error(m.reason));else job.resolve(m.value);}return;
    }
    if(m.kind==='data'){if(!geo){geo=m.data;loadScene();updateTwinContext();}return;}
    if(m.request!==request)return;
    if(m.kind==='error'){simulationFailed(m.reason,calc);return;}
    calculating=false;if(appliedPlan)clearAppliedPlan(false);
    referenceResult=m.result;rawResult=m.result;drawResult();if(planner)planner.refresh();else initPlanner().catch(e=>{overview.update(null,'error',e.message);showError('Network planner could not start. '+e.message)});
  };
  worker.onerror=e=>{
    const reason=e.message||'The routing engine stopped.';
    for(const job of planJobs.values())job.reject(new Error(reason));
    planJobs.clear();simulationFailed(reason,()=>location.reload());
  };
  estimator.load().then(()=>{if(result)estimator.update(result,state,geo);applyMapEstimates();updateTwinContext()}).catch(e=>showError('Could not load estimation inputs. '+e.message,()=>location.reload()));prepareEvidence();loadTransport();calc();requestAnimationFrame(tick);
}
init();
