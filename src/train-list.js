const byLine = new Intl.Collator('en', {numeric: true});
const timing = {recorded: 'Recorded stop times', forecast: 'Forecast stop time', scheduled: 'Timetable'};
export const timingLabel = train => timing[train.timingBasis] || 'Timetable';

export function createTrainList(onSelect) {
  const panel = document.getElementById('trains-panel');
  const list = document.getElementById('train-runs');
  const rows = new Map();
  let lastOrder = '';
  list.onclick = event => {
    const id = event.target.closest('button[data-run]')?.dataset.run;
    if (id) onSelect(id);
  };
  return function update(trains, selectedId, clock, loaded) {
    if (panel.hidden) return;
    const outsideArchive = clock.startsWith('Day ');
    const city = trains.filter(t => t.inCity !== false).sort((a,b) => byLine.compare(a.line,b.line) || String(a.id).localeCompare(String(b.id)));
    const recorded = city.filter(t => t.timingBasis === 'recorded').length;
    document.getElementById('rail-city-summary').textContent = outsideArchive ? 'Outside archived observation day' : loaded ? city.length+' trains in Zürich at '+clock : 'Loading passenger records…';
    document.getElementById('rail-support').textContent = outsideArchive ? 'Rail observations cover 17 November 2026, Zürich time.' : loaded ? recorded+' using recorded stop times · '+(trains.length-city.length)+' additional trains on mapped approaches. Positions between stops are interpolated.' : '';
    document.getElementById('all-trains').hidden = !selectedId;
    const ids = new Set(city.map(t => String(t.id)));
    for (const [id,row] of rows) {
      if (!ids.has(id)) { row.remove(); rows.delete(id); }
    }
    for (const train of city) {
      const id = String(train.id);
      let row = rows.get(id);
      if (!row) {
        row = document.createElement('button'); row.type = 'button'; row.dataset.run = id;
        row.innerHTML = '<b></b><span><strong></strong><small></small></span>';
        rows.set(id,row);
      }
      const place = train.atStation ? 'At '+train.station : train.station+' → '+train.nextStation;
      const detail = (train.operator ? train.operator+' · ' : '')+timingLabel(train);
      const title = train.line+' · '+place+' · '+detail+' · '+id;
      if (row.title !== title) {
        row.title = title; row.setAttribute('aria-label','Follow '+title);
        row.firstElementChild.textContent = train.line;
        row.querySelector('strong').textContent = place;
        row.querySelector('small').textContent = detail;
      }
      row.setAttribute('aria-pressed',String(id===selectedId));
    }
    const order = city.map(t => t.id).join('|');
    if (order !== lastOrder) {
      for (const train of city) list.append(rows.get(String(train.id)));
      lastOrder = order;
    }
  };
}
