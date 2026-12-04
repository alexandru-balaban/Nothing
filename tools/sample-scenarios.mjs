/** Generate independent synthetic days for training an estimator of route cost. */
import fs from 'node:fs';
import {trainingRows} from '../src/engine.js';
const directory=new URL('../public/data/',import.meta.url);
const read=name=>JSON.parse(fs.readFileSync(new URL(name,directory)));
const data={stores:read('stores.json'),hubs:read('hubs.json'),distances:read('distances.json'),context:read('demand-context.json'),congestionLinks:read('congestion-links.json')};
let state=372139;
const uniform=()=>(state=(Math.imul(1664525,state)+1013904223)>>>0)/2**32;
const rows=[];
const banners=['all','all','all','all','Coop','Migros','Denner','Aldi','Lidl','Other'];
for(let i=0;i<4300;i++) {
  rows.push(...trainingRows(data,{demand:50+Math.floor(uniform()*131),traffic:.8+uniform()*.8,
    smallStoreShare:uniform()*100,eligibleShare:5+uniform()*40,deliveriesPerDay:.5+uniform()*1.5,
    chain:banners[Math.floor(uniform()*banners.length)],period:['am','off','pm'][i%3],wage:.8+uniform()*.5,bikeShare:Math.floor(uniform()*61),seed:2000+i}));
}
if(!process.argv[2])throw new Error('Pass an output training JSON path');
fs.writeFileSync(process.argv[2],JSON.stringify(rows));
