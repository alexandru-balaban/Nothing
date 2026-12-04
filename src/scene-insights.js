import * as T from 'three';
import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {project} from './scene-terrain.js';
import {retailer as classifyRetailer} from './demand.js';

const delayColors = ['#54bfac','#f0b459','#fa7366'];
export const retailerColors={Coop:'#df794c',Migros:'#e8a036',Denner:'#bd5c64',Aldi:'#5b91a6',Lidl:'#7b78a3',Other:'#829085'};
const retailer = (name) => Object.keys(retailerColors).find(k=>String(name||'').toLowerCase().includes(k.toLowerCase()))||'Other';
const validCoord = p=>Number.isFinite(p?.lon)&&Number.isFinite(p?.lat);
function disposeChildren(group){
  for(const m of [...group.children]){group.remove(m);m.geometry?.dispose();m.material?.dispose();}
}
export function makeInsights({element,overlay,canvas,height,extent,camera,onSelectPOI}){
  const group=new T.Group(),traffic=new T.Group(),demand=new T.Group(),pois=new T.Group();group.add(traffic,demand,pois);
  let corridorInfo=null,period='am',selected=null,filter=null,retail=[],points=[],visiblePois=[],poiKey='';
  let layers={congestion:true,demand:false,poi:true},mode='city',fitted=null,pinned=null;
  const hover=document.createElement('span');
  hover.style.cssText='position:absolute;z-index:3;pointer-events:none;max-width:220px;padding:6px 9px;border-radius:4px;background:#11232dee;color:#f4f5ef;font:600 12px/1.3 Inter,Arial,sans-serif;border:1px solid #637a87;box-shadow:0 2px 10px #06101a88;white-space:normal;display:none;';
  const ring=document.createElement('i');
  ring.style.cssText='position:absolute;width:22px;height:22px;border:1.5px solid #fff3c4;border-radius:50%;box-shadow:0 0 0 4px #e9b56839;pointer-events:none;display:none;transform:translate(-50%,-50%);';
  overlay.append(ring,hover);
  const pPos=(lon,lat,above=0)=>{const [x,z]=project(lon,lat);return new T.Vector3(x,height(x,z)+above,z);};
  const valid=(p)=>p.x>=extent.x&&p.x<=extent.x+(extent.nx-1)*extent.step&&p.z>=extent.z&&p.z<=extent.z+(extent.nz-1)*extent.step;
  const registry=new Map();
  function ribbon(pos,color,width,opacity,order){
    if(!pos.length)return;
    const geo=new LineSegmentsGeometry();geo.setPositions(pos);
    const mat=new LineMaterial({color,linewidth:width,transparent:true,opacity,depthWrite:false,depthTest:false});
    mat.resolution.set(element.clientWidth||1,element.clientHeight||1);
    const item=new LineSegments2(geo,mat);item.renderOrder=order;traffic.add(item);
  }
  function colorCorridors(){
    disposeChildren(traffic);registry.clear();if(!corridorInfo)return;
    const colors=[[],[],[]],chosen=[];
    for(const r of corridorInfo.corridors||[]){
      if(!(r.off>0&&r[period]>0)||!r.path?.length)continue;
      const ratio=r[period]/r.off,bucket=ratio<=1.1?0:ratio<=1.3?1:2;
      const pts=r.path.map(p=>pPos(p[0],p[1],36));
      const visible=pts.filter(valid);if(visible.length<2)continue;
      registry.set(String(r.id),{...r,visible,ratio});
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1],b=pts[i];if(!valid(a)||!valid(b))continue;
        const line=[a.x,a.y,a.z,b.x,b.y,b.z];colors[bucket].push(...line);
        if(String(r.id)===selected)chosen.push(...line);
      }
    }
    for(let k=0;k<3;k++){
      ribbon(colors[k],'#101d29',5.7,.71,10);
      ribbon(colors[k],delayColors[k],2.65,.89,11+k);
    }
    if(chosen.length){
      ribbon(chosen,'#f0f1d9',7,.85,16);
      const c=registry.get(selected);ribbon(chosen,delayColors[c.ratio<=1.1?0:c.ratio<=1.3?1:2],3.6,1,17);
    }
  }
  function setCongestionData(data,p){
    const per=['am','off','pm'].includes(p)?p:'am';
    if(corridorInfo===data&&per===period)return;
    corridorInfo=data;period=per;colorCorridors();
  }
  function focusCorridor(id){
    selected=id==null?null:String(id);colorCorridors();
    const r=selected!=null&&registry.get(selected);if(!r)return null;
    const box=new T.Box3().setFromPoints(r.visible);
    fitted={center:box.getCenter(new T.Vector3()),size:box.getSize(new T.Vector3()),name:r.name};
    return fitted;
  }
  function dots(parent,rows,isPoi){
    disposeChildren(parent);if(!rows.length)return;
    const xyz=[],sz=[],rgb=[];const clr=new T.Color();
    for(const r of rows){
      const p=r.world;xyz.push(p.x,p.y,p.z);sz.push(r.size);
      clr.set(r.tint);rgb.push(clr.r,clr.g,clr.b);
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));g.setAttribute('ptSize',new T.Float32BufferAttribute(sz,1));g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    const m=new T.ShaderMaterial({
      transparent:true,depthTest:false,depthWrite:false,vertexColors:true,
      uniforms:{maxAlpha:{value:isPoi?.60:.90},dpr:{value:Math.min(window.devicePixelRatio||1,1.7)}},
      vertexShader:'attribute float ptSize; varying vec3 tint; uniform float dpr; void main(){tint=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=ptSize*dpr;}',
      fragmentShader:`uniform float maxAlpha;varying vec3 tint;void main(){vec2 p=abs(gl_PointCoord-.5);float r=${isPoi?'p.x+p.y':'length(p)'};if(r>.49)discard;float k=(1.-smoothstep(.38,.48,r));vec3 col=mix(vec3(.024,.050,.064),tint,(1.-smoothstep(.33,.39,r)));gl_FragColor=vec4(col,k*maxAlpha);\n#include <colorspace_fragment>\n}`
    });
    const obj=new T.Points(g,m);obj.renderOrder=isPoi?21:20;parent.add(obj);
  }
  function redrawRetail(){
    const visible=retail.filter(r=>!filter||filter.has(r.retailer));dots(demand,visible,false);
  }
  function setDemandPoints(payload){
    const grocery=Array.isArray(payload)?payload:(payload?.stores||[]);
    const context=Array.isArray(payload)?[]:(payload?.pois||payload?.poi||[]);
    retail=grocery.filter(validCoord).map(p=>{
      const name=p.chain||classifyRetailer(p),vol=Number(p.palletsPerDay??p.pallets??p.eligiblePallets??p.estimate??0);
      const value=Number.isFinite(vol)?Math.max(0,vol):0;
      return {...p,retailer:name,palletsPerDay:value,world:pPos(p.lon,p.lat,62),size:Math.max(7,Math.min(25,5+4*Math.sqrt(value))),tint:retailerColors[name],kind:'demand'};
    });
    points=context.filter(validCoord).map(p=>({...p,world:pPos(p.lon,p.lat,65),size:12,tint:'#b6b2f1',kind:'poi'}));
    redrawRetail();poiKey='';
  }
  function setRetailerFilter(input){
    filter=(!input||input==='all')?null:new Set((Array.isArray(input)?input:[input]).map(retailer));
    redrawRetail();pinned=null;hover.style.display='none';ring.style.display='none';poiKey='';
  }
  function visibility(state,view){
    layers={...layers,...state};mode=view;
    traffic.visible=layers.congestion&&['city','traffic'].includes(mode);
    demand.visible=layers.demand&&mode==='city';pois.visible=layers.poi&&mode==='city';
    if(mode!=='city'){hover.style.display='none';ring.style.display='none';pinned=null;}
  }
  const projectToScreen=p=>{const uv=p.clone().project(camera);return {x:(uv.x+1)*element.clientWidth*.5,y:(1-uv.y)*element.clientHeight*.5,z:uv.z};};
  function declutterPois(){
    if(!pois.visible||!points.length){if(!points.length&&visiblePois.length){visiblePois=[];dots(pois,[],true);}return;}
    const key=camera.matrixWorld.elements.map(n=>Math.round(n*100)).join(',')+'-'+element.clientWidth+'-'+element.clientHeight+'-'+demand.visible;
    if(key===poiKey)return;poiKey=key;
    const w=element.clientWidth,h=element.clientHeight,used=new Set(),next=[];
    const high=camera.position.y>1400,packed=high?72:camera.position.y>650?46:23;
    const avoid=demand.visible?retail.filter(r=>!filter||filter.has(r.retailer)).map(r=>projectToScreen(r.world)):[];
    for(const r of points){
      const p=projectToScreen(r.world);if(p.z<0||p.z>1||p.x<0||p.x>w||p.y<0||p.y>h)continue;
      const cell=Math.floor(p.x/packed)+','+Math.floor(p.y/packed);
      if(used.has(cell)||avoid.some(q=>Math.abs(q.x-p.x)<14&&Math.abs(q.y-p.y)<14))continue;
      used.add(cell);next.push({...r,size:high?6.6:10});
    }
    visiblePois=next;dots(pois,next,true);
  }
  function focusPOI(id){
    const row=[...retail,...points].find(p=>String(p.id)===String(id));
    if(!row)return null;
    pinned=row;show(row);return row.world.clone();
  }
  function pick(e){
    if(mode!=='city'||picking)return null;
    const br=canvas.getBoundingClientRect();const x=e.clientX-br.left,y=e.clientY-br.top;
    let best=null,range=81;
    for(const row of [...(demand.visible?retail:[]),...(pois.visible?visiblePois:[])]){
      if(row.kind==='demand'&&filter&&!filter.has(row.retailer))continue;
      const p=projectToScreen(row.world);if(p.z>1||p.z<0)continue;
      const err=(p.x-x)**2+(p.y-y)**2;if(err<range){best=row;range=err;}
    }
    return best;
  }
  function show(row){
    if(!row){hover.style.display='none';ring.style.display='none';return;}
    const p=projectToScreen(row.world),msg=row.kind==='demand'?
      (row.name||row.retailer)+' · '+row.palletsPerDay.toFixed(1)+' modeled EUP/day':
      (row.name||'Point of interest')+' · '+(row.category||row.kind);
    hover.textContent=msg;hover.style.display='block';
    ring.style.left=p.x+'px';ring.style.top=p.y+'px';ring.style.display='block';
    hover.style.left=Math.min(Math.max(5,p.x+9),Math.max(5,element.clientWidth-200))+'px';
    hover.style.top=Math.max(7,p.y-31)+'px';
  }
  let start=null,picking=false;
  const move=e=>{if(e.buttons)return;show(pick(e)||pinned);};
  const leave=()=>show(pinned);
  const down=e=>{start=[e.clientX,e.clientY];};
  const up=e=>{if(!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>4)return;const row=pick(e);pinned=row;show(row);if(row)onSelectPOI?.(row);};
  canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerleave',leave);canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointerup',up);
  return {group,setCongestionData,focusCorridor,focusPOI,setDemandPoints,setRetailerFilter,visibility,setPicking(v){picking=v;if(v){pinned=null;show(null);}},
    resize(){for(const l of traffic.children)l.material.resolution.set(element.clientWidth||1,element.clientHeight||1);},
    cameraMoved(){declutterPois();if(pinned)show(pinned);},
    dispose(){canvas.removeEventListener('pointermove',move);canvas.removeEventListener('pointerleave',leave);canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointerup',up);hover.remove();ring.remove();}
  };
}
