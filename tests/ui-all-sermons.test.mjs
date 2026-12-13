// T3: All Sermons (#/all-sermons): a List with one row per sermon and a Timeline with one entry per preaching, tag chips
// that filter both, and the saved view, sort and grouping. The app runs under the small fake DOM against the real API
// handler and in-memory D1, so what the page shows is what GET /all-sermons and /all-sermons/timeline answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const { createApp } = await import(J('app.js'));
const { ApiError, createApi } = await import(J('api.js'));
const model = await import(J('all-sermons-model.js'));

/** The real Worker handler as `actor`; every request is recorded as "METHOD path". */
function realApi(f, actor, calls = []) {
  const fetchImpl = async (path, init) => {
    calls.push(init.method + ' ' + path);
    return handleRequest(new Request(origin + path, {
      method: init.method,
      headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) },
      body: init.body
    }), f.env);
  };
  return createApi({ fetchImpl });
}

async function mountApp(f, actor, { hash = '#/all-sermons', api, calls = [], layout = 'original' } = {}) {
  api ||= realApi(f, actor, calls);
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), toast: document.make('div'), pushed: [], calls };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: document.make('div'), toastRoot: dom.toast,
    getHash: () => current,
    setHash: next => { dom.pushed.push(next); current = next; app.render(); },
    replaceHash: next => { current = next; app.render(); }, redirect: next => { current = next; app.render(); },
    today: () => '2026-11-13', navigate() {}, initialLayout: layout
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  await app.idle();
  return dom;
}

async function until(check, message) {
  for (let i = 0; i < 300; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
async function withFixture(run) {
  const f = await fixture();
  try { await run(f); await settle(); } finally { f.db.close(); delete globalThis.document; }
}

// ---------------------------------------------------------------- data
const uuid = (kind, n) => `${kind}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const S = n => (n === 1 ? ids.sermon1 : uuid('c9', n));
const T = n => uuid('a9', n);
const NAMES = { 1: 'Alpha Hope Sermon', 2: 'Beta Grace', 3: 'Gamma Trust', 4: 'Delta Mercy', 5: 'Old Grace Retired' };
let eventSeq = 100;
const preach = (f, n, on, precision = on ? 'exact' : 'unknown') => f.db.execute(
  'INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?)',
  [uuid('f9', ++eventSeq), ids.w1, S(n), ids.place1, on, precision]);
const tagOn = (f, sermon, tag, status = 'manual', position = 0) => f.db.execute(
  'INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,?,?)', [ids.w1, S(sermon), T(tag), status, position]);

/**
 * Alpha Hope (fixture: John 3:16, preached 2025-03-09), Beta Grace (Romans 5:20, 2024-01-07 and 2025-06-01), Gamma Trust (Psalm 23,
 * 2026-02-01 and a year-only 2022), Delta Mercy (no Scripture, one undated preaching) and an archived Old Grace Retired (2023-05-07).
 * Tags: grace on Alpha, Beta and Old Grace, trust on Alpha and Gamma, mercy on Delta, retired on Old Grace, and a hidden "secret" on Beta.
 */
function seed(f) {
  const created = { 1: '2026-01-02', 2: '2026-01-03', 3: '2026-01-01', 4: '2026-01-04', 5: '2026-01-05' };
  for (const n of [2, 3, 4, 5]) {
    f.db.execute('INSERT INTO sermons(id,workspace_id,title,archived_at) VALUES (?,?,?,?)', [S(n), ids.w1, NAMES[n], n === 5 ? '2026-06-01 00:00:00' : null]);
  }
  for (const [n, created_at] of Object.entries(created)) f.db.execute('UPDATE sermons SET created_at = ? WHERE id = ?', [created_at + ' 00:00:00', S(Number(n))]);
  [[2, 'Romans 5:20'], [3, 'Psalm 23'], [5, 'Genesis 26:18']].forEach(([n, text]) => f.db.execute(
    'INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, S(n), text]));
  preach(f, 2, '2024-01-07'); preach(f, 2, '2025-06-01');
  preach(f, 3, '2026-02-01'); preach(f, 3, '2022-01-01', 'year');
  preach(f, 4, null);
  preach(f, 5, '2023-05-07');
  [[1, 'grace'], [2, 'trust'], [3, 'mercy'], [4, 'secret'], [5, 'retired']].forEach(([n, name]) => f.db.execute(
    'INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,?,?)', [T(n), ids.w1, name, name]));
  tagOn(f, 1, 1, 'manual', 0); tagOn(f, 1, 2, 'accepted', 1);
  tagOn(f, 2, 1, 'manual', 0); tagOn(f, 2, 4, 'hidden', 1);
  tagOn(f, 3, 2, 'manual', 0);
  tagOn(f, 4, 3, 'manual', 0);
  tagOn(f, 5, 1, 'manual', 0); tagOn(f, 5, 5, 'manual', 1);
}
const TITLES = n => n.map(i => NAMES[i]);

// ---------------------------------------------------------------- reading the page
const rows = dom => all(dom.root, e => e.hasAttribute('data-sermon-row'));
const rowTitles = dom => rows(dom).map(row => textOf(one(row, e => e.hasClass('row-title-link'))).trim());
const entries = dom => all(dom.root, e => e.hasClass('timeline-entry'));
/** Text with a space between elements, so "Beta Grace" and "Romans 5:20" stay apart (textOf joins them without one). */
const spaced = node => (node.nodeType === 3 ? node.text : (node.children || []).map(spaced).join(' '));
const flat = node => spaced(node).replace(/\s+/g, ' ').trim();
const entryText = flat;
const headings = dom => all(dom.root, e => e.hasClass('timeline-heading')).map(e => textOf(e).trim());
const summary = dom => textOf(one(dom.root, e => e.getAttribute('id') === 'all-sermons-summary')).trim();
const activeTags = dom => all(dom.root, e => e.hasAttribute('data-active-tag')).map(e => e.getAttribute('data-active-tag'));
const chipsNamed = (dom, name) => all(dom.root, e => e.getAttribute('data-tag-chip') === name);
const byAttr = (dom, attr, value) => one(dom.root, e => e.getAttribute(attr) === value, `missing [${attr}=${value}]`);
const view = dom => one(dom.root, e => e.hasAttribute('data-mode')).getAttribute('data-mode');
const pressedGrouping = dom => all(dom.root, e => e.hasAttribute('data-compact-grouping') && e.getAttribute('aria-pressed') === 'true').map(e => e.getAttribute('data-compact-grouping'));
const ready = (dom, count) => until(() => (view(dom) === 'list' ? rows(dom).length : entries(dom).length) === count && !all(dom.root, e => e.hasClass('state-loading')).length, `${count} rows or entries`);
const lastCall = (dom, part) => [...dom.calls].reverse().find(call => call.includes(part));
const account = async (f, actor) => (await f.call('GET', '/api/me', actor)).json.account;
const chooseSort = async (dom, value) => byAttr(dom, 'data-compact-sort', value).dispatch('click');
const appliedSort = dom => all(dom.root, e => e.hasAttribute('data-compact-sort') && e.getAttribute('aria-pressed') === 'true').map(e => e.getAttribute('data-compact-sort')).join();
const clickTimeline = async dom => { byAttr(dom, 'data-all-view', 'timeline').dispatch('click'); await until(() => view(dom) === 'timeline', 'timeline mode'); };

// ---------------------------------------------------------------- the list

test('the list is one row per sermon with title, scripture, times preached, locations, tags and last preached', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  assert.equal(textOf(one(dom.root, e => e.tag === 'h1')).trim(), 'All Sermons');
  assert.equal(summary(dom), '4 sermons · 6 preachings');
  assert.deepEqual(rowTitles(dom), TITLES([3, 2, 1, 4]), 'last preached, newest first, a sermon with no dated preaching last');
  const beta = rows(dom)[1];
  assert.equal(flat(beta), 'Beta Grace Romans 5:20 2× 2 times Harbor Chapel grace Jun 1, 2025');
  assert.deepEqual(all(beta, e => e.hasAttribute('data-tag-chip')).map(e => e.getAttribute('data-tag-chip')), ['grace'], 'the hidden tag never shows');
  const delta = rows(dom)[3];
  assert.match(textOf(delta), /Date unknown/, 'one preaching, no usable date: not "No preachings yet"');
  assert.doesNotMatch(textOf(delta), /No preachings yet/);
  assert.equal(all(rows(dom)[2], e => e.hasAttribute('data-tag-chip')).length, 2, 'an accepted tag shows beside a manual one');
  assert.ok(!all(dom.root, e => e.hasClass('pill-warn')).length, 'no archived pill while archived sermons are left out');
}));

test('sort: each column and the Sort control order the rows, a second choice reverses, missing values stay last', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  const header = key => byAttr(dom, 'data-sort', key);
  const order = async (key, action, expected, message) => {
    action();
    await until(() => lastCall(dom, 'all-sermons?')?.includes(`sort=${key}`) && rowTitles(dom).join() === TITLES(expected).join(), message);
  };
  await order('title', () => header('title').dispatch('click'), [1, 2, 4, 3], 'Title A to Z');
  assert.match(lastCall(dom, 'all-sermons?'), /sort=title&dir=asc/);
  assert.equal(one(dom.root, e => e.tag === 'th' && e.getAttribute('aria-sort') === 'ascending').getAttribute('aria-sort'), 'ascending');
  await order('title', () => header('title').dispatch('click'), [3, 4, 2, 1], 'the same column again reverses');
  assert.match(lastCall(dom, 'all-sermons?'), /sort=title&dir=desc/);
  await order('scripture', () => chooseSort(dom, 'scripture'), [1, 3, 2, 4], 'Scripture: John, Psalm, Romans, none last');
  await order('scripture', () => byAttr(dom, 'data-compact-direction', '').dispatch('click'), [2, 3, 1, 4], 'the direction button reverses, and a sermon with no Scripture is still last');
  await order('times_preached', () => header('times_preached').dispatch('click'), [2, 3, 1, 4], 'most preached first, ties by title');
  await order('times_preached', () => header('times_preached').dispatch('click'), [1, 4, 2, 3], 'fewest first');
  await order('created', () => chooseSort(dom, 'created'), [4, 2, 1, 3], 'Date added, newest first');
  await order('last_preached', () => header('last_preached').dispatch('click'), [3, 2, 1, 4], 'a new column starts in its own direction');
  await order('last_preached', () => header('last_preached').dispatch('click'), [1, 2, 3, 4], 'oldest first puts the undated sermon last too');
  assert.equal(appliedSort(dom), 'last_preached');
  assert.equal((await account(f, 'owner')).prefs.allSermonsSort, 'last_preached:asc', 'the sort is saved to the account');
  // The controls show what is applied, after a header click and after the Sort select (they are rebuilt on every change).
  await order('title', () => header('title').dispatch('click'), [1, 2, 4, 3], 'Title again');
  assert.equal(appliedSort(dom), 'title', 'the popover follows a header click');
  assert.match(byAttr(dom, 'data-compact-direction', '').getAttribute('aria-label'), /^Sorted title, ascending\./);
  await order('title', () => header('title').dispatch('click'), [3, 4, 2, 1], 'Title reversed');
  assert.match(byAttr(dom, 'data-compact-direction', '').getAttribute('aria-label'), /^Sorted title, descending\./, 'the button names the direction that is applied');
  assert.equal(one(dom.root, e => e.tag === 'th' && e.hasAttribute('aria-sort')).getAttribute('aria-sort'), 'descending');
  await order('scripture', () => chooseSort(dom, 'scripture'), [1, 3, 2, 4], 'Scripture from the popover');
  assert.equal(appliedSort(dom), 'scripture', 'the popover shows the choice after it re-renders');
}));

test('the phone Sort and filter popover sorts, reverses, groups and includes archived through the same state as the desktop controls, and stays open', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  const compactSort = key => byAttr(dom, 'data-compact-sort', key);
  const details = () => one(dom.root, e => e.hasClass('all-compact-filter'));
  const open = () => { details().setAttribute('open', ''); details().dispatch('toggle'); };
  open();
  assert.equal(compactSort('last_preached').getAttribute('aria-pressed'), 'true', 'the popover shows the applied sort');
  compactSort('title').dispatch('click');
  await until(() => lastCall(dom, 'all-sermons?')?.includes('sort=title') && rowTitles(dom).join() === TITLES([1, 2, 4, 3]).join(), 'Title A to Z from the popover');
  assert.ok(details().hasAttribute('open'), 'the popover stays open after a choice, so several can be made in a row');
  assert.equal(compactSort('title').getAttribute('aria-pressed'), 'true');
  assert.match(byAttr(dom, 'data-compact-direction', '').getAttribute('aria-label'), /^Sorted title, ascending\. Reverse the order/);
  byAttr(dom, 'data-compact-direction', '').dispatch('click');
  await until(() => rowTitles(dom).join() === TITLES([3, 4, 2, 1]).join(), 'the direction button reverses');
  assert.match(lastCall(dom, 'all-sermons?'), /sort=title&dir=desc/);
  byAttr(dom, 'data-compact-direction', '').dispatch('click');
  await until(() => rowTitles(dom).join() === TITLES([1, 2, 4, 3]).join(), 'the direction button reverses back');
  compactSort('title').dispatch('click');
  await until(() => rowTitles(dom).join() === TITLES([3, 4, 2, 1]).join(), 'choosing the applied sort again flips it, as a column header does');
  compactSort('title').dispatch('click');
  await until(() => rowTitles(dom).join() === TITLES([1, 2, 4, 3]).join(), 'and flips it back');
  const archived = byAttr(dom, 'id', 'include-archived');
  archived.checked = true;
  archived.dispatch('change');
  await ready(dom, 5);
  assert.match(lastCall(dom, 'all-sermons?'), /archived=include/);
  assert.ok(byAttr(dom, 'id', 'include-archived').hasAttribute('checked'), 'the switch shows the applied state');
  assert.ok(details().hasAttribute('open'));
  details().dispatch('keydown', { key: 'Escape' });
  assert.ok(!details().hasAttribute('open'), 'Escape closes the popover');
  open();
  await clickTimeline(dom);
  assert.equal(all(dom.root, e => e.hasAttribute('data-compact-direction')).length, 0, 'the timeline has no direction to reverse');
  byAttr(dom, 'data-compact-grouping', 'month').dispatch('click');
  await until(() => all(dom.root, e => e.hasAttribute('data-grouping-note')).some(note => /^Grouped by month\./.test(textOf(note))), 'the popover groups by month');
  assert.deepEqual(pressedGrouping(dom), ['month']);
  assert.equal(byAttr(dom, 'data-compact-grouping', 'month').getAttribute('aria-pressed'), 'true');
}));

test('a saved sort and view come back on the next load', () => withFixture(async f => {
  seed(f);
  const first = await mountApp(f, 'owner');
  await ready(first, 4);
  byAttr(first, 'data-sort', 'title').dispatch('click');
  await until(() => rowTitles(first)[0] === 'Alpha Hope Sermon', 'sorted');
  await first.app.idle();
  const second = await mountApp(f, 'owner');
  await ready(second, 4);
  assert.deepEqual(rowTitles(second), TITLES([1, 2, 4, 3]));
  assert.match(lastCall(second, 'all-sermons?'), /sort=title&dir=asc/);
}));

test('a row opens its sermon; its tag button and title link keep their own action', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  const row = rows(dom)[1];
  row.dispatch('click', { target: one(row, e => e.hasAttribute('data-tag-chip')) });
  assert.deepEqual(dom.pushed, [], 'a click on a tag does not open the sermon');
  row.dispatch('click', { target: one(row, e => e.tag === 'td') });
  assert.deepEqual(dom.pushed, ['#/sermons/' + S(2) + '?from=all-sermons']);
  assert.equal(one(row, e => e.hasClass('row-title-link')).getAttribute('href'), '#/sermons/' + S(2) + '?from=all-sermons');
  // The sermon page the click opened reads its own tags (T4): let that finish before the document goes.
  await until(() => all(dom.root, e => e.getAttribute('data-view') === 'sermon-detail').length === 1, 'the sermon page');
  await dom.app.idle();
}));

// ---------------------------------------------------------------- tags

test('two tag chips combine, removing one widens the list, Clear tags empties the filter', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  assert.equal(chipsNamed(dom, 'secret').length, 0, 'a hidden tag is not offered as a chip');
  assert.match(textOf(one(dom.root, e => e.hasClass('tag-hint'))), /Choose a tag to filter/);

  chipsNamed(dom, 'grace')[0].dispatch('click');
  await ready(dom, 2);
  assert.deepEqual(rowTitles(dom), TITLES([2, 1]));
  assert.deepEqual(activeTags(dom), ['grace']);
  assert.ok(byAttr(dom, 'data-action', 'clear-tags').hasClass('btn-touch'), 'Clear tags is a 44px target');
  assert.equal(dom.document.activeElement.getAttribute('data-active-tag'), 'grace', 'focus moves to the new chip');
  assert.equal(summary(dom), '2 sermons with the tag grace');
  assert.match(lastCall(dom, 'all-sermons?'), new RegExp('tag_id=' + T(1)));
  assert.ok(chipsNamed(dom, 'grace').every(chip => chip.getAttribute('aria-pressed') === 'true'), 'the matching chips in the rows show as chosen');

  chipsNamed(dom, 'trust')[0].dispatch('click');
  await ready(dom, 1);
  assert.deepEqual(rowTitles(dom), TITLES([1]), 'a sermon must have all of the tags');
  assert.deepEqual(activeTags(dom), ['grace', 'trust']);
  assert.match(lastCall(dom, 'all-sermons?'), new RegExp('tag_id=' + T(1) + '&tag_id=' + T(2)));
  assert.equal(summary(dom), '1 sermon with all of the tags grace and trust');

  byAttr(dom, 'data-active-tag', 'grace').dispatch('click');
  await ready(dom, 2);
  assert.deepEqual(rowTitles(dom), TITLES([3, 1]));
  assert.deepEqual(activeTags(dom), ['trust']);
  assert.equal(dom.document.activeElement.getAttribute('id'), 'all-sermons-tags', 'removing a chip leaves focus on the tag area');

  byAttr(dom, 'data-action', 'clear-tags').dispatch('click');
  await ready(dom, 4);
  assert.deepEqual(activeTags(dom), []);
}));

test('a tag that no sermon in scope has: a message and a way back, never a blank list', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  const toggle = byAttr(dom, 'id', 'include-archived');
  toggle.checked = true;
  toggle.dispatch('change');
  await ready(dom, 5);
  chipsNamed(dom, 'retired')[0].dispatch('click');
  await ready(dom, 1);
  assert.deepEqual(rowTitles(dom), TITLES([5]));
  // The only sermon with this tag is archived: turning Include archived off leaves nothing to show.
  const off = byAttr(dom, 'id', 'include-archived');
  off.checked = false;
  off.dispatch('change');
  await until(() => all(dom.root, e => e.hasClass('state-empty')).length === 1, 'the empty message');
  assert.match(flat(one(dom.root, e => e.hasClass('state-empty'))), /No sermons have this tag/);
  assert.match(flat(one(dom.root, e => e.hasClass('state-empty'))), /Nothing is tagged retired\./);
  assert.deepEqual(activeTags(dom), ['retired'], 'the chip stays, so it can be taken off');
  all(dom.root, e => e.getAttribute('data-action') === 'clear-tags' && e.tag === 'button' && e.hasClass('btn-touch'))[0].dispatch('click');
  await ready(dom, 4);
  assert.deepEqual(activeTags(dom), []);
}));

test('only 20 tags can be combined', () => withFixture(async f => {
  seed(f);
  const base = realApi(f, 'owner');
  // One sermon with 21 tags, whatever is asked for: enough to press 21 chips. The list is read without the filter, so it never empties.
  const tags = Array.from({ length: 21 }, (_, i) => ({ id: uuid('b9', i + 1), name: 'tag' + (i + 1), status: 'manual' }));
  const api = { ...base, get: async path => {
    if (!path.includes('/all-sermons?')) return base.get(path);
    const data = await base.get(path.split('?')[0] + '?archived=exclude');
    return { ...data, sermons: [{ ...data.sermons[0], tags }] };
  } };
  const dom = await mountApp(f, 'owner', { api });
  await until(() => rows(dom).length === 1, 'one row');
  for (let i = 1; i <= 21; i++) {
    chipsNamed(dom, 'tag' + i)[0].dispatch('click');
    await until(() => rows(dom).length === 1, 'reloaded');
  }
  assert.equal(activeTags(dom).length, 20);
  assert.match(textOf(dom.toast), /Up to 20 tags can be combined/);
  assert.ok(!activeTags(dom).includes('tag21'));
}));

// ---------------------------------------------------------------- archived

test('archived sermons follow the Include archived switch, with and without a tag', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  assert.ok(!byAttr(dom, 'id', 'include-archived').hasAttribute('checked'), 'off on first load');
  const toggle = byAttr(dom, 'id', 'include-archived');
  toggle.checked = true;
  toggle.dispatch('change');
  await ready(dom, 5);
  assert.match(lastCall(dom, 'all-sermons?'), /archived=include/);
  assert.ok(byAttr(dom, 'id', 'include-archived').hasAttribute('checked'), 'the rebuilt switch shows on');
  // The same switch as the Library's: going there and back keeps it on and the Library lists the archived sermon too.
  dom.go('#/library');
  await until(() => all(dom.root, e => e.getAttribute('id') === 'include-archived').length === 1 && byAttr(dom, 'id', 'include-archived').hasAttribute('checked'), 'the Library shows the same switch on');
  dom.go('#/all-sermons');
  await ready(dom, 5);
  assert.ok(byAttr(dom, 'id', 'include-archived').hasAttribute('checked'));
  assert.deepEqual(rowTitles(dom), TITLES([3, 2, 1, 5, 4]));
  assert.equal(all(dom.root, e => e.hasClass('pill-warn')).length, 1, 'the archived sermon is marked');
  assert.equal(summary(dom), '5 sermons · 6 preachings'.replace('6', '7'));
  chipsNamed(dom, 'grace')[0].dispatch('click');
  await ready(dom, 3);
  assert.deepEqual(rowTitles(dom), TITLES([2, 1, 5]));
  const off = byAttr(dom, 'id', 'include-archived');
  off.checked = false;
  off.dispatch('change');
  await ready(dom, 2);
  assert.deepEqual(rowTitles(dom), TITLES([2, 1]), 'the tag stays, the archived sermon goes');
  assert.match(lastCall(dom, 'all-sermons?'), /archived=exclude/);
}));

// ---------------------------------------------------------------- the timeline

test('repeat preaching labels use English ordinal endings including teens', () => {
  for (const [number, suffix] of [[2, 'nd'], [3, 'rd'], [5, 'th'], [11, 'th'], [12, 'th'], [13, 'th'], [21, 'st'], [22, 'nd'], [23, 'rd'], [111, 'th']]) {
    assert.equal(model.preachedAgainText({ repreach: true, preaching_number: number }), `${number}${suffix} time preached`);
  }
  assert.equal(model.preachedAgainText({ repreach: false, preaching_number: 1 }), null);
  for (const bad of [undefined, null, 0, 'x']) assert.equal(model.preachedAgainText({ repreach: true, preaching_number: bad }), null, `no ordinal for ${bad}`);
});

test('the timeline has one entry per preaching, newest first, grouped by the default grouping, with repeat ordinals', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  await clickTimeline(dom);
  await ready(dom, 6);
  assert.equal(summary(dom), '6 preachings, newest first');
  assert.deepEqual(headings(dom), ['2026', '2025', '2024', '2022', 'Date unknown']);
  const text = entries(dom).map(entryText);
  assert.match(text[0], /^Feb 1, 2026 · Harbor Chapel Gamma Trust Psalm 23 · 2nd time preached trust$/);
  assert.match(text[1], /^Jun 1, 2025 · Harbor Chapel Beta Grace Romans 5:20 · 2nd time preached grace$/);
  assert.match(text[2], /^Mar 9, 2025 · Harbor Chapel Alpha Hope Sermon John 3:16 · Original Alpha grace trust$/);
  assert.doesNotMatch(text[2], /time preached/, 'the first preaching is not marked');
  assert.match(text[3], /^Jan 7, 2024 · Harbor Chapel Beta Grace Romans 5:20 grace$/);
  assert.match(text[4], /^2022 · Harbor Chapel Gamma Trust Psalm 23 trust$/, 'a year-only date shows the year');
  assert.match(text[5], /^Date unknown · Harbor Chapel Delta Mercy mercy$/, 'an undated preaching comes last');
  assert.match(lastCall(dom, 'timeline'), /dir=desc&grouping=default&archived=exclude/);
  entries(dom)[1].dispatch('click', { target: one(entries(dom)[1], e => e.tag === 'p') });
  assert.deepEqual(dom.pushed, ['#/sermons/' + S(2) + '?from=all-sermons'], 'a card opens its sermon with its history across every place');
}));

test('the timeline honours the tag filter without renumbering, and archived follows the switch', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  await clickTimeline(dom);
  await ready(dom, 6);
  chipsNamed(dom, 'grace')[0].dispatch('click');
  await ready(dom, 3);
  assert.equal(summary(dom), '3 preachings of sermons with the tag grace, newest first');
  assert.match(entryText(entries(dom)[0]), /Beta Grace .*2nd time preached/, 'filtering does not renumber');
  assert.match(lastCall(dom, 'timeline'), new RegExp('tag_id=' + T(1)));
  const toggle = byAttr(dom, 'id', 'include-archived');
  toggle.checked = true;
  toggle.dispatch('change');
  await ready(dom, 4);
  assert.match(entryText(entries(dom)[3]), /Old Grace Retired/, 'the archived sermon is last, 2023');
  assert.match(entryText(entries(dom)[3]), /Archived/);
  chipsNamed(dom, 'trust')[0].dispatch('click');
  await ready(dom, 1);
  assert.match(entryText(entries(dom)[0]), /Alpha Hope Sermon/);
}));

test('a date known only to the year or month gets its own heading under a finer grouping', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  await clickTimeline(dom);
  await ready(dom, 6);
  byAttr(dom, 'data-compact-grouping', 'month').dispatch('click');
  await until(() => headings(dom).includes('February 2026'), 'month headings');
  assert.deepEqual(headings(dom), ['February 2026', 'June 2025', 'March 2025', 'January 2024', 'Dated to the year only', 'Date unknown']);
  byAttr(dom, 'data-compact-grouping', 'week').dispatch('click');
  await until(() => headings(dom).includes('Week 5, 2026'), 'week headings');
  assert.deepEqual(headings(dom).slice(0, 4), ['Week 5, 2026', 'Week 22, 2025', 'Week 10, 2025', 'Week 1, 2024']);
}));

test('model: a sermon with preachings but no usable date is not "No preachings yet", and the grouping note says whose choice it is', () => {
  assert.equal(model.lastPreachedText({ times_preached: 1, last_preached_on: null, last_date_precision: null }), 'Date unknown');
  assert.equal(model.lastPreachedText({ times_preached: 0, last_preached_on: null, last_date_precision: null }), 'No preachings yet');
  assert.equal(model.groupingNote({ grouping: 'year', total_preachings: 39 }), 'Grouped by year.');
  assert.equal(model.groupingNote({ grouping: 'week', total_preachings: 201 }), 'Grouped by week.', 'no "default for N" wording and no count');
});

test('model: group labels, sections in the order sent, sort choices and the tag sentence', () => {
  assert.equal(model.groupLabel('2025', 'year'), '2025');
  assert.equal(model.groupLabel('2025-06', 'month'), 'June 2025');
  assert.equal(model.groupLabel('2025-W23', 'week'), 'Week 23, 2025');
  assert.equal(model.groupLabel(null, 'year'), null);
  const entry = (group, on, precision = 'exact') => ({ group, preached_on: on, date_precision: precision });
  const sections = model.timelineSections([entry('2025-06', '2025-06-01'), entry(null, '2025-01-01', 'year'), entry('2025-06', '2025-05-30'), entry(null, null, 'unknown')], 'month');
  assert.deepEqual(sections.map(s => [s.label, s.entries.length]), [['June 2025', 1], ['Dated to the year only', 1], ['June 2025', 1], ['Date unknown', 1]], 'grouping follows the order sent');
  assert.deepEqual(model.parseSortChoice('title:asc'), { sort: 'title', dir: 'asc' });
  assert.deepEqual(model.parseSortChoice('nonsense'), { sort: 'last_preached', dir: 'desc' });
  assert.deepEqual(model.parseSortChoice(undefined), { sort: 'last_preached', dir: 'desc' });
  assert.deepEqual(model.nextSort({ sort: 'title', dir: 'asc' }, 'title'), { sort: 'title', dir: 'desc' });
  assert.deepEqual(model.nextSort({ sort: 'title', dir: 'desc' }, 'created'), { sort: 'created', dir: 'desc' });
  assert.deepEqual(model.nextSort({ sort: 'created', dir: 'desc' }, 'scripture'), { sort: 'scripture', dir: 'asc' });
  assert.equal(model.tagNames([{ name: 'a' }, { name: 'b' }, { name: 'c' }]), 'a, b and c');
  assert.equal(model.SORT_CHOICES.length, 10);
});

// ---------------------------------------------------------------- the default grouping and a saved choice

/** Pads the workspace with undated preachings of the fixture's sermon until it holds exactly `total`. */
function padTo(f, total) {
  const have = f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE workspace_id = ?', [ids.w1])[0].n;
  for (let i = have; i < total; i++) f.db.execute(
    'INSERT INTO preaching_events(id,workspace_id,sermon_id,preached_on,date_precision) VALUES (?,?,?,NULL,?)', [uuid('f8', i), ids.w1, ids.sermon1, 'unknown']);
}

test('the default grouping follows the total: 39 by year, 40 and 200 by month, 201 by week', () => withFixture(async f => {
  for (const [total, grouping] of [[39, 'year'], [40, 'month'], [200, 'month'], [201, 'week']]) {
    padTo(f, total);
    const dom = await mountApp(f, 'owner');
    await ready(dom, 1);
    await clickTimeline(dom);
    await ready(dom, total);
    assert.deepEqual(pressedGrouping(dom), [grouping], `${total} preachings`);
    assert.match(textOf(one(dom.root, e => e.hasAttribute('data-grouping-note'))), new RegExp(`^Grouped by ${grouping}\\.`));
    assert.match(lastCall(dom, 'timeline'), /grouping=default/);
    assert.equal(all(dom.root, e => e.getAttribute('data-action') === 'use-default-grouping').length, 0, 'nothing to reset while following the default');
    await dom.app.idle();
    // Back to the list for the next round: the saved view would otherwise open the timeline.
    byAttr(dom, 'data-all-view', 'list').dispatch('click');
    await dom.app.idle();
  }
}));

test('a saved grouping overrides the default, comes back on the next load, and Use default clears it', () => withFixture(async f => {
  padTo(f, 39);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 1);
  await clickTimeline(dom);
  await ready(dom, 39);
  assert.deepEqual(pressedGrouping(dom), ['year']);
  assert.ok(one(dom.root, e => e.hasAttribute('data-grouping-note')).hasAttribute('data-default'), 'the default note is marked, so a phone can hide it');
  byAttr(dom, 'data-compact-grouping', 'week').dispatch('click');
  await until(() => pressedGrouping(dom).join() === 'week', 'the choice applies');
  await ready(dom, 39);
  assert.match(lastCall(dom, 'timeline'), /grouping=week/);
  assert.match(textOf(one(dom.root, e => e.hasAttribute('data-grouping-note'))), /^Grouped by week\./);
  assert.ok(!one(dom.root, e => e.hasAttribute('data-grouping-note')).hasAttribute('data-default'), 'a saved choice is always shown');
  assert.ok(byAttr(dom, 'data-action', 'use-default-grouping').hasClass('btn-touch'), 'Use default is a 44px target');
  await dom.app.idle();
  const account1 = await account(f, 'owner');
  assert.equal(account1.prefs.allSermonsGrouping, 'week');
  assert.equal(account1.prefs.allSermonsView, 'timeline', 'List or Timeline is saved too');

  const again = await mountApp(f, 'owner');
  await ready(again, 39);
  assert.equal(view(again), 'timeline', 'the next load opens the saved view');
  assert.deepEqual(pressedGrouping(again), ['week'], 'and the saved grouping, though 39 preachings default to year');

  byAttr(again, 'data-action', 'use-default-grouping').dispatch('click');
  await until(() => pressedGrouping(again).join() === 'year', 'the default again');
  await again.app.idle();
  assert.equal((await account(f, 'owner')).prefs.allSermonsGrouping, 'default');
}));

test('Reset views in Settings puts the All Sermons choices back', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  byAttr(dom, 'data-sort', 'title').dispatch('click');
  await until(() => rowTitles(dom)[0] === 'Alpha Hope Sermon', 'sorted');
  await clickTimeline(dom);
  byAttr(dom, 'data-compact-grouping', 'month').dispatch('click');
  await dom.app.idle();
  dom.go('#/settings/layout');
  await until(() => all(dom.root, e => e.getAttribute('data-action') === 'reset-views').length === 1, 'the settings page');
  one(dom.root, e => e.getAttribute('data-action') === 'reset-views').dispatch('click');
  await dom.app.idle();
  const prefs = (await account(f, 'owner')).prefs;
  assert.deepEqual([prefs.allSermonsView, prefs.allSermonsSort, prefs.allSermonsGrouping], ['list', 'last_preached:desc', 'default']);
  dom.go('#/all-sermons');
  await ready(dom, 4);
  assert.equal(view(dom), 'list');
}));

// ---------------------------------------------------------------- states and roles

test('Owner, Editor, Admin and Viewer all see the list; no role sees a write control on a filled page', () => withFixture(async f => {
  seed(f);
  for (const actor of ['owner', 'admin', 'editor', 'viewer']) {
    const dom = await mountApp(f, actor);
    await ready(dom, 4);
    assert.deepEqual(rowTitles(dom), TITLES([3, 2, 1, 4]), actor);
    assert.equal(all(dom.root, e => e.hasAttribute('data-empty-action') || ['add-preaching', 'new-location', 'edit-location'].includes(e.getAttribute('data-action'))).length, 0, actor + ' has no write control here');
    assert.equal(all(dom.root, e => e.tag === 'dialog').length, 0);
  }
}));

test('an empty workspace says so; only roles that can add a sermon get the Add sermon button', () => withFixture(async f => {
  for (const table of ['sermon_tags', 'tags', 'preaching_events', 'sermon_versions', 'sermon_scripture_refs', 'sermons', 'places']) f.db.execute(`DELETE FROM ${table} WHERE workspace_id = ?`, [ids.w1]);
  const viewer = await mountApp(f, 'viewer');
  await until(() => all(viewer.root, e => e.hasClass('state-empty')).length === 1, 'the empty state');
  assert.match(textOf(one(viewer.root, e => e.hasClass('state-empty'))), /No sermons yet/);
  assert.equal(all(viewer.root, e => e.hasAttribute('data-empty-action')).length, 0);
  for (const actor of ['owner', 'editor']) {
    const dom = await mountApp(f, actor);
    await until(() => all(dom.root, e => e.getAttribute('data-empty-action') === 'add-sermon').length === 1, actor + ' can add');
    all(dom.root, e => e.getAttribute('data-empty-action') === 'add-sermon')[0].dispatch('click');
    assert.equal(one(dom.document.body, e => e.tag === 'dialog' && e.open).getAttribute('data-dialog'), 'new-sermon');
  }
  const timeline = await mountApp(f, 'viewer');
  await until(() => all(timeline.root, e => e.hasClass('state-empty')).length === 1, 'empty again');
  await clickTimeline(timeline);
  await until(() => /No preachings yet/.test(textOf(timeline.root)), 'the timeline says no preachings');
}));

test('a failed load shows an error with Try again, and a cut list says how many rows it holds', () => withFixture(async f => {
  seed(f);
  const base = realApi(f, 'owner');
  let fail = true;
  const api = { ...base, get: async path => {
    if (fail && path.includes('/all-sermons?')) { fail = false; throw new ApiError(500, 'error'); }
    const data = await base.get(path);
    return path.includes('/all-sermons?') ? { ...data, truncated: true, limit: 5000 } : data;
  } };
  const dom = await mountApp(f, 'owner', { api });
  await until(() => all(dom.root, e => e.hasClass('state-error')).length === 1, 'the error state');
  assert.match(textOf(one(dom.root, e => e.hasClass('state-error'))), /The sermons could not be loaded/);
  assert.doesNotMatch(textOf(one(dom.root, e => e.getAttribute('id') === 'all-sermons-summary')), /Loading/);
  assert.equal(all(dom.root, e => e.tag === 'h1').length, 1, 'the heading stays while the error shows');
  byAttr(dom, 'data-action', 'retry').dispatch('click');
  await ready(dom, 4);
  assert.match(textOf(one(dom.root, e => e.hasAttribute('data-truncated'))), /Showing the first 5,000 sermons\. Choose a tag to narrow the list\./);
}));

test('a sort header keeps keyboard focus through the reload it causes, and Clear tags moves focus to the tag bar', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  const header = byAttr(dom, 'data-sort', 'title');
  header.focus();
  header.dispatch('click');
  await until(() => lastCall(dom, 'all-sermons?')?.includes('sort=title') && rowTitles(dom).join() === TITLES([1, 2, 4, 3]).join(), 'sorted by title');
  assert.equal(dom.document.activeElement?.getAttribute('data-focus-key'), 'sort-title', 'focus is back on the header that was pressed, not on the page heading');

  chipsNamed(dom, 'grace')[0].dispatch('click');
  await ready(dom, 2);
  byAttr(dom, 'data-action', 'clear-tags').dispatch('click');
  await ready(dom, 4);
  assert.equal(dom.document.activeElement?.getAttribute('id'), 'all-sermons-tags');
}));

test('switching workspace drops the tag filter and the answer, and Include archived goes off', () => withFixture(async f => {
  seed(f);
  f.db.execute('INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,?,CURRENT_TIMESTAMP)', [ids.w2, ids.owner, 'owner']);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  chipsNamed(dom, 'grace')[0].dispatch('click');
  await ready(dom, 2);
  const archived = byAttr(dom, 'id', 'include-archived');
  archived.checked = true;
  archived.dispatch('change');
  await ready(dom, 3);
  const before = dom.calls.length;
  one(dom.header, e => e.tag === 'button' && textOf(e).startsWith('Private Beta')).dispatch('click');
  dom.go('#/all-sermons');
  await until(() => dom.calls.slice(before).some(call => call.includes('all-sermons?') && call.includes(ids.w2)), 'the other workspace is asked');
  const asked = dom.calls.slice(before).filter(call => call.includes('all-sermons?') && call.includes(ids.w2));
  assert.ok(asked.every(call => !call.includes('tag_id') && !call.includes('archived=include')), 'neither the tag nor Include archived follows the person to another workspace');
  await until(() => rows(dom).length === 1 && activeTags(dom).length === 0, 'the other workspace shows its own sermon, unfiltered');
  assert.ok(!byAttr(dom, 'id', 'include-archived').hasAttribute('checked'), 'the switch shows off');
  assert.deepEqual(rowTitles(dom), ['Beta Secret Sermon']);
}));

test('phone and keyboard rules in the style sheets: 16px sort select, no hidden sort headers to Tab to, full-size arrow, inner focus ring', () => {
  const app = readFileSync(root + 'public/assets/app.css', 'utf8');
  const browse = readFileSync(root + 'public/assets/themes/browse.css', 'utf8');
  assert.match(app.slice(app.indexOf('.sermon-table thead {')), /^[^}]*\}\s*(\/\*[^*]*\*\/\s*)?\.all-sermons-table thead \{ display: none; \}/, 'headers that are clipped but tabbable would trap keyboard users on a phone');
  assert.match(app, /\.all-toolbar \.segmented button:focus-visible \{ outline-offset: -3px; \}/, 'the clipped segmented box would hide the focus ring');
  assert.match(app, /\.sort-controls \.select \{[^}]*font-size: 16px/, 'a 16px select does not make iOS zoom');
  assert.match(browse, /\.sort-controls \.select, html\[data-layout="c"\] \.sort-controls \.select \{ font-size: 16px/, 'Layouts A and C set 14px selects, so the phone rule must reach them');
  assert.match(browse, /\.btn\.icon-toggle, html\[data-layout="c"\] \.btn\.icon-toggle \{ padding: 0; \}/, 'A and C button padding would squeeze the arrow');
  assert.match(app, /\.grouping-note\[data-default\] \{ display: none; \}/, 'the default-grouping note folds away on a phone');
  assert.match(app, /html\[data-layout\] \.all-compact-panel \.compact-sort-options \.btn\[aria-pressed="true"\] \{[^}]*border-color: var\(--accent-strong\)/, 'the applied sort is visibly marked in every layout');
  assert.match(app, /\.all-compact-panel \{[^}]*top: calc\(100% \+ 4px\); left: 0;/, 'the button sits at the left, so the panel opens rightwards and stays on screen');
  assert.match(app, /html\[data-layout\] \.all-sermons \.all-toolbar \.filter-left \{[^}]*min-width: 0/, 'the shared max-content minimum would push the phone toolbar past 390px');
});

// ---------------------------------------------------------------- addresses: tag links and deep links

const router = await import(J('router.js'));
const addressOf = hash => router.parseRoute(hash);

test('the All Sermons address names view, sort, dir, group and each tag once, and rejects what is not valid', () => {
  assert.deepEqual(addressOf('#/all-sermons'), { name: 'all-sermons' }, 'a plain address names nothing');
  assert.deepEqual(addressOf('#/all-sermons?view=timeline&group=month&tag=grace&tag=Hope+in+God'),
    { name: 'all-sermons', view: 'timeline', group: 'month', tags: ['grace', 'Hope in God'] });
  assert.deepEqual(addressOf('#/all-sermons?sort=title&dir=asc'), { name: 'all-sermons', sort: 'title', dir: 'asc' });
  assert.deepEqual(addressOf('#/all-sermons?view=grid&sort=colour&dir=up&group=decade'), { name: 'all-sermons' }, 'unknown choices are ignored');
  assert.deepEqual(addressOf('#/all-sermons?tag=Grace&tag=grace&tag=%20GRACE%20&tag=&tag=%20').tags, ['Grace'], 'a tag counts once, spacing and case aside, and an empty one is dropped');
  assert.deepEqual(addressOf('#/all-sermons?tag=' + 'x'.repeat(41) + '&tag=' + 'y'.repeat(40)).tags, ['y'.repeat(40)], 'a name over 40 characters can be no tag, so it never reaches the server');
  assert.deepEqual(addressOf('#/all-sermons?tag=a%00b%09c').tags, ['a b c'], 'control characters become spaces');
  const many = Array.from({ length: 25 }, (_, i) => 'tag=t' + i).join('&');
  assert.equal(addressOf('#/all-sermons?' + many).tags.length, 20, 'at most 20 tags, the most the server takes');
  assert.deepEqual(addressOf('#/all-sermons/extra?tag=grace'), { name: 'missing' });
});

test('a tag link uses encodeURIComponent and round-trips through the router', () => {
  assert.equal(router.tagHref('grace'), '#/all-sermons?tag=grace');
  assert.equal(router.tagHref('Hope in God & more?'), '#/all-sermons?tag=Hope%20in%20God%20%26%20more%3F');
  assert.deepEqual(addressOf(router.tagHref('Hope in God & more?')).tags, ['Hope in God & more?']);
  const full = router.hrefFor({ name: 'all-sermons', view: 'list', sort: 'title', dir: 'asc', tags: [{ name: 'a' }, 'b'] });
  assert.equal(full, '#/all-sermons?view=list&sort=title&dir=asc&tag=a&tag=b');
  assert.deepEqual(addressOf(full), { name: 'all-sermons', view: 'list', sort: 'title', dir: 'asc', tags: ['a', 'b'] });
});

/** The tag links in the page header. The Tags section below has its own (tests/ui-tag-editor.test.mjs), with the same hrefs. */
const headerTagLinks = dom => all(dom.root, e => {
  if (!e.hasAttribute('data-tag-link')) return false;
  for (let node = e.parent; node; node = node.parent) if (node.hasAttribute?.('data-tag-editor')) return false;
  return true;
});

for (const layout of ['original', 'a', 'c']) {
  test(`a tag on the sermon page links to All Sermons filtered on it (layout ${layout})`, () => withFixture(async f => {
    seed(f);
    f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(['grace', 'trust']), ids.sermon1]); // the detail page reads the sermon's own list
    const dom = await mountApp(f, 'owner', { hash: '#/sermons/' + ids.sermon1, layout });
    await until(() => headerTagLinks(dom).length === 2, 'two tag links');
    const links = headerTagLinks(dom);
    assert.deepEqual(links.map(link => [link.tag, link.getAttribute('data-tag-link'), link.getAttribute('href')]),
      [['a', 'grace', '#/all-sermons?tag=grace'], ['a', 'trust', '#/all-sermons?tag=trust']], 'every tag is a real link, not a plain pill');
    assert.ok(all(dom.root, e => e.hasClass('chip-ref') || e.hasClass('chip-scripture')).every(e => !e.children.some(c => c.tag === 'a')), 'Scripture chips stay plain');

    // Following the link: the page that opens is filtered on that tag.
    dom.go(links[1].getAttribute('href'));
    await until(() => view(dom) === 'list' && rows(dom).length === 2, 'the trust list');
    assert.deepEqual(activeTags(dom), ['trust'], 'the tag shows as an active filter chip');
    assert.deepEqual(rowTitles(dom), TITLES([3, 1]));
    assert.match(lastCall(dom, 'all-sermons?'), /[?&]tag=trust(&|$)/, 'the name goes to the endpoint as a tag term');
    assert.ok(!lastCall(dom, 'all-sermons?').includes('tag_id'));
    assert.equal(summary(dom), '2 sermons with the tag trust');
  }));
}

test('a deep link with tags, view, sort and group is taken in, sent to both endpoints and shown as chips', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons?tag=Grace&tag=trust&sort=title&dir=asc' });
  await ready(dom, 1);
  assert.deepEqual(rowTitles(dom), TITLES([1]), 'a sermon needs both tags, the name matched ignoring case');
  assert.deepEqual(activeTags(dom), ['Grace', 'trust']);
  assert.match(lastCall(dom, 'all-sermons?'), /sort=title&dir=asc&archived=exclude&tag=Grace&tag=trust$/);
  assert.equal(chipsNamed(dom, 'grace')[0].getAttribute('aria-pressed'), 'true', 'the row chip for the same tag shows as chosen');

  const timeline = await mountApp(f, 'owner', { hash: '#/all-sermons?view=timeline&group=month&tag=grace', calls: [] });
  await ready(timeline, 3);
  assert.equal(view(timeline), 'timeline');
  assert.deepEqual(pressedGrouping(timeline), ['month']);
  assert.deepEqual(activeTags(timeline), ['grace']);
  assert.match(lastCall(timeline, 'timeline'), /grouping=month&archived=exclude&tag=grace$/);
  assert.deepEqual(headings(timeline), ['June 2025', 'March 2025', 'January 2024'], 'preachings of grace-tagged sermons only, grouped by month, newest first');
}));

test('a link\'s choices are a visit: they are not saved, and a tag it names replaces the ones already chosen', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons?view=timeline&sort=title&dir=asc&tag=grace' });
  await ready(dom, 3);
  await settle();
  const prefs = (await account(f, 'owner')).prefs;
  assert.ok(!prefs.allSermonsView && !prefs.allSermonsSort, 'nothing from the address was written to the account');
  dom.go('#/all-sermons?tag=mercy');
  await until(() => activeTags(dom).join() === 'mercy', 'the tag from the new address');
  assert.equal(view(dom), 'timeline', 'a choice the address leaves out is kept');
  dom.go('#/all-sermons');
  await settle();
  assert.deepEqual(activeTags(dom), ['mercy'], 'the rail link to a plain #/all-sermons keeps the page as it was');
}));

test('choosing and removing chips keeps the address in step, and a chip from an address toggles by name', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons?tag=GRACE' });
  await ready(dom, 2);
  assert.deepEqual(activeTags(dom), ['GRACE']);
  chipsNamed(dom, 'trust')[0].dispatch('click');
  await ready(dom, 1);
  assert.equal(dom.hash(), '#/all-sermons?view=list&sort=last_preached&dir=desc&tag=GRACE&tag=trust', 'the address names every choice, so a reload or Back comes to the same list');
  assert.deepEqual(dom.pushed, [], 'the address is replaced, not pushed');
  // The row chip "grace" is the same tag as the address's "GRACE": pressing it takes it off instead of adding a second.
  chipsNamed(dom, 'grace')[0].dispatch('click');
  await ready(dom, 2);
  assert.deepEqual(activeTags(dom), ['trust']);
  assert.equal(dom.hash(), '#/all-sermons?view=list&sort=last_preached&dir=desc&tag=trust');
  byAttr(dom, 'data-action', 'clear-tags').dispatch('click');
  await ready(dom, 4);
  assert.equal(dom.hash(), '#/all-sermons?view=list&sort=last_preached&dir=desc');
  await clickTimeline(dom);
  const popover = one(dom.root, e => e.hasClass('all-compact-filter'));
  popover.setAttribute('open', '');
  popover.dispatch('toggle');
  byAttr(dom, 'data-compact-grouping', 'month').dispatch('click');
  await until(() => pressedGrouping(dom).join() === 'month', 'month');
  assert.equal(dom.hash(), '#/all-sermons?view=timeline&group=month', 'a timeline names its grouping, not a sort');
}));

test('leaving All Sermons and coming back through an address takes that address in again', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons?tag=grace' });
  await ready(dom, 2);
  dom.go('#/library');
  await settle();
  dom.go('#/all-sermons?tag=mercy');
  await ready(dom, 1);
  assert.deepEqual(activeTags(dom), ['mercy']);
  assert.deepEqual(rowTitles(dom), TITLES([4]));
}));

// ---------------------------------------------------------------- review fixes: encoding, partial addresses, bare address, archived, CSS

test('a tag that needs encoding makes a working link on the sermon page and a request with the name intact', () => withFixture(async f => {
  seed(f);
  const name = 'Hope in God & more?';
  f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(['grace', name]), ids.sermon1]);
  f.db.execute('UPDATE tags SET name = ?, name_key = ? WHERE id = ?', [name, name.toLowerCase(), T(2)]); // the Tags section below lists the tag rows, so they carry the name too
  const dom = await mountApp(f, 'owner', { hash: '#/sermons/' + ids.sermon1, layout: 'a' });
  await until(() => headerTagLinks(dom).length === 2, 'two tag links');
  await settle();
  const link = headerTagLinks(dom).find(a => a.getAttribute('data-tag-link') === name);
  assert.equal(link.getAttribute('href'), '#/all-sermons?tag=Hope%20in%20God%20%26%20more%3F');
  dom.go(link.getAttribute('href'));
  await until(() => activeTags(dom).join() === name, 'the encoded tag as a chip');
  await until(() => lastCall(dom, 'all-sermons?')?.includes('tag=Hope+in+God+%26+more%3F'), 'the name reaches the endpoint whole');
}));

test('an address with a sort and no direction, or a direction and no sort, fills the other from the defaults', () => withFixture(async f => {
  seed(f);
  const byTitle = await mountApp(f, 'owner', { hash: '#/all-sermons?sort=title' });
  await ready(byTitle, 4);
  assert.match(lastCall(byTitle, 'all-sermons?'), /sort=title&dir=asc&/, 'Title starts A to Z');
  assert.deepEqual(rowTitles(byTitle), [...TITLES([1, 2, 3, 4])].sort());
  const byTimes = await mountApp(f, 'owner', { hash: '#/all-sermons?sort=times_preached' });
  await ready(byTimes, 4);
  assert.match(lastCall(byTimes, 'all-sermons?'), /sort=times_preached&dir=desc&/, 'Times preached starts with the most');
  const reversed = await mountApp(f, 'owner', { hash: '#/all-sermons?dir=asc' });
  await ready(reversed, 4);
  assert.match(lastCall(reversed, 'all-sermons?'), /sort=last_preached&dir=asc&/, 'the direction alone reverses the current sort');
}));

test('the address of a timeline on the default grouping names the view and no group', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom, 4);
  await clickTimeline(dom);
  assert.equal(dom.hash(), '#/all-sermons?view=timeline', 'group=default is not a grouping the address can name');
}));

test('a tag name with a compatibility form is read the way the server reads it, and a final sigma keys the same on both sides', () => {
  const fullwidth = String.fromCodePoint(0xff47, 0xff52, 0xff41, 0xff43, 0xff45);
  const capitalSigma = String.fromCodePoint(0x391, 0x3a3);
  const lowerMedial = String.fromCodePoint(0x3b1, 0x3c3);
  const lowerFinal = String.fromCodePoint(0x3b1, 0x3c2);
  assert.deepEqual(addressOf('#/all-sermons?tag=' + encodeURIComponent(fullwidth)).tags, ['grace'], 'full-width letters are NFKC-normalized');
  assert.equal(model.tagKey(capitalSigma), lowerMedial, 'each character is lowercased alone, so a capital sigma stays a medial sigma, as src/tags/names.ts does');
  assert.equal(addressOf('#/all-sermons?tag=' + encodeURIComponent(capitalSigma) + '&tag=' + encodeURIComponent(lowerFinal)).tags.length, 2, 'two names the server keeps apart stay two chips');
  assert.deepEqual(addressOf('#/all-sermons?tag=why?&tag=a%3Fb').tags, ['why?', 'a?b'], 'only the first ? starts the query');
});

test('a tag from an address that no sermon has shows the empty state with a chip to remove, and clearing it fixes the address', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons?tag=nosuchtag' });
  await until(() => all(dom.root, e => e.hasClass('state-empty')).length === 1, 'the empty state');
  assert.deepEqual(activeTags(dom), ['nosuchtag']);
  assert.match(lastCall(dom, 'all-sermons?'), /[?&]tag=nosuchtag(&|$)/);
  assert.ok(!lastCall(dom, 'all-sermons?').includes('tag_id'), 'a name from an address is a tag term, not a tag_id');
  all(dom.root, e => e.getAttribute('data-action') === 'clear-tags' && e.tag === 'button')[0].dispatch('click');
  await ready(dom, 4);
  assert.equal(dom.hash(), '#/all-sermons?view=list&sort=last_preached&dir=desc');
}));

test('the page still filtering on tags when a bare address arrives writes them back into the address', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons?tag=grace' });
  await ready(dom, 2);
  dom.go('#/library');
  await settle();
  dom.go('#/all-sermons');
  await ready(dom, 2);
  assert.deepEqual(activeTags(dom), ['grace'], 'the filter is kept');
  assert.equal(dom.hash(), '#/all-sermons?view=list&sort=last_preached&dir=desc&tag=grace', 'and the address says so, so a reload or a copied link keeps it');
}));

test('a tag link on an archived sermon turns Include archived on, and the address follows the switch', () => withFixture(async f => {
  seed(f);
  f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(['retired']), S(5)]);
  const calls = [];
  const base = realApi(f, 'owner', calls);
  let slowRefresh = false;
  const api = { ...base, get: async path => {
    if (slowRefresh && path.includes('/places?include_archived=false')) await new Promise(resolve => setTimeout(resolve, 150));
    return base.get(path);
  } };
  const dom = await mountApp(f, 'owner', { hash: '#/sermons/' + S(5), layout: 'a', api, calls });
  await until(() => headerTagLinks(dom).some(a => a.getAttribute('data-tag-link') === 'retired'), 'the tag link');
  const href = headerTagLinks(dom).find(a => a.getAttribute('data-tag-link') === 'retired').getAttribute('href');
  assert.equal(href, '#/all-sermons?archived=1&tag=retired');
  dom.go(href);
  await ready(dom, 1);
  assert.deepEqual(rowTitles(dom), TITLES([5]), 'the archived sermon the person came from is listed');
  assert.match(lastCall(dom, 'all-sermons?'), /archived=include/);
  assert.match(dom.hash(), /archived=1/);
  const off = byAttr(dom, 'id', 'include-archived');
  off.checked = false;
  slowRefresh = true;
  const change = off.listeners.change[0];
  let update;
  off.listeners.change[0] = event => { update = change(event); };
  off.dispatch('change');
  await until(() => !dom.hash().includes('archived=1'), 'archived=1 leaves the address with the switch');
  await update; // The counts refresh must finish before the fixture removes document and closes the database.
  assert.equal(router.tagHref('grace', { archived: false }), '#/all-sermons?tag=grace', 'a link from a live sermon does not ask for archived ones');
}));

test('the tag link on the detail page fills the pill, rings the pill when focused and shows it is a link', () => {
  const css = readFileSync(root + 'public/assets/app.css', 'utf8');
  const browse = readFileSync(root + 'public/assets/themes/browse.css', 'utf8');
  assert.match(css, /\.chip:has\(> \.chip-link\), \.chip-tag:has\(> \.chip-link\) \{ padding: 0; \}/, 'the pill gives its padding to the link, so the whole pill is the target');
  assert.match(css, /\.chip-link::after \{ content: ''; position: absolute; inset: -9px 0; \}/, 'a 44 px tall touch area');
  assert.match(css, /\.chip-link \{[^}]*color: var\(--accent-strong\)/, 'the link colour token');
  assert.match(css, /\.chip-link:focus-visible \{ outline: none; \}/);
  assert.match(css, /\.chip:has\(> \.chip-link:focus-visible\), \.chip-tag:has\(> \.chip-link:focus-visible\) \{ outline: 3px solid var\(--focus\)/, 'the focus ring goes round the pill');
  assert.match(css, /\.chip:has\(> \.chip-link:hover\)/, 'the pill itself reacts to hover');
  assert.match(browse, /\.chip-tag:has\(> \.chip-link\)[^}]*\{\s*padding: 0;/, 'layouts A and C do the same');
  assert.match(browse, /\.chip-tag > \.chip-link[^}]*\{[^}]*padding: 3px 8px;[^}]*color: var\(--theme-accent-strong\)/);
});
