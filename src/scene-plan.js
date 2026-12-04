import * as T from 'three';
import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {project} from './scene-terrain.js';

export function createPlanOverlay({canvas,overlay,element,camera,terrain,extent}){
  const group=new T.Group(),raycaster=new T.Raycaster(),ndc=new T.Vector2();
  const limits=[extent.x,extent.z,extent.x+(extent.nx-1)*extent.step,extent.z+(extent.nz-1)*extent.step];
  const tag=document.createElement('span');
  tag.style.cssText='position:absolute;display:none;transform:translate(-50%,-100%);font:600 11px/1.2 Inter,Arial,sans-serif;padding:4px 7px;border-radius:4px;border:1px solid #d6a4dc;background:#33223aee;color:#f1d5f4;pointer-events:none;white-space:nowrap;';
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
    clear();if(!plan)return;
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
    const site=plan.hub;if(!site||!Number.isFinite(site.lon)||!Number.isFinite(site.lat))return;
    const [x,z]=project(site.lon,site.lat);
    if(x<limits[0]||z<limits[1]||x>limits[2]||z>limits[3])return;
    const y=terrain.height(x,z),marker=new T.Group();marker.position.set(x,y+8,z);group.add(marker);
    const material=new T.MeshBasicMaterial({color:'#f1ace5',depthTest:false});
    for(const [r,t] of [[54,4],[77,2]]){
      const ring=new T.Mesh(new T.RingGeometry(r,r+t,44),new T.MeshBasicMaterial({color:'#e89de4',side:T.DoubleSide,transparent:true,opacity:.80,depthTest:false,depthWrite:false}));
      ring.rotation.x=-Math.PI/2;ring.renderOrder=20;marker.add(ring);
    }
    const pole=new T.Mesh(new T.CylinderGeometry(3.8,3.8,116,7),material);pole.position.y=58;pole.renderOrder=20;marker.add(pole);
    const head=new T.Mesh(new T.OctahedronGeometry(23),material.clone());head.position.y=119;head.renderOrder=20;marker.add(head);
    hubAt=new T.Vector3(x,y+153,z);tag.textContent=site.name||'Proposed hub';
  }
  function draw(){
    group.visible=mode==='city';if(!group.visible||!hubAt){tag.style.display='none';return;}
    const p=hubAt.clone().project(camera);if(p.z<0||p.z>1||Math.abs(p.x)>1||Math.abs(p.y)>1){tag.style.display='none';return;}
    tag.style.display='block';tag.style.left=(p.x+1)*element.clientWidth/2+'px';tag.style.top=(1-p.y)*element.clientHeight/2+'px';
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
  return {group,setPlanOverlay,setPickMode,draw,setMode(v){mode=v;draw();},resize(){
    group.children.forEach(m=>m.material?.resolution?.set(element.clientWidth||1,element.clientHeight||1));
  },dispose(){canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointerup',up);tag.remove();clear();}};
}
