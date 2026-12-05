import {placeNames} from './planner-map.js';
import {passengerTrainsAt} from './rail.js';
import {sampleTraffic} from './traffic.js';
import {estimateTrafficResponse,gateTolerance} from './traffic-response.js';
import './twin-replay.css';

const number = new Intl.NumberFormat('en-CH', {maximumFractionDigits:1});
const integer = new Intl.NumberFormat('en-CH', {maximumFractionDigits:0});
const earth = 256 * 2 ** 12;
const worlds = ['direct','tunnel'];
const colors = {direct:'#ff8a5b',tunnel:'#36D399',shuttle:'#7fb6ff',bike:'#c8f08f'};
const HUB='#36D399';
const periodNames = {am:'Morning peak',off:'Off-peak',pm:'Evening peak'};
const metrics = [
  ['motorKm','Motor-vehicle distance','km'],
  ['cityMotorKm','Inside Zürich city','km'],
  ['congestionMinutes','Freight time lost to congestion','min'],
  ['motorTours','Truck and van tours',''],
  ['meanLeadMinutes','Average delivery lead time','min'],
];
const project = ([lon,lat]) => [(lon+180)/360*earth,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*earth/2];
const clamp = (a,lo,hi) => Math.max(lo,Math.min(hi,a));
function mappedPath(points=[]) {
  const path=points.map(project), distances=[0];
  for(let i=1;i<path.length;i++) distances.push(distances[i-1]+Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]));
  return {path,distances};
}
function between(a,b,t){return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];}
function along(line,fraction) {
  const {path,distances}=line;
  if(path.length<2)return path[0];
  const target=distances.at(-1)*fraction;
  let hi=distances.length-1,lo=1;
  while(lo<hi){const mid=(lo+hi)>>1;if(distances[mid]<target)lo=mid+1;else hi=mid;}
  return between(path[lo-1],path[lo],(target-distances[lo-1])/(distances[lo]-distances[lo-1]||1));
}
function routePosition(route,minute) {
  const events=route.timeline;
  let lo=0,hi=events.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(events[mid].minute<=minute)lo=mid+1;else hi=mid;}
  const before=events[Math.max(0,lo-1)],after=events[Math.min(lo,events.length-1)];
  if(!before||!after)return null;
  const t=clamp((minute-before.minute)/(after.minute-before.minute||1),0,1);
  return between(before.point,after.point,t);
}
function clock(minute) {
  const m=Math.floor(minute)%1440;
  return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
}
function totalsText(stats) {
  const types=[['truckTours','truck'],['vanTours','van'],['bikeTours','cargo bike']];
  return types.filter(([key])=>stats[key]>0).map(([key,name])=>integer.format(stats[key])+' '+name+' tour'+(stats[key]===1?'':'s')).join(' · ')||'0 delivery tours';
}

function toursHtml(stats){
  const types=[['truckTours','trucks'],['vanTours','vans'],['bikeTours','cargo bikes']];
  return types.filter(([k])=>stats[k]>0).map(([k,n])=>'<span><b>'+integer.format(stats[k])+'</b>'+n+'</span>').join('')+'<em>tours a day</em>';
}
export function createTwinReplay(container,{onSeek}={}) {
  container.innerHTML=`
    <div class="twin-status" role="status">Calculating both delivery scenarios…</div>
    <div class="twin-content" hidden>
      <header class="twin-heading"><div><p class="twin-eyebrow">Same orders · same day</p><h2>Trucks vs. tunnel</h2><p class="twin-scope"></p></div>
        <label class="twin-extent"><span>Map</span><select><option value="city">Zürich</option><option value="route">Whole route</option></select></label>
      </header>
      <div class="twin-grid">${worlds.map((key,i)=>`<article class="twin-world twin-${key}">
        <header><div><p class="twin-eyebrow">${i?'With the tunnel':'Today'}</p><h3>${i?'Our hub':'Direct trucks'}</h3></div><div class="twin-live"><b class="twin-now-n">0</b><span class="twin-now">on the road</span></div></header>
        <div class="twin-viewport"><canvas role="img"></canvas><span class="twin-map-state">Loading map…</span><a class="twin-credit" href="https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices" target="_blank" rel="noreferrer">© swisstopo</a></div>
        <p class="twin-tours"></p></article>`).join('')}</div>
      <div class="twin-legend" aria-label="Map symbols"><span><i class="tw-dot tw-truck"></i>Truck</span><span><i class="tw-dot tw-van"></i>Van</span><span><i class="tw-tri"></i>Cargo bike</span><span><i class="tw-hub"></i>Our hub</span><span><i class="tw-dash"></i>Tunnel</span><span class="twin-traffic-count" hidden></span><span class="twin-train-count" hidden></span></div>
      <details class="twin-breakdown"><summary>Numbers, example store and road counters</summary>
        <div class="twin-table-scroll"><table><thead><tr><th>For these orders</th><th>Direct trucks</th><th>With tunnel</th><th>Change</th></tr></thead><tbody></tbody></table></div>
        <section class="twin-example" hidden><div><h3 class="twin-store"></h3><p class="twin-store-result"></p></div><button type="button" aria-pressed="false">Trace these tours</button></section>
        <section class="twin-counter" aria-label="Modeled traffic at measured road counters">
          <div class="twin-counter-head"><div><span>Largest modeled change at a road counter</span><h3 class="twin-counter-title"></h3></div><button type="button" class="twin-counter-seek" hidden></button></div>
          <p class="twin-counter-outcome"></p>
          <details><summary>Coverage and assumptions</summary><p class="twin-counter-coverage"></p><p class="twin-counter-assumptions"></p></details>
        </section>
        <p class="twin-method"></p><p class="twin-sources"><a href="https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031">Zürich road counters</a> · <a href="https://geolion.zh.ch/geodatensatz/2850">Cantonal travel times</a> · <a href="https://data.opentransportdata.swiss/dataset/ist-daten-v2">Swiss operating archive</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
      </details>
    </div>`;
  const status=container.querySelector('.twin-status'),content=container.querySelector('.twin-content');
  const scope=container.querySelector('.twin-scope'),extent=container.querySelector('select');
  const cards=worlds.map(key=>{
    const card=container.querySelector('.twin-'+key),canvas=card.querySelector('canvas');
    return {key,canvas,ctx:canvas.getContext('2d'),base:document.createElement('canvas'),now:card.querySelector('.twin-now'),nowN:card.querySelector('.twin-now-n'),tours:card.querySelector('.twin-tours')};
  });
  let data=null,row=null,context={},routes={},minute=480,visible=false,frame=0,dirty=true;
  let trace=false,example=null,storePoint=null;
  const examplePanel=container.querySelector('.twin-example'),traceButton=examplePanel.querySelector('button');
  let corridors=[],segments=[],cityBorder=[],trackLines=[],bounds=null,atlas=null,cityAtlas=null,cityRequested=false;
  let counterResponse=null,counterSnapshot=null,counterTraffic=null;
  const counterTitle=container.querySelector('.twin-counter-title'),counterOutcome=container.querySelector('.twin-counter-outcome');
  const counterCoverage=container.querySelector('.twin-counter-coverage'),counterMethod=container.querySelector('.twin-counter-assumptions');
  const counterSeek=container.querySelector('.twin-counter-seek');
  counterSeek.onclick=()=>{
    if(!counterResponse?.largest)return;
    extent.value='city';
    loadCityMap();
    onSeek?.(counterResponse.largest.hour*60);
    queue(true);
  };
  function updateCounters(){
    if(counterSnapshot===data&&counterTraffic===context.traffic)return;
    counterSnapshot=data;counterTraffic=context.traffic;
    counterResponse=estimateTrafficResponse(context.traffic,data);
    const peak=counterResponse?.largest;
    counterSeek.hidden=!peak;
    container.querySelector('.twin-counter details').hidden=!counterResponse;
    if(!counterResponse){counterTitle.textContent='Road counts unavailable';counterOutcome.textContent='';return;}
    if(peak){
      const magnitude=Math.abs(peak.change);
      counterTitle.textContent=peak.change?integer.format(magnitude)+' '+(peak.change>0?'more':'fewer')+' vehicle passage'+(magnitude===1?'':'s'):'No change at matched counters';
      counterOutcome.textContent=peak.stationName+' · '+peak.direction+' · '+clock(peak.hour*60)+'–'+clock((peak.hour+1)*60)+'. The counter recorded '+integer.format(peak.observed)+' passages. The tunnel scenario gives '+integer.format(peak.modeled)+' after replacing '+peak.direct+' direct freight crossings with '+peak.tunnel+' hub freight crossings.';
      counterSeek.textContent='Show at '+clock(peak.hour*60);
    }else{
      counterTitle.textContent='No comparable counter-hour';
      counterOutcome.textContent='The modeled freight trajectories produced no usable crossings at the monitored locations.';
    }
    const r=counterResponse;
    counterCoverage.textContent=r.matchedSites+' sites matched across both scenarios. '+r.eligibleSites+' of '+r.observedSites+' measured sites have sufficiently close, directional geometry. '+r.direct.matchedTours+' of '+r.direct.motorTours+' direct motor tours and '+r.tunnel.matchedTours+' of '+r.tunnel.motorTours+' hub motor tours crossed an eligible detector.'+(r.inconsistentHours?' '+r.inconsistentHours+' direction-hours were excluded because the modeled direct freight exceeded the observed count.':'');
    counterMethod.textContent='Assumes the observed road count already includes the modeled direct freight. Both maps sample other vehicles from the same residual count after subtracting those crossings. We use directional road sections within '+gateTolerance.maxSnapMetres+' m of a detector. Each motor tour counts when it crosses that section within '+gateTolerance.halfWidthMetres+' m of the projected detector and '+gateTolerance.headingDegrees+'° of its modeled heading. Estimated access links are excluded. One vehicle can cross several counters. Changes apply only to the matched location, direction and hour.';
  }
  function queue(invalidate=false){
    if(invalidate)dirty=true;
    if(!visible||!data||frame)return;
    frame=requestAnimationFrame(()=>{frame=0;if(visible&&data)draw();});
  }
  async function loadMap(){
    container.dataset.basemap='loading';
    try {
      const url=import.meta.env.BASE_URL+'data/plan-basemap';
      const response=await fetch(url+'.json');
      if(!response.ok)throw new Error('Unavailable map metadata');
      const meta=await response.json(),image=new Image();image.src=url+'.webp';await image.decode();
      atlas={...meta,image};container.dataset.basemap='ready';queue(true);
    } catch {
      container.dataset.basemap='unavailable';
      for(const label of container.querySelectorAll('.twin-map-state'))label.textContent='Base map unavailable';
    }
  }
  loadMap();loadCityMap();
  async function loadCityMap(){
    if(cityRequested)return;
    cityRequested=true;
    try{
      const url=import.meta.env.BASE_URL+'data/rail-overview',response=await fetch(url+'.json');
      if(!response.ok)throw new Error('Unavailable aerial metadata');
      const {bounds:[west,south,east,north]}=await response.json();
      const [x,top]=project([west,north]),[right,bottom]=project([east,south]);
      const image=new Image();image.src=url+'.webp';await image.decode();
      // The stored aerial has latitude-linear rows. Warp small strips into Web Mercator.
      const rectified=document.createElement('canvas');rectified.width=image.naturalWidth;rectified.height=Math.ceil(bottom-top);
      const c=rectified.getContext('2d');
      for(let row=0;row<image.naturalHeight;row+=16){
        const next=Math.min(row+16,image.naturalHeight);
        const y=i=>project([west,north+(south-north)*i/image.naturalHeight])[1]-top;
        const y0=Math.round(y(row)),height=Math.round(y(next))-y0;
        c.drawImage(image,0,row,image.naturalWidth,next-row,0,y0,rectified.width,height);
      }
      cityAtlas={image:rectified,x,y:top,width:right-x,height:bottom-top};queue(true);
    }catch{cityRequested=false;} // The regional road map covers the city center as well.
  }
  function viewport(w,h) {
    const b=extent.value==='city'&&cityBorder.length?boundsOf(cityBorder):bounds;
    const scale=Math.min((w-42)/Math.max(75,b[2]-b[0]),(h-44)/Math.max(75,b[3]-b[1]));
    return {scale,x:w/2-(b[0]+b[2])*scale/2,y:h/2-(b[1]+b[3])*scale/2};
  }
  function boundsOf(points){
    const bbox=[Infinity,Infinity,-Infinity,-Infinity];
    for(const [x,y] of points){bbox[0]=Math.min(bbox[0],x);bbox[1]=Math.min(bbox[1],y);bbox[2]=Math.max(bbox[2],x);bbox[3]=Math.max(bbox[3],y);}
    return bbox;
  }
  function drawLine(ctx,path,v,color,width,dashed=false) {
    if(path.length<2)return;
    ctx.beginPath();let last=null;
    for(let i=0;i<path.length;i++){
      const x=path[i][0]*v.scale+v.x,y=path[i][1]*v.scale+v.y;
      if(last&&Math.abs(last[0]-x)+Math.abs(last[1]-y)<1.3&&i<path.length-1)continue;
      if(!last) ctx.moveTo(x,y);else ctx.lineTo(x,y);
      last=[x,y];
    }
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineJoin='round';ctx.setLineDash(dashed?[6,3]:[]);ctx.stroke();ctx.setLineDash([]);
  }
  function background(card,w,h,dpr){
    const bg=card.base;bg.width=Math.round(w*dpr);bg.height=Math.round(h*dpr);
    const c=bg.getContext('2d'),v=viewport(w,h);card.v=v;
    c.scale(dpr,dpr);c.fillStyle='#0b1118';c.fillRect(0,0,w,h);
    const city=extent.value==='city'&&cityAtlas;
    const backdrop=city||atlas;
    if(backdrop){
      c.filter=city?'grayscale(.6) brightness(.42) contrast(1.15)':'blur(4px) invert(1) hue-rotate(180deg) saturate(.4) brightness(.42) contrast(.9)';
      c.globalAlpha=city ? .9 : .85;
      c.drawImage(backdrop.image,backdrop.x*v.scale+v.x,backdrop.y*v.scale+v.y,backdrop.width*v.scale,backdrop.height*v.scale);
      c.globalAlpha=1;c.filter='none';
    }
    if(!city)placeNames(c,ll=>{const q=project(ll);return [q[0]*v.scale+v.x,q[1]*v.scale+v.y];},w,h);
    for(const track of trackLines)drawLine(c,track.path,v,'#8fa59a22',.7);
    drawLine(c,cityBorder,v,'#8fa59a66',1,true);
    for(const road of corridors) {
      const ratio=road[context.period||'am']/road.off;
      if(ratio>1.10)drawLine(c,road.path,v,ratio>1.3?'#ff6b5766':'#f0b42944',ratio>1.3?2:1.5);
    }
    const roadColor=card.key==='direct'?'#ff8a5b30':'#36d39930';
    for(const r of routes[card.key]){
      if(r.type==='shuttle'||(trace&&!r.featured))continue;
      drawLine(c,r.path,v,trace?colors[card.key]:roadColor,trace?2.3:1.1);
    }
    if(card.key==='tunnel'&&row?.path)drawLine(c,row.path.map(project),v,colors.shuttle,3,true);
    const origin=row?.origin;
    const stationNames={'Zürich Altstetten':'Altstetten','Zürich HB':'Zürich HB','Zürich Oerlikon':'Oerlikon'};
    const stationLabels=city?(context.rail?.stations||[]).filter(s=>stationNames[s.name]).map(s=>({xy:s.xy,name:stationNames[s.name],color:'#8fa59a'})):[];
    const places=[...stationLabels,{xy:origin&&[origin.lon,origin.lat],name:'Consolidation hub',color:'#cfe0d7'},

      ...(trace&&storePoint?[{xy:storePoint,name:example.name,color:'#3c2526'}]:[])];
    for(const place of places){
      if(!place.xy?.every(Number.isFinite))continue;
      const p=project(place.xy),x=p[0]*v.scale+v.x,y=p[1]*v.scale+v.y;
      if(x<0||y<0||x>w||y>h)continue;
      c.fillStyle=place.color;c.strokeStyle='#0b1118';c.lineWidth=2;c.beginPath();c.arc(x,y,4,0,2*Math.PI);c.fill();c.stroke();
      c.font='600 11px Inter, sans-serif';
      const width=c.measureText(place.name).width+10,labelX=clamp(x-width/2,3,w-width-3),labelY=clamp(y-24,4,h-19);
      c.fillStyle='#0b1118e6';c.fillRect(labelX,labelY,width,16);c.fillStyle=place.color;c.fillText(place.name,labelX+5,labelY+12);
    }
  }
  function dot(ctx,v,p,color,r,outline=false,shape='circle'){
    const x=p[0]*v.scale+v.x,y=p[1]*v.scale+v.y;
    ctx.beginPath();
    if(shape==='bike'){ctx.moveTo(x,y-r-1);ctx.lineTo(x+r,y+r);ctx.lineTo(x-r,y+r);ctx.closePath();}
    else if(shape==='shuttle'){ctx.moveTo(x,y-r);ctx.lineTo(x+r,y);ctx.lineTo(x,y+r);ctx.lineTo(x-r,y);ctx.closePath();}
    else ctx.arc(x,y,r,0,2*Math.PI);
    ctx.fillStyle=color;ctx.fill();
    if(outline){ctx.strokeStyle='#0b1118';ctx.lineWidth=1.4;ctx.stroke();}
  }
  function train(ctx,v,t){
    const x=t.p[0]*v.scale+v.x,y=t.p[1]*v.scale+v.y;
    const bearing=t.bearing*Math.PI/180,dx=Math.sin(bearing)*2.5,dy=-Math.cos(bearing)*2.5;
    ctx.beginPath();ctx.moveTo(x-dx,y-dy);ctx.lineTo(x+dx,y+dy);
    ctx.lineCap='round';ctx.strokeStyle='#0b1118';ctx.lineWidth=4;ctx.stroke();
    ctx.strokeStyle='#b49cff';ctx.lineWidth=2.2;ctx.stroke();ctx.lineCap='butt';
  }
  // Our hub: pulsing rings, a flash for every vehicle that just loaded and left, and a clear label.
  function hubMarker(ctx,v,w,h,card){
    const p=project([row.lon,row.lat]),x=p[0]*v.scale+v.x,y=p[1]*v.scale+v.y;
    const t=performance.now()/1000;
    for(let i=0;i<3;i++){const k=(t/2.4+i/3)%1;ctx.beginPath();ctx.arc(x,y,10+k*46,0,2*Math.PI);ctx.strokeStyle='rgba(54,211,153,'+(0.55*(1-k)).toFixed(3)+')';ctx.lineWidth=2;ctx.stroke();}
    const left=routes.tunnel.filter(r=>r.type!=='shuttle'&&minute>=r.startMinute&&minute-r.startMinute<4);
    for(const r of left){const k=(minute-r.startMinute)/4,q=routePosition(r,minute);if(!q)continue;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(q[0]*v.scale+v.x,q[1]*v.scale+v.y);ctx.strokeStyle='rgba(54,211,153,'+(0.8*(1-k)).toFixed(3)+')';ctx.lineWidth=1.6;ctx.stroke();}
    ctx.shadowColor=HUB;ctx.shadowBlur=18;ctx.fillStyle=HUB;ctx.beginPath();ctx.arc(x,y,9,0,2*Math.PI);ctx.fill();ctx.shadowBlur=0;
    ctx.fillStyle='#0b1118';ctx.fillRect(x-4,y-4,8,8);
    const name=row.siteName||'Our hub';ctx.font='800 10px Inter, sans-serif';const tag='OUR HUB';
    ctx.font='700 12px Inter, sans-serif';const nw=ctx.measureText(name).width;const bw=Math.max(nw,52)+18;
    const bx=clamp(x-bw/2,4,w-bw-4),by=clamp(y-50,4,h-40);
    ctx.fillStyle='#0b1118ee';ctx.strokeStyle=HUB;ctx.lineWidth=1.5;ctx.beginPath();ctx.roundRect?ctx.roundRect(bx,by,bw,34,7):ctx.rect(bx,by,bw,34);ctx.fill();ctx.stroke();
    ctx.fillStyle=HUB;ctx.font='800 9px Inter, sans-serif';ctx.textAlign='center';ctx.fillText(tag,bx+bw/2,by+13);
    ctx.fillStyle='#e8f3ee';ctx.font='700 12px Inter, sans-serif';ctx.fillText(name,bx+bw/2,by+27);ctx.textAlign='left';
    card.hubLeft=left.length;
  }
  let pulse=0;
  function loop(){pulse=0;if(!visible||!data)return;queue();pulse=requestAnimationFrame(loop);}
  function draw(){
    if(!cards[0].canvas.clientWidth||!bounds)return;
    updateCounters();
    const trainData=context.rail?passengerTrainsAt(context.rail,minute):[];
    const trainPoints=trainData.map(t=>({p:project([t.lon,t.lat]),bearing:t.bearing}));
    const cars=[];
    for(const seg of segments){
      const residual=counterResponse?.adjustmentByDirection.get(seg.input.id);
      const section=residual?{...seg.input,series:residual}:seg.input;
      const sampled=sampleTraffic(section,context.traffic,minute,8,context.scenario);
      for(const car of sampled){const point=along(seg,car.progress);if(point)cars.push(point);}
    }
    const dpr=Math.min(window.devicePixelRatio||1,2);
    for(const card of cards){
      const {canvas,ctx}=card,w=canvas.clientWidth,h=canvas.clientHeight;
      if(!ctx||!w||!h)continue;
      if(dirty||canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
        canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);background(card,w,h,dpr);
      }
      ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(card.base,0,0);ctx.scale(dpr,dpr);
      const v=card.v;
      for(const p of cars)dot(ctx,v,p,'#8fa59a55',1.5);
      for(const t of trainPoints)train(ctx,v,t);
      const peak=counterResponse?.largest;
      if(peak&&Math.floor(minute/60)===peak.hour){
        const p=project([peak.lon,peak.lat]),x=p[0]*v.scale+v.x,y=p[1]*v.scale+v.y;
        ctx.beginPath();ctx.arc(x,y,8,0,2*Math.PI);ctx.strokeStyle='white';ctx.lineWidth=4;ctx.stroke();
        ctx.strokeStyle='#a25b1a';ctx.lineWidth=2;ctx.stroke();
      }
      if(card.key==='direct'){
        const inView=([x,y])=>x*v.scale+v.x>=0&&x*v.scale+v.x<=w&&y*v.scale+v.y>=0&&y*v.scale+v.y<=h;
        container.querySelector('.twin-traffic-count').textContent=minute>=1440?'Outside road archive':context.traffic?cars.filter(inView).length+' road markers (1∶8)':'Road observations unavailable';
        container.querySelector('.twin-train-count').textContent=minute>=1440?'Outside rail archive':context.rail?trainPoints.filter(t=>inView(t.p)).length+' passenger trains in view':'Rail observations unavailable';
      }
      let active=0,waves=0;
      if(card.key==='tunnel'&&row&&Number.isFinite(row.lon))hubMarker(ctx,v,w,h,card);
      for(const r of routes[card.key]){
        if(minute<r.startMinute||minute>r.endMinute||(trace&&!r.featured))continue;
        const p=routePosition(r,minute);if(!p)continue;
        if(r.type==='shuttle')waves++;else active++;
        const col=r.type==='shuttle'?colors.shuttle:r.type==='bike'?colors.bike:r.type==='van'?'#36D399':colors[card.key];
        ctx.shadowColor=col;ctx.shadowBlur=8;
        dot(ctx,v,p,col,r.type==='bike'?3.8:r.type==='truck'?5.4:4.6,true,r.type);ctx.shadowBlur=0;
      }
      card.nowN.textContent=active;card.now.textContent=(trace?'on traced tours':'on the road')+(waves?' · '+waves+' in tunnel':'');
      canvas.setAttribute('aria-label',(card.key==='direct'?'Direct truck deliveries':'Tunnel and last-mile deliveries')+' at '+clock(minute)+'. '+active+' active delivery tours and '+waves+' tunnel waves.');
    }
    dirty=false;
  }
  function refreshMethod(){
    container.querySelector('.twin-method').textContent='Both maps use Zürich road counts and Swiss passenger train records from 17 November 2026. Road markers sample roughly one in eight vehicles on sections near counters. Train positions interpolate archived station times. '+(periodNames[context.period]||'Morning peak')+' road delays use September 2025 corridor travel times. Changes apply to the modeled freight orders.';
  }
  function setTrace(active){
    trace=active;traceButton.setAttribute('aria-pressed',String(active));
    traceButton.textContent=active?'Show all tours':'Trace these tours';
    queue(true);
  }
  traceButton.onclick=()=>{
    setTrace(!trace);
    if(trace&&example&&onSeek){
      const arrival=Math.min(example.directArrivalMinute,example.tunnelArrivalMinute);
      if(Number.isFinite(arrival))onSeek(Math.max(0,Math.floor(arrival)-3));
    }
  };
  extent.onchange=()=>{if(extent.value==='city')loadCityMap();queue(true);};
  new ResizeObserver(()=>queue(true)).observe(container);
  return {
    setData(snapshot,selected,statusName='ready'){
      data=snapshot?.impact?.direct&&snapshot?.impact?.tunnel?snapshot:null;
      row=selected;
      content.hidden=!data;status.hidden=!!data;
      if(!data){status.textContent=statusName==='error'?'The delivery comparison could not be calculated.':statusName==='empty'||statusName==='infeasible'||statusName==='unavailable'?'Choose a design with freight demand and distinct tunnel endpoints to compare delivery routes.':'Calculating both delivery scenarios…';return;}
      const exploratory=selected.feasible===false;
      const reason=selected.reasons?.join('. ')||'Design requirements unmet';
      scope.classList.toggle('twin-exploratory',exploratory);
      scope.textContent=(exploratory?'Exploratory · '+reason+'. ':'')+number.format(snapshot.tunnel.totalPallets)+' pallets to 166 stores, delivered both ways';
      example=snapshot.impact.exampleDelivery;examplePanel.hidden=!example;
      storePoint=null;
      if(example){
        const store=snapshot.direct.orders?.find(o=>o.id===example.id);
        const stop=Number.isFinite(example.lon)&&Number.isFinite(example.lat)?example:store;
        if(stop&&Number.isFinite(stop.lon)&&Number.isFinite(stop.lat))storePoint=[stop.lon,stop.lat];
        const address=example.address||example.quarter;
        container.querySelector('.twin-store').textContent=example.name+(address?' · '+address:'');
        const change=example.tunnelLeadMinutes-example.directLeadMinutes;
        container.querySelector('.twin-store-result').textContent='This store waits longest for direct trucks. From order release, its pallets take '+integer.format(example.directLeadMinutes)+' min on average by direct truck and '+integer.format(example.tunnelLeadMinutes)+' min with the tunnel ('+integer.format(Math.abs(change))+' min '+(change>0?'longer':change<0?'shorter':'difference')+').';
      }
      setTrace(false);
      const points=[];
      routes={};
      for(const key of worlds){
        routes[key]=(snapshot[key].routes||[]).map(route=>{
          const path=(route.path||[]).map(project);
          for(const p of path)points.push(p);
          return {...route,path,featured:example?.[key+'RouteIds']?.includes(route.id),timeline:(route.timeline||[]).map(e=>({minute:e.minute,point:project([e.lon,e.lat])}))};
        });
      }
      if(!points.length)points.push(project([8.36,47.32]),project([8.60,47.43]));
      bounds=boundsOf(points);
      for(const card of cards)card.tours.innerHTML=toursHtml(snapshot.impact[card.key]);
      const body=container.querySelector('tbody');body.replaceChildren();
      for(const [key,label,unit] of metrics){
        const row=document.createElement('tr'),base=snapshot.impact.direct[key],test=snapshot.impact.tunnel[key];
        const difference=Number.isFinite(base)&&Number.isFinite(test)?test-base:null;
        const formatter=key==='motorTours'?integer:number;
        const capitalized=unit?' '+unit:'';
        const value=v=>Number.isFinite(v)?formatter.format(v)+capitalized:'—';
        for(const [i,val] of [label,value(base),value(test),(difference>0?'+':'')+value(difference)].entries()){
          const cell=document.createElement(i?'td':'th');cell.textContent=val;
          if(!i)cell.scope='row';
          if(i===3&&Number.isFinite(difference))cell.className=difference<0?'twin-lower':difference>0?'twin-higher':'';
          row.append(cell);
        }
        body.append(row);
      }
      refreshMethod();queue(true);
    },
    setContext(next={}){
      if(next.traffic!==context.traffic)segments=(next.traffic?.corridors||[]).map(input=>({input,...mappedPath(input.path)}));
      if(next.congestion!==context.congestion)corridors=(next.congestion?.corridors||[]).map(c=>({...c,path:c.path.map(project)}));
      if(next.rail!==context.rail){
        cityBorder=(next.rail?.boundary||[]).map(project);
        trackLines=(next.rail?.lines||[]).map(t=>mappedPath(t.path));
      }
      context=next;refreshMethod();queue(true);
    },
    setTime(value){if(Number.isFinite(value)&&value!==minute){minute=value;queue();}},
    setVisible(value){visible=!!value;if(visible){queue(true);cancelAnimationFrame(pulse);pulse=requestAnimationFrame(loop);}},
  };
}
