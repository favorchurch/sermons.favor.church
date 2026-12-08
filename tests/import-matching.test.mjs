import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fixture, ids } from './helpers/library-fixture.mjs';

const history = await readFile(new URL('./fixtures/anonymous-history.csv', import.meta.url), 'utf8');
const HEAD = 'Date Preached,Sermon Title,Category,Tags,Stories Shared,Location\n';
const sheet = (...lines) => HEAD + lines.join('\n') + '\n';
const count = (f, table) => f.db.query(`SELECT COUNT(*) AS n FROM ${table}`)[0].n;

async function stage(f, csv, actor = 'owner') {
  const up = await f.call('POST', f.w('/imports'), actor, { csv });
  assert.equal(up.status, 201, up.text);
  const path = `/imports/${up.json.id}`;
  const list = await f.call('GET', f.w(path + '/rows'), actor);
  assert.equal(list.status, 200, list.text);
  return { path, rows: list.json.rows };
}
const attest = (f, path, rowIds, actor = 'owner') => f.call('POST', f.w(path + '/attest'), actor, { row_ids: rowIds });
const act = (f, path, id, name, actor = 'owner') => f.call('POST', f.w(`${path}/rows/${id}/${name}`), actor);
const summary = async (f, path) => (await f.call('GET', f.w(path + '/summary'), 'owner')).json;

test('re-importing rows that all match existing sermons at existing places creates zero sermons and one preaching per approve', async () => {
  const f = await fixture();
  try {
    const first = await stage(f, history);
    const parsed = first.rows.filter(r => r.parse_outcome === 'parsed');
    assert.equal(parsed.length, 3);
    assert.equal((await attest(f, first.path, parsed.map(r => r.id))).status, 200);
    for (const r of parsed) assert.equal((await act(f, first.path, r.id, 'approve')).status, 200);
    const sermons = count(f, 'sermons'), places = count(f, 'places'), events = count(f, 'preaching_events');

    // A trailing blank line changes the fingerprint, so this stages a second batch with the same rows.
    const second = await stage(f, history + '\n');
    assert.notEqual(second.path, first.path);
    const again = second.rows.filter(r => r.parse_outcome === 'parsed');
    assert.deepEqual(again.map(r => r.match), ['matched', 'matched', 'matched']);
    assert.deepEqual(await summary(f, second.path), { total: 4, parsed: 3, invalid: 1, flagged: 4, attested: 0, approved: 0, new: 0, matched: 3, error: 1 });
    assert.equal((await attest(f, second.path, again.map(r => r.id))).status, 200);
    let expected = events;
    for (const r of again) {
      const res = await act(f, second.path, r.id, 'approve');
      assert.equal(res.status, 200, res.text);
      assert.equal(res.json.matched, true);
      assert.equal(count(f, 'preaching_events'), ++expected);
      assert.equal((await act(f, second.path, r.id, 'approve')).json.created, false);
      assert.equal(count(f, 'preaching_events'), expected, 're-approve adds nothing');
    }
    assert.equal(count(f, 'sermons'), sermons);
    assert.equal(count(f, 'places'), places);
    const after = await summary(f, second.path);
    assert.deepEqual([after.new, after.matched, after.error, after.approved], [0, 3, 1, 3]);
  } finally { f.db.close(); }
});

test('summary counts new, matched and error add up to total for a mixed fixture', async () => {
  const f = await fixture();
  try {
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES(?,?,?)', [ids.w1, ids.place1, 'The Harbor']);
    const { path, rows } = await stage(f, sheet(
      '3/9/2025,Alpha Hope Sermon,c,t,n,Harbor Chapel',
      '4/6/2025,  ALPHA  hope sermon,c,t,n,The Harbor',
      '4/6/2025,Alpha Hope Sermon,c,t,n,Elsewhere Church',
      '4/6/2025,Brand New Title,c,t,n,Harbor Chapel',
      '4/6/2025,,c,t,n,Harbor Chapel'));
    assert.deepEqual(rows.map(r => r.match), ['matched', 'matched', 'new', 'new', 'error']);
    assert.equal(rows[0].matched_sermon_id, ids.sermon1);
    assert.equal(rows[2].matched_sermon_id, null);
    const s = await summary(f, path);
    assert.deepEqual([s.new, s.matched, s.error], [2, 2, 1]);
    assert.equal(s.new + s.matched + s.error, s.total);
    assert.equal(s.parsed, 4);
    assert.equal(s.invalid, 1);
  } finally { f.db.close(); }
});

test('the fixture still imports with the same parsed and invalid counts', async () => {
  const f = await fixture();
  try {
    const { path } = await stage(f, history);
    const s = await summary(f, path);
    assert.deepEqual([s.total, s.parsed, s.invalid], [4, 3, 1]);
    assert.deepEqual([s.new, s.matched, s.error], [3, 0, 1]);
  } finally { f.db.close(); }
});

test('a title alone never matches, and deleted or other-workspace sermons are not matched', async () => {
  const f = await fixture();
  try {
    f.db.execute('UPDATE sermons SET deleted_at=CURRENT_TIMESTAMP WHERE id=?', [ids.sermon1]);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES(?,?,?)', ['c0000000-0000-4000-8000-000000000009', ids.w1, 'Unplaced']);
    const { rows } = await stage(f, sheet(
      '3/9/2025,Alpha Hope Sermon,c,t,n,Harbor Chapel',
      '3/9/2025,Beta Secret Sermon,c,t,n,Beta Chapel',
      '3/9/2025,Unplaced,c,t,n,Harbor Chapel',
      '3/9/2025,Alpha Hope Sermon,c,t,n,'));
    assert.deepEqual(rows.map(r => r.match), ['new', 'new', 'new', 'new']);
  } finally { f.db.close(); }
});

test('approving a matched row adds exactly one preaching to the existing sermon, and rollback removes only that preaching', async () => {
  const f = await fixture();
  try {
    const { path, rows } = await stage(f, sheet('4/6/2025,Alpha Hope Sermon,c,t,n,Harbor Chapel'));
    const id = rows[0].id;
    assert.equal((await attest(f, path, [id])).status, 200);
    const sermons = count(f, 'sermons'), events = count(f, 'preaching_events');
    const res = await act(f, path, id, 'approve');
    assert.deepEqual([res.json.matched, res.json.sermon_id], [true, ids.sermon1]);
    assert.equal(count(f, 'sermons'), sermons);
    assert.equal(count(f, 'preaching_events'), events + 1);
    const ev = f.db.query('SELECT sermon_id,place_id,preached_on,date_precision FROM preaching_events WHERE source_import_row_id=?', [id]);
    assert.deepEqual(ev.map(e => ({ ...e })), [{ sermon_id: ids.sermon1, place_id: ids.place1, preached_on: '2025-04-06', date_precision: 'exact' }]);
    assert.equal(f.db.query('SELECT source_import_row_id FROM sermons WHERE id=?', [ids.sermon1])[0].source_import_row_id, null);
    const listed = (await f.call('GET', f.w(path + '/rows'), 'owner')).json.rows[0];
    assert.deepEqual([listed.match, listed.matched_sermon_id], ['matched', ids.sermon1]);

    assert.deepEqual((await act(f, path, id, 'rollback')).json, { rolled_back: true, conflict: false });
    assert.equal(count(f, 'preaching_events'), events);
    assert.equal(f.db.query('SELECT id FROM sermons WHERE id=?', [ids.sermon1]).length, 1);
    assert.equal(f.db.query('SELECT id FROM places WHERE id=?', [ids.place1]).length, 1);

    // Re-attesting starts a new review; it matches again and attaches again.
    assert.equal((await attest(f, path, [id])).status, 200);
    assert.equal((await act(f, path, id, 'approve')).json.matched, true);
    assert.equal(count(f, 'preaching_events'), events + 1);
    await f.call('PATCH', f.w(`/events/${f.db.query('SELECT event_id FROM import_review_rows WHERE id=?', [id])[0].event_id}`), 'owner', { occasion: 'Easter' });
    assert.deepEqual((await act(f, path, id, 'rollback')).json, { rolled_back: false, conflict: true });
    assert.equal(count(f, 'preaching_events'), events + 1);
  } finally { f.db.close(); }
});

test('a later row of the same sermon and place attaches to the sermon an earlier approval created', async () => {
  const f = await fixture();
  try {
    const { path, rows } = await stage(f, sheet('1/5/2025,Fresh Series,c,t,n,New Venue', '1/12/2025,Fresh Series,c,t,n,New Venue'));
    assert.deepEqual(rows.map(r => r.match), ['new', 'new']);
    await attest(f, path, rows.map(r => r.id));
    assert.equal((await act(f, path, rows[0].id, 'approve')).json.matched, undefined);
    const sermons = count(f, 'sermons');
    assert.equal((await act(f, path, rows[1].id, 'approve')).json.matched, true);
    assert.equal(count(f, 'sermons'), sermons);
    // The creating row cannot be rolled back while another preaching depends on its sermon.
    assert.deepEqual((await act(f, path, rows[0].id, 'rollback')).json, { rolled_back: false, conflict: true });
    assert.deepEqual((await act(f, path, rows[1].id, 'rollback')).json, { rolled_back: true, conflict: false });
    assert.deepEqual((await act(f, path, rows[0].id, 'rollback')).json, { rolled_back: true, conflict: false });
  } finally { f.db.close(); }
});

test('a sermon deleted after review refuses the matched approval and adds nothing', async () => {
  const f = await fixture();
  try {
    const { path, rows } = await stage(f, sheet('4/6/2025,Alpha Hope Sermon,c,t,n,Harbor Chapel'));
    await attest(f, path, [rows[0].id]);
    const original = f.db.batch.bind(f.db);
    f.db.batch = async statements => {
      f.db.execute('UPDATE sermons SET deleted_at=CURRENT_TIMESTAMP WHERE id=?', [ids.sermon1]);
      return original(statements);
    };
    const events = count(f, 'preaching_events');
    assert.equal((await act(f, path, rows[0].id, 'approve')).status, 409);
    assert.equal(count(f, 'preaching_events'), events);
    assert.equal(f.db.query('SELECT status FROM import_review_rows WHERE id=?', [rows[0].id])[0].status, 'attested');
    f.db.batch = original;
    // Once the sermon is gone the same row is simply new.
    const retry = await act(f, path, rows[0].id, 'approve');
    assert.equal(retry.status, 200);
    assert.equal(retry.json.matched, undefined);
  } finally { f.db.close(); }
});

test('Owner, Admin and Editor can upload, attest, approve and rollback; Viewer can do none of it', async () => {
  const f = await fixture();
  try {
    let n = 0;
    for (const role of ['owner', 'admin', 'editor']) {
      const { path, rows } = await stage(f, sheet(`3/${++n}/2025,Role Sermon ${role},c,t,n,Harbor Chapel`), role);
      assert.equal((await f.call('GET', f.w(path + '/summary'), role)).status, 200, role);
      assert.equal((await attest(f, path, [rows[0].id], role)).status, 200, role);
      assert.equal((await act(f, path, rows[0].id, 'approve', role)).status, 200, role);
      assert.deepEqual((await act(f, path, rows[0].id, 'rollback', role)).json, { rolled_back: true, conflict: false }, role);
      assert.equal((await attest(f, path, [rows[0].id], role)).status, 200, role);
      assert.equal((await act(f, path, rows[0].id, 'ignore', role)).status, 200, role);
      assert.equal((await f.call('GET', f.w('/imports/template'), role)).status, 200, role);
    }
    const { path, rows } = await stage(f, history);
    const before = count(f, 'import_review_batches');
    const calls = [
      ['POST', '/imports', { csv: sheet('3/9/2025,Viewer Try,c,t,n,Harbor Chapel') }],
      ['GET', path + '/summary'], ['GET', path + '/rows'], ['GET', '/imports/template'],
      ['POST', path + '/attest', { row_ids: [rows[0].id] }],
      ...['ignore', 'approve', 'rollback'].map(x => ['POST', `${path}/rows/${rows[0].id}/${x}`])
    ];
    for (const [method, p, body] of calls) assert.equal((await f.call(method, f.w(p), 'viewer', body)).status, 403, 'viewer ' + p);
    assert.equal(count(f, 'import_review_batches'), before);
    assert.equal(f.db.query('SELECT status FROM import_review_rows WHERE id=?', [rows[0].id])[0].status, 'unreviewed');
  } finally { f.db.close(); }
});

test('rows exposes no source cells beyond what it returned before matching', async () => {
  const f = await fixture();
  try {
    const { rows } = await stage(f, history);
    const allowed = ['id', 'source_sheet', 'source_row', 'source_hash', 'proposed_title', 'proposed_date', 'proposed_place', 'parse_outcome', 'status', 'attested_at', 'flags', 'match', 'matched_sermon_id'].sort();
    for (const r of rows) assert.deepEqual(Object.keys(r).sort(), allowed);
    const text = (await f.call('GET', f.w(`/imports/${(await f.call('POST', f.w('/imports'), 'owner', { csv: history })).json.id}/rows`), 'owner')).text;
    for (const cell of ['Sunday Service', 'Guest Night', 'hope', 'growth']) assert.ok(!text.includes(cell), cell);
  } finally { f.db.close(); }
});

test('a place spelled with extra spaces or another case matches and approves instead of sticking', async () => {
  const f = await fixture();
  try {
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES(?,?,?)', [ids.w1, ids.place1, 'The Harbor']);
    const { path, rows } = await stage(f, sheet('5/4/2025,Alpha Hope Sermon,c,t,n,HARBOR   Chapel', '5/11/2025,Alpha Hope Sermon,c,t,n,the  harbor'));
    assert.deepEqual(rows.map(r => r.match), ['matched', 'matched']);
    await attest(f, path, rows.map(r => r.id));
    const places = count(f, 'places'), events = count(f, 'preaching_events');
    for (const r of rows) assert.equal((await act(f, path, r.id, 'approve')).status, 200);
    assert.equal(count(f, 'places'), places);
    assert.equal(count(f, 'preaching_events'), events + 2);
    assert.deepEqual(f.db.query('SELECT place_id FROM preaching_events WHERE source_import_row_id IS NOT NULL').map(e => e.place_id), [ids.place1, ids.place1]);
  } finally { f.db.close(); }
});

test('the template downloads as CSV and a filled-in copy imports through the legacy path', async () => {
  const f = await fixture();
  try {
    const res = await f.call('GET', f.w('/imports/template'), 'editor');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/csv/);
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="[^"]+\.csv"$/);
    assert.equal(res.text.trim(), HEAD.trim());
    const filled = await stage(f, res.text + '3/9/2025,Template Sermon,Sunday,faith,,Harbor Chapel\n');
    assert.equal(filled.rows.length, 1);
    assert.equal(filled.rows[0].match, 'new');
    assert.equal((await f.call('GET', f.w('/imports/template'), 'outsider')).status, 404);
  } finally { f.db.close(); }
});
