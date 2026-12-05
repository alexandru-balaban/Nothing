// Shared tunnel volume (pallets/day): set by the Overview slider, read by the Hub page.
let perDay=null,returns=false;
const listeners=new Set();
export const getVolume=()=>({perDay,returns});
export function setVolume(next){
  const changed=next.perDay!==undefined&&next.perDay!==perDay||next.returns!==undefined&&next.returns!==returns;
  if(next.perDay!==undefined)perDay=next.perDay;if(next.returns!==undefined)returns=next.returns;
  if(changed)for(const f of listeners)f({perDay,returns});
}
export const onVolume=f=>{listeners.add(f);return()=>listeners.delete(f);};
