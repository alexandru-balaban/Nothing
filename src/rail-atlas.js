// The bundled swisstopo raster is rectified to the same metre grid as city terrain.
import {project} from './scene-terrain.js';

let request;
export function loadRailAtlas(){
  if(!request){
    const base=import.meta.env.BASE_URL+'data/rail-overview';
    request=(async()=>{
      const response=await fetch(base+'.json');
      if(!response.ok)throw new Error('Regional map metadata unavailable');
      const {bounds:[west,south,east,north]}=await response.json();
      const image=new Image();image.src=base+'.webp';await image.decode();
      const [x,z]=project(west,north),[right,bottom]=project(east,south);
      return {image,x,z,w:right-x,h:bottom-z};
    })().catch(error=>{request=null;throw error;});
  }
  return request;
}
