import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export const modeColors={truck:'#38e5e1',van:'#efad68',bike:'#b8e685',shuttle:'#aa92ff'};
const lengths={truck:8,van:5,bike:2.7,shuttle:3.6};
export function freightMinute(result,fraction){
  if(!result)return 0;
  const minute=result.simulationStart+fraction*(result.simulationEnd-result.simulationStart);
  return Math.floor(minute*60+1e-6)/60;
}
export function activeFreightRoutes(routes,minute){
  return routes.filter(r=>minute>=r.startMinute && minute<=r.endMinute);
}
export function describeFreight(canvas,renderer,mode,active,focus){
  const road=active.filter(r=>r.type!=='shuttle'),waves=active.length-road.length;
  const trip=active.find(r=>r.type===focus);
  const context=mode==='follow'?(trip?'Following '+trip.vehicleId+' on tour '+trip.id:'No active '+focus+' tour'):
    mode==='tunnel'?(waves?'Following a freight wave in transit':'No freight wave in transit'):
    mode==='city'||mode==='traffic'?road.length+' active road freight tours and '+waves+' freight waves in transit':'Passenger railway';
  const label=renderer+' map of Zürich. '+context+'.';
  if(canvas.getAttribute('aria-label')!==label)canvas.setAttribute('aria-label',label);
}

// One mesh per Blender material handles the entire fleet, even at a busy hub.
export function createInstancedFleet(group,models){
  let byType={};
  const matrix=new T.Matrix4();
  function dispose(){
    for(const meshes of Object.values(byType))for(const {batch} of meshes){group.remove(batch);batch.dispose();}
    byType={};
  }
  return {
    configure(routes){
      dispose();
      for(const type of ['truck','van','bike']){
        const capacity=routes.filter(r=>r.type===type).length;
        if(!capacity)continue;
        const parts=byType[type]=[];
        models[type].updateMatrixWorld(true);
        models[type].traverse(part=>{
          if(!part.isMesh)return;
          const batch=new T.InstancedMesh(part.geometry,part.material,capacity);
          batch.name='Freight fleet / '+type;
          batch.count=0;batch.instanceMatrix.setUsage(T.DynamicDrawUsage);batch.frustumCulled=false;
          group.add(batch);parts.push({batch,transform:part.matrixWorld.clone()});
        });
      }
    },
    clear(){for(const parts of Object.values(byType))for(const {batch} of parts){batch.count=0;batch.visible=false;}},
    place(type,pose){
      for(const {batch,transform} of byType[type]||[]){
        batch.setMatrixAt(batch.count++,matrix.multiplyMatrices(pose,transform));
        batch.instanceMatrix.needsUpdate=true;batch.visible=true;
      }
    },
    dispose,
  };
}
export function fallbackVehicle(type){
  const g=new T.Group();
  const mat=(c)=>new T.MeshStandardMaterial({color:c,roughness:.57,metalness:.2});
  const body=mat(modeColors[type]||'#62d5cd'), dark=mat('#112332'),glass=mat('#8fb6bd'),tire=mat('#111922');
  const box=(w,h,l,x,y,z,m)=>{const b=new T.Mesh(new T.BoxGeometry(w,h,l),m);b.position.set(x,y,z);g.add(b);};
  const wheel=(x,y,z,r)=>{const b=new T.Mesh(new T.CylinderGeometry(r,r,.19,12),tire);b.rotation.z=Math.PI/2;b.position.set(x,y,z);g.add(b);};
  if(type==='bike'){
    wheel(0,.44,-.96,.45);wheel(0,.44,.99,.45);box(.24,.17,1.8,0,.53,0,body);
    box(.78,.66,.87,0,.94,.45,body);box(.38,.65,.35,0,1.2,-.45,dark);
    const head=new T.Mesh(new T.SphereGeometry(.16,8,6),glass);head.position.set(0,1.75,-.39);g.add(head);
  }else if(type==='shuttle'){
    box(1.2,.3,3.6,0,.35,0,dark);box(1.2,1.55,3.1,0,1.29,0,body);
  }else{
    const l=lengths[type],w=type==='truck'?2.5:1.9,ht=type==='truck'?2.5:1.7;
    box(w,.32,l,0,.64,0,dark);box(w,ht,l*.66,0,.83+ht/2,-l*.14,body);
    box(w*.94,ht*.8,l*.26,0,.9+ht*.4,l*.34,body);box(w*.87,.61,.08,0,1.51+ht*.25,l*.474,glass);
    for(const x of [-w*.48,w*.48])for(const z of [-l*.29,l*.32])wheel(x,.49,z,.48);
  }
  return g;
}
export async function loadVehicles(){
  const loader=new GLTFLoader();
  return Object.fromEntries(await Promise.all(Object.keys(lengths).map(async type=>{
    let model;
    try{
      const file=await loader.loadAsync(import.meta.env.BASE_URL+'models/'+type+'.glb');
      model=file.scene;
      const bounds=new T.Box3().setFromObject(model),sz=bounds.getSize(new T.Vector3()),ct=bounds.getCenter(new T.Vector3());
      const scale=lengths[type]/Math.max(.001,sz.z);
      model.position.set(-ct.x*scale,-bounds.min.y*scale,-ct.z*scale);
      model.scale.multiplyScalar(scale);
      model.traverse(ch=>{if(ch.material?.metalness!=null){ch.material.metalness=Math.min(ch.material.metalness,.42);ch.material.roughness=Math.max(ch.material.roughness,.38);}});
      const wrapper=new T.Group();wrapper.add(model);model=wrapper;
    }catch{model=fallbackVehicle(type);}
    return [type,model];
  })));
}

// The cutaway presents the freight funicular at vehicle scale.
export function makeTunnel(model){
  const scene=new T.Scene();
  scene.background=new T.Color('#101c29');
  scene.fog=new T.FogExp2('#111b2b',.018);
  scene.add(new T.HemisphereLight('#c4eaff','#45565d',2.2));
  const fill=new T.DirectionalLight('#f0ffff',2.6);fill.position.set(4,8,9);scene.add(fill);
  const ringMat=new T.MeshStandardMaterial({color:'#455865',roughness:.72});
  const ground=new T.Mesh(new T.PlaneGeometry(18,280),new T.MeshStandardMaterial({color:'#293e4d',roughness:.66}));ground.rotation.x=-Math.PI/2;ground.position.y=-.1;scene.add(ground);
  const liner=new T.Mesh(new T.CylinderGeometry(5,5,260,32,1,true),new T.MeshStandardMaterial({color:'#2c3d4c',side:T.BackSide,roughness:.8}));liner.rotation.x=Math.PI/2;liner.position.y=1.2;scene.add(liner);
  const ringGeom=new T.TorusGeometry(4.87,.105,5,40);
  const lumMat=new T.MeshBasicMaterial({color:'#73eadc'});
  for(let z=-120;z<=120;z+=4){
    const ring=new T.Mesh(ringGeom,ringMat);ring.position.set(0,1.2,z);scene.add(ring);
    for(const side of [-1,1]){
      const lamp=new T.Mesh(new T.BoxGeometry(.12,.13,2.9),lumMat);lamp.position.set(side*3.8,3.94,z);scene.add(lamp);
    }
  }
  const railMat=new T.MeshStandardMaterial({color:'#9eabb3',metalness:.5,roughness:.35});
  for(const x of [-.65,.65]){
    const rail=new T.Mesh(new T.BoxGeometry(.11,.14,260),railMat);rail.position.set(x,.04,0);scene.add(rail);
  }
  for(let z=-120;z<=120;z+=1.9){
    const tie=new T.Mesh(new T.BoxGeometry(2.1,.13,.24),ringMat);tie.position.z=z;scene.add(tie);
  }
  const train=model.clone(true);train.name='CST freight wave';train.position.y=.14;train.visible=false;scene.add(train);
  return {scene,train};
}
