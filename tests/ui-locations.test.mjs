import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';
import { fixture, ids } from './helpers/library-fixture.mjs';
import { createApi } from '../public/assets/js/api.js';
import { createApp } from '../public/assets/js/app.js';
import * as data from '../public/assets/js/data.js';

const EXTRA = 520;
const placeId = n => `e1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ZION = placeId(9999);

/** 520 extra places plus "Zion Hall", which sorts after the 500th and holds a preaching, so it is only on a later page. */
function seedManyPlaces(f) {
  for (let n = 1; n <= EXTRA; n++) {
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [placeId(n), ids.w1, `Annex ${String(n).padStart(3, '0')}`]);
  }
  f.db.execute('INSERT INTO places(id,workspace_id,display_name,city) VALUES (?,?,?,?)', [ZION, ids.w1, 'Zion Hall', 'Quezon City']);
  f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
    ['f1000000-0000-4000-8000-000000000001', ids.w1, ids.sermon1, ids.version1, ZION, '2026-02-01', 'exact']);
}

const realApi = (f, actor, calls = []) => createApi({
  fetchImpl: async (path, init = {}) => {
    calls.push(path);
    const res = await f.call(init.method || 'GET', path, actor, init.body ? JSON.parse(init.body) : undefined);
    return new Response(res.text, { status: res.status, headers: res.headers });
  }
});

async function mount(f, hash) {
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  globalThis.document = document;
  const root = document.make('main');
  document.body.append(root);
  let current = hash;
  const app = createApp({
    api: realApi(f, 'owner'), root, headerRoot: document.make('header'), announcer: document.make('div'), toastRoot: document.make('div'),
    getHash: () => current, setHash: next => { current = next; app.render(); }, storage: { get: () => null, set() {} },
    today: () => '2026-12-04', navigate() {}
  });
  await app.start();
  await app.idle();
  return { app, root, go: next => { current = next; app.render(); } };
}

test('listAllPlaces follows next_cursor to the last page, keeps the first fallback, and stops on a missing or repeated cursor', async () => {
  const fallback = { sermon_count: 2 };
  const pages = {
    '/p?x=1': { places: [{ id: 'a' }], next_cursor: 'c 1', fallback },
    '/p?x=1&cursor=c%201': { places: [{ id: 'b' }, { id: 'a' }], next_cursor: 'c2', fallback: { sermon_count: 99 } },
    '/p?x=1&cursor=c2': { places: [{ id: 'c' }], next_cursor: null }
  };
  const seen = [];
  const api = { async get(path) { seen.push(path); return pages[path]; } };
  const all3 = await data.listAllPlaces(api, '/p?x=1');
  assert.deepEqual(all3.places.map(p => p.id), ['a', 'b', 'c']);
  assert.equal(all3.fallback, fallback);
  assert.deepEqual(seen, ['/p?x=1', '/p?x=1&cursor=c%201', '/p?x=1&cursor=c2']);

  // An older server without next_cursor: one page is the whole list.
  const one1 = await data.listAllPlaces({ async get() { return { places: [{ id: 'only' }] }; } }, '/p');
  assert.deepEqual(one1.places.map(p => p.id), ['only']);
  assert.ok(one1.fallback, 'a missing fallback becomes the empty fallback');

  // A server that keeps answering the same cursor is asked twice, not forever.
  let asked = 0;
  const loop = await data.listAllPlaces({ async get(path) { asked++; return { places: [{ id: path }], next_cursor: 'same' }; } }, '/p');
  assert.equal(asked, 2);
  assert.deepEqual(loop.places.map(p => p.id), ['/p', '/p?cursor=same']);
});

test('more than 500 locations: Library, Locations management, the Add preaching picker and location detail see every one', async () => {
  const f = await fixture();
  try {
    seedManyPlaces(f);
    const total = EXTRA + 2; // Harbor Chapel from the fixture, the 520 annexes and Zion Hall
    const first = (await f.call('GET', `/api/workspaces/${ids.w1}/places`, 'owner')).json;
    assert.equal(first.places.length, 500, 'the API pages at 500');
    assert.equal(typeof first.next_cursor, 'string');
    assert.ok(!first.places.some(p => p.id === ZION), 'Zion Hall is not on the first page');

    const calls = [];
    const client = data.createLibraryClient(realApi(f, 'owner', calls), ids.w1);
    const library = await client.loadLibrary();
    assert.equal(library.places.length, total);
    assert.ok(library.places.some(p => p.id === ZION));
    assert.equal(calls.filter(path => path.includes('/places')).length, 2, 'two pages, then next_cursor is null');
    assert.equal((await client.loadPlaces({ includeArchived: true })).places.length, total);
    const picker = await client.listPlaces();
    assert.equal(picker.length, total, 'the Add preaching picker lists every place');
    assert.ok(picker.some(p => p.display_name === 'Zion Hall'));

    const dom = await mount(f, '#/library');
    assert.equal(dom.app.state.places.length, total);
    assert.ok(all(dom.root, e => e.hasAttribute('data-location-card') && textOf(e).includes('Zion Hall')).length, 'Library shows Zion Hall');

    dom.go(`#/locations/${ZION}`);
    const history = one(dom.root, e => e.getAttribute('data-view') === 'location-history', 'Zion Hall opens its history, not Location not found');
    assert.equal(history.getAttribute('data-location-id'), ZION);
    assert.match(textOf(history), /Alpha Hope Sermon/);
    assert.doesNotMatch(textOf(dom.root), /Location not found/);

    dom.go('#/locations');
    const manage = one(dom.root, e => e.getAttribute('data-view') === 'locations-manage');
    assert.match(textOf(manage), /Zion Hall/);
    assert.match(textOf(manage), /Annex 520/);
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});
