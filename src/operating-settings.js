import {OPERATING_FIELDS, VEHICLES, VEHICLE_FIELDS, normalizeOperating} from './operating-profiles.js';
import './operating-settings.css';

/** Add assumptions to the scenario form. The returned reader emits only changed vehicle fields. */
export function mountOperatingSettings(parent,values={}) {
  parent.querySelector(':scope > .operating-settings')?.remove();
  const current=normalizeOperating(values);
  const panel=document.createElement('details');
  panel.className='operating-settings';
  panel.innerHTML='<summary>Vehicle costs, capacity and timings</summary>';
  const inputs=[];
  function group(title,help) {
    const block=document.createElement('fieldset');
    const legend=document.createElement('legend');legend.textContent=title;
    const note=document.createElement('p');note.textContent=help;
    const grid=document.createElement('div');grid.className='operating-fields';
    block.append(legend,note,grid);panel.append(block);
    return grid;
  }
  function numberField(container,key,spec,value,type) {
    const label=document.createElement('label');
    const text=document.createElement('span');text.textContent=spec.label+' ('+spec.unit+')';
    const input=document.createElement('input');input.type='number';input.required=true;input.inputMode='decimal';
    input.id='setting-'+(type?type+'-':'')+key;
    input.min=String(spec.min);input.max=String(spec.max);input.step=String(spec.step);input.value=String(value);
    input.addEventListener('invalid',()=>{panel.open=true;});
    label.append(text,input);container.append(label);inputs.push({input,key,type});
  }
  for(const [type,profile] of Object.entries(VEHICLES)) {
    const help= type==='shuttle'?'CST case workbook, sheet 5_System. Carriers launch every two seconds per direction.':
      type==='bike'?'Modeled payload, urban speed and cost for decanted grocery deliveries.':
      'Truck and van rates include the driver (CST case workbook, sheet 2_Vehicle_Costs). Payload and urban speed are assumptions.';
    const grid=group(profile.name,help);
    for(const [key,spec] of Object.entries(VEHICLE_FIELDS))if(key in profile) {
      numberField(grid,key,spec,current.vehicleOverrides[type]?.[key]??profile[key],type);
    }
  }
  const general=group('Transfer, shift and approach','Modeled timings. The shift limits reassignment of the same vehicle. Paid tour time includes loading, driving, stops and return.');
  for(const [key,spec] of Object.entries(OPERATING_FIELDS))numberField(general,key,spec,current[key]);
  parent.append(panel);
  return ()=>{
    const updated={vehicleOverrides:{}};
    for(const {input,key,type} of inputs) {
      if(type)(updated.vehicleOverrides[type]??={})[key]=input.valueAsNumber;
      else updated[key]=input.valueAsNumber;
    }
    return normalizeOperating(updated);
  };
}
