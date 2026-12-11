// T2: a Library place page (#/library/places/<id>) keeps its prod layout: the place's preaching history, with Edit location and
// Add preaching for Owner, Admin and Editor. The place tools live in the Edit location modal as collapsible groups: name and
// thumbnail (open), aliases and merge into another place (closed). A Viewer gets the page without Edit location.
// Add location stays on the Library. The app runs under the small fake DOM against the real API handler and in-memory D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const { createApp } = await import(J('app.js'));
const { createApi } = await import(J('api.js'));

let inFlight = 0;


/** Real Worker handler as `actor`. */
function realApi(f, actor, calls = [], hold = () => null) {
  const fetchImpl = async (path, init) => {
    inFlight++;
    try {
      calls.push(init.method + ' ' + path);
      await hold(path, init);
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
const editButton = dom => byAction(dom.root, 'edit-location');
/** Open the Edit location modal from the place page. */
async function openEdit(dom) {
  await until(() => editButton(dom).length === 1, 'the Edit location button');
  editButton(dom)[0].dispatch('click');
  return openDialog(dom);
}
const toggleOf = (dialog, tool) => one(dialog, e => e.getAttribute('data-tool-toggle') === tool, 'toggle ' + tool);
const bodyOf = (dialog, tool) => one(dialog, e => e.getAttribute('id') === 'place-tool-' + tool, 'body ' + tool);
const open = (dialog, tool) => { if (toggleOf(dialog, tool).getAttribute('aria-expanded') !== 'true') toggleOf(dialog, tool).dispatch('click'); };
const buttonsByText = (node, label) => all(node, e => e.tag === 'button' && textOf(e).trim() === label);
const pageOf = dom => all(dom.root, e => e.hasAttribute('data-place-page'));

const uuid = n => `e5000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mkPlace = (f, id, name) => f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [id, ids.w1, name]);
const aliasesOf = (f, id) => f.db.query('SELECT alias FROM place_aliases WHERE place_id = ? ORDER BY alias', [id]).map(r => r.alias);

test('a place lookup offers retry when refreshing its list fails', () => withFixture(async f => {
  const base = realApi(f, 'editor');
  let fail = false;
  const api = { ...base, get: path => fail && path.includes('/places?') ? Promise.reject(new Error('offline')) : base.get(path) };
  const dom = await mountApp(f, 'editor', { hash: '#/library', api });
  mkPlace(f, uuid(8), 'New Chapel');
  fail = true;
  dom.go(placePage(uuid(8)));
  await until(() => /This location could not be loaded/.test(textOf(dom.root)), 'retry state');
  assert.doesNotMatch(textOf(dom.root), /Location not found/);
  fail = false;
  buttonsByText(dom.root, 'Try again')[0].dispatch('click');
  await until(() => pageOf(dom).length === 1, 'place after retry');
  assert.equal(heading(dom), 'New Chapel');
}));

test('an editor saves a thumbnail from the place page', () => withFixture(async f => {
  const objects = new Map();
  f.env.PRIVATE_PDFS = { put: async (key, bytes) => { objects.set(key, new Uint8Array(bytes)); }, delete: async key => objects.delete(key), head: async key => objects.has(key) ? { key } : null };
  const calls = [];
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls) });
  const dialog = await openEdit(dom);
  const input = one(dialog, e => e.getAttribute('name') === 'thumbnail');
  input.files = [new File([new Uint8Array([137,80,78,71,13,10,26,10,1,2,3,4,5,6,7,8])], 'chapel.png', { type: 'image/png' })];
  input.dispatch('change');
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => !dialog.open, 'thumbnail saved');
  assert.ok(calls.includes('POST /api/workspaces/' + ids.w1 + '/places/' + ids.place1 + '/thumbnail'));
  assert.equal(objects.size, 1);
  assert.ok(f.db.query('SELECT thumbnail_key FROM places WHERE id = ?', [ids.place1])[0].thumbnail_key);
}));

async function withFixture(run) {
  const f = await fixture();
  try {
    await run(f);
    await settle();
    await until(() => inFlight === 0, 'the app finished its requests');
  } finally { f.db.close(); delete globalThis.document; }
}

// ---------------------------------------------------------------- the page keeps its prod layout

for (const role of ['owner', 'admin', 'editor']) {
  test(`place page (${role}): data-place-page, Edit location and Add preaching in the header, the history below, and no tools on the page`, () => withFixture(async f => {
    const dom = await mountApp(f, role, { hash: placePage(ids.place1) });
    await until(() => pageOf(dom).length === 1, 'the place page');
    assert.equal(pageOf(dom)[0].getAttribute('data-location-id'), ids.place1);
    assert.equal(heading(dom), 'Harbor Chapel');
    assert.equal(editButton(dom).length, 1);
    assert.equal(textOf(editButton(dom)[0]).trim(), 'Edit location');
    assert.equal(byAction(dom.root, 'add-preaching').length, 1);
    assert.match(textOf(dom.root), /Preaching history/);
    assert.match(textOf(dom.root), /Alpha Hope Sermon/);
    assert.equal(all(dom.root, e => e.hasAttribute('data-place-tools') || e.hasAttribute('data-tool-toggle') || e.hasClass('place-tool')).length, 0, 'no tools on the page itself');
    assert.equal(all(dom.root, e => e.getAttribute('id') === 'place-alias-input').length, 0);
  }));
}

test('place page (viewer): the page without Edit location, with the history and no tools', () => withFixture(async f => {
  f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'The Harbor')", [ids.w1, ids.place1]);
  const dom = await mountApp(f, 'viewer', { hash: placePage(ids.place1) });
  await until(() => pageOf(dom).length === 1, 'the place page');
  assert.match(textOf(dom.root), /Alpha Hope Sermon/, 'the history');
  assert.match(textOf(dom.root), /View-only access/);
  for (const action of ['edit-location', 'merge-location', 'add-alias', 'remove-alias', 'add-preaching', 'new-location']) assert.equal(byAction(dom.root, action).length, 0, action);
  assert.equal(all(dom.document.body, e => e.hasAttribute('data-place-tools')).length, 0);
}));

test('place page: No location has no Edit location, even for an Owner, but a preaching can still be added', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: placePage('none') });
  await until(() => pageOf(dom).length === 1, 'the No location page');
  assert.equal(editButton(dom).length, 0);
  assert.equal(byAction(dom.root, 'add-preaching').length, 1);
}));

// ---------------------------------------------------------------- the modal's collapsible groups

test('Edit location: the modal carries data-place-tools and three groups, details open, aliases and merge closed', () => withFixture(async f => {
  mkPlace(f, uuid(1), 'Main Campus');
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  assert.equal(dialog.getAttribute('data-dialog'), 'edit-location');
  assert.ok(dialog.hasAttribute('data-place-tools'), 'data-place-tools is on the modal');
  assert.deepEqual(all(dialog, e => e.hasAttribute('data-tool')).map(e => e.getAttribute('data-tool')), ['details', 'aliases', 'merge']);
  assert.equal(textOf(toggleOf(dialog, 'merge')), 'Merge into another location');
  assert.ok(!/\bplace\b/i.test(textOf(dialog)), 'location tools do not call the location a place');
  const expected = { details: 'true', aliases: 'false', merge: 'false' };
  for (const [tool, value] of Object.entries(expected)) {
    const toggle = toggleOf(dialog, tool);
    assert.equal(toggle.tag, 'button', 'a real button, so Enter and Space work');
    assert.equal(toggle.getAttribute('type'), 'button');
    assert.equal(toggle.getAttribute('aria-expanded'), value, tool);
    assert.equal(toggle.getAttribute('aria-controls'), 'place-tool-' + tool);
    assert.equal(bodyOf(dialog, tool).hasAttribute('hidden'), value === 'false', tool + ' body');
  }
  // The details are the modal as it was: name, city, country, cover styles and a thumbnail picker.
  assert.equal(one(dialog, e => e.getAttribute('name') === 'display_name').value, 'Harbor Chapel');
  for (const name of ['city', 'country']) one(dialog, e => e.getAttribute('name') === name);
  one(dialog, e => e.getAttribute('type') === 'file');
  assert.ok(all(dialog, e => e.hasAttribute('data-cover-swatch')).length > 0);
}));

test('Edit location: opening one group leaves the others as they are, and closing hides it again', () => withFixture(async f => {
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  toggleOf(dialog, 'aliases').dispatch('click');
  assert.equal(toggleOf(dialog, 'aliases').getAttribute('aria-expanded'), 'true');
  assert.ok(!bodyOf(dialog, 'aliases').hasAttribute('hidden'));
  toggleOf(dialog, 'merge').dispatch('click');
  assert.ok(!bodyOf(dialog, 'aliases').hasAttribute('hidden'), 'opening merge did not close aliases');
  assert.ok(!bodyOf(dialog, 'details').hasAttribute('hidden'), 'nor the details');
  toggleOf(dialog, 'details').dispatch('click');
  assert.ok(bodyOf(dialog, 'details').hasAttribute('hidden'));
  assert.ok(!bodyOf(dialog, 'merge').hasAttribute('hidden'), 'merge stays open');
  assert.equal(toggleOf(dialog, 'details').getAttribute('aria-expanded'), 'false');
}));

test('Edit location from a Library card carries the same groups; creating a location does not', () => withFixture(async f => {
  const lib = await mountApp(f, 'owner', { hash: '#/library' });
  await until(() => all(lib.root, e => e.hasAttribute('data-location-card')).length > 0, 'cards');
  byAction(lib.root, 'edit-location')[0].dispatch('click');
  assert.ok(openDialog(lib).hasAttribute('data-place-tools'));
  const fresh = await mountApp(f, 'owner', { hash: '#/library' });
  await until(() => byAction(fresh.root, 'new-location').length === 1, 'new location');
  byAction(fresh.root, 'new-location')[0].dispatch('click');
  const dialog = openDialog(fresh);
  assert.equal(dialog.getAttribute('data-dialog'), 'new-location');
  assert.equal(dialog.hasAttribute('data-place-tools'), false);
  assert.equal(all(dialog, e => e.hasAttribute('data-tool-toggle')).length, 0);
}));

// ---------------------------------------------------------------- aliases

const aliasInput = dialog => one(dialog, e => e.getAttribute('id') === 'place-alias-input');
const aliasError = dialog => one(dialog, e => e.getAttribute('id') === 'place-alias-error');
const aliasRows = dialog => all(dialog, e => e.hasClass('alias-row'));

test('aliases: an editor adds one in the modal, it shows at once, is saved and announced; the box clears and keeps focus', () => withFixture(async f => {
  const calls = [];
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls) });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  assert.equal(all(dialog, e => e.hasAttribute('data-alias-empty')).length, 1, 'No other names yet');
  aliasInput(dialog).value = '  The   Harbor  ';
  byAction(dialog, 'add-alias')[0].dispatch('click');
  await until(() => aliasRows(dialog).length === 1, 'the alias is listed');
  assert.equal(aliasRows(dialog)[0].getAttribute('data-alias'), 'The Harbor', 'whitespace collapsed like the server does');
  assert.deepEqual(aliasesOf(f, ids.place1), ['The Harbor']);
  assert.ok(calls.some(c => c === 'POST /api/workspaces/' + ids.w1 + '/places/' + ids.place1 + '/aliases'));
  assert.match(textOf(dom.toast), /Alias “The Harbor” added/);
  assert.equal(aliasInput(dialog).value, '', 'the box is cleared');
  assert.equal(dom.document.activeElement, aliasInput(dialog), 'focus stays on the box');
  assert.ok(dialog.open, 'the modal stays open');
  await until(() => dom.app.state.places.find(p => p.id === ids.place1).aliases.includes('The Harbor'), 'the library list has it');
}));

test('aliases: Enter in the box adds the alias and does not save the details form', () => withFixture(async f => {
  const calls = [];
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls) });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  let prevented = false;
  aliasInput(dialog).value = 'The Harbor';
  aliasInput(dialog).dispatch('keydown', { key: 'Enter', preventDefault() { prevented = true; } });
  await until(() => aliasRows(dialog).length === 1, 'the alias is listed');
  assert.ok(prevented, 'the form is not submitted');
  assert.equal(calls.filter(c => c.startsWith('PATCH ')).length, 0, 'no save of the details');
  assert.ok(dialog.open);
}));

test('aliases: an empty or too long alias is refused on the field and nothing is sent', () => withFixture(async f => {
  const calls = [];
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls) });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  const before = calls.length;
  aliasInput(dialog).value = '   ';
  byAction(dialog, 'add-alias')[0].dispatch('click');
  assert.equal(aliasInput(dialog).getAttribute('aria-invalid'), 'true');
  assert.ok(!aliasError(dialog).hasAttribute('hidden'));
  assert.match(textOf(aliasError(dialog)), /Enter another name for this location\./);
  aliasInput(dialog).value = 'x'.repeat(121);
  byAction(dialog, 'add-alias')[0].dispatch('click');
  assert.match(textOf(aliasError(dialog)), /120 characters or fewer/);
  assert.equal(calls.length, before, 'nothing was sent');
  assert.deepEqual(aliasesOf(f, ids.place1), []);
}));

test('aliases: a name another place already uses is refused by the server, shown under the box, and the list is unchanged', () => withFixture(async f => {
  mkPlace(f, uuid(1), 'Main Campus');
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  aliasInput(dialog).value = 'main campus';
  byAction(dialog, 'add-alias')[0].dispatch('click');
  await until(() => !aliasError(dialog).hasAttribute('hidden'), 'the error');
  assert.equal(aliasInput(dialog).getAttribute('aria-invalid'), 'true');
  assert.equal(aliasRows(dialog).length, 0);
  assert.deepEqual(aliasesOf(f, ids.place1), []);
  assert.ok(!byAction(dialog, 'add-alias')[0].hasAttribute('disabled'), 'the button is usable again');
}));

test('aliases: remove deletes one name and leaves the others', () => withFixture(async f => {
  f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'The Harbor'),(?,?,?)", [ids.w1, ids.place1, ids.w1, ids.place1, 'Old Dock']);
  const calls = [];
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls) });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  assert.equal(aliasRows(dialog).length, 2);
  byAction(aliasRows(dialog).find(e => e.getAttribute('data-alias') === 'Old Dock'), 'remove-alias')[0].dispatch('click');
  await until(() => aliasRows(dialog).length === 1, 'one alias left');
  const removal = `/api/workspaces/${ids.w1}/places/${ids.place1}/aliases/remove`;
  assert.deepEqual(calls.filter(c => /\/aliases/.test(c) && c.startsWith('POST ') || c.startsWith('DELETE ')), ['POST ' + removal], 'POST .../aliases/remove with {alias}, never DELETE');
  assert.deepEqual(aliasesOf(f, ids.place1), ['The Harbor']);
  assert.match(textOf(dom.toast), /Alias “Old Dock” removed/);
  assert.equal(aliasRows(dialog)[0].getAttribute('data-alias'), 'The Harbor');
}));

test('aliases: pressing Remove twice sends one request, so the second press cannot report a name that is already gone', () => withFixture(async f => {
  f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'The Harbor')", [ids.w1, ids.place1]);
  const calls = [];
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls) });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  const remove = byAction(dialog, 'remove-alias')[0];
  remove.dispatch('click');
  remove.dispatch('click');
  await until(() => aliasRows(dialog).length === 0, 'removed');
  await settle();
  assert.equal(calls.filter(c => c.endsWith('/aliases/remove')).length, 1, 'one removal request');
  assert.ok(textOf(dom.toast).includes('removed'), 'told it was removed, not that it failed');
  assert.ok(aliasError(dialog).hasAttribute('hidden'), 'no error shown');
}));

test('aliases: another change waits until the current removal finishes', () => withFixture(async f => {
  f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'The Harbor'),(?,?,?)", [ids.w1, ids.place1, ids.w1, ids.place1, 'Old Dock']);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const calls = [];
  const api = realApi(f, 'editor', calls, (path) => path.endsWith('/aliases/remove') ? gate : null);
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  const removes = byAction(dialog, 'remove-alias');
  removes[0].dispatch('click');
  const removeDisabled = removes[1].hasAttribute('disabled');
  const addDisabled = byAction(dialog, 'add-alias')[0].hasAttribute('disabled');
  removes[1].dispatch('click');
  aliasInput(dialog).value = 'New name';
  byAction(dialog, 'add-alias')[0].dispatch('click');
  const pendingCalls = calls.filter(c => c.includes('/aliases')).length;
  release();
  await until(() => inFlight === 0, 'pending requests finish');
  assert.ok(removeDisabled);
  assert.ok(addDisabled);
  assert.equal(pendingCalls, 1);
  await until(() => aliasRows(dialog).length === 1, 'first removal finishes');
  assert.ok(!byAction(dialog, 'add-alias')[0].hasAttribute('disabled'));
  byAction(dialog, 'add-alias')[0].dispatch('click');
  await until(() => aliasRows(dialog).length === 2, 'subsequent add finishes');
  assert.ok(aliasRows(dialog).some(row => row.getAttribute('data-alias') === 'New name'));
}));

test('aliases: removing one that is already gone shows the refusal and drops it from the list', () => withFixture(async f => {
  f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'The Harbor')", [ids.w1, ids.place1]);
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  open(dialog, 'aliases');
  f.db.execute('DELETE FROM place_aliases WHERE place_id = ?', [ids.place1]); // someone else removed it first
  byAction(dialog, 'remove-alias')[0].dispatch('click');
  await until(() => aliasRows(dialog).length === 0, 'the list matches the server');
  assert.ok(!aliasError(dialog).hasAttribute('hidden'), 'the person is told');
}));

// ---------------------------------------------------------------- details: rename and thumbnail stay in the modal

test('details: renaming from the modal saves, closes and the page shows the new name', () => withFixture(async f => {
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  one(dialog, e => e.getAttribute('name') === 'display_name').value = 'Harbor Church';
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => !dialog.open, 'closed');
  await until(() => heading(dom) === 'Harbor Church', 'the page shows the new name');
  assert.equal(f.db.query('SELECT display_name FROM places WHERE id=?', [ids.place1])[0].display_name, 'Harbor Church');
}));

// ---------------------------------------------------------------- merge

test('merge: with no other place the group says so and offers no controls', () => withFixture(async f => {
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  open(dialog, 'merge');
  assert.match(textOf(bodyOf(dialog, 'merge')), /no other location to merge into/);
  assert.equal(byAction(dialog, 'merge-location').length, 0);
  assert.equal(all(bodyOf(dialog, 'merge'), e => e.tag === 'select').length, 0);
}));

test('merge: pick a place, preview, then confirm; the modal closes and the address becomes the survivor\'s page', () => withFixture(async f => {
  mkPlace(f, uuid(2), 'Main Campus');
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  open(dialog, 'merge');
  const confirm = byAction(dialog, 'merge-location')[0];
  assert.ok(confirm.hasAttribute('disabled'), 'confirm is off before a preview');
  const select = one(bodyOf(dialog, 'merge'), e => e.tag === 'select');
  assert.deepEqual(all(select, e => e.tag === 'option').map(textOf), ['Choose a location…', 'Main Campus'], 'the place itself is not offered');
  byAction(dialog, 'preview')[0].dispatch('click');
  await settle();
  assert.match(textOf(bodyOf(dialog, 'merge')), /Choose the location to merge into/, 'a preview needs a choice');
  select.value = uuid(2);
  select.dispatch('change');
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'the preview');
  assert.ok(!confirm.hasAttribute('disabled'));
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM places WHERE workspace_id = ?', [ids.w1])[0].n, 2, 'previewing changes nothing');
  confirm.dispatch('click');
  await until(() => dom.redirected.length === 1, 'the address is replaced');
  assert.deepEqual(dom.redirected, [placePage(uuid(2))], 'redirect (location.replace), not a pushed entry');
  assert.deepEqual(dom.pushed, []);
  assert.ok(!dialog.open, 'the modal closed');
  await until(() => heading(dom) === 'Main Campus', 'the survivor');
  assert.deepEqual(aliasesOf(f, uuid(2)), ['Harbor Chapel']);
  assert.match(textOf(dom.toast), /Locations merged/);
}));

test('merge: changing the chosen place drops the preview and turns confirm off', () => withFixture(async f => {
  mkPlace(f, uuid(2), 'Main Campus');
  mkPlace(f, uuid(3), 'Annex');
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  open(dialog, 'merge');
  const select = one(bodyOf(dialog, 'merge'), e => e.tag === 'select');
  select.value = uuid(2);
  select.dispatch('change');
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'the preview');
  select.value = uuid(3);
  select.dispatch('change');
  assert.equal(all(dialog, e => e.hasClass('impact')).length, 0);
  assert.ok(byAction(dialog, 'merge-location')[0].hasAttribute('disabled'));
}));

test('merge: from a Library card the page stays on the Library after the merge', () => withFixture(async f => {
  mkPlace(f, uuid(2), 'Main Campus');
  const dom = await mountApp(f, 'editor', { hash: '#/library' });
  await until(() => all(dom.root, e => e.hasAttribute('data-location-card')).length > 0, 'cards');
  const cardEdit = byAction(dom.root, 'edit-location').find(e => e.getAttribute('data-location-id') === ids.place1) || byAction(dom.root, 'edit-location')[0];
  cardEdit.dispatch('click');
  const dialog = openDialog(dom);
  const place = dom.app.state.places.find(p => p.display_name === one(dialog, e => e.getAttribute('name') === 'display_name').value);
  open(dialog, 'merge');
  const select = one(bodyOf(dialog, 'merge'), e => e.tag === 'select');
  select.value = place.id === uuid(2) ? ids.place1 : uuid(2);
  select.dispatch('change');
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'the preview');
  byAction(dialog, 'merge-location')[0].dispatch('click');
  await until(() => !dialog.open, 'closed');
  await settle();
  assert.deepEqual(dom.redirected, [], 'no address change away from the Library');
  assert.equal(dom.hash(), '#/library');
  assert.match(textOf(dom.toast), /Locations merged/);
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM places WHERE workspace_id = ?', [ids.w1])[0].n, 1, 'one place was merged away');
  assert.equal(dom.app.state.places.length, 1, 'the Library list no longer has the merged place');
}));

// ---------------------------------------------------------------- Add location stays on the Library

test('a viewer sees no Edit location on the Library cards, and the modal is not reachable', () => withFixture(async f => {
  const viewer = await mountApp(f, 'viewer', { hash: '#/library' });
  await until(() => all(viewer.root, e => e.hasAttribute('data-location-card')).length > 0, 'cards');
  assert.equal(byAction(viewer.root, 'edit-location').length, 0);
  assert.equal(all(viewer.document.body, e => e.tag === 'dialog' || e.hasAttribute('data-place-tools')).length, 0);
  const owner = await mountApp(f, 'owner', { hash: '#/library' });
  await until(() => all(owner.root, e => e.hasAttribute('data-location-card')).length > 0, 'cards (owner)');
  assert.ok(byAction(owner.root, 'edit-location').length > 0, 'an Owner does');
}));

test('Add location stays in the Library header for an editor and not for a viewer', () => withFixture(async f => {
  const editor = await mountApp(f, 'editor', { hash: '#/library' });
  await until(() => byAction(editor.root, 'new-location').length === 1, 'the header action');
  byAction(editor.root, 'new-location')[0].dispatch('click');
  assert.equal(openDialog(editor).getAttribute('data-dialog'), 'new-location');
  const viewer = await mountApp(f, 'viewer', { hash: '#/library' });
  await settle();
  assert.equal(byAction(viewer.root, 'new-location').length, 0);
  assert.equal(all(viewer.root, e => e.hasAttribute('data-empty-action')).length, 0);
}));

test('empty Library retains Add location and links to first-run locations', () => withFixture(async f => {
  for (const table of ['preaching_events', 'sermon_versions', 'sermon_scripture_refs', 'sermons', 'places']) f.db.execute(`DELETE FROM ${table} WHERE workspace_id = ?`, [ids.w1]);
  const dom = await mountApp(f, 'owner', { hash: '#/library' });
  await until(() => all(dom.root, e => e.getAttribute('data-empty-action') === 'add-location').length === 1, 'the empty-state action');
  all(dom.root, e => e.getAttribute('data-empty-action') === 'add-location')[0].dispatch('click');
  assert.equal(openDialog(dom).getAttribute('data-dialog'), 'new-location');
  assert.equal(one(dom.root, e => e.getAttribute('data-action') === 'first-run-setup').getAttribute('href'), '#/welcome?step=places');
}));

// ---------------------------------------------------------------- a place that is not in the list

test('a place page for an unknown id says Location not found and offers the Library', () => withFixture(async f => {
  const dom = await mountApp(f, 'editor', { hash: placePage(uuid(99)) });
  await until(() => /Location not found/.test(textOf(dom.root)), 'not found');
  assert.equal(pageOf(dom).length, 0);
  assert.equal(all(dom.root, e => e.tag === 'a' && e.getAttribute('href') === '#/library').length > 0, true);
}));

// ---------------------------------------------------------------- a collapsed group never hides what Save reports

test('Save with the details collapsed opens them, so the name error is seen on its field', () => withFixture(async f => {
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  const nameInput = one(dialog, e => e.getAttribute('name') === 'display_name');
  nameInput.value = '';
  toggleOf(dialog, 'details').dispatch('click');
  assert.ok(bodyOf(dialog, 'details').hasAttribute('hidden'), 'collapsed');
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await settle();
  assert.ok(!bodyOf(dialog, 'details').hasAttribute('hidden'), 'Save opened the details');
  assert.equal(toggleOf(dialog, 'details').getAttribute('aria-expanded'), 'true');
  assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
  assert.match(textOf(dialog), /Enter a location name/);
  assert.ok(dialog.open);
}));

// ---------------------------------------------------------------- merge: refused, and in flight

test('merge: a refusal keeps the modal open with the message, and nothing is redirected, toasted or removed', () => withFixture(async f => {
  mkPlace(f, uuid(2), 'Main Campus');
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
  const dialog = await openEdit(dom);
  open(dialog, 'merge');
  const select = one(bodyOf(dialog, 'merge'), e => e.tag === 'select');
  select.value = uuid(2);
  select.dispatch('change');
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'the preview');
  f.db.execute('DELETE FROM places WHERE id = ?', [uuid(2)]); // the target goes away after the preview
  byAction(dialog, 'merge-location')[0].dispatch('click');
  await until(() => !one(dialog, e => e.getAttribute('id') === 'merge-error').hasAttribute('hidden'), 'the refusal is shown');
  assert.ok(dialog.open, 'the modal stays open');
  assert.deepEqual(dom.redirected, []);
  assert.doesNotMatch(textOf(dom.toast), /Locations merged/);
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM places WHERE id = ?', [ids.place1])[0].n, 1, 'the place is still there');
  assert.equal(heading(dom), 'Harbor Chapel');
}));

test('merge: while it runs Save is off and Enter in the name field sends nothing', () => withFixture(async f => {
  mkPlace(f, uuid(2), 'Main Campus');
  let release; const gate = new Promise(resolve => { release = resolve; });
  const calls = [];
  const hold = (path, init) => (init.method === 'POST' && path.endsWith('/merge') ? gate : null);
  const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1), api: realApi(f, 'editor', calls, hold) });
  const dialog = await openEdit(dom);
  const nameInput = one(dialog, e => e.getAttribute('name') === 'display_name');
  open(dialog, 'merge');
  const select = one(bodyOf(dialog, 'merge'), e => e.tag === 'select');
  select.value = uuid(2);
  select.dispatch('change');
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'the preview');
  byAction(dialog, 'merge-location')[0].dispatch('click');
  await until(() => calls.some(c => c.startsWith('POST ') && c.endsWith('/merge')), 'the merge request is in flight');
  nameInput.value = 'Renamed While Merging';
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await settle();
  assert.ok(buttonsByText(dialog, 'Save location')[0].hasAttribute('disabled'), 'Save is off while the merge runs');
  assert.equal(calls.filter(c => c.startsWith('PATCH ')).length, 0, 'no save of the details raced the merge');
  release();
  await until(() => dom.redirected.length === 1, 'the merge finished and the address moved');
  assert.equal(calls.filter(c => c.startsWith('PATCH ')).length, 0);
}));
