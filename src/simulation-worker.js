import {loadData,runScenario} from './engine.js';
let dataPromise, infrastructurePromise, corridorsPromise, boundaryPromise;
const accessArchives=new Map();

async function readPlanningData(name) {
  const base = new URL(import.meta.env?.BASE_URL || '/', self.location.origin);
  const response = await fetch(new URL('data/' + name, base));
  if (!response.ok) throw new Error('Planning data is unavailable: ' + name);
  if(!name.endsWith('.gz'))return response.json();
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes[0]!==31||bytes[1]!==139)return JSON.parse(new TextDecoder().decode(bytes));
  const decoded=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(decoded).json();
}

function accessArchive(name) {
  if(!accessArchives.has(name)){
    const request=readPlanningData(name).catch(()=>{
      accessArchives.delete(name);
      return null;
    });
    accessArchives.set(name,request);
  }
  return accessArchives.get(name);
}

async function accessData() {
  const [accessNetwork,regionalRoad]=await Promise.all([accessArchive('access-network.gz'),accessArchive('regional-road.json')]);
  return {accessNetwork,regionalRoad};
}
function cityBoundary() {
  if(!boundaryPromise)boundaryPromise=readPlanningData('rail.json').then(d=>d.boundary)
    .catch(error=>{boundaryPromise=null;throw error;});
  return boundaryPromise;
}
async function plannerTools(){
  if(!infrastructurePromise){
    const modules=import.meta.glob('./infrastructure.js');
    if(!modules['./infrastructure.js'])throw new Error('The infrastructure module is unavailable.');
    infrastructurePromise=modules['./infrastructure.js']();
  }
  if(!corridorsPromise)corridorsPromise=readPlanningData('planning-corridors.json')
    .catch(error=>{corridorsPromise=null;throw error;});
  return Promise.all([infrastructurePromise,corridorsPromise]);
}
self.onmessage=async ({data:message})=>{
  const planning=['optimize','applyPlan','designImpact'].includes(message.kind);
  try {
    if(!dataPromise)dataPromise=loadData();
    const data=await dataPromise;
    if(planning){
      const [[planner,corridors],access]=await Promise.all([plannerTools(),accessData()]);
      const planningData={...data,...access};
      let value;
      if(message.kind==='designImpact'){
        const boundary=await cityBoundary();
        value=planner.designImpact(planningData,message.scenario,message.winner,boundary,message.exploratory===true);
      }else if(message.kind==='optimize'){
        value=planner.optimizeInfrastructure(planningData,message.scenario,message.plan,corridors);
      }else{
        value=planner.planOperations(planningData,message.scenario,message.winner);
      }
      self.postMessage({kind:'plannerResult',plannerRequest:message.plannerRequest,value});
      return;
    }
    if(message.kind==='init')self.postMessage({kind:'data',data:{stores:data.stores,hubs:data.hubs,origin:data.origin}});
    const result=await runScenario(data,message.scenario);
    self.postMessage({kind:'result',request:message.request,result});
  }catch(error){
    self.postMessage({kind:planning?'plannerError':'error',plannerRequest:message.plannerRequest,request:message.request,reason:error?.message||String(error)});
  }
};
