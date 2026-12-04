const pages = {
  overview: ['Zürich freight planner', 'Estimate your hub’s earnings and its effect on road traffic.'],
  designs: ['Hub and tunnel designs', 'Compare sites, change an alignment and choose a design to replay.'],
  replay: ['Traffic replay', 'Compare the same deliveries with and without the tunnel.'],
};
const aliases = {simulator:'overview', 'infrastructure-planner':'designs', network:'replay', analytics:'replay'};
const modes = ['city','traffic','rail','follow','tunnel'];

export function readWorkspace(url) {
  const hash = url.hash.slice(1);
  const mode = url.searchParams.get('view');
  const page = Object.hasOwn(pages,hash) ? hash : Object.hasOwn(aliases,hash) ? aliases[hash] : modes.includes(mode) ? 'replay' : 'overview';
  return {page, mode:page==='replay' && modes.includes(mode) ? mode : hash==='analytics' ? 'city' : null};
}

export function createWorkspace(onChange) {
  const title = document.getElementById('workspace-title');
  const links = [...document.querySelectorAll('[data-nav]')];
  let page, lastUrl;
  function show(focus) {
    if (lastUrl===location.href) return;
    lastUrl=location.href;
    const route=readWorkspace(new URL(location.href));
    page=route.page;
    document.querySelectorAll('[data-workspace]').forEach(el=>{el.hidden=el.dataset.workspace!==page;});
    for(const link of links) {
      const selected=link.dataset.nav===page;
      link.classList.toggle('active',selected);
      if(selected) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    }
    title.textContent=pages[page][0];
    document.getElementById('workspace-description').textContent=pages[page][1];
    document.title=pages[page][0]+' · nothing.';
    if(location.hash==='#analytics') document.getElementById('operating-analysis').open=true;
    if(focus) {window.scrollTo({top:0,behavior:'instant'});title.focus({preventScroll:true});}
    onChange(route);
  }
  function go(next,mode) {
    const url=new URL(location.href);
    url.hash=next;
    if(next==='replay'&&modes.includes(mode)) url.searchParams.set('view',mode); else url.searchParams.delete('view');
    if(location.href!==url.href) history.pushState(null,'',url);
    show(true);
  }
  for(const link of [...links,document.querySelector('.brand')]) {
    link.addEventListener('click',e=>{
      if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
      e.preventDefault();go(link.dataset.nav||'overview');
    });
  }
  window.addEventListener('popstate',()=>show(true));
  window.addEventListener('hashchange',()=>show(true));
  return {go,start:()=>show(false),current:()=>page,setReplayMode(mode) {
    if(page!=='replay'||(mode!==null&&!modes.includes(mode)))return;
    const url=new URL(location.href);
    if(mode===null)url.searchParams.delete('view');else url.searchParams.set('view',mode);
    if(location.href!==url.href)history.replaceState(null,'',url);
    lastUrl=url.href;
  }};
}
