/** Periods are the canton's actual weekday sampling windows, local Zurich time. */
export const CONGESTION_PERIODS = {
  am: { label: 'Morning peak', hours: '07:00–08:00' },
  off: { label: 'Off-peak', hours: '09:00–11:00' },
  pm: { label: 'Evening peak', hours: '17:00–18:00' },
};

export function corridorRanking(data, period = 'am') {
  const key = Object.hasOwn(CONGESTION_PERIODS, period) ? period : 'am';
  if (!data || !Array.isArray(data.corridors)) return [];
  return data.corridors.map(row => ({
    ...row,
    minutes: row[key],
    delayMinutes: row[key] - row.off,
    index: row[key] / row.off,
    iqrMinutes: row.iqr[key],
  })).sort((a, b) => b.delayMinutes - a.delayMinutes || a.name.localeCompare(b.name));
}

/** The link ratios are weighted only on road geometry aligned to GPS corridors.
 * Supply routed motor km excluding store-to-graph connectors. The stress factor
 * remains an independent scenario assumption. Route median data describe cars.
 */
export function freightCongestion(lookup, from, to, period, routedKm, kmh, stress = 1) {
  if (!lookup || !routedKm) return { delayMinutes: 0, matchedKm: 0 };
  const matchedKm = routedKm * lookup.covered[from][to] / lookup.scale;
  const excess = period === 'am' || period === 'pm' ? lookup[period][from][to] : 0;
  const delayMinutes = 60 * routedKm / kmh * stress * excess / lookup.scale;
  return { delayMinutes, matchedKm };
}
