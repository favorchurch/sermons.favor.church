import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids, ROLES } from './helpers/library-fixture.mjs';

// Sermon merges (migration 0011): behaviour only, synthetic data only. ids.sermon1 is the survivor ("A") in most
// tests; sources are built per test. Both fixture workspaces exist so cross-workspace ids can be probed.

const uuid = n => `c1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const B = uuid(1), C = uuid(2), VB1 = uuid(11), VB2 = uuid(12), EB1 = uuid(21), EB2 = uuid(22), PLACE3 = uuid(31);
const A = ids.sermon1;
const TABLES = ['sermons', 'sermon_scripture_refs', 'sermon_versions', 'preaching_events', 'note_texts', 'sermon_merges', 'audit_events', 'places'];
const snapshot = db => JSON.stringify(TABLES.map(name => db.query(`SELECT * FROM ${name} ORDER BY rowid`)));

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}

const sermon = (db, id, title, extra = '') => db.execute(`INSERT INTO sermons(id,workspace_id,title,scripture_passage${extra ? ',archived_at' : ''}) VALUES (?,?,?,?${extra ? ',CURRENT_TIMESTAMP' : ''})`, [id, ids.w1, title, null]);
const version = (db, id, sermonId, label) => db.execute(
  "INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id) VALUES (?,?,?,?,'google_doc',?)", [id, ids.w1, sermonId, label, 'doc' + id.slice(-10)]);
const event = (db, id, sermonId, versionId, placeId, day) => db.execute(
  "INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,'exact')", [id, ids.w1, sermonId, versionId, placeId, day]);
const ref = (db, sermonId, position, text) => db.execute(
  'INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,?,?)', [ids.w1, sermonId, position, text]);
const note = (db, sermonId, versionId) => db.execute(
  "INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,'synthetic note text',CURRENT_TIMESTAMP)", [ids.w1, sermonId, versionId]);

/** B is a duplicate of A: one version with a note, an event at the SAME place on the SAME day as A's event, a second place, two references. */
function duplicateOfA(db) {
  sermon(db, B, 'Alpha Hope Sermon (copy)');
  db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [PLACE3, ids.w1, 'Lakeside Hall']);
  version(db, VB1, B, 'Sunday Notes');
  note(db, B, VB1);
  event(db, EB1, B, VB1, ids.place1, '2025-03-09');
  event(db, EB2, B, null, PLACE3, '2025-06-01');
  ref(db, B, 0, 'John 3:16');
  ref(db, B, 1, 'Romans 8:28');
}

const merge = (f, who, source, body) => f.call('POST', f.w(`/sermons/${source}/merge`), who, body);
const rows = (db, sql, args = []) => db.query(sql, args).map(row => ({ ...row }));
const sermonsOf = (db, table, sermonId, column = 'id') => rows(db, `SELECT ${column} AS v FROM ${table} WHERE sermon_id = ? ORDER BY ${column}`, [sermonId]).map(r => r.v);
const fkClean = db => assert.deepEqual(db.query('PRAGMA foreign_key_check'), []);

// ---------------------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------------------

test('merge moves versions, events, references and notes to the survivor and keeps the source row', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    const res = await merge(f, 'editor', B, { target_sermon_id: A });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.merged, true);
    assert.equal(res.json.target.id, A);
    assert.deepEqual(res.json.versions_to_move.map(v => [v.id, v.renamed]), [[VB1, false]]);
    assert.deepEqual(res.json.references_to_move, [{ text: 'Romans 8:28', position: 1 }]);
    assert.deepEqual(res.json.references_kept_on_source, ['John 3:16']);
    assert.equal(res.json.note_texts_to_move, 1);

    // Everything moved; nothing was deleted or duplicated.
    assert.deepEqual(sermonsOf(f.db, 'sermon_versions', A), [ids.version1, VB1].sort());
    assert.deepEqual(sermonsOf(f.db, 'sermon_versions', B), []);
    assert.deepEqual(sermonsOf(f.db, 'preaching_events', A), [ids.event1, EB1, EB2].sort());
    assert.deepEqual(sermonsOf(f.db, 'preaching_events', B), []);
    assert.deepEqual(sermonsOf(f.db, 'note_texts', A, 'version_id'), [VB1]);
    assert.deepEqual(rows(f.db, 'SELECT position, reference_text FROM sermon_scripture_refs WHERE sermon_id = ? ORDER BY position', [A]),
      [{ position: 0, reference_text: 'John 3:16' }, { position: 1, reference_text: 'Romans 8:28' }]);
    // The duplicate reference stays on the source: no data is removed.
    assert.deepEqual(rows(f.db, 'SELECT reference_text FROM sermon_scripture_refs WHERE sermon_id = ?', [B]), [{ reference_text: 'John 3:16' }]);
    assert.equal(f.db.query('SELECT scripture_passage FROM sermons WHERE id = ?', [A])[0].scripture_passage, 'John 3:16; Romans 8:28');
    // The source row is kept, hidden through deleted_at, and the whole change is consistent.
    const source = f.db.query('SELECT title, deleted_at FROM sermons WHERE id = ?', [B])[0];
    assert.equal(source.title, 'Alpha Hope Sermon (copy)');
    assert.ok(source.deleted_at);
    fkClean(f.db);

    // The merge record and its single audit row carry ids and counts only.
    const record = f.db.query('SELECT * FROM sermon_merges')[0];
    assert.deepEqual([record.source_sermon_id, record.target_sermon_id, record.merged_by_account_id, record.unmerged_at], [B, A, ids.editor, null]);
    assert.deepEqual([record.moved_version_count, record.moved_event_count, record.moved_reference_count], [1, 2, 1]);
    assert.equal(record.id, res.json.merge_id);
    assert.deepEqual(f.auditActions(), ['sermon.merge']);
    const audit = f.db.query('SELECT * FROM audit_events')[0];
    assert.deepEqual([audit.workspace_id, audit.actor_account_id, audit.target_type, audit.target_id], [ids.w1, ids.editor, 'sermon', A]);
    assert.deepEqual(JSON.parse(audit.details_json), { merge_id: record.id, source_sermon_id: B, moved_versions: 1, moved_events: 2, moved_references: 1 });
    assert.ok(!audit.details_json.includes('Alpha') && !audit.details_json.includes('Sunday'), 'no titles or labels in the audit row');
  });
});

test('a merge where both sermons were preached at the same location on the same date keeps both events', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    assert.equal((await merge(f, 'owner', B, { target_sermon_id: A })).status, 200);
    const same = rows(f.db, 'SELECT id FROM preaching_events WHERE sermon_id = ? AND place_id = ? AND preached_on = ? ORDER BY id', [A, ids.place1, '2025-03-09']);
    assert.deepEqual(same.map(r => r.id), [ids.event1, EB1].sort());
    const list = await f.call('GET', f.w(`/events?sermon_id=${A}`), 'viewer');
    assert.equal(list.json.events.filter(e => e.place_id === ids.place1 && e.preached_on === '2025-03-09').length, 2);
  });
});

test('after a merge the survivor shows every location, the alias is listed on it and the source is hidden everywhere', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    const before = (await f.call('GET', f.w('/places'), 'viewer')).json;
    assert.equal((await merge(f, 'admin', B, { target_sermon_id: A })).status, 200);
    const detail = (await f.call('GET', f.w(`/sermons/${A}`), 'viewer')).json;
    assert.deepEqual([...new Set(detail.preaching_events.map(e => e.place_id))].sort(), [ids.place1, PLACE3].sort());
    assert.deepEqual(detail.merged_sermons.map(m => [m.id, m.title]), [[B, 'Alpha Hope Sermon (copy)']]);
    assert.ok(detail.merged_sermons[0].merge_id);
    const list = (await f.call('GET', f.w('/sermons?archived=include'), 'viewer')).json;
    assert.deepEqual(list.sermons.map(s => s.id), [A]);
    // Location counts: the source is neither counted nor reported as a sermon with no events.
    const after = (await f.call('GET', f.w('/places'), 'viewer')).json;
    assert.equal(after.fallback.eventless_sermon_count, before.fallback.eventless_sermon_count);
    assert.equal(after.fallback.sermon_count, before.fallback.sermon_count);
    const place1 = after.places.find(p => p.id === ids.place1);
    assert.deepEqual([place1.event_count, place1.sermon_count], [2, 1]);
    const search = await f.call('GET', f.w('/search?q=copy'), 'viewer');
    assert.equal(search.status, 200);
    assert.ok(!JSON.stringify(search.json).includes(B), 'the hidden source is not a search result');
  });
});

test('merge refuses an archived survivor, accepts an archived source and rejects bad input', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id = ?', [A]);
    const before = snapshot(f.db);
    const archivedTarget = await merge(f, 'editor', B, { target_sermon_id: A });
    assert.deepEqual([archivedTarget.status, archivedTarget.json], [409, { error: 'target_archived' }]);
    assert.equal(snapshot(f.db), before);
    f.db.execute('UPDATE sermons SET archived_at = NULL WHERE id = ?', [A]);
    f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id = ?', [B]);
    assert.equal((await merge(f, 'editor', B, { target_sermon_id: A })).status, 200, 'an archived source can be merged away');
  });
  await withFixture(async f => {
    duplicateOfA(f.db);
    const before = snapshot(f.db);
    const cases = [
      [{ target_sermon_id: 'not-a-uuid' }, 400, 'target_sermon_id'], [{ target_sermon_id: B }, 400, 'target_sermon_id'], [{}, 400, 'target_sermon_id'],
      [{ target_sermon_id: A, extra: 1 }, 400, 'extra'], [{ target_sermon_id: A, dry_run: 'yes' }, 400, 'dry_run'], [{ target_sermon_id: null }, 400, 'target_sermon_id']
    ];
    for (const [body, status, field] of cases) {
      const res = await merge(f, 'editor', B, body);
      assert.equal(res.status, status, JSON.stringify(body));
      assert.equal(res.json.field, field, JSON.stringify(body));
    }
    assert.equal((await merge(f, 'editor', B, { target_sermon_id: uuid(99) })).status, 404, 'missing target');
    assert.equal((await merge(f, 'editor', uuid(99), { target_sermon_id: A })).status, 404, 'missing source');
    assert.equal(snapshot(f.db), before, 'rejected requests change nothing');
  });
});

// ---------------------------------------------------------------------------------------
// Dry run
// ---------------------------------------------------------------------------------------

test('dry run returns the exact plan of moved rows and changes nothing; the real merge then does exactly that', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    version(f.db, VB2, B, 'Original Alpha'); // collides with A's version label
    const before = snapshot(f.db);
    const plan = await merge(f, 'editor', B, { target_sermon_id: A, dry_run: true });
    assert.equal(plan.status, 200, plan.text);
    assert.equal(plan.json.dry_run, true);
    assert.equal(snapshot(f.db), before, 'a dry run writes nothing, not even an audit row');
    assert.deepEqual(plan.json.events_to_move.map(e => e.id).sort(), [EB1, EB2].sort());
    assert.deepEqual(plan.json.versions_to_move.find(v => v.id === VB2), { id: VB2, label: 'Original Alpha', new_label: 'Original Alpha (merged)', renamed: true });
    const real = await merge(f, 'editor', B, { target_sermon_id: A });
    const { dry_run, ...planFields } = plan.json;
    const { merged, merge_id, target, ...realFields } = real.json;
    assert.deepEqual(realFields, planFields, 'the plan is what happened');
    assert.equal(dry_run, true);
  });
});

// ---------------------------------------------------------------------------------------
// Label collisions
// ---------------------------------------------------------------------------------------

test('colliding version labels are renamed deterministically with the location name and never overwritten', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [PLACE3, ids.w1, 'Lakeside Hall']);
    version(f.db, uuid(40), A, 'Shared');
    version(f.db, uuid(41), B, 'shared');                    // collides ignoring case, preached at Harbor Chapel
    version(f.db, uuid(42), B, 'Shared (Harbor Chapel)');    // the obvious new name is already one of the source's own labels
    version(f.db, uuid(43), B, 'Original Alpha');            // collides, no event, so no location
    version(f.db, uuid(44), B, 'Lakeside only');             // no collision
    event(f.db, uuid(50), B, uuid(41), ids.place1, '2025-01-05');
    const versionsBefore = rows(f.db, 'SELECT id FROM sermon_versions WHERE workspace_id = ?', [ids.w1]).length;
    const res = await merge(f, 'editor', B, { target_sermon_id: A });
    assert.equal(res.status, 200, res.text);
    const byId = Object.fromEntries(rows(f.db, 'SELECT id, label, sermon_id FROM sermon_versions WHERE sermon_id = ?', [A]).map(r => [r.id, r.label]));
    assert.equal(byId[uuid(41)], 'shared (Harbor Chapel) 2');
    assert.equal(byId[uuid(42)], 'Shared (Harbor Chapel)');
    assert.equal(byId[uuid(43)], 'Original Alpha (merged)');
    assert.equal(byId[uuid(44)], 'Lakeside only');
    assert.equal(byId[uuid(40)], 'Shared', 'the survivor keeps its own labels');
    assert.equal(byId[ids.version1], 'Original Alpha');
    assert.equal(Object.keys(byId).length, versionsBefore, 'every version moved');
    const lowered = Object.values(byId).map(l => l.toLowerCase());
    assert.equal(new Set(lowered).size, lowered.length, 'labels stay unique ignoring case');
    const record = (await f.call('GET', f.w(`/sermon-merges/${res.json.merge_id}`), 'viewer')).json;
    assert.deepEqual(record.renamed_versions.map(r => [r.from, r.to]).sort(),
      [['Original Alpha', 'Original Alpha (merged)'], ['shared', 'shared (Harbor Chapel) 2']].sort());
    // The same merge on identical data gives identical labels.
    await withFixture(async g => {
      sermon(g.db, B, 'Duplicate');
      g.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [PLACE3, ids.w1, 'Lakeside Hall']);
      version(g.db, uuid(40), A, 'Shared'); version(g.db, uuid(41), B, 'shared'); version(g.db, uuid(42), B, 'Shared (Harbor Chapel)');
      version(g.db, uuid(43), B, 'Original Alpha'); version(g.db, uuid(44), B, 'Lakeside only'); event(g.db, uuid(50), B, uuid(41), ids.place1, '2025-01-05');
      await merge(g, 'editor', B, { target_sermon_id: A });
      assert.deepEqual(rows(g.db, 'SELECT id, label FROM sermon_versions ORDER BY id'), rows(f.db, 'SELECT id, label FROM sermon_versions ORDER BY id'));
    });
  });
});

test('a renamed label never exceeds the 120 character limit', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    const long = 'L'.repeat(120);
    f.db.execute('UPDATE sermon_versions SET label = ? WHERE id = ?', [long, ids.version1]);
    version(f.db, VB1, B, long.toLowerCase());
    assert.equal((await merge(f, 'editor', B, { target_sermon_id: A })).status, 200);
    const label = f.db.query('SELECT label FROM sermon_versions WHERE id = ?', [VB1])[0].label;
    assert.ok(label.length <= 120 && label.endsWith(' (merged)') && label.toLowerCase() !== long.toLowerCase(), label);
  });
});

// ---------------------------------------------------------------------------------------
// Alias redirect
// ---------------------------------------------------------------------------------------

test('a merged-away id redirects reads to the survivor (also through a chain) and refuses writes', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    sermon(f.db, C, 'Another survivor');
    await merge(f, 'editor', B, { target_sermon_id: A });
    const read = await f.call('GET', f.w(`/sermons/${B}`), 'viewer');
    assert.equal(read.status, 307);
    assert.equal(read.headers.get('location'), f.w(`/sermons/${A}`));
    assert.match(read.headers.get('cache-control'), /no-store/);
    assert.deepEqual(read.json, { merged_into: A, redirect: f.w(`/sermons/${A}`) });
    // Sub-resources and the query string follow.
    const events = await f.call('GET', f.w(`/sermons/${B}/events?x=1`), 'viewer');
    assert.equal(events.status, 307);
    assert.equal(events.headers.get('location'), f.w(`/sermons/${A}/events?x=1`));
    assert.equal((await f.call('GET', events.headers.get('location'), 'viewer')).status, 200);
    // A chain resolves to the final survivor.
    await merge(f, 'editor', A, { target_sermon_id: C });
    for (const id of [A, B]) {
      const hop = await f.call('GET', f.w(`/sermons/${id}`), 'viewer');
      assert.equal(hop.headers.get('location'), f.w(`/sermons/${C}`), id);
    }
    const final = await f.call('GET', f.w(`/sermons/${C}`), 'viewer');
    assert.equal(final.status, 200);
    assert.deepEqual(final.json.merged_sermons.map(m => m.id), [A]);
    // The event filter resolves silently.
    const filtered = await f.call('GET', f.w(`/events?sermon_id=${B}`), 'viewer');
    assert.equal(filtered.status, 200);
    assert.equal(filtered.json.events.length, 3);
    // Writes through an old id are refused with the survivor's id, and change nothing.
    const before = snapshot(f.db);
    for (const [method, path, body] of [['PATCH', `/sermons/${B}`, { title: 'X' }], ['POST', `/sermons/${B}/archive`], ['POST', `/sermons/${B}/events`, { preached_on: '2026-01-04' }],
      ['POST', `/sermons/${B}/merge`, { target_sermon_id: uuid(77) }]]) {
      const res = await f.call(method, f.w(path), 'editor', body);
      assert.deepEqual([res.status, res.json], [409, { error: 'sermon_merged', merged_into: C }], method + ' ' + path);
    }
    assert.equal(snapshot(f.db), before);
    // A viewer is still refused first, and an outsider learns nothing.
    assert.equal((await f.call('PATCH', f.w(`/sermons/${B}`), 'viewer', { title: 'X' })).status, 403);
    assert.deepEqual((await f.call('GET', `/api/workspaces/${ids.w2}/sermons/${B}`, 'owner2')).json, { error: 'not_found' });
    // A merged-away sermon cannot be a merge target.
    sermon(f.db, uuid(5), 'Fresh');
    assert.equal((await merge(f, 'editor', uuid(5), { target_sermon_id: B })).status, 404);
  });
});

// ---------------------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------------------

for (const role of ROLES) {
  test(`authz matrix: ${role} ${role === 'viewer' ? 'is refused' : 'can merge and unmerge'}`, async () => {
    await withFixture(async f => {
      duplicateOfA(f.db);
      const before = snapshot(f.db);
      const res = await merge(f, role, B, { target_sermon_id: A });
      if (role === 'viewer') {
        assert.deepEqual([res.status, res.json], [403, { error: 'forbidden' }]);
        assert.equal(snapshot(f.db), before, 'a viewer changes nothing');
        const dry = await merge(f, role, B, { target_sermon_id: A, dry_run: true });
        assert.equal(dry.status, 403, 'a viewer cannot dry-run either');
        // A viewer can read a merge but not undo it.
        await merge(f, 'owner', B, { target_sermon_id: A });
        const mergeId = f.db.query('SELECT id FROM sermon_merges')[0].id;
        assert.equal((await f.call('GET', f.w(`/sermon-merges/${mergeId}`), 'viewer')).status, 200);
        const mid = snapshot(f.db);
        assert.deepEqual((await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'viewer', {})).json, { error: 'forbidden' });
        assert.equal(snapshot(f.db), mid);
      } else {
        assert.equal(res.status, 200, res.text);
        assert.deepEqual(f.auditActions(), ['sermon.merge']);
        assert.equal(f.db.query('SELECT actor_account_id FROM audit_events')[0].actor_account_id, ids[role]);
        const undo = await f.call('POST', f.w(`/sermon-merges/${res.json.merge_id}/unmerge`), role, {});
        assert.equal(undo.status, 200, undo.text);
        assert.deepEqual(f.auditActions(), ['sermon.merge', 'sermon.unmerge']);
      }
    });
  });
}

test('authz: sessionless, non-member and cross-workspace callers get 401 or the bare 404 and nothing changes', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    await merge(f, 'owner', B, { target_sermon_id: A });
    const mergeId = f.db.query('SELECT id FROM sermon_merges')[0].id;
    const unmerged = uuid(8);
    sermon(f.db, unmerged, 'Loose');
    const before = snapshot(f.db);
    const calls = [
      ['POST', f.w(`/sermons/${unmerged}/merge`), { target_sermon_id: C }],
      ['POST', f.w(`/sermon-merges/${mergeId}/unmerge`), {}],
      ['GET', f.w(`/sermon-merges/${mergeId}`)]
    ];
    for (const [method, path, body] of calls) {
      const anonymous = await f.call(method, path, null, body);
      assert.equal(anonymous.status, 401, method + ' ' + path);
      const outsider = await f.call(method, path, 'outsider', body);
      assert.deepEqual([outsider.status, outsider.json], [404, { error: 'not_found' }], method + ' ' + path);
      // A member of the other workspace names this workspace's ids under their own workspace URL.
      const elsewhere = await f.call(method, path.replace(ids.w1, ids.w2), 'owner2', body);
      assert.deepEqual([elsewhere.status, elsewhere.json], [404, { error: 'not_found' }], method + ' ' + path);
    }
    // Source or target from another workspace: the same bare 404 with no detail, and no change.
    for (const body of [{ target_sermon_id: ids.sermon2 }]) {
      const res = await merge(f, 'owner', unmerged, body);
      assert.deepEqual([res.status, res.json], [404, { error: 'not_found' }]);
    }
    assert.deepEqual((await merge(f, 'owner', ids.sermon2, { target_sermon_id: unmerged })).json, { error: 'not_found' });
    assert.deepEqual((await f.call('POST', `/api/workspaces/${ids.w2}/sermons/${ids.sermon2}/merge`, 'owner2', { target_sermon_id: unmerged })).json, { error: 'not_found' });
    for (const bad of ['not-a-uuid', uuid(404)]) {
      assert.equal((await f.call('POST', f.w(`/sermon-merges/${bad}/unmerge`), 'owner', {})).status, 404);
      assert.equal((await f.call('GET', f.w(`/sermon-merges/${bad}`), 'owner')).status, 404);
    }
    assert.equal(snapshot(f.db), before, 'refused requests change nothing');
  });
});

// ---------------------------------------------------------------------------------------
// Unmerge
// ---------------------------------------------------------------------------------------

const picture = db => JSON.stringify({
  versions: rows(db, 'SELECT id, sermon_id, label FROM sermon_versions ORDER BY id'),
  events: rows(db, 'SELECT id, sermon_id, version_id, place_id, preached_on FROM preaching_events ORDER BY id'),
  refs: rows(db, 'SELECT sermon_id, position, reference_text FROM sermon_scripture_refs ORDER BY sermon_id, position'),
  notes: rows(db, 'SELECT sermon_id, version_id FROM note_texts ORDER BY version_id'),
  sermons: rows(db, 'SELECT id, title, scripture_passage, archived_at, deleted_at FROM sermons ORDER BY id')
});

test('unmerge puts every moved row, label and the source back, drops the alias and can be repeated as a merge', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    version(f.db, VB2, B, 'Original Alpha');
    const before = picture(f.db);
    const merged = await merge(f, 'editor', B, { target_sermon_id: A });
    assert.notEqual(picture(f.db), before);
    const url = f.w(`/sermon-merges/${merged.json.merge_id}/unmerge`);
    const before2 = snapshot(f.db);
    const dry = await f.call('POST', url, 'editor', { dry_run: true });
    assert.equal(dry.status, 200, dry.text);
    assert.deepEqual(dry.json.versions_to_restore.map(v => [v.id, v.restored_label]).sort(), [[VB1, 'Sunday Notes'], [VB2, 'Original Alpha']].sort());
    assert.equal(snapshot(f.db), before2, 'an unmerge dry run writes nothing');
    const undo = await f.call('POST', url, 'editor', {});
    assert.equal(undo.status, 200, undo.text);
    assert.equal(picture(f.db), before, 'the library is exactly as before the merge');
    fkClean(f.db);
    const record = f.db.query('SELECT unmerged_at, unmerged_by_account_id FROM sermon_merges')[0];
    assert.ok(record.unmerged_at);
    assert.equal(record.unmerged_by_account_id, ids.editor);
    assert.deepEqual(f.auditActions(), ['sermon.merge', 'sermon.unmerge']);
    assert.equal(JSON.parse(f.db.query("SELECT details_json FROM audit_events WHERE action = 'sermon.unmerge'")[0].details_json).merge_id, merged.json.merge_id);
    // The old id is a live sermon again, and the record no longer redirects.
    const back = await f.call('GET', f.w(`/sermons/${B}`), 'viewer');
    assert.equal(back.status, 200);
    assert.deepEqual([back.json.id, back.json.versions.length], [B, 2]);
    assert.deepEqual((await f.call('GET', f.w(`/sermons/${A}`), 'viewer')).json.merged_sermons, []);
    assert.equal((await f.call('GET', f.w(`/sermon-merges/${merged.json.merge_id}`), 'viewer')).json.active, false);
    // Once only, but the pair can be merged again.
    assert.deepEqual((await f.call('POST', url, 'editor', {})).json, { error: 'already_unmerged' });
    assert.equal((await merge(f, 'editor', B, { target_sermon_id: A })).status, 200);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 2);
  });
});

test('unmerge leaves post-merge work on the survivor and never breaks a reference', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    const merged = await merge(f, 'editor', B, { target_sermon_id: A });
    const url = f.w(`/sermon-merges/${merged.json.merge_id}/unmerge`);
    // After the merge: a new event, an event repointed to the survivor's own version, and a new event on a moved version.
    const fresh = await f.call('POST', f.w(`/sermons/${A}/events`), 'editor', { preached_on: '2026-02-01', place_id: ids.place1 });
    assert.equal(fresh.status, 201, fresh.text);
    assert.equal((await f.call('PATCH', f.w(`/events/${EB2}`), 'editor', { version_id: ids.version1 })).status, 200);
    const pinned = await f.call('POST', f.w(`/sermons/${A}/events`), 'editor', { preached_on: '2026-03-01', version_id: VB1 });
    assert.equal(pinned.status, 201, pinned.text);
    const dry = await f.call('POST', url, 'editor', { dry_run: true });
    assert.deepEqual(dry.json.versions_left_on_target, [VB1]);
    assert.deepEqual(dry.json.events_left_on_target.sort(), [EB1, EB2].sort());
    const undo = await f.call('POST', url, 'editor', {});
    assert.equal(undo.status, 200, undo.text);
    fkClean(f.db);
    assert.deepEqual(sermonsOf(f.db, 'sermon_versions', B), [], 'a version that an event still uses stays with that event');
    assert.deepEqual(sermonsOf(f.db, 'note_texts', A, 'version_id'), [VB1], 'its note text stays with it');
    assert.ok(sermonsOf(f.db, 'preaching_events', A).includes(fresh.json.id));
    assert.ok(sermonsOf(f.db, 'preaching_events', A).includes(pinned.json.id));
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [B])[0].deleted_at, null, 'the source is live again');
    assert.deepEqual(rows(f.db, 'SELECT reference_text FROM sermon_scripture_refs WHERE sermon_id = ? ORDER BY position', [B]).map(r => r.reference_text), ['John 3:16', 'Romans 8:28']);
    assert.equal(f.db.query('SELECT scripture_passage FROM sermons WHERE id = ?', [A])[0].scripture_passage, 'John 3:16');
  });
});

test('merges unwind in reverse order: a survivor that was itself merged away must be unmerged first', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    sermon(f.db, C, 'Final survivor');
    const before = picture(f.db);
    const first = await merge(f, 'editor', B, { target_sermon_id: A });
    const second = await merge(f, 'editor', A, { target_sermon_id: C });
    assert.equal(second.status, 200, second.text);
    const blocked = await f.call('POST', f.w(`/sermon-merges/${first.json.merge_id}/unmerge`), 'editor', {});
    assert.deepEqual([blocked.status, blocked.json], [409, { error: 'target_merged' }]);
    assert.equal((await f.call('POST', f.w(`/sermon-merges/${second.json.merge_id}/unmerge`), 'editor', {})).status, 200);
    assert.equal((await f.call('POST', f.w(`/sermon-merges/${first.json.merge_id}/unmerge`), 'editor', {})).status, 200);
    assert.equal(picture(f.db), before);
    fkClean(f.db);
  });
});

// ---------------------------------------------------------------------------------------
// Atomicity
// ---------------------------------------------------------------------------------------

test('a failure part-way through rolls the whole merge back: no merge row, no audit row, nothing moved', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    const before = snapshot(f.db);
    f.db.execute("CREATE TRIGGER fail_events BEFORE UPDATE OF sermon_id ON preaching_events BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
    const status = await merge(f, 'editor', B, { target_sermon_id: A }).then(res => res.status, () => 'threw');
    assert.notEqual(status, 200);
    assert.equal(snapshot(f.db), before, 'versions, notes, references, events and the source row are untouched');
    f.db.execute('DROP TRIGGER fail_events');
    assert.equal((await merge(f, 'editor', B, { target_sermon_id: A })).status, 200, 'the merge works once the fault is gone');
  });
  await withFixture(async f => {
    duplicateOfA(f.db);
    const merged = await merge(f, 'editor', B, { target_sermon_id: A });
    const before = snapshot(f.db);
    f.db.execute("CREATE TRIGGER fail_events BEFORE UPDATE OF sermon_id ON preaching_events BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
    const status = await f.call('POST', f.w(`/sermon-merges/${merged.json.merge_id}/unmerge`), 'editor', {}).then(res => res.status, () => 'threw');
    assert.notEqual(status, 200);
    assert.equal(snapshot(f.db), before, 'a failed unmerge leaves the merge in place');
  });
});

test('a sermon that changes between the plan and the write is refused and nothing moves', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    const batch = f.db.batch.bind(f.db);
    f.db.batch = async statements => {
      // Another request adds an event to the source after the plan was read.
      event(f.db, uuid(60), B, null, ids.place1, '2026-07-01');
      return batch(statements);
    };
    const before = snapshot(f.db);
    const res = await merge(f, 'editor', B, { target_sermon_id: A });
    assert.deepEqual([res.status, res.json], [409, { error: 'sermon_changed' }]);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 0);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM audit_events')[0].n, 0);
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [B])[0].deleted_at, null);
    assert.deepEqual(sermonsOf(f.db, 'preaching_events', B), [EB1, EB2, uuid(60)].sort());
    assert.notEqual(snapshot(f.db), before, 'only the injected event differs');
    assert.deepEqual(sermonsOf(f.db, 'sermon_versions', B), [VB1]);
  });
});

// Same row counts before and after: only the identity or a value differs, which a count guard cannot see.
const REPLACED_AFTER_PLAN = {
  'a source event is replaced by another (same count)': db => { db.execute('DELETE FROM preaching_events WHERE id = ?', [EB2]); event(db, uuid(61), B, null, PLACE3, '2025-06-01'); },
  'a source event is moved to another place': db => db.execute('UPDATE preaching_events SET place_id = ? WHERE id = ?', [ids.place1, EB2]),
  'a source event is re-dated': db => db.execute("UPDATE preaching_events SET preached_on = '2025-06-02' WHERE id = ?", [EB2]),
  'a source event is pointed at another version': db => db.execute('UPDATE preaching_events SET version_id = ? WHERE id = ?', [VB1, EB2]),
  'a source version is replaced by another (same count)': db => {
    db.execute('UPDATE preaching_events SET version_id = NULL WHERE version_id = ?', [VB1]);
    db.execute('DELETE FROM sermon_versions WHERE id = ?', [VB1]);
    version(db, VB2, B, 'Sunday Notes');
  },
  'a source version is renamed': db => db.execute("UPDATE sermon_versions SET label = 'Renamed' WHERE id = ?", [VB1]),
  'a source reference is edited': db => db.execute("UPDATE sermon_scripture_refs SET reference_text = 'Acts 2:1' WHERE sermon_id = ? AND position = 1", [B]),
  'a target reference is edited': db => db.execute("UPDATE sermon_scripture_refs SET reference_text = 'Romans 8:28' WHERE sermon_id = ?", [A]),
  'a target version is renamed to the label of a moved one': db => db.execute("UPDATE sermon_versions SET label = 'Sunday Notes' WHERE id = ?", [ids.version1])
};
for (const [name, change] of Object.entries(REPLACED_AFTER_PLAN)) {
  test(`merge guard: when ${name} after the plan was read, nothing moves`, async () => {
    await withFixture(async f => {
      duplicateOfA(f.db);
      const batch = f.db.batch.bind(f.db);
      f.db.batch = async statements => { change(f.db); return batch(statements); };
      const res = await merge(f, 'editor', B, { target_sermon_id: A });
      assert.deepEqual([res.status, res.json], [409, { error: 'sermon_changed' }]);
      assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 0);
      assert.equal(f.db.query('SELECT COUNT(*) AS n FROM audit_events')[0].n, 0);
      assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [B])[0].deleted_at, null);
      assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [A])[0].n, 1, 'the survivor gained no event');
      assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_versions WHERE sermon_id = ?', [A])[0].n, 1, 'the survivor gained no version');
      assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_scripture_refs WHERE sermon_id = ?', [A])[0].n, 1, 'the survivor gained no reference');
      fkClean(f.db);
    });
  });
}

// ---------------------------------------------------------------------------------------
// locations[] on the sermon detail
// ---------------------------------------------------------------------------------------

test('GET /sermons/:id returns locations[]: one group per place with every date and its version label, no-location last', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    event(f.db, uuid(62), B, null, null, null);
    f.db.execute("UPDATE preaching_events SET date_precision = 'unknown' WHERE id = ?", [uuid(62)]);
    const unmerged = (await f.call('GET', f.w(`/sermons/${A}`), 'viewer')).json;
    assert.deepEqual(unmerged.locations, [{
      place_id: ids.place1, name: 'Harbor Chapel',
      dates: [{ event_id: ids.event1, preached_on: '2025-03-09', date_precision: 'exact', raw_date: null, occasion: null, version_id: ids.version1, version_label: 'Original Alpha' }]
    }]);

    assert.equal((await merge(f, 'editor', B, { target_sermon_id: A })).status, 200);
    const detail = (await f.call('GET', f.w(`/sermons/${A}`), 'viewer')).json;
    assert.deepEqual(detail.locations.map(g => [g.place_id, g.name]), [[PLACE3, 'Lakeside Hall'], [ids.place1, 'Harbor Chapel'], [null, null]],
      'newest group first (Lakeside, June), then Harbor Chapel (March), the no-location group last');
    const harbor = detail.locations[1].dates;
    assert.deepEqual(harbor.map(d => [d.event_id, d.preached_on, d.version_label]).sort(),
      [[ids.event1, '2025-03-09', 'Original Alpha'], [EB1, '2025-03-09', 'Sunday Notes']].sort(),
      'two events at the same location on the same date are two entries');
    assert.deepEqual(detail.locations[0].dates.map(d => [d.event_id, d.version_id, d.version_label]), [[EB2, null, null]]);
    assert.deepEqual(detail.locations[2].dates.map(d => [d.event_id, d.preached_on, d.date_precision]), [[uuid(62), null, 'unknown']]);
    assert.equal(detail.locations.reduce((n, g) => n + g.dates.length, 0), detail.preaching_events.length, 'every event is in exactly one group');
  });
});

test('merge guard: references, labels and events with quotes, backslashes and non-ASCII text still merge (no false sermon_changed)', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Source');
    version(f.db, VB1, B, 'Original Alpha');
    event(f.db, EB1, B, VB1, ids.place1, '2025-03-09');
    ref(f.db, B, 0, 'Salmo 23:1 \u201Cel Se\u00F1or\u201D \\ "x"');
    f.db.execute("UPDATE sermon_versions SET label = 'Original Alpha' WHERE id = ?", [ids.version1]);
    const res = await merge(f, 'editor', B, { target_sermon_id: A });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.versions_to_move.map(v => [v.new_label, v.renamed]), [['Original Alpha (Harbor Chapel)', true]]);
    assert.deepEqual(res.json.references_to_move.map(r => r.text), ['Salmo 23:1 \u201Cel Se\u00F1or\u201D \\ "x"']);
  });
});

test('two merges of the same source cannot both succeed', async () => {
  await withFixture(async f => {
    duplicateOfA(f.db);
    sermon(f.db, C, 'Other');
    const batch = f.db.batch.bind(f.db);
    // Simulate the race: a competing merge of B lands (as a record) right before this request's transaction.
    f.db.batch = async statements => {
      f.db.execute("INSERT INTO sermon_merges(id,workspace_id,source_sermon_id,target_sermon_id,plan_json,moved_version_count,moved_event_count,moved_reference_count) VALUES (?,?,?,?,'{}',0,0,0)", [uuid(70), ids.w1, B, C]);
      return batch(statements);
    };
    const res = await merge(f, 'editor', B, { target_sermon_id: A });
    assert.deepEqual([res.status, res.json], [409, { error: 'conflict' }]);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_merges')[0].n, 1, 'only the competing record exists');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM audit_events')[0].n, 0);
    assert.deepEqual(sermonsOf(f.db, 'preaching_events', B), [EB1, EB2].sort());
    assert.deepEqual(sermonsOf(f.db, 'sermon_versions', B), [VB1]);
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [B])[0].deleted_at, null);
  });
});
