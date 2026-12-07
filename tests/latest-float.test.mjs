import test from 'node:test';
import assert from 'node:assert/strict';
import { lastWeekend, latestSermons, weekendCoverage, weekendLabel } from '../public/assets/js/latest-model.js';

test('last weekend is the Saturday and Sunday before the most recent past Sunday', () => {
  assert.deepEqual(lastWeekend('2026-12-07'), { saturday: '2026-12-05', sunday: '2026-12-06' });
  assert.deepEqual(lastWeekend('2026-12-06'), { saturday: '2026-11-28', sunday: '2026-11-29' });
  assert.deepEqual(lastWeekend('2026-12-12'), { saturday: '2026-12-05', sunday: '2026-12-06' });
  assert.equal(weekendLabel(lastWeekend('2026-12-07')), 'Dec 5–6');
  assert.equal(weekendLabel(lastWeekend('2026-12-02')), 'Nov 28–29');
  assert.equal(weekendLabel(lastWeekend('2026-11-02')), 'Oct 31 – Nov 1');
});

test('latest sermons list each sermon once, newest first, without archived or undated ones', () => {
  const items = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C', archived_at: 'x' }, { id: 'd', title: 'D' }];
  const events = [
    { id: '1', sermon_id: 'a', preached_on: '2026-11-01', date_precision: 'exact' },
    { id: '2', sermon_id: 'a', preached_on: '2026-11-22', date_precision: 'exact' },
    { id: '3', sermon_id: 'b', preached_on: '2026-11-08', date_precision: 'exact' },
    { id: '4', sermon_id: 'c', preached_on: '2026-11-29', date_precision: 'exact' },
    { id: '5', sermon_id: 'd', preached_on: '2026-11', date_precision: 'month' }
  ];
  assert.deepEqual(latestSermons(items, events, 5).map(row => row.sermon.id), ['a', 'b']);
  assert.equal(latestSermons(items, events, 1).length, 1);
});

test('last weekend is covered only by an exact-dated preaching on its Saturday or Sunday', () => {
  const weekend = lastWeekend('2026-12-07');
  assert.equal(weekendCoverage([{ preached_on: '2026-11-29', date_precision: 'exact' }], weekend), null);
  assert.equal(weekendCoverage([{ preached_on: '2026-12', date_precision: 'month' }], weekend), null);
  assert.ok(weekendCoverage([{ preached_on: '2026-12-06', date_precision: 'exact' }], weekend));
  assert.ok(weekendCoverage([{ preached_on: '2026-12-05', date_precision: 'exact' }], weekend));
});
