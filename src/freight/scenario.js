export const scenarioDefaults = Object.freeze({statistic: 'median', floors: 1, areaShare: 1,
    payloadKg: 500, sensitivityFactor: 2});

const classActivities = {1211: 'hotel', 1212: 'hotel', 1220: 'office', 1230: 'retail', 1231: 'retail',
    1251: 'industrial', 1252: 'warehouse'};
const coefficientIds = {retail: 't21-handel', restaurant: 't21-gastro', hotel: 't21-hotel',
    office: 't21-buero', industrial: 't21-produktion', warehouse: 't21-logistik'};

/** A planning crosswalk, not a verified survey-sector assignment. */
export function activityForTags(tags) {
    if (['water_works', 'wastewater_plant', 'oil', 'gas', 'depot'].includes(tags.industrial) ||
        ['water_works', 'wastewater_plant', 'depot'].includes(tags.man_made) ||
        ['hospital', 'school', 'university', 'bus_station', 'waste_transfer_station'].includes(tags.amenity)) return null;
    if (tags.shop && !['no', 'vacant', 'closed'].includes(tags.shop)) return 'retail';
    if (['restaurant', 'cafe', 'fast_food', 'food_court', 'bar', 'pub', 'ice_cream', 'biergarten'].includes(tags.amenity)) return 'restaurant';
    if (['hotel', 'hostel', 'guest_house', 'motel'].includes(tags.tourism)) return 'hotel';
    if (tags.office && tags.office !== 'no') return 'office';
    if (tags.industrial || tags.craft) return 'industrial';
    if (tags.landuse === 'commercial' && tags.building === 'warehouse') return 'warehouse';
    return null;
}

/** Validate benchmark units and provenance before making an explicitly assumed transfer. */
export function readScenarioCoefficients(data) {
    if (data?.schemaVersion !== 1 || data.direction !== 'total_attraction_plus_production' ||
        data.timeBasis !== 'per_site_operating_day' || data.railSiding !== 'without' ||
        !Array.isArray(data.coefficients)) throw new Error('Unsupported scenario coefficient catalog.');
    const result = new Map();
    for (const [activity, id] of Object.entries(coefficientIds)) {
        const row = data.coefficients.find((entry) => entry.id === id);
        if (!row || row.metric !== 'tonnes' || row.denominator !== 'gross_floor_area_100m2' ||
            !['median', 'mean', 'q1', 'q3'].every((key) => Number.isFinite(row[key]) && row[key] >= 0) ||
            !Number.isInteger(row.sampleSize) || row.sampleSize < 1) throw new Error('Invalid area benchmark.');
        result.set(activity, {...row, sourceUrl: data.sourceUrl, sourceTitle: data.sourceTitle});
    }
    return result;
}

/** Share one assumed commercial floor area across activity types, never full area per POI. */
export function activityScenario(building, entries, coefficients, parameters = scenarioDefaults, reviewedProfiles = new Map()) {
    const unknown = (reason) => ({status: 'unknown', reason});
    if (building.records.some((record) => reviewedProfiles.has(record.egid))) {
        return unknown('Building-specific research takes precedence. See researched evidence; no generic activity transfer applied.');
    }
    if (!['mean', 'median'].includes(parameters.statistic) ||
        ![parameters.floors, parameters.payloadKg, parameters.sensitivityFactor].every((value) => Number.isFinite(value) && value > 0) ||
        parameters.sensitivityFactor < 1 ||
        !Number.isFinite(parameters.areaShare) || parameters.areaShare < 0 || parameters.areaShare > 1) {
        return unknown('Invalid planning assumptions.');
    }
    const seen = new Set();
    const activities = new Set();
    let excludedDuplicates = 0;
    for (const entry of entries) {
        if (seen.has(entry.id) || entry.potentialDuplicateIds?.some((id) => seen.has(id))) {
            excludedDuplicates++;
            continue;
        }
        seen.add(entry.id);
        for (const id of entry.potentialDuplicateIds ?? []) seen.add(id);
        const activity = activityForTags(entry.tags);
        if (activity) activities.add(activity);
    }
    // Mapped activities replace, rather than stack on, the registry use proxy.
    if (!activities.size) {
        if (entries.length) return unknown('Mapped uses have no supported activity benchmark; registry class alone is insufficient.');
        for (const record of building.records) {
            const activity = classActivities[record.gklas];
            if (activity) activities.add(activity);
        }
    }
    if (!activities.size) return unknown('No applicable mapped activity or commercial registry class. Unmapped shops remain possible.');
    if (building.records.length !== 1) return unknown('Shared or missing GWR record; commercial area allocation unknown.');
    const record = building.records[0];
    if (!Number.isFinite(record.area) || record.area <= 0) return unknown('Positive GAREA required; no invented floor area.');
    const areaM2 = record.area * parameters.floors * parameters.areaShare;
    const allocation = [];
    for (const activity of activities) {
        const coefficient = coefficients.get(activity);
        if (!coefficient) return unknown('Activity benchmark unavailable.');
        const allocatedM2 = areaM2 / activities.size;
        allocation.push({activity, areaM2: allocatedM2, coefficient,
            tonnes: allocatedM2 / 100 * coefficient[parameters.statistic]});
    }
    const tonnes = allocation.reduce((sum, entry) => sum + entry.tonnes, 0);
    const base = tonnes * 1000 / parameters.payloadKg;
    const low = base / parameters.sensitivityFactor;
    const high = base * parameters.sensitivityFactor;
    if (![base, low, high].every(Number.isFinite)) return unknown('Planning calculation exceeds numeric range.');
    return {status: 'estimated', direction: 'total', base, low,
        high, tonnes, areaM2, allocation, excludedDuplicates,
        roundedBenchmarkZero: allocation.some((entry) => entry.coefficient[parameters.statistic] === 0)};
}
