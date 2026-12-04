import './rail-markers.css';

const node=(tag,cls,text)=>{
  const el=document.createElement(tag);el.className=cls;
  if(text!==undefined)el.textContent=text;
  return el;
};
const tripLabel=t=>[t.line,t.headsign,t.id].filter(Boolean).join(' · ');
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));

/** The same screen-space clustering is used by both the perspective and the flat map. */
export function createRailMarkers(host,follow){
  const layer=node('div','train-map-layer'),caption=node('div','train-map-caption');
  const credit=node('a','train-map-credit','© swisstopo');credit.hidden=true;
  credit.href='https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices';credit.target='_blank';credit.rel='noopener';
  const popup=node('div','train-map-popup'),list=node('div','train-map-list');
  const header=node('div','train-map-popup-head'),title=node('strong',''),close=node('button','','×');
  close.type='button';close.setAttribute('aria-label','Close nearby trains');
  close.onclick=()=>{popup.hidden=true;opened=null;};
  header.append(title,close);popup.append(header,list);layer.append(caption,credit,popup);host.append(layer);
  popup.hidden=true;layer.hidden=true;
  let stations=[],atlasReady=false;
  let opened=null,buttons=new Map(),pickMode=false,openSignature='';
  function showList(cluster,w,h){
    if(!cluster){opened=null;popup.hidden=true;return;}
    const {members,x,y}=cluster;
    popup.hidden=false;title.textContent=members.length+' trains here';
    const signature=members.map(t=>t.id).join('|');
    if(openSignature!==signature){
      list.replaceChildren(...members.map(t=>{
        const button=node('button',''),line=node('b','',t.line);
        button.type='button';button.dataset.trip=String(t.id);line.style.color=t.color||'#dbe7ed';
        button.append(line,node('span','',t.headsign||t.nextStation||t.station||'Train'),node('small','',String(t.id)));
        button.title=tripLabel(t);button.onclick=()=>follow(t.id);return button;
      }));
      openSignature=signature;
    }
    const pw=Math.min(248,w-14);
    popup.style.width=pw+'px';popup.style.left=clamp(x+8,7,w-pw-7)+'px';
    popup.style.top=clamp(y+13,7,Math.max(7,h-popup.offsetHeight-7))+'px';
  }
  function setStations(rail){
    for(const s of stations)s.el.remove();
    const all=rail?.stations?.map(s=>({name:s.name,coord:s.xy}))||[];
    stations=[];
    for(const name of ['Zürich HB','Zürich Oerlikon','Zürich Altstetten','Zürich Stadelhofen','Zürich Seebach','Zürich Tiefenbrunnen','Zürich Wollishofen','Zürich Leimbach']){
      const s=all.find(s=>s.name===name&&s.coord);
      if(!s)continue;
      const el=node('span','train-map-station',name==='Zürich HB'?name:name.replace('Zürich ',''));
      layer.prepend(el);stations.push({lon:s.coord[0],lat:s.coord[1],el});
    }
  }
  function update(trains,view,project,w,h,show){
    const overview=view==='rail-overview';
    layer.hidden=!show||!(overview||view==='city')||pickMode;
    if(layer.hidden){popup.hidden=true;opened=null;return;}
    const clusters=[];
    const active=trains.filter(t=>t.inCity!==false);
    for(const t of active){
      const pos=project(t);
      if(!pos)continue;const [x,y,angle]=pos;
      if(x<0||x>w||y<0||y>h)continue;
      const nearby=clusters.find(c=>Math.abs(x-c.x)<47&&Math.abs(y-c.y)<22);
      if(nearby){nearby.members.push(t);continue;}
      clusters.push({x,y,angle,members:[t]});
    }
    let openCluster=null;const next=new Map();
    for(const c of clusters){
      const t=c.members[0],key=String(t.id),many=c.members.length>1;
      let b=buttons.get(key);
      if(!b){
        b=node('button','train-map-marker');b.type='button';
        b.append(node('i','train-pointer','▸'),node('span','train-tag'));
        b.onclick=()=>{
          if(b.cluster.members.length===1)follow(b.cluster.members[0].id);
          else{opened=b.cluster.members[0].id;showList(b.cluster,host.clientWidth,host.clientHeight);}
        };
        layer.insertBefore(b,popup);
      }
      b.cluster=c;b.dataset.count=String(c.members.length);b.dataset.trip=key;
      b.style.left=c.x.toFixed(1)+'px';b.style.top=c.y.toFixed(1)+'px';
      b.style.setProperty('--line',many?'#b6dcf1':t.color||'#c6dfec');
      b.firstChild.textContent=many?'●':t.atStation?'▪':'▸';
      b.firstChild.style.transform=many||t.atStation?'':`rotate(${c.angle||0}deg)`;
      b.lastChild.textContent=many?String(c.members.length)+' trains':t.line;
      b.title=many?c.members.map(tripLabel).join('\n'):tripLabel(t)+' · '+(t.atStation?'at '+t.station:'toward '+t.nextStation);
      b.setAttribute('aria-label',many?'Inspect '+c.members.length+' nearby trains':'Follow '+tripLabel(t));
      if(opened!==null&&c.members.some(s=>s.id===opened))openCluster=c;
      next.set(key,b);
    }
    for(const [k,b] of buttons)if(!next.has(k))b.remove();
    buttons=next;
    const occupied=clusters.map(c=>[c.x-28,c.y-10,c.x+28,c.y+10]);
    for(const s of stations){
      const point=overview&&project(s);s.el.hidden=true;
      if(!point)continue;
      const [x,y]=point,tw=s.el.textContent.length*6.2+7;
      for(const [dx,dy] of [[5,13],[5,-26],[-tw-5,-23],[-tw-5,12]]){
        const x0=x+dx,y0=y+dy,x1=x0+tw,y1=y0+12;
        if(x0<5||x1>w-5||y0<5||y1>h-5||occupied.some(([l,t,r,b])=>l<x1&&r>x0&&t<y1&&b>y0))continue;
        s.el.hidden=false;s.el.style.left=x0+'px';s.el.style.top=y0+'px';occupied.push([x0,y0,x1,y1]);break;
      }
    }
    if(opened!==null)showList(openCluster,w,h);
    const visible=clusters.reduce((n,c)=>n+c.members.length,0);
    credit.hidden=!overview||!atlasReady;caption.hidden=!overview;caption.textContent=visible+' of '+active.length+' active city trains in view · symbols enlarged';
  }
  return {update,setStations,setAtlasReady(){atlasReady=true;},setPicking(v){pickMode=!!v;if(v)layer.hidden=true;},hide(){layer.hidden=true;popup.hidden=true;opened=null;},dispose(){layer.remove();}};
}
