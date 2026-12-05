import * as T from 'three';
import {estimateRecord, readDemandProfiles, safeUrl} from './demand.js';
import {functionalClass, readBuildingRegistry, readEstablishments} from './buildings.js';
import {activityScenario, readScenarioCoefficients, scenarioDefaults} from './scenario.js';
import './view.css';

/** Inspect existing city meshes without changing camera, simulation or coverage demand. */
export function createBuildingFreight({camera, controls, canvas, terrain, structures, enabled, labelsEnabled}) {
    const buildings = new Map();
    const establishments = new Map();
    const demands = new Map();
    const raycaster = new T.Raycaster();
    const screen = new T.Vector2();
    const point = new T.Vector3();
    const format = new Intl.NumberFormat('en', {maximumFractionDigits: 2});
    const overlay = document.createElement('canvas');
    overlay.className = 'freight-labels';
    overlay.setAttribute('aria-hidden', 'true');
    document.body.append(overlay);
    const unit = document.createElement('div');
    unit.className = 'freight-unit';
    unit.hidden = true;
    document.body.append(unit);
    const context = overlay.getContext('2d');
    let coefficients = new Map(), profiles = new Map();
    let parameters = {...scenarioDefaults};
    let popup = null, selectedIndex = null, pointer = null, positionPopup = null;
    let registryState = 'loading';
    let labelKey = '', lastDraw = 0;

    for (const [index, [height, ring]] of (structures ?? []).entries()) {
        if (ring.length < 3) continue;
        const xs = ring.map((coordinate) => coordinate[0]), zs = ring.map((coordinate) => coordinate[1]);
        const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...zs), bottom = Math.max(...zs);
        const x = (left + right) / 2, z = (top + bottom) / 2;
        buildings.set(index, {records: [], ring, left, right, top, bottom, x, z, y: terrain.height(x, z) + height + 3});
    }

    /** Close selection before asynchronous refreshes can recreate its dialog. */
    function close(returnFocus = false) {
        popup?.remove();
        popup = null;
        positionPopup = null;
        selectedIndex = null;
        labelKey = '';
        if (returnFocus) canvas.focus({preventScroll: true});
    }

    /** Never infer identity from the nearest address or a bounding box alone. */
    function pick(clientX, clientY) {
        const bounds = canvas.getBoundingClientRect();
        screen.set((clientX - bounds.left) / bounds.width * 2 - 1, -(clientY - bounds.top) / bounds.height * 2 + 1);
        raycaster.setFromCamera(screen, camera);
        const hit = raycaster.intersectObjects(terrain.buildings.children, true)[0];
        if (!hit) return null;
        const {x, z} = hit.point;
        let matchedIndex = null;
        for (const [index, building] of buildings) {
            if (x < building.left || x > building.right || z < building.top || z > building.bottom) continue;
            let inside = false;
            const ring = building.ring;
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                if ((ring[i][1] > z) !== (ring[j][1] > z) &&
                    x < (ring[j][0] - ring[i][0]) * (z - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) inside = !inside;
            }
            if (!inside) continue;
            if (matchedIndex !== null) return null;
            matchedIndex = index;
        }
        return matchedIndex;
    }

    /** Basic facts stay visible; assumptions and references are disclosed on request. */
    function inspect(index, focus = true) {
        const building = buildings.get(index);
        if (!building) { close(); return; }
        const expanded = popup?.querySelector('details')?.open ?? false;
        const focused = popup?.contains(document.activeElement);
        const parameter = focused ? document.activeElement.dataset.parameter : null;
        popup?.remove();
        selectedIndex = index;
        popup = document.createElement('section');
        popup.className = 'freight-popup';
        popup.role = 'dialog';
        popup.setAttribute('aria-labelledby', 'freight-title');
        const button = document.createElement('button');
        button.className = 'freight-close';
        button.type = 'button';
        button.setAttribute('aria-label', 'Close building');
        button.textContent = '×';
        button.onclick = () => close(true);
        const title = document.createElement('h2');
        title.id = 'freight-title';
        title.textContent = building.records[0]?.address ||
            (building.records.length ? `EGID ${building.records[0].egid}` : `Building ${index}`);
        popup.append(button, title);
        if (!building.records.length) paragraph(popup, registryState === 'loading' ? 'Registry data loading.' : 'No linked GWR record. Use and floor area unknown.');
        if (building.records.length > 1) paragraph(popup, `${building.records.length} GWR records share this footprint; areas are not summed.`);
        for (const record of building.records) {
            const list = document.createElement('dl');
            const attributes = {EGID: record.egid, 'GWR use': `${functionalClass(record.gklas)} (${record.gklas ?? 'unknown'})`,
                'Ground area': Number.isFinite(record.area) ? `${format.format(record.area)} m²` : 'Unknown', Floors: record.floors ?? 'Unknown'};
            if (building.records.length > 1) attributes.Address = record.address || 'Unknown';
            for (const [name, value] of Object.entries(attributes)) {
                const term = document.createElement('dt'), definition = document.createElement('dd');
                term.textContent = name;
                definition.textContent = value;
                list.append(term, definition);
            }
            popup.append(list);
        }
        const entries = establishments.get(index) ?? [];
        const named = [...new Map(entries.filter((entry) => entry.name).map((entry) => [entry.name, entry])).values()];
        const names = document.createElement('p');
        names.className = 'freight-note';
        for (const [position, entry] of named.slice(0, 4).entries()) {
            if (position) names.append(' · ');
            const url = safeUrl(entry.website);
            if (url) names.append(sourceLink(url, entry.name));
            else names.append(entry.name);
        }
        if (named.length > 4) names.append(` · +${named.length - 4} more`);
        if (!named.length) names.textContent = 'No mapped business names; not evidence of vacancy.';
        popup.append(names);
        const demand = demands.get(index);
        const heading = document.createElement('h3');
        heading.textContent = 'Modelled total · reference EUP/operating day';
        popup.append(heading);
        paragraph(popup, demand?.status === 'estimated'
            ? `${demand.base > 0 && demand.base < 0.01 ? '<0.01' : format.format(demand.base)} · ${parameters.payloadKg} kg/reference load (assumed)`
            : 'Unknown · not zero freight.');
        paragraph(popup, 'Mass equivalents, not physical pallet counts. Inbound / outbound split unknown.', 'freight-note');
        const details = document.createElement('details');
        details.open = expanded;
        const summary = document.createElement('summary');
        summary.textContent = 'Calculation and sources';
        details.append(summary);
        if (demand?.status === 'estimated') {
            paragraph(details, `ASSUMED transfer: GAREA × ${parameters.floors} commercial floors × ${parameters.areaShare} share = ${format.format(demand.areaM2)} m² BGF proxy, equally divided by activity type, not per tenant.`);
            for (const part of demand.allocation) {
                paragraph(details, `${part.activity}: ${format.format(part.areaM2)} m² ÷ 100 × ${part.coefficient[parameters.statistic]} t/100 m²/operating day (${parameters.statistic}; ${part.coefficient.id}, n=${part.coefficient.sampleSize}).`);
            }
            paragraph(details, `${format.format(demand.tonnes)} t/operating day × 1,000 ÷ ${parameters.payloadKg} kg/reference EUP. Sensitivity ${format.format(demand.low)}–${format.format(demand.high)}: chosen ÷/× ${parameters.sensitivityFactor}, not prediction bounds. Swiss SVI sites without rail sidings; local sector, BGF and rail applicability unverified. Physical palletisation and payload unknown.${demand.roundedBenchmarkZero ? ' Rounded benchmark zero does not prove zero freight.' : ''}`);
            const url = safeUrl(demand.allocation[0].coefficient.sourceUrl);
            if (url) details.append(sourceLink(url, 'SVI 2019/003 · Table 21, p. 91'));
        } else paragraph(details, demand?.reason ?? 'Activity inputs loading.');
        for (const record of building.records) {
            const profile = profiles.get(record.egid);
            if (!profile) continue;
            paragraph(details, `Researched evidence: ${profile.name}. ${profile.rationale}`);
            const flows = estimateRecord(record, profile);
            for (const direction of ['inbound', 'outbound']) {
                const flow = flows[direction];
                paragraph(details, `${direction}: ${flow.status === 'estimated' ? `${format.format(flow.base)} EUP/day · scenario, not measured` : 'Unknown'}`);
            }
            for (const source of profile.sources) details.append(sourceLink(source.url, source.label), document.createElement('br'));
        }
        for (const [key, label] of Object.entries({statistic: 'Benchmark', floors: 'Commercial floors', areaShare: 'Commercial share',
            payloadKg: 'Reference kg/EUP', sensitivityFactor: 'Sensitivity factor'})) {
            const field = document.createElement('label');
            field.textContent = label;
            const input = document.createElement(key === 'statistic' ? 'select' : 'input');
            input.dataset.parameter = key;
            if (key === 'statistic') input.append(new Option('Median', 'median'), new Option('Mean', 'mean'));
            else {
                input.type = 'number'; input.step = 'any';
                input.min = key === 'areaShare' ? '0' : key === 'sensitivityFactor' ? '1' : '0.01';
                if (key === 'areaShare') input.max = '1';
            }
            input.value = parameters[key];
            field.append(input);
            details.append(field);
        }
        details.addEventListener('change', (event) => {
            const input = event.target;
            if (!input.dataset.parameter) return;
            parameters = {...parameters, [input.dataset.parameter]: input.tagName === 'SELECT' ? input.value : input.validity.valid ? input.valueAsNumber : NaN};
            rebuild();
        });
        paragraph(details, 'GWR attributes; footprint association derived. © OpenStreetMap contributors: names incomplete, possible duplicates. No CST capture assumed.', 'freight-note');
        popup.append(details);
        document.body.append(popup);
        const position = () => {
            if (!details.isConnected) return;
            point.set(building.x, building.y, building.z).project(camera);
            const bounds = canvas.getBoundingClientRect();
            const x = bounds.left + (point.x + 1) / 2 * bounds.width;
            const y = bounds.top + (1 - point.y) / 2 * bounds.height;
            popup.style.left = `${Math.max(12, Math.min(innerWidth - popup.offsetWidth - 12, x + 16))}px`;
            popup.style.top = `${Math.max(12, Math.min(innerHeight - popup.offsetHeight - 12, y - 30))}px`;
            labelKey = '';
        };
        positionPopup = position;
        position();
        details.addEventListener('toggle', position);
        if (parameter) popup.querySelector(`[data-parameter="${parameter}"]`)?.focus({preventScroll: true});
        else if (focus || focused) button.focus({preventScroll: true});
        labelKey = '';
    }

    /** Recompute only when model inputs arrive or change. */
    function rebuild() {
        demands.clear();
        for (const [index, building] of buildings) demands.set(index, activityScenario(building, establishments.get(index) ?? [], coefficients, parameters, profiles));
        if (selectedIndex !== null) inspect(selectedIndex, false);
        unit.replaceChildren(`Modelled total · ref EUP/operating day (${parameters.payloadKg} kg assumed) · `,
            sourceLink('https://www.openstreetmap.org/copyright', '© OSM'), ' · ',
            sourceLink('https://data.stadt-zuerich.ch/dataset/bau_gwr_gebaeude_best_od5501', 'GWR'));
        labelKey = '';
    }

    /** Share the viewer camera; this layer never owns map navigation. */
    function update(now) {
        const active = enabled() && labelsEnabled();
        overlay.hidden = !active;
        unit.hidden = !active;
        if (!enabled()) { if (popup) close(); return; }
        if (!active || now - lastDraw < 100) return;
        lastDraw = now;
        const key = [...camera.matrixWorld.elements, innerWidth, innerHeight].join(',');
        if (key === labelKey) return;
        labelKey = key;
        const ratio = Math.min(devicePixelRatio || 1, 2);
        if (overlay.width !== Math.round(innerWidth * ratio) || overlay.height !== Math.round(innerHeight * ratio)) {
            overlay.width = Math.round(innerWidth * ratio); overlay.height = Math.round(innerHeight * ratio);
        }
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, innerWidth, innerHeight);
        context.font = '600 11px system-ui, sans-serif';
        context.textAlign = 'center'; context.textBaseline = 'middle';
        const occupied = [...document.querySelectorAll('.bar, .legend, .dock, .tools, .label, .calc, .freight-popup')].filter((element) => element.getClientRects().length).map((element) => element.getBoundingClientRect());
        const candidates = [];
        for (const [index, demand] of demands) {
            if (demand.status !== 'estimated') continue;
            const building = buildings.get(index);
            point.set(building.x, building.y, building.z).project(camera);
            if (point.z < -1 || point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) continue;
            candidates.push({demand, x: (point.x + 1) / 2 * innerWidth, y: (1 - point.y) / 2 * innerHeight});
        }
        candidates.sort((a, b) => b.demand.base - a.demand.base);
        for (const {demand, x, y} of candidates) {
            const text = demand.base > 0 && demand.base < 0.01 ? '<0.01' : format.format(demand.base);
            const half = context.measureText(text).width / 2 + 4;
            const box = {left: x - half, right: x + half, top: y - 9, bottom: y + 9};
            if (box.left < 2 || box.right > innerWidth - 2 || box.top < 2 || box.bottom > innerHeight - 2 ||
                occupied.some((other) => box.left < other.right + 3 && box.right > other.left - 3 && box.top < other.bottom + 3 && box.bottom > other.top - 3)) continue;
            occupied.push(box);
            context.fillStyle = '#0b1118e8'; context.fillRect(box.left, box.top, half * 2, 18);
            context.fillStyle = '#fff'; context.fillText(text, x, y);
        }
    }

    canvas.addEventListener('pointerdown', (event) => {
        if (!enabled() || event.button !== 0) return;
        if (pointer) { pointer.moved = true; return; }
        pointer = {id: event.pointerId, x: event.clientX, y: event.clientY, moved: false};
    });
    canvas.addEventListener('pointermove', (event) => {
        if (!pointer || pointer.id !== event.pointerId) return;
        if (Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) > 5) { pointer.moved = true; close(); }
    });
    canvas.addEventListener('pointerup', (event) => {
        if (!pointer || pointer.id !== event.pointerId) return;
        const moved = pointer.moved;
        pointer = null;
        if (!moved && enabled()) inspect(pick(event.clientX, event.clientY));
    });
    canvas.addEventListener('pointercancel', () => { pointer = null; });
    canvas.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || !enabled()) return;
        const bounds = canvas.getBoundingClientRect();
        inspect(pick(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
        event.preventDefault();
    });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && popup) { close(true); event.preventDefault(); } });
    document.addEventListener('pointerdown', (event) => {
        if (popup && !popup.contains(event.target) && event.target !== canvas) close();
    });
    controls.addEventListener('start', () => close());
    controls.addEventListener('change', () => positionPopup?.());
    addEventListener('resize', () => close());
    canvas.tabIndex = 0;
    void loadMetadata();
    return {update, close};

    /** Reject mismatched map revisions before using footprint indices. */
    async function loadMetadata() {
        const checksum = (async () => {
            const response = await fetch(`${import.meta.env.BASE_URL}data/map-structures.json.gz`);
            if (!response.ok) throw new Error('Map checksum asset unavailable.');
            const bytes = await response.arrayBuffer();
            const key = new Uint8Array(bytes)[0] === 31 ? 'footprintSha256' : 'footprintJsonSha256';
            const digest = await crypto.subtle.digest('SHA-256', bytes);
            const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
            return {key, hash};
        })();
        await Promise.allSettled([
            (async () => {
                try {
                    const [registry, {key, hash}] = await Promise.all([loadData('zurich-buildings.json.gz'), checksum]);
                    if (registry[key] !== hash) throw new Error('Registry map checksum mismatch.');
                    const records = readBuildingRegistry(registry, structures.length);
                    for (const record of records) if (record.index !== null) buildings.get(record.index)?.records.push(record);
                    registryState = 'ready';
                } catch (error) { registryState = 'unavailable'; console.warn(error); }
                rebuild();
            })(),
            (async () => {
                try {
                    const [osm, {key, hash}] = await Promise.all([loadData('zurich-establishments.json.gz'), checksum]);
                    if (osm[key] !== hash) throw new Error('OSM map checksum mismatch.');
                    const entries = readEstablishments(osm, structures.length);
                    for (const entry of entries) {
                        if (entry.index === null) continue;
                        const group = establishments.get(entry.index) ?? [];
                        group.push(entry); establishments.set(entry.index, group);
                    }
                } catch (error) { console.warn(error); }
                rebuild();
            })(),
            (async () => {
                try {
                    // Research exclusions must load before generic coefficients can be used.
                    profiles = readDemandProfiles(await loadData('building-demand.json'));
                    coefficients = readScenarioCoefficients(await loadData('freight-coefficients.json'));
                } catch (error) { console.warn(error); }
                rebuild();
            })()
        ]);
    }
}

/** Registry and business text never enter HTML interpretation. */
function paragraph(parent, text, className = '') {
    const element = document.createElement('p');
    element.textContent = text; element.className = className;
    parent.append(element);
}

/** Callers supply only boundary-validated HTTP(S) sources. */
function sourceLink(url, text) {
    const link = document.createElement('a');
    link.href = url; link.textContent = text;
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    return link;
}

/** Optional freight metadata loads after the main scene has been built. */
async function loadData(filename) {
    const response = await fetch(`${import.meta.env.BASE_URL}data/${filename}`);
    if (!response.ok) throw new Error(`Could not load ${filename}.`);
    const bytes = await response.arrayBuffer();
    return new Uint8Array(bytes)[0] === 31
        ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
        : JSON.parse(new TextDecoder().decode(bytes));
}
