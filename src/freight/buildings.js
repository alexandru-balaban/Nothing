/** Group official GKLAS codes without implying freight activity. */
export function functionalClass(code) {
    if (code >= 1110 && code <= 1130) return 'residential';
    if (code === 1220) return 'office';
    if (code === 1230 || code === 1231) return 'retail';
    if (code === 1251) return 'industrial';
    if (code === 1252) return 'warehouse';
    if (code >= 1261 && code <= 1265 || code === 1272) return 'public';
    return 'other';
}

/** Reject broken footprint links and duplicate identities before attaching official metadata. */
export function readBuildingRegistry(data, footprintCount) {
    if (!data || data.footprintCount !== footprintCount || !Array.isArray(data.buildings)) {
        throw new Error('Building registry does not match the map.');
    }
    const egids = new Set();
    for (const record of data.buildings) {
        if (!record || !Number.isInteger(record.egid) || record.egid <= 0 || egids.has(record.egid) ||
            record.index !== null && (!Number.isInteger(record.index) || record.index < 0 || record.index >= footprintCount) ||
            record.gstat !== 1004 || !(record.gklas === null || Number.isInteger(record.gklas)) ||
            !(record.area === null || Number.isFinite(record.area) && record.area >= 0)) {
            throw new Error('Invalid building registry record.');
        }
        egids.add(record.egid);
    }
    return data.buildings;
}

/** Geometry area is derived, never a substitute for official GAREA. */
export function geometryArea(ring) {
    let twiceArea = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        twiceArea += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    }
    return Math.abs(twiceArea) / 2;
}

/** Filters preserve every record on shared footprints; the match selects geometry, not an allocation. */
export function matchesBuilding(building, category, largeOnly) {
    return (category === 'all' || category === 'unknown' && !building.records.length ||
        building.records.some((record) => functionalClass(record.gklas) === category)) &&
        (!largeOnly || building.records.some((record) => record.area !== null && record.area >= 5000));
}

/** Only actual source entries with valid map links reach the establishment inspector. */
export function readEstablishments(data, footprintCount) {
    if (!data || data.footprintCount !== footprintCount || !Array.isArray(data.establishments)) throw new Error('Invalid establishment dataset.');
    for (const entry of data.establishments) {
        if (!entry || typeof entry.id !== 'string' || !/^osm:(node|way):[1-9]\d*$/.test(entry.id) ||
            !(entry.name === null || typeof entry.name === 'string') ||
            entry.index !== null && (!Number.isInteger(entry.index) || entry.index < 0 || entry.index >= footprintCount) ||
            !entry.tags || typeof entry.tags !== 'object' || Array.isArray(entry.tags) ||
            !Object.values(entry.tags).every((value) => typeof value === 'string') ||
            entry.potentialDuplicateIds !== undefined && (!Array.isArray(entry.potentialDuplicateIds) ||
                !entry.potentialDuplicateIds.every((id) => typeof id === 'string' && /^osm:(node|way):[1-9]\d*$/.test(id)))) {
            throw new Error('Invalid mapped establishment.');
        }
    }
    return data.establishments;
}
