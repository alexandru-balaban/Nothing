// Tunnel calculator for the city viewer. Same formulas as the app's Tunnel page and Hub payback
// (decision-overview.js atVolume / breakEvenDay, infrastructure.js paybackYears), with the default
// numbers of the app's best site (Zentrum) copied in so the viewer needs no route optimisation.
// Every input can be changed; "Reset" brings the app's values back.

export const DEFAULTS = {
  direct: 44.0325,          // CHF per pallet, direct truck from the consolidation hub to the store
  road: 18.1169,            // CHF per pallet, road legs to and from the tunnel
  handling: 7.75,         // CHF per pallet, loading and unloading moves
  hub: 3.1879,             // CHF per pallet, city hub
  hubRunning: 0.37,       // CHF per pallet, city hub running cost without capital (for payback)
  tunnelCapital: 78.1458,   // CHF million per year, tunnel capital charge
  tunnelRunning: 13.2595,   // CHF million per year, tunnel fixed running cost
  tunnelVariable: 1.25,   // CHF per pallet, tunnel variable cost
  returnShare: 40,        // % of inbound pallets going back out (cardboard, PET)
  returnSaving: 11.63,    // CHF per return pallet: truck run out of the city (25.63) minus extra handling (14)
  capex: 1773,            // CHF million, initial investment
  days: 300,              // operating days per year
  lineCapacity: 32400,    // pallets per day the line can carry
  discount: 4,            // % per year, real discount rate (the app's case assumption)
};
// "Existing infrastructure" scenario: the same model with the new tunnel shell and its fit-out
// set to zero. Kept: the connections (CHF 154 m) and the hubs (CHF 5.1 m), with capital and
// maintenance scaled the same way as in the app. Instead of the tunnel's own per-pallet cost,
// each pallet pays for a train ride on today's rail network:
//   cost per tonne-km: EUR 128 per 1,000 net tonne-km, the dearest domestic rail freight segment
//   (single wagonload, incl. track access) in the Austrian transport ministry's study
//   "Berechnung beihilfefähiger Kosten für den Schienengüterverkehr 2021", table 6.
//   distance: about 46 km by rail from the consolidation hub to Hauptbahnhof (38 km straight line × 1.2).
//   assumptions: 0.5 t per loaded pallet, CHF 0.94 per EUR.
export const RAIL = {km: 46, tonnesPerPallet: .5, eurPerTkm: .128, chfPerEur: .94};
export const railPerPallet = (r = RAIL) => r.km * r.tonnesPerPallet * r.eurPerTkm * r.chfPerEur;
export const SCENARIOS = {
  new: {...DEFAULTS},
  existing: {...DEFAULTS, tunnelCapital: 78.1458 * 154 / 1767.93, tunnelRunning: 13.2595 * 154 / 1767.93, capex: 159.1,
    tunnelVariable: railPerPallet()},
};
const FIELDS = [
  ['direct', 'Direct truck', 'CHF/pallet'], ['road', 'Road to and from tunnel', 'CHF/pallet'],
  ['handling', 'Handling', 'CHF/pallet'], ['hub', 'City hub', 'CHF/pallet'], ['hubRunning', 'Hub running (payback)', 'CHF/pallet'],
  ['tunnelCapital', 'Tunnel capital', 'CHF m/year'], ['tunnelRunning', 'Tunnel fixed running', 'CHF m/year'],
  ['tunnelVariable', 'Tunnel or rail per pallet', 'CHF/pallet'], ['returnShare', 'Return flow share', '%'],
  ['returnSaving', 'Saving per return pallet', 'CHF'], ['capex', 'Investment', 'CHF m'],
  ['days', 'Operating days', 'per year'], ['lineCapacity', 'Line capacity', 'pallets/day'], ['discount', 'Discount rate', '%/year'],
];
const DAY_MIN = 500, DAY_MAX = 60000;
const dayFromSlider = v => DAY_MIN * Math.pow(DAY_MAX / DAY_MIN, v / 1000);
const sliderFromDay = d => Math.round(1000 * Math.log(d / DAY_MIN) / Math.log(DAY_MAX / DAY_MIN));
const chf = v => 'CHF ' + v.toLocaleString('en-CH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const int = v => Math.round(v).toLocaleString('en-CH');
const money = v => (v < 0 ? '−' : '') + 'CHF ' + new Intl.NumberFormat('en-CH', {notation: 'compact', maximumFractionDigits: 1}).format(Math.abs(v));

export function compute(v, perDay) {
  const n = perDay * v.days, fixed = (v.tunnelCapital + v.tunnelRunning) * 1e6;
  const credit = v.returnShare / 100 * v.returnSaving;
  const chain = v.road + v.handling + v.hub;
  const tunnel = fixed / n + v.tunnelVariable;
  const total = chain + tunnel - credit;
  const room = v.direct - chain + credit - v.tunnelVariable;
  const breakEven = room > 0 ? fixed / room / v.days : null;
  const run = v.road + v.handling + v.hubRunning + v.tunnelRunning * 1e6 / n + v.tunnelVariable - credit;
  const surplus = (v.direct - run) * n, r = v.discount / 100, capex = v.capex * 1e6;
  // Discounted payback: years until the present value of the yearly surplus covers the investment.
  const discounted = surplus <= 0 ? Infinity : r <= 0 ? capex / surplus : capex * r >= surplus ? Infinity : -Math.log(1 - capex * r / surplus) / Math.log(1 + r);
  return {discounted, over: perDay > v.lineCapacity,n, credit, chain, tunnel, total, breakEven, maxTunnel: v.direct - chain + credit,
    yearly: (v.direct - total) * n, payback: surplus > 0 ? v.capex * 1e6 / surplus : Infinity, share: perDay / v.lineCapacity};
}

export function createCalculator(root, biz) {
  const values = {...DEFAULTS};
  let perDay = 6667, editing = false, infra = 'new';
  root.innerHTML = `
    <div class="calc-head"><div><small>CALCULATOR</small><b>Fill the tunnel</b></div>
      <div class="calc-actions"><button class="calc-biz" aria-pressed="false" title="Business model (B)">Business model</button><button class="calc-edit" aria-pressed="false" title="Change any value">✎ Edit values</button><button class="calc-close" aria-label="Close calculator" title="Close (M)">×</button></div></div>
    <div class="calc-infra" role="group" aria-label="Infrastructure"><button data-infra="new" aria-pressed="true">New tunnel</button><button data-infra="existing" aria-pressed="false">Existing infrastructure</button></div>
    <label class="calc-vol"><span><b data-o="perDay"></b> pallets/day <em data-o="share"></em></span>
      <input type="range" min="0" max="1000" step="1" aria-label="Pallets per day"></label>
    <div class="calc-gap"><div class="calc-bar"><i data-o="barT"></i><s data-o="barD"></s></div>
      <div class="calc-gap-row"><span>With tunnel <b data-o="total"></b></span><span>Truck <b data-o="direct"></b></span></div></div>
    <div class="calc-grid">
      <div><b data-o="tunnel"></b><span>tunnel or rail per pallet</span></div>
      <div><b data-o="yearly"></b><span>yearly result vs trucks</span></div>
      <div><b data-o="payback"></b><span>payback · <em data-o="disc"></em> discounted</span></div>
      <div><b data-o="be"></b><span>break-even pallets/day</span></div>
      <div><b data-o="max"></b><span>max tunnel price per pallet</span></div>
      <div><b data-o="credit"></b><span>return-flow credit per pallet</span></div>
    </div>
    <div class="calc-fields" hidden>${FIELDS.map(([k, name, unit]) => `<label><span>${name}</span><input type="number" step="any" data-k="${k}"><em>${unit}</em></label>`).join('')}
      <button class="calc-reset">Reset to the app's values</button></div>
    <p class="calc-note">Same model as the app's Tunnel page (best site, return flow on). Discounted payback uses the discount rate below. Existing infrastructure: rail at EUR 128 per 1,000 t·km (Austrian transport ministry, 2021), 46 km, 0.5 t per pallet.</p>`;
  const o = k => root.querySelector(`[data-o="${k}"]`);
  const slider = root.querySelector('input[type=range]'), fields = root.querySelector('.calc-fields');
  const inputs = [...root.querySelectorAll('[data-k]')];
  function render() {
    const r = compute(values, perDay), good = r.total <= values.direct;
    o('perDay').textContent = int(perDay);
    o('share').textContent = '· ' + (r.share * 100).toFixed(0) + '% of line' + (r.over ? ' · over capacity' : '');
    o('share').className = r.over ? 'bad' : '';
    o('total').textContent = chf(r.total); o('total').className = good ? 'good' : 'bad';
    o('direct').textContent = chf(values.direct);
    const top = Math.max(r.total, values.direct) * 1.08;
    o('barT').style.width = (r.total / top * 100) + '%'; o('barT').className = good ? 'good' : 'bad';
    o('barD').style.left = (values.direct / top * 100) + '%';
    o('tunnel').textContent = chf(r.tunnel);
    o('yearly').textContent = money(r.yearly); o('yearly').className = r.yearly >= 0 ? 'good' : 'bad';
    o('payback').textContent = !Number.isFinite(r.payback) ? 'never' : r.payback >= 100 ? '100+ years' : r.payback.toFixed(1) + ' years';
    o('payback').className = r.payback <= 30 ? 'good' : r.payback <= 60 ? 'warn' : 'bad';
    o('disc').textContent = !Number.isFinite(r.discounted) ? 'never' : r.discounted >= 100 ? '100+ years' : r.discounted.toFixed(1) + ' years';
    o('be').textContent = r.breakEven ? int(r.breakEven) + ' (' + (r.breakEven / values.lineCapacity * 100).toFixed(0) + '%)' : 'none';
    o('max').textContent = chf(r.maxTunnel);
    o('credit').textContent = '−' + chf(r.credit);
  }
  const fill = () => {for (const i of inputs) i.value = values[i.dataset.k];};
  slider.value = sliderFromDay(perDay); fill();
  slider.oninput = () => {perDay = Math.round(dayFromSlider(+slider.value)); render(); if (!biz.hidden) renderBiz();};
  for (const i of inputs) i.oninput = () => {const x = parseFloat(i.value); if (Number.isFinite(x) && x >= 0) {values[i.dataset.k] = x; render();}};
  root.querySelector('.calc-edit').onclick = e => {editing = !editing; fields.hidden = !editing; e.currentTarget.setAttribute('aria-pressed', String(editing));};
  root.querySelector('.calc-reset').onclick = () => {Object.assign(values, SCENARIOS[infra]); fill(); render();};
  const setInfra = k => {infra = k; Object.assign(values, SCENARIOS[k]); fill(); render();
    root.querySelectorAll('[data-infra]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.infra === k)));};
  root.querySelectorAll('[data-infra]').forEach(b => b.onclick = () => setInfra(b.dataset.infra));
  const bizBtn = root.querySelector('.calc-biz');
  const openBiz = on => {biz.hidden = !on; bizBtn.setAttribute('aria-pressed', String(on)); if (on) renderBiz();};
  bizBtn.onclick = () => openBiz(biz.hidden);
  function renderBiz() {
    for (const k of ['new', 'existing']) {
      const r = compute(SCENARIOS[k], perDay), card = biz.querySelector(`[data-card="${k}"]`), f = n => card.querySelector(`[data-f="${n}"]`);
      f('payback').textContent = !Number.isFinite(r.payback) ? 'never' : r.payback >= 100 ? '100+ yrs' : r.payback.toFixed(1) + ' yrs';
      f('payback').className = r.payback <= 30 ? 'good' : 'bad';
      f('disc').textContent = !Number.isFinite(r.discounted) ? 'never' : r.discounted >= 100 ? '100+ yrs' : r.discounted.toFixed(1) + ' yrs';
      f('total').textContent = chf(r.total); f('total').className = r.total <= SCENARIOS[k].direct ? 'good' : 'bad';
      f('direct').textContent = chf(SCENARIOS[k].direct);
    }
    biz.querySelector('[data-biz=fine]').textContent = `At ${int(perDay)} pallets/day. Existing: no new tunnel shell; trains on today's rail network at ${chf(railPerPallet())} per pallet. Out-flows besides recycling are ideas.`;
  }
  biz.querySelector('.biz-close').onclick = () => openBiz(false);
  // Typing in the calculator must not move the camera or trigger other shortcuts.
  root.addEventListener('keydown', e => {if (e.target.matches('input')) e.stopPropagation();});
  render();
  const api = {
    open: on => {root.hidden = !on; if (!on) openBiz(false); document.getElementById('calc-btn')?.setAttribute('aria-pressed', String(on));},
    toggle: () => api.open(root.hidden),
    business: on => {if (on) api.open(true); openBiz(on ?? biz.hidden);},
    get bizOpen() {return !biz.hidden;},
    get isOpen() {return !root.hidden;},
  };
  root.querySelector('.calc-close').onclick = () => {api.open(false); openBiz(false);};
  return api;
}
