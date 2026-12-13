import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';

// GET /places/:id for a place that was merged away answers 200 {merged_into}. Synthetic data only.

const uuid = n => `c5000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [B, C] = [uuid(1), uuid(2)];

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}
const mkPlace = (f, id, name) => f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [id, ids.w1, name]);
const merge = async (f, source, target) => {
  const res = await f.call('POST', f.w(`/places/${source}/merge`), 'editor', { target_place_id: target });
  assert.equal(res.status, 200, res.text);
};
const get = (f, id, who = 'viewer', query = '') => f.call('GET', f.w(`/places/${id}${query}`), who);

test('a single merge: the merged-away id answers 200 {merged_into} and nothing else, never cached', async () => {
  await withFixture(async f => {
    mkPlace(f, B, 'Second Chapel');
    await merge(f, ids.place1, B);
    const res = await get(f, ids.place1);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { merged_into: B });
    assert.equal(res.headers.get('location'), null);
    assert.match(res.headers.get('cache-control'), /no-store/);
    // The survivor is a normal place with its history and the merged name as an alias.
    const survivor = await get(f, B);
    assert.equal(survivor.status, 200);
    assert.deepEqual(survivor.json.aliases, ['Harbor Chapel']);
    assert.equal(survivor.json.event_count, 1);
    // Any member may read; the query string does not change the answer.
    for (const who of ['owner', 'admin', 'editor', 'viewer']) assert.deepEqual((await get(f, ids.place1, who)).json, { merged_into: B }, who);
    assert.deepEqual((await get(f, ids.place1, 'viewer', '?include_archived=true')).json, { merged_into: B });
  });
});

test('a chain of two merges resolves the oldest id to the final survivor', async () => {
  await withFixture(async f => {
    mkPlace(f, B, 'Second Chapel'); mkPlace(f, C, 'Third Chapel');
    await merge(f, ids.place1, B);
    await merge(f, B, C);
    for (const id of [ids.place1, B]) {
      const res = await get(f, id);
      assert.equal(res.status, 200, id);
      assert.deepEqual(res.json, { merged_into: C }, id);
    }
    assert.equal((await get(f, C)).json.id, C);
  });
});

test('a longer chain still resolves, even if an older merge row was never re-pointed', async () => {
  await withFixture(async f => {
    const D = uuid(3);
    mkPlace(f, B, 'Second Chapel'); mkPlace(f, C, 'Third Chapel'); mkPlace(f, D, 'Fourth Chapel');
    await merge(f, ids.place1, B);
    await merge(f, B, C);
    await merge(f, C, D);
    // Put the first hops back to pointing at their direct targets: resolution must follow the rows, not rely on re-pointing.
    f.db.execute('UPDATE place_merges SET target_place_id = ? WHERE source_place_id = ?', [B, ids.place1]);
    f.db.execute('UPDATE place_merges SET target_place_id = ? WHERE source_place_id = ?', [C, B]);
    for (const id of [ids.place1, B, C]) assert.equal((await get(f, id)).json.merged_into, D, id);
  });
});

test('a live place returns its normal DTO, unchanged by the merge history behind it', async () => {
  await withFixture(async f => {
    mkPlace(f, B, 'Second Chapel');
    const list = (await f.call('GET', f.w('/places'), 'viewer')).json.places.find(p => p.id === ids.place1);
    const live = await get(f, ids.place1);
    assert.equal(live.status, 200);
    assert.deepEqual(live.json, list);
    assert.equal(live.json.merged_into, undefined);
    await merge(f, B, ids.place1);
    const after = await get(f, ids.place1);
    assert.equal(after.status, 200);
    assert.deepEqual(after.json.aliases, ['Second Chapel']);
    assert.deepEqual(Object.keys(after.json).sort(), Object.keys(list).sort());
    assert.equal(after.json.merged_into, undefined);
  });
});

test('an id merged in another workspace, an unknown id, a dangling merge and a non-member are 404', async () => {
  await withFixture(async f => {
    // w2 merged a place away: its id means nothing in w1.
    const foreign = uuid(10);
    f.db.execute('INSERT INTO place_merges(id,workspace_id,source_place_id,source_display_name,target_place_id,moved_event_count) VALUES (?,?,?,?,?,0)',
      [uuid(11), ids.w2, foreign, 'Gone Chapel', ids.place2]);
    const cross = await get(f, foreign);
    assert.equal(cross.status, 404);
    assert.deepEqual(cross.json, { error: 'not_found' });
        // The workspace that did merge it resolves it (through its own path).
    const own = await f.call('GET', `/api/workspaces/${ids.w2}/places/${foreign}`, 'owner2');
    assert.equal(own.status, 200);
    assert.deepEqual(own.json, { merged_into: ids.place2 });
    // Another workspace's live place by id is also a bare 404.
    assert.equal((await get(f, ids.place2)).status, 404);
    // A merge row whose target is gone resolves to nothing.
    f.db.execute('INSERT INTO place_merges(id,workspace_id,source_place_id,source_display_name,target_place_id,moved_event_count) VALUES (?,?,?,?,?,0)',
      [uuid(12), ids.w1, uuid(13), 'Orphan', uuid(14)]);
    assert.equal((await get(f, uuid(13))).status, 404);
    assert.equal((await get(f, uuid(15))).status, 404);
    assert.equal((await get(f, 'not-a-uuid')).status, 404);
    mkPlace(f, B, 'Second Chapel');
    await merge(f, ids.place1, B);
    assert.equal((await get(f, ids.place1, 'outsider')).status, 404);
  });
});
