import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {loadMapFile,makeTerrain,project} from './scene-terrain.js';
import {activeFreightRoutes,createInstancedFleet,describeFreight,freightMinute,loadVehicles,makeTunnel,modeColors} from './scene-vehicles.js';
import {loadRailAtlas} from './rail-atlas.js';
import {createRailMarkers} from './rail-markers.js';
import {createTransport} from './scene-traffic.js';
import {makeInsights} from './scene-insights.js';
import {createPlanOverlay} from './scene-plan.js';
import {createRadiusTool} from './scene-radius.js';
import {passengerTrainsAt as scheduledTrains} from './rail.js';

const pointsBuffer = (array) => new T.Float32BufferAttribute(array,3);
const vec = (x,y,z) => new T.Vector3(x,y,z);
const clip = (v, lo, hi) => Math.min(hi, Math.max(lo,v));

function pointSprite(){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=48;
  const ctx=canvas.getContext('2d'),gradient=ctx.createRadialGradient(24,24,0,24,24,24);
  gradient.addColorStop(0,'rgba(255,255,255,1)');gradient.addColorStop(.35,'rgba(255,255,255,1)');
  gradient.addColorStop(.55,'rgba(255,255,255,.55)');gradient.addColorStop(1,'rgba(255,255,255,0)');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,48,48);return new T.CanvasTexture(canvas);
}

export async function createScene(element,{data,onSelectHub,onSelectPOI,onRailSelect,onError}){
  const renderer=new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.7));
  renderer.outputColorSpace=T.SRGBColorSpace;
  const canvas=renderer.domElement;canvas.style.cssText='width:100%;height:100%;display:block;touch-action:none;';
  canvas.setAttribute('aria-label','Interactive 3D map of Zürich freight deliveries. Drag to orbit, right-drag to pan, or scroll to zoom.');
  element.append(canvas);
  let map,structures,models;
  try{
    [map,structures,models]=await Promise.all([loadMapFile('map-city.json.gz'),loadMapFile('map-structures.json.gz').catch(()=>null),loadVehicles()]);
  }catch(e){renderer.dispose();canvas.remove();throw e;}
  const world=new T.Scene();world.background=new T.Color('#12222f');world.fog=new T.FogExp2('#142839',.000045);
  const terrain=makeTerrain(map,structures);
  // A city view can replay many vehicle frames between camera moves. Reuse the
  // terrain pass until the camera, backdrop size or building visibility changes.
  const sky=new T.Color('#12222f'),basemap=new T.Scene();basemap.background=sky;basemap.fog=world.fog;basemap.add(terrain.group);
  const baseTarget=new T.WebGLRenderTarget(1,1,{samples:2});
  baseTarget.texture.colorSpace=T.SRGBColorSpace;
  const quadScene=new T.Scene(),quadCamera=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:baseTarget.texture,depthTest:false,depthWrite:false}));
  quadScene.add(quad);let cachedCamera='',backdropDirty=true;world.background=null;
  const cityFog=world.fog;
  const {height}=terrain;
  let trainFunction=scheduledTrains,ambientMinute=null,ambientDirty=true,transportState=null;
  const transport=createTransport(height,(dataset,m)=>trainFunction?.(dataset,m)||[]);
  world.add(transport.group);
  let railBoundary=null,trainMarkers=null,railDataset=null;
  const setTransportData=({traffic,rail,passengerTrainsAt})=>{
    if(passengerTrainsAt)trainFunction=passengerTrainsAt;
    if(rail&&railDataset!==rail){railDataset=rail;railBoundary=rail.boundary;trainMarkers?.setStations(rail);}
    transport.setData({traffic,rail});ambientDirty=true;status.first=true;
  };
  function point(lon,lat,above=0){
    const [x,z]=project(lon,lat);
    return vec(x,height(x,z)+above,z);
  }
  const light=new T.HemisphereLight('#e7f8ff','#899b9b',2.15);
  const sun=new T.DirectionalLight('#fff2da',2.45);sun.position.set(-7,16,6);world.add(light,sun);
  const camera=new T.PerspectiveCamera(39,1,3,100000);
  const controls=new OrbitControls(camera,canvas);
  controls.enableDamping=true;controls.dampingFactor=.12;controls.rotateSpeed=.55;controls.zoomSpeed=.85;
  controls.maxPolarAngle=Math.PI*.466;controls.minPolarAngle=.045;
  controls.minDistance=60;controls.maxDistance=28000;
  controls.screenSpacePanning=false;
  let mode='city',current=null,t=0,raf=0,killed=false,focus='truck';
  let layers={routes:true,stores:true,hubs:true,buildings:true,traffic:true,rail:true,congestion:true,demand:false,poi:true};
  const status={first:true};
  if(data.traffic||data.rail)setTransportData({traffic:data.traffic,rail:data.rail});
  const overlay=document.createElement('div');
  overlay.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none;user-select:none;z-index:1;';
  element.append(overlay);
  const insights=makeInsights({element,overlay,canvas,height,extent:map.elevation,camera,onSelectPOI});world.add(insights.group);
  insights.visibility(layers,mode);
  const planner=createPlanOverlay({canvas,overlay,element,camera,terrain,extent:map.elevation});world.add(planner.group);
  const radiusTool=createRadiusTool({element,canvas,camera,controls,terrain,planner});world.add(radiusTool.group);
  if(getComputedStyle(element).position==='static')element.style.position='relative';
  function selectRail(id){
    if(onRailSelect)onRailSelect(id);
    else{setRailFocus(id);setMode('rail');}
  }
  trainMarkers=createRailMarkers(element,selectRail);trainMarkers.setStations(railDataset);
  const labels=[];
  function label(text,pos,kind,hub=null){
    const el=document.createElement(hub?'button':'span');
    if(hub)el.type='button';
    el.textContent=text;
    const common='position:absolute;left:0;top:0;white-space:nowrap;will-change:transform,opacity;line-height:1.1;box-sizing:border-box;user-select:none;';
    el.style.cssText=common+(kind==='hub'?
      'font:600 11px/1.15 Inter,Arial,sans-serif;color:#e6f9da;background:#162922e8;border:1px solid #8eaf7199;border-radius:5px;padding:5px 8px;box-shadow:0 2px 7px #0006;pointer-events:auto;cursor:pointer;':
      kind==='water'?'font:italic 500 12px/1.1 Georgia,serif;color:#81b4c0b8;letter-spacing:2px;text-shadow:0 1px 2px #14222c;':
      'font:600 10px/1.1 Inter,Arial,sans-serif;letter-spacing:2px;color:#b2c0cbd9;text-shadow:0 1px 3px #14222d,0 0 6px #15212e;');
    if(hub){el.title='Select '+text;el.addEventListener('click',ev=>{ev.stopPropagation();onSelectHub?.(hub.id);});}
    overlay.append(el);labels.push({el,pos,kind,hub});
  }
  const markers=new T.Group(),hubStyle=new Map();
  data.hubs.forEach((hub,i)=>{
    const p=point(hub.lon,hub.lat,8);
    const root=new T.Group();root.position.copy(p);markers.add(root);
    const color='#b9ec88';
    const halo=new T.Mesh(new T.RingGeometry(101,110,64),new T.MeshBasicMaterial({color,transparent:true,opacity:.54,depthWrite:false,side:T.DoubleSide}));
    halo.rotation.x=-Math.PI/2;halo.position.y=7;root.add(halo);
    const pad=new T.Mesh(new T.CylinderGeometry(52,66,16,6),new T.MeshStandardMaterial({color:'#739b7c',metalness:.13}));pad.position.y=8;root.add(pad);
    const pin=new T.Mesh(new T.CylinderGeometry(4,4,109,8),new T.MeshBasicMaterial({color}));pin.position.y=66;root.add(pin);
    const head=new T.Mesh(new T.OctahedronGeometry(31),new T.MeshStandardMaterial({color,emissive:'#4f7046',metalness:.15}));head.position.y=133;root.add(head);
    const inner=new T.Mesh(new T.CylinderGeometry(55,55,113,32,1,true),new T.MeshBasicMaterial({color,transparent:true,opacity:.055,side:T.DoubleSide,depthWrite:false}));inner.position.y=64;root.add(inner);
    hubStyle.set(hub.id,{root,halo,head});
    label(hub.name,p.clone().add(vec(0,167,0)),'hub',hub);
  });
  world.add(markers);
  for(const [title,lon,lat] of [['ALTSTETTEN',8.481,47.3885],['HÖNGG',8.4912,47.4057],['WIPKINGEN',8.5218,47.4023],['UNTERSTRASS',8.548,47.3983],['AUSSERSIHL',8.521,47.3768],['WIEDIKON',8.5018,47.365],['ALTSTADT',8.5465,47.3761],['ENGE',8.5235,47.3538],['SEEFELD',8.5656,47.3548],['FLUNTERN',8.5767,47.383],['AFFOLTERN',8.498,47.423],['ALBISRIEDEN',8.482,47.368]]){
    label(title,point(lon,lat,58),'district');
  }
  label('Zürichsee',point(8.5559,47.3482,24),'water');

  const storePts=new T.BufferGeometry();
  const sp=[];for(const shop of data.stores){const p=point(shop.lon,shop.lat,44);sp.push(p.x,p.y,p.z);}
  storePts.setAttribute('position',pointsBuffer(sp));
  const sprite=pointSprite();
  const shops=new T.Points(storePts,new T.PointsMaterial({size:5.3,sizeAttenuation:false,color:'#d4e7d9',map:sprite,transparent:true,opacity:.88,depthWrite:false,depthTest:false}));
  shops.renderOrder=5;world.add(shops);
  const routeGroup=new T.Group();world.add(routeGroup);
  let followRoad=null,lastRoad=null;
  function paintFollowRoad(rec){
    if(lastRoad===rec.r.id)return;
    lastRoad=rec.r.id;
    if(followRoad){world.remove(followRoad);followRoad.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});}
    const verts=[],idx=[],edge=[],path=rec.r.path;
    const wide=rec.type==='bike'?2.2:4.2;
    for(let i=1;i<path.length;i++){
      const a=point(...path[i-1],4.3),b=point(...path[i],4.3);
      const dx=b.x-a.x,dz=b.z-a.z,n=Math.hypot(dx,dz)||1,ox=dz/n*wide,oz=-dx/n*wide,k=verts.length/3;
      verts.push(a.x-ox,a.y,a.z-oz,a.x+ox,a.y,a.z+oz,b.x-ox,b.y,b.z-oz,b.x+ox,b.y,b.z+oz);
      idx.push(k,k+1,k+2,k+2,k+1,k+3);
      edge.push(a.x-ox,a.y+.03,a.z-oz,b.x-ox,b.y+.03,b.z-oz,a.x+ox,a.y+.03,a.z+oz,b.x+ox,b.y+.03,b.z+oz);
    }
    const geom=new T.BufferGeometry();geom.setAttribute('position',pointsBuffer(verts));geom.setIndex(idx);
    followRoad=new T.Group();followRoad.add(new T.Mesh(geom,new T.MeshBasicMaterial({color:'#43545c',side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1})));
    const edgeGeom=new T.BufferGeometry();edgeGeom.setAttribute('position',pointsBuffer(edge));
    followRoad.add(new T.LineSegments(edgeGeom,new T.LineBasicMaterial({color:'#809299'})));world.add(followRoad);
  }
  const fleet=new T.Group();world.add(fleet);
  const fleetInstances=createInstancedFleet(fleet,models),pose=new T.Object3D();
  const shadow=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:sprite,color:'#10181c',opacity:.70,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
  shadow.rotation.order='YXZ';shadow.rotation.x=-Math.PI/2;shadow.visible=false;world.add(shadow);
  const loadCart=new T.Group();
  const cartItem=(dims,pos,tone)=>{const mesh=new T.Mesh(new T.BoxGeometry(...dims),new T.MeshStandardMaterial({color:tone,roughness:.8}));mesh.position.set(...pos);loadCart.add(mesh);};
  cartItem([1.2,.16,.8],[0,.2,0],'#887965');
  for(const a of [-.28,.28])for(const b of [-.19,.19])cartItem([.51,.54,.34],[a,.56,b],'#bb9a69');
  cartItem([.77,.42,.5],[0,1.03,0],'#c8af7d');loadCart.visible=false;world.add(loadCart);
  const trench=makeTunnel(models.shuttle);
  const tunnelCamera=new T.PerspectiveCamera(43,1,.06,300);

  function frameCity(){
    const width=element.clientWidth||600,hh=element.clientHeight||480;
    // Centre between the city and our hub so the hub is always in the first view.
    const hub=planner.hubPoint?.(),look=point(8.532,47.3781,6);if(hub){look.lerp(hub,.45);}
    const distance=Math.max(7400,9000/(width/hh));
    const offset=vec(.13,.70,.71).normalize().multiplyScalar(distance);
    controls.target.copy(look);camera.position.copy(look).add(offset);controls.update();
  }
  function frameRail(){
    const coords=railBoundary?.length?railBoundary:[[8.45,47.318],[8.626,47.435]];
    const pts=coords.map(([lon,lat])=>project(lon,lat));
    const xs=pts.map(p=>p[0]),zs=pts.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),z0=Math.min(...zs),z1=Math.max(...zs);
    const x=(x0+x1)/2,z=(z0+z1)/2;
    const aspect=(element.clientWidth||1)/(element.clientHeight||1);
    const distance=1.13*Math.max((x1-x0)/aspect,z1-z0)/(2*Math.tan(camera.fov*Math.PI/360));
    controls.target.set(x,height(x,z),z);camera.position.copy(controls.target).add(vec(0,.998,.062).multiplyScalar(distance));controls.update();
  }
  frameCity();

  const routeMaterials=new Map(),callMaterials=new Map();
  function callsFor(route){
    if(!route.stops?.length)return null;
    const positions=[];
    for(const stop of route.stops){const p=point(stop.lon,stop.lat,24);positions.push(p.x,p.y,p.z);}
    const geometry=new T.BufferGeometry();geometry.setAttribute('position',pointsBuffer(positions));
    if(!callMaterials.has(route.type))callMaterials.set(route.type,new T.PointsMaterial({color:modeColors[route.type],size:3.5,sizeAttenuation:false,depthTest:false,depthWrite:false}));
    const dots=new T.Points(geometry,callMaterials.get(route.type));dots.name='Delivery calls / '+route.id;dots.visible=false;dots.renderOrder=9;routeGroup.add(dots);return dots;
  }
  function lineFor(route){
    const points=route.path||[],positions=[];
    if(points.length<2)return null;
    let a=point(...points[0],22);
    for(let j=1;j<points.length;j++){
      const b=point(...points[j],22);positions.push(a.x,a.y,a.z,b.x,b.y,b.z);a=b;
    }
    if(!routeMaterials.has(route.type)){
      const shuttle=route.type==='shuttle';
      const mat=new LineMaterial({color:modeColors[route.type],linewidth:shuttle?1.8:1.55,transparent:true,opacity:shuttle?.58:.75,depthTest:mode==='follow',depthWrite:false});
      mat.resolution.set(Math.max(1,element.clientWidth),Math.max(1,element.clientHeight));routeMaterials.set(route.type,mat);
    }
    const geo=new LineSegmentsGeometry();geo.setPositions(positions);
    const line=new LineSegments2(geo,routeMaterials.get(route.type));line.name='Active tour / '+route.id;line.renderOrder=8;line.visible=false;routeGroup.add(line);return line;
  }
  const resources=new Map();
  function trackPos(tr,minute) {
    const a=tr.track;
    if(!a.length)return null;
    let lo=0,hi=a.length-1;
    while(lo+1<hi){const m=(lo+hi)>>1;if(a[m].minute<=minute)lo=m;else hi=m;}
    const p=a[lo],q=a[Math.min(lo+1,a.length-1)],f=clip((minute-p.minute)/Math.max(.0001,q.minute-p.minute),0,1);
    return {p:p.point.clone().lerp(q.point,f),angle:tr.angles[lo],stationary:minute>p.minute&&minute<q.minute&&q.minute-p.minute>.75&&p.point.distanceToSquared(q.point)<2,dwell:f};
  }
  function setResult(result){
    current=result;
    for(const ch of [...routeGroup.children]){ch.geometry.dispose();routeGroup.remove(ch);}
    resources.clear();
    const all=result.routes||[];fleetInstances.configure(all);openingStock=computeOpeningStock(all);lastStockMinute=null;
    for(const r of all){
      let track=(r.timeline||[]).map(e=>({minute:e.minute,point:point(e.lon,e.lat)}));
      if(!track.length)track=(r.path||[]).map((p,j)=>({minute:r.startMinute+j/Math.max(1,r.path.length-1)*(r.endMinute-r.startMinute),point:point(...p)}));
      const angles=new Array(track.length);
      let angle=0;
      for(let j=track.length-1;j>=0;j--){
        const pt=track[j].point,nt=track[Math.min(track.length-1,j+1)].point;
        if(Math.abs(nt.x-pt.x)+Math.abs(nt.z-pt.z)>.01)angle=Math.atan2(nt.x-pt.x,nt.z-pt.z);
        angles[j]=angle;
      }
      resources.set(r.id,{r,type:r.type,track,angles,line:lineFor(r),calls:callsFor(r)});
    }
    for(const [id,marker] of hubStyle){marker.root.scale.setScalar(id===result.selected?.id?1.25:.75);}
    for(const item of labels.filter(x=>x.hub)){
      const chosen=item.hub.id===result.selected?.id;
      item.el.style.borderColor=chosen?'#b9ec88':'#70867b';item.el.style.color=chosen?'#d9f6bd':'#c9d5ca';
      item.el.style.fontWeight=chosen?'700':'500';item.el.textContent=item.hub.name;
    }
    const sel=result.selected,ref=sel&&(data.hubs.find(h=>h.id===sel.id)||sel);if(ref&&Number.isFinite(ref.lon))planner.setFallbackHub({lon:ref.lon,lat:ref.lat,name:ref.name||sel.name});
    status.first=true;lastRoad=null;
  }

  let lastStockMinute=null,openingStock=0;
  // Pallets already waiting at the start of the day, so the stack never goes negative.
  function computeOpeningStock(routes){
    const ev=[];for(const r of routes){if(r.type==='shuttle')ev.push([r.endMinute,r.pallets||0]);else ev.push([r.startMinute,-(r.pallets||0)]);}
    ev.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);let run=0,low=0;for(const [,d] of ev){run+=d;low=Math.min(low,run);}return -low;
  }
  function activeMinute(){return freightMinute(current,t);}
  function drawFleet(){
    if(!current)return;
    shadow.visible=false;loadCart.visible=false;
    const minute=activeMinute();
    const active=activeFreightRoutes(current.routes||[],minute);
    describeFreight(canvas,'3D',mode,active,focus);
    fleetInstances.clear();
    for(const rec of resources.values()){if(rec.line)rec.line.visible=false;if(rec.calls)rec.calls.visible=false;}
    if(followRoad)followRoad.visible=false;
    if(mode==='rail-overview'||mode==='rail'||mode==='tunnel')return;
    // Pallets at the hub: delivered by tunnel waves, taken away by each departing vehicle.
    let stock=openingStock,departed=false;
    for(const r of current.routes||[]){
      if(r.type==='shuttle'){if(minute>=r.endMinute)stock+=r.pallets||0;}
      else if(minute>=r.startMinute){stock-=r.pallets||0;if(lastStockMinute!=null&&r.startMinute>lastStockMinute&&r.startMinute<=minute)departed=true;}
    }
    lastStockMinute=minute;planner.setStock(stock,departed);
    const tracked=mode==='follow'?active.find(r=>r.type===focus):null;
    if(mode==='follow'&&!tracked && (status.first||status.followId)){
      status.followId=null;status.first=false;terrain.cutaway(0,0,-1);frameCity();
    }
    const cameraDistance=camera.position.distanceTo(controls.target);
    for(const route of active){
      const rec=resources.get(route.id);
      const showRoute=mode!=='follow'||route===tracked;
      if(rec.line)rec.line.visible=showRoute;
      if(rec.calls)rec.calls.visible=showRoute;
      if(rec.type==='shuttle')continue;
      const loc=trackPos(rec,minute);if(!loc)continue;
      const scale=mode!=='city'?1.45:clip(cameraDistance/30,7,190)/(rec.type==='bike'?2.7:rec.type==='van'?5:8);
      const v=pose;v.position.copy(loc.p);v.position.y+=mode!=='city'?4.6:48;
      v.scale.setScalar(scale);v.rotation.y=loc.angle;v.updateMatrix();fleetInstances.place(rec.type,v.matrix);
      if(mode==='follow'&&route===tracked){
        shadow.visible=true;shadow.position.copy(v.position);shadow.position.y+=.08;shadow.rotation.y=loc.angle;
        const length=rec.type==='truck'?8:rec.type==='van'?5:2.7;
        shadow.scale.set((rec.type==='bike'?1.25:2.9)*scale,length*scale*1.1,1);
        if(loc.stationary&&rec.type!=='bike'){
          loadCart.visible=true;const travel=.8+loc.dwell*3.5;
          const rel=vec(travel,.05,-length*.5-.8).multiplyScalar(scale).applyAxisAngle(vec(0,1,0),loc.angle);
          loadCart.position.copy(v.position).add(rel);loadCart.scale.setScalar(scale);loadCart.rotation.y=loc.angle;
        }
        const target=v.position.clone();target.y+=rec.type==='bike'?1.2:2.2;
        paintFollowRoad(rec);if(followRoad)followRoad.visible=layers.routes;
        const radius=rec.type==='bike'?24:62;terrain.cutaway(v.position.x,v.position.z,radius);
        if(status.first||status.followId!==rec.r.id){
          status.followId=rec.r.id;
          const shift=rec.type==='bike'?.28:rec.type==='van'?.53:.70;
          const offset=vec(-25,17,35).multiplyScalar(shift);offset.applyAxisAngle(vec(0,1,0),loc.angle);
          camera.position.copy(target).add(offset);controls.target.copy(target);status.first=false;
        }else{
          const delta=target.sub(controls.target);camera.position.add(delta);controls.target.add(delta);
        }
      }
    }
  }

  let atlasMesh=null,loadingAtlas=false;
  function updateAtlas(){
    if(atlasMesh){
      atlasMesh.visible=mode==='rail-overview';terrain.group.visible=!atlasMesh.visible;
    }else if(mode==='rail-overview'&&!loadingAtlas){
      loadingAtlas=true;
      loadRailAtlas().then(({image,x,z,w,h})=>{
        if(killed)return;
        const texture=new T.Texture(image);texture.colorSpace=T.SRGBColorSpace;texture.needsUpdate=true;
        texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
        atlasMesh=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map:texture,fog:false}));
        atlasMesh.rotation.x=-Math.PI/2;atlasMesh.position.set(x+w/2,-30,z+h/2);
        basemap.add(atlasMesh);trainMarkers.setAtlasReady();backdropDirty=true;updateAtlas();
      }).catch(()=>{}).finally(()=>{loadingAtlas=false;});
    }
  }
  function setMode(val){
    if(!['city','follow','tunnel','traffic','rail','rail-overview'].includes(val))return;
    mode=val;status.first=true;controls.enabled=mode!=='tunnel';backdropDirty=true;insights.visibility(layers,mode);planner.setMode(mode);radiusTool.setMode(mode);
    trainMarkers.hide();world.fog=mode==='rail-overview'?null:cityFog;basemap.fog=world.fog;
    if(mode==='city'||mode==='rail-overview'){basemap.add(terrain.group);world.background=null;}
    else{world.add(terrain.group);world.background=sky;}
    updateAtlas();ambientDirty=true;terrain.cutaway(0,0,-1);routeGroup.position.y=mode==='follow'?-16:0;
    if(followRoad)followRoad.visible=mode==='follow';
    routeGroup.visible=layers.routes&&['city','follow'].includes(mode);
    for(const m of routeMaterials.values())m.depthTest=mode==='follow';
    markers.visible=layers.hubs&&mode==='city';shops.visible=layers.stores&&mode==='city';
    controls.maxDistance=mode==='rail-overview'?65000:28000;
    if(mode==='city'){controls.minDistance=120;frameCity();}
    if(mode==='rail-overview'){controls.minDistance=120;frameRail();}
    if(['follow','rail','traffic'].includes(mode))controls.minDistance=4;
    overlay.style.display=mode==='city'?'':'none';drawFleet();
  }
  function setRailFocus(id){transport.setRailFocus(id);status.first=true;ambientDirty=true;}
  function setLayers(newLayers){if(newLayers.buildings!==undefined&&newLayers.buildings!==layers.buildings)backdropDirty=true;Object.assign(layers,newLayers);insights.visibility(layers,mode);
    shops.visible=layers.stores&&mode==='city';markers.visible=layers.hubs&&mode==='city';terrain.buildings.visible=layers.buildings;routeGroup.visible=layers.routes&&['city','follow'].includes(mode);if(followRoad)followRoad.visible=layers.routes&&mode==='follow'&&!!status.followId;ambientDirty=true;
  }
  const proj=new T.Vector3();
  function positionLabels(){
    const w=element.clientWidth,h=element.clientHeight;
    const placed=[];
    for(const item of labels){
      proj.copy(item.pos).project(camera);
      const sx=(proj.x+1)*w/2,sy=(1-proj.y)*h/2;
      let show=proj.z<1&&proj.z>0&&sx>32&&sx<w-32&&sy>26&&sy<h-25&&(item.kind!=='hub'||(layers.hubs&&!planner.hasHub()));
      if(show){
        const half=item.kind==='hub'?55:35, vmin=sy-13,vmax=sy+8;
        if(placed.some(([l,r,top,bottom])=>l<sx+half&&r>sx-half&&top<vmax&&bottom>vmin))show=false;
        else placed.push([sx-half,sx+half,vmin,vmax]);
      }
      item.el.style.visibility=show?'visible':'hidden';
      if(show)item.el.style.transform='translate('+sx.toFixed(1)+'px,'+sy.toFixed(1)+'px) translate(-50%,'+(item.kind==='hub'?'-100%':'-50%')+')';
    }
  }
  function resize(){
    const w=Math.max(1,element.clientWidth),h=Math.max(1,element.clientHeight);
    renderer.setSize(w,h,false);const buffer=renderer.getDrawingBufferSize(new T.Vector2());baseTarget.setSize(buffer.x,buffer.y);backdropDirty=true;camera.aspect=w/h;camera.updateProjectionMatrix();tunnelCamera.aspect=w/h;tunnelCamera.updateProjectionMatrix();
    for(const material of routeMaterials.values())material.resolution.set(w,h);insights.resize();planner.resize();
  }
  const observer=new ResizeObserver(resize);observer.observe(element);resize();
  const markerPosition=vec(0,0,0),markerHeading=vec(0,0,0);
  function projectTrain(t){
    const [x,z]=project(t.lon,t.lat),y=height(x,z)+22;
    markerPosition.set(x,y,z).project(camera);
    if(markerPosition.z<-1||markerPosition.z>1)return null;
    const theta=(t.bearing||0)*Math.PI/180;
    markerHeading.set(x+50*Math.sin(theta),y,z-50*Math.cos(theta)).project(camera);
    const w=element.clientWidth,h=element.clientHeight;
    return [(markerPosition.x+1)*w/2,(1-markerPosition.y)*h/2,Math.atan2(-(markerHeading.y-markerPosition.y)*h,(markerHeading.x-markerPosition.x)*w)*180/Math.PI];
  }
  let lastCamera='',prevT=-1,lastMode='',lastResult=null,elapsed=0;
  function render(ms){
    if(killed)return;raf=requestAnimationFrame(render);
    if(document.hidden||element.clientWidth===0||element.clientHeight===0)return;
    const changed=t!==prevT||mode!==lastMode||current!==lastResult;
    const redrawTransport=ambientDirty;
    if(mode==='tunnel'){
      if(changed){
        const minute=activeMinute(),active=activeFreightRoutes(current?.routes||[],minute);
        describeFreight(canvas,'3D',mode,active,'shuttle');
        const rec=active.find(r=>r.type==='shuttle');trench.train.visible=!!rec;
        const frac=rec?clip((minute-rec.startMinute)/Math.max(.01,rec.endMinute-rec.startMinute),0,1):.5;
        // The four-metre lining and 1.9 m ties repeat together every 76 m.
        const z=rec?(frac*rec.km*1000)%76-38:0;trench.train.position.z=z;
        tunnelCamera.position.set(-2.45,2.6,z+6.5);tunnelCamera.lookAt(.13,1.35,z-.45);
        renderer.render(trench.scene,tunnelCamera);
      }
    }else{
      if(changed)drawFleet();
      const camDist=camera.position.distanceTo(controls.target);
      if(changed||ambientDirty){
        transportState=transport.frame(ambientMinute??activeMinute(),mode,camDist,layers.traffic,layers.rail,current?.scenario);
        ambientDirty=false;
        if(transportState&&['traffic','rail'].includes(mode)){
          const {target,angle,name}=transportState;
          if(status.first||status.transportName!==name){
            const offset=mode==='rail'?vec(32,17,34):vec(23,19,22);
            offset.applyAxisAngle(vec(0,1,0),angle);camera.position.copy(target).add(offset);controls.target.copy(target);
            status.first=false;status.transportName=name;
          }else{
            const delta=target.clone().sub(controls.target);camera.position.add(delta);controls.target.add(delta);
          }
          terrain.cutaway(target.x,target.z,mode==='rail'?74:49);
        }
      }
      controls.update();
      const ck=camera.position.toArray().concat(controls.target.toArray()).map(x=>Math.round(x*100)).join(',');
      const pulsing=mode==='city'&&planner.hasHub();if(pulsing){planner.animate(ms);radiusTool.update();}
      markers.visible=layers.hubs&&mode==='city'&&!planner.hasHub();
      if(changed||redrawTransport||lastCamera!==ck||pulsing||ms-elapsed>500){
        if(mode==='city'||mode==='rail-overview'){
          if(ck!==cachedCamera||backdropDirty){
            renderer.setRenderTarget(baseTarget);renderer.render(basemap,camera);renderer.setRenderTarget(null);
            cachedCamera=ck;backdropDirty=false;
          }
          if(mode==='city'){positionLabels();insights.cameraMoved();planner.draw();}
          trainMarkers.update(transport.activeTrains(),mode,projectTrain,element.clientWidth,element.clientHeight,layers.rail);
          renderer.render(quadScene,quadCamera);renderer.autoClear=false;
          renderer.clearDepth();renderer.render(world,camera);renderer.autoClear=true;
        }else renderer.render(world,camera);
        elapsed=ms;lastCamera=ck;
      }
    }
    prevT=t;lastMode=mode;lastResult=current;
  }
  raf=requestAnimationFrame(render);
  function focusCorridor(id){
    const fit=insights.focusCorridor(id);lastResult=null;if(!fit)return false;
    if(mode!=='city')setMode('city');
    const {center,size}=fit;const distance=Math.max(760,1.35*Math.max(size.x/Math.max(.6,camera.aspect),size.z)/(.67));
    controls.target.copy(center);camera.position.copy(center).add(vec(.14,.81,.58).normalize().multiplyScalar(Math.min(24000,distance)));controls.update();return true;
  }
  function focusPOI(id){
    const at=insights.focusPOI(id);if(!at)return false;
    if(mode!=='city')setMode('city');
    controls.target.copy(at);camera.position.copy(at).add(vec(.14,.78,.61).normalize().multiplyScalar(1720));controls.update();lastResult=null;return true;
  }
  return {setResult,setTransportData,setRailFocus,onRailSelect(fn){onRailSelect=fn;},focusCorridor,focusPOI,
    setPlanOverlay(config){planner.setPlanOverlay(config);lastResult=null;},
    setPickMode(callback){trainMarkers.setPicking(!!callback);planner.setPickMode(callback);insights.setPicking(!!callback);for(const l of labels)if(l.hub)l.el.style.pointerEvents=callback?'none':'auto';},
    setCongestionData(d,p){insights.setCongestionData(d,p);lastResult=null;},
    setDemandPoints(d){insights.setDemandPoints(d);radiusTool.setDemand(d);lastResult=null;},
    setRetailerFilter(v){insights.setRetailerFilter(v);lastResult=null;},
    setAmbientTime(minute){if(Number.isFinite(minute)){ambientMinute=minute;ambientDirty=true;}},setTime(v){t=clip(v,0,1);},setMode,setLayers,
    setFocusVehicle(type){focus=type==='bicycle'?'bike':type;status.first=true;prevT=-1;drawFleet();},
    zoom(factor){if(!(factor>0))return;if(mode==='tunnel'){tunnelCamera.fov=clip(tunnelCamera.fov/factor,25,65);tunnelCamera.updateProjectionMatrix();prevT=-1;return;}
      const offset=camera.position.clone().sub(controls.target);offset.setLength(clip(offset.length()/factor,controls.minDistance,controls.maxDistance));camera.position.copy(controls.target).add(offset);controls.update();},
    reset(){setMode('city');},
    dispose(){killed=true;cancelAnimationFrame(raf);observer.disconnect();controls.dispose();fleetInstances.dispose();for(const m of [...routeMaterials.values(),...callMaterials.values()])m.dispose();trainMarkers.dispose();insights.dispose();planner.dispose();radiusTool.dispose();atlasMesh?.material.map.dispose();baseTarget.dispose();quad.geometry.dispose();quad.material.dispose();for(const scene of [world,basemap,trench.scene])scene.traverse(o=>{o.geometry?.dispose();if(o.material)for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();});sprite.dispose();renderer.dispose();overlay.remove();canvas.remove();}
  };
}
