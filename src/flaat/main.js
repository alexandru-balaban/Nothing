import './style.css';
import {estimateRecord, footprintDemand, readDemandProfiles} from './demand.js';
import {evidenceForBuilding, readFreightEvidence} from './evidence.js';

const canvas = document.getElementById('map');
const context = canvas.getContext('2d');
const tiles = new Map();
let buildings = [];
const colors = getComputedStyle(document.documentElement);
const classes = {
    1252: {name: 'Warehouse', color: colors.getPropertyValue('--warehouse')},
    1251: {name: 'Industrial', color: colors.getPropertyValue('--industrial')},
    1230: {name: 'Wholesale / retail', color: colors.getPropertyValue('--retail')}
};
const largeOnly = document.getElementById('large-only');
const buildingSelect = document.getElementById('building-select');
const inspection = document.getElementById('inspection');
const typesStatus = document.getElementById('types-status');
const numberFormat = new Intl.NumberFormat('en', {maximumFractionDigits: 2});
const classified = new Map();
let visibleBuildings = new Map();
let selectedIndex = null;
let mapBytes;
let metadataWarning = '';
let demandProfiles = new Map();
let demandWarning = ' · demand loading';
let freightEvidence = [];
const overrides = new Map();
const mapRange = document.getElementById('map-range');
const origin = [(8.5403 - 8.53) * (111320 * Math.cos(47.386 * Math.PI / 180)), (47.386 - 47.3779) * 111180];
let center = [...origin];
let width = innerWidth;
let height = innerHeight;
let scale = initialScale();
let drag = null;

function initialScale() {
    return Math.min(width / 8000, height / 6000);
}

function draw() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.translate(width / 2, height / 2);
    context.scale(scale, scale);
    context.translate(-center[0], -center[1]);
    context.fillStyle = '#465460';
    const left = center[0] - width / (2 * scale);
    const right = center[0] + width / (2 * scale);
    const top = center[1] - height / (2 * scale);
    const bottom = center[1] + height / (2 * scale);
    for (const tile of tiles.values()) {
        if (tile.right < left || tile.left > right || tile.bottom < top || tile.top > bottom) continue;
        context.fill(tile.path);
    }
    for (const [index, building] of visibleBuildings) {
        if (building.right < left || building.left > right || building.bottom < top || building.top > bottom) continue;
        context.fillStyle = classes[building.records[0].gklas].color;
        context.fill(building.path);
        if (index === selectedIndex) {
            context.strokeStyle = '#ffffff';
            context.lineWidth = 2 / scale;
            context.stroke(building.path);
        }
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.font = '600 12px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const panel = document.querySelector('aside').getBoundingClientRect();
    const occupied = [];
    const candidates = [...visibleBuildings].map(([index, building]) => ({
        index, building, demand: footprintDemand(building.records, demandProfiles, overrides)
    })).sort((a, b) => Number(b.index === selectedIndex) - Number(a.index === selectedIndex) ||
        Number(b.demand.status === 'estimated') - Number(a.demand.status === 'estimated'));
    for (const {building, demand} of candidates) {
        const x = (building.left + building.right) / 2;
        const y = (building.top + building.bottom) / 2;
        const sx = (x - center[0]) * scale + width / 2;
        const sy = (y - center[1]) * scale + height / 2;
        if (sx < 12 || sx > width - 12 || sy < 12 || sy > height - 12) continue;
        if (sx >= panel.left - 12 && sx <= panel.right + 12 && sy >= panel.top - 12 && sy <= panel.bottom + 12) continue;
        const profile = building.records.length === 1 ? demandProfiles.get(building.records[0].egid) : null;
        const scoped = !demand.override && profile?.coverage ? '*' : '';
        const label = building.records.length > 1 ? 'Multiple · ?' : demand.status === 'estimated' ? `${numberFormat.format(demand[mapRange.value])}${scoped}` : '?';
        const half = context.measureText(label).width / 2 + 5;
        const box = {left: sx - half, right: sx + half, top: sy - 10, bottom: sy + 10};
        if (occupied.some((other) => box.left < other.right + 3 && box.right > other.left - 3 &&
            box.top < other.bottom + 3 && box.bottom > other.top - 3)) continue;
        occupied.push(box);
        context.fillStyle = '#0b1118ef';
        context.fillRect(box.left, box.top, half * 2, 20);
        context.fillStyle = '#ffffff';
        context.fillText(label, sx, sy);
    }
}

function zoom(factor, x = width / 2, y = height / 2) {
    const next = Math.max(initialScale() / 4, Math.min(8, scale * factor));
    center[0] += (x - width / 2) * (1 / scale - 1 / next);
    center[1] += (y - height / 2) * (1 / scale - 1 / next);
    scale = next;
    draw();
}

function reset() {
    if (visibleBuildings.size) {
        fitColoredBuildings();
        return;
    }
    center = [...origin];
    scale = initialScale();
    draw();
}

function resize() {
    width = innerWidth;
    height = innerHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    draw();
}

window.addEventListener('resize', resize);
canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
    zoom(Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.002), event.clientX, event.clientY);
}, {passive: false});

canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moved: false};
    canvas.setPointerCapture(event.pointerId);
    canvas.focus({preventScroll: true});
});

canvas.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag.moved ||= Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5;
    center[0] -= (event.clientX - drag.x) / scale;
    center[1] -= (event.clientY - drag.y) / scale;
    drag.x = event.clientX;
    drag.y = event.clientY;
    draw();
});

canvas.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (!drag.moved) {
        const x = center[0] + (event.clientX - width / 2) / scale;
        const y = center[1] + (event.clientY - height / 2) / scale;
        let index = null;
        context.save();
        context.resetTransform();
        for (const [candidateIndex, building] of visibleBuildings) {
            if (x < building.left || x > building.right || y < building.top || y > building.bottom) continue;
            if (context.isPointInPath(building.path, x, y)) {
                index = candidateIndex;
                break;
            }
        }
        context.restore();
        selectBuilding(index);
    }
    canvas.releasePointerCapture(event.pointerId);
});

canvas.addEventListener('lostpointercapture', () => {
    drag = null;
});

canvas.addEventListener('keydown', (event) => {
    switch (event.key) {
        case '+':
        case '=': zoom(1.4); break;
        case '-': zoom(1 / 1.4); break;
        case 'Home': reset(); break;
        case 'ArrowLeft': center[0] -= 100 / scale; draw(); break;
        case 'ArrowRight': center[0] += 100 / scale; draw(); break;
        case 'ArrowUp': center[1] -= 100 / scale; draw(); break;
        case 'ArrowDown': center[1] += 100 / scale; draw(); break;
        default: return;
    }
    event.preventDefault();
});

document.querySelector('nav').addEventListener('click', (event) => {
    const action = event.target.closest('button')?.dataset.action;
    if (action === 'in') zoom(1.4);
    if (action === 'out') zoom(1 / 1.4);
    if (action === 'reset') reset();
});

largeOnly.addEventListener('change', updateFilter);
mapRange.addEventListener('change', draw);
document.getElementById('fit-buildings').addEventListener('click', fitColoredBuildings);

function fitColoredBuildings() {
    if (!visibleBuildings.size) return;
    const buildings = [...visibleBuildings.values()];
    const left = Math.min(...buildings.map((building) => building.left));
    const right = Math.max(...buildings.map((building) => building.right));
    const top = Math.min(...buildings.map((building) => building.top));
    const bottom = Math.max(...buildings.map((building) => building.bottom));
    const panel = document.querySelector('aside').getBoundingClientRect();
    const insetX = width > 640 ? panel.right + 24 : 0;
    const insetY = width <= 640 ? height - panel.top + 16 : 0;
    scale = Math.min((width - insetX - 60) / Math.max(1, right - left), (height - insetY - 80) / Math.max(1, bottom - top));
    scale = Math.max(initialScale() / 4, Math.min(8, scale));
    center = [(left + right) / 2 - insetX / (2 * scale), (top + bottom) / 2 + insetY / (2 * scale)];
    draw();
}
document.getElementById('rates').addEventListener('input', (event) => {
    const input = event.target.closest('input[data-class]');
    if (!input) return;
    const code = Number(input.dataset.class);
    if (input.value === '' && !input.validity.badInput) overrides.delete(code);
    else overrides.set(code, input.validity.valid ? input.valueAsNumber : NaN);
    renderInspection();
    draw();
});
buildingSelect.addEventListener('change', () => {
    const index = buildingSelect.value === '' ? null : Number(buildingSelect.value);
    const building = visibleBuildings.get(index);
    if (building) {
        center = [(building.left + building.right) / 2, (building.top + building.bottom) / 2];
        scale = Math.max(scale, 1);
        const panel = document.querySelector('aside').getBoundingClientRect();
        if (width > 640) center[0] -= (panel.right + 24) / (2 * scale);
        else center[1] += (height - panel.top + 16) / (2 * scale);
    }
    selectBuilding(index);
});

function selectBuilding(index) {
    selectedIndex = index;
    buildingSelect.value = index === null ? '' : String(index);
    renderInspection();
    draw();
}

function renderInspection() {
    inspection.replaceChildren();
    const building = visibleBuildings.get(selectedIndex);
    if (!building) return;
    if (building.records.length > 1) {
        const note = document.createElement('p');
        note.className = 'note';
        note.textContent = `${building.records.length} GWR records share this footprint. Estimates are per record, not summed.`;
        inspection.append(note);
    }
    for (const record of building.records) {
        const profile = demandProfiles.get(record.egid);
        const heading = document.createElement('h2');
        heading.textContent = profile ? `${profile.name} · EGID ${record.egid}` : `EGID ${record.egid}`;
        const details = document.createElement('p');
        details.textContent = `${classes[record.gklas].name} · ${record.gklas} · GAREA ${record.area === null ? 'unknown' : `${numberFormat.format(record.area)} m²`}`;
        inspection.append(heading, details);
        const published = evidenceForBuilding(freightEvidence, record.egid);
        if (published.length) {
            const disclosure = document.createElement('details');
            disclosure.open = true;
            const summary = document.createElement('summary');
            summary.textContent = 'Published data';
            const scope = document.createElement('p');
            scope.className = 'note';
            scope.textContent = 'Site-wide reports may overlap. No allocation to this footprint or conversion to EUP/day.';
            disclosure.append(summary, scope);
            for (const evidence of published) disclosure.append(renderEvidence(evidence));
            inspection.append(disclosure);
        }
        const estimate = estimateRecord(record, profile, overrides.get(record.gklas));
        for (const direction of ['inbound', 'outbound']) {
            const flow = estimate[direction];
            const line = document.createElement('p');
            line.textContent = `${direction === 'inbound' ? 'Inbound' : 'Outbound'}: ${flow.status === 'estimated'
                ? `Scenario ${numberFormat.format(flow.low)} / ${numberFormat.format(flow.base)} / ${numberFormat.format(flow.high)} EUP/day (low / base / high)`
                : `Unknown · ${flow.reason}`}`;
            inspection.append(line);
            const model = profile?.[direction];
            if (model && !(direction === 'inbound' && estimate.inbound.override)) {
                const calculation = document.createElement('p');
                calculation.className = 'note';
                const fmtRange = (value) => ['low', 'base', 'high'].map((level) => numberFormat.format(value?.[level])).join(' / ');
                if (model.method === 'mass_per_day') {
                    calculation.textContent = `${model.tonnesPerOperatingDay} tonnes/operating day × 1,000 kg/tonne × ${fmtRange(model.compatibleShare)} compatible share ÷ ${fmtRange(model.payloadKgPerEup)} kg/EUP × ${model.flowRatio} directional ratio. Not observed pallet counts or CST capture.`;
                } else if (model.method === 'annual_pallets') {
                    calculation.textContent = `${fmtRange(model)} EUP/year ÷ ${model.operatingDaysPerYear} operating days/year.`;
                } else if (model.method === 'storage_turnover') {
                    calculation.textContent = `ASSUMPTION: GAREA × ${model.usableAreaFraction} usable share ÷ ${model.squareMetresPerPalletPosition} m²/pallet position ÷ ${fmtRange(model.turnoverDays)} turnover days.`;
                } else if (model.method === 'deliveries') {
                    calculation.textContent = `ASSUMPTION: ${fmtRange(model.deliveriesPerWeek)} batches/week × ${fmtRange(model.palletsPerDelivery)} EUP/batch ÷ ${model.operatingDaysPerWeek} operating days/week. ${model.deliveryMeaning ?? ''}`;
                } else {
                    calculation.textContent = model.sourceCategory ?? 'Building-specific scenario estimate';
                }
                inspection.append(calculation);
            }
        }
        const note = document.createElement('p');
        note.className = 'note';
        note.textContent = `${estimate.inbound.override ? 'Default evidence confidence' : 'Confidence'}: ${profile?.confidence ?? 'unknown'}. ${profile?.rationale ?? 'No building-specific demand evidence.'}`;
        inspection.append(note);
        if (profile?.coverage) {
            const coverage = document.createElement('p');
            coverage.textContent = `${estimate.inbound.override ? 'Default coverage' : 'Coverage'}: ${profile.coverage}`;
            inspection.append(coverage);
        }
        if (estimate.inbound.override) {
            const overrideNote = document.createElement('p');
            overrideNote.className = 'note';
            overrideNote.textContent = 'ASSUMPTION · class-rate override applied to GAREA, not verified tenant space; range collapsed to your input. Outbound unchanged.';
            inspection.append(overrideNote);
        }
        if (profile) {
            const context = document.createElement('details');
            const summary = document.createElement('summary');
            summary.textContent = 'Inputs and assumptions';
            context.append(summary);
            for (const [name, input] of Object.entries(profile.inputs ?? {})) {
                const line = document.createElement('p');
                line.textContent = `${name.replaceAll('_', ' ')}: ${input.value} ${input.unit} · ${input.sourceCategory}`;
                context.append(line);
            }
            for (const assumption of profile.assumptions) {
                const line = document.createElement('p');
                const values = assumption.value;
                line.textContent = `${assumption.id}: ${['low', 'base', 'high'].map((level) => values?.[level]).join(' / ')} ${assumption.unit} · ${assumption.sourceCategory}. ${assumption.rationale}`;
                context.append(line);
            }
            for (const note of profile.notes ?? []) {
                const line = document.createElement('p');
                line.textContent = note;
                context.append(line);
            }
            if (context.children.length > 1) inspection.append(context);
            const links = document.createElement('ul');
            links.className = 'websites';
            for (const source of profile.sources) {
                const item = document.createElement('li');
                const link = document.createElement('a');
                link.href = source.url;
                link.textContent = source.label;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                item.append(link);
                links.append(item);
            }
            inspection.append(links);
        }
    }
    if (!building.websites.length) return;
    const heading = document.createElement('h2');
    heading.textContent = 'Websites at this footprint';
    const links = document.createElement('ul');
    links.className = 'websites';
    for (const website of building.websites) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = website.url;
        link.textContent = website.name;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        item.append(link);
        links.append(item);
    }
    const attribution = document.createElement('p');
    attribution.className = 'note';
    const source = document.createElement('a');
    source.href = 'https://www.openstreetmap.org/copyright';
    source.textContent = 'OpenStreetMap';
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    attribution.append('Website source: ', source);
    inspection.append(heading, links, attribution);
}

/** Render public quantities in their original units, independently of scenario estimates. */
function renderEvidence(record) {
    const section = document.createElement('section');
    section.className = 'published-record';
    const heading = document.createElement('h3');
    heading.textContent = record.name;
    const quantity = document.createElement('p');
    const amount = record.value !== undefined ? numberFormat.format(record.value)
        : record.low !== undefined ? `${numberFormat.format(record.low)}–${numberFormat.format(record.high)}`
        : `${record.lowerBoundExclusive ? '>' : '≥'} ${numberFormat.format(record.lowerBound)}`;
    quantity.textContent = `${record.metricLabel}: ${amount} ${record.unit}`;
    const scope = document.createElement('p');
    scope.textContent = `${record.scope} · ${record.direction ?? 'Direction unknown'} · ${record.referencePeriod}`;
    const source = document.createElement('p');
    source.className = 'note';
    const link = document.createElement('a');
    link.href = record.sourceUrl;
    link.textContent = `${record.sourceTitle}${record.sourcePage ? ` · p. ${record.sourcePage}` : ''}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    source.append(link, ` · PUBLIC_DATA · Published ${record.publicationDate ?? 'date unavailable'} · Accessed ${record.accessed}`);
    section.append(heading, quantity, scope, source);
    if (record.uncertainty) {
        const uncertainty = document.createElement('p');
        uncertainty.className = 'note';
        uncertainty.textContent = record.uncertainty;
        section.append(uncertainty);
    }
    if (record.notes.length) {
        const notes = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Source notes';
        notes.append(summary);
        for (const text of record.notes) {
            const note = document.createElement('p');
            note.className = 'note';
            note.textContent = text;
            notes.append(note);
        }
        section.append(notes);
    }
    return section;
}

/** Keep unmapped sites and external comparisons available without implying a building association. */
function renderPublishedData() {
    const content = document.getElementById('published-data');
    content.replaceChildren();
    const mappedEgids = new Set([...classified.values()].flatMap((building) => building.records.map((record) => record.egid)));
    for (const record of freightEvidence) {
        const section = renderEvidence(record);
        const context = document.createElement('p');
        context.className = 'note';
        context.textContent = record.kind === 'benchmark' ? 'External comparison, not measured demand at these buildings.'
            : record.buildingEgids.some((egid) => mappedEgids.has(egid))
                ? `Linked GWR record: ${record.buildingEgids.join(', ')}.`
                : 'Not linked to a building in this map selection.';
        section.append(context);
        content.append(section);
    }
    if (!freightEvidence.length) content.textContent = 'No published freight quantities available.';
}

/** Optional evidence loads alongside the map; failures must not block map interaction. */
async function loadEvidence() {
    try {
        const response = await fetch(`${import.meta.env.BASE_URL}data/freight-evidence.json`);
        if (!response.ok) throw new Error('Published freight data unavailable.');
        freightEvidence = readFreightEvidence(await response.json());
        renderPublishedData();
        renderInspection();
    } catch (error) {
        console.warn(error);
        document.getElementById('published-data').textContent = 'Published data unavailable. Scenario estimates remain separate.';
    }
}

function updateFilter() {
    visibleBuildings = new Map();
    let recordCount = 0;
    const options = [new Option('Select a colored building', '')];
    for (const [index, building] of classified) {
        const records = largeOnly.checked ? building.records.filter((record) => record.area >= 5000) : building.records;
        if (!records.length) continue;
        visibleBuildings.set(index, {...building, records});
        recordCount += records.length;
        const first = records[0];
        options.push(new Option(`${classes[first.gklas].name} · EGID ${first.egid}${records.length > 1 ? ` +${records.length - 1}` : ''}`, index));
    }
    for (const code of Object.keys(classes)) {
        const count = [...visibleBuildings.values()].filter((building) => building.records[0].gklas === Number(code)).length;
        document.querySelector(`[data-count="${code}"]`).textContent = `(${count})`;
    }
    buildingSelect.replaceChildren(...options);
    typesStatus.textContent = `${visibleBuildings.size} colored footprints · ${recordCount} GWR records${metadataWarning}${demandWarning}`;
    selectBuilding(visibleBuildings.has(selectedIndex) ? selectedIndex : null);
}

resize();

/** Load gzipped map data, including servers that decode gzip during transfer. */
async function loadMapFile(filename) {
    const response = await fetch(`${import.meta.env.BASE_URL}data/${filename}`);
    if (!response.ok) throw new Error('Could not load the local Zürich map.');
    const bytes = await response.arrayBuffer();
    if (new Uint8Array(bytes)[0] !== 31) {
        mapBytes = {json: bytes};
        return JSON.parse(new TextDecoder().decode(bytes));
    }
    mapBytes = {gzip: bytes};
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
}

async function loadTypes() {
    try {
        const response = await fetch(`${import.meta.env.BASE_URL}data/building-types.json`);
        if (!response.ok) throw new Error('Could not load building types.');
        return await response.json();
    } catch (error) {
        console.warn(error);
        typesStatus.textContent = 'Building types unavailable. The neutral map remains usable.';
        return null;
    }
}

/** Demand metadata is optional; its failure must not block the neutral map or classification. */
async function loadDemand() {
    try {
        const response = await fetch(`${import.meta.env.BASE_URL}data/building-demand.json`);
        if (!response.ok) throw new Error('Demand data unavailable.');
        const profiles = readDemandProfiles(await response.json());
        for (const [egid, profile] of profiles) {
            const building = classified.get(profile.index);
            if (!building?.records.some((record) => record.egid === egid)) throw new Error('Demand metadata does not match building types.');
        }
        demandProfiles = profiles;
        demandWarning = '';
    } catch (error) {
        console.warn(error);
        demandWarning = ' · demand unavailable';
    }
    updateFilter();
}

async function applyTypes(data) {
    if (data.footprintCount !== buildings.length || !Array.isArray(data.buildings)) {
        throw new Error('Building types do not match the map.');
    }
    const bytes = mapBytes.gzip ?? mapBytes.json;
    const expectedHash = mapBytes.gzip ? data.footprintSha256 : data.footprintJsonSha256;
    if (globalThis.crypto?.subtle && typeof expectedHash === 'string') {
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const actualHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
        if (actualHash !== expectedHash) throw new Error('Building types do not match the map checksum.');
    } else {
        metadataWarning = ' · checksum unavailable; count checked only';
    }
    for (const record of data.buildings) {
        if (!Number.isInteger(record.index) || record.index < 0 || record.index >= buildings.length ||
            !Number.isInteger(record.egid) || record.egid <= 0 || !Number.isInteger(record.gklas) ||
            !Object.hasOwn(classes, record.gklas) || record.gstat !== 1004 ||
            !(record.area === null || (Number.isFinite(record.area) && record.area >= 0))) {
            throw new Error('Invalid building type record.');
        }
    }
    for (const record of data.buildings) {
        let building = classified.get(record.index);
        if (!building) {
            const ring = buildings[record.index][1];
            const path = new Path2D();
            let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
            for (const [i, [x, y]] of ring.entries()) {
                if (i === 0) path.moveTo(x, y);
                else path.lineTo(x, y);
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
            path.closePath();
            building = {path, records: [], websites: [], left, right, top, bottom};
            classified.set(record.index, building);
        }
        if (building.records.length && building.records[0].gklas !== record.gklas) {
            throw new Error('Conflicting building types.');
        }
        building.records.push(record);
    }
    for (const website of Array.isArray(data.websites) ? data.websites : []) {
        if (!website || !Number.isInteger(website.index) || typeof website.url !== 'string') continue;
        const building = classified.get(website.index);
        if (!building) continue;
        try {
            const url = new URL(website.url);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
            const name = typeof website.name === 'string' && website.name.trim() ? website.name.trim() : url.hostname;
            if (building.websites.some((entry) => entry.url === url.href && entry.name === name)) continue;
            building.websites.push({name, url: url.href});
        } catch {
            continue;
        }
    }
    document.getElementById('rates').disabled = false;
    largeOnly.disabled = false;
    buildingSelect.disabled = false;
    mapRange.disabled = false;
    document.getElementById('fit-buildings').disabled = false;
    updateFilter();
    fitColoredBuildings();
    if (freightEvidence.length) renderPublishedData();
    void loadDemand();
    performance.mark('flaat-types-ready');
}

const metadataRequest = loadTypes();
void loadEvidence();

try {
    performance.mark('flaat-load-start');
    buildings = await loadMapFile('map-structures.json.gz');
    performance.mark('flaat-data-ready');
    for (const [index, [, ring]] of buildings.entries()) {
        if (ring.length < 3) continue;
        const key = `${Math.floor(ring[0][0] / 500)},${Math.floor(ring[0][1] / 500)}`;
        let tile = tiles.get(key);
        if (!tile) {
            tile = {path: new Path2D(), indices: [], left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity};
            tiles.set(key, tile);
        }
        tile.indices.push(index);
        tile.path.moveTo(ring[0][0], ring[0][1]);
        for (let i = 0; i < ring.length; i++) {
            const [x, y] = ring[i];
            if (i > 0) tile.path.lineTo(x, y);
            tile.left = Math.min(tile.left, x);
            tile.right = Math.max(tile.right, x);
            tile.top = Math.min(tile.top, y);
            tile.bottom = Math.max(tile.bottom, y);
        }
        tile.path.closePath();
    }
    performance.mark('flaat-path-ready');
    draw();
    performance.mark('flaat-draw-submitted');
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    performance.mark('flaat-painted');
    const metadata = await metadataRequest;
    if (metadata) {
        try {
            await applyTypes(metadata);
        } catch (error) {
            console.warn(error);
            classified.clear();
            typesStatus.textContent = 'Building types do not match this map or could not be verified. The neutral map remains usable.';
        }
    }
} catch (error) {
    console.error(error);
    const message = document.getElementById('error');
    message.textContent = 'Could not load the Zürich buildings.';
    message.hidden = false;
}
