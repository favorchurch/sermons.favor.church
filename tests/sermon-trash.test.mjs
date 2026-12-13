import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';
import { undeleteSermon } from '../src/api/sermon-trash.ts';
import { Conflict } from '../src/api/http.ts';

// Trash list (GET /trash) and undelete (POST /sermons/:id/undelete). Synthetic data only.

const uuid = n => `c3000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TRASH = '/trash';

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}
const rows = (f, sql, args = []) => f.db.query(sql, args).map(row => ({ ...row }));
const del = (f, id, who = 'editor') => f.call('DELETE', f.w(`/sermons/${id}`), who);
const undelete = (f, id, who = 'editor') => f.call('POST', f.w(`/sermons/${id}/undelete`), who, {});
const trashIds = async (f, who = 'owner') => {
  const res = await f.call('GET', f.w(TRASH), who);
  assert.equal(res.status, 200, res.text);
  return res.json.sermons.map(s => s.sermon_id);
};
const live = (f, id, title) => f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [id, ids.w1, title]);

test('the list shows a deleted sermon and hides live, merged-away and other-workspace ones', async () => {
  await withFixture(async f => {
    const liveId = uuid(1), source = uuid(2), target = uuid(3);
    live(f, liveId, 'Still Live');
    live(f, source, 'Merged Away'); live(f, target, 'Merge Survivor');
    assert.equal((await f.call('POST', f.w(`/sermons/${source}/merge`), 'editor', { target_sermon_id: target })).status, 200);
    // The merge hid the source through deleted_at, as a delete would.
    assert.ok(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [source])[0].deleted_at);
    // Another workspace's deleted sermon is never listed.
    f.db.execute("UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", [ids.sermon2]);

    assert.deepEqual(await trashIds(f), []);
    assert.equal((await del(f, ids.sermon1)).status, 200);

    const res = await f.call('GET', f.w(TRASH), 'owner');
    assert.equal(res.json.total, 1);
    assert.equal(res.json.sermons.length, 1);
    const [row] = res.json.sermons;
    assert.deepEqual(Object.keys(row).sort(), ['deleted_at', 'deleted_by', 'place_names', 'preaching_count', 'scripture_references', 'sermon_id', 'title']);
    assert.equal(row.sermon_id, ids.sermon1);
    assert.equal(row.title, 'Alpha Hope Sermon');
    assert.deepEqual(row.scripture_references, ['John 3:16']);
    assert.deepEqual(row.deleted_by, { account_id: ids.editor, display_name: 'editor' });
    assert.equal(row.preaching_count, 1);
    assert.deepEqual(row.place_names, ['Harbor Chapel']);
    assert.match(row.deleted_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    assert.equal(res.text.includes('Merged Away'), false);
    assert.equal(res.text.includes('Beta Secret'), false);

    // Unmerging puts the source back live; it is still not in the Trash.
    const mergeId = f.db.query('SELECT id FROM sermon_merges')[0].id;
    assert.equal((await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'owner', {})).status, 200);
    assert.deepEqual(await trashIds(f), [ids.sermon1]);
  });
});

test('the list is newest deletion first and pages with limit and offset', async () => {
  await withFixture(async f => {
    const [a, b, c] = [uuid(10), uuid(11), uuid(12)];
    for (const [id, at] of [[a, '2026-01-01 10:00:00'], [b, '2026-01-03 10:00:00'], [c, '2026-01-02 10:00:00']]) {
      live(f, id, 'S' + id.slice(-2));
      f.db.execute('UPDATE sermons SET deleted_at = ? WHERE id = ?', [at, id]);
    }
    assert.deepEqual(await trashIds(f), [b, c, a]);
    const page = await f.call('GET', f.w(`${TRASH}?limit=1&offset=1`), 'owner');
    assert.deepEqual(page.json.sermons.map(s => s.sermon_id), [c]);
    assert.equal(page.json.total, 3);
    assert.equal((await f.call('GET', f.w(`${TRASH}?limit=0`), 'owner')).status, 400);
    assert.equal((await f.call('GET', f.w(`${TRASH}?limit=101`), 'owner')).status, 400);
    assert.equal((await f.call('GET', f.w(`${TRASH}?offset=x`), 'owner')).status, 400);
  });
});

test('Owner, Admin and Editor can list and undelete; Viewer gets 403 on both and nothing changes', async () => {
  for (const role of ['owner', 'admin', 'editor']) {
    await withFixture(async f => {
      assert.equal((await del(f, ids.sermon1, 'owner')).status, 200);
      assert.deepEqual(await trashIds(f, role), [ids.sermon1]);
      const res = await undelete(f, ids.sermon1, role);
      assert.equal(res.status, 200, `${role}: ${res.text}`);
      assert.deepEqual(res.json, { sermon_id: ids.sermon1, deleted: false });
      assert.deepEqual(await trashIds(f, role), []);
    });
  }
  await withFixture(async f => {
    assert.equal((await del(f, ids.sermon1, 'owner')).status, 200);
    const list = await f.call('GET', f.w(TRASH), 'viewer');
    assert.equal(list.status, 403);
    assert.equal(list.json.error, 'forbidden');
    assert.equal(list.text.includes('Alpha Hope'), false);
    const res = await undelete(f, ids.sermon1, 'viewer');
    assert.equal(res.status, 403);
    assert.equal(res.json.error, 'forbidden');
    assert.ok(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at);
    assert.deepEqual(f.auditActions(), ['sermon.delete']);
    assert.equal((await f.call('GET', f.w(TRASH), null)).status, 401);
    assert.equal((await undelete(f, ids.sermon1, null)).status, 401);
  });
});

test('another workspace, a non-member and a malformed id are 404 and change nothing', async () => {
  await withFixture(async f => {
    f.db.execute('UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon2]);
    const cross = await undelete(f, ids.sermon2, 'owner');
    assert.equal(cross.status, 404);
    assert.deepEqual(cross.json, { error: 'not_found' });
    assert.ok(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon2])[0].deleted_at);
    assert.equal((await undelete(f, uuid(99), 'owner')).status, 404);
    assert.equal((await undelete(f, 'not-a-uuid', 'owner')).status, 404);
    assert.equal((await undelete(f, ids.sermon1, 'outsider')).status, 404);
    assert.equal((await f.call('GET', f.w(TRASH), 'outsider')).status, 404);
    assert.deepEqual(f.auditActions(), []);
  });
});

test('a second undelete and an undelete of a live sermon are 409 not_deleted and write one audit row in total', async () => {
  await withFixture(async f => {
    assert.equal((await undelete(f, ids.sermon1)).json.error, 'not_deleted', 'a live sermon is not deleted');
    assert.deepEqual(f.auditActions(), []);
    assert.equal((await del(f, ids.sermon1)).status, 200);
    assert.equal((await undelete(f, ids.sermon1)).status, 200);
    const again = await undelete(f, ids.sermon1);
    assert.equal(again.status, 409);
    assert.equal(again.json.error, 'not_deleted');
    assert.deepEqual(f.auditActions(), ['sermon.delete', 'sermon.undelete']);
    const [audit] = rows(f, "SELECT target_type, target_id, actor_account_id, details_json FROM audit_events WHERE action = 'sermon.undelete'");
    assert.deepEqual(audit, { target_type: 'sermon', target_id: ids.sermon1, actor_account_id: ids.editor, details_json: '{}' });
    // A delete after an undelete is a new deletion: it lists again and undeletes again.
    assert.equal((await del(f, ids.sermon1)).status, 200);
    assert.deepEqual(await trashIds(f), [ids.sermon1]);
    assert.equal((await undelete(f, ids.sermon1)).status, 200);
    assert.deepEqual(f.auditActions(), ['sermon.delete', 'sermon.undelete', 'sermon.delete', 'sermon.undelete']);
  });
});

test('undelete brings the sermon back into /sermons, /all-sermons, /search, /tags and place counts', async () => {
  await withFixture(async f => {
    const id = uuid(20), versionId = uuid(21), eventId = uuid(22);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage) VALUES (?,?,?,?)', [id, ids.w1, 'Ephemeral Grace', 'Romans 8:28']);
    f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, id, 'Romans 8:28']);
    f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,indexing_state) VALUES (?,?,?,?,?,?,?)`,
      [versionId, ids.w1, id, 'Notes v1', 'google_doc', 'ephemeralDoc01', 'indexed']);
    f.db.execute('INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)', [ids.w1, id, versionId, 'Ephemeral lantern in the valley']);
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
      [eventId, ids.w1, id, versionId, ids.place1, '2025-04-01', 'exact']);
    for (const name of ['Grace', 'Valley']) assert.equal((await f.call('POST', f.w(`/sermons/${id}/tags`), 'editor', { name })).status, 201);

    const view = async () => {
      const place = (await f.call('GET', f.w('/places'), 'viewer')).json.places.find(p => p.id === ids.place1);
      const tags = (await f.call('GET', f.w('/tags'), 'viewer')).json.tags;
      const all = await f.call('GET', f.w('/all-sermons'), 'viewer');
      return {
        sermons: (await f.call('GET', f.w('/sermons'), 'viewer')).json.sermons.some(s => s.id === id),
        all: all.json.sermons.some(s => s.id === id),
        notes: (await f.call('GET', f.w('/search?q=lantern'), 'viewer')).json.notesMatches.some(m => m.sermon_id === id),
        meta: (await f.call('GET', f.w('/search?q=Romans+8:28'), 'viewer')).json.metadataMatches.some(m => m.sermon_id === id),
        quick: (await f.call('GET', f.w('/search/quick?q=Ephemeral'), 'viewer')).json.sermonMatches.some(m => m.sermon_id === id),
        detail: (await f.call('GET', f.w(`/sermons/${id}`), 'viewer')).status,
        tagUses: Object.fromEntries(tags.map(t => [t.name, t.uses])),
        place: [place.sermon_count, place.event_count]
      };
    };
    const tagState = () => ({
      cache: f.db.query('SELECT tags_json FROM sermons WHERE id = ?', [id])[0].tags_json,
      links: rows(f, 'SELECT tag_id, status, position, merge_id, created_at, updated_at FROM sermon_tags WHERE sermon_id = ? ORDER BY position', [id])
    });

    const before = await view();
    assert.deepEqual(before, { sermons: true, all: true, notes: true, meta: true, quick: true, detail: 200, tagUses: { Grace: 1, Valley: 1 }, place: [2, 2] });
    const tagsBefore = tagState();
    assert.equal(JSON.parse(tagsBefore.cache).length, 2);
    assert.equal(tagsBefore.links.length, 2);

    assert.equal((await del(f, id)).status, 200);
    assert.deepEqual(await view(), { sermons: false, all: false, notes: false, meta: false, quick: false, detail: 404, tagUses: {}, place: [1, 1] });
    assert.deepEqual(tagState(), tagsBefore, 'delete leaves tags_json and sermon_tags alone');

    assert.equal((await undelete(f, id)).status, 200);
    assert.deepEqual(await view(), before);
    assert.deepEqual(tagState(), tagsBefore, 'undelete leaves tags_json and sermon_tags alone');
    assert.deepEqual((await f.call('GET', f.w(`/sermons/${id}`), 'viewer')).json.tags, ['Grace', 'Valley']);
  });
});

test('an archived sermon stays archived through delete and undelete', async () => {
  await withFixture(async f => {
    assert.equal((await f.call('POST', f.w(`/sermons/${ids.sermon1}/archive`), 'editor', {})).status, 200);
    assert.equal((await del(f, ids.sermon1)).status, 200);
    assert.equal((await f.call('GET', f.w(TRASH), 'owner')).json.sermons.length, 1);
    assert.equal((await undelete(f, ids.sermon1)).status, 200);
    assert.equal((await f.call('GET', f.w('/sermons?archived=only'), 'viewer')).json.sermons.length, 1);
    assert.equal((await f.call('GET', f.w('/sermons'), 'viewer')).json.sermons.length, 0);
  });
});

test('a merged-away sermon cannot be undeleted: the route says 409 sermon_merged and the handler guard holds too', async () => {
  await withFixture(async f => {
    const source = uuid(30);
    live(f, source, 'Duplicate');
    assert.equal((await f.call('POST', f.w(`/sermons/${source}/merge`), 'editor', { target_sermon_id: ids.sermon1 })).status, 200);
    const res = await undelete(f, source);
    assert.equal(res.status, 409);
    assert.equal(res.json.error, 'sermon_merged');
    assert.equal(res.json.merged_into, ids.sermon1);
    assert.ok(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [source])[0].deleted_at);

    // Called without the route layer, the statement itself refuses and nothing is audited.
    const ctx = { env: f.env, request: f.request('POST', f.w(`/sermons/${source}/undelete`), 'editor', {}), url: new URL('https://x.test/'),
      workspaceId: ids.w1, actorId: ids.editor, role: 'editor', params: { sermonId: source } };
    await assert.rejects(() => undeleteSermon(ctx), error => error instanceof Conflict && error.code === 'sermon_merged');
    assert.ok(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [source])[0].deleted_at);
    assert.equal(f.auditActions().includes('sermon.undelete'), false);
  });
});

test('deleted_by is the latest sermon.delete actor; place_names are distinct, sorted and skip no-location events; counts are all preachings', async () => {
  await withFixture(async f => {
    const id = uuid(40), p2 = uuid(41);
    live(f, id, 'Many Places');
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [p2, ids.w1, 'alpha Hall']);
    let n = 50;
    for (const [place, on] of [[ids.place1, '2025-01-05'], [ids.place1, '2025-02-05'], [p2, '2025-03-05'], [null, '2025-04-05']]) {
      f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?)', [uuid(n++), ids.w1, id, place, on, 'exact']);
    }
    // No audit row yet: deleted_by is null.
    f.db.execute("UPDATE sermons SET deleted_at = '2026-01-01 00:00:00' WHERE id = ?", [id]);
    let [row] = (await f.call('GET', f.w(TRASH), 'owner')).json.sermons;
    assert.equal(row.deleted_by, null);
    assert.equal(row.preaching_count, 4);
    assert.deepEqual(row.place_names, ['alpha Hall', 'Harbor Chapel']);
    // Two delete rows: the latest wins, and another sermon's rows never count.
    for (const [actor, target, at, rid] of [[ids.admin, id, '2026-01-01 00:00:00', 60], [ids.owner, id, '2026-01-02 00:00:00', 61], [ids.viewer, ids.sermon1, '2026-01-03 00:00:00', 62]]) {
      f.db.execute("INSERT INTO audit_events(id,workspace_id,actor_account_id,action,target_type,target_id,created_at) VALUES (?,?,?,'sermon.delete','sermon',?,?)", [uuid(rid), ids.w1, actor, target, at]);
    }
    [row] = (await f.call('GET', f.w(TRASH), 'owner')).json.sermons;
    assert.deepEqual(row.deleted_by, { account_id: ids.owner, display_name: 'owner' });
    // A sermon with no preaching has no places.
    live(f, uuid(70), 'Bare');
    f.db.execute("UPDATE sermons SET deleted_at = '2026-01-05 00:00:00' WHERE id = ?", [uuid(70)]);
    const bare = (await f.call('GET', f.w(TRASH), 'owner')).json.sermons[0];
    assert.equal(bare.sermon_id, uuid(70));
    assert.deepEqual([bare.preaching_count, bare.place_names, bare.scripture_references], [0, [], []]);
  });
});
