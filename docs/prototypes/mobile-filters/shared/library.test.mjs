// Node tests for the pure Library logic behind the mobile-filters prototypes.
// Run: node --test docs/prototypes/mobile-filters/shared/library.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
globalThis.window = globalThis;
for (const file of ['mock-data.js', 'library.js']) {
  vm.runInThisContext(readFileSync(join(here, file), 'utf8'), { filename: file });
}
const L = globalThis.Library;
const names = (state) => L.visible(state).map((loc) => loc.name);

test('mock data is James scale: 50 locations, Asia and Oceania, five countries', () => {
  const locations = globalThis.MOCK_LOCATIONS;
  assert.equal(locations.length, 50);
  assert.deepEqual([...new Set(locations.map((l) => l.continent))].sort(), ['Asia', 'Oceania']);
  assert.deepEqual(
    [...new Set(locations.map((l) => l.country))].sort(),
    ['Australia', 'New Zealand', 'Philippines', 'Singapore', 'Thailand']
  );
});

test('place options narrow by the picks above them', () => {
  assert.deepEqual([...L.places(L.create(), 'continent')], ['Asia', 'Oceania']);
  assert.deepEqual([...L.places(L.create({ continent: 'Oceania' }), 'country')], ['Australia', 'New Zealand']);
  assert.deepEqual(
    [...L.places(L.create({ continent: 'Asia', country: 'Thailand' }), 'city')],
    ['Bangkok', 'Chiang Mai', 'Phuket']
  );
});

test('normalise drops a country or city that no longer fits the picks above it', () => {
  const moved = L.normalise(L.create({ continent: 'Oceania', country: 'Thailand', city: 'Bangkok' }));
  assert.equal(moved.continent, 'Oceania');
  assert.equal(moved.country, '');
  assert.equal(moved.city, '');

  const fits = L.normalise(L.create({ continent: 'Asia', country: 'Thailand', city: 'Bangkok' }));
  assert.deepEqual([fits.continent, fits.country, fits.city], ['Asia', 'Thailand', 'Bangkok']);
});

test('place filters combine', () => {
  assert.equal(L.visible(L.create({ continent: 'Asia' })).length, 31);
  assert.equal(L.visible(L.create({ continent: 'Asia', country: 'Philippines' })).length, 20);
  assert.equal(L.visible(L.create({ country: 'Philippines', city: 'Cebu' })).length, 4);
});

test('search matches name, city and country, ignoring case and outer spaces', () => {
  assert.equal(L.visible(L.create({ query: '  MANILA ' })).length, 4);
  assert.equal(L.visible(L.create({ query: 'singapore' })).length, 5);
  assert.deepEqual(names(L.create({ query: 'bayview' })), ['Bayview Chapel']);
  assert.equal(L.visible(L.create({ query: 'zzz' })).length, 0);
});

test('default sort is most unique sermons, and archived adds archived counts to the sort', () => {
  const off = L.visible(L.create());
  assert.equal(off[0].name, 'Cebu Sanctuary');
  assert.equal(off[0].shownSermons, 44);

  const on = L.visible(L.create({ archived: true }));
  const cebu = on.find((l) => l.name === 'Cebu Sanctuary');
  assert.equal(cebu.shownSermons, 48);
  assert.equal(cebu.shownPreachings, 164);
  assert.equal(on[0].name, 'Cebu Sanctuary');
});

test('recently preached sorts newest first and breaks ties by name', () => {
  const rows = L.visible(L.create({ sort: 'recent' }));
  assert.equal(rows[0].last, '2026-11');
  const november = rows.filter((l) => l.last === '2026-11').map((l) => l.name);
  assert.deepEqual(november, [...november].sort((a, b) => a.localeCompare(b)));
});

test('location A-Z and most preachings sorts', () => {
  assert.equal(names(L.create({ sort: 'name' }))[0], 'Adelaide Hall');
  assert.equal(L.visible(L.create({ sort: 'preachings' }))[0].name, 'Cebu Sanctuary');
});

test('activeCount counts place picks and Include archived, not the search text', () => {
  assert.equal(L.activeCount(L.create()), 0);
  assert.equal(L.activeCount(L.create({ continent: 'Asia', city: 'Manila', archived: true })), 3);
  assert.equal(L.activeCount(L.create({ query: 'manila' })), 0);
});

test('placeSummary and resultText describe the state', () => {
  assert.equal(L.placeSummary(L.create()), 'All places');
  assert.equal(L.placeSummary(L.create({ continent: 'Asia', country: 'Philippines', city: 'Manila' })), 'Asia · Philippines · Manila');
  assert.equal(L.resultText(L.create(), 1), '1 location · Most unique sermons');
  assert.equal(L.resultText(L.create({ archived: true, sort: 'name' }), 50), '50 locations · Location A–Z · archived included');
});

test('render writes covers, quick rows, table, or the empty message', () => {
  const root = { innerHTML: '', className: '' };

  assert.equal(L.render(root, L.create({ view: 'covers', continent: 'Oceania' })), 19);
  assert.equal(root.className, 'list view-covers');
  assert.equal(root.innerHTML.split('class="card"').length - 1, 19);

  assert.equal(L.render(root, L.create({ view: 'rows' })), 50);
  assert.equal(root.innerHTML.split('class="row"').length - 1, 50);

  assert.equal(L.render(root, L.create({ view: 'table', country: 'Thailand' })), 6);
  assert.match(root.innerHTML, /<table>/);
  assert.match(root.innerHTML, /data-label="Sermons"/);

  assert.equal(L.render(root, L.create({ query: 'zzz' })), 0);
  assert.equal(root.innerHTML, '<p class="empty">No locations match these filters.</p>');
});

test('esc escapes markup so location names cannot inject HTML', () => {
  assert.equal(L.esc(`<b onclick="x">&'</b>`), '&lt;b onclick=&quot;x&quot;&gt;&amp;&#39;&lt;/b&gt;');
});
