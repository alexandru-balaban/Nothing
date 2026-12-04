// The traffic station supplies counts, while individual departures and speeds are modeled.
import * as T from 'three';
import {project} from './scene-terrain.js';
import {sampleTraffic} from './traffic.js';
const MAX_CARS=1300, MAX_RAIL=128;
const frame=new T.Object3D(), color=new T.Color();
const vec=(x,y,z)=>new T.Vector3(x,y,z);
const clamp=(x,min,max)=>Math.min(max,Math.max(min,x));
const stableNoise=n=>{const a=Math.sin(n*12.9898+78.233)*43758.5453;return a-Math.floor(a);};
export function createTransport(height,trainPositions) {
  const group=new T.Group(),roadGroup=new T.Group(),trainGroup=new T.Group();group.add(roadGroup,trainGroup);
  const materials=new Map();
  function batched(parent,limit,hex,lit=true){
    const matKey=hex+lit;let mat=materials.get(matKey);
    if(!mat){mat=lit?new T.MeshStandardMaterial({color:hex,roughness:.62,metalness:.11}):new T.MeshBasicMaterial({color:hex});materials.set(matKey,mat);}
    const item=new T.InstancedMesh(new T.BoxGeometry(1,1,1),mat,limit);
    item.instanceMatrix.setUsage(T.DynamicDrawUsage);item.frustumCulled=false;item.count=0;parent.add(item);return item;
  }
  const movingPoints=new T.BufferGeometry(),pointPos=new Float32Array(MAX_CARS*3),pointColor=new Float32Array(MAX_CARS*3);
  movingPoints.setAttribute('position',new T.BufferAttribute(pointPos,3).setUsage(T.DynamicDrawUsage));
  movingPoints.setAttribute('color',new T.BufferAttribute(pointColor,3).setUsage(T.DynamicDrawUsage));
  const markers=new T.Points(movingPoints,new T.PointsMaterial({vertexColors:true,size:2.3,sizeAttenuation:false,transparent:true,opacity:.84,fog:false,depthTest:false,depthWrite:false}));
  markers.frustumCulled=false;markers.renderOrder=5;roadGroup.add(markers);movingPoints.setDrawRange(0,0);
  function vehicleShell(profile){
    // Front and rear lateral profiles taper into a hood, windscreen and roof.
    const pts=[],faces=[];
    for(const [z,y,halfWidth] of profile)pts.push(-halfWidth,y,z,halfWidth,y,z);
    for(let i=0;i<profile.length;i++){
      const a=2*i,b=2*((i+1)%profile.length);
      faces.push(a,a+1,b+1,b+1,b,a);
    }
    const side=profile.map(([z,y])=>new T.Vector2(z,y));
    for(const [a,b,c] of T.ShapeUtils.triangulateShape(side,[]))faces.push(2*c,2*b,2*a,2*a+1,2*b+1,2*c+1);
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pts,3));g.setIndex(faces);
    g.computeVertexNormals();return g;
  }
  function changeGeometry(item,geom){item.geometry.dispose();item.geometry=geom;item.material.side=T.DoubleSide;}
  const road={
    body:batched(roadGroup,MAX_CARS,'#ffffff'),
    roof:batched(roadGroup,MAX_CARS,'#9babba'),glass:batched(roadGroup,MAX_CARS,'#243e51'),
    cab:batched(roadGroup,MAX_CARS,'#ffffff'),rims:batched(roadGroup,MAX_CARS*4,'#93a0a9'), wheels:batched(roadGroup,MAX_CARS*4,'#192028'),
    lights:batched(roadGroup,MAX_CARS*2,'#fff2bb',false),rear:batched(roadGroup,MAX_CARS*2,'#ed634a',false)
  };
  changeGeometry(road.body,vehicleShell([[-.5,-.31,.45],[-.48,.26,.48],[-.39,.49,.49],[.31,.5,.48],[.47,.33,.48],[.5,-.13,.46],[.44,-.5,.45],[-.44,-.5,.45]]));
  changeGeometry(road.glass,vehicleShell([[-.5,-.49,.49],[-.34,.48,.39],[.23,.48,.38],[.5,-.49,.49]]));
  changeGeometry(road.roof,vehicleShell([[-.5,-.5,.48],[-.43,.48,.44],[.4,.46,.43],[.5,-.5,.48]]));
  changeGeometry(road.wheels,new T.CylinderGeometry(.5,.5,1,12).rotateZ(Math.PI/2));
  changeGeometry(road.rims,new T.CylinderGeometry(.5,.5,1,10).rotateZ(Math.PI/2));
  const rail={
    base:batched(trainGroup,MAX_RAIL*4,'#c6d0dc'),frame:batched(trainGroup,MAX_RAIL*4,'#273743'),
    roof:batched(trainGroup,MAX_RAIL*4,'#587384'),window:batched(trainGroup,MAX_RAIL*8,'#163b53'),
    door:batched(trainGroup,MAX_RAIL*24,'#d74f4d'),glazing:batched(trainGroup,MAX_RAIL*48,'#8eabae'),
    front:batched(trainGroup,MAX_RAIL*2,'#0e3449'),lamp:batched(trainGroup,MAX_RAIL*4,'#fff0ab',false)
  };
  changeGeometry(rail.base,vehicleShell([[-.5,-.4,.44],[-.498,.26,.47],[-.485,.49,.45],[.485,.49,.45],[.498,.26,.47],[.5,-.4,.44],[.49,-.5,.45],[-.49,-.5,.45]]));
  let streetDeck=null,trackDeck=null,overviewTracks=null,deckKey=null;
  function makeDeck(paths,train=false){
    const vertices=[],colors=[],indices=[],marks=[];
    const paint=new T.Color(train?'#46535d':'#3b4851');
    const stripe=(a,b,side,w,tone,yoff)=>{
      const dx=b.x-a.x,dz=b.z-a.z,l=Math.hypot(dx,dz)||1,nx=dz/l,nz=-dx/l,k=vertices.length/3;
      for(const [p,sign] of [[a,-1],[a,1],[b,-1],[b,1]]){
        vertices.push(p.x+nx*(side+sign*w),p.y+yoff,p.z+nz*(side+sign*w));colors.push(tone.r,tone.g,tone.b);
      }
      indices.push(k,k+1,k+2,k+2,k+1,k+3);
    };
    const railSteel=new T.Color('#91a3b0'),curb=new T.Color('#677580');
    for(const p of paths){
      for(let i=1;i<p.geo.pts.length;i++){
        const from=p.geo.d[i-1],to=p.geo.d[i],len=to-from;if(len<.5)continue;
        // Subdivide long centreline segments so the lane follows the sampled relief.
        const n=Math.ceil(len/20);
        for(let m=0;m<n;m++){
          const a=sample(p.geo,from+len*m/n),b=sample(p.geo,from+len*(m+1)/n);
          stripe(a,b,0,train?2.15:4.45,paint,4.44);
          if(train){stripe(a,b,-.72,.10,railSteel,4.76);stripe(a,b,.72,.10,railSteel,4.76);}
          else{stripe(a,b,-4.3,.12,curb,4.5);stripe(a,b,4.3,.12,curb,4.5);}
        }
      }
      for(let j=0;j<p.geo.len;j+=train?2.2:12){
        const a=sample(p.geo,j),b=sample(p.geo,Math.min(j+3.8,p.geo.len));
        if(train){
          const dx=Math.cos(a.angle)*1.15,dz=-Math.sin(a.angle)*1.15;
          marks.push(a.x-dx,a.y+4.57,a.z-dz,a.x+dx,a.y+4.57,a.z+dz);
        }else marks.push(a.x,a.y+4.57,a.z,b.x,b.y+4.57,b.z);
      }
    }
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.setIndex(indices);
    const layer=new T.Group(),ground=new T.Mesh(g,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}));layer.add(ground);
    const strokes=new T.BufferGeometry();strokes.setAttribute('position',new T.Float32BufferAttribute(marks,3));layer.add(new T.LineSegments(strokes,new T.LineBasicMaterial({color:train?'#66757c':'#b4b6a7'})));layer.visible=false;
    group.add(layer);return layer;
  }
  function removeDeck(old){if(old){group.remove(old);old.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}}
  let net=[],railPaths=new Map(),railData=null,trafficData=null,trafficCamera=null,trainCamera=null,firstStation=null;
  let focusId=null,autoFocusId=null,active=[],snapshotSecond=null;
  function networkLines(paths,boundary){
    const layer=new T.Group(),vertices=[],edges=new Set();
    for(const path of paths){
      for(let i=1;i<path.geo.pts.length;i++){
        const a=path.geo.pts[i-1],b=path.geo.pts[i];
        const ka=a.map(Math.round).join(','),kb=b.map(Math.round).join(','),key=ka<kb?ka+'|'+kb:kb+'|'+ka;
        if(edges.has(key))continue;edges.add(key);
        vertices.push(a[0],height(...a)+20,a[1],b[0],height(...b)+20,b[1]);
      }
    }
    const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    layer.add(new T.LineSegments(geometry,new T.LineBasicMaterial({color:'#b3d2e1',transparent:true,opacity:.63,depthTest:false,depthWrite:false,fog:false})));
    if(boundary?.length>2){
      const outline=boundary.map(([lon,lat])=>{const [x,z]=project(lon,lat);return vec(x,height(x,z)+22,z);});
      const border=new T.LineLoop(new T.BufferGeometry().setFromPoints(outline),new T.LineDashedMaterial({color:'#aecab9',dashSize:100,gapSize:72,transparent:true,opacity:.68,depthTest:false,depthWrite:false}));
      border.computeLineDistances();layer.add(border);
    }
    layer.renderOrder=4;group.add(layer);return layer;
  }
  function track(path){
    const pts=(path||[]).map(([lon,lat])=>project(lon,lat)),d=[0];
    for(let i=1;i<pts.length;i++)d.push(d[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));
    return {pts,d,len:d.at(-1)||0};
  }
  function sample(p,dist,sign=1){
    const {pts,d,len}=p;if(pts.length<2)return null;const v=clamp(dist,0,len);
    let lo=0,hi=pts.length-1;while(lo+1<hi){const m=(lo+hi)>>1;if(d[m]<=v)lo=m;else hi=m;}
    const a=pts[lo],b=pts[lo+1],f=(v-d[lo])/Math.max(.001,d[lo+1]-d[lo]);
    const x=a[0]+f*(b[0]-a[0]),z=a[1]+f*(b[1]-a[1]);
    return {x,z,y:height(x,z),angle:Math.atan2(sign*(b[0]-a[0]),sign*(b[1]-a[1]))};
  }
  function closest(p,x,z){
    let best=Infinity,bestDist=0;
    for(let i=1;i<p.pts.length;i++){
      const [ax,az]=p.pts[i-1],[bx,bz]=p.pts[i],dx=bx-ax,dz=bz-az;
      const f=clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1),0,1);
      const ds=(ax+f*dx-x)**2+(az+f*dz-z)**2;
      if(ds<best){best=ds;bestDist=p.d[i-1]+f*(p.d[i]-p.d[i-1]);}
    }
    return {d:bestDist,error:best};
  }
  function put(mesh,pose,size,offset,relative,bodyColor=null){
    const i=mesh.count;if(i>=mesh.instanceMatrix.count)return;
    const [dx,dy,dz]=offset,cs=Math.cos(pose.angle),sn=Math.sin(pose.angle);
    frame.position.set(pose.x+(cs*dx+sn*dz)*relative,pose.y+dy*relative,pose.z+(-sn*dx+cs*dz)*relative);
    frame.rotation.set(0,pose.angle,0);
    frame.scale.set(size[0]*relative,size[1]*relative,size[2]*relative);frame.updateMatrix();mesh.setMatrixAt(i,frame.matrix);
    if(bodyColor)mesh.setColorAt(i,color.set(bodyColor));mesh.count++;
  }
  function reset(dict){for(const b of Object.values(dict))b.count=0;}
  function commit(dict){for(const b of Object.values(dict)){b.instanceMatrix.needsUpdate=true;if(b.instanceColor)b.instanceColor.needsUpdate=true;}}
  function setData({traffic,rail:newRail}){
    if(traffic&&traffic!==trafficData){trafficData=traffic; net=(traffic.corridors||[]).map((v,i)=>({...v,i,geo:track(v.path)})).filter(v=>v.geo.len>5);
      firstStation=net.find(v=>v.name==='Manessestrasse')||net[0];
      removeDeck(streetDeck);streetDeck=makeDeck(net);
    }
    if(newRail&&newRail!==railData){
      railData=newRail;
      railPaths=new Map((newRail.lines||[]).map(l=>({...l,geo:track(l.path)})).filter(l=>l.geo.len>5).map(l=>[l.id,l]));
      removeDeck(overviewTracks);overviewTracks=networkLines(railPaths.values(),newRail.boundary);
      removeDeck(trackDeck);trackDeck=null;deckKey=null;snapshotSecond=null;autoFocusId=null;
    }
  }
  const bodyColors=['#90a7bb','#c7cbd1','#7b99a4','#c4c5bb','#638da2','#bd8c75','#667787','#b5bec7'];
  function roadFrame(minute,mode,dist,scenario){
    reset(road);trafficCamera=null;if(!net.length)return;
    const wide=mode==='city'||mode==='rail-overview';
    const scale=wide?clamp(dist/820,2.3,13):1;
    let count=0;markers.visible=wide;
    const site=firstStation&&sample(firstStation.geo,firstStation.geo.len*.51);
    for(const seg of net){
      const midpoint=sample(seg.geo,seg.geo.len*.5);
      if(mode==='traffic'&&site&&Math.hypot(midpoint.x-site.x,midpoint.z-site.z)>1200)continue;
      const cars=sampleTraffic(seg,trafficData,minute,mode==='traffic'?1:8,scenario);
      for(const [index,vehicle] of cars.entries()){
          if(count>=MAX_CARS)break;
          const id=(seg.i+1)*19909+index;
          const pose=sample(seg.geo,seg.geo.len*vehicle.progress);if(!pose)continue;count++;
          pose.x-=Math.cos(pose.angle)*1.3;pose.z+=Math.sin(pose.angle)*1.3;
          pose.y+=wide?22:5;
          if(wide){
            const k=(count-1)*3;
            pointPos.set([pose.x,pose.y+4*scale,pose.z],k);
            const tint={car:'#d1d8d4',van:'#efbc7c',truck:'#8de0d6',bus:'#cfacd0',other:'#c0c6ac'};
            color.set(tint[vehicle.type]||tint.other).toArray(pointColor,k);
          }
          const truck=vehicle.type==='truck',van=vehicle.type==='van',bus=vehicle.type==='bus';
          if(vehicle.type==='other'){
            put(road.body,pose,[.78,1.04,1.5],[0,.85,0],scale,'#95aaa6');
            continue;
          }
          const w=truck||bus?2.5:van?2:1.82,l=truck?8.4:bus?10:van?5.3:4.35;
          const tone=truck?'#d4ae82':bus?'#79a4b4':bodyColors[Math.floor(stableNoise(id+57)*bodyColors.length)];
          put(road.body,pose,[w,truck?2.5:bus?2.5:.83,truck?l*.72:l],[0,truck?2.15:bus?1.75:.7,truck?-l*.12:0],scale,tone);
          if(truck)put(road.cab,pose,[w*.97,2.06,l*.26],[0,1.73,l*.38],scale,'#87a6b3');
          put(road.glass,pose,[w*.92,van?.96:.61,truck?.22:bus?l*.9:l*.59],[0,truck?2.12:bus?2.1:1.29,truck?l*.518:-.09],scale);
          if(!bus&&!truck)put(road.roof,pose,[w*.80,.10,l*.33],[0,van?1.80:1.64,-.15],scale);
          if(!wide)for(const dx of [-1,1])for(const dz of [-1,1]){
            const tyre=truck?.85:.62;
            put(road.wheels,pose,[.22,tyre,tyre],[dx*w*.47,tyre*.5,dz*l*.32],scale);
            put(road.rims,pose,[.04,tyre*.56,tyre*.56],[dx*(w*.47+.12),tyre*.5,dz*l*.32],scale);
          }
          for(const side of [-1,1]){put(road.lights,pose,[.41,.17,.11],[side*w*.32,.82,l*.50],scale);put(road.rear,pose,[.29,.18,.09],[side*w*.37,.84,-l*.50],scale);}
      }
    }
    if(firstStation){
      const p=sample(firstStation.geo,firstStation.geo.len*.51);
      if(p)trafficCamera={target:vec(p.x,p.y+4,p.z),angle:p.angle,name:firstStation.name};
    }
    movingPoints.setDrawRange(0,count);movingPoints.attributes.position.needsUpdate=true;movingPoints.attributes.color.needsUpdate=true;
    commit(road);
  }
  function railFrame(minute,mode,dist) {
    reset(rail);trainCamera=null;if(!railData)return;
    const sec=Math.floor(minute*60);
    if(snapshotSecond!==sec){
      active=(trainPositions?.(railData,minute)||[]).filter(t=>Number.isFinite(t.lon)&&Number.isFinite(t.lat));
      snapshotSecond=sec;
    }
    const city=active.filter(t=>t.inCity!==false);
    // A manual selection may also be an approach listed in the sidebar.
    let selected=focusId!=null?active.find(t=>String(t.id)===String(focusId)):
      city.find(t=>t.id===autoFocusId)||city[0]||active[0];
    if(selected&&mode==='rail')autoFocusId=selected.id;
    const wide=mode==='city'||mode==='rail-overview';
    const scale=wide?clamp(dist/2700,1,3):1;
    const seen=mode==='rail'&&selected?[selected,...active.filter(t=>t!==selected&&Math.abs(t.lat-selected.lat)<.004&&Math.abs(t.lon-selected.lon)<.006)]:city;
    const detailedPath=mode==='rail'&&selected?railPaths.get(selected.pathKey??selected.line):null;
    if(detailedPath&&deckKey!==detailedPath.id){
      removeDeck(trackDeck);trackDeck=makeDeck([detailedPath],true);deckKey=detailedPath.id;
    }
    if(trackDeck)trackDeck.visible=!!detailedPath;
    for(const train of seen){
      const [x,z]=project(train.lon,train.lat),a=(180-(train.bearing||0))*Math.PI/180;
      if(train===selected)trainCamera={target:vec(x,height(x,z)+4,z),angle:a,name:train.id};
      const pnt=railPaths.get(train.pathKey??train.line);
      const best=pnt?closest(pnt.geo,x,z):null,along=best?sample(pnt.geo,best.d):null;
      const sign=along&&Math.cos(along.angle-a)<0?-1:1;
      const carLen=20, consist=3;
      for(let i=0;i<consist;i++){
        const offset=(i*(carLen+.55)+carLen*.5)*scale;
        const coord=best?best.d-sign*offset:0;
        const pt=best?sample(pnt.geo,coord,sign):{x:x-Math.sin(a)*offset,z:z-Math.cos(a)*offset,y:height(x,z),angle:a};
        if(best){
          const extra=(coord-clamp(coord,0,pnt.geo.len))*sign;
          pt.x+=Math.sin(pt.angle)*extra;pt.z+=Math.cos(pt.angle)*extra;
        }
        pt.y+=wide?18:4.5;
        put(rail.frame,pt,[2.7,.48,carLen-.2],[0,.57,0],scale);
        put(rail.base,pt,[2.83,2.7,carLen-.36],[0,2.05,0],scale);
        put(rail.roof,pt,[2.56,.32,carLen-.7],[0,3.51,0],scale);
        if(wide)continue;
        for(const side of [-1,1]){
          put(rail.window,pt,[.05,.81,carLen-.9],[side*1.425,2.56,0],scale);
          for(const k of [-1,0,1])put(rail.door,pt,[.07,2.1,1.23],[side*1.45,1.85,k*6.25],scale);
          for(const k of [-2,-1,0,1])put(rail.glazing,pt,[.06,.81,.16],[side*1.46,2.56,k*2.6+1.3],scale);
        }
        if(i===0||i===consist-1){
          const face=i===0?1:-1;
          put(rail.front,pt,[2.5,1,.09],[0,2.55,face*(carLen*.5-.16)],scale);
          for(const q of [-1,1])put(rail.lamp,pt,[.41,.19,.15],[q*.86,1.66,face*(carLen*.5-.12)],scale);
        }
      }
    }
    commit(rail);
  }
  return {group,setData,activeTrains:()=>active, setRailFocus(id){focusId=id;autoFocusId=null;},
    frame(minute,mode,distance,trafficOn,railOn,scenario){
      roadGroup.visible=!!trafficOn;trainGroup.visible=!!railOn;
      if(overviewTracks)overviewTracks.visible=mode==='rail-overview'&&railOn;
      if(streetDeck)streetDeck.visible=mode==='traffic'&&trafficOn;if(trackDeck)trackDeck.visible=mode==='rail'&&railOn;
      if(trafficOn)roadFrame(minute,mode,distance,scenario);if(railOn)railFrame(minute,mode,distance);
      return mode==='traffic'?trafficCamera:mode==='rail'?trainCamera:null;
    }
  };
}
