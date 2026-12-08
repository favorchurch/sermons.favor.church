import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';
import { defaultGrouping, groupKey } from '../src/catalog/grouping.ts';
import { RESULT_CAP } from '../src/catalog/api.ts';

// All Sermons list and timeline (docs/all-sermons.md). Synthetic data only.

const uuid = (kind, n) => `${kind}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const S = n => uuid('c5', n), P = n => uuid('e5', n), E = n => uuid('f5', n), T = n => uuid('a5', n);
const LIST = '/all-sermons', TIMELINE = '/all-sermons/timeline';

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}
const get = (f, path, who = 'viewer') => f.call('GET', f.w(path), who);
const sermon = (f, n, title, extra = {}) => f.db.execute(
  'INSERT INTO sermons(id,workspace_id,title,archived_at,deleted_at,created_at) VALUES (?,?,?,?,?,?)',
  [S(n), ids.w1, title, extra.archived ?? null, extra.deleted ?? null, extra.created ?? '2026-01-01 00:00:00']);
const refs = (f, n, ...texts) => texts.forEach((text, i) => f.db.execute(
  'INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,?,?)', [ids.w1, S(n), i, text]));
let eventSeq = 100;
const preach = (f, n, on, extra = {}) => f.db.execute(
  'INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision,raw_date,created_at) VALUES (?,?,?,?,?,?,?,?)',
  [extra.id ?? E(++eventSeq), ids.w1, S(n), extra.place ?? null, on, extra.precision ?? (on ? 'exact' : 'unknown'), extra.raw ?? null,
    extra.created ?? '2026-01-01 00:00:00']);
const place = (f, n, name) => f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [P(n), ids.w1, name]);
const tag = (f, n, name) => f.db.execute('INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,?,?)', [T(n), ids.w1, name, name.toLowerCase()]);
const tagOn = (f, sermonN, tagN, status = 'manual', position = 0) => f.db.execute(
  'INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,?,?)', [ids.w1, S(sermonN), T(tagN), status, position]);
/** Adds n undated preachings of sermon1 (the fixture's) so the workspace has exactly `total` of them. */
function topUp(f, total) {
  const have = f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE workspace_id = ?', [ids.w1])[0].n;
  for (let i = have; i < total; i++) f.db.execute(
    'INSERT INTO preaching_events(id,workspace_id,sermon_id,preached_on,date_precision) VALUES (?,?,?,NULL,?)', [uuid('f9', i), ids.w1, ids.sermon1, 'unknown']);
}
const titles = res => res.json.sermons.map(s => s.title);

// ---------------------------------------------------------------------------------------
// Grouping (pure)
// ---------------------------------------------------------------------------------------

test('default grouping: under 40 year, 40 to 200 month, over 200 week', () => {
  const at = n => defaultGrouping(n);
  assert.deepEqual([0, 1, 39, 40, 200, 201, 5000].map(at), ['year', 'year', 'year', 'month', 'month', 'week', 'week']);
});

test('group keys follow the grouping and the date precision, with ISO weeks', () => {
  assert.equal(groupKey('year', '2026-03-09', 'exact'), '2026');
  assert.equal(groupKey('year', '2026-01-01', 'year'), '2026');
  assert.equal(groupKey('month', '2026-03-09', 'exact'), '2026-03');
  assert.equal(groupKey('month', '2026-03-01', 'month'), '2026-03');
  assert.equal(groupKey('month', '2026-01-01', 'year'), null);
  assert.equal(groupKey('week', '2026-03-09', 'exact'), '2026-W11');
  assert.equal(groupKey('week', '2026-03-01', 'month'), null);
  assert.equal(groupKey('week', '2026-03-09', 'needs_review'), '2026-W11');
  for (const grouping of ['year', 'month', 'week']) {
    assert.equal(groupKey(grouping, null, 'unknown'), null);
    assert.equal(groupKey(grouping, '2026-03-09', 'unknown'), null);
  }
  // ISO year edges: the week belongs to the year that holds its Thursday.
  assert.equal(groupKey('week', '2026-01-01', 'exact'), '2026-W01');
  assert.equal(groupKey('week', '2024-12-30', 'exact'), '2025-W01');
  assert.equal(groupKey('week', '2027-01-01', 'exact'), '2026-W53');
  assert.equal(groupKey('week', '2027-01-04', 'exact'), '2027-W01');
  assert.equal(groupKey('week', '2026-03-08', 'exact'), '2026-W10'); // Sunday closes week 10
});

// ---------------------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------------------

test('every member role may read both endpoints; no session is 401 and a non-member gets the bare 404', () => withFixture(async f => {
  for (const who of ['owner', 'admin', 'editor', 'viewer']) {
    assert.equal((await get(f, LIST, who)).status, 200, who);
    assert.equal((await get(f, TIMELINE, who)).status, 200, who);
  }
  assert.equal((await f.call('GET', f.w(LIST), null)).status, 401);
  const outsider = await get(f, LIST, 'outsider');
  assert.equal(outsider.status, 404);
  assert.ok(!outsider.text.includes('Alpha'));
  assert.equal((await f.call('POST', f.w(LIST), 'owner', {})).status, 404);
}));

// ---------------------------------------------------------------------------------------
// List rows
// ---------------------------------------------------------------------------------------

test('a row carries title, scripture, times preached, every location, active tags and the last preached date', () => withFixture(async f => {
  place(f, 1, 'Zion Hall'); place(f, 2, 'annex');
  sermon(f, 1, 'Grace Abounds'); refs(f, 1, 'Romans 5:20', 'John 1:16');
  preach(f, 1, '2024-05-05', { place: P(1) });
  preach(f, 1, '2025-06-01', { place: P(2) });
  preach(f, 1, '2025-06-08', { place: P(2) });
  preach(f, 1, '2023-01-01', { precision: 'year' });
  preach(f, 1, null);
  tag(f, 1, 'Grace'); tag(f, 2, 'Hope'); tag(f, 3, 'Hidden'); tag(f, 4, 'Gone'); tag(f, 5, 'Accepted');
  tagOn(f, 1, 2, 'manual', 0); tagOn(f, 1, 5, 'accepted', 1); tagOn(f, 1, 3, 'hidden', 2); tagOn(f, 1, 4, 'removed', 3);
  const res = await get(f, LIST + '?tag_id=' + T(2));
  assert.equal(res.status, 200);
  assert.equal(res.json.sermons.length, 1);
  assert.deepEqual(res.json.sermons[0], {
    id: S(1), sermon_id: S(1), title: 'Grace Abounds', series_name: null, scripture_references: ['Romans 5:20', 'John 1:16'],
    times_preached: 5, last_preached_on: '2025-06-08', last_date_precision: 'exact',
    last_preached: { event_id: E(103), date: '2025-06-08', precision: 'exact', place_id: P(2), place_name: 'annex' },
    locations: [{ place_id: P(2), name: 'annex' }, { place_id: P(1), name: 'Zion Hall' }],
    tags: [{ id: T(2), name: 'Hope', status: 'manual' }, { id: T(5), name: 'Accepted', status: 'accepted' }],
    archived: false, archived_at: null, created_at: '2026-01-01 00:00:00'
  });
}));

test('a sermon with no preachings is listed with zero, no last date and no locations', () => withFixture(async f => {
  sermon(f, 1, 'Fresh');
  const row = (await get(f, LIST)).json.sermons.find(s => s.title === 'Fresh');
  assert.equal(row.times_preached, 0);
  assert.equal(row.last_preached_on, null);
  assert.equal(row.last_date_precision, null);
  assert.equal(row.last_preached, null);
  assert.equal(row.sermon_id, row.id);
  assert.deepEqual([row.locations, row.tags, row.scripture_references], [[], [], []]);
}));

test('an undated-only sermon has no last date, and a dated one ignores its undated preachings', () => withFixture(async f => {
  sermon(f, 1, 'Undated'); preach(f, 1, null); preach(f, 1, null);
  sermon(f, 2, 'Mixed'); preach(f, 2, null); preach(f, 2, '2022-02-02');
  const rows = Object.fromEntries((await get(f, LIST)).json.sermons.map(s => [s.title, s]));
  assert.equal(rows.Undated.times_preached, 2);
  assert.equal(rows.Undated.last_preached_on, null);
  assert.equal(rows.Undated.last_preached, null);
  assert.equal(rows.Mixed.last_preached_on, '2022-02-02');
}));

test('deleted, merged-away and other-workspace sermons and their preachings never appear or count', () => withFixture(async f => {
  sermon(f, 1, 'Live'); preach(f, 1, '2025-01-05');
  sermon(f, 2, 'Deleted', { deleted: '2026-02-02 00:00:00' }); preach(f, 2, '2025-01-12');
  sermon(f, 3, 'Source'); preach(f, 3, '2025-01-19');
  sermon(f, 4, 'Survivor'); preach(f, 4, '2025-01-26');
  const merged = await f.call('POST', f.w('/sermons/' + S(3) + '/merge'), 'editor', { target_sermon_id: S(4) });
  assert.equal(merged.status, 200);
  const list = await get(f, LIST + '?archived=include');
  assert.deepEqual(titles(list).sort(), ['Alpha Hope Sermon', 'Live', 'Survivor']);
  assert.equal(list.json.sermons.find(s => s.title === 'Survivor').times_preached, 2);
  // fixture's own event + Live + Survivor's two (its own and the one moved by the merge)
  assert.equal(list.json.total_preachings, 4);
  const timeline = await get(f, TIMELINE + '?archived=include');
  assert.equal(timeline.json.entries.length, 4);
  assert.ok(timeline.json.entries.every(e => ['Alpha Hope Sermon', 'Live', 'Survivor'].includes(e.title)));
  assert.ok(!list.text.includes('Beta Secret'));
  // An active merge row alone hides the source even if deleted_at were not set.
  f.db.execute('UPDATE sermons SET deleted_at = NULL WHERE id = ?', [S(3)]);
  assert.ok(!titles(await get(f, LIST + '?archived=include')).includes('Source'));
  // Unmerge brings it back.
  const merge = f.db.query('SELECT id FROM sermon_merges')[0].id;
  assert.equal((await f.call('POST', f.w('/sermon-merges/' + merge + '/unmerge'), 'editor', {})).status, 200);
  assert.ok(titles(await get(f, LIST + '?archived=include')).includes('Source'));
}));

test('archived sermons appear and count only with archived=include', () => withFixture(async f => {
  sermon(f, 1, 'Old', { archived: '2026-02-02 00:00:00' }); preach(f, 1, '2020-01-05'); preach(f, 1, '2020-01-12');
  const hidden = await get(f, LIST);
  assert.deepEqual(titles(hidden), ['Alpha Hope Sermon']);
  assert.equal(hidden.json.total_preachings, 1);
  assert.equal((await get(f, TIMELINE)).json.entries.length, 1);
  const shown = await get(f, LIST + '?archived=include');
  assert.deepEqual(titles(shown).sort(), ['Alpha Hope Sermon', 'Old']);
  assert.equal(shown.json.sermons.find(s => s.title === 'Old').archived, true);
  assert.equal(shown.json.total_preachings, 3);
  const entries = (await get(f, TIMELINE + '?archived=include')).json.entries;
  assert.equal(entries.length, 3);
  assert.equal(entries.find(e => e.title === 'Old').sermon_archived, true);
}));

// ---------------------------------------------------------------------------------------
// Sorting and validation
// ---------------------------------------------------------------------------------------

async function sortFixture(f) {
  sermon(f, 1, 'banana', { created: '2026-03-01 00:00:00' }); refs(f, 1, 'Psalm 23'); preach(f, 1, '2025-01-05'); preach(f, 1, '2025-02-02'); preach(f, 1, '2025-03-02');
  sermon(f, 2, 'Cherry', { created: '2026-02-01 00:00:00' }); refs(f, 2, 'acts 2'); preach(f, 2, '2024-01-07');
  sermon(f, 3, 'apple', { created: '2026-04-01 00:00:00' }); preach(f, 3, '2026-01-04'); preach(f, 3, null);
  sermon(f, 4, 'Date', { created: '2026-05-01 00:00:00' });
  f.db.execute('DELETE FROM preaching_events WHERE id = ?', [ids.event1]);
  f.db.execute('DELETE FROM sermons WHERE id = ?', [ids.sermon1]);
}

test('sort and dir order rows, with missing values last in both directions', () => withFixture(async f => {
  await sortFixture(f);
  const order = async q => titles(await get(f, LIST + q));
  assert.deepEqual(await order(''), ['apple', 'banana', 'Cherry', 'Date']); // last_preached desc, none last
  assert.deepEqual(await order('?sort=last_preached&dir=asc'), ['Cherry', 'banana', 'apple', 'Date']);
  assert.deepEqual(await order('?sort=title'), ['apple', 'banana', 'Cherry', 'Date']);
  assert.deepEqual(await order('?sort=title&dir=desc'), ['Date', 'Cherry', 'banana', 'apple']);
  assert.deepEqual(await order('?sort=times_preached'), ['banana', 'apple', 'Cherry', 'Date']);
  assert.deepEqual(await order('?sort=times_preached&dir=asc'), ['Date', 'Cherry', 'apple', 'banana']);
  assert.deepEqual(await order('?sort=scripture'), ['Cherry', 'banana', 'apple', 'Date']); // acts 2, Psalm 23, then none
  assert.deepEqual(await order('?sort=scripture&dir=desc'), ['banana', 'Cherry', 'apple', 'Date']);
  assert.deepEqual(await order('?sort=created'), ['Date', 'apple', 'banana', 'Cherry']);
  assert.deepEqual(await order('?sort=created&dir=asc'), ['Cherry', 'banana', 'apple', 'Date']);
  const res = await get(f, LIST + '?sort=title');
  assert.equal(res.json.sort, 'title');
  assert.equal(res.json.dir, 'asc');
}));

test('unknown sort, dir, archived, grouping and malformed tag filters are 400', () => withFixture(async f => {
  for (const path of [LIST, TIMELINE]) {
    for (const q of ['sort=bogus', 'dir=up', 'archived=only', 'archived=yes', 'archived=', 'tag_id=nope', 'tag_id=' + T(1) + ',', 'sort=']) {
      const res = await get(f, path + '?' + q);
      assert.equal(res.status, 400, path + '?' + q);
      assert.equal(res.json.error, 'invalid_request');
    }
  }
  assert.equal((await get(f, TIMELINE + '?grouping=day')).status, 400);
  assert.equal((await get(f, TIMELINE + '?sort=title')).status, 400);
  assert.equal((await get(f, LIST + '?tag_id=' + Array.from({ length: 21 }, (_, i) => T(i + 1)).join(','))).status, 400);
  assert.equal((await get(f, LIST + '?sort=title&dir=desc&archived=include&tag_id=' + T(1))).status, 200);
}));

// ---------------------------------------------------------------------------------------
// Tag filter
// ---------------------------------------------------------------------------------------

test('the tag filter is AND over active tags; hidden and removed tags never satisfy it', () => withFixture(async f => {
  tag(f, 1, 'Grace'); tag(f, 2, 'Hope'); tag(f, 3, 'Joy');
  sermon(f, 1, 'Both'); tagOn(f, 1, 1); tagOn(f, 1, 2, 'accepted', 1);
  sermon(f, 2, 'OnlyGrace'); tagOn(f, 2, 1);
  sermon(f, 3, 'HiddenHope'); tagOn(f, 3, 1); tagOn(f, 3, 2, 'hidden', 1);
  sermon(f, 4, 'RemovedHope'); tagOn(f, 4, 1); tagOn(f, 4, 2, 'removed', 1);
  sermon(f, 5, 'Plain');
  const run = async q => titles(await get(f, LIST + '?sort=title&' + q));
  assert.deepEqual(await run('tag_id=' + T(1)), ['Both', 'HiddenHope', 'OnlyGrace', 'RemovedHope']);
  assert.deepEqual(await run('tag_id=' + T(2)), ['Both']);
  assert.deepEqual(await run(`tag_id=${T(1)}&tag_id=${T(2)}`), ['Both']);
  assert.deepEqual(await run(`tag_id=${T(1)},${T(2)}`), ['Both']);
  assert.deepEqual(await run(`tag_id=${T(2)}&tag_id=${T(2)}`), ['Both']);
  assert.deepEqual(await run(`tag_id=${T(1)}&tag_id=${T(3)}`), []);
  assert.deepEqual(await run('tag_id=' + T(99)), []); // a tag that does not exist matches nothing
  const timeline = await get(f, TIMELINE + '?tag_id=' + T(2));
  assert.deepEqual(timeline.json.entries.map(e => e.title), []);
  preach(f, 1, '2025-05-04');
  assert.deepEqual((await get(f, TIMELINE + '?tag_id=' + T(2))).json.entries.map(e => e.title), ['Both']);
  assert.deepEqual((await get(f, TIMELINE + '?tag_id=' + T(3))).json.entries, []);
}));

test('tag=<name> filters by tag name, ignoring case and spacing, AND across names and with tag_id', () => withFixture(async f => {
  tag(f, 1, 'Grace'); tag(f, 2, 'Hope in God'); tag(f, 3, 'Joy, Peace');
  sermon(f, 1, 'Both'); tagOn(f, 1, 1); tagOn(f, 1, 2, 'accepted', 1);
  sermon(f, 2, 'OnlyGrace'); tagOn(f, 2, 1);
  sermon(f, 3, 'HiddenHope'); tagOn(f, 3, 1); tagOn(f, 3, 2, 'hidden', 1);
  sermon(f, 4, 'RemovedHope'); tagOn(f, 4, 1); tagOn(f, 4, 2, 'removed', 1);
  sermon(f, 5, 'Commas'); tagOn(f, 5, 3);
  sermon(f, 6, 'Plain');
  const q = (...pairs) => '?sort=title&' + pairs.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const run = async (...pairs) => titles(await get(f, LIST + q(...pairs)));
  assert.deepEqual(await run(['tag', 'grace']), ['Both', 'HiddenHope', 'OnlyGrace', 'RemovedHope']);
  assert.deepEqual(await run(['tag', 'GRACE']), ['Both', 'HiddenHope', 'OnlyGrace', 'RemovedHope']);
  assert.deepEqual(await run(['tag', '  hope   in  god ']), ['Both']); // hidden and removed never satisfy it
  assert.deepEqual(await run(['tag', 'Grace'], ['tag', 'Hope in God']), ['Both']);
  assert.deepEqual(await run(['tag', 'Grace'], ['tag', 'grace']), ['Both', 'HiddenHope', 'OnlyGrace', 'RemovedHope']);
  assert.deepEqual(await run(['tag', 'Grace'], ['tag_id', T(2)]), ['Both']);
  assert.deepEqual(await run(['tag', 'Hope in God'], ['tag_id', T(2)]), ['Both']);
  assert.deepEqual(await run(['tag', 'Hope in God'], ['tag_id', T(1)]), ['Both']);
  assert.deepEqual(await run(['tag', 'Joy, Peace']), ['Commas']); // a comma belongs to the name
  assert.deepEqual(await run(['tag', 'Joy']), []);
  assert.deepEqual(await run(['tag', 'Nothing']), []);
  assert.deepEqual(await run(['tag', 'Grace'], ['tag', 'Nothing']), []);
  assert.deepEqual((await get(f, TIMELINE + '?tag=' + encodeURIComponent('hope in god'))).json.entries, []);
  preach(f, 1, '2025-05-04');
  preach(f, 2, '2025-05-11');
  assert.deepEqual((await get(f, TIMELINE + '?tag=' + encodeURIComponent('Hope in God'))).json.entries.map(e => e.title), ['Both']);
  assert.deepEqual((await get(f, TIMELINE + '?tag=grace&tag=' + encodeURIComponent('hope in god'))).json.entries.map(e => e.title), ['Both']);
  assert.equal((await get(f, TIMELINE + '?tag=grace')).json.entries.length, 2);
  // the grouping total ignores the tag filter
  assert.equal((await get(f, LIST + '?tag=Nothing')).json.total_preachings, 3);
  for (const bad of ['', '   ', 'x'.repeat(41), 'a\tb', 'a\nb']) {
    for (const path of [LIST, TIMELINE]) {
      const res = await get(f, path + '?tag=' + encodeURIComponent(bad));
      assert.equal(res.status, 400, JSON.stringify(bad));
      assert.deepEqual(res.json, { error: 'invalid_request', field: 'tag' });
    }
  }
  const many = Array.from({ length: 21 }, (_, i) => 'tag' + i).map(n => 'tag=' + n).join('&');
  assert.equal((await get(f, LIST + '?' + many)).status, 400);
  assert.equal((await get(f, LIST + '?' + many.split('&').slice(0, 20).join('&'))).status, 200);
}));

test('tag=<name> folds the name the way tags are stored (NFKC, case)', () => withFixture(async f => {
  tag(f, 1, 'Grace'); tag(f, 2, '1st John');
  sermon(f, 1, 'A'); tagOn(f, 1, 1);
  sermon(f, 2, 'B'); tagOn(f, 2, 2);
  const run = async name => titles(await get(f, LIST + '?tag=' + encodeURIComponent(name)));
  assert.deepEqual(await run('\uFF27\uFF52\uFF41\uFF43\uFF45'), ['A']); // fullwidth "Grace"
  assert.deepEqual(await run('\u2460st John'), ['B']); // circled digit one
}));

test('the list reports total_sermons: every sermon matching the filters, even past the cap or the page', () => withFixture(async f => {
  tag(f, 1, 'Grace');
  sermon(f, 1, 'A'); tagOn(f, 1, 1);
  sermon(f, 2, 'B'); tagOn(f, 2, 1);
  sermon(f, 3, 'C'); sermon(f, 4, 'Archived', { archived: '2026-02-02 00:00:00' }); sermon(f, 5, 'Gone', { deleted: '2026-02-02 00:00:00' });
  const total = async q => (await get(f, LIST + q)).json.total_sermons;
  assert.equal(await total(''), 4); // the fixture's own sermon, A, B, C
  assert.equal(await total('?archived=include'), 5);
  assert.equal(await total('?tag=grace'), 2);
  assert.equal(await total('?tag_id=' + T(1) + '&tag=nothing'), 0);
  assert.equal((await get(f, LIST + '?tag=grace')).json.sermons.length, 2);
}));

test('timeline entries carry preaching_number, repreach and the sermon\'s active tags', () => withFixture(async f => {
  f.db.execute('DELETE FROM preaching_events WHERE id = ?', [ids.event1]);
  sermon(f, 1, 'Grace'); preach(f, 1, '2024-01-07', { id: E(1) }); preach(f, 1, '2025-01-05', { id: E(2) });
  tag(f, 1, 'Hope'); tag(f, 2, 'Hidden'); tag(f, 3, 'Accepted');
  tagOn(f, 1, 1, 'manual', 0); tagOn(f, 1, 3, 'accepted', 1); tagOn(f, 1, 2, 'hidden', 2);
  sermon(f, 2, 'Plain'); preach(f, 2, '2025-02-02', { id: E(3) });
  const entries = Object.fromEntries((await get(f, TIMELINE)).json.entries.map(e => [e.event_id, e]));
  const tags = [{ id: T(1), name: 'Hope', status: 'manual' }, { id: T(3), name: 'Accepted', status: 'accepted' }];
  assert.deepEqual([entries[E(1)].preaching_number, entries[E(1)].repreach, entries[E(1)].tags], [1, false, tags]);
  assert.deepEqual([entries[E(2)].preaching_number, entries[E(2)].repreach, entries[E(2)].tags], [2, true, tags]);
  assert.deepEqual([entries[E(3)].preaching_number, entries[E(3)].repreach, entries[E(3)].tags], [1, false, []]);
  assert.ok(Object.values(entries).every(e => e.number === e.preaching_number));
}));

test('a tag of another workspace never matches', () => withFixture(async f => {
  f.db.execute('INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,?,?)', [T(7), ids.w2, 'Grace', 'grace']);
  f.db.execute('INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,?,0)', [ids.w2, ids.sermon2, T(7), 'manual']);
  const res = await get(f, LIST + '?tag_id=' + T(7));
  assert.deepEqual(res.json.sermons, []);
}));

// ---------------------------------------------------------------------------------------
// Total and default grouping
// ---------------------------------------------------------------------------------------

test('boundaries: 39 preachings group by year, 40 and 200 by month, 201 by week, on both endpoints', () => withFixture(async f => {
  for (const [total, expected] of [[39, 'year'], [40, 'month'], [200, 'month'], [201, 'week']]) {
    topUp(f, total);
    const list = (await get(f, LIST)).json, timeline = (await get(f, TIMELINE)).json;
    assert.equal(list.total_preachings, total);
    assert.equal(timeline.total_preachings, total);
    assert.equal(list.default_grouping, expected, 'list at ' + total);
    assert.equal(timeline.default_grouping, expected, 'timeline at ' + total);
    assert.equal(timeline.grouping, expected);
  }
}));

test('the total ignores the tag filter and other workspaces, and a requested grouping overrides only the applied one', () => withFixture(async f => {
  topUp(f, 39);
  f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,preached_on,date_precision) VALUES (?,?,?,?,?)', [uuid('f8', 1), ids.w2, ids.sermon2, '2025-01-05', 'exact']);
  tag(f, 1, 'Grace');
  const filtered = (await get(f, TIMELINE + '?tag_id=' + T(1))).json;
  assert.equal(filtered.total_preachings, 39);
  assert.equal(filtered.default_grouping, 'year');
  const week = (await get(f, TIMELINE + '?grouping=week')).json;
  assert.equal(week.grouping, 'week');
  assert.equal(week.default_grouping, 'year');
  assert.equal((await get(f, TIMELINE + '?grouping=default')).json.grouping, 'year');
}));

// ---------------------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------------------

test('the timeline has one entry per preaching, numbered per sermon by date from 1', () => withFixture(async f => {
  place(f, 1, 'Zion Hall');
  f.db.execute('DELETE FROM preaching_events WHERE id = ?', [ids.event1]);
  sermon(f, 1, 'Grace');
  preach(f, 1, '2025-06-01', { id: E(3), place: P(1), raw: 'June 1st' });
  preach(f, 1, '2024-05-05', { id: E(1) });
  preach(f, 1, '2025-06-01', { id: E(2), created: '2026-01-02 00:00:00' }); // same day: created order decides
  preach(f, 1, null, { id: E(4) }); // undated ones are numbered after the dated ones
  sermon(f, 2, 'Hope'); preach(f, 2, '2025-01-05', { id: E(5) });
  const res = await get(f, TIMELINE + '?dir=asc');
  assert.deepEqual(res.json.entries.map(e => [e.event_id, e.title, e.number, e.times_preached]), [
    [E(1), 'Grace', 1, 4], [E(5), 'Hope', 1, 1], [E(3), 'Grace', 2, 4], [E(2), 'Grace', 3, 4], [E(4), 'Grace', 4, 4]]);
  const third = res.json.entries.find(e => e.event_id === E(3));
  assert.deepEqual(third, {
    event_id: E(3), sermon_id: S(1), title: 'Grace', sermon_archived: false, preached_on: '2025-06-01', date_precision: 'exact',
    raw_date: 'June 1st', occasion: null, place_id: P(1), place_name: 'Zion Hall', version_id: null, version_label: null,
    number: 2, preaching_number: 2, repreach: true, tags: [], times_preached: 4, group: '2025'
  });
  const desc = await get(f, TIMELINE);
  assert.equal(desc.json.dir, 'desc');
  assert.deepEqual(desc.json.entries.map(e => e.event_id), [E(2), E(3), E(5), E(1), E(4)]); // newest first, undated last
}));

test('numbers count every preaching of the sermon, so a tag or archive filter never renumbers', () => withFixture(async f => {
  sermon(f, 1, 'Grace'); preach(f, 1, '2024-01-07'); preach(f, 1, '2025-01-05'); preach(f, 1, '2026-01-04');
  tag(f, 1, 'Grace'); tagOn(f, 1, 1);
  const filtered = (await get(f, TIMELINE + '?tag_id=' + T(1) + '&dir=asc')).json.entries;
  assert.deepEqual(filtered.map(e => [e.number, e.times_preached]), [[1, 3], [2, 3], [3, 3]]);
}));

test('a timeline entry carries its version label and the group of the applied grouping', () => withFixture(async f => {
  f.db.execute("UPDATE preaching_events SET preached_on = '2026-03-09', date_precision = 'exact' WHERE id = ?", [ids.event1]);
  sermon(f, 1, 'Month only'); preach(f, 1, '2026-03-01', { precision: 'month' });
  sermon(f, 2, 'Year only'); preach(f, 2, '2026-01-01', { precision: 'year' });
  sermon(f, 3, 'Undated'); preach(f, 3, null);
  const keys = async g => Object.fromEntries((await get(f, TIMELINE + '?grouping=' + g)).json.entries.map(e => [e.title, e.group]));
  assert.deepEqual(await keys('year'), { 'Alpha Hope Sermon': '2026', 'Month only': '2026', 'Year only': '2026', Undated: null });
  assert.deepEqual(await keys('month'), { 'Alpha Hope Sermon': '2026-03', 'Month only': '2026-03', 'Year only': null, Undated: null });
  assert.deepEqual(await keys('week'), { 'Alpha Hope Sermon': '2026-W11', 'Month only': null, 'Year only': null, Undated: null });
  const first = (await get(f, TIMELINE)).json.entries.find(e => e.title === 'Alpha Hope Sermon');
  assert.equal(first.version_id, ids.version1);
  assert.equal(first.version_label, 'Original Alpha');
  assert.equal(first.place_name, 'Harbor Chapel');
}));

test('an empty workspace answers with empty lists, a total of 0 and the year grouping', () => withFixture(async f => {
  f.db.execute('DELETE FROM preaching_events WHERE workspace_id = ?', [ids.w1]);
  f.db.execute('DELETE FROM sermons WHERE workspace_id = ?', [ids.w1]);
  const list = (await get(f, LIST)).json, timeline = (await get(f, TIMELINE)).json;
  assert.deepEqual([list.sermons, list.total_preachings, list.default_grouping, list.truncated], [[], 0, 'year', false]);
  assert.deepEqual([timeline.entries, timeline.total_preachings, timeline.grouping, timeline.truncated], [[], 0, 'year', false]);
}));

// ---------------------------------------------------------------------------------------
// Bounded work and the cap
// ---------------------------------------------------------------------------------------

function countStatements(f) {
  const original = f.env.DB.prepare.bind(f.env.DB);
  const sql = [];
  f.env.DB.prepare = text => { sql.push(text); return original(text); };
  return sql;
}

test('the number of statements per request does not grow with the number of sermons or preachings', () => withFixture(async f => {
  const run = async () => {
    const sql = countStatements(f);
    for (const path of [LIST + '?tag_id=' + T(1), TIMELINE + '?tag_id=' + T(1)]) await get(f, path);
    const count = sql.filter(s => /preaching_events|sermons/.test(s)).length;
    delete f.env.DB.prepare;
    return count;
  };
  tag(f, 1, 'Grace');
  const small = await run();
  for (let n = 1; n <= 60; n++) {
    sermon(f, n, 'Sermon ' + n); place(f, n, 'Place ' + n); tagOn(f, n, 1);
    for (let k = 0; k < 3; k++) preach(f, n, '2025-0' + (k + 1) + '-05', { place: P(n) });
  }
  const large = await run();
  assert.equal(large, small);
  assert.ok(large <= 5, 'statements: ' + large);
  assert.equal((await get(f, LIST)).json.sermons.length, 61);
}));

test(`a list holds at most ${RESULT_CAP} rows and says so when it was cut`, () => withFixture(async f => {
  f.db.execute(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${RESULT_CAP})
    INSERT INTO sermons(id,workspace_id,title) SELECT 'bulk-' || i, ?, 'Bulk ' || i FROM n`, [ids.w1]);
  const full = (await get(f, LIST)).json; // 5000 bulk + the fixture's own = 5001
  assert.equal(full.sermons.length, RESULT_CAP);
  assert.equal(full.truncated, true);
  assert.equal(full.total_sermons, RESULT_CAP + 1);
  assert.equal(full.limit, RESULT_CAP);
  f.db.execute("DELETE FROM sermons WHERE id = 'bulk-1'");
  const exact = (await get(f, LIST)).json;
  assert.equal(exact.sermons.length, RESULT_CAP);
  assert.equal(exact.truncated, false);
}));

test(`a timeline holds at most ${RESULT_CAP} entries, still reports the true total, and keeps numbering`, () => withFixture(async f => {
  f.db.execute(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${RESULT_CAP})
    INSERT INTO preaching_events(id,workspace_id,sermon_id,preached_on,date_precision)
    SELECT 'ev-' || i, ?, ?, date('2000-01-01', '+' || i || ' days'), 'exact' FROM n`, [ids.w1, ids.sermon1]);
  const res = (await get(f, TIMELINE + '?dir=asc')).json; // 5001 events in all
  assert.equal(res.entries.length, RESULT_CAP);
  assert.equal(res.truncated, true);
  assert.equal(res.total_preachings, RESULT_CAP + 1);
  assert.equal(res.default_grouping, 'week');
  assert.equal(res.entries[0].number, 1);
  assert.equal(res.entries[0].times_preached, RESULT_CAP + 1);
}));
