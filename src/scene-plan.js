import * as T from 'three';
import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {project} from './scene-terrain.js';

export function createPlanOverlay({canvas,overlay,element,camera,terrain,extent}){
  const group=new T.Group(),raycaster=new T.Raycaster(),ndc=new T.Vector2();
  const limits=[extent.x,extent.z,extent.x+(extent.nx-1)*extent.step,extent.z+(extent.nz-1)*extent.step];
  const tag=document.createElement('span');
  tag.className='hub-tag';
  tag.style.cssText='position:absolute;display:none;transform:translate(-50%,-100%);pointer-events:none;white-space:nowrap;';
  overlay.append(tag);
  let hubAt=null,clickFn=null,start=null,mode='city';
  function clear(){
    for(const child of [...group.children]){group.remove(child);child.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});}
    hubAt=null;tag.style.display='none';
  }
  // Trim geographic lines to the loaded city terrain, including lines coming in from the west.
  function clip(a,b){
    const dx=b[0]-a[0],dz=b[1]-a[1];let low=0,high=1;
    for(const [p,q] of [[-dx,a[0]-limits[0]],[dx,limits[2]-a[0]],[-dz,a[1]-limits[1]],[dz,limits[3]-a[1]]]){
      if(!p){if(q<0)return null;continue;}
      const t=q/p;if(p<0)low=Math.max(low,t);else high=Math.min(high,t);if(low>high)return null;
    }
    return [[a[0]+dx*low,a[1]+dz*low],[a[0]+dx*high,a[1]+dz*high]];
  }
  function setPlanOverlay(plan){
    clear();planHub=false;if(!plan){if(lastFallback)buildHub(lastFallback);return;}
    for(const alignment of plan.paths||[]){
      const path=alignment.path||[],positions=[];
      for(let i=1;i<path.length;i++){
        const seg=clip(project(...path[i-1]),project(...path[i]));if(!seg)continue;
        const [a,b]=seg,l=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.ceil(l/145)||1;
        for(let j=0;j<n;j++)for(const f of [j/n,(j+1)/n]){
          const x=a[0]+(b[0]-a[0])*f,z=a[1]+(b[1]-a[1])*f;
          positions.push(x,terrain.height(x,z)+33,z);
        }
      }
      if(!positions.length)continue;
      const g=new LineSegmentsGeometry();g.setPositions(positions);
      const mat=new LineMaterial({color:alignment.selected?'#e69bdd':'#a39ba9',linewidth:alignment.selected?3:1.7,
        dashed:true,dashSize:90,gapSize:38,transparent:true,opacity:alignment.selected?.97:.70,depthWrite:false,depthTest:false});
      mat.resolution.set(element.clientWidth||1,element.clientHeight||1);
      const line=new LineSegments2(g,mat);line.computeLineDistances();line.renderOrder=19;group.add(line);
    }
    planHub=!!plan.hub;buildHub(plan.hub);
  }
  let planHub=false;
  function setFallbackHub(site){
    if(planHub)return;
    for(const child of [...group.children]){group.remove(child);child.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});}
    hubAt=null;buildHub(site);
  }
  function buildHub(site){
    if(!site||!Number.isFinite(site.lon)||!Number.isFinite(site.lat))return;
    const [x,z]=project(site.lon,site.lat);
    if(x<limits[0]||z<limits[1]||x>limits[2]||z>limits[3])return;
    const y=terrain.height(x,z),marker=new T.Group();marker.position.set(x,y+8,z);group.add(marker);
    const basic=(o,extra={})=>new T.MeshBasicMaterial({color:HUB,transparent:true,opacity:o,depthWrite:false,side:T.DoubleSide,fog:false,...extra});
    // Floor disc and rim: the hub's footprint, readable from city zoom.
    const disc=new T.Mesh(new T.CircleGeometry(120,64),basic(.16));disc.rotation.x=-Math.PI/2;disc.renderOrder=18;marker.add(disc);
    const rim=new T.Mesh(new T.RingGeometry(116,124,72),basic(.95,{depthTest:false}));rim.rotation.x=-Math.PI/2;rim.renderOrder=21;marker.add(rim);
    // Light beam so the hub is visible from anywhere in the city.
    const beam=new T.Mesh(new T.CylinderGeometry(16,34,900,24,1,true),basic(.22,{blending:T.AdditiveBlending}));beam.position.y=450;beam.renderOrder=17;marker.add(beam);
    const core=new T.Mesh(new T.CylinderGeometry(4,4,900,8),basic(.9));core.position.y=450;marker.add(core);
    // Ripples: continuous pulse plus a bright flash whenever a vehicle leaves.
    ripples=[0,1,2].map(i=>{const m=new T.Mesh(new T.RingGeometry(1,1.06,72),basic(0,{depthTest:false}));m.rotation.x=-Math.PI/2;m.renderOrder=22;m.userData.phase=i/3;marker.add(m);return m;});
    flash=new T.Mesh(new T.RingGeometry(1,1.12,72),basic(0,{depthTest:false,color:'#ffffff'}));flash.rotation.x=-Math.PI/2;flash.renderOrder=23;marker.add(flash);
    // Pallet stack: one box per pallet waiting at the hub (up to 96).
    const box=new T.BoxGeometry(17,13,17);
    stack=new T.InstancedMesh(box,new T.MeshStandardMaterial({color:'#d9b783',roughness:.8,fog:false}),96);stack.count=0;
    const edges=new T.InstancedMesh(new T.BoxGeometry(18,2,18),new T.MeshBasicMaterial({color:'#6b4f2c',fog:false}),96);edges.count=0;
    const m4=new T.Matrix4();
    for(let i=0;i<96;i++){const col=i%6,row=Math.floor(i/6)%4,lvl=Math.floor(i/24);
      m4.makeTranslation(-48+col*19.5,7+lvl*14,-28+row*19.5);stack.setMatrixAt(i,m4);
      m4.makeTranslation(-48+col*19.5,1+lvl*14,-28+row*19.5);edges.setMatrixAt(i,m4);}
    stack.userData.edges=edges;marker.add(stack,edges);hubMarker=marker;hubBase=marker.position.clone();
    hubAt=new T.Vector3(x,y+260,z);hubName=site.name||'Proposed hub';renderTag();
  }
  const HUB='#36D399';
  let hubMarker=null,hubBase=null,ripples=[],flash=null,stack=null,hubName='',waiting=0,lastFlash=-1e9,clockMs=0;
  function renderTag(){tag.innerHTML='<b>OUR HUB</b><span>'+hubName.replace(/[<&]/g,'')+'</span>'+(waiting?'<em>'+waiting+' pallets waiting</em>':'');}
  function setStock(pallets,departed){
    const n=Math.max(0,Math.round(pallets));
    if(stack){stack.count=Math.min(96,n);stack.userData.edges.count=stack.count;stack.instanceMatrix.needsUpdate=true;}
    if(n!==waiting){waiting=n;renderTag();}
    if(departed)lastFlash=clockMs;
  }
  function animate(ms){
    clockMs=ms;
    // Grow with distance so the hub reads from the whole-city view and stays tidy close up.
    if(hubMarker){const k=Math.min(3.2,Math.max(1,camera.position.distanceTo(hubBase)/2600));hubMarker.scale.setScalar(k);hubAt.y=hubBase.y+260*k;}
    for(const m of ripples){const k=((ms/2600)+m.userData.phase)%1,r=120+k*520;m.scale.setScalar(r);m.material.opacity=.7*(1-k);}
    if(flash){const k=(ms-lastFlash)/900;flash.visible=k<1;if(k<1){flash.scale.setScalar(130+k*260);flash.material.opacity=1-k;}}
  }
  function draw(){
    group.visible=mode==='city';if(!group.visible||!hubAt){tag.style.display='none';return;}
    const p=hubAt.clone().project(camera);if(p.z<0||p.z>1||Math.abs(p.x)>1||Math.abs(p.y)>1){tag.style.display='none';return;}
    tag.style.display='flex';tag.style.left=(p.x+1)*element.clientWidth/2+'px';tag.style.top=(1-p.y)*element.clientHeight/2+'px';
  }
  function setPickMode(cb){clickFn=typeof cb==='function'?cb:null;canvas.style.cursor=clickFn?'crosshair':'';}
  const down=e=>{if(e.button===0&&clickFn)start=[e.clientX,e.clientY];};
  const up=e=>{
    if(!clickFn||mode!=='city'||e.button!==0||!start)return;
    const moved=Math.hypot(e.clientX-start[0],e.clientY-start[1]);start=null;if(moved>5)return;
    const rect=canvas.getBoundingClientRect();ndc.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
    raycaster.setFromCamera(ndc,camera);
    const hit=raycaster.intersectObject(terrain.group.children[0],false)[0];if(!hit)return;
    const lon=8.53+hit.point.x/(111320*Math.cos(47.386*Math.PI/180)),lat=47.386-hit.point.z/111180;
    clickFn({lon,lat});
  };
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointerup',up);
  let lastFallback=null;
  return {hubPoint:()=>hubBase,group,setPlanOverlay,setFallbackHub(site){lastFallback=site;setFallbackHub(site);},setPickMode,draw,setStock,animate,hasHub:()=>!!hubAt,setMode(v){mode=v;draw();},resize(){
    group.children.forEach(m=>m.material?.resolution?.set(element.clientWidth||1,element.clientHeight||1));
  },dispose(){canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointerup',up);tag.remove();clear();}};
}
