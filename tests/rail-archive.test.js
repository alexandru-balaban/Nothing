import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {passengerTrainsAt} from '../src/rail.js';

const rail = JSON.parse(readFileSync(new URL('../public/data/rail.json', import.meta.url)));

test('17 November 08:00 replay matches the reported train IDs standing at Zürich HB', () => {
  // Independently filter the CSV to non-cancelled Zürich HB stops whose
  // AN_PROGNOSE <= 17.11.2026 08:00:00 <= AB_PROGNOSE, with both times REAL.
  // https://data.opentransportdata.swiss/dataset/2091d9b2-8012-4d70-bf90-214ee6a9b458/resource/578dcfae-129e-40b6-ba4a-3812a196ea07/download/2026-11-17_istdaten.csv
  assert.equal(rail.date, '2026-11-17');
  const morning = passengerTrainsAt(rail, 480);
  const hb = morning.filter(t => t.atStation && t.station === 'Zürich HB');
  assert.deepEqual(hb.map(t => t.id.split('/')[1]).sort(), [
    'ch:1:sjyid:100001:18326-001', 'ch:1:sjyid:100001:512-001', 'ch:1:sjyid:100001:807-001'
  ]);
  assert(hb.every(t => t.timingBasis === 'recorded'));
});

test('archive extent, overnight continuity and full-day peak survive replay changes', () => {
  assert.equal(rail.trips.length, 2226);
  for (const trip of rail.trips) {
    let priorEnd = -Infinity;
    for (const [start, end] of trip.segments) {
      assert(start < end && start >= priorEnd, trip.id);
      priorEnd = end;
    }
  }
  const counts = Array.from({length: 1440}, (_, i) => passengerTrainsAt(rail, i).length);
  const peak = Math.max(...counts);
  assert.deepEqual([peak, counts.indexOf(peak)], [53, 8 * 60 + 13]);
  assert.deepEqual([counts[0], counts[180], counts[480], counts[720]], [26, 0, 45, 40]);
  assert.equal(passengerTrainsAt(rail, 480).filter(t => t.inCity).length, 29);
  assert(passengerTrainsAt(rail, 0).every(t => t.id.startsWith('2026-11-16/')));
});
