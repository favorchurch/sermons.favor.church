// T2: old addresses are replaced, never pushed, and a merged place's address resolves to the survivor. The spec
// (docs/specs/sermon-bank-pilot.md section 10) says the client router redirects with location.replace, so Back
// never returns to the old address. No link inside the app points at #/locations any more.
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { ROUTES } from '../src/api/routes.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const { createApp } = await import(J('app.js'));
const { createApi } = await import(J('api.js'));

let inFlight = 0;


/**
 * The T1 place contract on top of whatever the worktree's server speaks: alias removal is POST .../aliases/remove with
 * {alias}, and a merged-away place answers GET with 200 {merged_into: survivor id}, never a redirect. Once the server
 * itself has the new route and answer, both branches pass straight through.
 */
const SERVER_HAS_REMOVE_ROUTE = ROUTES.some(r => r.method === 'POST' && r.pattern.join('/') === 'places/:placeId/aliases/remove');
async function placeContract(path, init, send) {
  const remove = /^(.*\/places\/[^/?]+\/aliases)\/remove$/.exec(path);
  if (!SERVER_HAS_REMOVE_ROUTE && init.method === 'POST' && remove) {
    return send(`${remove[1]}?alias=${encodeURIComponent(JSON.parse(init.body).alias)}`, { ...init, method: 'DELETE', body: undefined });
  }
  const response = await send(path, init);
  if (init.method === 'GET' && response.status === 307 && /\/places\/[^/?]+/.test(path)) {
    const { merged_into } = await response.json();
    return new Response(JSON.stringify({ merged_into }), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
  return response;
}

/** Real Worker handler as `actor`, through the place contract above. */
function realApi(f, actor, calls = []) {
  const fetchImpl = async (path, init) => {
    inFlight++;
    try {
      calls.push(init.method + ' ' + path); // what the client sent, before the contract shim
      return await placeContract(path, init, (to, req) => {
        return handleRequest(new Request(origin + to, {
          method: req.method,
          headers: { ...req.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(req.method === 'GET' ? {} : { origin }) },
          body: req.body
        }), f.env);
      });
    } finally { inFlight--; }
  };
  return createApi({ fetchImpl });
}

/**
 * Mounts the app like main.js does: setHash pushes a history entry, replaceHash rewrites without a hashchange, and
 * redirect is location.replace. Each is recorded, so a test can say which one an address change used.
 */
async function mountApp(f, actor, { hash = '', api = realApi(f, actor) } = {}) {
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), toast: document.make('div'), pushed: [], replaced: [], redirected: [] };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: document.make('div'), toastRoot: dom.toast,
    getHash: () => current,
    setHash: next => { dom.pushed.push(next); current = next; app.render(); },
    replaceHash: next => { dom.replaced.push(next); current = next; app.render(); },
    redirect: next => { dom.redirected.push(next); current = next; app.render(); },
    storage: { get: () => null, set() {} }, today: () => '2026-11-13', navigate() {}, initialLayout: 'original'
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  return dom;
}

const byAction = (node, action) => all(node, e => e.getAttribute('data-action') === action);
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check, message) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}
const openDialog = dom => one(dom.document.body, e => e.tag === 'dialog' && e.open, 'expected an open dialog');
const heading = dom => textOf(one(dom.root, e => e.tag === 'h1'));
const placePage = id => '#/library/places/' + id;
const toolsOf = dom => all(dom.root, e => e.hasAttribute('data-place-tools'));
const pageOf = dom => all(dom.root, e => e.hasAttribute('data-place-page'));

const uuid = n => `e5000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mkPlace = (f, id, name) => f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [id, ids.w1, name]);
const aliasesOf = (f, id) => f.db.query('SELECT alias FROM place_aliases WHERE place_id = ? ORDER BY alias', [id]).map(r => r.alias);

async function withFixture(run) {
  const f = await fixture();
  try {
    await run(f);
    await settle();
    await until(() => inFlight === 0, 'the app finished its requests');
  } finally { f.db.close(); delete globalThis.document; }
}

const { legacyRedirect, parseRoute } = await import(J('router.js'));

const UPPER = ids.place1.toUpperCase();

// ---------------------------------------------------------------- the mapping

test('legacyRedirect maps every old address to its current one and leaves current addresses alone', () => {
  const table = [
    ['#/locations', '#/library'],
    ['#/locations/', '#/library'],
    ['#/locations/none', '#/library'],
    ['#/locations/' + ids.place1, '#/library/places/' + ids.place1],
    ['#/locations/' + UPPER, '#/library/places/' + ids.place1],
    ['#/settings/places', '#/library']
  ];
  for (const [from, to] of table) assert.equal(legacyRedirect(from), to, from);
  for (const current of [
    '', '#/library', '#/library/places/' + ids.place1, '#/library/places/none', '#/locations/complete', '#/all-sermons', '#/search?q=x',
    '#/settings/workspace', '#/settings/layout', '#/sermons/' + ids.sermon1, '#/locations/not-a-uuid', '#/locations/' + ids.place1 + '/x'
  ]) assert.equal(legacyRedirect(current), null, current + ' is not an old address');
});

test('Locations to complete is not an old address: it still parses to its own page', () => {
  assert.equal(legacyRedirect('#/locations/complete'), null);
  assert.deepEqual(parseRoute('#/locations/complete'), { name: 'locations-complete' });
});

// ---------------------------------------------------------------- the app replaces, never pushes

for (const [old, expected, page] of [
  ['#/locations', '#/library', 'library'],
  ['#/locations/none', '#/library', 'library'],
  ['#/settings/places', '#/library', 'library'],
  ['#/locations/' + ids.place1, '#/library/places/' + ids.place1, 'place'],
  ['#/locations/' + UPPER, '#/library/places/' + ids.place1, 'place']
]) {
  test(`opening ${old.slice(0, 30)} replaces the address with ${expected.slice(0, 30)}: replace is called once, nothing is pushed or assigned`, () => withFixture(async f => {
    const dom = await mountApp(f, 'editor', { hash: old });
    await until(() => dom.hash() === expected, 'the address is the new one');
    assert.deepEqual(dom.redirected, [expected], 'one redirect (location.replace)');
    assert.deepEqual(dom.pushed, [], 'no new history entry');
    assert.deepEqual(dom.replaced, [], 'and not the in-place rewrite either');
    if (page === 'place') {
      await until(() => pageOf(dom).length === 1, 'the place page');
      assert.equal(heading(dom), 'Harbor Chapel');
    } else {
      await until(() => all(dom.root, e => e.getAttribute('data-view') === 'library').length > 0 || /Harbor Chapel/.test(textOf(dom.root)), 'the Library');
      assert.equal(pageOf(dom).length, 0);
    }
  }));
}

test('going to an old address while the app is open replaces it too (a typed or followed bookmark)', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: '#/library' });
  dom.go('#/locations/' + ids.place1);
  assert.deepEqual(dom.redirected, ['#/library/places/' + ids.place1]);
  assert.deepEqual(dom.pushed, []);
  await until(() => pageOf(dom).length === 1, 'the place page');
  dom.go('#/library');
  dom.go('#/settings/places');
  assert.equal(dom.redirected.at(-1), '#/library');
  assert.deepEqual(dom.pushed, []);
}));

test('a current address is never redirected', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: '#/library/places/' + ids.place1 });
  await until(() => pageOf(dom).length === 1, 'the place page');
  dom.go('#/locations/complete');
  await settle();
  dom.go('#/all-sermons');
  assert.deepEqual(dom.redirected, []);
}));

test('main.js wires redirect to location.replace, not assign or a hash write', async () => {
  const main = await readFile(root + 'public/assets/js/main.js', 'utf8');
  const line = main.split('\n').find(l => /\bredirect:/.test(l));
  assert.ok(line, 'main.js passes redirect to the app');
  assert.match(line, /location\.replace\(/);
  assert.doesNotMatch(line, /location\.assign|location\.hash|pushState/);
});

// ---------------------------------------------------------------- merged places resolve to the survivor

async function mergedPair(f) {
  const survivor = uuid(7);
  mkPlace(f, survivor, 'Main Campus');
  const res = await f.call('POST', f.w(`/places/${ids.place1}/merge`), 'editor', { target_place_id: survivor });
  assert.equal(res.status, 200, res.text);
  return survivor;
}

for (const [hash, role] of [[placePage(ids.place1), 'editor'], ['#/locations/' + ids.place1, 'editor'], [placePage(ids.place1), 'viewer']]) {
  test(`a merged id (${hash.slice(0, 12)}…, ${role}) resolves to the survivor: the address is replaced and the survivor's page shows`, () => withFixture(async f => {
    const survivor = await mergedPair(f);
    const dom = await mountApp(f, role, { hash });
    await until(() => dom.hash() === placePage(survivor), 'the address is the survivor\'s');
    assert.equal(dom.redirected.at(-1), placePage(survivor));
    assert.deepEqual(dom.pushed, [], 'no history entry');
    await until(() => pageOf(dom).length === 1 && heading(dom) === 'Main Campus', 'the survivor\'s page');
    assert.match(textOf(dom.toast), /was merged/);
    assert.match(textOf(dom.root), /Alpha Hope Sermon/, 'the merged place\'s preaching is on the survivor');
  }));
}

test('a merged id that is not in the loaded list is looked up once, not on every redraw', () => withFixture(async f => {
  const survivor = await mergedPair(f);
  const calls = [];
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls) });
  await until(() => dom.hash() === placePage(survivor), 'resolved');
  await settle();
  dom.go(placePage(survivor));
  await settle();
  assert.equal(calls.filter(c => c === `GET /api/workspaces/${ids.w1}/places/${ids.place1}`).length, 1);
  assert.equal(calls.filter(c => c === `GET /api/workspaces/${ids.w1}/places/${survivor}`).length, 0, 'the 200 {merged_into} answer is read, no second request follows a redirect');
}));

test('an old address for a place that never existed ends on Location not found', () => withFixture(async f => {
  const dom = await mountApp(f, 'editor', { hash: '#/locations/' + uuid(88) });
  await until(() => /Location not found/.test(textOf(dom.root)), 'not found');
  assert.equal(dom.hash(), placePage(uuid(88)), 'the old address was replaced by the place page, which says so');
  assert.deepEqual(dom.redirected, [placePage(uuid(88))]);
}));

// ---------------------------------------------------------------- nothing in the app links to #/locations

const hrefs = dom => all(dom.document.body, e => e.tag === 'a' && e.getAttribute('href')).concat(all(dom.header, e => e.tag === 'a' && e.getAttribute('href'))).map(e => e.getAttribute('href'));

test('no link on any page points at #/locations (only #/locations/complete, the action list)', () => withFixture(async f => {
  for (const actor of ['owner', 'viewer']) {
    for (const hash of ['#/library', '#/library/table', placePage(ids.place1), placePage('none'), '#/all-sermons', '#/search?q=hope&scope=everything',
      '#/sermons/' + ids.sermon1, '#/settings/workspace', '#/settings/layout', '#/settings/people', '#/locations/complete']) {
      const dom = await mountApp(f, actor, { hash });
      await settle(); await settle();
      const bad = hrefs(dom).filter(href => /^#\/locations(\/|$|\?)/.test(href) && href !== '#/locations/complete');
      assert.deepEqual(bad, [], `${actor} ${hash}`);
    }
  }
}));

test('no source file builds a #/locations address except the Locations to complete link and the redirect table', async () => {
  const files = [];
  const walk = async dir => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = dir + '/' + entry.name;
      if (entry.isDirectory()) await walk(path);
      else if (/\.(js|html)$/.test(entry.name)) files.push(path);
    }
  };
  await walk(root + 'public');
  const offenders = [];
  for (const path of files) {
    const text = await readFile(path, 'utf8');
    text.split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comments describe the old addresses
      if (/#\/locations(?!\/complete)|LOCATIONS_HREF/.test(line)) offenders.push(`${path.slice(root.length)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders.filter(o => !o.startsWith('public/assets/js/router.js')), []);
});
