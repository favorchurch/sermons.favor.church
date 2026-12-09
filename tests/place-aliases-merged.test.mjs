import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';

// GET /places/:id for a place that was merged away. Synthetic data only.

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
const redirect = (id, query = '') => `/api/workspaces/${ids.w1}/places/${id}${query}`;

test('a single merge: the merged-away id answers 307 to the survivor, never cached', async () => {
  await withFixture(async f => {
    mkPlace(f, B, 'Second Chapel');
    await merge(f, ids.place1, B);
    const res = await get(f, ids.place1);
    assert.equal(res.status, 307);
    assert.deepEqual(res.json, { merged_into: B, redirect: redirect(B) });
    assert.equal(res.headers.get('location'), redirect(B));
    assert.match(res.headers.get('cache-control'), /no-store/);
    // The redirect target is the survivor with its history and the merged name as an alias.
    const survivor = await get(f, B);
    assert.equal(survivor.status, 200);
    assert.deepEqual(survivor.json.aliases, ['Harbor Chapel']);
    assert.equal(survivor.json.event_count, 1);
    // Any member may read; the query string (include_archived) rides along.
    for (const who of ['owner', 'admin', 'editor', 'viewer']) assert.equal((await get(f, ids.place1, who)).status, 307, who);
    const withQuery = await get(f, ids.place1, 'viewer', '?include_archived=true');
    assert.equal(withQuery.json.redirect, redirect(B, '?include_archived=true'));
    assert.equal(withQuery.headers.get('location'), redirect(B, '?include_archived=true'));
  });
});

test('a chain of two merges resolves the oldest id to the final survivor', async () => {
  await withFixture(async f => {
    mkPlace(f, B, 'Second Chapel'); mkPlace(f, C, 'Third Chapel');
    await merge(f, ids.place1, B);
    await merge(f, B, C);
    for (const id of [ids.place1, B]) {
      const res = await get(f, id);
      assert.equal(res.status, 307, id);
      assert.equal(res.json.merged_into, C, id);
      assert.equal(res.headers.get('location'), redirect(C));
    }
    assert.equal((await get(f, C)).status, 200);
  });
});

test('a longer chain still resolves, even if an older merge row was never re-pointed', async () => {
  await withFixture(async f => {
    const D = uuid(3);
    mkPlace(f, B, 'Second Chapel'); mkPlace(f, C, 'Third Chapel'); mkPlace(f, D, 'Fourth Chapel');
    await merge(f, ids.place1, B);
    await merge(f, B, C);
    await merge(f, C, D);
    // Put the first hop back to pointing at its direct target: resolution must follow the rows, not rely on re-pointing.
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
    assert.equal(live.headers.get('location'), null);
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
    assert.equal(cross.headers.get('location'), null);
    // The workspace that did merge it resolves it (through its own path).
    const own = await f.call('GET', `/api/workspaces/${ids.w2}/places/${foreign}`, 'owner2');
    assert.equal(own.status, 307);
    assert.equal(own.json.merged_into, ids.place2);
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
