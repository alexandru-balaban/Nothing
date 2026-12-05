import {safeUrl} from './demand.js';

/** Retain published units and scope without converting evidence into daily Europallet demand. */
export function readFreightEvidence(data) {
    if (data?.version !== 1 || !Array.isArray(data.records)) throw new Error('Invalid freight evidence.');
    const ids = new Set();
    return data.records.map((record) => {
        const textFields = ['id', 'name', 'metricLabel', 'unit', 'scope', 'referencePeriod',
            'sourceTitle', 'accessed'];
        const url = safeUrl(record?.sourceUrl);
        if (!record || !textFields.every((field) => typeof record[field] === 'string' && record[field].trim()) ||
            ids.has(record.id) || !['site', 'benchmark'].includes(record.kind) ||
            record.sourceCategory !== 'PUBLIC_DATA' || !url ||
            !Array.isArray(record.buildingEgids) ||
            !record.buildingEgids.every((egid) => Number.isInteger(egid) && egid > 0) ||
            record.kind === 'benchmark' && record.buildingEgids.length > 0 ||
            !(record.direction === null || typeof record.direction === 'string' && record.direction.trim()) ||
            !(record.publicationDate === null || typeof record.publicationDate === 'string' && record.publicationDate.trim()) ||
            record.lowerBoundExclusive !== undefined && (typeof record.lowerBoundExclusive !== 'boolean' || record.lowerBound === undefined) ||
            record.sourcePage !== undefined && (!Number.isInteger(record.sourcePage) || record.sourcePage <= 0) ||
            record.uncertainty !== undefined && typeof record.uncertainty !== 'string' ||
            !Array.isArray(record.notes) || !record.notes.every((note) => typeof note === 'string')) {
            throw new Error('Invalid freight evidence record.');
        }
        for (const field of ['value', 'low', 'high', 'lowerBound']) {
            if (record[field] !== undefined && (!Number.isFinite(record[field]) || record[field] < 0)) {
                throw new Error('Invalid published quantity.');
            }
        }
        if ((record.low === undefined) !== (record.high === undefined) ||
            record.low > record.high ||
            [record.value !== undefined, record.low !== undefined, record.lowerBound !== undefined].filter(Boolean).length !== 1) {
            throw new Error('Ambiguous published quantity.');
        }
        ids.add(record.id);
        return {...record, sourceUrl: url};
    });
}

/** Site evidence requires exact building identity; external benchmarks are never assigned to a building. */
export function evidenceForBuilding(records, egid) {
    return records.filter((record) => record.kind === 'site' && record.buildingEgids.includes(egid));
}
