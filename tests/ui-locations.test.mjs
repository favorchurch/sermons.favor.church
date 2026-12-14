// T2: a sermon's detail lists every location it was preached at, a location history shows the version used per
// occasion, and Editors can merge a duplicate sermon into another after a dry-run preview. The app runs under the
// small fake DOM against the real API handler and in-memory D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';
import { DatabaseMock } from './helpers/d1.mjs';
import * as data from '../public/assets/js/data.js';
import { PREVIEW_DUPLICATE_SERMON_ID, PREVIEW_MERGED_SERMON_ID, PREVIEW_SURVIVOR_SERMON_ID, seedPreviewData } from '../scripts/theme-preview-data.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const { createApp } = await import(J('app.js'));
const { createApi, describeError, ApiError } = await import(J('api.js'));

const uuid = (group, n) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const x = {
  lake: uuid('e', 11), hill: uuid('e', 12),
  vShort: uuid('d', 11), vGuest: uuid('d', 12), vDup: uuid('d', 13),
  dup: uuid('c', 11), archived: uuid('c', 12),
  eLake: uuid('f', 11), eHill: uuid('f', 12), eDup: uuid('f', 13)
};

/** Sermon 1 (Alpha Hope Sermon) at three locations with a different version at each, a duplicate whose version label collides, and an archived sermon. */
function seed(f) {
  const db = f.db;
  db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?),(?,?,?)', [x.lake, ids.w1, 'Lakeside Hall', x.hill, ids.w1, 'Hilltop Hall']);
  db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage) VALUES (?,?,?,?)', [x.dup, ids.w1, 'Alpha Hope Sermon (copy)', 'John 3:16; Psalm 23']);
  db.execute("INSERT INTO sermons(id,workspace_id,title,scripture_passage,archived_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)", [x.archived, ids.w1, 'Archived Hope', 'Isaiah 40']);
  db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?),(?,?,1,?)', [ids.w1, x.dup, 'John 3:16', ids.w1, x.dup, 'Psalm 23']);
  db.execute('INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id) VALUES (?,?,?,?,?,?),(?,?,?,?,?,?),(?,?,?,?,?,?)',
    [x.vShort, ids.w1, ids.sermon1, 'Short edition', 'google_doc', 'alphaShortDoc01', x.vGuest, ids.w1, ids.sermon1, 'Guest notes', 'google_doc', 'alphaGuestDoc01', x.vDup, ids.w1, x.dup, 'Original Alpha', 'google_doc', 'alphaDupDoc0001']);
  db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?),(?,?,?,?,?,?,?),(?,?,?,?,?,?,?)',
    [x.eLake, ids.w1, ids.sermon1, x.vShort, x.lake, '2025-06-01', 'exact', x.eHill, ids.w1, ids.sermon1, x.vGuest, x.hill, '2025-09-14', 'exact',
      x.eDup, ids.w1, x.dup, x.vDup, x.lake, '2025-10-05', 'exact']);
}

/** Requests the app has started and not yet finished, so a test can wait for the app's own work instead of a timer. */
let inFlight = 0;

/** Runs requests through the real Worker handler as `actor`. Like a browser, it follows a redirect (the merged-sermon 307) to the new path. */
function realApi(f, actor, calls = [], { intercept = null } = {}) {
  const send = async (path, init) => {
    calls.push(init.method + ' ' + path + (init.body ? ' ' + init.body : ''));
    const stubbed = intercept?.(path, init);
    if (stubbed) return stubbed;
    return handleRequest(new Request(origin + path, {
      method: init.method,
      headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) },
      body: init.body
    }), f.env);
  };
  const fetchImpl = async (path, init) => {
    inFlight++;
    try {
      for (let hops = 0; ; hops++) {
        const response = await send(path, init);
        const location = response.headers.get('location');
        if (response.status !== 307 || !location || hops >= 5) return response;
        path = location;
      }
    } finally { inFlight--; }
  };
  return createApi({ fetchImpl });
}

async function mountApp(f, actor, { hash = '', layout = 'original', api = realApi(f, actor) } = {}) {
  f.db.execute('UPDATE user_accounts SET layout_theme = ?', [layout]);
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  document.documentElement.setAttribute('data-layout', layout);
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), toast: document.make('div'), replaced: [] };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: document.make('div'), toastRoot: dom.toast,
    getHash: () => current,
    setHash: next => { current = next; app.render(); },
    replaceHash: next => { dom.replaced.push(next); current = next; app.render(); },
    storage: { get: () => null, set() {} }, today: () => '2026-11-13', navigate() {}, initialLayout: layout
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  return dom;
}

const byAction = (node, action) => all(node, e => e.getAttribute('data-action') === action);
const buttons = (node, label) => all(node, e => e.tag === 'button' && textOf(e).trim() === label);
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check, message) {
  for (let i = 0; i < 150; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}
const openDialog = dom => one(dom.document.body, e => e.tag === 'dialog' && e.open, 'expected an open dialog');
const noDialog = dom => all(dom.document.body, e => e.tag === 'dialog' && e.open).length === 0;
const detailTitle = dom => textOf(dom.root.querySelector('#sermon-title'));
const historyPlaces = dom => all(dom.root, e => e.hasAttribute('data-history-place'));
const sermonHash = id => '#/sermons/' + id;

async function withFixture(run) {
  const f = await fixture();
  seed(f);
  try {
    await run(f);
    await settle();
    await until(() => inFlight === 0, 'the app finished its requests');
    await settle();
  } finally { f.db.close(); delete globalThis.document; }
}

/** Open Merge into… on the duplicate, choose Alpha Hope Sermon via the shared picker, and preview. */
async function previewMerge(dom, targetId = ids.sermon1) {
  byAction(dom.root, 'merge-sermon')[0].dispatch('click');
  const dialog = openDialog(dom);
  const input = one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose');
  input.dispatch('focus');
  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === targetId).dispatch('click');
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'the preview is shown');
  return dialog;
}

// ================================================================= preview fixture data

test('the preview data has a sermon preached at three locations with different versions, a merged duplicate and an unmerged one', () => {
  const db = new DatabaseMock();
  try {
    seedPreviewData(db);
    const failedPdf = db.query("SELECT label, indexing_state FROM sermon_versions WHERE id = ?", ['e1000000-0000-4000-8000-000000000103'])[0];
    assert.deepEqual([failedPdf.label, failedPdf.indexing_state], ['PDF notes', 'failed'], 'the retry fixture uses a neutral version label');
    const grace = PREVIEW_SURVIVOR_SERMON_ID;
    const events = db.query('SELECT place_id, version_id FROM preaching_events WHERE sermon_id = ?', [grace]);
    assert.equal(new Set(events.map(e => e.place_id)).size, 3, 'three locations');
    assert.ok(new Set(events.map(e => e.version_id)).size >= 3, 'different versions');
    assert.ok(events.every(e => e.version_id), 'every occasion names its version');
    const versions = db.query('SELECT v.label FROM preaching_events e JOIN sermon_versions v ON v.id = e.version_id WHERE e.sermon_id = ?', [grace]).map(r => r.label);
    assert.deepEqual([...new Set(versions)].sort(), ['Guest edition', 'Original manuscript', 'Original manuscript (Riverbend Chapel)', 'PDF notes']);
    const merged = db.query('SELECT title, deleted_at FROM sermons WHERE id = ?', [PREVIEW_MERGED_SERMON_ID])[0];
    assert.equal(merged.title, 'Walking on Water');
    assert.ok(merged.deleted_at, 'the merged duplicate is hidden');
    const merge = db.query('SELECT target_sermon_id, unmerged_at, moved_version_count, moved_event_count, moved_reference_count, plan_json FROM sermon_merges WHERE source_sermon_id = ?', [PREVIEW_MERGED_SERMON_ID]);
    assert.deepEqual(merge.map(m => [m.target_sermon_id, m.unmerged_at, m.moved_version_count, m.moved_event_count, m.moved_reference_count]), [[grace, null, 1, 1, 1]], 'an active alias of Grace Enough for Today that moved its data');
    const plan = JSON.parse(merge[0].plan_json);
    assert.deepEqual(plan.events, [db.query("SELECT id FROM preaching_events WHERE preached_on = '2026-09-20'")[0].id], 'the plan names the moved preaching');
    assert.equal(db.query('SELECT sermon_id FROM sermon_versions WHERE id = ?', [plan.versions[0].id])[0].sermon_id, grace, 'and the moved version');
    assert.equal(db.query('SELECT label FROM sermon_versions WHERE id = ?', [plan.versions[0].id])[0].label, plan.versions[0].new_label);
    for (const table of ['preaching_events', 'sermon_versions', 'sermon_scripture_refs', 'note_texts']) {
      assert.equal(db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE sermon_id = ?`, [PREVIEW_MERGED_SERMON_ID])[0].n, 0, `${table} left on the hidden sermon`);
    }
    assert.match(db.query('SELECT scripture_passage FROM sermons WHERE id = ?', [grace])[0].scripture_passage, /Matthew 14:22-33/);
    const draft = db.query('SELECT title, deleted_at, archived_at FROM sermons WHERE id = ?', [PREVIEW_DUPLICATE_SERMON_ID])[0];
    assert.match(draft.title, /\(draft\)/);
    assert.equal(draft.deleted_at ?? draft.archived_at, null, 'the unmerged duplicate is live');
    assert.equal(db.query('SELECT COUNT(*) AS n FROM sermon_merges WHERE source_sermon_id = ?', [PREVIEW_DUPLICATE_SERMON_ID])[0].n, 0);
  } finally { db.close(); }
});

// ================================================================= detail: every location

for (const layout of ['original', 'a']) {
  test(`detail (${layout}): lists every location with its dates and the version used, each linking to that location's history`, () => withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: sermonHash(ids.sermon1), layout });
    await until(() => detailTitle(dom) === 'Alpha Hope Sermon', 'the detail is shown');
    const groups = historyPlaces(dom);
    assert.deepEqual(groups.map(g => g.getAttribute('data-history-place')).sort(), [ids.place1, x.hill, x.lake].sort());
    for (const [place, name, when, version] of [
      [ids.place1, 'Harbor Chapel', 'Mar 9, 2025', 'Original Alpha'],
      [x.lake, 'Lakeside Hall', 'Jun 1, 2025', 'Short edition'],
      [x.hill, 'Hilltop Hall', 'Sep 14, 2025', 'Guest notes']
    ]) {
      const group = groups.find(g => g.getAttribute('data-history-place') === place);
      const link = one(group, e => e.tag === 'a' && e.hasClass('history-place-link'));
      assert.equal(link.getAttribute('href'), '#/library/places/' + place);
      assert.match(textOf(link), new RegExp(name));
      assert.match(textOf(group), new RegExp(when));
      assert.match(textOf(group), new RegExp('Version: ' + version));
      assert.match(textOf(group), /1 preaching/);
    }
    assert.match(textOf(dom.root), /Preaching history \(3\)/);
    assert.match(textOf(dom.root), /3 locations/);
  }));
}

test('detail reads the API\'s locations[] (place, dates, version_label), not the flat preaching_events[]', () => withFixture(async f => {
  // The real response with locations[] changed so it cannot be rebuilt from preaching_events[].
  const rewrite = async (path, init) => {
    const real = await handleRequest(new Request(origin + path, { method: 'GET', headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens.owner } }), f.env);
    const body = await real.json();
    body.locations = [{
      place_id: x.hill, name: 'Renamed Hall',
      dates: [
        { event_id: x.eHill, preached_on: '2031-02-03', date_precision: 'exact', raw_date: null, occasion: null, version_id: x.vGuest, version_label: 'Label From Locations' },
        { event_id: x.eLake, preached_on: '2030-01-02', date_precision: 'exact', raw_date: null, occasion: null, version_id: null, version_label: null }
      ]
    }];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const intercept = path => new RegExp(`/sermons/${ids.sermon1}$`).test(path) ? rewrite(path, { headers: {} }) : null;
  const dom = await mountApp(f, 'owner', { hash: sermonHash(ids.sermon1), api: realApi(f, 'owner', [], { intercept }) });
  await until(() => detailTitle(dom) === 'Alpha Hope Sermon', 'the detail is shown');
  const groups = historyPlaces(dom);
  assert.deepEqual(groups.map(g => g.getAttribute('data-history-place')), [x.hill]);
  const text = textOf(groups[0]);
  assert.match(text, /Renamed Hall/);
  const items = all(groups[0], e => e.hasClass('timeline-item'));
  assert.equal(items.length, 2);
  assert.match(textOf(items[0]), /Feb 3, 2031/);
  assert.match(textOf(items[0]), /Version: Label From Locations/);
  assert.match(textOf(items[1]), /Jan 2, 2030/);
  assert.doesNotMatch(textOf(items[1]), /Version:|null|undefined/);
  assert.match(text, /2 preachings/);
  assert.match(textOf(dom.root), /Preaching history \(2\)/);
  assert.match(textOf(dom.root), /1 location\b/);
}));

test('detail: the location opened from keeps its Current location mark and goes first; a location link opens that history', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: sermonHash(ids.sermon1) + '?loc=' + x.lake });
  await until(() => detailTitle(dom) === 'Alpha Hope Sermon', 'the detail is shown');
  const groups = historyPlaces(dom);
  assert.equal(groups[0].getAttribute('data-history-place'), x.lake);
  assert.match(textOf(groups[0]), /Current location/);
  const hill = groups.find(g => g.getAttribute('data-history-place') === x.hill);
  dom.go(one(hill, e => e.hasClass('history-place-link')).getAttribute('href'));
  await until(() => dom.root.querySelector('.location-history')?.getAttribute('data-location-id') === x.hill, 'Hilltop Hall history');
}));

// ================================================================= location history: version per occasion

test('location history: each occasion is one row holding its date and the version used that day', () => withFixture(async f => {
  // Two occasions at Lakeside Hall for sermon 1, each with its own version.
  f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
    [uuid('f', 20), ids.w1, ids.sermon1, ids.version1, x.lake, '2025-12-07', 'exact']);
  const dom = await mountApp(f, 'owner', { hash: '#/library/places/' + x.lake });
  await until(() => dom.root.querySelector('.history-table'), 'the table is shown');
  const table = dom.root.querySelector('.history-table');
  const heads = all(table, e => e.tag === 'th' && e.getAttribute('scope') === 'col').map(textOf);
  assert.deepEqual(heads, ['Sermon', 'Scripture', 'Latest date and version', 'Times here', 'Sermon notes', 'Actions']);
  const rows = all(table, e => e.tag === 'tr' && e.hasClass('clickable-row'));
  assert.equal(rows.length, 2, 'sermon 1 and the duplicate are preached at Lakeside Hall');
  const findRow = () => all(dom.root.querySelector('.history-table'), e => e.tag === 'tr' && e.hasClass('clickable-row'))
    .find(r => /^Alpha Hope Sermon(?! \()/.test(textOf(r.children[0])));
  const latestCell = one(findRow(), e => e.getAttribute('data-label') === 'Latest date and version');
  assert.equal(all(latestCell, e => e.hasClass('occasion')).length, 1, 'the cell starts with the latest occasion only');
  assert.match(textOf(one(latestCell, e => e.hasClass('ch-earlier'))), /\+1 earlier/);
  one(latestCell, e => e.hasClass('ch-earlier')).dispatch('click');
  const cell = one(findRow(), e => e.getAttribute('data-label') === 'Latest date and version');
  const occasions = all(cell, e => e.hasClass('occasion'));
  // The date and its version are children of the same occasion row, so a wrapped version name can never sit beside another date.
  assert.deepEqual(occasions.map(o => [textOf(one(o, e => e.hasClass('date-entry'))), textOf(one(o, e => e.hasAttribute('data-version-used')))]),
    [['Dec 7, 2025', 'Original Alpha'], ['Jun 1, 2025', 'Short edition']]);
  assert.equal(all(cell, e => e.hasAttribute('data-version-used')).length, 2, 'one version per occasion and no separate version list');
  const dupRow = rows.find(r => /\(copy\)/.test(textOf(r.children[0])));
  assert.deepEqual(all(dupRow, e => e.hasAttribute('data-version-used')).map(textOf), ['Original Alpha']);
}));

test('location history: an occasion with no version is blank, and rows and covers show the versions in the opened dates', () => withFixture(async f => {
  f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?)',
    [uuid('f', 21), ids.w1, x.archived, x.hill, '2025-01-05', 'exact']);
  const dom = await mountApp(f, 'owner', { hash: '#/library/places/' + x.hill });
  await until(() => dom.root.querySelector('.history-table'), 'the table is shown');
  assert.match(textOf(dom.root.querySelector('.history-table')), /Guest notes/);
  assert.equal(all(dom.root, e => e.hasAttribute('data-version-used')).length, 1, 'the archived sermon is hidden until Include archived is on');
  const box = one(dom.root, e => e.hasAttribute('data-include-archived'));
  box.checked = true;
  box.dispatch('change');
  await until(() => all(dom.root, e => e.hasAttribute('data-version-used')).length === 2, 'the archived sermon is listed');
  assert.doesNotMatch(textOf(dom.root.querySelector('.history-table')), /No version|—/, 'an empty version and empty cells are blank');
  const blank = all(dom.root, e => e.hasAttribute('data-version-used')).find(e => !textOf(e));
  assert.ok(blank, 'the occasion with no version keeps an empty version slot');
  // Quick rows and covers no longer carry a "Version:" line: the versions sit in the dates the count pill opens.
  for (const [view, selector] of [['rows', '.ch-rows'], ['covers', '.history-cards-grid']]) {
    dom.go('#/library/places/' + x.hill);
    const switcher = one(dom.root, e => e.getAttribute('data-view-option') === view);
    switcher.dispatch('click');
    await until(() => dom.root.querySelector(selector), view + ' shown');
    assert.doesNotMatch(textOf(dom.root.querySelector(selector)), /Version:|No version|null|undefined/, view + ' has no Version: line or placeholder');
    // Open histories stay open across a view change (B6), so only the closed ones are pressed.
    for (const toggle of all(dom.root.querySelector(selector), e => e.getAttribute('aria-expanded') === 'false')) {
      one(dom.root, e => e.getAttribute('data-toggle') === toggle.getAttribute('data-toggle')).dispatch('click');
    }
    assert.match(textOf(dom.root.querySelector(selector)), /Guest notes/, view + ' shows the version in the opened dates');
    const archivedItem = all(dom.root.querySelector(selector), e => /Archived Hope/.test(textOf(e)) && (e.tag === 'article' || e.tag === 'li'))[0];
    assert.ok(archivedItem, view + ' includes the archived sermon');
    assert.doesNotMatch(textOf(archivedItem), /Version:|No version|null|undefined/, view + ' leaves an occasion with no version blank');
  }
}));


test('location history: the PDF chip says it is the sermon\'s notes, so it is not read as the version used on that date', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: '#/library/places/' + x.lake });
  await until(() => dom.root.querySelector('.history-table'), 'the table is shown');
  dom.app.state.items = dom.app.state.items.map(item => ({ ...item, has_pdf: true }));
  dom.go('#/library/places/' + x.lake);
  const table = dom.root.querySelector('.history-table');
  assert.ok(all(table, e => e.tag === 'th' && e.getAttribute('scope') === 'col').map(textOf).includes('Sermon notes'));
  const sermonRow = all(table, e => e.tag === 'tr' && e.hasClass('clickable-row')).find(r => /^Alpha Hope Sermon(?! \()/.test(textOf(r.children[0])));
  const chip = one(sermonRow, e => e.hasClass('notes-badge'));
  assert.match(textOf(chip), /^Sermon PDF notes$/);
  assert.match(chip.getAttribute('title'), /not necessarily the version used on each date/);
  const versionCell = one(sermonRow, e => e.getAttribute('data-label') === 'Latest date and version');
  assert.equal(all(versionCell, e => e.hasClass('notes-badge')).length, 0, 'the chip is not in the occasions cell');
  assert.deepEqual(all(versionCell, e => e.hasAttribute('data-version-used')).map(textOf), ['Short edition'], 'the version used sits with its date');
  assert.equal(one(sermonRow, e => e.getAttribute('data-label') === 'Sermon notes') === chip.parent, true, 'the chip sits in the Sermon notes cell');
  // Quick rows say "PDF notes" in their detail line (the column is narrow); Covers say "Sermon PDF notes". Both carry the
  // tooltip, and the opened history ends with the same sentence as visible text.
  for (const [view, selector, label] of [['rows', '.ch-rows', 'PDF notes'], ['covers', '.history-cards-grid', 'Sermon PDF notes']]) {
    dom.go('#/library/places/' + x.lake);
    one(dom.root, e => e.getAttribute('data-view-option') === view).dispatch('click');
    await until(() => dom.root.querySelector(selector), view + ' shown');
    const chips = all(dom.root.querySelector(selector), e => e.hasClass('notes-badge'));
    assert.ok(chips.length >= 1 && chips.every(c => textOf(c) === label && /not necessarily the version used on each date/.test(c.getAttribute('title'))), view);
    const toggle = all(dom.root.querySelector(selector), e => e.hasAttribute('data-toggle'))[0];
    if (toggle.getAttribute('aria-expanded') === 'false') one(dom.root, e => e.getAttribute('data-toggle') === toggle.getAttribute('data-toggle')).dispatch('click');
    assert.match(textOf(one(dom.root, e => e.hasClass('ch-notes-note'))), /^A PDF of this sermon's notes is stored\. It is not necessarily the version used on each date\.$/);
  }
}));

// ================================================================= Merge into…

test('merge: Owner, Admin and Editor see Merge into…, a Viewer does not and the server still refuses', () => withFixture(async f => {
  for (const actor of ['owner', 'admin', 'editor']) {
    const dom = await mountApp(f, actor, { hash: sermonHash(x.dup) });
    await until(() => /copy/.test(detailTitle(dom)), actor + ' sees the detail');
    assert.equal(byAction(dom.root, 'merge-sermon').length, 1, actor);
    assert.equal(textOf(byAction(dom.root, 'merge-sermon')[0]).trim(), 'Merge into…');
  }
  const viewer = await mountApp(f, 'viewer', { hash: sermonHash(x.dup) });
  await until(() => /copy/.test(detailTitle(viewer)), 'viewer sees the detail');
  assert.equal(byAction(viewer.root, 'merge-sermon').length, 0);
  assert.match(textOf(viewer.root), /View-only access/);
  const refused = await f.call('POST', f.w(`/sermons/${x.dup}/merge`), 'viewer', { target_sermon_id: ids.sermon1, dry_run: true });
  assert.equal(refused.status, 403);
  for (const layout of ['a', 'c']) {
    const themed = await mountApp(f, 'editor', { hash: sermonHash(x.dup), layout });
    await until(() => /copy/.test(detailTitle(themed)), 'themed editor detail ' + layout);
    assert.equal(themed.document.documentElement.getAttribute('data-layout'), layout);
    assert.equal(byAction(themed.root, 'merge-sermon').length, 1, 'editor sees merge in layout ' + layout);
    const themedViewer = await mountApp(f, 'viewer', { hash: sermonHash(x.dup), layout });
    await until(() => /copy/.test(detailTitle(themedViewer)), 'themed viewer detail ' + layout);
    assert.equal(themedViewer.document.documentElement.getAttribute('data-layout'), layout);
    assert.equal(byAction(themedViewer.root, 'merge-sermon').length, 0, 'viewer sees no merge in layout ' + layout);
    assert.match(textOf(themedViewer.root), /View-only access/);
  }
}));

test('merge: the preview lists what moves, nothing is written until confirm, and confirm lands on the survivor with every location', () => withFixture(async f => {
  const calls = [];
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup), api: realApi(f, 'owner', calls) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  byAction(dom.root, 'merge-sermon')[0].dispatch('click');
  const dialog = openDialog(dom);
  const submit = buttons(dialog, 'Merge sermons')[0];
  const input = one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose');
  const targetValue = () => one(dialog, e => e.getAttribute('name') === 'target_sermon_id').value;
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.ok(submit.hasAttribute('disabled'), 'confirm is disabled before any preview');
  input.dispatch('focus');
  const opts = all(dialog, e => e.getAttribute('role') === 'option');
  assert.deepEqual(opts.map(o => o.getAttribute('data-sermon-id')), [ids.sermon1],
    'not the sermon itself, not an archived one, not another workspace\'s');

  byAction(dialog, 'preview')[0].dispatch('click');
  await settle();
  assert.match(textOf(dialog), /Choose the sermon to merge into/);
  assert.equal(calls.filter(c => /merge/.test(c)).length, 0, 'no request without a choice');

  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
  assert.equal(targetValue(), ids.sermon1);
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'the preview is shown');
  const impact = textOf(one(dialog, e => e.hasClass('impact')));
  assert.match(impact, /Merging “Alpha Hope Sermon \(copy\)” into “Alpha Hope Sermon” will hide “Alpha Hope Sermon \(copy\)”\./);
  assert.match(impact, /move 1 preaching \(Lakeside Hall\) to “Alpha Hope Sermon”/);
  assert.match(impact, /move 1 version: Original Alpha/);
  assert.match(impact, /rename the version “Original Alpha” to “Original Alpha \(Lakeside Hall\)”/);
  assert.match(impact, /add 1 Scripture reference: Psalm 23/);
  assert.match(impact, /not add John 3:16, which “Alpha Hope Sermon” already has/);
  assert.match(impact, /Its old address keeps working/);
  assert.ok(!submit.hasAttribute('disabled'));
  assert.ok(calls.some(c => c.startsWith('POST') && /merge/.test(c) && /"dry_run":true/.test(c)), 'the preview is a dry run');
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 0, 'previewing writes nothing');
  assert.equal(f.db.query('SELECT sermon_id FROM preaching_events WHERE id = ?', [x.eDup])[0].sermon_id, x.dup);

  // Another choice invalidates the preview.
  one(dialog, e => e.hasClass('combo-clear')).dispatch('click');
  assert.ok(submit.hasAttribute('disabled'));
  assert.equal(all(dialog, e => e.hasClass('impact')).length, 0);
  input.dispatch('focus');
  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
  byAction(dialog, 'preview')[0].dispatch('click');
  await until(() => !submit.hasAttribute('disabled'), 'previewed again');

  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => noDialog(dom), 'the merge ran');
  await until(() => dom.hash() === sermonHash(ids.sermon1) && detailTitle(dom) === 'Alpha Hope Sermon', 'the survivor is shown');
  assert.match(textOf(dom.toast), /Merged into “Alpha Hope Sermon”/);
  assert.equal(historyPlaces(dom).length, 3, 'every location, including the moved occasion');
  assert.match(textOf(dom.root), /Preaching history \(4\)/);
  assert.match(textOf(dom.root), /Original Alpha \(Lakeside Hall\)/, 'the moved version keeps its own label, renamed');
  assert.deepEqual(f.auditActions(), ['sermon.merge']);
  assert.equal(f.db.query('SELECT sermon_id FROM preaching_events WHERE id = ?', [x.eDup])[0].sermon_id, ids.sermon1);
}));

test('merge: a confirm that fails with a server error leaves Merge sermons enabled with the choice and preview kept, and a second click completes it', () => withFixture(async f => {
  let failures = 1;
  const calls = [];
  const intercept = (path, init) => {
    if (failures > 0 && init.method === 'POST' && /\/merge$/.test(path) && !/"dry_run":true/.test(init.body || '')) {
      failures--;
      return new Response(JSON.stringify({ error: 'preview_error' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    return null;
  };
  const dom = await mountApp(f, 'editor', { hash: sermonHash(x.dup), api: realApi(f, 'editor', calls, { intercept }) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  const dialog = await previewMerge(dom);
  const submit = buttons(dialog, 'Merge sermons')[0];
  assert.ok(!submit.hasAttribute('disabled'), 'enabled after the preview');
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => /Something went wrong/.test(textOf(dialog)), 'the plain server-error message');
  assert.ok(!submit.hasAttribute('disabled'), 'Merge sermons is usable again, so the user can retry');
  assert.equal(one(dialog, e => e.tag === 'form').getAttribute('aria-busy'), null, 'the form is no longer busy');
  assert.equal(one(dialog, e => e.getAttribute('name') === 'target_sermon_id').value, ids.sermon1, 'the chosen sermon is kept');
  assert.equal(all(dialog, e => e.hasClass('impact')).length, 1, 'and so is its preview');
  assert.ok(!noDialog(dom));
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 0, 'nothing was merged');
  const dryRuns = calls.filter(c => /"dry_run":true/.test(c)).length;
  // Retrying needs no new preview.
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => noDialog(dom), 'the retry merged');
  assert.equal(calls.filter(c => /"dry_run":true/.test(c)).length, dryRuns, 'no second preview was needed');
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 1);
}));

test('merge: a refused merge shows the plain message, keeps the dialog open and moves nothing', () => withFixture(async f => {
  // The server answers the first real merge with sermon_changed (a sermon changed between its read and its write).
  let refuse = true;
  const intercept = (path, init) => {
    if (refuse && init.method === 'POST' && /\/merge$/.test(path) && !/"dry_run":true/.test(init.body || '')) {
      refuse = false;
      return new Response(JSON.stringify({ error: 'sermon_changed' }), { status: 409, headers: { 'content-type': 'application/json' } });
    }
    return null;
  };
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup), api: realApi(f, 'owner', [], { intercept }) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  const dialog = await previewMerge(dom);
  // Someone logs another preaching of the duplicate after the preview was read.
  f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?)',
    [uuid('f', 30), ids.w1, x.dup, x.hill, '2025-11-02', 'exact']);
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => /changed while you were working/.test(textOf(dialog)), 'the error is shown');
  assert.match(textOf(one(dialog, e => e.hasClass('form-error'))), /Show what will change again, then confirm/);
  assert.ok(buttons(dialog, 'Merge sermons')[0].hasAttribute('disabled'), 'sermon_changed disables Merge sermons until a fresh preview');
  assert.equal(all(dialog, e => e.hasClass('impact')).length, 0, 'stale preview is cleared');
  assert.equal(one(dialog, e => e.hasAttribute('data-merge-gate')).hasAttribute('hidden'), false, 'gate hint returns');
  assert.ok(!noDialog(dom), 'the dialog stays open');
  assert.equal(dom.hash(), sermonHash(x.dup), 'still on the duplicate');
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 0);
  assert.equal(f.db.query('SELECT sermon_id FROM preaching_events WHERE id = ?', [x.eDup])[0].sermon_id, x.dup);
  assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [x.dup])[0].deleted_at, null);
  // Previewing again picks up the new occasion and the merge then goes through.
  buttons(dialog, 'Show what will change')[0].dispatch('click');
  await until(() => /move 2 preachings/.test(textOf(dialog)), 'the new plan');
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => noDialog(dom), 'the merge ran');
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 1);
}));

test('merge: confirming without a preview of the chosen target is refused and writes nothing', () => withFixture(async f => {
  const calls = [];
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup), api: realApi(f, 'owner', calls) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  byAction(dom.root, 'merge-sermon')[0].dispatch('click');
  const dialog = openDialog(dom);
  const input = one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose');
  input.dispatch('focus');
  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
  // Enter in the form submits it even though the button is disabled.
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => /Show what will change first/.test(textOf(dialog)), 'asked to preview first');
  assert.ok(buttons(dialog, 'Merge sermons')[0].hasAttribute('disabled'), 'submitting without a preview leaves Merge sermons disabled');
  assert.ok(!noDialog(dom));
  assert.equal(calls.filter(c => /\/merge/.test(c)).length, 0, 'no merge request, not even a dry run');
  assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 0);
  // A preview of one target does not carry over to another.
  f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [uuid('c', 41), ids.w1, 'Other Merge Target']);
  const dom2 = await mountApp(f, 'owner', { hash: sermonHash(x.dup), api: realApi(f, 'owner', calls) });
  await until(() => /copy/.test(detailTitle(dom2)), 'the duplicate detail reloaded');
  byAction(dom2.root, 'merge-sermon')[0].dispatch('click');
  const dialog2 = openDialog(dom2);
  const input2 = one(dialog2, e => e.getAttribute('data-sermon-picker') === 'choose');
  input2.dispatch('focus');
  one(dialog2, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
  buttons(dialog2, 'Show what will change')[0].dispatch('click');
  await until(() => all(dialog2, e => e.hasClass('impact')).length === 1, 'preview shown');
  const dryRunsBeforeSwitch = calls.filter(c => /\/merge/.test(c)).length;
  // Switch directly to a second target sermon without clicking Clear.
  input2.value = 'Other';
  input2.dispatch('input');
  one(dialog2, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === uuid('c', 41)).dispatch('click');
  assert.equal(all(dialog2, e => e.hasClass('impact')).length, 0, 'impact cleared when target changed');
  one(dialog2, e => e.tag === 'form').dispatch('submit');
  await until(() => /Show what will change first/.test(textOf(dialog2)), 'switched target still refused without fresh preview');
  assert.equal(calls.filter(c => /\/merge/.test(c)).length, dryRunsBeforeSwitch, 'no merge request sent for unpreviewed second target');
}));

test('merge: a disabled Merge sermons button says why, and the reason goes away once the preview is shown', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  byAction(dom.root, 'merge-sermon')[0].dispatch('click');
  const dialog = openDialog(dom);
  const gate = one(dialog, e => e.hasAttribute('data-merge-gate'));
  assert.ok(buttons(dialog, 'Merge sermons')[0].hasAttribute('disabled'));
  assert.equal(gate.hasAttribute('hidden'), false, 'the reason is shown while the button is disabled');
  assert.match(textOf(gate), /turns on after you choose a sermon and show what will change/);
  const input = one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose');
  input.dispatch('focus');
  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
  assert.equal(gate.hasAttribute('hidden'), false, 'choosing a target alone does not enable the button');
  buttons(dialog, 'Show what will change')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'preview shown');
  assert.equal(buttons(dialog, 'Merge sermons')[0].hasAttribute('disabled'), false);
  assert.equal(gate.hasAttribute('hidden'), true, 'the reason is hidden once the button is on');
  one(dialog, e => e.hasClass('combo-clear')).dispatch('click');
  assert.ok(buttons(dialog, 'Merge sermons')[0].hasAttribute('disabled'));
  assert.equal(gate.hasAttribute('hidden'), false, 'changing the choice brings the reason back');
}));

test('merge: sermons with the same title are told apart in the shared picker with Last preached at location and preaching count', () => withFixture(async f => {
  f.db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage) VALUES (?,?,?,?)', [uuid('c', 40), ids.w1, 'Alpha Hope Sermon', 'Romans 8']);
  f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, uuid('c', 40), 'Romans 8']);
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  byAction(dom.root, 'merge-sermon')[0].dispatch('click');
  const dialog = openDialog(dom);
  one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose').dispatch('focus');
  const rows = all(dialog, e => e.getAttribute('role') === 'option').map(textOf);
  assert.equal(rows.length, 2);
  assert.ok(rows.some(t => /Alpha Hope Sermon/.test(t) && /Last preached .* at Hilltop Hall/.test(t) && /3 preachings/.test(t) && /John 3:16/.test(t)));
  assert.ok(rows.some(t => /Alpha Hope Sermon/.test(t) && /Not preached yet/.test(t) && /0 preachings/.test(t) && /Romans 8/.test(t)));
}));

test('merge: error text is fixed plain language for each merge refusal', () => {
  assert.match(describeError(new ApiError(409, 'sermon_changed')), /changed while you were working/);
  assert.match(describeError(new ApiError(409, 'target_archived')), /archived/);
  assert.match(describeError(new ApiError(409, 'sermon_merged')), /already merged/);
  assert.match(describeError(new ApiError(400, 'invalid_request', 'target_sermon_id')), /sermon to merge into/);
  assert.match(describeError(new ApiError(404, 'not_found')), /no longer exists/);
  assert.ok(!describeError(new ApiError(409, '<script>x</script>')).includes('<'));
});

test('merge: a target that vanished is a plain not-found message in the dialog', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  const missingId = uuid('c', 99);
  dom.app.state.items = [...dom.app.state.items, { id: missingId, title: 'Vanished Sermon', preachCount: 0, last: null }];
  byAction(dom.root, 'merge-sermon')[0].dispatch('click');
  const dialog = openDialog(dom);
  const input = one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose');
  input.dispatch('focus');
  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === missingId).dispatch('click');
  buttons(dialog, 'Show what will change')[0].dispatch('click');
  await until(() => /no longer exists/.test(textOf(dialog)), 'the not-found message');
  assert.ok(buttons(dialog, 'Merge sermons')[0].hasAttribute('disabled'));
}));

test('merge: stale preview is cleared on preview failure or target_archived/sermon_merged, and in-flight target changes do not leave stale state', () => withFixture(async f => {
  let rejectNextPreview = false;
  let rejectPreviewResolve = null;
  let mergeRefusal = null;
  let holdMerge = null;
  const intercept = (path, init) => {
    if (init.method === 'POST' && /\/merge$/.test(path) && /"dry_run":true/.test(init.body || '')) {
      if (rejectNextPreview) {
        rejectNextPreview = false;
        return new Response(JSON.stringify({ error: 'preview_error' }), { status: 500, headers: { 'content-type': 'application/json' } });
      }
      if (rejectPreviewResolve) {
        const wait = rejectPreviewResolve;
        rejectPreviewResolve = null;
        return wait;
      }
    }
    if (init.method === 'POST' && /\/merge$/.test(path) && !/"dry_run":true/.test(init.body || '')) {
      if (holdMerge) {
        const wait = holdMerge;
        holdMerge = null;
        return wait;
      }
      if (mergeRefusal) {
        const code = mergeRefusal;
        mergeRefusal = null;
        return new Response(JSON.stringify({ error: code }), { status: 409, headers: { 'content-type': 'application/json' } });
      }
    }
    return null;
  };
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup), api: realApi(f, 'owner', [], { intercept }) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  const dialog = await previewMerge(dom);
  const submit = buttons(dialog, 'Merge sermons')[0];
  const gate = one(dialog, e => e.hasAttribute('data-merge-gate'));
  const input = one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose');

  // 1. Failing a second dry-run on an already-previewed target clears the stale preview and disables Merge sermons.
  rejectNextPreview = true;
  buttons(dialog, 'Show what will change')[0].dispatch('click');
  await until(() => /Something went wrong/.test(textOf(dialog)), 'preview error shown');
  assert.ok(submit.hasAttribute('disabled'), 'submit disabled after failed re-preview');
  assert.equal(all(dialog, e => e.hasClass('impact')).length, 0, 'prior impact box cleared');
  assert.equal(gate.hasAttribute('hidden'), false, 'gate hint shown again');

  // 2. target_archived or sermon_merged on confirm also clears the preview and disables Merge sermons.
  for (const code of ['target_archived', 'sermon_merged']) {
    buttons(dialog, 'Show what will change')[0].dispatch('click');
    await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 're-previewed before ' + code);
    mergeRefusal = code;
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => !one(dialog, e => e.hasClass('form-error')).hasAttribute('hidden'), code + ' error shown');
    assert.ok(submit.hasAttribute('disabled'), code + ' disables Merge sermons');
    assert.equal(all(dialog, e => e.hasClass('impact')).length, 0, code + ' clears preview');
    assert.equal(gate.hasAttribute('hidden'), false, code + ' brings gate hint back');
  }

  // 3. Changing selection while preview is in flight suppresses its late rejection.
  let finishPreview;
  rejectPreviewResolve = new Promise(resolve => { finishPreview = resolve; });
  input.dispatch('focus');
  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
  buttons(dialog, 'Show what will change')[0].dispatch('click');
  one(dialog, e => e.hasClass('combo-clear')).dispatch('click');
  finishPreview(new Response(JSON.stringify({ error: 'preview_error' }), { status: 500, headers: { 'content-type': 'application/json' } }));
  await settle();
  assert.equal(one(dialog, e => e.hasClass('form-error')).hasAttribute('hidden'), true, 'stale preview error is ignored after selection changed');

  // 4. While merge confirm is in flight, target picker and preview button are disabled, and a cleared target keeps submit disabled on failure.
  input.dispatch('focus');
  one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
  buttons(dialog, 'Show what will change')[0].dispatch('click');
  await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'preview ready before in-flight confirm');
  let finishMerge;
  holdMerge = new Promise(resolve => { finishMerge = resolve; });
  one(dialog, e => e.tag === 'form').dispatch('submit');
  assert.ok(input.hasAttribute('disabled'), 'picker disabled while confirm is in flight');
  assert.ok(buttons(dialog, 'Show what will change')[0].hasAttribute('disabled'), 'preview button disabled while confirm is in flight');
  input.value = '';
  input.dispatch('input');
  finishMerge(new Response(JSON.stringify({ error: 'preview_error' }), { status: 500, headers: { 'content-type': 'application/json' } }));
  await until(() => !input.hasAttribute('disabled'), 'controls re-enabled after confirm settles');
  assert.ok(submit.hasAttribute('disabled'), 'submit stays disabled when selection changed mid-flight');
}));

test('detail: missing event in preaching_events is ignored safely, and merge impact marks an unknown non-null place_id as Unknown location', () => withFixture(async f => {
  const rewrite = async (path) => {
    const real = await handleRequest(new Request(origin + path, { method: 'GET', headers: { cookie: SESSION_COOKIE + '=' + f.tokens.owner } }), f.env);
    const body = await real.json();
    body.preaching_events = [];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const intercept = path => new RegExp(`/sermons/${ids.sermon1}$`).test(path) ? rewrite(path) : null;
  const dom = await mountApp(f, 'owner', { hash: sermonHash(ids.sermon1), api: realApi(f, 'owner', [], { intercept }) });
  await until(() => detailTitle(dom) === 'Alpha Hope Sermon', 'detail rendered');
  byAction(dom.root, 'edit-event')[0].dispatch('click');
  await settle();
  assert.ok(noDialog(dom), 'missing preaching_event does not open or crash edit dialog');

  // Unknown non-null place_id in merge preview says Unknown location, while null place_id says No location.
  const previewStub = (path, init) => {
    if (init.method === 'POST' && /\/merge$/.test(path) && /"dry_run":true/.test(init.body || '')) {
      return new Response(JSON.stringify({
        events_to_move: [{ id: 'e1', place_id: uuid('a', 99) }, { id: 'e2', place_id: null }],
        versions_to_move: [], references_to_move: [], references_kept_on_source: []
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return null;
  };
  const dom2 = await mountApp(f, 'owner', { hash: sermonHash(x.dup), api: realApi(f, 'owner', [], { intercept: previewStub }) });
  await until(() => /copy/.test(detailTitle(dom2)), 'dup rendered');
  const dialog2 = await previewMerge(dom2);
  const impactText = textOf(one(dialog2, e => e.hasClass('impact')));
  assert.match(impactText, /Unknown location, No location/);
}));


test('merge: the preview opens with what is hidden and that nothing is deleted, ahead of the list of what moves', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup) });
  await until(() => /copy/.test(detailTitle(dom)), 'the duplicate detail');
  const dialog = await previewMerge(dom);
  const kids = one(dialog, e => e.hasClass('impact')).children;
  const list = kids.findIndex(e => e.tag === 'ul');
  assert.ok(list >= 3, 'the list of changes is after the summary');
  assert.match(textOf(kids[0]), /will hide “Alpha Hope Sermon \(copy\)”\. Its old address keeps working and opens “Alpha Hope Sermon”/);
  assert.match(textOf(kids[1]), /Nothing is deleted/);
  assert.equal(all(kids[list], e => /hide|Nothing is deleted|old address/.test(textOf(e))).length, 0, 'the list holds only what moves');
  assert.match(textOf(kids[list]), /move 1 preaching/);
}));

test('a merged-away sermon is neither listed in the Library nor found by search, and its old address opens the survivor for an Owner on any tab', () => withFixture(async f => {
  const search = async () => JSON.stringify((await f.call('GET', f.w('/search?q=' + encodeURIComponent('John 3:16')), 'owner')).json);
  assert.ok((await search()).includes(x.dup), 'before the merge the duplicate is found (so this check can fail)');
  const merged = await f.call('POST', f.w('/sermons/' + x.dup + '/merge'), 'owner', { target_sermon_id: ids.sermon1 });
  assert.equal(merged.status, 200);
  const after = await search();
  assert.ok(!after.includes(x.dup), 'search no longer returns the merged-away sermon');
  assert.ok(after.includes(ids.sermon1), 'the survivor is still found');
  const library = await mountApp(f, 'owner', { hash: '#/library' });
  await until(() => all(library.root, e => e.hasAttribute('data-location-card')).length > 0, 'the Library is shown');
  assert.ok(!library.app.state.items.some(item => item.id === x.dup), 'the Library list leaves the merged-away sermon out');
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup) + '?tab=notes&q=hope' });
  await until(() => detailTitle(dom) === 'Alpha Hope Sermon', 'the survivor is shown');
  assert.deepEqual(dom.replaced, [sermonHash(ids.sermon1) + '?tab=notes&q=hope']);
  assert.match(textOf(dom.toast), /That address belonged to a sermon that was merged\. Showing “Alpha Hope Sermon”/);
  assert.doesNotMatch(textOf(dom.root), /\(copy\)/);
}));

// ================================================================= merged (old) sermon address

test('a merged sermon\'s old address opens the surviving sermon with no error and replaces the address', () => withFixture(async f => {
  const merged = await f.call('POST', f.w(`/sermons/${x.dup}/merge`), 'owner', { target_sermon_id: ids.sermon1 });
  assert.equal(merged.status, 200);
  const dom = await mountApp(f, 'owner', { hash: sermonHash(x.dup) + '?loc=' + x.lake });
  await until(() => detailTitle(dom) === 'Alpha Hope Sermon', 'the survivor is shown');
  assert.deepEqual(dom.replaced, [sermonHash(ids.sermon1) + '?loc=' + x.lake], 'the address is replaced, keeping the location context');
  assert.equal(dom.hash(), sermonHash(ids.sermon1) + '?loc=' + x.lake);
  assert.doesNotMatch(textOf(dom.root), /Sermon not found|could not be loaded/);
  assert.match(textOf(dom.toast), /merged\. Showing “Alpha Hope Sermon”/);
  assert.equal(historyPlaces(dom)[0].getAttribute('data-history-place'), x.lake, 'the location from the old address is still the current one');
  assert.equal(historyPlaces(dom).length, 3);
  assert.equal(byAction(dom.root, 'merge-sermon').length, 1);
  // Reloading the survivor's own address is not a redirect.
  const again = await mountApp(f, 'owner', { hash: sermonHash(ids.sermon1) });
  await until(() => detailTitle(again) === 'Alpha Hope Sermon', 'the survivor');
  assert.deepEqual(again.replaced, []);
  assert.equal(again.toast.textContent, '');
}));

test('an unmerged duplicate is a live sermon: it opens as its own page for an Owner, with no redirect notice, and the merged-away address does redirect', () => withFixture(async f => {
  const live = await mountApp(f, 'owner', { hash: sermonHash(x.dup) });
  await until(() => /copy/.test(detailTitle(live)), 'the live duplicate opens as itself');
  assert.deepEqual(live.replaced, [], 'a live address is not redirected');
  assert.equal(live.toast.textContent, '', 'and shows no notice');
  assert.equal(byAction(live.root, 'merge-sermon').length, 1, 'the Owner can merge it');
  const merged = await f.call('POST', f.w(`/sermons/${x.dup}/merge`), 'owner', { target_sermon_id: ids.sermon1 });
  assert.equal(merged.status, 200);
  const after = await mountApp(f, 'owner', { hash: sermonHash(x.dup) });
  await until(() => detailTitle(after) === 'Alpha Hope Sermon', 'the same address now opens the survivor');
  assert.deepEqual(after.replaced, [sermonHash(ids.sermon1)]);
  assert.match(textOf(after.toast), /merged\. Showing/);
  assert.ok(noDialog(after), 'no dialog is left open over the survivor');
}));

test('a merged address in another workspace, or one that never existed, is still the plain not-found page', () => withFixture(async f => {
  for (const id of [ids.sermon2, uuid('c', 77)]) {
    const dom = await mountApp(f, 'owner', { hash: sermonHash(id) });
    await until(() => /Sermon not found/.test(textOf(dom.root)), 'not found for ' + id);
    assert.deepEqual(dom.replaced, []);
  }
}));

// The visual states are run by Office with no memory of earlier states, but view choices are saved to the account of
// the preview user. A state that expects something only the Table view renders must therefore choose Table itself.
test('visual states that expect the history table or the version column choose Table first, and the stated count is right', async () => {
  const { readFile } = await import('node:fs/promises');
  const doc = await readFile(`${root}docs/qa/visual-states.md`, 'utf8');
  const lines = doc.split('```text')[1].split('```')[0].split('\n').filter(line => line.includes(' = navigate '));
  // fresh, slow and save-error start from the seeded data with no saved view choice, so only the shared databases matter.
  const tableOnly = lines.filter(line => /preview=(default|viewer)&/.test(line) && /-> expect .*(\.history-table|\[data-version-used\])/.test(line));
  assert.ok(tableOnly.length >= 6, 'the version column and click-through states are in the list');
  for (const line of tableOnly) {
    const [steps] = line.split(' -> expect ');
    assert.match(steps, /click \[data-view-option=table\]/, `${line.split(' = ')[0]} chooses Table before it expects the table`);
  }
  assert.match(doc, new RegExp(`\\b${lines.length} states, run against`), 'the "How these were verified" count matches the state list');
});

// The visual review only sees what a state captures, so each state the acceptance names must exist, and the
// click-through from the detail must reach a different location history for each location the sermon was preached at.
test('visual states cover the merge flow, the Viewer, the merged address and a click-through to every location history', async () => {
  const { readFile } = await import('node:fs/promises');
  const doc = await readFile(`${root}docs/qa/visual-states.md`, 'utf8');
  const lines = doc.split('```text')[1].split('```')[0].split('\n').filter(line => line.includes(' = navigate '));
  const byName = new Map(lines.map(line => [line.split(' = ')[0], line]));
  for (const name of ['merge-sermon-dialog', 'merge-sermon-preview', 'merge-sermon-confirmed', 'merge-sermon-error', 'viewer-detail-no-merge', 'merged-address-opens-survivor', 'detail-locations',
    'viewer-merged-address-opens-survivor', 'editor-detail-merge-action', 'editor-merge-sermon-preview', 'editor-merge-sermon-confirmed']) {
    assert.ok(byName.has(name), `${name} is a visual state`);
  }
  assert.match(byName.get('viewer-detail-no-merge'), /preview=viewer&/);
  for (const name of ['editor-detail-merge-action', 'editor-merge-sermon-preview', 'editor-merge-sermon-confirmed']) assert.match(byName.get(name), /preview=editor&/, name);
  // The merge states start from the live duplicate, never from the sermon that is already merged.
  for (const name of ['merge-sermon-dialog', 'merge-sermon-preview', 'merge-sermon-confirmed', 'merge-sermon-error', 'viewer-detail-no-merge', 'editor-detail-merge-action']) {
    assert.match(byName.get(name), new RegExp(`#/sermons/${PREVIEW_DUPLICATE_SERMON_ID} `), `${name} starts on the unmerged duplicate`);
  }
  // A failed confirm must be reachable (the preview works) and must show the confirm button usable again.
  const error = byName.get('merge-sermon-error');
  assert.match(error, /preview=save-error&/);
  assert.match(error, /click \[data-action=preview\] ;; wait \[data-impact\] ;; click \[data-dialog=merge-sermon\] \[data-action=submit\] ;; wait \[data-dialog=merge-sermon\] \.form-error:not\(\[hidden\]\) ;; wait \[data-dialog=merge-sermon\] \[data-action=submit\]:not\(\[disabled\]\)/);
  // The old address is opened directly (Office's capture follows only the first navigate), as an Owner and as a Viewer, and the capture
  // waits for the toast and for the survivor's title, so the state shows the survivor, never the live draft.
  const toastWait = /wait #toast:has-text\("That address belonged"\) ;; wait #sermon-title:text-is\("Grace Enough for Today"\) -> expect #toast:has-text\("That address belonged"\)$/;
  for (const [name, fixture] of [['merged-address-opens-survivor', 'default'], ['viewer-merged-address-opens-survivor', 'viewer']]) {
    const line = byName.get(name);
    assert.ok(line.includes(`preview=${fixture}&`) && line.includes(`#/sermons/${PREVIEW_MERGED_SERMON_ID} ;; wait #toast`), `${name} opens the merged address as the ${fixture} fixture`);
    assert.match(line, toastWait, name);
    assert.ok(!line.includes(PREVIEW_DUPLICATE_SERMON_ID), `${name} never opens the live draft`);
  }
  for (const name of ['library-sort-recent', 'search-merged-sermon-absent', 'search-live-duplicate-listed', 'search-merged-reference-survivor', 'merged-address-opens-survivor-notes']) assert.ok(byName.has(name), `${name} is a visual state`);
  assert.ok(byName.get('merged-address-opens-survivor-notes').includes(`#/sermons/${PREVIEW_MERGED_SERMON_ID}?tab=notes&q=grace ;; wait #toast:has-text("That address belonged")`), 'the notes-tab redirect state opens the merged address, never the live draft');
  // Office's capture ignores every navigate after the first, so a state must not rely on a second one.
  for (const [name, line] of byName) assert.equal(line.split(' ;; navigate ').length, 1, `${name} has one navigate`);
  assert.ok(!byName.has('merge-then-old-address'), 'a state that needs a second navigation cannot be captured');
  for (const name of ['merge-sermon-confirmed', 'editor-merge-sermon-confirmed']) assert.match(byName.get(name), /wait #sermon-title:text-is\("Grace Enough for Today"\)/, `${name} waits for the survivor's address`);
  const placeIds = new Set();
  for (const place of ['riverbend', 'lakeside', 'hilltop']) {
    const link = byName.get(`detail-location-link-${place}`);
    assert.ok(link, `detail-location-link-${place} is a visual state`);
    const [, id] = link.match(/click \[data-history-place=([0-9a-f-]+)\] \.history-place-link/);
    placeIds.add(id);
    assert.match(link, /-> expect \[data-view=location-history\]/, `${place} link ends on a location history`);
    const hover = byName.get(`detail-location-hover-${place}`);
    assert.ok(hover?.includes(`hover [data-history-place=${id}] .history-place-link`), `detail-location-hover-${place} hovers the same link`);
  }
  assert.equal(placeIds.size, 3, 'each click-through targets a different location');
});

// ================================================================= more than one page of places (P1b pager)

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

const pagedApi = (f, actor, calls = []) => createApi({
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
    api: pagedApi(f, 'owner'), root, headerRoot: document.make('header'), announcer: document.make('div'), toastRoot: document.make('div'),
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

test('more than 500 locations: Library, the Add preaching picker and a place page see every one', async () => {
  const f = await fixture();
  try {
    seedManyPlaces(f);
    const total = EXTRA + 2; // Harbor Chapel from the fixture, the 520 annexes and Zion Hall
    const first = (await f.call('GET', `/api/workspaces/${ids.w1}/places`, 'owner')).json;
    assert.equal(first.places.length, 500, 'the API pages at 500');
    assert.equal(typeof first.next_cursor, 'string');
    assert.ok(!first.places.some(p => p.id === ZION), 'Zion Hall is not on the first page');

    const calls = [];
    const client = data.createLibraryClient(pagedApi(f, 'owner', calls), ids.w1);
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

    dom.go(`#/library/places/${ZION}`);
    const history = one(dom.root, e => e.getAttribute('data-view') === 'location-history', 'Zion Hall opens its history, not Location not found');
    assert.equal(history.getAttribute('data-location-id'), ZION);
    assert.match(textOf(history), /Alpha Hope Sermon/);
    assert.doesNotMatch(textOf(dom.root), /Location not found/);

    assert.equal(all(history, e => e.getAttribute('data-action') === 'edit-location').length, 1, 'an Owner sees Edit location on a place past the first page');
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
    const real = pagedApi(f, 'owner');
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
    await dom.app.idle(); // the Tags section's own read (T4) must finish before the document goes
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});
