export const VEHICLES = {
  truck: {name:'Electric truck', capacity:16, kmRate:1.23, hourRate:97.68, labor:50, speed:24, load:12, stop:7},
  van: {name:'Electric van', capacity:4, kmRate:.48, hourRate:69.02, labor:43, speed:26, load:7, stop:5},
  bike: {name:'Cargo e-bike', capacity:.5, kmRate:.14, hourRate:39, labor:34, speed:17, load:3, stop:3},
  shuttle: {name:'Freight shuttle', capacity:1, speed:36},
};
export const VEHICLE_FIELDS = {
  capacity: {label:'Payload', unit:'EUP', min:.125, max:100, step:'any'},
  speed: {label:'Travel speed', unit:'km/h', min:1, max:120, step:'any'},
  kmRate: {label:'Distance rate', unit:'CHF/km', min:0, max:100, step:'any'},
  hourRate: {label:'Tour time rate', unit:'CHF/h', min:0, max:1000, step:'any'},
};
export const OPERATING_FIELDS = {
  transferMinutes: {label:'Transfer at each tunnel end', unit:'min', default:12, min:0, max:240, step:'any'},
  shiftHours: {label:'Vehicle reuse window', unit:'h/shift', default:8, min:1, max:24, step:'any'},
  trunkSpeed: {label:'Western road approach speed', unit:'km/h', default:54, min:1, max:120, step:'any'},
};
function bounded(value, field, fallback) {
  if(value==null || value==='')return fallback;
  const n=Number(value);
  return Number.isFinite(n)?Math.max(field.min,Math.min(field.max,n)):fallback;
}
export function normalizeOperating(values={}) {
  const output={vehicleOverrides:{}};
  for(const [type,base] of Object.entries(VEHICLES)) {
    for(const [key,field] of Object.entries(VEHICLE_FIELDS)) {
      if(!(key in base))continue;
      const n=bounded(values.vehicleOverrides?.[type]?.[key],field,base[key]);
      if(n!==base[key])(output.vehicleOverrides[type]??={})[key]=n;
    }
  }
  for(const [key,field] of Object.entries(OPERATING_FIELDS))output[key]=bounded(values[key],field,field.default);
  return output;
}
export function changedOperating(values) {
  const n=normalizeOperating(values);
  return Object.keys(n.vehicleOverrides).length>0 || Object.entries(OPERATING_FIELDS).some(([key,field])=>n[key]!==field.default);
}
export function activeVehicles(scenario) {
  return Object.fromEntries(Object.entries(VEHICLES).map(([type,base])=>{
    const profile={...base,...scenario.vehicleOverrides?.[type]};
    // The scenario wage multiplier scales the same fraction of an edited hourly rate.
    if(base.hourRate && profile.hourRate!==base.hourRate) profile.labor=base.labor*profile.hourRate/base.hourRate;
    return [type,profile];
  }));
}
