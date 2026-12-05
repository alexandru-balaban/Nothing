import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

/** Read a planning JSON asset, including compressed network data. */
export function readPlanningJson(name){
  const compressed=name.endsWith('.gz');
  const file=readFileSync(new URL('../../public/data/'+name+(compressed?'':'.json'),import.meta.url));
  return JSON.parse(compressed?gunzipSync(file):file);
}

/** Load fresh planning inputs for each caller. */
export function loadPlanningData(){
  return {
    origin:{id:'origin',lon:8.035,lat:47.392},
    stores:readPlanningJson('stores'),
    hubs:readPlanningJson('hubs'),
    distances:readPlanningJson('distances'),
    geometry:readPlanningJson('street-paths.gz'),
    context:readPlanningJson('demand-context'),
    congestionLinks:readPlanningJson('congestion-links'),
    regionalRoad:readPlanningJson('regional-road'),
    accessNetwork:readPlanningJson('access-network.gz')
  };
}
