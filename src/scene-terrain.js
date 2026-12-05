import * as T from 'three';

const lat0 = 47.386, lon0 = 8.53;
const lonScale = 111320 * Math.cos(lat0 * Math.PI / 180);
export const project = (lon, lat) => [(lon - lon0) * lonScale, (lat0 - lat) * 111180];

export async function loadMapFile(filename) {
  const response = await fetch(import.meta.env.BASE_URL + 'data/' + filename);
  if (!response.ok) throw new Error('Could not load the local Zürich map.');
  const bytes = await response.arrayBuffer();
  if (new Uint8Array(bytes)[0] !== 31) return JSON.parse(new TextDecoder().decode(bytes));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}

export function makeTerrain(raw, detailedBuildings, opts = {}) {
  const group = new T.Group(), buildings = new T.Group();
  const {x, z, step, nx, nz, heights} = raw.elevation;
  function h(px, pz) {
    const u = Math.min(nx - 1.001, Math.max(0, (px-x)/step));
    const v = Math.min(nz - 1.001, Math.max(0, (pz-z)/step));
    const i = Math.floor(u), j = Math.floor(v), a = u-i, b = v-j;
    const top = heights[j*nx+i]*(1-a) + heights[j*nx+i+1]*a;
    const bottom = heights[(j+1)*nx+i]*(1-a) + heights[(j+1)*nx+i+1]*a;
    return ((1-b)*top+b*bottom-405)*.84;
  }
  const mesh = (verts, colors, indices, parent=group) => {
    if (!verts.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    const m = new T.Mesh(g, new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}));
    parent.add(m);
    return m;
  };
  const lines = (verts, colors, parent=group, opacity=1) => {
    if (!verts.length) return;
    const g = new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(verts,3));
    g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    parent.add(new T.LineSegments(g,new T.LineBasicMaterial({vertexColors:true,transparent:opacity<1,opacity,depthWrite:false})));
  };
  const addColor = (dst,c,k=1) => dst.push(c.r*k,c.g*k,c.b*k);
  const paint = (hex) => new T.Color(hex);
  let vertices=[],colors=[],triangles=[];
  const base = paint('#192c37');
  for (let j=0;j<nz;j++) for (let i=0;i<nx;i++) {
    const px=x+i*step,pz=z+j*step, y=h(px,pz);
    vertices.push(px,y,pz);
    const slope = Math.min(.33,Math.max(-.23, (h(px-60,pz-30)-y)/80));
    addColor(colors,base,1+slope+Math.min(.12,Math.max(0,y/2500)));
    if (i<nx-1 && j<nz-1) {
      const k=j*nx+i;
      triangles.push(k,k+nx,k+1,k+1,k+nx,k+nx+1);
    }
  }
  mesh(vertices,colors,triangles);
  function flatAreas(list, isWater) {
    const pos=[],col=[],idx=[];
    const swatches = isWater ? {lake:paint('#174555'),river:paint('#20586a'),fallback:paint('#1d4454')} :
      {wood:paint('#162d32'),grass:paint('#203634'),farmland:paint('#263a39'),fallback:paint('#203036')};
    for (const [kind,ring,...holes] of list) {
      if (ring.length<3) continue;
      const outer = ring.map(([a,b])=>new T.Vector2(a,b));
      const holeVecs=holes.filter(r=>r.length>2).map(r=>r.map(([a,b])=>new T.Vector2(a,b)));
      const faces=T.ShapeUtils.triangulateShape(outer,holeVecs);
      const offset=pos.length/3,c=swatches[kind]||swatches.fallback;
      // Water is batched by source-tile polygons; keep a constant level on the lake.
      for (const v of [...outer,...holeVecs.flat()]) {
        pos.push(v.x,h(v.x,v.y)+(isWater?6:2),v.y);addColor(col,c);
      }
      for (const f of faces) idx.push(offset+f[0],offset+f[1],offset+f[2]);
    }
    const layer=mesh(pos,col,idx);
    if(layer){layer.material.polygonOffset=true;layer.material.polygonOffsetFactor=-1;}
  }
  flatAreas(raw.green,false);flatAreas(raw.water,true);
  const contPos=[],contCol=[],contColor=paint('#3a5353');
  for(const [,path] of raw.contours) for(let i=1;i<path.length;i++){
    for(const [px,pz] of [path[i-1],path[i]]){contPos.push(px,h(px,pz)+3,pz);addColor(contCol,contColor);}
  }
  lines(contPos,contCol,group,.43);

  const roadPos=[],roadCol=[],majorPos=[],majorColors=[],majorTri=[];
  const palette={motorway:'#708590',trunk:'#758894',primary:'#6d808c',secondary:'#586c78',tertiary:'#526673',minor:'#435866',service:'#354957',path:'#354852',rail:'#52616d',transit:'#4b626e'};
  const roadColors=Object.fromEntries(Object.entries(palette).map(([key,val])=>[key,paint(val)]));
  for (const [kind,path] of raw.roads) {
    const c=roadColors[kind]||roadColors.minor;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i], ya=h(...a)+4,yb=h(...b)+4;
      roadPos.push(a[0],ya,a[1],b[0],yb,b[1]);addColor(roadCol,c);addColor(roadCol,c);
      if(!['path','transit'].includes(kind)){
        const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
        const w=kind==='minor'?2.9:kind==='service'?2.0:kind==='tertiary'?3.4:kind==='rail'?2.4:kind==='secondary'?4.3:6;
        const ax=-dz*w/l,az=dx*w/l,k=majorPos.length/3;
        majorPos.push(a[0]+ax,ya,a[1]+az,a[0]-ax,ya,a[1]-az,b[0]+ax,yb,b[1]+az,b[0]-ax,yb,b[1]-az);
        for(let v=0;v<4;v++)addColor(majorColors,c,1.08);
        majorTri.push(k,k+1,k+2,k+2,k+1,k+3);
      }
    }
  }
  mesh(majorPos,majorColors,majorTri);lines(roadPos,roadCol);
  const bPos=[],bCol=[],bFaces=[];
  const roof=paint('#60788a'),wall=paint('#314655');
  const build = detailedBuildings || raw.buildings;
  for(let [height,ring] of build){
    if(ring.length<3) continue;
    const cx=ring.reduce((s,p)=>s+p[0],0)/ring.length, cz=ring.reduce((s,p)=>s+p[1],0)/ring.length;
    if(opts.towers){const r=Math.abs(Math.sin(cx*.731+cz*1.913)*9631.17)%1; if(height>=11&&r<opts.towers)height*=1.8+r/opts.towers*2.6;}
    const floor=h(cx,cz), top=floor+Math.max(5,height)*1.95+5;
    const shade=.69+ .41*Math.abs(Math.sin(cx*.061+cz*.053));
    const poly=ring.map(p=>new T.Vector2(...p));
    const faces=T.ShapeUtils.triangulateShape(poly,[]),k=bPos.length/3;
    let roofC=roof,wallC=wall;
    if(opts.palette){const pal=opts.palette,r=Math.abs(Math.sin(cx*12.9898+cz*78.233)*43758.5453)%1;
      const c=height>24?pal.tall:pal.low[Math.floor(r*pal.low.length)];roofC=c.roofC||(c.roofC=paint(c.roof));wallC=c.wallC||(c.wallC=paint(c.wall));}
    for(const p of poly){bPos.push(p.x,top,p.y);addColor(bCol,roofC,shade);}
    for(const f of faces)bFaces.push(k+f[0],k+f[1],k+f[2]);
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],idx=bPos.length/3;
      const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
      const tint=.8+.3*(dx/l+dz/l);
      bPos.push(a[0],floor-3,a[1],b[0],floor-3,b[1],b[0],top,b[1],a[0],top,a[1]);
      for(const light of [.72,.72,1,1])addColor(bCol,wallC,light*tint*shade);
      bFaces.push(idx,idx+1,idx+2,idx,idx+2,idx+3);
    }
  }
  const architecture=mesh(bPos,bCol,bFaces,buildings);
  const cutCenter={value:new T.Vector2(0,0)},cutRadius={value:-1};
  if(architecture)architecture.material.onBeforeCompile=(shader)=>{
    shader.uniforms.cutCenter=cutCenter;shader.uniforms.cutRadius=cutRadius;
    shader.uniforms.windowRange={value:opts.windowRange??440};shader.uniforms.windowLit={value:opts.windowLit??.895};
    shader.uniforms.windowGlow={value:new T.Color(opts.windowGlow??'#000000')};shader.uniforms.windowGlowMix={value:opts.windowGlow?1:0};
    shader.vertexShader='varying vec2 mapXZ; varying vec3 mapXYZ;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nmapXZ=position.xz;mapXYZ=position;');
    shader.fragmentShader='varying vec2 mapXZ;varying vec3 mapXYZ;uniform vec2 cutCenter;uniform float cutRadius;uniform float windowRange;uniform float windowLit;uniform vec3 windowGlow;uniform float windowGlowMix;\n'+shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif(cutRadius>0. && distance(mapXZ,cutCenter)<cutRadius) discard;').replace('#include <color_fragment>', `#include <color_fragment>
      float winFade=1.-smoothstep(windowRange*.7,windowRange,distance(mapXYZ,cameraPosition));
      if(winFade>0.){
        vec3 surfN=normalize(cross(dFdx(mapXYZ),dFdy(mapXYZ)));
        if(abs(surfN.y)<.15){
          vec2 axis=normalize(vec2(surfN.z,-surfN.x));
          float u=dot(mapXYZ.xz,axis)/3.35, v=mapXYZ.y/3.65;
          vec2 cell=fract(vec2(u,v));
          float pane=step(.20,cell.x)*step(cell.x,.77)*step(.30,cell.y)*step(cell.y,.80);
          float lit=step(windowLit,fract(sin(dot(floor(vec2(u,v)),vec2(17.13,31.7)))*463.53));
          vec3 glass=mix(vec3(.034,.070,.094),vec3(.21,.19,.15),lit);
          glass=mix(glass,windowGlow,lit*windowGlowMix);
          diffuseColor.rgb=mix(diffuseColor.rgb,glass,pane*.78*winFade);
        }
      }`);

  };
  group.add(buildings);
  return {group,buildings,height:h,cutaway(px,pz,radius){cutCenter.value.set(px,pz);cutRadius.value=radius;}};
}
