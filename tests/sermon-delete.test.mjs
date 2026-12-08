import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';

const uuid = n => `c2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}

test('Owner, Admin and Editor can soft-delete; Viewer gets 403; cross-workspace and repeat delete get 404', async () => {
  for (const role of ['owner', 'admin', 'editor']) {
    await withFixture(async f => {
      const res = await f.call('DELETE', f.w(`/sermons/${ids.sermon1}`), role);
      assert.equal(res.status, 200, `${role}: ${res.text}`);
      assert.deepEqual(res.json, { sermon_id: ids.sermon1, deleted: true });

      const row = f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0];
      assert.ok(row.deleted_at, 'deleted_at must be set');
      assert.deepEqual(f.auditActions(), ['sermon.delete']);

      // Repeat delete returns 404 and adds no second audit row.
      const again = await f.call('DELETE', f.w(`/sermons/${ids.sermon1}`), role);
      assert.equal(again.status, 404);
      assert.deepEqual(f.auditActions(), ['sermon.delete']);
    });
  }

  await withFixture(async f => {
    const viewer = await f.call('DELETE', f.w(`/sermons/${ids.sermon1}`), 'viewer');
    assert.equal(viewer.status, 403);
    assert.equal(viewer.json.error, 'forbidden');

    const anon = await f.call('DELETE', f.w(`/sermons/${ids.sermon1}`), null);
    assert.equal(anon.status, 401);

    const outsider = await f.call('DELETE', f.w(`/sermons/${ids.sermon1}`), 'outsider');
    assert.equal(outsider.status, 404);

    // Another workspace's sermon gets 404 and is untouched.
    const cross = await f.call('DELETE', f.w(`/sermons/${ids.sermon2}`), 'owner');
    assert.equal(cross.status, 404);
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon2])[0].deleted_at, null);

    // Malformed id gets 404.
    const bad = await f.call('DELETE', f.w('/sermons/not-a-uuid'), 'owner');
    assert.equal(bad.status, 404);

    // Original sermon1 is still live.
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, null);
    assert.deepEqual(f.auditActions(), []);
  });
});

test('deleting a merged-away sermon id returns 409 sermon_merged', async () => {
  await withFixture(async f => {
    const sourceId = uuid(1);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [sourceId, ids.w1, 'Duplicate Sermon']);
    const merged = await f.call('POST', f.w(`/sermons/${sourceId}/merge`), 'editor', { target_sermon_id: ids.sermon1 });
    assert.equal(merged.status, 200, merged.text);

    const del = await f.call('DELETE', f.w(`/sermons/${sourceId}`), 'owner');
    assert.equal(del.status, 409);
    assert.equal(del.json.error, 'sermon_merged');
    assert.equal(del.json.merged_into, ids.sermon1);
  });
});

test('after delete, sermon is absent from all readers (sermons, sermon detail, events, places, search, quick, find-in-notes)', async () => {
  await withFixture(async f => {
    const sermonId = uuid(10);
    const versionId = uuid(11);
    const eventId = uuid(12);

    f.db.execute(`INSERT INTO sermons(id,workspace_id,title,scripture_passage) VALUES (?,?,?,?)`,
      [sermonId, ids.w1, 'Ephemeral Grace', 'Romans 8:28']);
    f.db.execute(`INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)`,
      [ids.w1, sermonId, 'Romans 8:28']);
    f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,indexing_state) VALUES (?,?,?,?,?,?,?)`,
      [versionId, ids.w1, sermonId, 'Notes v1', 'google_doc', 'ephemeralDoc01', 'indexed']);
    f.db.execute(`INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)`,
      [ids.w1, sermonId, versionId, 'Ephemeral lantern in the valley']);
    f.db.execute(`INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)`,
      [eventId, ids.w1, sermonId, versionId, ids.place1, '2025-04-01', 'exact']);

    // Sanity check: visible in every reader before delete.
    assert.ok((await f.call('GET', f.w('/sermons'), 'viewer')).json.sermons.some(s => s.id === sermonId));
    assert.equal((await f.call('GET', f.w(`/sermons/${sermonId}`), 'viewer')).status, 200);
    assert.ok((await f.call('GET', f.w('/events'), 'viewer')).json.events.some(e => e.sermon_id === sermonId));
    const placesBefore = (await f.call('GET', f.w('/places'), 'viewer')).json.places.find(p => p.id === ids.place1);
    assert.equal(placesBefore.sermon_count, 2);
    assert.equal(placesBefore.event_count, 2);
    assert.ok((await f.call('GET', f.w('/search?q=lantern'), 'viewer')).json.notesMatches.some(m => m.sermon_id === sermonId));
    assert.ok((await f.call('GET', f.w('/search?q=Romans+8:28'), 'viewer')).json.metadataMatches.some(m => m.sermon_id === sermonId));
    assert.ok((await f.call('GET', f.w('/search/quick?q=Ephemeral'), 'viewer')).json.sermonMatches.some(m => m.sermon_id === sermonId));
    assert.equal((await f.call('GET', f.w(`/sermons/${sermonId}/find-in-notes?q=lantern`), 'viewer')).status, 200);

    // Delete the sermon.
    const del = await f.call('DELETE', f.w(`/sermons/${sermonId}`), 'editor');
    assert.equal(del.status, 200);

    // 1. GET /sermons
    const list = await f.call('GET', f.w('/sermons?archived=include'), 'viewer');
    assert.equal(list.status, 200);
    assert.equal(list.json.sermons.some(s => s.id === sermonId), false);

    // 2. GET /sermons/:id -> 404
    assert.equal((await f.call('GET', f.w(`/sermons/${sermonId}`), 'viewer')).status, 404);

    // 3. GET /events
    const events = await f.call('GET', f.w('/events'), 'viewer');
    assert.equal(events.status, 200);
    assert.equal(events.json.events.some(e => e.sermon_id === sermonId), false);
    assert.equal((await f.call('GET', f.w(`/events?sermon_id=${sermonId}`), 'viewer')).status, 404);

    // 4. Place counts in GET /places (and with include_archived=true)
    for (const q of ['', '?include_archived=true']) {
      const placesAfter = await f.call('GET', f.w(`/places${q}`), 'viewer');
      assert.equal(placesAfter.status, 200);
      const place = placesAfter.json.places.find(p => p.id === ids.place1);
      assert.equal(place.sermon_count, 1);
      assert.equal(place.event_count, 1);
      assert.equal(placesAfter.json.fallback.eventless_sermon_count, 0);
    }

    // 5. GET /search
    const searchText = await f.call('GET', f.w('/search?q=lantern&archived=include'), 'viewer');
    assert.equal(searchText.status, 200);
    assert.equal(searchText.json.notesMatches.some(m => m.sermon_id === sermonId), false);
    const searchRef = await f.call('GET', f.w('/search?q=Romans+8:28&archived=include'), 'viewer');
    assert.equal(searchRef.status, 200);
    assert.equal(searchRef.json.metadataMatches.some(m => m.sermon_id === sermonId), false);

    // 6. GET /search/quick
    const quick = await f.call('GET', f.w('/search/quick?q=Ephemeral&archived=include'), 'viewer');
    assert.equal(quick.status, 200);
    assert.equal(quick.json.sermonMatches.some(m => m.sermon_id === sermonId), false);

    // 7. GET /sermons/:id/find-in-notes -> 404
    assert.equal((await f.call('GET', f.w(`/sermons/${sermonId}/find-in-notes?q=lantern`), 'viewer')).status, 404);
  });
});

test('unmerging a merge whose target was deleted returns 409 and does not revive either sermon', async () => {
  await withFixture(async f => {
    const sourceId = uuid(20);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [sourceId, ids.w1, 'Merged Source']);
    const merged = await f.call('POST', f.w(`/sermons/${sourceId}/merge`), 'editor', { target_sermon_id: ids.sermon1 });
    assert.equal(merged.status, 200, merged.text);
    const mergeId = merged.json.merge_id;

    // Soft-delete the surviving target sermon.
    assert.equal((await f.call('DELETE', f.w(`/sermons/${ids.sermon1}`), 'owner')).status, 200);

    // Both dry_run and real unmerge must return 409 sermon_deleted without touching DB.
    const dry = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'owner', { dry_run: true });
    assert.equal(dry.status, 409);
    assert.equal(dry.json.error, 'sermon_deleted');

    const real = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'owner', {});
    assert.equal(real.status, 409);
    assert.equal(real.json.error, 'sermon_deleted');

    const mergeRow = f.db.query('SELECT unmerged_at FROM sermon_merges WHERE id = ?', [mergeId])[0];
    assert.equal(mergeRow.unmerged_at, null);
    assert.ok(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at);
    assert.ok(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [sourceId])[0].deleted_at);
  });
});

test('unmerging a merge whose source was deleted after the merge returns 409 and does not revive it', async () => {
  await withFixture(async f => {
    const sourceId = uuid(21);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [sourceId, ids.w1, 'Source Deleted After Merge']);
    const merged = await f.call('POST', f.w(`/sermons/${sourceId}/merge`), 'editor', { target_sermon_id: ids.sermon1 });
    assert.equal(merged.status, 200, merged.text);
    const mergeId = merged.json.merge_id;

    // Simulate the source being deleted after the merge (timestamp strictly after merge.created_at).
    f.db.execute(`UPDATE sermons SET deleted_at = '2099-01-01 00:00:00' WHERE workspace_id = ? AND id = ?`, [ids.w1, sourceId]);

    const dry = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'owner', { dry_run: true });
    assert.equal(dry.status, 409);
    assert.equal(dry.json.error, 'sermon_deleted');

    const res = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'owner', {});
    assert.equal(res.status, 409);
    assert.equal(res.json.error, 'sermon_deleted');

    const mergeRow = f.db.query('SELECT unmerged_at FROM sermon_merges WHERE id = ?', [mergeId])[0];
    assert.equal(mergeRow.unmerged_at, null);
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [sourceId])[0].deleted_at, '2099-01-01 00:00:00');
  });

  // Also test same-second deletion recorded via audit_events (where deleted_at == merge.created_at).
  await withFixture(async f => {
    const sourceId = uuid(22);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [sourceId, ids.w1, 'Source Same-Second Delete']);
    const merged = await f.call('POST', f.w(`/sermons/${sourceId}/merge`), 'editor', { target_sermon_id: ids.sermon1 });
    assert.equal(merged.status, 200, merged.text);
    const mergeId = merged.json.merge_id;
    const mergeRow = f.db.query('SELECT created_at FROM sermon_merges WHERE id = ?', [mergeId])[0];
    f.db.execute(`UPDATE sermons SET deleted_at = ? WHERE workspace_id = ? AND id = ?`, [mergeRow.created_at, ids.w1, sourceId]);
    f.db.execute(
      `INSERT INTO audit_events(id,workspace_id,actor_account_id,action,target_type,target_id,created_at)
       VALUES (?,?,?,'sermon.delete','sermon',?,?)`,
      [uuid(23), ids.w1, ids.owner, sourceId, mergeRow.created_at]
    );

    const res = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'owner', {});
    assert.equal(res.status, 409);
    assert.equal(res.json.error, 'sermon_deleted');
    assert.equal(f.db.query('SELECT unmerged_at FROM sermon_merges WHERE id = ?', [mergeId])[0].unmerged_at, null);
  });

  // A 1-second wall-clock boundary between mergeSermon statements must not block unmerge.
  await withFixture(async f => {
    const sourceId = uuid(24);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [sourceId, ids.w1, 'Source 1s Skew']);
    const merged = await f.call('POST', f.w(`/sermons/${sourceId}/merge`), 'editor', { target_sermon_id: ids.sermon1 });
    assert.equal(merged.status, 200, merged.text);
    const mergeId = merged.json.merge_id;
    f.db.execute(
      `UPDATE sermons SET deleted_at = datetime((SELECT created_at FROM sermon_merges WHERE id = ?), '+1 second')
       WHERE workspace_id = ? AND id = ?`,
      [mergeId, ids.w1, sourceId]
    );
    const res = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'owner', {});
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.unmerged, true);
  });
});
