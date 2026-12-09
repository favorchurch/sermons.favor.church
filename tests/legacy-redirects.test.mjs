import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';

const uuid = n => `e1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}

function assertRedirect308(res, expectedLocation) {
  assert.equal(res.status, 308);
  assert.equal(res.headers.get('location'), expectedLocation);
  assert.match(res.headers.get('cache-control') ?? '', /no-store/);
}

test('/locations, /locations/none, live id, and non-UUID tails redirect with 308', async () => {
  await withFixture(async f => {
    const cases = [
      ['/locations', '/#/library'],
      ['/locations/', '/#/library'],
      ['/locations/none', '/#/library'],
      [`/locations/${ids.place1}`, `/#/library/places/${ids.place1}`],
      [`/locations/${ids.place1.toUpperCase()}`, `/#/library/places/${ids.place1}`],
      ['/locations/not-a-uuid', '/#/library'],
      ['/locations/foo/bar', '/#/library'],
      [`/locations/${ids.place1}/extra`, '/#/library']
    ];
    for (const [path, expected] of cases) {
      const signedOut = await handleRequest(new Request(origin + path, { method: 'GET' }), f.env);
      assertRedirect308(signedOut, expected);

      const signedIn = await handleRequest(f.request('GET', path, 'viewer'), f.env);
      assertRedirect308(signedIn, expected);
    }
  });
});

test('/locations/<mergedId> resolves to target when signed in as member, and keeps old id when signed out or non-member', async () => {
  await withFixture(async f => {
    const mergedId = uuid(1);
    const mergeId = uuid(2);
    f.db.execute(
      `INSERT INTO place_merges(id,workspace_id,source_place_id,source_display_name,target_place_id,moved_event_count)
       VALUES (?,?,?,?,?,0)`,
      [mergeId, ids.w1, mergedId, 'Old Chapel', ids.place1]
    );

    // Signed-in member of w1 resolves to target_place_id.
    const member = await handleRequest(f.request('GET', `/locations/${mergedId}`, 'viewer'), f.env);
    assertRedirect308(member, `/#/library/places/${ids.place1}`);

    // Signed-out caller does not learn the merge target.
    const signedOut = await handleRequest(new Request(origin + `/locations/${mergedId}`, { method: 'GET' }), f.env);
    assertRedirect308(signedOut, `/#/library/places/${mergedId}`);

    // Signed-in outsider (not a member of w1) does not learn the merge target.
    const outsider = await handleRequest(f.request('GET', `/locations/${mergedId}`, 'outsider'), f.env);
    assertRedirect308(outsider, `/#/library/places/${mergedId}`);

    // Pending invite (accepted_at IS NULL) does not resolve the merge target.
    f.db.execute('INSERT INTO workspace_memberships(workspace_id,account_id,role) VALUES (?,?,?)', [ids.w1, ids.outsider, 'viewer']);
    const pending = await handleRequest(f.request('GET', `/locations/${mergedId}`, 'outsider'), f.env);
    assertRedirect308(pending, `/#/library/places/${mergedId}`);

    // Revoked membership (revoked_at IS NOT NULL) does not resolve the merge target.
    f.db.execute('UPDATE workspace_memberships SET accepted_at = CURRENT_TIMESTAMP, revoked_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND account_id = ?', [ids.w1, ids.outsider]);
    const revoked = await handleRequest(f.request('GET', `/locations/${mergedId}`, 'outsider'), f.env);
    assertRedirect308(revoked, `/#/library/places/${mergedId}`);

    // Soft-deleted workspace (deleted_at IS NOT NULL) does not resolve the merge target.
    f.db.execute('UPDATE workspaces SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.w1]);
    const deletedWs = await handleRequest(f.request('GET', `/locations/${mergedId}`, 'viewer'), f.env);
    assertRedirect308(deletedWs, `/#/library/places/${mergedId}`);
  });
});

test('HEAD /locations/* returns 308 with empty body and matching Location', async () => {
  await withFixture(async f => {
    const mergedId = uuid(3);
    f.db.execute(
      `INSERT INTO place_merges(id,workspace_id,source_place_id,source_display_name,target_place_id,moved_event_count)
       VALUES (?,?,?,?,?,0)`,
      [uuid(4), ids.w1, mergedId, 'Old Hall', ids.place1]
    );

    const headRoot = await handleRequest(new Request(origin + '/locations', { method: 'HEAD' }), f.env);
    assertRedirect308(headRoot, '/#/library');
    assert.equal(await headRoot.text(), '');

    const headNone = await handleRequest(new Request(origin + '/locations/none', { method: 'HEAD' }), f.env);
    assertRedirect308(headNone, '/#/library');
    assert.equal(await headNone.text(), '');

    const headLive = await handleRequest(new Request(origin + `/locations/${ids.place1}`, { method: 'HEAD' }), f.env);
    assertRedirect308(headLive, `/#/library/places/${ids.place1}`);
    assert.equal(await headLive.text(), '');

    const headMergedIn = await handleRequest(f.request('HEAD', `/locations/${mergedId}`, 'owner'), f.env);
    assertRedirect308(headMergedIn, `/#/library/places/${ids.place1}`);
    assert.equal(await headMergedIn.text(), '');

    const headMergedOut = await handleRequest(new Request(origin + `/locations/${mergedId}`, { method: 'HEAD' }), f.env);
    assertRedirect308(headMergedOut, `/#/library/places/${mergedId}`);
    assert.equal(await headMergedOut.text(), '');

    const headBad = await handleRequest(new Request(origin + '/locations/invalid-tail', { method: 'HEAD' }), f.env);
    assertRedirect308(headBad, '/#/library');
    assert.equal(await headBad.text(), '');
  });
});

test('non-GET/HEAD or unrelated /locations-like paths do not redirect', async () => {
  await withFixture(async f => {
    const post = await handleRequest(f.request('POST', '/locations', 'owner', {}), f.env);
    assert.equal(post.status, 404);

    const other = await handleRequest(new Request(origin + '/locations-other', { method: 'GET' }), f.env);
    assert.equal(other.status, 404);
  });
});
