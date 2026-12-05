/** Annual capital recovery factor for a percentage rate and financing life in years. */
export function annualFactor(ratePct,years){
  const r=ratePct/100;
  return r===0?1/years:r/(-Math.expm1(-years*Math.log1p(r)));
}
