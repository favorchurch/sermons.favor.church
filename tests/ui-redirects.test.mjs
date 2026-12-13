// T2: old addresses are replaced, never pushed, and a merged place's address resolves to the survivor. The spec
// (docs/specs/sermon-bank-pilot.md section 10) says the client router redirects with location.replace, so Back
// never returns to the old address. No link inside the app points at #/locations any more.
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const { createApp } = await import(J('app.js'));
const { createApi, ApiError: ClientApiError } = await import(J('api.js'));

let inFlight = 0;


/** Real Worker handler as `actor`. */
function realApi(f, actor, calls = []) {
  const fetchImpl = async (path, init) => {
    inFlight++;
    try {
      calls.push(init.method + ' ' + path);
      return await handleRequest(new Request(origin + path, {
        method: init.method,
        headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) },
        body: init.body
      }), f.env);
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
    ['#/settings/places', '#/library'],
    ['#/settings/docs', '#/library'],
    ['#/settings/docs?sermon=not-a-uuid', '#/library']
  ];
  for (const [from, to] of table) assert.equal(legacyRedirect(from), to, from);
  for (const current of [
    '', '#/library', '#/library/places/' + ids.place1, '#/library/places/none', '#/locations/complete', '#/all-sermons', '#/search?q=x',
    '#/settings/workspace', '#/settings/layout', '#/sermons/' + ids.sermon1, '#/locations/not-a-uuid', '#/locations/' + ids.place1 + '/x',
    '#/settings/docs?sermon=' + ids.sermon1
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
    assert.match(textOf(dom.toast), /That location was merged\. Showing/);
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

test('no file in public/ builds a settings/docs link, and #/settings/docs redirects with location.replace', () => withFixture(async f => {
  const files = [];
  const walk = async dir => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = dir + '/' + entry.name;
      if (entry.isDirectory()) await walk(path);
      else if (/\.(js|html)$/.test(entry.name)) files.push(path);
    }
  };
  await walk(root + 'public');
  const docsRefs = [];
  for (const path of files) {
    const text = await readFile(path, 'utf8');
    text.split('\n').forEach((line, i) => {
      const code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, '').replace(/\s\/\/.*$/, '');
      if (/section:\s*['"]docs['"]|#\/settings\/docs/.test(code)) docsRefs.push(`${path.slice(root.length)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(docsRefs, []);

  // #/settings/docs without a sermon replaces with #/library (never pushes).
  const noSermon = await mountApp(f, 'owner', { hash: '#/settings/docs' });
  await until(() => noSermon.hash() === '#/library', 'no sermon -> library');
  assert.deepEqual(noSermon.redirected, ['#/library']);
  assert.deepEqual(noSermon.pushed, []);

  // #/settings/docs?sermon=<unknown> replaces with #/library.
  const unknown = await mountApp(f, 'owner', { hash: `#/settings/docs?sermon=${uuid(99)}` });
  await until(() => unknown.hash() === '#/library', 'unknown sermon -> library');
  assert.deepEqual(unknown.redirected, ['#/library']);
  assert.deepEqual(unknown.pushed, []);

  // #/settings/docs?sermon=<known> replaces with sermon detail and opens modal for editor roles, not viewer.
  const editor = await mountApp(f, 'editor', { hash: `#/settings/docs?sermon=${ids.sermon1}` });
  await until(() => editor.hash() === `#/sermons/${ids.sermon1}`, 'editor -> sermon detail');
  assert.deepEqual(editor.redirected, [`#/sermons/${ids.sermon1}`]);
  assert.deepEqual(editor.pushed, []);
  await until(() => all(editor.document.body, e => e.tag === 'dialog' && e.open && e.getAttribute('data-dialog') === 'docs-privacy').length === 1, 'editor modal open');

  const viewer = await mountApp(f, 'viewer', { hash: `#/settings/docs?sermon=${ids.sermon1}` });
  await until(() => viewer.hash() === `#/sermons/${ids.sermon1}` && /Alpha Hope Sermon/.test(textOf(viewer.root)), 'viewer -> sermon detail');
  assert.deepEqual(viewer.redirected, [`#/sermons/${ids.sermon1}`]);
  assert.deepEqual(viewer.pushed, []);
  assert.equal(all(viewer.document.body, e => e.tag === 'dialog' && e.open).length, 0, 'viewer has no modal');

  // Transient 503 during #/settings/docs lookup shows errorState with Try again and recovers on click.
  const baseApi = realApi(f, 'owner');
  let failOnce = true;
  const retryApi = {
    ...baseApi,
    get: path => {
      if (path.endsWith(`/sermons/${ids.sermon1}`) && failOnce) {
        failOnce = false;
        return Promise.reject(new ClientApiError(503, 'unavailable'));
      }
      return baseApi.get(path);
    }
  };
  const retried = await mountApp(f, 'owner', { hash: `#/settings/docs?sermon=${ids.sermon1}`, api: retryApi });
  await until(() => /This sermon could not be loaded/.test(textOf(retried.root)), '503 error state shown');
  assert.deepEqual(retried.redirected, [], 'does not redirect on transient 503');
  one(retried.root, e => e.tag === 'button' && /Try again/.test(textOf(e))).dispatch('click');
  await until(() => retried.hash() === `#/sermons/${ids.sermon1}`, 'recovered on Try again');
  await until(() => all(retried.document.body, e => e.tag === 'dialog' && e.open && e.getAttribute('data-dialog') === 'docs-privacy').length === 1, 'modal opened after retry');

  // 403 during #/settings/docs lookup redirects to #/library.
  const forbiddenApi = {
    ...baseApi,
    get: path => (path.endsWith(`/sermons/${ids.sermon1}`) ? Promise.reject(new ClientApiError(403, 'forbidden')) : baseApi.get(path))
  };
  const denied = await mountApp(f, 'owner', { hash: `#/settings/docs?sermon=${ids.sermon1}`, api: forbiddenApi });
  await until(() => denied.hash() === '#/library', '403 sermon lookup -> library');
  assert.deepEqual(denied.redirected, ['#/library']);
  assert.deepEqual(denied.pushed, []);

  // Navigating away before held lookup settles cancels the redirect and modal open.
  let releasePending = null;
  const heldApi = {
    ...baseApi,
    get: path => (path.endsWith(`/sermons/${ids.sermon1}`)
      ? new Promise(resolve => { releasePending = () => resolve(baseApi.get(path)); })
      : baseApi.get(path))
  };
  const cancelled = await mountApp(f, 'owner', { hash: `#/settings/docs?sermon=${ids.sermon1}`, api: heldApi });
  await until(() => typeof releasePending === 'function', 'lookup in flight');
  cancelled.go('#/library');
  await releasePending();
  await settle();
  assert.equal(cancelled.hash(), '#/library', 'navigating away cancels redirect');
  assert.equal(all(cancelled.document.body, e => e.tag === 'dialog' && e.open).length, 0, 'stale lookup does not open modal');
}));
