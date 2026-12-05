// Offline regional overview in Web Mercator. All editable plan coordinates are WGS84.
const tileZoom = 12;
const earthPixels = 256 * 2 ** tileZoom;
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
function project([lon,lat]){
  const radians=clamp(lat,-85,85)*Math.PI/180;
  return [(lon+180)/360*earthPixels,(1-Math.asinh(Math.tan(radians))/Math.PI)/2*earthPixels];
}
function unproject([x,y]){
  return [360*x/earthPixels-180,Math.atan(Math.sinh(Math.PI*(1-2*y/earthPixels)))*180/Math.PI].map(v=>Number(v.toFixed(6)));
}

// Only the places that matter for the story; the basemap's own labels are blurred away.
export const PLACES=[['ZÜRICH',8.541,47.378,15],['Dietikon',8.401,47.404,11],['Baden',8.306,47.474,11],['Lenzburg',8.175,47.389,11],['Zürichsee',8.62,47.29,11,'italic']];
export function placeNames(ctx,view,w,h){
  ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';
  for(const [name,lon,lat,size,style] of PLACES){
    const [x,y]=view([lon,lat]);if(x<-40||y<-20||x>w+40||y>h+20)continue;
    ctx.font=(style||'')+' '+(size>12?'800':'650')+' '+size+'px Inter, sans-serif';
    ctx.fillStyle=style?'#5f8fa8':size>12?'#cfe0d7':'#8fa59a';
    if(size>12){ctx.letterSpacing='3px';}
    ctx.fillText(name,x,y);ctx.letterSpacing='0px';
  }
  ctx.restore();
}
export function createPlannerMap(host, onClick, onSite){
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-label','Regional map of tunnel alignment alternatives and hub sites. The editor also accepts longitude and latitude.');
  host.prepend(canvas);
  const ctx=canvas.getContext('2d');
  let w=0,h=0,scale=1,center=project([8.30,47.39]),model=null,regions=null,base=null,image=null,drag=null,zoomed=false,dead=false;
  const view=p=>{const [x,y]=project(p);return [(x-center[0])*scale+w/2,(y-center[1])*scale+h/2]};
  const world=(x,y)=>[center[0]+(x-w/2)/scale,center[1]+(y-h/2)/scale];
  function fit(){
    if(!model||!w||!h) return;
    const points=[model.origin,...model.sites,...(model.paths||[]).flatMap(o=>o.path.map(([lon,lat])=>({lon,lat})))].map(p=>project([p.lon,p.lat]));
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
    center=[(x0+x1)/2,(y0+y1)/2];scale=clamp(Math.min((w-94)/Math.max(240,x1-x0),(h-102)/Math.max(240,y1-y0)),.025,10);zoomed=false;
  }
  function line(points,close=false){
    ctx.beginPath();points.forEach((p,i)=>{const q=view(p);if(i)ctx.lineTo(...q);else ctx.moveTo(...q)});if(close)ctx.closePath();
  }
  function label(x,y,text,fill,offset=8){
    ctx.font='600 11px Inter, sans-serif';
    const width=ctx.measureText(text).width+10,l=clamp(x-width/2,4,Math.max(4,w-4-width)),t=clamp(y+offset,3,h-19);
    ctx.fillStyle='rgba(11,17,24,.92)';ctx.fillRect(l,t,width,17);
    ctx.fillStyle=fill;ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillText(text,l+5,t+8.5);
  }
  function pin(p,origin=false,selected=false){
    const [x,y]=view([p.lon,p.lat]);
    if(x < -10 || y < -10 || x>w+10 || y>h+10) return;
    const r=selected?8:p.color?6.5:4.6;
    if(p.inspected){ctx.strokeStyle=p.color||'#a24d2c';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,r+5,0,Math.PI*2);ctx.stroke();}
    ctx.fillStyle=origin?'#e8f3ee':p.color||(selected?'#36D399':'#7c8aa0');
    ctx.strokeStyle='#0b1118';ctx.lineWidth=selected?3:2;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.stroke();
    if(selected||origin||p.inspected) label(x,y,origin?'Consolidation origin':p.name,'#e8f3ee',origin?8:-26);
  }
  function paint(){
    if(!ctx||!w||!h)return;
    ctx.clearRect(0,0,w,h);ctx.fillStyle='#0b1118';ctx.fillRect(0,0,w,h);
    if(base&&image){
      const x=(base.x-center[0])*scale+w/2,y=(base.y-center[1])*scale+h/2;
      ctx.filter='blur(4px) invert(1) hue-rotate(180deg) saturate(.4) brightness(.42) contrast(.9)';ctx.globalAlpha=.9;ctx.drawImage(image,x,y,base.width*scale,base.height*scale);ctx.globalAlpha=1;ctx.filter='none';
    }
    placeNames(ctx,view,w,h);
    if(regions?.features){
      for(const f of regions.features){
        if(f.properties.kind!=='Planungskorridor'&&f.properties.kind!=='Planungsperimeter (PP) Hub')continue;
        const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.type==='MultiPolygon'?f.geometry.coordinates:[];
        ctx.fillStyle='rgba(54,211,153,.10)';ctx.strokeStyle='rgba(54,211,153,.45)';ctx.lineWidth=1;
        for(const rings of polys){line(rings[0],true);ctx.fill();ctx.stroke();}
      }
    }
    if(model){
      for(const p of [...model.paths].sort((a,b)=>Number(a.selected)-Number(b.selected))){
        if(!p.path?.length)continue;
        line(p.path);ctx.lineWidth=p.selected?3.5:1.5;ctx.strokeStyle=p.selected?'#36D399':'#7c8aa0';ctx.lineJoin='round';ctx.setLineDash(p.selected?[]:[5,4]);ctx.stroke();
      }
      ctx.setLineDash([]);
      for(const p of model.waypoints||[]){
        const [x,y]=view(p);ctx.fillStyle='#fae9d5';ctx.strokeStyle='#9c4926';ctx.lineWidth=1.5;ctx.fillRect(x-4,y-4,8,8);ctx.strokeRect(x-4,y-4,8,8);
      }
      model.sites.forEach(s=>pin(s,false,s.id===model.siteId));pin(model.origin,true);
    }
    const metresPerPixel=40075016.69*Math.cos(unproject(center)[1]*Math.PI/180)/earthPixels/scale;
    const target=70*metresPerPixel,km=[.1,.25,.5,1,2,5,10,20,50,100].filter(d=>d*1000<=target).at(-1)||.1;
    const length=km*1000/metresPerPixel;
    ctx.fillStyle='rgba(11,17,24,.85)';ctx.fillRect(8,h-27,length+15,21);
    ctx.strokeStyle='#a9c6b8';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(14,h-13);ctx.lineTo(14,h-9);ctx.lineTo(14+length,h-9);ctx.lineTo(14+length,h-13);ctx.stroke();
    ctx.fillStyle='#cfe0d7';ctx.font='10px Inter,sans-serif';ctx.textAlign='left';ctx.textBaseline='bottom';ctx.fillText(km+' km',14,h-13);
  }
  function resize(){
    const r=host.getBoundingClientRect();w=Math.round(r.width);h=Math.round(r.height);
    const dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    ctx?.setTransform(dpr,0,0,dpr,0,0);if(!zoomed)fit();paint();
  }
  async function loadBase(){
    try{
      const r=await fetch('/data/plan-basemap.json');if(!r.ok)return;const metadata=await r.json();
      const img=new Image();img.src='/data/plan-basemap.webp';await img.decode();
      if(!dead){base=metadata;image=img;paint();}
    }catch{/* The federal vector overlay and interactive coordinates remain available. */}
  }
  function zoom(factor,x=w/2,y=h/2){
    const p=world(x,y);scale=clamp(scale*factor,.025,12);center=[p[0]-(x-w/2)/scale,p[1]-(y-h/2)/scale];zoomed=true;paint();
  }
  function local(e){const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]}
  canvas.addEventListener('pointerdown',e=>{if(e.button!==0)return;const [x,y]=local(e);drag={x,y,c:[...center],moved:false};canvas.setPointerCapture(e.pointerId)});
  canvas.addEventListener('pointermove',e=>{
    if(!drag)return;const [x,y]=local(e),dx=x-drag.x,dy=y-drag.y;
    if(drag.moved||Math.hypot(dx,dy)>4){drag.moved=true;zoomed=true;center=[drag.c[0]-dx/scale,drag.c[1]-dy/scale];paint();}
  });
  function siteAt(x,y){
    if(!model)return null;let best=null,bd=14;
    for(const s of model.sites){const [sx,sy]=view([s.lon,s.lat]);const d=Math.hypot(sx-x,sy-y);if(d<bd){bd=d;best=s;}}
    return best;
  }
  canvas.addEventListener('pointerup',e=>{if(!drag)return;const clicked=!drag.moved;drag=null;if(clicked){const [x,y]=local(e);const hit=onSite&&!host.classList.contains('decision-picking')?siteAt(x,y):null;if(hit)onSite(hit.id);else onClick(unproject(world(x,y)));}});
  canvas.addEventListener('mousemove',e=>{if(drag||!onSite)return;const [x,y]=local(e);canvas.style.cursor=host.classList.contains('decision-picking')?'crosshair':siteAt(x,y)?'pointer':'grab';});
  canvas.addEventListener('pointercancel',()=>drag=null);
  canvas.addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();zoom(e.deltaY<0?1.2:1/1.2,...local(e))},{passive:false});
  const observer=new ResizeObserver(resize);observer.observe(host);loadBase();
  return {update(value){model=value;if(!zoomed)fit();paint()},setRegions(value){regions=value;paint()},zoomIn(){zoom(1.55)},zoomOut(){zoom(1/1.55)},fit(){fit();paint()},dispose(){dead=true;observer.disconnect()}};
}
