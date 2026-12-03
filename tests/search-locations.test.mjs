import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';
import { indexVersion, loadOccasions } from '../src/search/index.ts';

const uuid = (group, n) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sermon3 = uuid('c', 3), sermon4 = uuid('c', 4), place3 = uuid('e', 3), place4 = uuid('e', 4);

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}

const quick = (f, q, actor = 'owner', extra = '') => f.call('GET', f.w(`/search/quick?q=${encodeURIComponent(q)}${extra}`), actor);
const deep = (f, q, actor = 'owner', extra = '') => f.call('GET', f.w(`/search?q=${encodeURIComponent(q)}${extra}`), actor);
const quickInW2 = (f, q) => f.call('GET', `/api/workspaces/${ids.w2}/search/quick?q=${encodeURIComponent(q)}`, 'owner2');

function addEvent(f, n, { sermon = ids.sermon1, place = null, on = '2025-04-06', precision = 'exact', occasion = null, workspace = ids.w1, raw = null } = {}) {
  f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,raw_date,date_precision,occasion) VALUES (?,?,?,?,?,?,?,?)',
    [uuid('f', n), workspace, sermon, place, on, raw, precision, occasion]);
  return uuid('f', n);
}
const addAlias = (f, place, alias, workspace = ids.w1) =>
  f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [workspace, place, alias]);
const addSermon = (f, id, title, workspace = ids.w1) =>
  f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [id, workspace, title]);

/** Index notes for version1 the way the consent flow would. */
async function indexNotes(f, text) {
  f.db.execute("UPDATE sermon_versions SET index_consent_by=?, index_consent_at='2025-06-01 10:00:00', indexing_state='queued' WHERE id=?", [ids.owner, ids.version1]);
  await indexVersion(f.env.DB, { workspaceId: ids.w1, versionId: ids.version1, text, actorId: ids.owner });
}

// ---------------------------------------------------------------------------------------
// locations group
// ---------------------------------------------------------------------------------------

test('searching a location name or alias returns it in the locations group on both routes', async () => {
  await withFixture(async f => {
    const thumbKey = 'workspaces/b0000000-0000-4000-8000-000000000001/places/e0000000-0000-4000-8000-000000000001/thumb.png';
    f.db.execute("UPDATE places SET city='Quezon City', country='Philippines', cover=3, thumbnail_key=?, thumbnail_content_type='image/png' WHERE id=?", [thumbKey, ids.place1]);
    addAlias(f, ids.place1, 'Café Harbor');
    addEvent(f, 11, { place: ids.place1, on: '2025-05-04' });
    for (const route of [quick, deep]) {
      const byName = await route(f, 'harbor chapel');
      assert.equal(byName.status, 200);
      assert.deepEqual(byName.json.locations, [{
        place_id: ids.place1, display_name: 'Harbor Chapel', city: 'Quezon City', country: 'Philippines', cover: 3,
        has_thumbnail: true, aliases: ['Café Harbor'], matched_on: 'name', matched_alias: null,
        event_count: 2, sermon_count: 1
      }]);
      assert.ok(!('thumbnail_key' in byName.json.locations[0]));
      assert.ok(!byName.text.includes(thumbKey));
      const byAlias = await route(f, 'CAFE harbor');
      assert.equal(byAlias.json.locations.length, 1);
      assert.equal(byAlias.json.locations[0].place_id, ids.place1);
      assert.equal(byAlias.json.locations[0].matched_on, 'alias');
      assert.equal(byAlias.json.locations[0].matched_alias, 'Café Harbor');
      assert.deepEqual((await route(f, 'chapel harbor')).json.locations.length, 1, 'terms match in any order');
      for (const nonSearchable of ['Quezon', 'Quezon City', 'Philippines', 'lighthouse']) {
        assert.deepEqual((await route(f, nonSearchable)).json.locations, [], nonSearchable + ' is not searched');
      }
    }
  });
});

test('every term must match one name or one alias, name wins over alias, and sorting/limit work on both routes', async () => {
  await withFixture(async f => {
    addAlias(f, ids.place1, 'Zebra Harbor');
    addAlias(f, ids.place1, 'Pier Church');
    addAlias(f, ids.place1, 'Alpha Pier');
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [place3, ids.w1, 'Pier Hall']);
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [place4, ids.w1, 'Anchor Pier']);
    // 'harbor pier' spans the name of one place and the alias of the same place: no single string has both terms.
    assert.deepEqual((await quick(f, 'harbor pier')).json.locations, []);
    const harbor = (await quick(f, 'harbor')).json.locations;
    assert.deepEqual(harbor.map(l => [l.display_name, l.matched_on, l.matched_alias, l.aliases]), [
      ['Harbor Chapel', 'name', null, ['Alpha Pier', 'Pier Church', 'Zebra Harbor']]
    ]);
    const pier = (await quick(f, 'pier')).json.locations;
    assert.deepEqual(pier.map(l => [l.display_name, l.matched_on, l.matched_alias]), [
      ['Anchor Pier', 'name', null],
      ['Harbor Chapel', 'alias', 'Alpha Pier'],
      ['Pier Hall', 'name', null]
    ]);
    for (const route of [quick, deep]) {
      const capped = (await route(f, 'pier', 'owner', '&limit=1')).json.locations;
      assert.deepEqual(capped.map(l => l.display_name), ['Anchor Pier']);
    }
  });
});

test('searchLocations finds places beyond the first 500 in display_name order', async () => {
  await withFixture(async f => {
    for (let i = 1; i <= 500; i++) {
      f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)',
        [uuid('e', 100 + i), ids.w1, `AAA Place ${String(i).padStart(3, '0')}`]);
    }
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [place3, ids.w1, 'Zion Chapel']);
    for (const route of [quick, deep]) {
      const res = await route(f, 'zion');
      assert.equal(res.status, 200);
      assert.deepEqual(res.json.locations.map(l => l.display_name), ['Zion Chapel']);
    }
  });
});

test('a location search never returns another workspace\'s places, sermons, counts or occasions', async () => {
  await withFixture(async f => {
    addAlias(f, ids.place2, 'Harbor Annex', ids.w2);
    addEvent(f, 12, { sermon: ids.sermon2, place: ids.place2, workspace: ids.w2 });
    // w1 searches w2's name and alias: nothing, no counts, no foreign sermon.
    for (const route of [quick, deep]) {
      for (const q of ['Beta Chapel', 'Harbor Annex', 'Beta Secret']) {
        const { status, json, text } = await route(f, q);
        assert.equal(status, 200, q);
        assert.deepEqual(json.locations, [], q);
        assert.ok(!text.includes('Beta'), q + ' leaked: ' + text);
        assert.ok(!text.includes(ids.sermon2) && !text.includes(ids.place2), q);
      }
    }
    // a shared word returns only the caller's own place on both routes
    const deepInW2 = (f, q) => f.call('GET', `/api/workspaces/${ids.w2}/search?q=${encodeURIComponent(q)}`, 'owner2');
    for (const route of [quick, deep]) {
      const own = (await route(f, 'harbor')).json;
      assert.deepEqual(own.locations.map(l => l.place_id), [ids.place1]);
      assert.equal(own.locations[0].event_count, 1);
    }
    for (const route of [quickInW2, deepInW2]) {
      const theirs = (await route(f, 'harbor')).json;
      assert.deepEqual(theirs.locations.map(l => l.place_id), [ids.place2]);
      assert.equal(theirs.locations[0].matched_on, 'alias');
      assert.equal(theirs.locations[0].event_count, 2);
      assert.ok(!JSON.stringify(theirs).includes('Alpha'));
    }
  });
});

test('location counts leave out deleted sermons and, by default, archived sermons; archived=include and include_archived=true count them', async () => {
  await withFixture(async f => {
    addSermon(f, sermon3, 'Gone Sermon');
    addEvent(f, 13, { sermon: sermon3, place: ids.place1, on: '2025-06-01' });
    assert.equal((await quick(f, 'harbor')).json.locations[0].event_count, 2);
    f.db.execute('UPDATE sermons SET deleted_at=CURRENT_TIMESTAMP WHERE id=?', [sermon3]);
    const afterDelete = (await quick(f, 'harbor', 'viewer')).json.locations[0];
    assert.deepEqual([afterDelete.event_count, afterDelete.sermon_count], [1, 1]);

    // Archived sermons leave the location counts by default and count again when archived is included.
    await indexNotes(f, 'Archived notes mention harbor.');
    f.db.execute('UPDATE sermons SET archived_at=CURRENT_TIMESTAMP WHERE id=?', [ids.sermon1]);
    const counts = [['', [0, 0]], ['&archived=exclude', [0, 0]], ['&include_archived=false', [0, 0]],
      ['&archived=include', [1, 1]], ['&include_archived=true', [1, 1]]];
    for (const [extra, expected] of counts) {
      for (const route of [quick, deep]) {
        const loc = (await route(f, 'harbor', 'viewer', extra)).json.locations[0];
        assert.deepEqual([loc.event_count, loc.sermon_count], expected, route.name + extra);
      }
    }
    assert.equal((await quick(f, 'harbor', 'viewer', '&include_archived=maybe')).status, 400);
    // The default also keeps archived sermons out of loadOccasions; the archived hit keeps its occasions when included.
    assert.equal((await loadOccasions(f.env.DB, ids.w1, [ids.sermon1])).size, 0);
    assert.equal((await loadOccasions(f.env.DB, ids.w1, [ids.sermon1], { includeArchived: true })).get(ids.sermon1)?.length, 1);
    assert.equal((await quick(f, 'alpha', 'viewer')).json.sermonMatches.length, 0, 'archived hit is left out by default');
    const qFlag = (await quick(f, 'alpha', 'viewer', '&include_archived=true')).json;
    assert.deepEqual(qFlag.sermonMatches.map(h => h.occasions.length), [1]);
    const qInc = (await quick(f, 'alpha', 'viewer', '&archived=include')).json;
    assert.equal(qInc.sermonMatches.length, 1);
    assert.equal(qInc.sermonMatches[0].occasions.length, 1);
    assert.equal(qInc.sermonMatches[0].occasions[0].place_name, 'Harbor Chapel');
    const dInc = (await deep(f, 'harbor', 'viewer', '&archived=include')).json;
    assert.equal(dInc.notesMatches.length, 1);
    assert.equal(dInc.notesMatches[0].occasions.length, 1);

    // Operators, quotes and stars are matched as literal text, so none of them widens the search or errors.
    for (const q of ['harbor OR *', 'NEAR(harbor chapel)', '"harbor', 'name:harbor', 'harbor*', 'lighthouse OR chapel']) {
      const { status, json } = await quick(f, q);
      assert.equal(status, 200, q);
      assert.deepEqual(json.locations, [], q);
    }
    assert.equal((await quick(f, '*')).status, 400, 'a query with no searchable word is still rejected');
    assert.equal((await quick(f, 'harbor', null)).status, 401);
  });
});

// ---------------------------------------------------------------------------------------
// occasions on sermon hits
// ---------------------------------------------------------------------------------------

test('every sermon hit carries all of its occasions with place names and raw dates, most recent first, undated last', async () => {
  await withFixture(async f => {
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [place3, ids.w1, 'Hilltop Campus']);
    addEvent(f, 21, { place: place3, on: '2025-09-14', occasion: 'Easter', raw: 'Sept 14, 2025' });
    f.db.execute('UPDATE preaching_events SET raw_date=? WHERE id=?', ['Mar 9', ids.event1]);
    addEvent(f, 22, { place: null, on: null, precision: 'unknown', raw: 'sometime in 2023' });
    addEvent(f, 23, { place: null, on: '2024-01-07' });
    await indexNotes(f, 'We read John 3:16 and talked about grace and the harbor.');
    const expected = [
      { event_id: uuid('f', 21), place_id: place3, place_name: 'Hilltop Campus', preached_on: '2025-09-14', raw_date: 'Sept 14, 2025', date_precision: 'exact', occasion: 'Easter' },
      { event_id: ids.event1, place_id: ids.place1, place_name: 'Harbor Chapel', preached_on: '2025-03-09', raw_date: 'Mar 9', date_precision: 'exact', occasion: null },
      { event_id: uuid('f', 23), place_id: null, place_name: null, preached_on: '2024-01-07', raw_date: null, date_precision: 'exact', occasion: null },
      { event_id: uuid('f', 22), place_id: null, place_name: null, preached_on: null, raw_date: 'sometime in 2023', date_precision: 'unknown', occasion: null }
    ];
    for (const q of ['John 3:16', 'grace']) {
      // the quick pass reads metadata only: it finds this sermon by passage or title, never by note text
      const quickHit = (await quick(f, q === 'grace' ? 'alpha hope' : q)).json.sermonMatches.find(h => h.sermon_id === ids.sermon1);
      assert.deepEqual(quickHit?.occasions, expected, 'quick ' + q);
      const json = (await deep(f, q)).json;
      assert.deepEqual(json.notesMatches.map(h => h.sermon_id), [ids.sermon1], 'notes ' + q);
      assert.deepEqual(json.notesMatches[0].occasions, expected, 'notes ' + q);
    }
    const metadata = (await deep(f, 'John 3:16')).json.metadataMatches;
    assert.deepEqual(metadata.map(h => h.sermon_id), [ids.sermon1]);
    assert.deepEqual(metadata[0].occasions, expected);
  });
});

test('an event-less sermon carries an empty occasions list on quick, metadata and notes hits', async () => {
  await withFixture(async f => {
    addSermon(f, sermon4, 'Grace Without Events');
    f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, sermon4, 'John 3:16']);
    const quickHits = (await quick(f, 'grace without')).json.sermonMatches;
    assert.deepEqual(quickHits.map(h => [h.sermon_id, h.occasions]), [[sermon4, []]]);
    const json = (await deep(f, 'John 3:16')).json;
    const mine = json.metadataMatches.find(h => h.sermon_id === sermon4);
    assert.deepEqual(mine.occasions, []);
    assert.equal(json.metadataMatches.find(h => h.sermon_id === ids.sermon1).occasions.length, 1);
    assert.deepEqual(json.locations, []);
  });
});

test('occasions stay inside the workspace and revoked notes are still never returned', async () => {
  await withFixture(async f => {
    await indexNotes(f, 'A secret remark about grace.');
    addEvent(f, 31, { sermon: ids.sermon2, place: ids.place2, workspace: ids.w2 });
    const before = (await deep(f, 'grace')).json;
    assert.equal(before.notesMatches.length, 1);
    assert.deepEqual(before.notesMatches[0].occasions.map(o => o.place_name), ['Harbor Chapel']);
    assert.ok(!JSON.stringify(before).includes('Beta'));
    assert.equal((await loadOccasions(f.env.DB, ids.w1, [ids.sermon2])).size, 0, 'foreign sermonId yields no occasions');
    f.db.execute("UPDATE sermon_versions SET indexing_state='revoked' WHERE id=?", [ids.version1]);
    const after = await deep(f, 'grace');
    assert.deepEqual(after.json.notesMatches, []);
    assert.ok(!after.text.includes('secret remark'));
  });
});
