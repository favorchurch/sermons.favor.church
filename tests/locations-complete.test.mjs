import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';
import { fixture, ids } from './helpers/library-fixture.mjs';
import { createApi } from '../public/assets/js/api.js';
import { createApp } from '../public/assets/js/app.js';
import { COUNTRY_OPTIONS, countryInfo } from '../public/assets/js/countries.js';
import { NO_LOCATION_ID, locationFilterOptions, locationsToComplete, needsCountry } from '../public/assets/js/locations-model.js';
import { COMPLETE_HREF, hrefFor, parseRoute } from '../public/assets/js/router.js';

const placeId = n => `e2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WITH_COUNTRY = placeId(1);
const NEEDS_A = placeId(2); // Annex Hall: two sermon occasions
const NEEDS_B = placeId(3); // Brook Hall: none

/** w1 has Harbor Chapel (no country, fixture), Annex Hall and Brook Hall (no country), and Cebu Hall (Philippines). w2 has Beta Chapel (no country). */
function seed(f) {
  f.db.execute('INSERT INTO places(id,workspace_id,display_name,city,country) VALUES (?,?,?,?,?)', [WITH_COUNTRY, ids.w1, 'Cebu Hall', 'Cebu', 'Philippines']);
  f.db.execute('INSERT INTO places(id,workspace_id,display_name,city) VALUES (?,?,?,?)', [NEEDS_A, ids.w1, 'Annex Hall', 'Baguio']);
  f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [NEEDS_B, ids.w1, 'Brook Hall']);
  for (const [n, day] of [[1, '2026-01-04'], [2, '2026-02-01']]) {
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
      [`f3000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ids.w1, ids.sermon1, ids.version1, NEEDS_A, day, 'exact']);
  }
}
const country = (f, id) => ({ ...f.db.query('SELECT country, city FROM places WHERE id = ?', [id])[0] });

const realApi = (f, actor, calls = [], wrap = null) => createApi({
  fetchImpl: async (path, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method || 'GET', path, body });
    const forced = wrap?.(init.method || 'GET', path);
    if (forced) return new Response(JSON.stringify(forced.body), { status: forced.status });
    const res = await f.call(init.method || 'GET', path, actor, body);
    return new Response(res.text, { status: res.status, headers: res.headers });
  }
});

async function mount(f, hash, { actor = 'owner', wrap = null } = {}) {
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  globalThis.document = document;
  const root = document.make('main');
  document.body.append(root);
  const announcer = document.make('div');
  const calls = [];
  let current = hash;
  const app = createApp({
    api: realApi(f, actor, calls, wrap), root, headerRoot: document.make('header'), announcer, toastRoot: document.make('div'),
    getHash: () => current, setHash: next => { current = next; app.render(); }, storage: { get: () => null, set() {} },
    today: () => '2026-12-05', navigate() {}
  });
  await app.start();
  await app.idle();
  return { app, root, document, announcer, calls, go: next => { current = next; app.render(); } };
}
const items = root => all(root, e => e.hasAttribute('data-complete-item'));
const itemFor = (root, id) => root.querySelector(`[data-complete-item="${id}"]`);
const choose = (item, name) => {
  const select = item.querySelector('[data-complete-country]');
  select.value = name;
  select.dispatch('change', { target: select });
};
const submit = item => item.querySelector('form').dispatch('submit');
const until = async test => { for (let i = 0; i < 300 && !test(); i++) await new Promise(r => setTimeout(r, 5)); };
const link = root => all(root, e => e.getAttribute('data-action') === 'locations-to-complete')[0] || null;
const badgeOf = anchor => anchor.querySelector('[data-complete-count]');
const done = () => { delete globalThis.document; };

test('a location needs attention when its country is empty: the No location entry, archived and country-bearing locations do not', () => {
  const p = (extra = {}) => ({ id: 'x', display_name: 'X', ...extra });
  assert.equal(needsCountry(p({ country: null })), true);
  assert.equal(needsCountry(p({ country: '' })), true);
  assert.equal(needsCountry(p({ country: '   ' })), true);
  assert.equal(needsCountry(p()), true);
  assert.equal(needsCountry(p({ country: 'Philippines' })), false);
  assert.equal(needsCountry(p({ country: 'Atlantis' })), false, 'an unrecognised country is still a country: only an empty one needs attention');
  assert.equal(needsCountry(p({ id: NO_LOCATION_ID })), false);
  assert.equal(needsCountry(p({ isFallback: true })), false);
  assert.equal(needsCountry(p({ archived_at: '2026-01-01' })), false);
  assert.equal(needsCountry(null), false);

  const list = [
    p({ id: 'b', display_name: 'Beta', sermon_count: 1 }), p({ id: 'a', display_name: 'Alpha', sermon_count: 1 }),
    p({ id: 'c', display_name: 'Gamma', sermon_count: 5 }), p({ id: 'd', display_name: 'Done', country: 'Peru', sermon_count: 9 })
  ];
  assert.deepEqual(locationsToComplete(list).map(x => x.id), ['c', 'a', 'b'], 'most sermons first, then A to Z; those with a country are left out');
  assert.deepEqual(list.map(x => x.id), ['b', 'a', 'c', 'd'], 'the input is not reordered');
  assert.deepEqual(locationsToComplete(undefined), []);
});

test('the country select offers every recognised country with its continent, A to Z', () => {
  const names = COUNTRY_OPTIONS.map(option => option.name);
  assert.ok(names.length > 190);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  assert.equal(new Set(names).size, names.length);
  for (const option of COUNTRY_OPTIONS) assert.equal(countryInfo(option.name).continent, option.continent, option.name);
  assert.equal(COUNTRY_OPTIONS.find(option => option.name === 'Philippines').continent, 'Asia');
});

test('#/locations/complete is its own route and round-trips; neighbouring addresses are unchanged', () => {
  assert.equal(COMPLETE_HREF, '#/locations/complete');
  assert.deepEqual(parseRoute('#/locations/complete'), { name: 'locations-complete' });
  assert.equal(hrefFor({ name: 'locations-complete' }), '#/locations/complete');
  assert.deepEqual(parseRoute('#/locations'), { name: 'locations' });
  assert.deepEqual(parseRoute('#/locations/none'), { name: 'location', id: 'none' });
  assert.deepEqual(parseRoute('#/locations/completed'), { name: 'missing' });
  assert.deepEqual(parseRoute('#/locations/complete/x'), { name: 'missing' });
});

test('an editor sees Locations to complete in the Library with a count badge, and the list shows each name, its sermon count and an inline form', async () => {
  const f = await fixture();
  try {
    seed(f);
    for (const actor of ['owner', 'admin', 'editor']) {
      const dom = await mount(f, '#/library', { actor });
      const entry = link(dom.root);
      assert.ok(entry, `${actor} sees the link`);
      assert.equal(entry.getAttribute('href'), '#/locations/complete');
      assert.match(textOf(entry), /Locations to complete/);
      assert.equal(textOf(badgeOf(entry)), '3', 'Harbor Chapel, Annex Hall and Brook Hall');
      assert.equal(badgeOf(entry).hasAttribute('hidden'), false);
      assert.equal(entry.getAttribute('aria-label'), 'Locations to complete, 3');

      dom.go('#/locations/complete');
      const page = one(dom.root, e => e.getAttribute('data-view') === 'locations-complete');
      assert.equal(one(page, e => e.tag === 'h1').getAttribute('id'), 'page-title');
      assert.match(textOf(page), /3 locations need a country\./);
      const rows = items(dom.root);
      assert.deepEqual(rows.map(row => row.getAttribute('data-complete-item')), [NEEDS_A, ids.place1, NEEDS_B], 'Annex Hall (2 sermon occasions of one sermon) leads, then A to Z');
      assert.match(textOf(rows[0]), /Annex Hall/);
      assert.match(textOf(rows[0]), /1 sermon/);
      assert.match(textOf(rows[1]), /Harbor Chapel[\s\S]*1 sermon/);
      assert.match(textOf(rows[2]), /Brook Hall[\s\S]*0 sermons/);
      assert.doesNotMatch(textOf(page), /Cebu Hall|Beta Chapel/, 'a location with a country, and another workspace\'s location, are not listed');
      const select = rows[0].querySelector('[data-complete-country]');
      assert.equal(select.tag, 'select');
      assert.equal(all(select, e => e.tag === 'option').length, COUNTRY_OPTIONS.length + 1);
      assert.equal(rows[0].querySelector('[data-complete-city]').value, 'Baguio', 'the city is kept');
      assert.equal(rows[2].querySelector('[data-complete-city]').value, '');
      // Each control has a label, and the error is wired to both.
      for (const control of [select, rows[0].querySelector('[data-complete-city]')]) {
        assert.ok(all(rows[0], e => e.tag === 'label' && e.getAttribute('for') === control.getAttribute('id')).length === 1);
        assert.match(control.getAttribute('aria-describedby'), /complete-error-/);
      }
      const error = rows[0].querySelector('[data-complete-error]');
      assert.equal(error.getAttribute('role'), 'alert');
      assert.equal(error.hasAttribute('hidden'), true);
      done();
    }
  } finally { f.db.close(); done(); }
});

test('the continent is shown, derived from the chosen country, and announced politely', async () => {
  const f = await fixture();
  try {
    seed(f);
    const dom = await mount(f, '#/locations/complete');
    const row = itemFor(dom.root, NEEDS_A);
    const continent = row.querySelector('[data-complete-continent]');
    assert.equal(continent.getAttribute('aria-live'), 'polite');
    assert.match(textOf(continent), /once you choose a country/);
    choose(row, 'Philippines');
    assert.equal(textOf(continent), 'Continent: Asia');
    choose(row, 'Peru');
    assert.equal(textOf(continent), 'Continent: South America');
    choose(row, '');
    assert.match(textOf(continent), /once you choose a country/);
  } finally { f.db.close(); done(); }
});

test('Save with no country is a validation error: shown inline, announced as an alert, the field marked and focused, nothing sent', async () => {
  const f = await fixture();
  try {
    seed(f);
    const dom = await mount(f, '#/locations/complete');
    const before = dom.calls.length;
    const row = itemFor(dom.root, NEEDS_A);
    submit(row);
    await until(() => !row.querySelector('[data-complete-error]').hasAttribute('hidden'));
    const error = row.querySelector('[data-complete-error]');
    assert.equal(textOf(error), 'Choose a country from the list.');
    assert.equal(error.getAttribute('role'), 'alert');
    const select = row.querySelector('[data-complete-country]');
    assert.equal(select.getAttribute('aria-invalid'), 'true');
    assert.equal(dom.document.activeElement, select);
    assert.equal(dom.calls.length, before, 'no request was made');
    assert.equal(country(f, NEEDS_A).country, null);
    // Choosing a country clears the message.
    choose(row, 'Philippines');
    assert.equal(error.hasAttribute('hidden'), true);
    assert.equal(select.hasAttribute('aria-invalid'), false);
    // An over-long city is refused before it is sent, and the city field takes the focus.
    const city = row.querySelector('[data-complete-city]');
    city.value = 'x'.repeat(121);
    submit(row);
    await until(() => !error.hasAttribute('hidden'));
    assert.match(textOf(error), /120 characters/);
    assert.equal(city.getAttribute('aria-invalid'), 'true');
    assert.equal(dom.calls.length, before);
  } finally { f.db.close(); done(); }
});

test('a country outside the list is refused, even if the select is given one', async () => {
  const f = await fixture();
  try {
    seed(f);
    const dom = await mount(f, '#/locations/complete');
    const row = itemFor(dom.root, NEEDS_A);
    const before = dom.calls.length;
    choose(row, 'Atlantis');
    submit(row);
    await until(() => !row.querySelector('[data-complete-error]').hasAttribute('hidden'));
    assert.equal(dom.calls.length, before);
    assert.equal(country(f, NEEDS_A).country, null);
  } finally { f.db.close(); done(); }
});

test('Save calls the location update, the item leaves the list, and the count, badge and Library filters update without a reload', async () => {
  const f = await fixture();
  try {
    seed(f);
    const dom = await mount(f, '#/locations/complete');
    const loaded = dom.calls.filter(c => c.method === 'GET' && c.path.includes('/places')).length;
    const row = itemFor(dom.root, NEEDS_A);
    choose(row, 'Philippines');
    row.querySelector('[data-complete-city]').value = '  Baguio City ';
    submit(row);
    await until(() => !itemFor(dom.root, NEEDS_A));
    await dom.app.idle();

    const patch = dom.calls.filter(c => c.method === 'PATCH');
    assert.equal(patch.length, 1);
    assert.equal(patch[0].path, `/api/workspaces/${ids.w1}/places/${NEEDS_A}`);
    assert.deepEqual(patch[0].body, { country: 'Philippines', city: 'Baguio City' });
    assert.deepEqual(country(f, NEEDS_A), { country: 'Philippines', city: 'Baguio City' });

    assert.deepEqual(items(dom.root).map(r => r.getAttribute('data-complete-item')), [ids.place1, NEEDS_B]);
    assert.match(textOf(dom.root), /2 locations need a country\./);
    assert.match(textOf(dom.announcer), /Annex Hall saved in Philippines\. 2 locations need a country\./);
    // Focus moves to the next item's country select, so a keyboard user carries on down the list.
    assert.equal(dom.document.activeElement, itemFor(dom.root, ids.place1).querySelector('[data-complete-country]'));
    assert.ok(dom.calls.filter(c => c.method === 'GET' && c.path.includes('/places')).length > loaded, 'the lists were fetched again behind the save');

    dom.go('#/library');
    assert.equal(textOf(badgeOf(link(dom.root))), '2');
    const state = dom.app.state;
    const { options } = locationFilterOptions(state.places, {});
    assert.ok(options.country.some(o => o.label === 'Philippines'), 'the Library Country filter offers the saved country');
    const filter = one(dom.root, e => e.getAttribute('data-location-filter') === 'country');
    assert.ok(all(filter, e => e.tag === 'option').some(o => textOf(o) === 'Philippines'));
    assert.ok(all(filter, e => e.tag === 'option').some(o => textOf(o) === 'Unknown'), 'the other two are still Unknown');
  } finally { f.db.close(); done(); }
});

test('completing the last location shows the empty state, hides the badge and moves focus to the heading', async () => {
  const f = await fixture();
  try {
    seed(f);
    const dom = await mount(f, '#/locations/complete');
    for (const id of [NEEDS_A, ids.place1, NEEDS_B]) {
      const row = itemFor(dom.root, id);
      choose(row, 'Kenya');
      submit(row);
      await until(() => !itemFor(dom.root, id));
    }
    await dom.app.idle();
    assert.equal(items(dom.root).length, 0);
    const empty = one(dom.root, e => e.hasClass('state-empty'));
    assert.match(textOf(empty), /Every location has a country/);
    assert.match(textOf(dom.root), /Every location has a country\./);
    assert.match(textOf(dom.announcer), /Every location has a country\./);
    assert.equal(dom.document.activeElement.getAttribute('id'), 'page-title');
    dom.go('#/library');
    const entry = link(dom.root);
    assert.ok(entry, 'the link stays for editors');
    assert.equal(badgeOf(entry).hasAttribute('hidden'), true, 'the badge is hidden at 0');
    assert.equal(entry.getAttribute('aria-label'), 'Locations to complete');
    // A workspace that starts complete shows the same empty state.
    f.db.execute('UPDATE places SET country = ? WHERE workspace_id = ?', ['Peru', ids.w1]);
    const fresh = await mount(f, '#/locations/complete');
    assert.match(textOf(fresh.root), /Every location has a country/);
    assert.equal(textOf(badgeOf(link((fresh.go('#/library'), fresh.root)))), '0');
  } finally { f.db.close(); done(); }
});

test('a failed save shows the error inline and announces it, keeps the item and its typing, and a retry then works', async () => {
  const f = await fixture();
  try {
    seed(f);
    let fail = { status: 500, body: { error: 'boom' } };
    const dom = await mount(f, '#/locations/complete', { wrap: (method, path) => (method === 'PATCH' ? fail : null) });
    const row = itemFor(dom.root, NEEDS_A);
    choose(row, 'Philippines');
    submit(row);
    const error = row.querySelector('[data-complete-error]');
    await until(() => !error.hasAttribute('hidden'));
    assert.match(textOf(error), /Something went wrong on our side/);
    assert.equal(error.getAttribute('role'), 'alert');
    assert.ok(itemFor(dom.root, NEEDS_A), 'the item stays');
    assert.equal(row.querySelector('[data-complete-country]').value, 'Philippines', 'what was chosen is kept');
    assert.equal(row.querySelector('form').hasAttribute('aria-busy'), false);
    assert.equal(row.querySelector('[data-action="save-location-details"]').hasAttribute('disabled'), false, 'Save can be pressed again');
    assert.ok(dom.document.activeElement === row.querySelector('[data-action="save-location-details"]'), 'focus is back on Save, beside the message');
    assert.equal(country(f, NEEDS_A).country, null);
    fail = { status: 400, body: { error: 'invalid', field: 'country' } };
    submit(row);
    await until(() => /country/.test(textOf(error)));
    assert.equal(textOf(error), 'Check the country and try again.');
    fail = null;
    submit(row);
    await until(() => !itemFor(dom.root, NEEDS_A));
    assert.equal(country(f, NEEDS_A).country, 'Philippines');
  } finally { f.db.close(); done(); }
});

test('the saved country is in memory before the lists are fetched again: a failed refresh still leaves the list, badge and filters right', async () => {
  const f = await fixture();
  try {
    seed(f);
    let patched = false;
    const dom = await mount(f, '#/locations/complete', {
      wrap: (method, path) => {
        if (method === 'PATCH') patched = true;
        return patched && method === 'GET' && path.includes('/places') ? { status: 500, body: { error: 'boom' } } : null;
      }
    });
    const row = itemFor(dom.root, NEEDS_A);
    choose(row, 'Kenya');
    submit(row);
    await until(() => !itemFor(dom.root, NEEDS_A));
    await dom.app.idle();
    assert.equal(country(f, NEEDS_A).country, 'Kenya');
    assert.equal(dom.app.state.places.find(p => p.id === NEEDS_A).country, 'Kenya', 'the app already holds the saved country');
    dom.go('#/library');
    assert.equal(textOf(badgeOf(link(dom.root))), '2');
    assert.ok(all(one(dom.root, e => e.getAttribute('data-location-filter') === 'country'), e => e.tag === 'option').some(o => textOf(o) === 'Kenya'));
  } finally { f.db.close(); done(); }
});

test('Save is not sent twice while the first is still saving', async () => {
  const f = await fixture();
  try {
    seed(f);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const calls = [];
    const document = new FakeDocument();
    document.documentElement = new FakeElement(document, 'html');
    globalThis.document = document;
    const root = document.make('main');
    document.body.append(root);
    const inner = realApi(f, 'owner', calls);
    const api = { ...inner, patch: async (...args) => { await gate; return inner.patch(...args); } };
    const app = createApp({
      api, root, headerRoot: document.make('header'), announcer: document.make('div'), toastRoot: document.make('div'),
      getHash: () => '#/locations/complete', setHash() {}, storage: { get: () => null, set() {} }, today: () => '2026-12-05', navigate() {}
    });
    await app.start();
    await app.idle();
    const row = itemFor(root, NEEDS_A);
    choose(row, 'Peru');
    submit(row);
    submit(row);
    assert.equal(row.querySelector('form').getAttribute('aria-busy'), 'true');
    assert.equal(row.querySelector('[data-action="save-location-details"]').hasAttribute('disabled'), true);
    release();
    await until(() => !itemFor(root, NEEDS_A));
    await app.idle();
    assert.equal(calls.filter(c => c.method === 'PATCH').length, 1);
  } finally { f.db.close(); done(); }
});

test('a viewer sees neither the link, the badge nor the list, and the API refuses their edit', async () => {
  const f = await fixture();
  try {
    seed(f);
    const dom = await mount(f, '#/library', { actor: 'viewer' });
    assert.equal(link(dom.root), null, 'no link');
    assert.equal(all(dom.root, e => e.hasAttribute('data-complete-count')).length, 0, 'no badge');
    assert.ok(all(dom.root, e => e.hasAttribute('data-location-card')).length > 0, 'the Library itself still works');
    dom.go('#/locations/complete');
    assert.equal(all(dom.root, e => e.hasAttribute('data-complete-item')).length, 0, 'no list');
    assert.equal(all(dom.root, e => e.getAttribute('data-view') === 'locations-complete').length, 0);
    assert.match(textOf(dom.root), /Only editors can complete locations/);
    assert.doesNotMatch(textOf(dom.root), /Annex Hall/);

    const res = await f.call('PATCH', f.w(`/places/${NEEDS_A}`), 'viewer', { country: 'Philippines' });
    assert.equal(res.status, 403);
    assert.equal(country(f, NEEDS_A).country, null);
  } finally { f.db.close(); done(); }
});

test('workspace isolation: another workspace\'s locations are never listed, and cannot be completed from this workspace', async () => {
  const f = await fixture();
  try {
    seed(f);
    const dom = await mount(f, '#/locations/complete');
    assert.doesNotMatch(textOf(dom.root), /Beta Chapel/);
    assert.equal(itemFor(dom.root, ids.place2), null);
    const cross = await f.call('PATCH', f.w(`/places/${ids.place2}`), 'owner', { country: 'Peru' });
    assert.equal(cross.status, 404);
    assert.equal(country(f, ids.place2).country, null, 'Beta Chapel is untouched');

    // The other workspace's owner sees only their own list.
    const other = await mount(realFixtureOwner2(f), '#/locations/complete');
    assert.deepEqual(items(other.root).map(r => r.getAttribute('data-complete-item')), [ids.place2]);
    assert.doesNotMatch(textOf(other.root), /Harbor Chapel|Annex Hall/);
  } finally { f.db.close(); done(); }
});

/** The same fixture as seen by owner2 (a member of w2 only). */
function realFixtureOwner2(f) {
  return { ...f, call: (method, path, actor, body, headers) => f.call(method, path.replace(ids.w1, ids.w2), actor === 'owner' ? 'owner2' : actor, body, headers) };
}
