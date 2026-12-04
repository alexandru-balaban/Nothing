import {loadData,runScenario} from './engine.js';
let dataPromise, infrastructurePromise, corridorsPromise;
async function plannerTools(){
  if(!infrastructurePromise){
    const modules=import.meta.glob('./infrastructure.js');
    if(!modules['./infrastructure.js'])throw new Error('The infrastructure module is unavailable.');
    infrastructurePromise=modules['./infrastructure.js']();
  }
  if(!corridorsPromise)corridorsPromise=fetch('/data/planning-corridors.json').then(r=>{
    if(!r.ok)throw new Error('Federal planning geometry is unavailable.');
    return r.json();
  });
  return Promise.all([infrastructurePromise,corridorsPromise]);
}
self.onmessage=async ({data:message})=>{
  const planning=message.kind==='optimize'||message.kind==='applyPlan';
  try {
    if(!dataPromise)dataPromise=loadData();
    const data=await dataPromise;
    if(planning){
      const [planner,corridors]=await plannerTools();
      const value=message.kind==='optimize'
        ?await planner.optimizeInfrastructure(data,message.scenario,message.plan,corridors)
        :await planner.planOperations(data,message.scenario,message.winner);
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
