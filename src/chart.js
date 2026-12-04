const series = [
  {key:'zentrum',name:'Zürich Zentrum',color:'#277663'},
  {key:'oerlikon',name:'Oerlikon',color:'#53879e'},
  {key:'urdorf',name:'Urdorf',color:'#bc874d'},
  {key:'direct',name:'Direct road',color:'#7d758e'}
];

const ns = 'http://www.w3.org/2000/svg';
function svgElement(tag, attrs, content) {
  const node = document.createElementNS(ns, tag);
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

export function renderChart(container, legend, result) {
  const curves = result.curves.filter(p => Number.isFinite(p.pallets)).toSorted((a,b) => a.pallets-b.pallets);
  container.replaceChildren();
  legend.replaceChildren();
  if (!curves.length) return;
  const w=660, h=170, left=39, right=12, top=12, bottom=33;
  const values=curves.flatMap(p=>series.map(s=>p[s.key])).filter(Number.isFinite);
  const minX=curves[0].pallets,maxX=curves.at(-1).pallets;
  const lo=Math.min(...values),hi=Math.max(...values);
  const tick=Math.max(1,Math.ceil((hi-lo)/4));
  const yMin=Math.max(0,Math.floor(lo/tick)*tick),yMax=Math.max(yMin+tick,Math.ceil(hi/tick)*tick);
  const x = value => left+(value-minX)/Math.max(maxX-minX,1)*(w-left-right);
  const y = value => top+(yMax-value)/Math.max(yMax-yMin,1)*(h-top-bottom);
  const svg = svgElement('svg',{viewBox:'0 0 '+w+' '+h,role:'img','aria-label':'Modeled cost per pallet at different daily pallet volumes'});
  const label = (x,y,s,anchor='middle')=>svg.append(svgElement('text',{x,y,fill:'#6d7a70','font-size':11,'font-family':'Inter, sans-serif','text-anchor':anchor},s));
  for(let v=yMin;v<=yMax;v+=tick){
    svg.append(svgElement('line',{x1:left,y1:y(v),x2:w-right,y2:y(v),stroke:'#dde4dd','stroke-dasharray':'3 4'}));label(left-8,y(v)+4,v,'end');
  }
  const tickPoints = [...new Set([0,Math.round((curves.length-1)/3),Math.round(2*(curves.length-1)/3),curves.length-1])];
  for(const i of tickPoints)label(x(curves[i].pallets),h-16,curves[i].pallets);
  label((w+left-right)/2,h-2,'Pallets per day');
  for(const s of series){
    const pts=curves.filter(p=>Number.isFinite(p[s.key]));
    svg.append(svgElement('path',{d:pts.map((p,i)=>(i?'L':'M')+x(p.pallets)+','+y(p[s.key])).join(' '),fill:'none',stroke:s.color,'stroke-width':s.key===result.selected.id?3:2.1,'stroke-dasharray':s.key==='direct'?'6 4':'none','stroke-linecap':'round','stroke-linejoin':'round'}));
    const item=document.createElement('span'),swatch=document.createElement('i');swatch.style.background=s.color;item.append(swatch,s.name);legend.append(item);
  }
  const current=result.totalPallets;
  if(current>=minX&&current<=maxX){svg.append(svgElement('line',{x1:x(current),x2:x(current),y1:top,y2:h-bottom,stroke:'#8a988a','stroke-dasharray':'2 5'}));svg.append(svgElement('circle',{cx:x(current),cy:y(result.selected.costPerPallet),r:3.8,fill:'#234638',stroke:'white','stroke-width':1.3}));}
  const tooltip=document.createElement('div');tooltip.className='chart-tooltip';tooltip.hidden=true;
  svg.addEventListener('pointermove',e=>{
    const rect=svg.getBoundingClientRect(), ratio=(e.clientX-rect.left)/rect.width;
    const val=minX+(ratio*w-left)/(w-left-right)*(maxX-minX);
    const p=curves.reduce((best,pt)=>Math.abs(pt.pallets-val)<Math.abs(best.pallets-val)?pt:best,curves[0]);
    tooltip.textContent=p.pallets+' pallets/day\n'+series.map(s=>s.name+'  '+Number(p[s.key]).toFixed(2)+' CHF').join('\n');
    tooltip.style.left=Math.max(2,Math.min(container.clientWidth-140,e.clientX-rect.left+12))+'px';tooltip.hidden=false;
  });svg.addEventListener('pointerleave',()=>{tooltip.hidden=true});
  container.append(svg,tooltip);
}
