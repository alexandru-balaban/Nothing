// Tunnel calculator for the city viewer. Same cost formulas as the app's Tunnel page and Hub payback
// (decision-overview.js atVolume / breakEvenDay, infrastructure.js paybackYears), with the default
// numbers of the app's best site (Zentrum) copied in so the viewer needs no route optimisation.
// On top of the app: daily volume in and out, the hours the tunnel runs each day (capacity and the
// share of running cost that depends on hours), and the tunnel used as overnight storage.
// Every input can be changed; "Reset" brings the defaults back.

export const DEFAULTS = {
  direct: 44.0325,        // CHF per pallet, direct truck from the consolidation hub to the store
  road: 18.1169,          // CHF per pallet, road legs to and from the tunnel
  handling: 7.75,         // CHF per pallet, loading and unloading moves
  hub: 3.1879,            // CHF per pallet, city hub
  hubRunning: 0.37,       // CHF per pallet, city hub running cost without capital (for payback)
  tunnelCapital: 78.1458, // CHF million per year, tunnel capital charge
  tunnelRunning: 13.2595, // CHF million per year, tunnel fixed running cost at 18 h/day (the app's setting)
  hourShare: 50,          // % of that running cost that scales with operating hours (energy, staff) — assumption
  tunnelVariable: 1.25,   // CHF per pallet, tunnel variable cost
  returnSaving: 11.63,    // CHF per outbound pallet: truck run out of the city (25.63) minus extra handling (14)
  capex: 1773,            // CHF million, initial investment
  days: 300,              // operating days per year
  ratePerHour: 1800,      // pallets per hour and direction: one carrier every 2 s (app / CST case)
  tunnelKm: 39,           // km of tunnel per direction, the app's best alignment
  speed: 36,              // km/h carrier speed (app)
  storagePrice: .60,      // CHF per pallet and night stored in the stopped tunnel — see STORAGE_NOTE
  discount: 4,            // % per year, real discount rate (the app's case assumption)
};
export const BASE_HOURS = 18;
// Storage price: Swiss logistics space median rent CHF 110 per m² and year (JLL, 2025); a pallet
// place with its share of aisle takes about 2 m² → 110 × 2 / 365 ≈ CHF 0.60 per pallet and night.
export const STORAGE_NOTE = 'Storage priced like warehouse space: CHF 110/m²/yr (JLL 2025 Swiss median) × 2 m² per pallet place.';
// "Existing infrastructure" scenario: the same model with the new tunnel shell and its fit-out set
// to zero. Kept: the connections (CHF 154 m) and the hubs (CHF 5.1 m), with capital and maintenance
// scaled the same way as in the app. Each pallet pays for a train ride on today's rail network:
//   EUR 128 per 1,000 net tonne-km, the dearest domestic rail freight segment (single wagonload,
//   incl. track access), Austrian transport ministry "Berechnung beihilfefähiger Kosten für den
//   Schienengüterverkehr 2021", table 6; about 46 km by rail; 0.5 t per pallet; CHF 0.94 per EUR.
// No tunnel, so no overnight storage in it.
export const RAIL = {km: 46, tonnesPerPallet: .5, eurPerTkm: .128, chfPerEur: .94};
export const railPerPallet = (r = RAIL) => r.km * r.tonnesPerPallet * r.eurPerTkm * r.chfPerEur;
export const SCENARIOS = {
  new: {...DEFAULTS},
  existing: {...DEFAULTS, tunnelCapital: 78.1458 * 154 / 1767.93, tunnelRunning: 13.2595 * 154 / 1767.93, capex: 159.1,
    tunnelVariable: railPerPallet(), tunnelKm: 0},
};
export const DEFAULT_STATE = {inDay: 1800, outDay: 1800, hours: 2};   // 1 h needed at 1,800/h, plus 1 h buffer
const FIELDS = [
  ['direct', 'Direct truck', 'CHF/pallet'], ['road', 'Road to and from tunnel', 'CHF/pallet'],
  ['handling', 'Handling', 'CHF/pallet'], ['hub', 'City hub', 'CHF/pallet'], ['hubRunning', 'Hub running (payback)', 'CHF/pallet'],
  ['tunnelCapital', 'Tunnel capital', 'CHF m/year'], ['tunnelRunning', 'Tunnel running at 18 h', 'CHF m/year'],
  ['hourShare', 'Running cost that scales with hours', '%'], ['tunnelVariable', 'Tunnel or rail per pallet', 'CHF/pallet'],
  ['returnSaving', 'Saving per outbound pallet', 'CHF'], ['capex', 'Investment', 'CHF m'], ['days', 'Operating days', 'per year'],
  ['ratePerHour', 'Throughput per direction', 'pallets/h'], ['tunnelKm', 'Tunnel length', 'km'], ['speed', 'Carrier speed', 'km/h'],
  ['storagePrice', 'Storage price', 'CHF/pallet/night'], ['discount', 'Discount rate', '%/year'],
];
const VOL_MIN = 100, VOL_MAX = 43200;
const volFromSlider = x => VOL_MIN * Math.pow(VOL_MAX / VOL_MIN, x / 1000);
const sliderFromVol = d => Math.round(1000 * Math.log(Math.max(VOL_MIN, d) / VOL_MIN) / Math.log(VOL_MAX / VOL_MIN));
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
  const running = v.tunnelRunning * (1 - v.hourShare / 100 + v.hourShare / 100 * hours / BASE_HOURS) * 1e6;
  const fixed = v.tunnelCapital * 1e6 + running;
  const credit = outDay / inDay * v.returnSaving;
  // When the line stops, its carriers stay loaded: tomorrow's inbound and tonight's outbound wait inside.
  const stored = hours < 24 ? Math.min(slots, inDay) + Math.min(slots, outDay) : 0;
  const storageYear = stored * v.storagePrice * v.days, storage = storageYear / n;
  const chain = v.road + v.handling + v.hub;
  const tunnel = fixed / n + v.tunnelVariable;
  const total = chain + tunnel - credit - storage;
  const run = v.road + v.handling + v.hubRunning + running / n + v.tunnelVariable - credit - storage;
  const surplus = (v.direct - run) * n, r = v.discount / 100, capex = v.capex * 1e6;
  // Discounted payback: years until the present value of the yearly surplus covers the investment.
  const discounted = surplus <= 0 ? Infinity : r <= 0 ? capex / surplus : capex * r >= surplus ? Infinity : -Math.log(1 - capex * r / surplus) / Math.log(1 + r);
  return {n, credit, chain, tunnel, total, storage, storageYear, stored, slots, running, perDirection,
    needHours: Math.max(inDay, outDay) / v.ratePerHour, yearly: (v.direct - total) * n,
    payback: surplus > 0 ? capex / surplus : Infinity, discounted, breakEven: breakEven(v, s)};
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
  const running = v.tunnelRunning * (1 - v.hourShare / 100 + v.hourShare / 100 * s.hours / BASE_HOURS) * 1e6;
  const stored = s.hours < 24 ? Math.min(slots, s.inDay) + Math.min(slots, s.outDay) : 0;
  return v.road + v.handling + v.hub + (v.tunnelCapital * 1e6 + running) / n + v.tunnelVariable
    - s.outDay / s.inDay * v.returnSaving - stored * v.storagePrice * v.days / n;
}

export function createCalculator(root, biz) {
  const values = {...DEFAULTS}, state = {...DEFAULT_STATE};
  let editing = false, infra = 'new', capped = false;
  root.innerHTML = `
    <div class="calc-head"><div><small>CALCULATOR</small><b>Fill the tunnel</b></div>
      <div class="calc-actions"><button class="calc-biz" aria-pressed="false" title="Business model (B)">Business model</button><button class="calc-edit" aria-pressed="false" title="Change any value">✎ Edit values</button><button class="calc-close" aria-label="Close calculator" title="Close (M)">×</button></div></div>
    <div class="calc-infra" role="group" aria-label="Infrastructure"><button data-infra="new" aria-pressed="true">New tunnel</button><button data-infra="existing" aria-pressed="false">Existing infrastructure</button></div>
    <div class="calc-sliders">
      <label class="calc-vol"><span><b data-o="hours"></b> h/day the tunnel runs <em data-o="need"></em></span>
        <input data-s="hours" type="range" min="0.5" max="24" step="0.5" aria-label="Hours per day the tunnel runs"></label>
      <label class="calc-vol small"><span><b data-o="in"></b> pallets in/day</span><input data-s="inDay" type="range" min="0" max="1000" step="1" aria-label="Pallets into the city per day"></label>
      <label class="calc-vol small"><span><b data-o="out"></b> pallets out/day</span><input data-s="outDay" type="range" min="0" max="1000" step="1" aria-label="Pallets out of the city per day"></label>
      <p class="calc-cap" data-o="cap"></p>
    </div>
    <div class="calc-gap"><div class="calc-bar"><i data-o="barT"></i><s data-o="barD"></s></div>
      <div class="calc-gap-row"><span>With tunnel <b data-o="total"></b></span><span>Truck <b data-o="direct"></b></span></div></div>
    <div class="calc-grid">
      <div><b data-o="tunnel"></b><span>tunnel or rail per pallet</span></div>
      <div><b data-o="yearly"></b><span>yearly result vs trucks</span></div>
      <div><b data-o="payback"></b><span>payback · <em data-o="disc"></em> discounted</span></div>
      <div><b data-o="be"></b><span>break-even pallets in/day</span></div>
      <div><b data-o="store"></b><span>storage service · <em data-o="storeN"></em> pallets/night</span></div>
      <div><b data-o="credit"></b><span>outbound credit per pallet in</span></div>
    </div>
    <div class="calc-fields" hidden>${FIELDS.map(([k, name, unit]) => `<label><span>${name}</span><input type="number" step="any" data-k="${k}"><em>${unit}</em></label>`).join('')}
      <button class="calc-reset">Reset to the defaults</button></div>
    <p class="calc-note">Cost model as in the app's Tunnel page (best site). Line: one pallet every 2 s per direction. ${STORAGE_NOTE} Existing infrastructure: rail at EUR 128 per 1,000 t·km (Austrian transport ministry, 2021), 46 km, 0.5 t per pallet; no tunnel storage.</p>`;
  const o = k => root.querySelector(`[data-o="${k}"]`), sl = k => root.querySelector(`[data-s="${k}"]`);
  const fields = root.querySelector('.calc-fields'), inputs = [...root.querySelectorAll('[data-k]')];
  // Volumes can never exceed what the line carries in the chosen hours.
  function clamp() {
    const cap = line(values, state.hours).perDirection; capped = false;
    for (const k of ['inDay', 'outDay']) if (state[k] > cap) {state[k] = Math.floor(cap); capped = true;}
    state.inDay = Math.max(1, state.inDay);
  }
  function render() {
    clamp();
    const r = compute(values, state), good = r.total <= values.direct, cap = r.perDirection;
    sl('hours').value = state.hours; sl('inDay').value = sliderFromVol(state.inDay); sl('outDay').value = sliderFromVol(Math.max(VOL_MIN, state.outDay));
    o('hours').textContent = state.hours % 1 ? state.hours.toFixed(1) : state.hours;
    o('need').textContent = '· needs ' + (r.needHours < 1 ? Math.ceil(r.needHours * 60) + ' min' : r.needHours.toFixed(1) + ' h');
    o('in').textContent = int(state.inDay); o('out').textContent = int(state.outDay);
    o('cap').textContent = `Capacity at ${o('hours').textContent} h: ${int(cap)} pallets/day each way` + (capped ? ' · volume capped to capacity' : '');
    o('cap').className = 'calc-cap' + (capped ? ' bad' : '');
    o('total').textContent = chf(r.total); o('total').className = good ? 'good' : 'bad';
    o('direct').textContent = chf(values.direct);
    const top = Math.max(r.total, values.direct) * 1.08;
    o('barT').style.width = Math.max(0, r.total / top * 100) + '%'; o('barT').className = good ? 'good' : 'bad';
    o('barD').style.left = (values.direct / top * 100) + '%';
    o('tunnel').textContent = chf(r.tunnel);
    o('yearly').textContent = money(r.yearly); o('yearly').className = r.yearly >= 0 ? 'good' : 'bad';
    o('payback').textContent = yrs(r.payback); o('payback').className = r.payback <= 30 ? 'good' : r.payback <= 60 ? 'warn' : 'bad';
    o('disc').textContent = yrs(r.discounted);
    o('be').textContent = r.breakEven ? int(r.breakEven) : 'not at ' + o('hours').textContent + ' h';
    o('store').textContent = r.storageYear ? money(r.storageYear) + '/yr' : 'none';
    o('storeN').textContent = int(r.stored);
    o('credit').textContent = '−' + chf(r.credit);
    if (!biz.hidden) renderBiz();
  }
  const fill = () => {for (const i of inputs) i.value = +(+values[i.dataset.k]).toFixed(4);};
  fill();
  sl('hours').oninput = e => {state.hours = +e.target.value; render();};
  sl('inDay').oninput = e => {state.inDay = Math.round(volFromSlider(+e.target.value)); render();};
  sl('outDay').oninput = e => {state.outDay = Math.round(volFromSlider(+e.target.value)); render();};
  for (const i of inputs) i.oninput = () => {const x = parseFloat(i.value); if (Number.isFinite(x) && x >= 0) {values[i.dataset.k] = x; render();}};
  root.querySelector('.calc-edit').onclick = e => {editing = !editing; fields.hidden = !editing; e.currentTarget.setAttribute('aria-pressed', String(editing));};
  root.querySelector('.calc-reset').onclick = () => {Object.assign(values, SCENARIOS[infra]); Object.assign(state, DEFAULT_STATE); fill(); render();};
  const setInfra = k => {infra = k; Object.assign(values, SCENARIOS[k]); fill(); render();
    root.querySelectorAll('[data-infra]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.infra === k)));};
  root.querySelectorAll('[data-infra]').forEach(b => b.onclick = () => setInfra(b.dataset.infra));

  // ---------- business model: two slides ----------
  const bizBtn = root.querySelector('.calc-biz'), slides = [...biz.querySelectorAll('.slide')];
  let slide = 0;
  const showSlide = i => {slide = Math.max(0, Math.min(slides.length - 1, i));
    slides.forEach((el, k) => el.hidden = k !== slide);
    biz.querySelectorAll('.dots i').forEach((d, k) => d.classList.toggle('on', k === slide));};
  biz.querySelectorAll('.dots i').forEach((d, k) => d.onclick = () => showSlide(k));
  biz.querySelector('.nav-prev').onclick = () => showSlide(slide - 1);
  biz.querySelector('.nav-next').onclick = () => showSlide(slide + 1);
  const openBiz = on => {biz.hidden = !on; bizBtn.setAttribute('aria-pressed', String(on)); if (on) {showSlide(0); renderBiz();}};
  bizBtn.onclick = () => openBiz(biz.hidden);
  const f = (scope, n) => scope.querySelector(`[data-f="${n}"]`);
  function renderBiz() {
    for (const k of ['new', 'existing']) {
      const r = compute(SCENARIOS[k], state), card = biz.querySelector(`[data-card="${k}"]`);
      f(card, 'payback').textContent = yrs(r.payback, true); f(card, 'payback').className = r.payback <= 30 ? 'good' : 'bad';
      f(card, 'disc').textContent = yrs(r.discounted, true);
      f(card, 'total').textContent = chf(r.total); f(card, 'total').className = r.total <= SCENARIOS[k].direct ? 'good' : 'bad';
      f(card, 'direct').textContent = chf(SCENARIOS[k].direct);
    }
    biz.querySelector('[data-biz=fine]').textContent = `${int(state.inDay)} in + ${int(state.outDay)} out per day, tunnel running ${state.hours} h. Existing: no new tunnel shell; trains on today's rail network at ${chf(railPerPallet())} per pallet. Out-flows besides recycling are ideas.`;
    // slide 2: the stopped tunnel as a warehouse (always the new-tunnel line)
    const v = SCENARIOS.new, r = compute(v, state), L = line(v, state.hours), s2 = slides[1];
    const need = r.needHours;
    f(s2, 'run').textContent = (state.hours % 1 ? state.hours.toFixed(1) : state.hours) + ' h';
    f(s2, 'need').textContent = need < 1 ? Math.ceil(need * 60) + ' min' : need.toFixed(1) + ' h';
    f(s2, 'stop').textContent = (24 - state.hours) % 1 ? (24 - state.hours).toFixed(1) + ' h' : 24 - state.hours + ' h';
    f(s2, 'slots').textContent = int(L.slots * 2);
    f(s2, 'geom').textContent = `${v.tunnelKm} km × 2 directions ÷ one carrier every ${Math.round(L.spacing)} m`;
    f(s2, 'tin').textContent = int(Math.min(L.slots, state.inDay));
    f(s2, 'tout').textContent = int(Math.min(L.slots, state.outDay));
    f(s2, 'free').textContent = int(Math.max(0, L.slots * 2 - r.stored));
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
    business: on => {if (on ?? biz.hidden) api.open(true); openBiz(on ?? biz.hidden);},
    slide: d => showSlide(slide + d),
    get bizOpen() {return !biz.hidden;},
    get isOpen() {return !root.hidden;},
  };
  root.querySelector('.calc-close').onclick = () => {api.open(false); openBiz(false);};
  return api;
}
