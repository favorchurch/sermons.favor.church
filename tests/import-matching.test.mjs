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

    // The same sermons at the same places, preached a year later: every row matches and none is a duplicate.
    const second = await stage(f, history.replaceAll('/2025', '/2026'));
    assert.notEqual(second.path, first.path);
    const again = second.rows.filter(r => r.parse_outcome === 'parsed');
    assert.deepEqual(again.map(r => r.match), ['matched', 'matched', 'matched']);
    assert.deepEqual(await summary(f, second.path), { total: 4, parsed: 3, invalid: 1, flagged: 4, attested: 0, approved: 0, new: 0, matched: 3, duplicate: 0, error: 1 });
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
    assert.deepEqual([after.new, after.matched, after.duplicate, after.error, after.approved], [0, 3, 0, 1, 3]);
  } finally { f.db.close(); }
});

test('summary counts new, matched, duplicate and error add up to total for a mixed fixture', async () => {
  const f = await fixture();
  try {
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES(?,?,?)', [ids.w1, ids.place1, 'The Harbor']);
    const { path, rows } = await stage(f, sheet(
      '3/9/2025,Alpha Hope Sermon,c,t,n,Harbor Chapel',
      '4/6/2025,  ALPHA  hope sermon,c,t,n,The Harbor',
      '4/6/2025,Alpha Hope Sermon,c,t,n,Elsewhere Church',
      '4/6/2025,Brand New Title,c,t,n,Harbor Chapel',
      '4/6/2025,,c,t,n,Harbor Chapel'));
    // Row 0 repeats the preaching saved in the fixture (same sermon, place and date): a duplicate.
    assert.deepEqual(rows.map(r => r.match), ['duplicate', 'matched', 'new', 'new', 'error']);
    assert.deepEqual(rows.map(r => r.match_reason), ['title_place_date', 'title_and_place', 'unknown_place', 'no_sermon_at_place', 'missing_title']);
    assert.deepEqual(rows.map(r => r.matched_place_id), [ids.place1, ids.place1, null, ids.place1, null]);
    assert.deepEqual(rows.map(r => r.matched_sermon_id), [ids.sermon1, ids.sermon1, null, null, null]);
    const s = await summary(f, path);
    assert.deepEqual([s.new, s.matched, s.duplicate, s.error], [2, 1, 1, 1]);
    assert.equal(s.new + s.matched + s.duplicate + s.error, s.total);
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
    assert.deepEqual([s.new, s.matched, s.duplicate, s.error], [3, 0, 0, 1]);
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
    // The last row has no place, so it is an error rather than a new sermon.
    assert.deepEqual(rows.map(r => r.match), ['new', 'new', 'new', 'error']);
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
    const allowed = ['id', 'source_sheet', 'source_row', 'source_hash', 'proposed_title', 'proposed_date', 'proposed_place', 'parse_outcome', 'status', 'attested_at', 'flags', 'match', 'match_reason', 'matched_place_id', 'matched_sermon_id'].sort();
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

const TEMPLATE_HEAD = 'title,date,place,city,country,scripture,series,link\n';
const sermonOf = (f, title) => f.db.query('SELECT * FROM sermons WHERE title=?', [title])[0];

test('a row matching a saved preaching on sermon, place and date is a duplicate: approved, skipped, and the other rows still apply', async () => {
  const f = await fixture();
  try {
    const before = f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id=?', [ids.sermon1])[0].n;
    const { path, rows } = await stage(f, sheet(
      '3/9/2025,Alpha Hope Sermon,c,t,n,Harbor Chapel',
      '4/6/2025,alpha hope sermon,c,t,n,Harbor Chapel',
      '4/13/2025,Brand New Title,c,t,n,Harbor Chapel',
      '4/20/2025,Brand New Title,c,t,n,Harbor Chapel',
      '4/20/2025,Brand New Title,c,t,n,Harbor Chapel'));
    // The last row repeats the 4/20 row above it in the same file: an error, not a second new preaching.
    assert.deepEqual(rows.map(r => r.match), ['duplicate', 'matched', 'new', 'new', 'error']);
    assert.equal(rows[4].match_reason, 'duplicate_in_file');
    assert.equal(rows[0].matched_sermon_id, ids.sermon1);
    assert.equal((await attest(f, path, rows.map(r => r.id))).status, 200);
    const events = count(f, 'preaching_events'), sermons = count(f, 'sermons');

    const dup = await act(f, path, rows[0].id, 'approve');
    assert.equal(dup.status, 200, dup.text);
    assert.deepEqual([dup.json.duplicate, dup.json.created, dup.json.sermon_id], [true, false, ids.sermon1]);
    assert.equal(count(f, 'preaching_events'), events, 'the duplicate adds no preaching');
    for (const r of rows.slice(1, 4)) assert.equal((await act(f, path, r.id, 'approve')).status, 200);
    assert.equal((await act(f, path, rows[4].id, 'approve')).status, 409, 'the in-file repeat cannot be approved');
    // One for the matched row; the new sermon gets its two dates.
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id=?', [ids.sermon1])[0].n, before + 1);
    assert.equal(count(f, 'sermons'), sermons + 1);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id=?', [sermonOf(f, 'Brand New Title').id])[0].n, 2);
    assert.equal(count(f, 'preaching_events'), events + 3);

    const after = (await f.call('GET', f.w(path + '/rows'), 'owner')).json.rows;
    assert.deepEqual(after.map(r => r.match), ['duplicate', 'matched', 'new', 'matched', 'error']);
    assert.deepEqual(after.map(r => r.status), [...Array(4).fill('approved'), 'attested']);
    const s = await summary(f, path);
    assert.equal(s.new + s.matched + s.duplicate + s.error, s.total);
    assert.deepEqual([s.duplicate, s.error], [1, 1]);

    assert.deepEqual((await act(f, path, rows[0].id, 'approve')).json, { approved: true, created: false }, 're-approve adds nothing');
    assert.equal(count(f, 'preaching_events'), events + 3);
    // Rolling back a skipped row removes nothing: the saved preaching stays.
    assert.deepEqual((await act(f, path, rows[0].id, 'rollback')).json, { rolled_back: true, conflict: false });
    assert.equal(f.db.query('SELECT id FROM preaching_events WHERE id=?', [ids.event1]).length, 1);
    assert.equal(count(f, 'preaching_events'), events + 3);
  } finally { f.db.close(); }
});

test('a repeated row in the same file is an error duplicate_in_file and is refused, including under concurrent approval', async () => {
  const f = await fixture();
  try {
    const { path, rows } = await stage(f, sheet(
      '4/13/2025,Fresh Title,c,t,n,Fresh Hall',
      '4/13/2025,fresh  title,c,t,n,fresh hall',
      '4/20/2025,Fresh Title,c,t,n,Fresh Hall'));
    assert.deepEqual(rows.map(r => [r.parse_outcome, r.match, r.match_reason]), [['parsed', 'new', 'unknown_place'], ['invalid', 'error', 'duplicate_in_file'], ['parsed', 'new', 'unknown_place']]);
    assert.ok(rows[1].flags.includes('duplicate_in_file'));
    const s = await summary(f, path);
    assert.deepEqual([s.parsed, s.invalid, s.error, s.new], [2, 1, 1, 2]);
    assert.equal((await attest(f, path, rows.map(r => r.id))).status, 200);
    const sermons = count(f, 'sermons'), events = count(f, 'preaching_events');
    // Both copies approved at once: the original lands and the repeat is refused.
    const both = await Promise.all([act(f, path, rows[0].id, 'approve'), act(f, path, rows[1].id, 'approve')]);
    assert.deepEqual(both.map(r => r.status), [200, 409]);
    // Even a copy stored as parsed (staged before this rule) is refused from its flag.
    f.db.execute("UPDATE import_review_rows SET parse_outcome='parsed' WHERE id=?", [rows[1].id]);
    assert.equal((await act(f, path, rows[1].id, 'approve')).status, 409);
    assert.equal(count(f, 'sermons'), sermons + 1);
    assert.equal(count(f, 'preaching_events'), events + 1);
  } finally { f.db.close(); }
});

test('a blank date stays undated and approvable, a nonempty unreadable date is an error that cannot be approved', async () => {
  const f = await fixture();
  try {
    for (const [csv, bad] of [
      [TEMPLATE_HEAD.replace(',city,country,scripture,series,link', '') + 'Blank Date,,Harbor Chapel\nImpossible Date,2025-02-31,Harbor Chapel\nWords Date,next sunday,Harbor Chapel\n', ['2025-02-31', 'next sunday']],
      [sheet(',Blank Legacy,c,t,n,Harbor Chapel', '2/31/2025,Impossible Legacy,c,t,n,Harbor Chapel'), ['2/31/2025']]]) {
      const { path, rows } = await stage(f, csv);
      assert.deepEqual([rows[0].parse_outcome, rows[0].match, rows[0].proposed_date], ['parsed', 'new', null]);
      assert.ok(rows[0].flags.includes('undated'));
      const errors = rows.slice(1);
      assert.equal(errors.length, bad.length, bad.join());
      for (const r of errors) {
        assert.deepEqual([r.parse_outcome, r.match, r.match_reason], ['invalid', 'error', 'invalid_date']);
        assert.ok(r.flags.includes('invalid_date'));
      }
      const s = await summary(f, path);
      assert.deepEqual([s.parsed, s.invalid, s.error], [1, errors.length, errors.length]);
      assert.equal((await attest(f, path, rows.map(r => r.id))).status, 200);
      const sermons = count(f, 'sermons'), events = count(f, 'preaching_events');
      assert.equal((await act(f, path, rows[0].id, 'approve')).status, 200);
      for (const r of errors) {
        assert.equal((await act(f, path, r.id, 'approve')).status, 409);
        // Refused from the flag too when an older staging stored it as parsed.
        f.db.execute("UPDATE import_review_rows SET parse_outcome='parsed' WHERE id=?", [r.id]);
        assert.equal((await act(f, path, r.id, 'approve')).status, 409);
      }
      assert.equal(count(f, 'sermons'), sermons + 1);
      assert.equal(count(f, 'preaching_events'), events + 1);
      assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE preached_on IS NULL AND source_import_row_id=?', [rows[0].id])[0].n, 1);
    }
  } finally { f.db.close(); }
});

test('a preaching saved after the review was read turns the matched approval into a refusal, not a second preaching', async () => {
  const f = await fixture();
  try {
    const { path, rows } = await stage(f, sheet('4/6/2025,Alpha Hope Sermon,c,t,n,Harbor Chapel'));
    await attest(f, path, [rows[0].id]);
    const original = f.db.batch.bind(f.db);
    f.db.batch = async statements => {
      f.db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES(?,?,?,?,?,'exact')", ['f0000000-0000-4000-8000-000000000099', ids.w1, ids.sermon1, ids.place1, '2025-04-06']);
      return original(statements);
    };
    const events = count(f, 'preaching_events');
    assert.equal((await act(f, path, rows[0].id, 'approve')).status, 409);
    assert.equal(count(f, 'preaching_events'), events + 1, 'only the preaching saved meanwhile');
    assert.equal(f.db.query('SELECT status FROM import_review_rows WHERE id=?', [rows[0].id])[0].status, 'attested');
    f.db.batch = original;
    const retry = await act(f, path, rows[0].id, 'approve');
    assert.equal(retry.json.duplicate, true);
    assert.equal(count(f, 'preaching_events'), events + 1);
  } finally { f.db.close(); }
});

test('the template downloads as sermon-bank-template.csv with the contracted columns', async () => {
  const f = await fixture();
  try {
    const res = await f.call('GET', f.w('/imports/template'), 'editor');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/csv/);
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="sermon-bank-template.csv"');
    assert.equal(res.text.trim(), TEMPLATE_HEAD.trim());
    assert.equal((await f.call('GET', f.w('/imports/template'), 'outsider')).status, 404);
  } finally { f.db.close(); }
});

test('a filled-in template carries city, country, scripture, series and link into new sermons, and rollback removes them', async () => {
  const f = await fixture();
  try {
    const { text } = await f.call('GET', f.w('/imports/template'), 'editor');
    const { path, rows } = await stage(f, text + [
      '"Grace, Again",2025-05-04,Lakeside Hall,Cebu,Philippines,John 3:16; Romans 8:1,Grace Series,https://example.org/notes/grace',
      'Dated The Old Way,5/11/2025,Lakeside Hall,,,,,',
      'Bad Cells,2025-05-18,Lakeside Hall,,,,,http://insecure.example/x'
    ].join('\n') + '\n');
    assert.deepEqual(rows.map(r => [r.proposed_title, r.proposed_date, r.proposed_place]), [['Grace, Again', '2025-05-04', 'Lakeside Hall'], ['Dated The Old Way', '2025-05-11', 'Lakeside Hall'], ['Bad Cells', '2025-05-18', 'Lakeside Hall']]);
    assert.ok(rows[2].flags.includes('invalid_link'));
    assert.ok(!JSON.stringify(rows).includes('example.org'), 'rows never return the source cells');
    await attest(f, path, rows.map(r => r.id));
    for (const r of rows) assert.equal((await act(f, path, r.id, 'approve')).status, 200);

    const grace = sermonOf(f, 'Grace, Again');
    assert.deepEqual([grace.scripture_passage, grace.series_name], ['John 3:16; Romans 8:1', 'Grace Series']);
    assert.deepEqual(f.db.query('SELECT position,reference_text FROM sermon_scripture_refs WHERE sermon_id=? ORDER BY position', [grace.id]).map(x => ({ ...x })), [{ position: 0, reference_text: 'John 3:16' }, { position: 1, reference_text: 'Romans 8:1' }]);
    assert.deepEqual(f.db.query('SELECT label,source_type,source_url,google_document_id FROM sermon_versions WHERE sermon_id=?', [grace.id]).map(x => ({ ...x })), [{ label: 'Imported link', source_type: 'external', source_url: 'https://example.org/notes/grace', google_document_id: null }]);
    const place = f.db.query('SELECT id,city,country FROM places WHERE display_name=?', ['Lakeside Hall'])[0];
    assert.deepEqual([place.city, place.country], ['Cebu', 'Philippines']);
    assert.equal(f.db.query('SELECT raw_date FROM preaching_events WHERE source_import_row_id=?', [rows[0].id])[0].raw_date, '2025-05-04');
    assert.equal(f.db.query('SELECT raw_date FROM preaching_events WHERE source_import_row_id=?', [rows[1].id])[0].raw_date, '5/11/2025');
    assert.equal(sermonOf(f, 'Bad Cells').series_name, null);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_versions WHERE sermon_id=?', [sermonOf(f, 'Bad Cells').id])[0].n, 0);

    // The sermon holds only what the import wrote, so rolling back every row removes it all, newest row first.
    for (const r of [rows[2], rows[1], rows[0]]) assert.deepEqual((await act(f, path, r.id, 'rollback')).json, { rolled_back: true, conflict: false });
    assert.equal(sermonOf(f, 'Grace, Again'), undefined);
    assert.equal(count(f, 'sermon_scripture_refs'), 2, 'only the two fixture references remain');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_versions WHERE label=?', ['Imported link'])[0].n, 0);
    assert.equal(f.db.query('SELECT id FROM places WHERE display_name=?', ['Lakeside Hall']).length, 0);
  } finally { f.db.close(); }
});

test('rollback keeps a sermon whose scripture or versions were changed after the import', async () => {
  const f = await fixture();
  try {
    const { path, rows } = await stage(f, TEMPLATE_HEAD + 'Edited Later,2025-06-01,Harbor Chapel,,,Mark 1:1,,https://example.org/a\n');
    await attest(f, path, [rows[0].id]);
    await act(f, path, rows[0].id, 'approve');
    const sermon = sermonOf(f, 'Edited Later');
    assert.equal((await f.call('POST', f.w(`/sermons/${sermon.id}/versions`), 'owner', { label: 'My own', source_type: 'external', source_url: 'https://example.org/b' })).status, 201);
    assert.deepEqual((await act(f, path, rows[0].id, 'rollback')).json, { rolled_back: false, conflict: true });
    assert.ok(sermonOf(f, 'Edited Later'));
  } finally { f.db.close(); }
});

test('a template row that matches an existing sermon and place changes neither', async () => {
  const f = await fixture();
  try {
    const { path, rows } = await stage(f, TEMPLATE_HEAD + 'Alpha Hope Sermon,2025-07-06,Harbor Chapel,Manila,Philippines,Acts 2:1,Other Series,https://example.org/z\n');
    assert.equal(rows[0].match, 'matched');
    await attest(f, path, [rows[0].id]);
    assert.equal((await act(f, path, rows[0].id, 'approve')).json.matched, true);
    const sermon = f.db.query('SELECT scripture_passage,series_name FROM sermons WHERE id=?', [ids.sermon1])[0];
    assert.deepEqual({ ...sermon }, { scripture_passage: 'John 3:16', series_name: null });
    const place = f.db.query('SELECT city,country FROM places WHERE id=?', [ids.place1])[0];
    assert.deepEqual({ ...place }, { city: null, country: null });
    assert.equal(count(f, 'sermon_versions'), 2);
  } finally { f.db.close(); }
});

test('template headers must be the contracted columns; other headers are refused', async () => {
  const f = await fixture();
  try {
    for (const csv of ['title,date\nA,2025-01-01\n', 'title,place,date\nA,B,2025-01-01\n', TEMPLATE_HEAD.trim() + ',extra\n', 'Sermon,Date,Place\n']) {
      assert.equal((await f.call('POST', f.w('/imports'), 'owner', { csv })).status, 400, csv);
    }
    assert.equal((await f.call('POST', f.w('/imports'), 'owner', { csv: 'title,date,place\nShort Form,2025-01-02,Harbor Chapel\n' })).status, 201);
  } finally { f.db.close(); }
});
