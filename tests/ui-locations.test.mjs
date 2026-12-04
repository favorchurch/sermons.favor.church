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

test('listAllPlaces follows next_cursor to the last page, keeps the first fallback, and stops on a missing cursor', async () => {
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

test('F37: listAll reads past 60 pages to the short page the server ends on, and a broken page is an error, not a shorter list', async () => {
  const limit = 100, total = 6001; // a 6,001st sermon used to fall off the old 60-page cap
  const asked = [];
  const api = {
    async get(path) {
      asked.push(path);
      const offset = Number(new URL(path, 'http://x').searchParams.get('offset'));
      const n = Math.max(0, Math.min(limit, total - offset));
      return { sermons: Array.from({ length: n }, (_, i) => ({ id: `s${offset + i}` })) };
    }
  };
  const items = await data.listAll(api, '/sermons?archived=include', 'sermons', limit);
  assert.equal(items.length, total);
  assert.equal(items.at(-1).id, 's6000', 'the 6,001st sermon is loaded');
  assert.equal(asked.length, 61);
  assert.match(asked[0], /\?archived=include&limit=100&offset=0$/);

  await assert.rejects(data.listAll({ async get() { return { error: 'nope' }; } }, '/events', 'events', 10), data.IncompleteListError);
  await assert.rejects(data.listAllPlaces({ async get() { return { error: 'nope' }; } }, '/p'), data.IncompleteListError);
  // A missing list after full pages is an error too, not the end of the list.
  let n1 = 0;
  await assert.rejects(data.listAll({ async get() { return ++n1 === 1 ? { events: Array(10).fill({ id: 'e' }) } : { events: null }; } }, '/events', 'events', 10), data.IncompleteListError);
  assert.equal(n1, 2);
  let n2 = 0;
  await assert.rejects(data.listAllPlaces({ async get() { return ++n2 === 1 ? { places: [{ id: 'a' }], next_cursor: 'c' } : { error: 'nope' }; } }, '/p'), data.IncompleteListError);
  assert.equal(n2, 2);
  // A server that keeps answering the same cursor can never reach the end.
  let rounds = 0;
  await assert.rejects(data.listAllPlaces({ async get(path) { rounds++; return { places: [{ id: path }], next_cursor: 'same' }; } }, '/p'), data.IncompleteListError);
  assert.equal(rounds, 2, 'asked twice, not forever');
});

test('F37: a Library whose list cannot be read to the end shows the load error with Try again, never a partial Library', async () => {
  const f = await fixture();
  try {
    const document = new FakeDocument();
    document.documentElement = new FakeElement(document, 'html');
    globalThis.document = document;
    const root = document.make('main');
    document.body.append(root);
    const real = realApi(f, 'owner');
    const api = { ...real, get: async path => path.includes('/places') ? { places: [{ id: 'x' }], next_cursor: 'same' } : real.get(path) };
    const app = createApp({
      api, root, headerRoot: document.make('header'), announcer: document.make('div'), toastRoot: document.make('div'),
      getHash: () => '#/library', setHash() {}, storage: { get: () => null, set() {} }, today: () => '2026-12-04', navigate() {}
    });
    await app.start();
    await app.idle();
    assert.equal(app.state.phase, 'error');
    assert.match(textOf(root), /The library could not be loaded/);
    assert.match(textOf(root), /could not be loaded completely/);
    assert.ok(all(root, e => e.tag === 'button' && textOf(e).trim() === 'Try again').length);
    assert.equal(all(root, e => e.hasAttribute('data-location-card')).length, 0, 'no partial Library behind the error');
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('F39: sermon detail shows every one of 501 occasions, including the latest and a location only it uses', async () => {
  const f = await fixture();
  try {
    const LATE = placeId(8888);
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [LATE, ids.w1, 'Late Chapel']);
    for (let n = 1; n <= 500; n++) {
      const day = new Date(Date.UTC(2020, 0, 1) + n * 86400000).toISOString().slice(0, 10);
      f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
        [`f2000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ids.w1, ids.sermon1, ids.version1, ids.place1, day, 'exact']);
    }
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
      ['f2000000-0000-4000-8000-999999999999', ids.w1, ids.sermon1, ids.version1, LATE, '2026-11-29', 'exact']);
    const dom = await mount(f, `#/sermons/${ids.sermon1}`);
    for (let i = 0; i < 200 && !all(dom.root, e => e.getAttribute('data-view') === 'sermon-detail').length; i++) await new Promise(r => setTimeout(r, 10));
    const detail = one(dom.root, e => e.getAttribute('data-view') === 'sermon-detail');
    assert.match(textOf(detail), /Late Chapel/, 'the location only the 502nd occasion uses is listed');
    assert.match(textOf(detail), /Preaching history \(502\)/, 'the fixture occasion plus 501 more');
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});
