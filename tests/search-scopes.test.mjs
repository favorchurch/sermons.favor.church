import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids } from './helpers/library-fixture.mjs';
import { indexVersion } from '../src/search/index.ts';

const uuid = (group, n) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sermon3 = uuid('c', 3), version3 = uuid('d', 3);

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}

const deep = (f, q, extra = '', actor = 'owner') => f.call('GET', f.w(`/search?q=${encodeURIComponent(q)}${extra}`), actor);
const scoped = (f, q, scope, extra = '') => deep(f, q, `&scope=${scope}${extra}`);

/** Sermon 1 (passage John 3:16) gets indexed notes that mention John 3:16 and "lanterns"; sermon 3 is a second sermon on John 3:14-17 with its own notes. */
async function seed(f) {
  f.db.execute("UPDATE sermon_versions SET index_consent_by=?, index_consent_at='2025-06-01 10:00:00', indexing_state='queued' WHERE id=?", [ids.owner, ids.version1]);
  await indexVersion(f.env.DB, { workspaceId: ids.w1, versionId: ids.version1, text: 'The lanterns of Harbor Chapel pointed to John 3:16 all night.', actorId: ids.owner });
  f.db.execute('INSERT INTO sermons(id,workspace_id,title,series_name) VALUES (?,?,?,?)', [sermon3, ids.w1, 'Lanterns in the Dark', 'Night Light']);
  f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, sermon3, 'John 3:14-17']);
  f.db.execute('INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type) VALUES (?,?,?,?,?)', [version3, ids.w1, sermon3, 'Notes', 'google_doc']);
  f.db.execute("UPDATE sermon_versions SET index_consent_by=?, index_consent_at='2025-06-01 10:00:00', indexing_state='queued' WHERE id=?", [ids.owner, version3]);
  await indexVersion(f.env.DB, { workspaceId: ids.w1, versionId: version3, text: 'Lanterns remind us of John 3:17 and Harbor stories.', actorId: ids.owner });
}

/** Records the SQL each request runs, so a scope's reads can be asserted. */
function recordSql(f) {
  const statements = [];
  const real = f.env.DB.prepare.bind(f.env.DB);
  f.env.DB.prepare = sql => { statements.push(sql); return real(sql); };
  return { statements, reads: table => statements.some(sql => sql.includes(table)) };
}

test('a request without scope is everything and keeps every key the response always had', async () => {
  await withFixture(async f => {
    await seed(f);
    const res = await deep(f, 'John 3:16');
    assert.equal(res.status, 200);
    for (const key of ['query', 'locations', 'metadataMatches', 'notesMatches', 'limit']) assert.ok(key in res.json, key);
    assert.equal(res.json.scope, 'everything');
    assert.deepEqual(res.json.query, { kind: 'reference', label: 'John 3:16' });
    assert.deepEqual(res.json.metadataMatches.map(m => m.sermon_id).sort(), [ids.sermon1, sermon3].sort());
    assert.deepEqual(res.json.notesMatches.map(m => m.sermon_id), [ids.sermon1]);
    const explicit = await scoped(f, 'John 3:16', 'everything');
    assert.deepEqual(explicit.json, res.json);
  });
});

test('a reference query matches by passage overlap in sermons, by reference tokens in note_text and in both parts of everything', async () => {
  await withFixture(async f => {
    await seed(f);
    const sermons = (await scoped(f, 'John 3:17', 'sermons')).json;
    assert.equal(sermons.scope, 'sermons');
    // Sermon 1's passage is John 3:16 (not 3:17); sermon 3's passage 3:14-17 overlaps.
    assert.deepEqual(sermons.metadataMatches.map(m => [m.sermon_id, m.passage]), [[sermon3, 'John 3:14-17']]);
    assert.deepEqual(sermons.sermonMatches.map(m => [m.sermon_id, m.matched_on]), [[sermon3, ['passage']]]);
    assert.ok(!('notesMatches' in sermons) && !('locations' in sermons));

    const notes = (await scoped(f, 'John 3:17', 'note_text')).json;
    assert.equal(notes.scope, 'note_text');
    assert.deepEqual(notes.notesMatches.map(m => m.version_id), [version3], 'only the notes that cite 3:17');
    assert.ok(!('metadataMatches' in notes) && !('sermonMatches' in notes) && !('locations' in notes));

    const all = (await scoped(f, 'John 3:17', 'everything')).json;
    assert.deepEqual(all.metadataMatches, sermons.metadataMatches);
    assert.deepEqual(all.sermonMatches, sermons.sermonMatches);
    assert.deepEqual(all.notesMatches, notes.notesMatches);
  });
});

test('note_text hits carry a snippet with highlight offsets', async () => {
  await withFixture(async f => {
    await seed(f);
    const { notesMatches } = (await scoped(f, 'lanterns', 'note_text')).json;
    assert.equal(notesMatches.length, 2);
    for (const hit of notesMatches) {
      const { text, highlights } = hit.excerpt;
      assert.ok(highlights.length >= 1);
      for (const { start, end } of highlights) assert.equal(text.slice(start, end).toLowerCase(), 'lanterns');
    }
  });
});

test('sermons scope matches text on title, series and tags like the quick pass', async () => {
  await withFixture(async f => {
    await seed(f);
    const sermons = (await scoped(f, 'night light', 'sermons')).json;
    assert.deepEqual(sermons.sermonMatches.map(m => [m.sermon_id, m.matched_on]), [[sermon3, ['series']]]);
    assert.deepEqual(sermons.metadataMatches, [], 'a text query has no passage overlaps');
    const quick = (await f.call('GET', f.w('/search/quick?q=night%20light'), 'owner')).json;
    assert.deepEqual(sermons.sermonMatches, quick.sermonMatches);
  });
});

test('scope=bible answers like sermons and scope=notes like note_text, echoing the canonical scope', async () => {
  await withFixture(async f => {
    await seed(f);
    for (const q of ['John 3:16', 'lanterns']) {
      const bible = (await scoped(f, q, 'bible')).json;
      assert.equal(bible.scope, 'sermons');
      assert.deepEqual(bible, (await scoped(f, q, 'sermons')).json);
      const notes = (await scoped(f, q, 'notes')).json;
      assert.equal(notes.scope, 'note_text');
      assert.deepEqual(notes, (await scoped(f, q, 'note_text')).json);
    }
    assert.ok((await scoped(f, 'John 3:16', 'bible')).json.metadataMatches.length > 0);
    assert.ok((await scoped(f, 'John 3:16', 'notes')).json.notesMatches.length > 0);
  });
});

test('places scope returns only matching locations', async () => {
  await withFixture(async f => {
    await seed(f);
    const res = (await scoped(f, 'harbor', 'places')).json;
    assert.equal(res.scope, 'places');
    assert.deepEqual(res.locations.map(l => l.place_id), [ids.place1]);
    assert.deepEqual(Object.keys(res).sort(), ['limit', 'locations', 'query', 'scope']);
    assert.deepEqual((await scoped(f, 'harbor', 'everything')).json.locations, res.locations);
  });
});

test('each scope runs only the queries it needs', async () => {
  await withFixture(async f => {
    await seed(f);
    const reads = async (scope, q) => {
      const rec = recordSql(f);
      const res = await scoped(f, q, scope);
      assert.equal(res.status, 200);
      return { fts: rec.reads('note_fts'), tokens: rec.reads('note_reference_tokens'), notes: rec.reads('note_texts'),
        places: rec.reads('FROM places'), sermons: rec.reads('FROM sermons s'), refs: rec.reads('sermon_scripture_refs') };
    };
    for (const q of ['lanterns', 'John 3:16']) {
      const places = await reads('places', q);
      assert.deepEqual([places.fts, places.tokens, places.notes, places.sermons, places.refs], [false, false, false, false, false], 'places: ' + q);
      assert.ok(places.places);
      const sermons = await reads('sermons', q);
      assert.deepEqual([sermons.fts, sermons.tokens, sermons.notes, sermons.places], [false, false, false, false], 'sermons: ' + q);
      assert.ok(sermons.sermons);
      const notes = await reads('note_text', q);
      assert.deepEqual([notes.places, notes.refs], [false, false], 'note_text: ' + q);
      assert.ok(notes.notes);
    }
    assert.ok((await reads('note_text', 'lanterns')).fts);
    assert.ok((await reads('note_text', 'John 3:16')).tokens);
    const everything = await reads('everything', 'lanterns');
    assert.ok(everything.fts && everything.places && everything.sermons);
  });
});

test('a reference query reads passages once for the sermons scope', async () => {
  await withFixture(async f => {
    await seed(f);
    const rec = recordSql(f);
    await scoped(f, 'John 3:16', 'everything');
    assert.equal(rec.statements.filter(sql => sql.includes('s.title, r.reference_text FROM sermon_scripture_refs')).length, 1, 'one passage list for both sermon parts');
  });
});

test('a deleted sermon never appears in any scope', async () => {
  await withFixture(async f => {
    await seed(f);
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?)',
      [uuid('f', 3), ids.w1, sermon3, ids.place1, '2025-04-06', 'exact']);
    assert.equal((await scoped(f, 'harbor', 'places')).json.locations[0].sermon_count, 2, 'counts the live sermon before deletion');
    f.db.execute("UPDATE sermons SET deleted_at='2025-07-01 00:00:00' WHERE id=?", [sermon3]);
    for (const scope of ['places', 'sermons', 'note_text', 'everything', 'bible', 'notes']) {
      for (const q of ['John 3:17', 'lanterns', 'Lanterns in the Dark', 'night light', 'harbor']) {
        const res = await scoped(f, q, scope);
        assert.equal(res.status, 200);
        assert.ok(!res.text.includes(sermon3), `${scope} / ${q} leaked the deleted sermon`);
        assert.ok(!res.text.includes('Lanterns in the Dark'), `${scope} / ${q} leaked its title`);
      }
    }
    // Still working for the live sermon.
    assert.deepEqual((await scoped(f, 'lanterns', 'note_text')).json.notesMatches.map(m => m.sermon_id), [ids.sermon1]);
    const harbor = (await scoped(f, 'harbor', 'places')).json.locations[0];
    assert.equal(harbor.place_id, ids.place1);
    assert.equal(harbor.sermon_count, 1, 'the deleted sermon no longer counts');
  });
});

test('an unknown or repeated-case scope is a 400 on the scope field, and scope never widens workspace access', async () => {
  await withFixture(async f => {
    await seed(f);
    for (const bad of ['nonsense', 'Everything', 'note-text', '', 'sermons,places']) {
      const res = await scoped(f, 'lanterns', encodeURIComponent(bad));
      assert.equal(res.status, 400, bad);
      assert.equal(res.json.field, 'scope', bad);
    }
    // Another workspace's member sees nothing of w1, in any scope.
    for (const scope of ['places', 'sermons', 'note_text', 'everything']) {
      const res = await f.call('GET', `/api/workspaces/${ids.w2}/search?q=lanterns&scope=${scope}`, 'owner2');
      assert.equal(res.status, 200);
      assert.ok(!res.text.includes(ids.sermon1) && !res.text.includes(sermon3) && !res.text.includes('Harbor'), scope);
    }
    assert.equal((await f.call('GET', f.w('/search?q=lanterns&scope=everything'), 'outsider')).status, 404);
  });
});

test('archived sermons follow the archived flag in every scope', async () => {
  await withFixture(async f => {
    await seed(f);
    f.db.execute("UPDATE sermons SET archived_at='2025-07-01 00:00:00' WHERE id=?", [sermon3]);
    for (const scope of ['sermons', 'note_text']) {
      assert.ok(!(await scoped(f, 'lanterns', scope)).text.includes(sermon3), scope + ' excludes by default');
      assert.ok((await scoped(f, 'lanterns', scope, '&archived=include')).text.includes(sermon3), scope + ' includes on request');
    }
  });
});
