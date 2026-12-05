const levels = ['low', 'base', 'high'];

/** Accept web links only; source data must never supply executable URLs. */
export function safeUrl(value) {
    try {
        const url = new URL(value);
        return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

/** Convert only explicitly supplied pallet or mass-flow scenarios to EUP per operating day. */
export function calculateFlow(flow, areaM2) {
    if (!flow) return {status: 'unknown', reason: 'No supported pallet-flow estimate.'};
    if (flow.unit !== 'EUP') return {status: 'unknown', reason: 'No documented Europallet conversion.'};
    const invalid = {status: 'unknown', reason: 'Missing or invalid model inputs.'};
    const positive = (value) => Number.isFinite(value) && value > 0;
    const nonnegative = (value) => Number.isFinite(value) && value >= 0;
    if (flow.quantityKind === 'capacity') return {status: 'unknown', reason: 'Capacity is not actual throughput.'};
    let values;
    switch (flow.method) {
        case 'daily_pallets':
            values = levels.map((level) => flow[level]);
            break;
        case 'mass_per_day':
            if (!nonnegative(flow.tonnesPerOperatingDay) || flow.quantityKind !== 'scenario' ||
                !['DERIVED', 'ASSUMPTION'].includes(flow.sourceCategory) || !nonnegative(flow.flowRatio)) return invalid;
            values = levels.map((level) => {
                const share = flow.compatibleShare?.[level];
                const payload = flow.payloadKgPerEup?.[level];
                return nonnegative(share) && share <= 1 && positive(payload)
                    ? flow.tonnesPerOperatingDay * 1000 * share / payload * flow.flowRatio : NaN;
            });
            break;
        case 'annual_pallets':
            if (flow.quantityKind !== 'throughput' || !positive(flow.operatingDaysPerYear) ||
                flow.operatingDaysPerYear > 366 || !levels.every((level) => nonnegative(flow[level]))) return invalid;
            values = levels.map((level) => flow[level] / flow.operatingDaysPerYear);
            break;
        case 'storage_turnover':
            if (flow.sourceCategory !== 'ASSUMPTION' || !positive(areaM2) ||
                !positive(flow.usableAreaFraction) || flow.usableAreaFraction > 1 ||
                !positive(flow.squareMetresPerPalletPosition)) return invalid;
            values = levels.map((level) => {
                const days = flow.turnoverDays?.[level];
                return positive(days)
                    ? areaM2 * flow.usableAreaFraction / flow.squareMetresPerPalletPosition / days
                    : NaN;
            });
            break;
        case 'deliveries':
            if (flow.sourceCategory !== 'ASSUMPTION' || !positive(flow.operatingDaysPerWeek) ||
                flow.operatingDaysPerWeek > 7) return invalid;
            values = levels.map((level) => {
                const drops = flow.deliveriesPerWeek?.[level];
                const pallets = flow.palletsPerDelivery?.[level];
                return nonnegative(drops) && nonnegative(pallets)
                    ? drops * pallets / flow.operatingDaysPerWeek : NaN;
            });
            break;
        default:
            return {status: 'unknown', reason: 'Unsupported demand method; capacity is not throughput.'};
    }
    if (!values.every(nonnegative) || values[0] > values[1] || values[1] > values[2]) return invalid;
    return {status: 'estimated', low: values[0], base: values[1], high: values[2]};
}

/** Overrides change inbound only; blank inputs are passed as undefined to restore evidence. */
export function estimateRecord(record, profile, override) {
    let inbound = calculateFlow(profile?.inbound, record.area);
    if (override !== undefined) {
        const value = Number.isFinite(record.area) && record.area > 0 && Number.isFinite(override) && override >= 0
            ? record.area / 1000 * override : NaN;
        inbound = Number.isFinite(value)
            ? {status: 'estimated', low: value, base: value, high: value, override: true}
            : {status: 'unknown', reason: 'Override needs a valid rate and positive GAREA.'};
    }
    return {inbound, outbound: calculateFlow(profile?.outbound, record.area)};
}

/** Never sum overlapping GWR records whose allocation has not been verified. */
export function footprintDemand(records, profiles, overrides) {
    if (records.length !== 1) return {status: 'unknown', reason: 'Multiple GWR records; allocation unknown.'};
    const record = records[0];
    return estimateRecord(record, profiles.get(record.egid), overrides.get(record.gklas)).inbound;
}

/** Validate the dataset once at its fetch boundary, before any profile reaches the UI. */
export function readDemandProfiles(data) {
    if (data?.version !== 1 || !Array.isArray(data.buildings) ||
        data.profiles !== undefined && !Array.isArray(data.profiles) ||
        data.assumptions !== undefined && !Array.isArray(data.assumptions)) throw new Error('Invalid demand dataset.');
    const profiles = new Map();
    for (const profile of data.buildings) {
        if (!Number.isInteger(profile?.egid) || profile.egid <= 0 || profiles.has(profile.egid) ||
            !Number.isInteger(profile.index) || profile.index < 0 ||
            typeof profile.name !== 'string' || typeof profile.rationale !== 'string' ||
            !['low', 'medium', 'high', 'unknown'].includes(profile.confidence) || !Array.isArray(profile.sources)) {
            throw new Error('Invalid demand profile.');
        }
        const sources = profile.sources.map((source) => {
            const url = safeUrl(source?.url);
            if (!url || typeof source.label !== 'string') throw new Error('Invalid demand source.');
            return {...source, url};
        });
        const model = data.profiles?.find((entry) => entry.id === profile.profileId);
        const assumptions = (data.assumptions ?? []).filter((entry) => model?.assumptionIds?.includes(entry.id));
        if (profile.coverage !== undefined && typeof profile.coverage !== 'string' ||
            profile.notes !== undefined && (!Array.isArray(profile.notes) || !profile.notes.every((note) => typeof note === 'string'))) {
            throw new Error('Invalid demand context.');
        }
        if (profile.inputs !== undefined && (!profile.inputs || Array.isArray(profile.inputs) || typeof profile.inputs !== 'object' ||
            !Object.values(profile.inputs).every((input) => input && Number.isFinite(input.value) &&
                typeof input.unit === 'string' && ['PUBLIC_DATA', 'ASSUMPTION', 'DERIVED'].includes(input.sourceCategory)))) {
            throw new Error('Invalid demand inputs.');
        }
        for (const assumption of assumptions) {
            if (assumption.sourceCategory !== 'ASSUMPTION' || typeof assumption.unit !== 'string' ||
                typeof assumption.rationale !== 'string' ||
                !levels.every((level) => Number.isFinite(assumption.value?.[level]) && assumption.value[level] >= 0)) {
                throw new Error('Invalid demand assumptions.');
            }
        }
        profiles.set(profile.egid, {...profile, sources, assumptions, model});
    }
    return profiles;
}
