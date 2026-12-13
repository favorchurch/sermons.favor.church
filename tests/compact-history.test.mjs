// Compact location history (DESIGN.md rules 36-40, docs/prototypes/compact-history r1): the six sorts over the whole
// filtered list, the count pill and its dates, the saved sort (historySort), return context, the phone sheet,
// permissions and workspace isolation. The app runs under the fake DOM against the real API handler, seeded with the
// same synthetic data as the prototype (scripts/compact-history-data.mjs), so these check the rendered page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE, randomToken, sha256 } from '../src/auth/security.ts';
import { parsePrefsPatch } from '../src/auth/prefs.ts';
import { DatabaseMock } from './helpers/d1.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';
import { COMPACT_HISTORY_PLACES as P, COMPACT_HISTORY_WORKSPACE, compactSermonId as sid, loadCompactHistoryMock, seedCompactHistory } from '../scripts/compact-history-data.mjs';
import { HISTORY_SCENARIOS, scenarioStub, scenarioUrl } from '../scripts/compact-history-scenarios.mjs';
import { createPreviewServer } from '../scripts/theme-preview.mjs';
import { PREVIEW_OWNER } from '../scripts/theme-preview-data.mjs';

const J = path => new URL('../public/assets/js/' + path, import.meta.url).pathname;
const { createApp } = await import(J('app.js'));
const { createApi, ApiError } = await import(J('api.js'));
const { createPrefs, PREFS_KEY } = await import(J('prefs.js'));
const { parseRoute, hrefFor, sermonHref } = await import(J('router.js'));
const { sermonsForLocation, sortHistoryRows, HISTORY_SORT_KEYS } = await import(J('locations-model.js'));
const { listAll } = await import(J('data.js'));

const origin = 'https://sermons.example.org';
const VIEWER = 'a9000000-0000-4000-8000-000000000001';
const OTHER_WS = 'c9000000-0000-4000-8000-000000000001';
const OTHER_PLACE = 'd9000000-0000-4000-8000-000000000001';
const RIVER = P.riverbend;

/** The prototype's data, plus a Viewer of the same workspace and a second workspace (with one place) the owner also holds. */
async function fixture() {
  const db = new DatabaseMock();
  seedCompactHistory(db, { layout: 'a' });
  db.execute("INSERT INTO user_accounts(id,email_normalized,display_name,layout_theme) VALUES (?,?,?,'a')", [VIEWER, 'viewer@example.test', 'Viewer']);
  db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,'viewer',CURRENT_TIMESTAMP)", [COMPACT_HISTORY_WORKSPACE, VIEWER]);
  db.execute('INSERT INTO workspaces(id,name,owner_account_id) VALUES (?,?,?)', [OTHER_WS, 'Other Church', PREVIEW_OWNER.id]);
  db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,'owner',CURRENT_TIMESTAMP)", [OTHER_WS, PREVIEW_OWNER.id]);
  db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [OTHER_PLACE, OTHER_WS, 'Other Hall']);
  const tokens = {};
  for (const [key, id] of [['owner', PREVIEW_OWNER.id], ['viewer', VIEWER]]) {
    tokens[key] = randomToken();
    db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_at) VALUES (?,?,?)', [await sha256(tokens[key]), id, Math.floor(Date.now() / 1000) + 86400]);
  }
  const env = { DB: db, PUBLIC_ORIGIN: origin, GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'fake-unit-secret' };
  const call = (actor, method, path, body) => handleRequest(new Request(origin + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { cookie: SESSION_COOKIE + '=' + tokens[actor], ...(method === 'GET' ? {} : { origin, 'content-type': 'application/json' }) }
  }), env);
  return { db, env, tokens, call };
}

function realApi(f, actor, { offline = () => false } = {}) {
  return createApi({ fetchImpl: async (path, init) => {
    if (offline() && init.method !== 'GET') throw new TypeError('Failed to fetch');
    return handleRequest(new Request(origin + path, {
      method: init.method, body: init.body,
      headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) }
    }), f.env);
  } });
}

function memoryStorage() {
  const data = new Map();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, String(value)); } };
}

/** matchMedia for a phone (640px and narrower), a tablet (641 to 960) or a wide screen. */
function setWidth(kind) {
  globalThis.matchMedia = query => ({
    matches: query.includes('640') ? kind === 'phone' : query.includes('960') ? kind !== 'wide' : false,
    addEventListener() {}, removeEventListener() {}
  });
}

async function mountApp(f, { actor = 'owner', hash, storage = memoryStorage(), offline, width = 'wide' } = {}) {
  setWidth(width);
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  globalThis.document = document;
  const api = realApi(f, actor, { offline });
  const prefs = createPrefs({ storage, api });
  const dom = { document, root: document.make('main'), header: document.make('header'), scroll: { y: 0, to: [], top: 0 }, storage, prefs };
  let current = hash;
  const app = createApp({
    api, prefs, root: dom.root, headerRoot: dom.header, announcer: document.make('div'), toastRoot: document.make('div'),
    getHash: () => current, setHash: next => { current = next; app.render(); }, replaceHash: next => { current = next; },
    today: () => '2026-12-13', navigate() {}, initialLayout: 'a',
    scrollToTop: () => { dom.scroll.top++; }, readScroll: () => dom.scroll.y, scrollTo: y => dom.scroll.to.push(y)
  });
  dom.app = app;
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  document.body.append(dom.root);
  await app.start();
  await app.idle?.();
  return dom;
}
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
async function until(check, message) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}

const page = dom => one(dom.root, e => e.getAttribute('data-view') === 'location-history');
const rowIds = dom => all(page(dom), e => e.hasAttribute('data-sermon') && (e.tag === 'li' || e.tag === 'tr' || e.tag === 'article')).map(e => e.getAttribute('data-sermon'));
const sortSelect = dom => one(dom.root, e => e.getAttribute('id') === 'history-sort');
const chooseSort = (dom, value) => { const select = sortSelect(dom); select.value = value; select.dispatch('change', { target: select }); };
const toggle = (dom, id) => one(page(dom), e => e.getAttribute('data-toggle') === id);
const viewSwitch = (dom, view) => one(dom.root, e => e.getAttribute('data-view-option') === view).dispatch('click');
const accountPrefs = async (f, actor = 'owner') => (await (await f.call(actor, 'GET', '/api/me')).json()).account.prefs;
const mock = loadCompactHistoryMock();
const titleOf = id => mock.sermons.find(s => sid(s.id) === id)?.title;

/** Rows as the page sees them, from the API, for an independent check of what was drawn. */
const pagedGet = get => ({ get: async path => (await get(path)).json() });
const allSermons = get => listAll(pagedGet(get), `/api/workspaces/${COMPACT_HISTORY_WORKSPACE}/sermons?archived=include`, 'sermons', 100);
async function apiRows(f, placeId, archived = false) {
  const get = path => f.call('owner', 'GET', path);
  const sermons = await allSermons(get);
  const events = await listAll(pagedGet(get), `/api/workspaces/${COMPACT_HISTORY_WORKSPACE}/events?include_archived=true`, 'events', 1000);
  const live = archived ? sermons : sermons.filter(s => !s.archived_at);
  const ids = new Set(live.map(s => s.id));
  return sermonsForLocation(placeId, live, events.filter(e => ids.has(e.sermon_id)));
}

// ---------------------------------------------------------------- the sort rules

const row = (id, title, count, last = null) => ({ sermon: { id, title }, countHere: count, lastHere: last ? { date: last, precision: 'exact' } : null });

test('each of the six sorts keeps its tie rules, and undated sermons end both date orders (unknown date, then never preached)', () => {
  const rows = [
    row('a', 'Beta', 2, '2026-01-04'), row('b', 'alpha', 2, '2026-01-04'), row('c', 'Gamma', 3, '2025-05-01'),
    row('d', 'Delta', 1, null), row('e', 'Epsilon', 0, null), row('f', 'Alpha', 1, '2026-03-01'), row('g', 'Zeta', 1, null)
  ];
  const ids = sort => sortHistoryRows(rows, sort).map(r => r.sermon.id);
  // Date orders: then title A–Z (case-insensitive); unknown-date (d, g) before never preached (e), in both directions.
  assert.deepEqual(ids('date-desc'), ['f', 'b', 'a', 'c', 'd', 'g', 'e']);
  assert.deepEqual(ids('date-asc'), ['c', 'b', 'a', 'f', 'd', 'g', 'e']);
  // Count orders: then newest date, then title A–Z.
  assert.deepEqual(ids('count-desc'), ['c', 'b', 'a', 'f', 'd', 'g', 'e']);
  assert.deepEqual(ids('count-asc'), ['e', 'f', 'd', 'g', 'b', 'a', 'c']);
  // Title orders: the same title (Alpha, alpha) puts the newest date first, in both directions.
  assert.deepEqual(ids('title-asc'), ['f', 'b', 'a', 'd', 'e', 'c', 'g']);
  assert.deepEqual(ids('title-desc'), ['g', 'c', 'e', 'd', 'a', 'f', 'b']);
  assert.deepEqual(ids('nonsense'), ids('date-desc'), 'an unknown sort falls back to newest first');
  assert.notEqual(sortHistoryRows(rows), rows, 'the input list is not reordered in place');
});

test('"Date" is the latest usable date at this location: month, year and Needs review count, an unknown date does not', () => {
  const sermons = ['s1', 's2', 's3', 's4', 's5'].map(id => ({ id, title: id }));
  const ev = (sermon, date, precision, place = 'p') => ({ id: sermon + date + precision, sermon_id: sermon, place_id: place, preached_on: date, date_precision: precision });
  const events = [
    ev('s1', '2026-11-01', 'month'), ev('s1', '2019-01-01', 'year'),
    ev('s2', '2026-11-15', 'needs_review'), ev('s2', '2026-12-01', 'exact', 'elsewhere'),
    ev('s3', null, 'unknown'), ev('s3', '2020-01-01', 'year'),
    ev('s4', null, 'unknown'),
    ev('s5', '2026-11-01', 'exact')
  ];
  const rows = sermonsForLocation('p', sermons, events);
  const by = id => rows.find(r => r.sermon.id === id);
  assert.deepEqual(by('s1').lastHere, { date: '2026-11-01', precision: 'month' });
  assert.deepEqual(by('s2').lastHere, { date: '2026-11-15', precision: 'needs_review' }, 'a date at another location is not this one');
  assert.equal(by('s2').countHere, 1, 'times preached counts this location only');
  assert.deepEqual(by('s3').lastHere, { date: '2020-01-01', precision: 'year' }, 'an unknown date is skipped for the latest');
  assert.equal(by('s4').lastHere, null);
  assert.deepEqual(sortHistoryRows(rows, 'date-desc').map(r => r.sermon.id), ['s2', 's1', 's5', 's3', 's4']);
  assert.deepEqual(sortHistoryRows(rows, 'date-asc').map(r => r.sermon.id), ['s3', 's1', 's5', 's2', 's4']);
});

// ---------------------------------------------------------------- the rendered page

test('every sort orders the whole filtered list as drawn, in Quick rows, Table and Covers, from the place data', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows` });
    const rows = await apiRows(f, RIVER);
    assert.equal(rows.length, 213);
    assert.equal(rowIds(dom).length, 213, 'all 213 sermons are drawn, not a first page');
    for (const sort of HISTORY_SORT_KEYS) {
      chooseSort(dom, sort);
      assert.deepEqual(rowIds(dom), sortHistoryRows(rows, sort).map(r => r.sermon.id), sort);
    }
    // Check the drawn order against the rules directly, not only against the helper.
    chooseSort(dom, 'count-desc');
    const counts = rowIds(dom).map(id => rows.find(r => r.sermon.id === id).countHere);
    assert.ok(counts.every((n, i) => i === 0 || counts[i - 1] >= n), 'most preached first');
    assert.equal(titleOf(rowIds(dom)[0]), 'The Shepherd Who Stays');
    assert.match(textOf(toggle(dom, rowIds(dom)[0])), /^14×/);
    chooseSort(dom, 'date-asc');
    assert.equal(titleOf(rowIds(dom).at(-1)), 'When the Room Goes Quiet', 'the unknown date ends oldest first');
    const last = one(page(dom), e => e.getAttribute('data-sermon') === rowIds(dom).at(-1));
    assert.match(textOf(last), /Date unknown/);
    for (const view of ['table', 'covers']) {
      viewSwitch(dom, view);
      assert.deepEqual(rowIds(dom), sortHistoryRows(rows, 'date-asc').map(r => r.sermon.id), view + ' shares the sort');
    }
    // Searching filters first, then the same sort applies to what is left.
    const search = one(dom.root, e => e.getAttribute('id') === 'history-search');
    search.value = 'grace';
    search.dispatch('input', { target: search });
    const count = one(dom.root, e => e.getAttribute('id') === 'history-result-count');
    assert.equal(textOf(count), '11 of 213 sermons');
    assert.equal(count.hasAttribute('data-idle'), false, 'the count shows while searching');
    assert.deepEqual(rowIds(dom), sortHistoryRows(rows.filter(r => /grace/i.test(r.sermon.title + ' ' + (r.sermon.series_name || '') + ' ' + r.sermon.scripture_references.join(' '))), 'date-asc').map(r => r.sermon.id));
    search.value = '';
    search.dispatch('input', { target: search });
    assert.equal(textOf(count), '213 sermons');
    assert.equal(count.hasAttribute('data-idle'), true);
  } finally { f.db.close(); }
});

test('the count pill opens the dates in place: newest first, six then "Show N more dates", the PDF line, focus kept', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows` });
    const shepherd = sid('s0003');
    const pill = toggle(dom, shepherd);
    assert.equal(pill.getAttribute('aria-label'), 'Preached 14 times here. Show dates and versions for The Shepherd Who Stays');
    assert.equal(pill.getAttribute('aria-expanded'), 'false');
    assert.ok(pill.hasAttribute('data-many'), 'a count of 2 or more is tinted');
    pill.dispatch('click');
    const open = toggle(dom, shepherd);
    assert.equal(open.getAttribute('aria-expanded'), 'true');
    assert.equal(open.getAttribute('aria-label'), pill.getAttribute('aria-label'), 'the name does not change when open');
    assert.equal(dom.document.activeElement, open, 'focus stays on the pill');
    const history = () => one(page(dom), e => e.getAttribute('data-history') === shepherd);
    const dates = () => all(history(), e => e.hasClass('occasion')).map(o => textOf(o));
    assert.equal(dates().length, 6);
    assert.deepEqual(dates().slice(0, 2), ['Nov 22, 2026Original manuscript', 'May 10, 2026Anniversary edition']);
    assert.equal(dates()[4], 'Nov 24, 2024', 'an occasion with no version is blank');
    const more = one(history(), e => e.getAttribute('data-action') === 'more-dates');
    assert.equal(textOf(more), 'Show 8 more dates');
    assert.equal(all(history(), e => e.hasClass('ch-notes-note')).length, 0, 'the PDF line ends the full list only');
    more.dispatch('click');
    assert.equal(dates().length, 14);
    assert.equal(textOf(one(history(), e => e.hasClass('ch-notes-note'))), "A PDF of this sermon's notes is stored. It is not necessarily the version used on each date.");
    // Precision wording, and a single preaching keeps a plain pill that still opens.
    const seeds = sid('s0004');
    toggle(dom, seeds).dispatch('click');
    assert.deepEqual(all(one(page(dom), e => e.getAttribute('data-history') === seeds), e => e.hasClass('date-entry')).map(textOf), ['November 2026 (month only)', '2019 (year only)']);
    const well = sid('s0005');
    toggle(dom, well).dispatch('click');
    assert.match(textOf(one(page(dom), e => e.getAttribute('data-history') === well)), /Needs review/);
    const once = sid('s0002');
    assert.equal(textOf(toggle(dom, once)).trim(), '1× here');
    assert.equal(toggle(dom, once).hasAttribute('data-many'), false, '1× is plain');
    // Closing forgets "show all".
    toggle(dom, shepherd).dispatch('click');
    toggle(dom, shepherd).dispatch('click');
    assert.equal(dates().length, 6);
    // A sermon never preached here (No location) has no pill and says so.
    dom.go('#/library/places/none');
    const outline = one(page(dom), e => e.getAttribute('data-sermon') === sid('s0219'));
    assert.equal(all(outline, e => e.hasAttribute('data-toggle')).length, 0);
    assert.match(textOf(outline), /No preaching date yet/);
  } finally { f.db.close(); }
});

test('Table: the latest occasion with "+N earlier", heading sort buttons in step with the select, blank empty cells', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=table` });
    const heads = all(page(dom), e => e.tag === 'th' && e.getAttribute('scope') === 'col');
    assert.deepEqual(heads.map(textOf), ['Sermon', 'Scripture', 'Latest date and version', 'Times here', 'Sermon notes', 'Actions']);
    const th = key => one(page(dom), e => e.tag === 'th' && all(e, b => b.getAttribute('data-th-sort') === key).length === 1);
    const press = key => one(th(key), e => e.getAttribute('data-th-sort') === key).dispatch('click');
    assert.equal(th('date').getAttribute('aria-sort'), 'descending');
    assert.equal(th('title').getAttribute('aria-sort'), null);
    press('title');
    assert.equal(sortSelect(dom).value, 'title-asc');
    assert.equal(th('title').getAttribute('aria-sort'), 'ascending');
    assert.equal(th('date').getAttribute('aria-sort'), null);
    assert.equal(titleOf(rowIds(dom)[0]), 'A Borrowed Tomb');
    press('title');
    assert.equal(sortSelect(dom).value, 'title-desc', 'pressing the active heading reverses it');
    assert.equal(th('title').getAttribute('aria-sort'), 'descending');
    press('count');
    assert.equal(sortSelect(dom).value, 'count-desc');
    assert.equal(th('count').getAttribute('aria-sort'), 'descending');
    const rows = await apiRows(f, RIVER);
    assert.deepEqual(rowIds(dom), sortHistoryRows(rows, 'count-desc').map(r => r.sermon.id), 'the heading reorders the rows');
    await settle();
    assert.equal((await accountPrefs(f)).historySort, 'count-desc', 'a heading press is saved like the select');
    press('count');
    assert.equal(sortSelect(dom).value, 'count-asc');
    assert.equal(th('count').getAttribute('aria-sort'), 'ascending');
    assert.deepEqual(rowIds(dom), sortHistoryRows(rows, 'count-asc').map(r => r.sermon.id));
    press('date');
    assert.equal(sortSelect(dom).value, 'date-desc', 'a new heading starts at its first order');
    press('date');
    assert.equal(sortSelect(dom).value, 'date-asc');
    assert.equal(th('date').getAttribute('aria-sort'), 'ascending');
    // Grace Enough for Today: the latest date, "+2 earlier", then the rest inside the cell.
    chooseSort(dom, 'date-desc');
    const grace = () => one(page(dom), e => e.tag === 'tr' && e.getAttribute('data-sermon') === sid('s0001'));
    const earlier = one(grace(), e => e.hasClass('ch-earlier'));
    assert.equal(textOf(earlier), '+2 earlier');
    earlier.dispatch('click');
    assert.equal(textOf(one(grace(), e => e.hasClass('ch-earlier'))), 'Hide earlier');
    assert.equal(all(grace(), e => e.hasClass('occasion')).length, 3);
    const wedding = one(page(dom), e => e.tag === 'tr' && e.getAttribute('data-sermon') === sid('s0008'));
    assert.equal(textOf(one(wedding, e => e.getAttribute('data-label') === 'Scripture')), '', 'no Scripture is blank, not a dash');
    assert.equal(textOf(one(wedding, e => e.getAttribute('data-label') === 'Sermon notes')), '');
    assert.doesNotMatch(textOf(page(dom)), /—|No version/);
  } finally { f.db.close(); }
});

test('the sort is saved like the view: account and browser, across views, places, reload and another browser, and Reset views', async () => {
  const f = await fixture();
  try {
    const storage = memoryStorage();
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows`, storage });
    chooseSort(dom, 'count-asc');
    await settle();
    assert.equal((await accountPrefs(f)).historySort, 'count-asc');
    assert.equal(JSON.parse(storage.getItem(PREFS_KEY)).values.historySort, 'count-asc');
    assert.equal((await accountPrefs(f)).sort, undefined, "the Library's own sort is untouched");
    viewSwitch(dom, 'covers');
    assert.equal(sortSelect(dom).value, 'count-asc', 'kept across a view change');
    await settle();
    assert.equal((await accountPrefs(f)).historyView, 'covers', 'the view is saved on its own');
    dom.go(`#/library/places/${P.lakeside}`);
    assert.equal(sortSelect(dom).value, 'count-asc', 'kept across places');
    dom.go('#/library/rows');
    await settle();
    assert.equal((await accountPrefs(f)).locationView, 'rows');
    assert.equal((await accountPrefs(f)).historyView, 'covers', 'the Library view and the history view stay independent');
    // A reload in this browser, then another browser that only has the account.
    const again = await mountApp(f, { hash: `#/library/places/${RIVER}`, storage });
    assert.equal(sortSelect(again).value, 'count-asc');
    const elsewhere = await mountApp(f, { hash: `#/library/places/${RIVER}` });
    assert.equal(sortSelect(elsewhere).value, 'count-asc');
    assert.ok(page(elsewhere).hasClass('history-covers'));
    // Reset views puts it back to newest first.
    elsewhere.go('#/settings/layout');
    one(elsewhere.root, e => e.getAttribute('data-action') === 'reset-views').dispatch('click');
    await settle();
    assert.equal((await accountPrefs(f)).historySort, 'date-desc');
    elsewhere.go(`#/library/places/${RIVER}`);
    assert.equal(sortSelect(elsewhere).value, 'date-desc');
  } finally { f.db.close(); }
});

test('historySort accepts the six orders only, on the server and in the browser; a bad saved value reads as newest first', async () => {
  for (const key of HISTORY_SORT_KEYS) assert.deepEqual(parsePrefsPatch({ historySort: key }), { historySort: key });
  for (const bad of ['recent', 'title', 'date', 'DATE-DESC', '', 3, true]) assert.equal(parsePrefsPatch({ historySort: bad }), null, String(bad));
  assert.deepEqual(parsePrefsPatch({ historySort: null }), { historySort: null }, 'null clears it');
  const f = await fixture();
  try {
    assert.equal((await f.call('owner', 'PATCH', '/api/me', { prefs: { historySort: 'oldest' } })).status, 400);
    assert.equal((await f.call('owner', 'PATCH', '/api/me', { prefs: { sort: 'date-desc' } })).status, 400, "the Library's sort keeps its own list");
    assert.equal((await f.call('owner', 'PATCH', '/api/me', { prefs: { historySort: 'title-desc' } })).status, 200);
    const storage = memoryStorage();
    storage.setItem(PREFS_KEY, JSON.stringify({ account: PREVIEW_OWNER.id, values: { historySort: 'sideways' }, pending: ['historySort'] }));
    const prefs = createPrefs({ storage, api: { patch: async () => assert.fail('nothing valid to send') } });
    assert.equal(prefs.get('historySort'), undefined, 'a stored value outside the list is dropped');
    assert.deepEqual(prefs.pendingKeys(), []);
    await prefs.set({ historySort: 'sideways' });
    assert.equal(prefs.get('historySort'), undefined, 'set ignores a value outside the list');
    // An account value written before the list existed reads as the default.
    f.db.execute('UPDATE user_accounts SET view_prefs = ? WHERE id = ?', [JSON.stringify({ historySort: 'legacy' }), PREVIEW_OWNER.id]);
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows` });
    assert.equal(sortSelect(dom).value, 'date-desc');
  } finally { f.db.close(); }
});

test('a sort chosen offline stays pending and is sent on the next load; another account in the same browser does not inherit it', async () => {
  const f = await fixture();
  try {
    const storage = memoryStorage();
    let offline = true;
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows`, storage, offline: () => offline });
    chooseSort(dom, 'title-desc');
    await settle();
    assert.deepEqual(dom.prefs.pendingKeys().filter(k => k === 'historySort'), ['historySort']);
    assert.equal((await accountPrefs(f)).historySort, undefined);
    // Meanwhile another device saved a different sort to the account.
    assert.equal((await f.call('owner', 'PATCH', '/api/me', { prefs: { historySort: 'count-asc' } })).status, 200);
    offline = false;
    const reload = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows`, storage });
    assert.equal(sortSelect(reload).value, 'title-desc', 'the pending choice wins over the account until it is sent');
    await until(() => !reload.prefs.pendingKeys().includes('historySort'), 'the pending sort is sent');
    assert.equal((await accountPrefs(f)).historySort, 'title-desc');
    // The Viewer signs in on the same browser: the owner's choice is not theirs.
    const viewer = await mountApp(f, { actor: 'viewer', hash: `#/library/places/${RIVER}?view=rows`, storage });
    assert.equal(sortSelect(viewer).value, 'date-desc');
    assert.equal((await accountPrefs(f, 'viewer')).historySort, undefined);
  } finally { f.db.close(); }
});

test('back from a sermon keeps the search, sort, view, open rows and scroll; any other arrival starts at the top', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows` });
    chooseSort(dom, 'count-desc');
    const search = one(dom.root, e => e.getAttribute('id') === 'history-search');
    search.value = 'shepherd';
    search.dispatch('input', { target: search });
    toggle(dom, sid('s0003')).dispatch('click');
    one(page(dom), e => e.getAttribute('data-action') === 'more-dates').dispatch('click');
    const link = one(page(dom), e => e.hasClass('ch-row-link') && e.getAttribute('href').includes(sid('s0003')));
    assert.equal(link.getAttribute('href'), sermonHref(sid('s0003'), { loc: RIVER }), 'the row links to the sermon with ?loc=');
    dom.scroll.y = 640;
    dom.go(link.getAttribute('href'));
    await until(() => dom.root.querySelector('#sermon-title'), 'the sermon opens');
    const tops = dom.scroll.top;
    dom.scroll.y = 0;
    dom.go(`#/library/places/${RIVER}`);
    assert.deepEqual(dom.scroll.to, [640], 'the scroll position is restored');
    assert.equal(dom.scroll.top, tops, 'and not reset to the top');
    assert.equal(one(dom.root, e => e.getAttribute('id') === 'history-search').value, 'shepherd');
    assert.equal(sortSelect(dom).value, 'count-desc');
    assert.ok(page(dom).hasClass('history-rows'));
    assert.equal(toggle(dom, sid('s0003')).getAttribute('aria-expanded'), 'true');
    assert.equal(all(one(page(dom), e => e.getAttribute('data-history') === sid('s0003')), e => e.hasClass('occasion')).length, 14, '"show all" is kept too');
    // The way back is used once: a second sermon visit from the top restores nothing.
    // Coming from the Library is a fresh arrival.
    dom.scroll.y = 640;
    dom.go('#/library');
    dom.go(`#/library/places/${RIVER}`);
    assert.deepEqual(dom.scroll.to, [640], 'arriving from the Library does not restore');
    assert.equal(dom.scroll.top, tops + 2);
    // A sermon of this place reached another way (Library, then the sermon, then its place link) is not a way back.
    dom.scroll.y = 900;
    dom.go('#/library');
    dom.go(sermonHref(sid('s0003'), { loc: RIVER }));
    dom.go(`#/library/places/${RIVER}`);
    assert.deepEqual(dom.scroll.to, [640], 'no stale scroll from an earlier visit');
    // Leaving for a sermon and arriving at another place starts that place at the top.
    dom.scroll.y = 700;
    dom.go(sermonHref(sid('s0003'), { loc: RIVER }));
    dom.go(`#/library/places/${P.lakeside}`);
    assert.deepEqual(dom.scroll.to, [640], 'another place is not restored');
    // And the sermon must be the one that was opened from the page.
    dom.go(`#/library/places/${RIVER}`);
    dom.scroll.y = 800;
    dom.go(sermonHref(sid('s0003'), { loc: RIVER }));
    dom.go(sermonHref(sid('s0001'), { loc: RIVER }));
    dom.go(`#/library/places/${RIVER}`);
    assert.deepEqual(dom.scroll.to, [640], 'a different sermon of the place is not the way back');
  } finally { f.db.close(); }
});

test('phone: one sort button opens "Sort and filter"; the dot means archived; Clear all; Escape returns focus to the button', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows`, width: 'phone' });
    const button = () => one(dom.root, e => e.getAttribute('id') === 'history-sort-button');
    assert.equal(all(dom.root, e => e.getAttribute('id') === 'history-sort').length, 0, 'the select waits in the closed sheet');
    assert.equal(textOf(one(button(), e => e.hasClass('ch-sort-long'))), 'Newest');
    assert.equal(textOf(one(button(), e => e.hasClass('ch-sort-short'))), 'Newest');
    assert.match(textOf(button()), /^Sort and filter: Newest/, 'the accessible name holds the visible text');
    assert.ok(one(button(), e => e.hasClass('ch-sort-dot')).hasAttribute('hidden'));
    assert.equal(all(button(), e => e.hasClass('filters-count')).length, 0, 'no number badge');
    const head = one(page(dom), e => e.hasClass('ch-head'));
    assert.equal(all(head, e => e.hasAttribute('data-view-option')).length, 3, 'the view switch sits in the heading row');
    button().dispatch('click');
    const sheet = () => one(dom.document.body, e => e.tag === 'dialog' && e.open);
    assert.equal(textOf(one(sheet(), e => e.hasClass('sheet-title'))), 'Sort and filter');
    assert.equal(textOf(one(sheet(), e => e.hasClass('sheet-done'))), 'Show 213 sermons');
    chooseSort(dom, 'count-desc');
    assert.equal(textOf(one(button(), e => e.hasClass('ch-sort-long'))), 'Most preached');
    assert.equal(textOf(one(button(), e => e.hasClass('ch-sort-short'))), 'Most');
    const archived = one(sheet(), e => e.getAttribute('id') === 'include-archived');
    archived.checked = true;
    archived.dispatch('change', { target: archived });
    await until(() => textOf(one(dom.root, e => e.getAttribute('id') === 'history-result-count')) === '216 sermons', 'archived sermons are counted');
    await settle();
    assert.ok(sheet(), 'the sheet comes back after the redraw');
    assert.equal(textOf(one(sheet(), e => e.hasClass('sheet-done'))), 'Show 216 sermons');
    assert.equal(one(button(), e => e.hasClass('ch-sort-dot')).hasAttribute('hidden'), false, 'the dot shows archived is on');
    one(sheet(), e => e.getAttribute('data-action') === 'clear-sort').dispatch('click');
    await until(() => textOf(one(dom.root, e => e.getAttribute('id') === 'history-result-count')) === '213 sermons', 'Clear all hides archived again');
    await settle();
    assert.equal(sortSelect(dom).value, 'date-desc', 'Clear all returns to newest first');
    sheet().dispatch('keydown', { key: 'Escape' });
    assert.equal(all(dom.document.body, e => e.tag === 'dialog' && e.open).length, 0);
    assert.equal(dom.document.activeElement, button(), 'focus returns to the sort button');
  } finally { f.db.close(); delete globalThis.matchMedia; }
});

test('permissions and isolation: a Viewer gets no edit controls, another workspace\'s place is not found, a switch forgets open rows', async () => {
  const f = await fixture();
  try {
    const viewer = await mountApp(f, { actor: 'viewer', hash: `#/library/places/${P.longname}?view=covers` });
    assert.match(textOf(page(viewer)), /View-only access/);
    for (const action of ['edit-location', 'add-preaching', 'edit-sermon']) assert.equal(all(viewer.root, e => e.getAttribute('data-action') === action).length, 0, action);
    assert.equal(all(page(viewer), e => e.hasAttribute('data-toggle')).length, 3, 'the pill still opens dates for a Viewer');
    viewer.go('#/library/places/' + OTHER_PLACE);
    await until(() => /Location not found/.test(textOf(viewer.root)), 'a place of a workspace the Viewer is not in');
    assert.equal(all(viewer.root, e => e.getAttribute('data-view') === 'location-history').length, 0);
    assert.equal((await f.call('viewer', 'GET', `/api/workspaces/${OTHER_WS}/places/${OTHER_PLACE}`)).status, 404, 'the API does not say the place exists');
    assert.equal((await f.call('viewer', 'PATCH', '/api/me', { prefs: { historySort: 'title-asc' } })).status, 200, 'a Viewer may save their own sort');

    const owner = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows` });
    assert.equal(all(owner.root, e => e.getAttribute('data-action') === 'edit-location').length, 1);
    assert.equal(one(owner.root, e => e.getAttribute('data-action') === 'edit-location').getAttribute('aria-label'), 'Edit location');
    toggle(owner, sid('s0001')).dispatch('click');
    assert.equal(owner.app.state.historyOpen[RIVER].open.size, 1);
    owner.scroll.y = 500;
    // Switching workspace forgets open rows and scroll; returning shows them closed.
    one(owner.root, e => e.tag === 'button' && /Other Church/.test(textOf(e))).dispatch('click');
    await until(() => owner.app.state.workspaceId === OTHER_WS, 'switched workspace');
    assert.deepEqual(owner.app.state.historyOpen, {});
    assert.equal(owner.app.state.historyReturn, null, 'no way back survives the switch');
    // Back in the first workspace the row is closed and nothing scrolls back.
    [...all(owner.root, e => e.tag === 'button' && e.hasAttribute('aria-pressed') && /^Riverbend Church/.test(textOf(e))), ...all(owner.header, e => e.tag === 'button' && e.hasAttribute('aria-pressed') && /^Riverbend Church/.test(textOf(e)))][0].dispatch('click');
    await until(() => owner.app.state.workspaceId === COMPACT_HISTORY_WORKSPACE && owner.app.state.phase === 'ready' && owner.app.state.places.some(p => p.id === RIVER), 'switched back');
    owner.go(sermonHref(sid('s0001'), { loc: RIVER }));
    owner.go(`#/library/places/${RIVER}?view=rows`);
    await until(() => all(owner.root, e => e.getAttribute('data-view') === 'location-history').length === 1, 'the place page is drawn');
    assert.equal(toggle(owner, sid('s0001')).getAttribute('aria-expanded'), 'false');
    assert.deepEqual(owner.scroll.to, []);
  } finally { f.db.close(); }
});

test('the place address may name the view: ?view=rows opens and saves it, the switch keeps the address in step, other values are ignored', async () => {
  assert.deepEqual(parseRoute(`#/library/places/${RIVER}?view=rows`), { name: 'location', id: RIVER, view: 'rows' });
  assert.deepEqual(parseRoute(`#/library/places/${RIVER}?view=calendar`), { name: 'location', id: RIVER });
  assert.equal(hrefFor({ name: 'location', id: RIVER, view: 'table' }), `#/library/places/${RIVER}?view=table`);
  assert.equal(hrefFor({ name: 'location', id: RIVER, view: 'nope' }), `#/library/places/${RIVER}`);
  const f = await fixture();
  try {
    assert.equal((await f.call('owner', 'PATCH', '/api/me', { prefs: { historyView: 'covers' } })).status, 200);
    const plain = await mountApp(f, { hash: `#/library/places/${RIVER}` });
    assert.ok(page(plain).hasClass('history-covers'), 'without ?view the saved view opens');
    viewSwitch(plain, 'table');
    assert.equal(plain.hash(), `#/library/places/${RIVER}`, 'an address without ?view stays without it');
    const dom = await mountApp(f, { hash: `#/library/places/${RIVER}?view=rows` });
    assert.ok(page(dom).hasClass('history-rows'), '?view wins over the saved view');
    await settle();
    assert.equal((await accountPrefs(f)).historyView, 'rows');
    viewSwitch(dom, 'table');
    assert.equal(dom.hash(), `#/library/places/${RIVER}?view=table`);
    assert.ok(page(dom).hasClass('history-table'));
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------- the preview fixture

test('the compact-history preview fixture holds the prototype data and serves the 22 named scenarios', async () => {
  const f = await fixture();
  try {
    assert.equal((await allSermons(path => f.call('owner', 'GET', path))).length, mock.sermons.length);
    assert.equal((await apiRows(f, RIVER)).length, 213);
    assert.equal((await apiRows(f, RIVER, true)).length, 216);
    assert.equal((await apiRows(f, RIVER)).reduce((n, r) => n + r.countHere, 0), 320, 'the prototype\'s 320 preachings');
    assert.equal((await apiRows(f, P.longname)).length, 3);
    assert.equal((await apiRows(f, P.harborview)).length, 0);
    assert.deepEqual((await apiRows(f, 'none')).map(r => r.sermon.title).sort(), ['An Outline Not Yet Preached', 'For God So Loved the Stranger', 'Untitled Advent Draft']);
  } finally { f.db.close(); }
  assert.equal(Object.keys(HISTORY_SCENARIOS).length, 22);
  assert.deepEqual(Object.values(HISTORY_SCENARIOS).map(s => s.screen.slice(0, 2)), Array.from({ length: 22 }, (_, i) => String(i + 1).padStart(2, '0')));
  assert.equal(scenarioUrl('01-phone-quick-rows'), `/?preview=compact-history&preview_layout=a&preview_history=01-phone-quick-rows#/library/places/${RIVER}?view=rows`);
  const preview = await createPreviewServer({});
  try {
    await new Promise(resolve => preview.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${preview.server.address().port}`;
    let cookie = '';
    const get = async path => {
      const response = await fetch(base + path, { headers: cookie ? { cookie } : {} });
      const set = response.headers.getSetCookie().map(line => line.split(';')[0]).filter(pair => !pair.endsWith('='));
      if (set.length) cookie = [...new Map([...cookie.split('; ').filter(Boolean), ...set].map(p => [p.split('=')[0], p])).values()].join('; ');
      return response;
    };
    const html = await (await get('/?preview=compact-history&preview_layout=a&preview_history=03-phone-history-open')).text();
    assert.match(html, /<script src="\/__preview\/history-03-phone-history-open\.js"><\/script>/);
    const workspaces = (await (await get('/api/workspaces')).json()).workspaces;
    assert.deepEqual(workspaces.map(w => [w.id, w.role]), [[COMPACT_HISTORY_WORKSPACE, 'owner']]);
    assert.equal((await allSermons(get)).length, mock.sermons.length);
    const stub = await get('/__preview/history-03-phone-history-open.js');
    assert.equal(stub.status, 200);
    assert.equal(await stub.text(), scenarioStub('03-phone-history-open'));
    assert.match(scenarioStub('03-phone-history-open'), new RegExp(sid('s0001')));
    assert.equal((await get('/?preview_history=99-nope')).status, 400);
    await get('/?preview=compact-history-viewer&preview_layout=a');
    assert.equal((await (await get('/api/workspaces')).json()).workspaces[0].role, 'viewer');
    // A saved sort does not outlive the page load that made it.
    await get('/?preview=compact-history&preview_layout=a');
    const patch = await fetch(base + '/api/me', { method: 'PATCH', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ prefs: { historySort: 'title-asc' } }) });
    assert.equal(patch.status, 200);
    await get('/?preview=compact-history&preview_layout=a');
    assert.equal((await (await get('/api/me')).json()).account.prefs?.historySort, undefined);
  } finally { await new Promise(resolve => preview.server.close(resolve)); preview.db.close(); }
});
