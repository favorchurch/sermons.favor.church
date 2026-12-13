import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';

// Place aliases: POST /places/:id/aliases and POST /places/:id/aliases/remove. Synthetic data only.

const uuid = n => `c4000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = (id, tail = '') => `/places/${id}${tail}`;
const OTHER = uuid(1);

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}
const add = (f, alias, who = 'editor', place = ids.place1) => f.call('POST', f.w(P(place, '/aliases')), who, { alias });
const remove = (f, alias, who = 'editor', place = ids.place1) =>
  f.call('POST', f.w(P(place, '/aliases/remove')), who, alias === undefined ? {} : { alias });
const aliasRows = f => f.db.query('SELECT workspace_id, place_id, alias FROM place_aliases ORDER BY alias').map(r => ({ ...r }));
const otherPlace = f => f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [OTHER, ids.w1, 'Other Chapel']);

test('Owner, Admin and Editor add an alias: 201 with the place, aliases sorted, one audit row each', async () => {
  for (const role of ['owner', 'admin', 'editor']) {
    await withFixture(async f => {
      const res = await add(f, '  The   Harbor ', role);
      assert.equal(res.status, 201, `${role}: ${res.text}`);
      assert.equal(res.json.id, ids.place1);
      assert.deepEqual(res.json.aliases, ['The Harbor']);
      assert.equal(res.json.display_name, 'Harbor Chapel');
      assert.deepEqual(aliasRows(f), [{ workspace_id: ids.w1, place_id: ids.place1, alias: 'The Harbor' }]);
      assert.deepEqual(f.auditActions(), ['place.alias_add']);
      const [audit] = f.db.query("SELECT target_type, target_id, details_json FROM audit_events");
      assert.deepEqual({ ...audit }, { target_type: 'place', target_id: ids.place1, details_json: '{}' });
      assert.equal((await add(f, 'Anchor')).json.aliases.join(), 'Anchor,The Harbor');
      assert.deepEqual((await f.call('GET', f.w(P(ids.place1)), 'viewer')).json.aliases, ['Anchor', 'The Harbor']);
    });
  }
});

test('an alias that is another place name or alias, or this place own name or alias, is 409 name_in_use in any case', async () => {
  await withFixture(async f => {
    otherPlace(f);
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, OTHER, 'The Other']);
    assert.equal((await add(f, 'The Harbor')).status, 201);
    const before = aliasRows(f), audits = f.auditActions();
    for (const taken of ['Other Chapel', 'other  chapel', 'THE OTHER', 'Harbor Chapel', 'harbor chapel', 'the harbor']) {
      const res = await add(f, taken);
      assert.equal(res.status, 409, taken + ' ' + res.text);
      assert.deepEqual(res.json, { error: 'name_in_use' });
    }
    // Same answer from the other place's side.
    assert.equal((await add(f, 'The Harbor', 'editor', OTHER)).json.error, 'name_in_use');
    assert.deepEqual(aliasRows(f), before);
    assert.deepEqual(f.auditActions(), audits);
    // A name of another workspace does not count.
    assert.equal((await add(f, 'Beta Chapel')).status, 201);
  });
});

test('a bad body is 400 and writes nothing', async () => {
  await withFixture(async f => {
    for (const body of [{}, { alias: '' }, { alias: '   ' }, { alias: 5 }, { alias: null }, { alias: 'x'.repeat(121) }, { alias: 'a\u0000b' },
      { alias: 'ok', extra: 1 }, { alias: 'ok', display_name: 'x' }]) {
      const res = await f.call('POST', f.w(P(ids.place1, '/aliases')), 'editor', body);
      assert.equal(res.status, 400, JSON.stringify(body) + res.text);
    }
    assert.equal((await f.call('POST', f.w(P('not-a-uuid', '/aliases')), 'editor', { alias: 'x' })).status, 404);
    assert.deepEqual(aliasRows(f), []);
    assert.deepEqual(f.auditActions(), []);
  });
});

test('remove deletes the alias ignoring case, audits once, and frees the name; a repeat is 404', async () => {
  await withFixture(async f => {
    otherPlace(f);
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, ids.place1, 'The Harbor'], );
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, ids.place1, 'Anchor']);
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, OTHER, 'The Other']);
    for (const role of ['owner', 'admin']) {
      const res = await remove(f, role === 'owner' ? 'the  harbor' : 'ANCHOR', role);
      assert.equal(res.status, 200, res.text);
    }
    assert.deepEqual(aliasRows(f).map(r => r.alias), ['The Other']);
    assert.deepEqual(f.auditActions(), ['place.alias_remove', 'place.alias_remove']);
    const last = await add(f, 'Last One');
    assert.equal(last.status, 201);
    const res = await remove(f, 'last one', 'editor');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.aliases, []);
    assert.equal(res.json.id, ids.place1);
    // Repeat, a name that is not an alias of this place, and a name that is another place's alias: all 404, nothing written.
    const audits = f.auditActions();
    for (const name of ['last one', 'Harbor Chapel', 'The Other', 'Never Added']) {
      const miss = await remove(f, name);
      assert.equal(miss.status, 404, name);
      assert.deepEqual(miss.json, { error: 'not_found' });
    }
    assert.deepEqual(aliasRows(f).map(r => r.alias), ['The Other']);
    assert.deepEqual(f.auditActions(), audits);
    assert.equal((await remove(f, undefined)).status, 400);
    assert.equal((await remove(f, '   ')).status, 400);
    assert.equal((await f.call('POST', f.w(P(ids.place1, '/aliases/remove')), 'editor', { alias: 'Anchor', extra: 1 })).status, 400);
    // The removal is a POST body: the old DELETE-with-query form has no route.
    assert.equal((await f.call('DELETE', f.w(P(ids.place1, '/aliases?alias=Anchor')), 'editor')).status, 404);
    // The freed name can be used again, by a place or an alias.
    assert.equal((await add(f, 'Anchor', 'editor', OTHER)).status, 201);
  });
});

test('a Viewer gets 403 on both routes, anonymous 401, a non-member or another workspace 404; nothing changes', async () => {
  await withFixture(async f => {
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, ids.place1, 'The Harbor']);
    f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w2, ids.place2, 'Beta Alias']);
    const before = aliasRows(f);
    const viewerAdd = await add(f, 'Anchor', 'viewer');
    assert.equal(viewerAdd.status, 403);
    assert.equal(viewerAdd.json.error, 'forbidden');
    assert.equal((await remove(f, 'The Harbor', 'viewer')).status, 403);
    assert.equal((await add(f, 'Anchor', null)).status, 401);
    assert.equal((await remove(f, 'The Harbor', null)).status, 401);
    assert.equal((await add(f, 'Anchor', 'outsider')).status, 404);
    assert.equal((await remove(f, 'The Harbor', 'outsider')).status, 404);
    // Another workspace's place through this workspace's path.
    const cross = await add(f, 'Anchor', 'owner', ids.place2);
    assert.equal(cross.status, 404);
    assert.deepEqual(cross.json, { error: 'not_found' });
    assert.equal((await remove(f, 'Beta Alias', 'owner', ids.place2)).status, 404);
    assert.equal((await add(f, 'Anchor', 'editor', uuid(77))).status, 404);
    assert.deepEqual(aliasRows(f), before);
    assert.deepEqual(f.auditActions(), []);
  });
});

test('an alias blocks a place being created or renamed to that name', async () => {
  await withFixture(async f => {
    otherPlace(f);
    assert.equal((await add(f, 'The Harbor')).status, 201);
    assert.equal((await f.call('POST', f.w('/places'), 'editor', { display_name: 'the harbor' })).json.error, 'name_in_use');
    assert.equal((await f.call('PATCH', f.w(P(OTHER)), 'editor', { display_name: 'The Harbor' })).json.error, 'name_in_use');
  });
});

// ---- import place matching ----
const HEAD = 'Date Preached,Sermon Title,Category,Tags,Stories Shared,Location\n';
const sheet = (...lines) => HEAD + lines.join('\n') + '\n';
async function stage(f, csv) {
  const up = await f.call('POST', f.w('/imports'), 'owner', { csv });
  assert.equal(up.status, 201, up.text);
  const list = await f.call('GET', f.w(`/imports/${up.json.id}/rows`), 'owner');
  assert.equal(list.status, 200, list.text);
  return list.json.rows;
}

test('an alias added here is matched by import like the alias a merge leaves behind, and a removed one is not', async () => {
  await withFixture(async f => {
    // A merge alias: "Second Chapel" is merged into Harbor Chapel and becomes its alias.
    assert.equal((await f.call('POST', f.w('/places'), 'editor', { display_name: 'Second Chapel' })).status, 201);
    const secondId = f.db.query("SELECT id FROM places WHERE display_name = 'Second Chapel'")[0].id;
    assert.equal((await f.call('POST', f.w(P(secondId, '/merge')), 'editor', { target_place_id: ids.place1 })).status, 200);
    // A hand-added alias, with a different spelling of the case and spaces in the sheet.
    assert.equal((await add(f, 'The Harbor')).status, 201);

    const lines = ['4/6/2025,Alpha Hope Sermon,c,t,n,Second Chapel', '4/13/2025,  ALPHA hope sermon,c,t,n,the   HARBOR', '4/20/2025,Alpha Hope Sermon,c,t,n,Elsewhere'];
    const rows = await stage(f, sheet(...lines));
    assert.deepEqual(rows.map(r => r.match), ['matched', 'matched', 'new']);
    assert.deepEqual(rows.map(r => r.match_reason), ['title_and_place', 'title_and_place', 'unknown_place']);
    assert.deepEqual(rows.map(r => r.matched_place_id), [ids.place1, ids.place1, null]);
    assert.deepEqual(rows.map(r => r.matched_sermon_id), [ids.sermon1, ids.sermon1, null]);

    // Remove the hand-added alias: that row no longer finds the place; the merge alias still does.
    assert.equal((await remove(f, 'the harbor')).status, 200);
    const after = await stage(f, sheet(...lines.map(l => l.replace('/2025', '/2026'))));
    assert.deepEqual(after.map(r => r.match_reason), ['title_and_place', 'unknown_place', 'unknown_place']);
  });
});
