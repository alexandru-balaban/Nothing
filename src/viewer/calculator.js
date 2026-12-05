// Tunnel calculator for the city viewer: a 3 km tunnel from the rail freight area at Vorbahnhof to
// Europaallee. Pallets arrive by train at Vorbahnhof, ride the tunnel, and vans deliver from both
// ends. Cost formulas follow the app (infrastructure.js): tunnel investment = shell per km × km ×
// (1 + equipment %) + connections; yearly capital = investment × annuity(discount, life); upkeep =
// % of investment. Per-pallet road, handling and hub costs and the direct-truck price are the app's
// best-site numbers. On top: rail to Vorbahnhof, the hours the line runs, overnight storage.
// Every input can be changed; "Reset" brings the defaults back.
import {annualFactor} from '../infrastructure.js';

// Rail to Vorbahnhof: EUR 128 per 1,000 net tonne-km (dearest domestic segment, single wagonload incl.
// track access; Austrian transport ministry, "Berechnung beihilfefähiger Kosten für den
// Schienengüterverkehr 2021", table 6) × about 46 km × 0.5 t per pallet × CHF 0.94 per EUR.
export const RAIL = {km: 46, tonnesPerPallet: .5, eurPerTkm: .128, chfPerEur: .94};
export const railPerPallet = (r = RAIL) => r.km * r.tonnesPerPallet * r.eurPerTkm * r.chfPerEur;

export const DEFAULTS = {
  direct: 44.0325,        // CHF per pallet, direct truck from the consolidation hub to the store (app)
  rail: +railPerPallet().toFixed(4),   // CHF per pallet, train to Vorbahnhof
  road: 18.1169,          // CHF per pallet, vans from the hubs to the stores (app's road cost per pallet)
  handling: 7.75,         // CHF per pallet, loading and unloading moves (app)
  hub: 3.1879,            // CHF per pallet, city hub (app)
  hubRunning: 0.37,       // CHF per pallet, hub running cost without capital (for payback)
  tunnelKm: 3,            // km, Vorbahnhof → Europaallee
  shellPerKm: 32,         // CHF million per km, tunnel shell (app: CST historic benchmark)
  urbanPremium: 150,      // % extra on the shell for tunnelling under a busy city track field — conservative assumption
  fitoutPct: 22,          // % of shell, tunnel equipment (app)
  connections: 154,       // CHF million, two connections at CHF 77 m each (app)
  hubCapex: 120,          // CHF million: rail transfer terminal at Vorbahnhof (80) + underground city hub at Europaallee (40) — conservative assumption
  maintenancePct: .75,    // % of tunnel investment per year, upkeep at 18 h/day (app)
  tunnelLife: 60,         // years, tunnel financing life (app)
  hourShare: 50,          // % of upkeep that scales with operating hours (energy, staff) — assumption
  tunnelVariable: 1.25,   // CHF per pallet, tunnel variable cost (app)
  returnSaving: 11.63,    // CHF per outbound pallet: truck run out of the city (25.63) minus extra handling (14)
  outboundFill: 40,       // % of outbound slots that carry paying goods (the app's 40% return share)
  days: 300,              // operating days per year
  ratePerHour: 1800,      // pallets per hour and direction: one carrier every 2 s (CST case)
  speed: 36,              // km/h carrier speed (app)
  storagePrice: .60,      // CHF per pallet and night stored in the stopped tunnel — see STORAGE_NOTE
  discount: 4,            // % per year, real discount rate (the app's case assumption)
};
// Investment and yearly fixed costs follow from the inputs above.
export function derive(v) {
  const tunnelCapex = (v.shellPerKm * (1 + v.urbanPremium / 100) * v.tunnelKm * (1 + v.fitoutPct / 100) + v.connections) * 1e6;
  return {tunnelCapex, capex: tunnelCapex + v.hubCapex * 1e6,
    capital: tunnelCapex * annualFactor(v.discount, v.tunnelLife), upkeep: tunnelCapex * v.maintenancePct / 100};
}
export const BASE_HOURS = 18;
// Storage price: Swiss logistics space median rent CHF 110 per m² and year (JLL, 2025); a pallet
// place with its share of aisle takes about 2 m² → 110 × 2 / 365 ≈ CHF 0.60 per pallet and night.
export const STORAGE_NOTE = 'Storage priced like warehouse space: CHF 110/m²/yr (JLL 2025 Swiss median) × 2 m² per pallet place.';
// The line moves 1,800 pallets an hour in and 1,800 out; the day's volume is that times the hours it runs.
export const DEFAULT_HOURS = 4;
export const stateFor = (v, hours) => ({inDay: v.ratePerHour * hours, outDay: v.ratePerHour * hours, hours});
export const DEFAULT_STATE = stateFor(DEFAULTS, DEFAULT_HOURS);
const FIELDS = [
  ['direct', 'Direct truck', 'CHF/pallet'], ['rail', 'Train to Vorbahnhof', 'CHF/pallet'], ['road', 'Vans from the hubs', 'CHF/pallet'],
  ['handling', 'Handling', 'CHF/pallet'], ['hub', 'City hubs', 'CHF/pallet'], ['hubRunning', 'Hub running (payback)', 'CHF/pallet'],
  ['tunnelKm', 'Tunnel length', 'km'], ['shellPerKm', 'Tunnel shell', 'CHF m/km'], ['urbanPremium', 'Urban tunnelling premium', '% on shell'], ['fitoutPct', 'Tunnel equipment', '% of shell'],
  ['connections', 'Connections', 'CHF m'], ['hubCapex', 'Hubs', 'CHF m'], ['maintenancePct', 'Upkeep at 18 h', '% of capex/yr'],
  ['tunnelLife', 'Financing life', 'years'], ['hourShare', 'Upkeep that scales with hours', '%'], ['tunnelVariable', 'Tunnel per pallet', 'CHF/pallet'],
  ['returnSaving', 'Saving per outbound pallet', 'CHF'], ['outboundFill', 'Outbound slots filled', '%'], ['days', 'Operating days', 'per year'],
  ['ratePerHour', 'Throughput per direction', 'pallets/h'], ['speed', 'Carrier speed', 'km/h'],
  ['storagePrice', 'Storage price', 'CHF/pallet/night'], ['discount', 'Discount rate', '%/year'],
];
export const chf = v => 'CHF ' + v.toLocaleString('en-CH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
export const int = v => Math.round(v).toLocaleString('en-CH');
export const money = v => (v < 0 ? '−' : '') + 'CHF ' + new Intl.NumberFormat('en-CH', {notation: 'compact', maximumFractionDigits: 1}).format(Math.abs(v));
const yrs = (y, short) => !Number.isFinite(y) ? 'never' : y >= 100 ? '100+ ' + (short ? 'yrs' : 'years') : y.toFixed(1) + (short ? ' yrs' : ' years');

// Capacity and storage depend only on the line, not on money.
export function line(v, hours) {
  const perDirection = v.ratePerHour * hours;                       // pallets per day and direction
  const spacing = v.speed * 1000 / v.ratePerHour;                    // metres between carriers
  const slots = v.tunnelKm > 0 ? Math.floor(v.tunnelKm * 1000 / spacing) : 0;   // carriers per direction when the line is full
  return {perDirection, spacing, slots};
}

export function compute(v, s) {
  const {inDay, outDay, hours} = s, n = inDay * v.days;
  const {perDirection, slots} = line(v, hours);
  const d = derive(v);
  const running = d.upkeep * (1 - v.hourShare / 100 + v.hourShare / 100 * hours / BASE_HOURS);
  const fixed = d.capital + running;
  const credit = outDay / inDay * v.returnSaving * v.outboundFill / 100;
  // When the line stops, its carriers stay loaded: tomorrow's inbound and tonight's outbound wait inside.
  const stored = hours < 24 ? Math.min(slots, inDay) + Math.min(slots, outDay) : 0;
  const storageYear = stored * v.storagePrice * v.days, storage = storageYear / n;
  const chain = v.rail + v.road + v.handling + v.hub;
  const tunnel = fixed / n + v.tunnelVariable;
  const total = chain + tunnel - credit - storage;
  const run = v.rail + v.road + v.handling + v.hubRunning + running / n + v.tunnelVariable - credit - storage;
  const surplus = (v.direct - run) * n, r = v.discount / 100, capex = d.capex;
  // Discounted payback: years until the present value of the yearly surplus covers the investment.
  const discounted = surplus <= 0 ? Infinity : r <= 0 ? capex / surplus : capex * r >= surplus ? Infinity : -Math.log(1 - capex * r / surplus) / Math.log(1 + r);
  return {n, capex, credit, chain, tunnel, total, storage, storageYear, stored, slots, running, perDirection,
    needHours: Math.max(inDay, outDay) / v.ratePerHour, yearly: (v.direct - total) * n,
    payback: surplus > 0 ? capex / surplus : Infinity, discounted, breakEven: breakEven(v, s)};
}

// Hours per day (line full both ways) at which the tunnel matches the truck; null if never below 24 h.
export function breakEvenHours(v) {
  const gap = h => computeTotal(v, stateFor(v, h)) - v.direct;
  let lo = .05, hi = 23.99;
  if (gap(hi) > 0) return null;
  if (gap(lo) <= 0) return lo;
  for (let i = 0; i < 60; i++) {const mid = (lo + hi) / 2; if (gap(mid) > 0) lo = mid; else hi = mid;}
  return hi;
}
// Inbound pallets per day where the tunnel matches the truck, keeping the out/in ratio and the hours.
// null if it never does within the line's capacity at these hours.
function breakEven(v, s) {
  const ratio = s.outDay / s.inDay, cap = line(v, s.hours).perDirection;
  const gap = d => {const r = computeTotal(v, {inDay: d, outDay: d * ratio, hours: s.hours}); return r - v.direct;};
  let lo = 1, hi = cap / Math.max(1, ratio);
  if (gap(hi) > 0) return null;
  if (gap(lo) <= 0) return lo;
  for (let i = 0; i < 60; i++) {const mid = (lo + hi) / 2; if (gap(mid) > 0) lo = mid; else hi = mid;}
  return hi;
}
function computeTotal(v, s) {
  const n = s.inDay * v.days, {slots} = line(v, s.hours);
  const d = derive(v), running = d.upkeep * (1 - v.hourShare / 100 + v.hourShare / 100 * s.hours / BASE_HOURS);
  const stored = s.hours < 24 ? Math.min(slots, s.inDay) + Math.min(slots, s.outDay) : 0;
  return v.rail + v.road + v.handling + v.hub + (d.capital + running) / n + v.tunnelVariable
    - s.outDay / s.inDay * v.returnSaving * v.outboundFill / 100 - stored * v.storagePrice * v.days / n;
}

export function createCalculator(root, biz, {onSlide = () => {}, onBiz = () => {}} = {}) {
  const values = {...DEFAULTS}, state = {...DEFAULT_STATE};
  let editing = false;
  root.innerHTML = `
    <div class="calc-head"><div><small>CALCULATOR</small><b>3 km tunnel · Vorbahnhof → Europaallee</b></div>
      <div class="calc-actions"><button class="calc-biz" aria-pressed="false" title="Business model (B)">Business model</button><button class="calc-edit" aria-pressed="false" title="Change any value">✎ Edit values</button><button class="calc-close" aria-label="Close calculator" title="Close (M)">×</button></div></div>
    <div class="calc-sliders">
      <label class="calc-vol"><span><b data-o="hours"></b> h/day the tunnel runs</span>
        <input data-s="hours" type="range" min="0.5" max="23.5" step="0.5" aria-label="Hours per day the tunnel runs"></label>
      <p class="calc-cap" data-o="cap"></p>
    </div>
    <div class="calc-gap"><div class="calc-bar"><i data-o="barT"></i><s data-o="barD"></s></div>
      <div class="calc-gap-row"><span>With tunnel <b data-o="total"></b></span><span>Truck <b data-o="direct"></b></span></div></div>
    <div class="calc-grid">
      <div><b data-o="tunnel"></b><span>tunnel per pallet</span></div>
      <div><b data-o="yearly"></b><span>yearly result vs trucks</span></div>
      <div><b data-o="payback"></b><span>payback · <em data-o="disc"></em> discounted</span></div>
      <div><b data-o="be"></b><span>break-even hours/day</span></div>
      <div><b data-o="store"></b><span>storage service · <em data-o="storeN"></em> pallets/night</span></div>
      <div><b data-o="credit"></b><span>outbound credit per pallet in</span></div>
    </div>
    <div class="calc-fields" hidden>${FIELDS.map(([k, name, unit]) => `<label><span>${name}</span><input type="number" step="any" data-k="${k}"><em>${unit}</em></label>`).join('')}
      <button class="calc-reset">Reset to the defaults</button></div>
    <p class="calc-note">3 km tunnel Vorbahnhof → Europaallee, costs per km as in the app. Train to Vorbahnhof at EUR 128 per 1,000 t·km (Austrian transport ministry 2021), 46 km, 0.5 t per pallet. Line: one pallet every 2 s per direction. ${STORAGE_NOTE}</p>`;
  const o = k => root.querySelector(`[data-o="${k}"]`), sl = k => root.querySelector(`[data-s="${k}"]`);
  const fields = root.querySelector('.calc-fields'), inputs = [...root.querySelectorAll('[data-k]')];
  function render() {
    Object.assign(state, stateFor(values, state.hours));   // volume = line rate × hours, so it can't exceed capacity
    const r = compute(values, state), good = r.total <= values.direct;
    sl('hours').value = state.hours;
    o('hours').textContent = state.hours % 1 ? state.hours.toFixed(1) : state.hours;
    o('cap').innerHTML = `= <b>${int(state.inDay)}</b> pallets in + <b>${int(state.outDay)}</b> out per day · ${int(values.ratePerHour)}/h each way, one every ${(3600 / values.ratePerHour).toFixed(0)} s`;
    o('total').textContent = chf(r.total); o('total').className = good ? 'good' : 'bad';
    o('direct').textContent = chf(values.direct);
    const top = Math.max(r.total, values.direct) * 1.08;
    o('barT').style.width = Math.max(0, r.total / top * 100) + '%'; o('barT').className = good ? 'good' : 'bad';
    o('barD').style.left = (values.direct / top * 100) + '%';
    o('tunnel').textContent = chf(r.tunnel);
    o('yearly').textContent = money(r.yearly); o('yearly').className = r.yearly >= 0 ? 'good' : 'bad';
    o('payback').textContent = yrs(r.payback); o('payback').className = r.payback <= 30 ? 'good' : r.payback <= 60 ? 'warn' : 'bad';
    o('disc').textContent = yrs(r.discounted);
    const beh = breakEvenHours(values);
    o('be').textContent = beh ? beh.toFixed(1) + ' h' : 'never'; o('be').className = beh && state.hours >= beh ? 'good' : 'bad';
    o('store').textContent = r.storageYear ? money(r.storageYear) + '/yr' : 'none';
    o('storeN').textContent = int(r.stored);
    o('credit').textContent = '−' + chf(r.credit);
    if (!biz.hidden) renderBiz();
  }
  const fill = () => {for (const i of inputs) i.value = +(+values[i.dataset.k]).toFixed(4);};
  fill();
  sl('hours').oninput = e => {state.hours = +e.target.value; render();};
  for (const i of inputs) i.oninput = () => {const x = parseFloat(i.value); if (Number.isFinite(x) && x >= 0) {values[i.dataset.k] = x; render();}};
  root.querySelector('.calc-edit').onclick = e => {editing = !editing; fields.hidden = !editing; e.currentTarget.setAttribute('aria-pressed', String(editing));};
  root.querySelector('.calc-reset').onclick = () => {Object.assign(values, DEFAULTS); Object.assign(state, DEFAULT_STATE); fill(); render();};

  // ---------- business presentation ----------
  const bizBtn = root.querySelector('.calc-biz'), slides = [...biz.querySelectorAll('.slide')];
  let slide = 0;
  const showSlide = i => {
    if (i >= slides.length) {openBiz(false); return;}
    slide = Math.max(0, i);
    slides.forEach((el, k) => {el.hidden = k !== slide; el.classList.remove('in');});
    requestAnimationFrame(() => requestAnimationFrame(() => slides[slide].classList.add('in')));   // replay the deck's fade-in
    biz.querySelectorAll('.dots button').forEach((d, k) => {d.classList.toggle('on', k === slide); if (k === slide) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current');});
    biz.querySelector('.nav-prev').disabled = slide === 0;
    const next = biz.querySelector('.nav-next');
    next.textContent = slide === slides.length - 1 ? 'Explore map →' : '→';
    next.setAttribute('aria-label', slide === slides.length - 1 ? 'Finish presentation and explore map' : 'Next slide');
    biz.querySelector('.pitch').scrollTop = 0;
    biz.querySelector('[data-biz=num]').textContent = String(slide + 1).padStart(2, '0') + ' / ' + String(slides.length).padStart(2, '0');
    biz.querySelector('[data-biz=bar]').style.width = (slide + 1) / slides.length * 100 + '%';
    if (!biz.hidden) onSlide(slide);};
  const scalePitch = () => biz.querySelector('.pitch').style.setProperty('--ps', Math.min(innerWidth / 1600, innerHeight / 900));
  addEventListener('resize', scalePitch);
  biz.querySelector('.dots').innerHTML = slides.map((el, k) => `<button aria-label="Slide ${k + 1}: ${el.querySelector('h2').textContent}"></button>`).join('');
  biz.querySelectorAll('.dots button').forEach((d, k) => d.onclick = () => showSlide(k));
  biz.querySelector('.nav-prev').onclick = () => showSlide(slide - 1);
  biz.querySelector('.nav-next').onclick = () => showSlide(slide + 1);
  const openBiz = on => {
    if (on === !biz.hidden) return;
    biz.hidden = !on; bizBtn.setAttribute('aria-pressed', String(on));
    root.hidden = true;
    document.getElementById('calc-btn')?.setAttribute('aria-pressed', 'false');
    onBiz(on);
    if (on) {scalePitch(); renderBiz(); showSlide(0); biz.querySelector('.biz-close').focus({preventScroll: true});}
    else document.getElementById('presentation-btn')?.focus({preventScroll: true});
  };
  bizBtn.onclick = () => openBiz(biz.hidden);
  const f = (scope, n) => scope.querySelector(`[data-f="${n}"]`);
  function renderBiz() {
    const now = compute(values, state), s1 = slides[0];
    f(s1, 'payback').textContent = yrs(now.payback, true); f(s1, 'payback').className = now.payback <= 30 ? 'good' : 'bad';
    f(s1, 'disc').textContent = yrs(now.discounted, true);
    f(s1, 'yearly').textContent = (now.yearly >= 0 ? '+' : '') + money(now.yearly); f(s1, 'yearly').className = now.yearly >= 0 ? 'good' : 'bad';
    f(s1, 'total').textContent = chf(now.total); f(s1, 'direct').textContent = chf(values.direct);
    const beh = breakEvenHours(values);
    biz.querySelector('[data-biz=fine]').textContent = `Tunnel running ${state.hours} h a day at ${int(values.ratePerHour)} pallets an hour each way: ${int(state.inDay)} in + ${int(state.outDay)} out. Break-even at ${beh ? beh.toFixed(1) + ' h' : 'never'}. Out-flows besides recycling are ideas.`;
    // slide 2: the stopped tunnel as a warehouse (always the new-tunnel line)
    const v = values, r = compute(v, state), L = line(v, state.hours), s2 = slides[1];
    f(s2, 'run').textContent = (state.hours % 1 ? state.hours.toFixed(1) : state.hours) + ' h';
    f(s2, 'need').textContent = int(state.inDay);
    f(s2, 'stop').textContent = (24 - state.hours) % 1 ? (24 - state.hours).toFixed(1) + ' h' : 24 - state.hours + ' h';
    f(s2, 'slots').textContent = int(L.slots * 2);
    f(s2, 'geom').textContent = `${v.tunnelKm} km × 2 ÷ a carrier every ${Math.round(L.spacing)} m`;
    f(s2, 'tin').textContent = int(Math.min(L.slots, state.inDay));
    f(s2, 'tout').textContent = int(Math.min(L.slots, state.outDay));
    const free = Math.max(0, L.slots * 2 - r.stored); f(s2, 'free').textContent = free ? ` ${int(free)} places still free to rent out.` : '';
    f(s2, 'rev').textContent = r.storageYear ? money(r.storageYear) : 'CHF 0';
    f(s2, 'price').textContent = chf(v.storagePrice);
    f(s2, 'per').textContent = chf(r.storage);
    const fillIn = L.slots ? Math.min(1, state.inDay / L.slots) : 0, fillOut = L.slots ? Math.min(1, state.outDay / L.slots) : 0;
    s2.querySelector('.lane.in i').style.width = fillIn * 100 + '%';
    s2.querySelector('.lane.out i').style.width = fillOut * 100 + '%';
    s2.querySelector('.clock24 i').style.width = state.hours / 24 * 100 + '%';
  }
  biz.querySelector('.biz-close').onclick = () => openBiz(false);
  // Typing in the calculator must not move the camera or trigger other shortcuts.
  root.addEventListener('keydown', e => {if (e.target.matches('input')) e.stopPropagation();});
  render();
  const api = {
    open: on => {root.hidden = !on; if (!on) openBiz(false); document.getElementById('calc-btn')?.setAttribute('aria-pressed', String(on));},
    toggle: () => api.open(root.hidden),
    business: on => openBiz(on ?? biz.hidden),
    slide: d => showSlide(slide + d),
    get bizOpen() {return !biz.hidden;},
    get isOpen() {return !root.hidden;},
  };
  root.querySelector('.calc-close').onclick = () => {api.open(false); openBiz(false);};
  return api;
}
