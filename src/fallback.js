import {loadRailAtlas} from './rail-atlas.js';
import {createRailMarkers} from './rail-markers.js';
import {retailerColors} from './scene-insights.js';
import {loadMapFile, project} from './scene-terrain.js';
import {passengerTrainsAt} from './rail.js';
import {sampleTraffic} from './traffic.js';
import {activeFreightRoutes,describeFreight,freightMinute} from './scene-vehicles.js';

const PAINT = {
  wood:'#1b3438', grass:'#243a3d', farmland:'#283c40', green:'#21353a',
  lake:'#164958', river:'#205567', water:'#1f4653', contour:'#354955',
  service:'#31434e', path:'#344651', minor:'#3f515d', tertiary:'#495d69',
  secondary:'#526975', primary:'#657c88', motorway:'#70828a', trunk:'#687e87',
  rail:'#465561', transit:'#41525d', roof0:'#475c68', roof1:'#536974', roof2:'#697d86'
};
const ROAD_TYPES=['service','path','transit','rail','minor','tertiary','secondary','primary','trunk','motorway'];
const ROOF_TYPES=['roof0','roof1','roof2'];
const ROAD_WIDTH={service:.42,path:.45,transit:.68,rail:.67,minor:.65,tertiary:.9,secondary:1.05,primary:1.30,trunk:1.46,motorway:1.55};
const MODEL_COLOR={truck:'#6ee1de',van:'#efad68',bike:'#b8e685',shuttle:'#aa92ff'};
const MODEL_NAME={truck:'Electric truck',van:'Electric van',bike:'Cargo e-bike',shuttle:'Freight shuttle'};
const DISTRICTS=[
  ['ALTSTETTEN',8.482,47.390],['WIEDIKON',8.508,47.369],['WIPKINGEN',8.529,47.404],
  ['ZÜRICHBERG',8.574,47.386],['SEEFELD',8.558,47.352],['HÖNGG',8.491,47.407],
  ['SCHWAMENDINGEN',8.578,47.411],['ZÜRICHSEE',8.562,47.332]
].map(([text,lon,lat])=>[text,...project(lon,lat)]);
const ANGLE=-.18, COS=Math.cos(ANGLE), SIN=Math.sin(ANGLE), TILT=.76;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const rotate=([x,z])=>[COS*x-SIN*z,(SIN*x+COS*z)*TILT];
const unrotate=([x,y])=>[x*COS+y/TILT*SIN,-x*SIN+y/TILT*COS];

function makeBatches() {
  const tiles=new Map();
  const add=(style,rings,closed)=>{
    const ref=rings[0]?.[0];
    if(!ref) return;
    const tileKey=Math.floor(ref[0]/700)+','+Math.floor(ref[1]/700);
    let tile=tiles.get(tileKey);
    if(!tile){tile={bounds:[Infinity,Infinity,-Infinity,-Infinity],paths:{}};tiles.set(tileKey,tile);}
    const path=tile.paths[style] ||= new Path2D();
    const bounds=tile.bounds;
    for(const ring of rings){
      if(!ring.length) continue;
      path.moveTo(ring[0][0],ring[0][1]);
      for(let i=0;i<ring.length;i++){
        const [x,z]=ring[i];
        if(i)path.lineTo(x,z);
        bounds[0]=Math.min(bounds[0],x); bounds[1]=Math.min(bounds[1],z);
        bounds[2]=Math.max(bounds[2],x); bounds[3]=Math.max(bounds[3],z);
      }
      if(closed)path.closePath();
    }
  };
  return {tiles,add};
}

function buildCartography(raw) {
  const batches=makeBatches();
  for(const [kind,...rings] of raw.green)batches.add(['grass','farmland','wood'].includes(kind)?kind:'green',rings,true);
  for(const [kind,...rings] of raw.water)if(kind!=='swimming_pool')batches.add(kind==='lake' || kind==='river'?kind:'water',rings,true);
  for(const [,line] of raw.contours)batches.add('contour',[line],false);
  for(const [kind,line] of raw.roads)batches.add(ROAD_TYPES.includes(kind)?kind:'minor',[line],false);
  const buildings=makeBatches();
  function addBuildings(list,out){
    for(const [height,ring] of list) out.add(height>22?'roof2':height>10?'roof1':'roof0',[ring],true);
  }
  addBuildings(raw.buildings,buildings);
  const e=raw.elevation;
  const shade=document.createElement('canvas');shade.width=e.nx;shade.height=e.nz;
  const c=shade.getContext('2d'),pixels=c.createImageData(e.nx,e.nz);
  for(let j=0;j<e.nz;j++)for(let i=0;i<e.nx;i++){
    const k=j*e.nx+i;
    const slope=(e.heights[k]-e.heights[j*e.nx+Math.max(0,i-1)])*.22+
      (e.heights[k]-e.heights[Math.max(0,j-1)*e.nx+i])*.27;
    const light=clamp(slope,-12,15);
    pixels.data.set([27+light,43+light,54+light,255],4*k);
  }
  c.putImageData(pixels,0,0);
  return {batches,buildings,shade,e,addBuildings};
}

function positionAt(route,minute){
  const ts=route.timeline;
  if(!ts.length)return null;
  let lo=0,hi=ts.length-1;
  while(lo<hi){const m=(lo+hi)>>1;if(ts[m].minute<minute)lo=m+1;else hi=m;}
  const b=ts[lo],a=ts[Math.max(0,lo-1)];
  const f=clamp((minute-a.minute)/(b.minute-a.minute||1),0,1);
  const coords=project(a.lon+(b.lon-a.lon)*f,a.lat+(b.lat-a.lat)*f);
  return {coords,heading:b.lon-a.lon||route.heading};
}

export async function createFallback(element,{data,onSelectHub,onSelectPOI,onRailSelect}) {
  const raw=await loadMapFile('map-city.json.gz');
  const map=buildCartography(raw);
  const canvas=document.createElement('canvas');
  canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab';
  canvas.setAttribute('aria-label','Zürich street map with simulated delivery vehicles and hub locations');
  element.replaceChildren(canvas);
  const ctx=canvas.getContext('2d',{alpha:false});
  const cache=document.createElement('canvas');
  const bg=cache.getContext('2d',{alpha:false});
  let width=1,height=1,dpr=1,scale=1,cacheCenter=null,cacheScale=0;
  let mode='city',focus='truck',fraction=0,result=null,routes=[],scheduled=0,disposed=false;
  let zoomFactor=1,center=[-1550,-410],hitboxes=[],followId=null;
  const layers={stores:true,hubs:true,routes:true,buildings:true,traffic:true,rail:true,congestion:true,poi:true,demand:false};
  let atlas=null,loadingAtlas=false;
  let transport={},ambientMinute=480,roadPaths=[],railPaths=[],railFocus=null,autoFocus=null,lastSecond=null,trains=[],boundary=null,railBounds=null;
  let corridors=[],congestionData=null,period='am',chosenCorridor=null,poi=null,retail=[],pois=[],chain=null,plan=null,pick=null;
  const trainMarkers=createRailMarkers(element,id=>{
    if(onRailSelect)onRailSelect(id);else{setRailFocus(id);setMode('rail');}
  });
  const stores=data.stores.map(s=>project(s.lon,s.lat));
  const hubs=data.hubs.map(h=>({...h,map:project(h.lon,h.lat)}));
  const icons={};
  for(const id of Object.keys(MODEL_NAME)){
    const image=new Image(); image.onload=queue;
    image.src=import.meta.env.BASE_URL+'models/'+id+'.png';icons[id]=image;
  }
  loadMapFile('map-structures.json.gz').then(list=>{
    if(disposed)return;
    const detailed=makeBatches();map.addBuildings(list,detailed);
    map.buildings=detailed;cacheCenter=null;queue();
  }).catch(()=>{ /* The city layer already includes building footprints. */ });
  function queue(){if(!disposed&&!scheduled)scheduled=requestAnimationFrame(draw);}
  function mainCamera(){
    return Math.min(width/12600,height/8300)*1.18*zoomFactor;
  }
  const toScreen=(p)=>{
    const [u,v]=rotate([p[0]-center[0],p[1]-center[1]]);
    return [width/2+u*scale,height/2+v*scale];
  };
  function visible(group,w,h){
    const radius=Math.hypot(w,h)/(2*scale*TILT);
    const [x,z]=center;
    return [...group.tiles.values()].filter(({bounds:b})=>b[0]<x+radius&&b[2]>x-radius&&b[1]<z+radius&&b[3]>z-radius);
  }
  function paintBase(){
    const cw=Math.ceil(width*1.65),ch=Math.ceil(height*1.70);
    cache.width=Math.ceil(cw*dpr);cache.height=Math.ceil(ch*dpr);
    bg.setTransform(dpr,0,0,dpr,0,0);
    bg.fillStyle='#1b2b36';bg.fillRect(0,0,cw,ch);
    const [u,v]=rotate(center);
    bg.translate(cw/2-u*scale,ch/2-v*scale);
    bg.transform(scale*COS,scale*TILT*SIN,-scale*SIN,scale*TILT*COS,0,0);
    if(mode==='rail-overview'&&atlas){
      bg.drawImage(atlas.image,atlas.x,atlas.z,atlas.w,atlas.h);cacheCenter=[...center];cacheScale=scale;return;
    }
    const {e}=map;
    bg.drawImage(map.shade,e.x,e.z,(e.nx-1)*e.step,(e.nz-1)*e.step);
    const tiles=visible(map.batches,cw,ch);
    const paint=(kind,fill,items=tiles)=>{
      bg.fillStyle=bg.strokeStyle=PAINT[kind];
      for(const tile of items){
        const p=tile.paths[kind];
        if(p){if(fill)bg.fill(p);else bg.stroke(p);}
      }
    };
    for(const type of ['wood','green','grass','farmland','water','lake','river'])paint(type,true);
    bg.lineWidth=.57/scale;bg.globalAlpha=.64;paint('contour',false);bg.globalAlpha=1;
    for(const type of ROAD_TYPES){
      bg.lineWidth=ROAD_WIDTH[type]*clamp(Math.pow(scale/.07,.43),.83,3.5)/scale;
      paint(type,false);
    }
    if(layers.buildings){
      const structures=visible(map.buildings,cw,ch);
      for(const type of ROOF_TYPES) paint(type,true,structures);
    }
    cacheCenter=[...center];cacheScale=scale;
  }
  function base(){
    const delta=cacheCenter?rotate([cacheCenter[0]-center[0],cacheCenter[1]-center[1]]):[Infinity,Infinity];
    const x=delta[0]*scale,y=delta[1]*scale;
    if(!cacheCenter||Math.abs(cacheScale-scale)>scale*.005||Math.abs(x)>width*.30||Math.abs(y)>height*.30) paintBase();
    const off=rotate([cacheCenter[0]-center[0],cacheCenter[1]-center[1]]);
    const cw=cache.width/dpr,ch=cache.height/dpr;
    ctx.drawImage(cache,(width-cw)/2+off[0]*scale,(height-ch)/2+off[1]*scale,cw,ch);
  }
  function fitRect(x,y,w,h,r=4){ctx.beginPath();ctx.roundRect(x,y,w,h,r);}
  function label(txt,x,y,color='#b6cdd7'){
    ctx.font='600 10px system-ui,sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';
    const tw=ctx.measureText(txt).width;fitRect(x,y-9,tw+13,18);
    ctx.fillStyle='rgba(15,32,42,.89)';ctx.fill();ctx.strokeStyle='rgba(125,171,181,.46)';ctx.lineWidth=.7;ctx.stroke();
    ctx.fillStyle=color;ctx.fillText(txt,x+6,y);
  }
  function routeLines(active,following){
    ctx.save();
    const [u,v]=rotate(center);
    ctx.translate(width/2-u*scale,height/2-v*scale);ctx.transform(scale*COS,scale*TILT*SIN,-scale*SIN,scale*TILT*COS,0,0);
    ctx.lineCap='round';ctx.lineJoin='round';
    for(const r of active){
      if(mode==='follow' && r!==following)continue;
      ctx.strokeStyle=MODEL_COLOR[r.type];ctx.globalAlpha=r===following?.94:.66;
      ctx.setLineDash(r.type==='shuttle'?[6/scale,4/scale]:[]);ctx.lineWidth=(r===following?2.7:1.35)/scale;
      ctx.stroke(r.line);
      ctx.globalAlpha=.88;ctx.fillStyle=MODEL_COLOR[r.type];
      const d=(r===following?2.2:1.75)/scale;
      for(const [x,z] of r.callPoints)ctx.fillRect(x-d,z-d,d*2,d*2);
    }
    ctx.restore();
  }
  function time(){return freightMinute(result,fraction); }
  function drawVehicle(type,x,y,heading,w){
    const img=icons[type];
    ctx.save();ctx.translate(x,y);if(heading<0)ctx.scale(-1,1);
    if(img?.complete&&img.naturalWidth){
      const h=w*img.height/img.width;
      ctx.drawImage(img,-w/2,-h*.72,w,h);
    }else{
      ctx.fillStyle=MODEL_COLOR[type];ctx.beginPath();ctx.moveTo(8,0);ctx.lineTo(-5,-4);ctx.lineTo(-3,0);ctx.lineTo(-5,4);ctx.fill();
    }
    ctx.restore();
  }
  function transportPaths(items){
    return (items||[]).map(item=>{
      const points=item.path.map(([lon,lat])=>project(lon,lat));
      const distance=[0],path=new Path2D();
      points.forEach(([x,y],i)=>{
        if(i){path.lineTo(x,y);const a=points[i-1];distance.push(distance[i-1]+Math.hypot(a[0]-x,a[1]-y));}
        else path.moveTo(x,y);
      });
      return {item,path,points,distance};
    });
  }
  function along(corridor,p){
    const {distance,points}=corridor;
    const s=p*distance.at(-1);
    let lo=1,hi=distance.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(distance[mid]<s)lo=mid+1;else hi=mid;}
    const a=points[lo-1],b=points[lo],f=(s-distance[lo-1])/(distance[lo]-distance[lo-1]||1);
    return [[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f],Math.atan2(b[1]-a[1],b[0]-a[0])];
  }
  function geoPath(points,closed=false){
    const path=new Path2D();
    for(const [i,p] of points.entries()){
      const [x,z]=project(...p);if(i)path.lineTo(x,z);else path.moveTo(x,z);
    }
    if(closed)path.closePath();return path;
  }
  function mapTransform(){
    const [u,v]=rotate(center);
    ctx.translate(width/2-u*scale,height/2-v*scale);ctx.transform(scale*COS,scale*TILT*SIN,-scale*SIN,scale*TILT*COS,0,0);
  }
  function drawEstimates(){
    if(mode!=='city'&&mode!=='traffic')return;
    if(layers.congestion){
      ctx.save();mapTransform();
      for(const c of corridors){
        const value=c.item[period]/c.item.off;if(!(value>0))continue;
        const chosen=String(c.item.id)===String(chosenCorridor);
        if(chosen){ctx.globalAlpha=1;ctx.strokeStyle='#e9ecde';ctx.lineWidth=6/scale;ctx.stroke(c.path);}
        ctx.strokeStyle=value<=1.1?'#54bfac':value<=1.3?'#f0b459':'#fa7366';
        ctx.globalAlpha=chosen?.98:.75;ctx.lineWidth=(chosen?3.5:2.4)/scale;ctx.stroke(c.path);
      }
      ctx.restore();
    }
    if(mode!=='city')return;
    if(plan){
      ctx.save();mapTransform();
      for(const p of plan.paths||[]){
        ctx.setLineDash([6/scale,4/scale]);ctx.strokeStyle=p.selected?'#e69bdd':'#aba1b0';
        ctx.lineWidth=(p.selected?3:1.5)/scale;if(p.path)ctx.stroke(geoPath(p.path));
      }
      ctx.restore();
      if(plan.hub){const [x,y]=toScreen(project(plan.hub.lon,plan.hub.lat));label(plan.hub.name,x,y,'#f1c9ea');}
    }
    for(const [rows,visible,isRetail] of [[pois,layers.poi,false],[retail,layers.demand,true]]){
      if(!visible)continue;
      for(const p of rows){
        if(isRetail&&chain&&chain!=='all'&&p.chain!==chain)continue;
        const [x,y]=toScreen(p.map);
        if(x<0||x>width||y<0||y>height)continue;
        const r=isRetail?clamp(2+Math.sqrt(p.palletsPerDay||p.eligible||0),3,10):2;
        ctx.fillStyle=isRetail?(retailerColors[p.chain]||retailerColors.Other):'#b6b2f1';ctx.globalAlpha=isRetail?.89:.60;
        if(isRetail){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();}
        else{ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);ctx.fillRect(-r,-r,2*r,2*r);ctx.restore();}
        if(poi!=null&&String(p.id)===String(poi)){ctx.strokeStyle='#fff1bb';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,r+4,0,Math.PI*2);ctx.stroke();}
        if(isRetail)hitboxes.push({poi:p,minX:x-r-2,maxX:x+r+2,minY:y-r-2,maxY:y+r+2});
      }
    }
    ctx.globalAlpha=1;
  }
  function mobility(trains){
    if(layers.rail || mode==='traffic'){
      ctx.save();
      const [u,v]=rotate(center);
      ctx.translate(width/2-u*scale,height/2-v*scale);ctx.transform(scale*COS,scale*TILT*SIN,-scale*SIN,scale*TILT*COS,0,0);
      if(layers.rail){
        for(const {item,path} of railPaths){
          if(mode==='rail-overview'){ctx.strokeStyle='#91aabe';ctx.globalAlpha=.42;}
          else{ctx.globalAlpha=mode==='rail'?.70:.19;ctx.strokeStyle=item.color||'#91aabe';}
          ctx.lineWidth=(mode==='rail'?2.3:1.15)/scale;ctx.stroke(path);
        }
      }
      if(mode==='rail-overview'&&layers.rail&&boundary){
        ctx.strokeStyle='#c1d6c6';ctx.globalAlpha=.78;ctx.lineWidth=1/scale;ctx.setLineDash([5/scale,4/scale]);ctx.stroke(boundary);ctx.setLineDash([]);
      }
      if(mode==='traffic'&&layers.traffic){
        ctx.lineWidth=2.8/scale;ctx.strokeStyle='#e9bd74';ctx.globalAlpha=.66;
        for(const c of roadPaths)ctx.stroke(c.path);
      }
      ctx.restore();
    }
    if(layers.traffic && transport.traffic){
      for(const c of roadPaths){
        const [cx,cy]=toScreen(c.points[Math.floor(c.points.length/2)]);
        const reach=c.distance.at(-1)*scale;
        if(cx < -reach || cx>width+reach || cy < -reach || cy>height+reach)continue;
        for(const motion of sampleTraffic(c.item,transport.traffic,ambientMinute,mode==='traffic'?1:8,result?.scenario)){
          const [position,heading]=along(c,motion.progress),[x,y]=toScreen(position);
          if(x<-10 || x>width+10 || y<-10 || y>height+10)continue;
          const a=heading+ANGLE;ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(Math.sin(a)*TILT,Math.cos(a)));
          const w=(mode==='traffic'?10:5)*(motion.type==='truck'||motion.type==='bus'?1.75:1);
          ctx.fillStyle={car:'#cbd6de',van:'#e5b36b',truck:'#83cbd0',bus:'#c095bb',other:'#d2ceae'}[motion.type];
          fitRect(-w*.5,-w*.21,w,w*.42,w*.10);ctx.fill();
          if(mode==='traffic'){ctx.fillStyle='#3a5668';ctx.fillRect(w*.13,-w*.18,w*.14,w*.36);}
          ctx.restore();
        }
      }
    }
    const markerPos=t=>{
      const [x,y]=toScreen(project(t.lon,t.lat)),a=(t.bearing||0)*Math.PI/180-Math.PI/2+ANGLE;
      return [x,y,Math.atan2(Math.sin(a)*TILT,Math.cos(a))*180/Math.PI];
    };
    trainMarkers.update(trains,mode,markerPos,width,height,layers.rail);
    if(!layers.rail)return;
    for(const train of trains){
      if(train.inCity===false&&mode!=='rail')continue;
      const [x,y]=toScreen(project(train.lon,train.lat));
      if(x<-20||x>width+20||y<-20||y>height+20)continue;
      const a=train.bearing*Math.PI/180 -Math.PI/2 +ANGLE;
      const large=mode==='rail',w=large?28:10;
      ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(Math.sin(a)*TILT,Math.cos(a)));
      for(const ix of [0,1]){
        const left=-1.02*w+w*ix;
        ctx.fillStyle='#e0e5e9';fitRect(left,-w*.16,w*.95,w*.32,w*.09);ctx.fill();
        ctx.fillStyle='#b84c50';ctx.fillRect(left+1,0,w*.86,w*.08);
        ctx.fillStyle='#365166';ctx.fillRect(left+w*.12,-w*.11,w*.65,w*.09);
      }
      ctx.restore();if(large)label(train.line+' · '+train.headsign,x+19,y-15);
    }
  }
  function city(){
    const minute=time(),active=activeFreightRoutes(routes,minute);
    const following=mode==='follow'?active.find(r=>r.type===focus):null;
    describeFreight(canvas,'2D',mode,active,focus);
    if(mode==='follow'&&!following&&followId)reset();
    followId=following?.id;
    if(following){
      const pos=positionAt(following,minute);if(pos)center=pos.coords;
    }
    if(layers.rail&&transport.rail&&lastSecond!==Math.floor(ambientMinute*60)){
      trains=(transport.passengerTrainsAt||passengerTrainsAt)(transport.rail,ambientMinute);lastSecond=Math.floor(ambientMinute*60);
    }
    if(mode==='rail'){
      const inside=trains.filter(t=>t.inCity!==false);
      const train=railFocus!=null?trains.find(t=>String(t.id)===String(railFocus)):
        inside.find(t=>t.id===autoFocus)||inside[0]||trains[0];
      if(train){autoFocus=train.id;center=project(train.lon,train.lat);}
    }
    if(mode==='traffic'){
      const corridor=roadPaths.find(c=>c.item.name==='Manessestrasse')||roadPaths[0];
      if(corridor)center=corridor.points[Math.floor(corridor.points.length/2)];
    }
    scale=following?Math.min(width/1250,height/760)*zoomFactor:
      mode==='rail'||mode==='traffic'?Math.min(width/2200,height/1300)*zoomFactor:
      mode==='rail-overview'?Math.min(width/(railBounds?.w||14500),height/(railBounds?.h||12500))*.90*zoomFactor:mainCamera();
    base();
    if(layers.routes&&['city','follow'].includes(mode))routeLines(active,following);
    hitboxes=[];drawEstimates();mobility(trains);
    if(mode==='rail-overview'||mode==='rail')return;
    if(layers.stores&&mode==='city'){
      ctx.fillStyle='#b0cbd0';ctx.strokeStyle='#233944';ctx.lineWidth=.7;
      ctx.beginPath();const r=mode==='follow'?3.2:1.8;
      for(const p of stores){const [x,y]=toScreen(p);ctx.moveTo(x+r,y);ctx.arc(x,y,r,0,Math.PI*2);}
      ctx.fill();ctx.stroke();
    }
    if(mode==='city'){
      ctx.font='600 9px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      for(const [name,x,z] of DISTRICTS){
        const [u,v]=toScreen([x,z]);
        ctx.strokeStyle='rgba(19,36,45,.78)';ctx.lineWidth=3;ctx.strokeText(name,u,v);
        ctx.fillStyle=name==='ZÜRICHSEE'?'#79a3ac':'#9cabb4';ctx.fillText(name,u,v);
      }
    }
    if(layers.hubs&&mode==='city'){
      for(const h of hubs){
        const [x,y]=toScreen(h.map),selected=h.id===result?.selected?.id;
        if(x<0||x>width||y<0||y>height)continue;
        ctx.save();ctx.translate(x,y);ctx.strokeStyle=selected?'#b6ec95':'#99aeb5';
        ctx.fillStyle=selected?'rgba(168,239,128,.11)':'rgba(144,172,185,.10)';
        ctx.lineWidth=1;ctx.beginPath();ctx.arc(0,0,selected?14:9,0,Math.PI*2);ctx.fill();ctx.stroke();
        ctx.rotate(Math.PI/4);ctx.fillStyle=selected?'#bce88c':'#99beb5';ctx.fillRect(-3.5,-3.5,7,7);ctx.restore();
        const text=h.name.replace('Zürich ','');
        if(mode==='city'||selected)label(text,x+12,y-9,selected?'#c9efa7':'#b6cdcd');
        ctx.font='600 10px system-ui,sans-serif';
        hitboxes.push({id:h.id,minX:x-11,maxX:x+28+ctx.measureText(text).width,minY:y-23,maxY:y+14});
      }
    }
    // Draw every in-service vehicle. The count identifies overlapping dispatches at street scale.
    const groups=new Map();
    for(const r of active){
      if(r.type==='shuttle'||r===following)continue;
      const pos=positionAt(r,minute);if(!pos)continue;
      const [x,y]=toScreen(pos.coords);
      if(x<-20||y<-20||x>width+20||y>height+20)continue;
      drawVehicle(r.type,x,y,pos.heading,mode==='follow'?47:21);
      const key=Math.floor(x/10)+','+Math.floor(y/10);
      const cluster=groups.get(key);if(cluster)cluster.n++;else groups.set(key,{x,y,n:1});
    }
    for(const {x,y,n} of groups.values())if(n>1)label('×'+n,x+5,y-10);
    if(following){
      const pos=positionAt(following,minute);
      if(pos){
        const [x,y]=toScreen(pos.coords);
        drawVehicle(following.type,x,y,pos.heading,100);
        label(following.vehicleId+' · '+following.id,x+30,y-45);
      }
    }
  }
  function tunnel(){
    const minute=time(),active=activeFreightRoutes(routes,minute);
    const route=active.find(r=>r.type==='shuttle');describeFreight(canvas,'2D',mode,active,'shuttle');
    const progress=route?clamp((minute-route.startMinute)/Math.max(.01,route.endMinute-route.startMinute),0,1):0;
    const liningPhase=route?(progress*route.km*1000/4)%1:0;
    const vx=width*.76,vy=height*.38;
    const gradient=ctx.createRadialGradient(vx,vy,1,vx,vy,width*.88);
    gradient.addColorStop(0,'#09131d');gradient.addColorStop(.62,'#223341');gradient.addColorStop(1,'#344453');
    ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height);
    ctx.lineWidth=2;ctx.strokeStyle='#495963';
    // Repeating tunnel lining segments converge towards a fixed vanishing point.
    for(let i=0;i<23;i++){
      const d=(i+1-liningPhase)/24;
      const sx=d*d*width*1.9*zoomFactor,sy=d*d*height*1.51*zoomFactor;
      ctx.strokeStyle='rgba(92,116,128,'+(.24+d*.46)+')';
      ctx.lineWidth=1+2*d;
      ctx.beginPath();ctx.ellipse(vx,vy,sx,sy,0,0,Math.PI*2);ctx.stroke();
      if(d>.22){ctx.fillStyle='#80d8c9';ctx.fillRect(vx-sx*.79,vy-sy*.57,2+14*d,1+d*2);}
    }
    for(const x of [-width*.23,width*.35]){
      ctx.strokeStyle='#8ca1a8';ctx.lineWidth=2.5;ctx.beginPath();ctx.moveTo(vx,vy);ctx.lineTo(x,height+12);ctx.stroke();
    }
    const w=Math.min(width*.43,height*.92)*clamp(zoomFactor,.7,1.7);
    if(route)drawVehicle('shuttle',width*.38,height*.69,1,w);
    const target=result?.selected?.name||'Distribution hub';
    label(target,width*.70,height*.27,'#d2c7fa');
  }
  function draw(){
    scheduled=0;if(disposed)return;
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
    if(mode==='tunnel'){hitboxes=[];tunnel();}else city();
  }
  function resize(){
    const rect=element.getBoundingClientRect();width=Math.max(1,rect.width);height=Math.max(1,rect.height);
    dpr=Math.min(1.7,window.devicePixelRatio||1);canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    cacheCenter=null;queue();
  }
  const observer=new ResizeObserver(resize);observer.observe(element);resize();
  let drag=null;
  function pointerDown(e){
    const rect=canvas.getBoundingClientRect();
    drag={x:e.clientX,y:e.clientY,center:[...center],distance:0,local:[e.clientX-rect.left,e.clientY-rect.top]};
    canvas.setPointerCapture(e.pointerId);
  }
  function pointerMove(e){
    if(!drag)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.distance=Math.hypot(dx,dy);
    if(['city','rail-overview'].includes(mode)&&drag.distance>3){
      const [x,z]=unrotate([dx/scale,dy/scale]);center=[drag.center[0]-x,drag.center[1]-z];
      canvas.style.cursor='grabbing';queue();
    }
  }
  function pointerUp(e){
    if(!drag)return;
    if(drag.distance<5&&e.type!=='pointercancel'){
      const [x,y]=drag.local;
      const hit=hitboxes.find(b=>x>=b.minX&&x<=b.maxX&&y>=b.minY&&y<=b.maxY);
      if(pick&&mode==='city'){
        const [dx,dz]=unrotate([(x-width/2)/scale,(y-height/2)/scale]);
        pick({lon:8.53+(center[0]+dx)/(111320*Math.cos(47.386*Math.PI/180)),lat:47.386-(center[1]+dz)/111180});
      }else if(hit?.poi)onSelectPOI?.(hit.poi);else if(hit)onSelectHub?.(hit.id);
    }
    drag=null;canvas.style.cursor='grab';
  }
  function zoom(amount){zoomFactor=clamp(zoomFactor*amount,.55,18);cacheCenter=null;queue();}
  function wheel(event){event.preventDefault();zoom(Math.exp(-clamp(event.deltaY,-90,90)*.003));}
  canvas.addEventListener('pointerdown',pointerDown);canvas.addEventListener('pointermove',pointerMove);
  canvas.addEventListener('pointerup',pointerUp);canvas.addEventListener('pointercancel',pointerUp);canvas.addEventListener('wheel',wheel,{passive:false});
  function reset(){
    center=mode==='rail-overview'?(railBounds?.center||project(8.538,47.377)):[-1550,-410];
    zoomFactor=1;cacheCenter=null;queue();
  }
  function setRailFocus(id){railFocus=id;autoFocus=null;queue();}
  function setMode(m){
    mode=m;trainMarkers.hide();reset();
    if(m==='rail-overview'&&!atlas&&!loadingAtlas){
      loadingAtlas=true;loadRailAtlas().then(a=>{
        if(!disposed){atlas=a;trainMarkers.setAtlasReady();cacheCenter=null;queue();}
      }).catch(()=>{}).finally(()=>{loadingAtlas=false;});
    }
  }
  function fitPoints(points){
    if(!points?.length)return false;
    const rotated=points.map(rotate),us=rotated.map(p=>p[0]),vs=rotated.map(p=>p[1]);
    const loX=Math.min(...us),hiX=Math.max(...us),loY=Math.min(...vs),hiY=Math.max(...vs);
    center=unrotate([(loX+hiX)/2,(loY+hiY)/2]);mode='city';
    const baseScale=Math.min(width/12600,height/8300)*1.18;
    zoomFactor=clamp(Math.min(width/Math.max(1100,(hiX-loX)*1.16),height/Math.max(850,(hiY-loY)*1.16))/baseScale,.55,18);
    cacheCenter=null;queue();return true;
  }
  return {
    setResult(next){
      result=next;followId=null;
      routes=(next?.routes||[]).map(r=>{
        const line=new Path2D();
        r.path.forEach(([lon,lat],i)=>{const [x,z]=project(lon,lat);if(i)line.lineTo(x,z);else line.moveTo(x,z);});
        const heading=(r.path[1]?.[0]||0)-(r.path[0]?.[0]||0);
        const callPoints=(r.stops||[]).map(s=>project(s.lon,s.lat));
        return {...r,line,heading,callPoints};
      });
      queue();
    },
    setTime(f){fraction=clamp(f,0,1);queue();},setMode,setRailFocus,onRailSelect(fn){onRailSelect=fn;},
    setPickMode(cb){pick=cb;trainMarkers.setPicking(!!cb);queue();},
    setPlanOverlay(data){plan=data;queue();},
    setDemandPoints(d){retail=(d?.stores||[]).map(p=>({...p,map:project(p.lon,p.lat)}));pois=(d?.pois||[]).map(p=>({...p,map:project(p.lon,p.lat)}));queue();},
    setRetailerFilter(v){chain=v;queue();},
    setCongestionData(d,p){if(congestionData!==d){corridors=transportPaths(d?.corridors);congestionData=d;}period=p||'am';queue();},
    focusPOI(id){poi=id;const p=[...retail,...pois].find(p=>String(p.id)===String(id));return p?fitPoints([p.map]):false;},
    focusCorridor(id){
      chosenCorridor=id;const c=corridors.find(v=>String(v.item.id)===String(id));if(!c)return false;
      const e=map.e,local=c.points.filter(([x,z])=>x>=e.x&&x<=e.x+(e.nx-1)*e.step&&z>=e.z&&z<=e.z+(e.nz-1)*e.step);
      return fitPoints(local.length?local:c.points);
    },
    setTransportData(next){
      if(next?.traffic!==transport.traffic)roadPaths=transportPaths(next?.traffic?.corridors);
      if(next?.rail!==transport.rail){
        railPaths=transportPaths(next?.rail?.lines);trainMarkers.setStations(next?.rail);lastSecond=null;
        const b=next?.rail?.boundary;boundary=b?.length?geoPath(b,true):null;
        if(b?.length){
          const rotated=b.map(p=>rotate(project(...p))),xs=rotated.map(p=>p[0]),ys=rotated.map(p=>p[1]);
          const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
          railBounds={center:unrotate([(x0+x1)/2,(y0+y1)/2]),w:x1-x0,h:y1-y0};if(mode==='rail-overview')reset();
        }
      }
      transport=next||{};queue();
    },
    setAmbientTime(minute){ambientMinute=minute;queue();},
    setLayers(next){Object.assign(layers,next);cacheCenter=null;queue();},
    setFocusVehicle(type){focus=type;followId=null;queue();},zoom,reset,
    dispose(){disposed=true;cancelAnimationFrame(scheduled);observer.disconnect();trainMarkers.dispose();canvas.remove();cache.width=cache.height=0;}
  };
}
