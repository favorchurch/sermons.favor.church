import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fixture, ids, ROLES } from './helpers/library-fixture.mjs';
import { DatabaseMock } from './helpers/d1.mjs';
import { suggestTags } from '../src/tags/suggest.ts';
import { tagKey, tagName } from '../src/tags/names.ts';
import { addTagStatements, hideTagStatements } from '../src/tags/store.ts';

// Tags (migration 0016): model, API, suggester, merge and unmerge. Synthetic data only.

const uuid = n => `c2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = ids.sermon1, B = uuid(1), C = uuid(2);
const T = path => `/sermons/${A}${path}`;

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}
const sermon = (db, id, title, extra = {}) => db.execute(
  'INSERT INTO sermons(id,workspace_id,title,description,series_name) VALUES (?,?,?,?,?)', [id, ids.w1, title, extra.description ?? null, extra.series ?? null]);
const rows = (db, sql, args = []) => db.query(sql, args).map(row => ({ ...row }));
const cache = (db, id) => JSON.parse(db.query('SELECT tags_json FROM sermons WHERE id = ?', [id])[0].tags_json);
const states = (db, id) => rows(db, `SELECT t.name, st.status FROM sermon_tags st JOIN tags t ON t.id = st.tag_id WHERE st.sermon_id = ? ORDER BY st.position, st.rowid`, [id])
  .map(r => r.name + ':' + r.status);
const tagRows = db => rows(db, 'SELECT workspace_id, name, name_key FROM tags ORDER BY name_key');
const audits = (db, prefix = 'sermon.tag') => rows(db, 'SELECT action, target_id, details_json FROM audit_events WHERE action LIKE ? ORDER BY rowid', [prefix + '%']);
const add = (f, who, name, sermonId = A) => f.call('POST', f.w(`/sermons/${sermonId}/tags`), who, { name });
const suggestions = async (f, id = A, who = 'viewer') => (await f.call('GET', f.w(`/sermons/${id}/tag-suggestions`), who)).json.suggestions.map(s => s.name);
const fkClean = db => assert.deepEqual(db.query('PRAGMA foreign_key_check'), []);

// ---------------------------------------------------------------------------------------
// Migration
// ---------------------------------------------------------------------------------------

test('0016 backfills every tags_json entry as a manual tag and collapses case and whitespace duplicates', () => {
  const dir = new URL('../migrations/', import.meta.url);
  const files = readdirSync(dir).filter(n => n.endsWith('.sql')).sort();
  assert.ok(files.includes('0016_tags.sql'));
  assert.ok(!files.some(n => n.startsWith('0016') && n !== '0016_tags.sql'));
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of files.filter(n => n < '0016')) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  db.exec("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES ('u','a@example.test','A')");
  db.exec("INSERT INTO workspaces(id,name,owner_account_id) VALUES ('w1','One','u'),('w2','Two','u')");
  const put = db.prepare('INSERT INTO sermons(id,workspace_id,title,tags_json) VALUES (?,?,?,?)');
  put.run('s1', 'w1', 'S1', JSON.stringify(['Grace', 'grace ', 'Hope   in\tGod', 'hope in god', 'Faith']));
  put.run('s2', 'w1', 'S2', JSON.stringify(['GRACE', 'Joy']));
  put.run('s3', 'w2', 'S3', JSON.stringify(['Grace']));
  put.run('s4', 'w1', 'S4', '[]');
  db.exec(readFileSync(new URL('0016_tags.sql', dir), 'utf8'));
  const names = db.prepare('SELECT workspace_id, name FROM tags ORDER BY workspace_id, name_key').all().map(r => r.workspace_id + ':' + r.name);
  assert.deepEqual(names, ['w1:Faith', 'w1:Grace', 'w1:Hope in God', 'w1:Joy', 'w2:Grace']);
  const used = id => db.prepare(`SELECT t.name, st.status FROM sermon_tags st JOIN tags t ON t.id = st.tag_id WHERE st.sermon_id = ? ORDER BY st.position`).all(id).map(r => r.name + ':' + r.status);
  assert.deepEqual(used('s1'), ['Grace:manual', 'Hope in God:manual', 'Faith:manual']);
  assert.deepEqual(used('s2'), ['Grace:manual', 'Joy:manual']);
  assert.deepEqual(used('s4'), []);
  assert.equal(db.prepare("SELECT tags_json FROM sermons WHERE id = 's1'").get().tags_json, '["Grace","Hope in God","Faith"]');
  assert.equal(db.prepare("SELECT tags_json FROM sermons WHERE id = 's2'").get().tags_json, '["Grace","Joy"]');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('0016 keeps at most 20 legacy tags per sermon and skips entries that are not text', () => {
  const dir = new URL('../migrations/', import.meta.url);
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of readdirSync(dir).filter(n => n.endsWith('.sql') && n < '0016_tags.sql').sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  db.exec("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES ('u','a@example.test','A')");
  db.exec("INSERT INTO workspaces(id,name,owner_account_id) VALUES ('w1','One','u')");
  db.prepare('INSERT INTO sermons(id,workspace_id,title,tags_json) VALUES (?,?,?,?)').run('s1', 'w1', 'S1',
    JSON.stringify([7, null, '', '   ', 'x'.repeat(60), ...Array.from({ length: 25 }, (_, i) => 'tag' + i)]));
  db.exec(readFileSync(new URL('0016_tags.sql', dir), 'utf8'));
  const list = JSON.parse(db.prepare("SELECT tags_json FROM sermons WHERE id = 's1'").get().tags_json);
  assert.equal(list.length, 20);
  assert.equal(list[0], 'x'.repeat(40));
  db.close();
});

// ---------------------------------------------------------------------------------------
// Suggester (pure)
// ---------------------------------------------------------------------------------------

const input = (over = {}) => ({ title: '', series: null, description: null, notes: [], ...over });

test('suggester is deterministic, bounded and returns 1 to 3 word phrases', () => {
  const text = 'Forgiveness and mercy. Forgiveness changes families. Mercy triumphs over judgment. Generosity grows when generosity is practiced daily. ' +
    'Faithfulness, humility, patience, courage, wisdom, justice, compassion, discipleship, community, prayer.';
  const run = () => suggestTags(input({ title: 'Forgiveness and Mercy', description: text, notes: [text, text] }), [], new Set());
  const first = run();
  assert.deepEqual(run(), first);
  assert.ok(first.length > 0 && first.length <= 8, String(first.length));
  for (const s of first) assert.ok(s.name.split(' ').length <= 3 && s.name.length > 0, s.name);
  assert.ok(first.some(s => s.name === 'Forgiveness'), first.map(s => s.name).join());
});

test('suggester drops stop-words, numbers and Bible book names', () => {
  const found = suggestTags(input({
    title: 'The Gospel of John 3 16 and Song of Solomon',
    description: 'John 3:16 shows that the love of God is for the world. Genesis 1 and 1 Corinthians 13 and Psalm 23. 2024 was a year of the the and and.',
    notes: ['Gospel gospel gospel. Love love love. Acts of the Apostles, Romans, Revelation, mercy mercy.']
  }), [], new Set()).map(s => s.name.toLowerCase());
  assert.ok(found.includes('gospel'), found.join());
  assert.ok(found.includes('love'), found.join());
  const banned = ['the', 'and', 'of', 'john', 'genesis', 'psalm', 'romans', 'revelation', 'acts', 'corinthians', 'solomon', 'song', '2024', '16', '13', 'year'];
  for (const word of found.join(' ').split(' ')) assert.ok(!banned.includes(word), word + ' in ' + found.join(' | '));
  for (const phrase of found) assert.ok(!/\d/.test(phrase), phrase);
});

test('suggester skips common verbs and place names, and takes the books of the scripture', () => {
  const text = { title: 'Believe and Follow', description: 'We went to Harbor Chapel and Riverbend. Stewardship matters.', notes: ['Stewardship stewardship harbor chapel riverbend believe follow went'] };
  const found = suggestTags(input({ ...text, places: ['Harbor Chapel', 'Riverbend', 'HC'] }), [], new Set()).map(s => s.name.toLowerCase());
  assert.ok(found.includes('stewardship'), found.join());
  for (const word of ['believe', 'follow', 'went', 'harbor', 'chapel', 'harbor chapel', 'riverbend']) assert.ok(!found.includes(word), word + ' in ' + found.join());
  const inPhrase = suggestTags(input({ title: 'Lost Sheep', description: 'Lost sheep.' }), [], new Set()).map(s => s.name);
  assert.ok(inPhrase.includes('Lost Sheep') && !inPhrase.includes('Lost'), inPhrase.join());
  const noScripture = suggestTags(input({ title: 'Grace' }), [], new Set()).map(s => s.name);
  const withScripture = suggestTags(input({ title: 'Grace', scripture: ['Ephesians 2:8-9', 'Romans 3'] }), [], new Set()).map(s => s.name);
  assert.deepEqual(noScripture, ['Grace']);
  assert.deepEqual(withScripture, ['Ephesians', 'Grace', 'Romans'], 'a scripture-only change adds the books');
});

test('suggester ranks a word the workspace already uses above an equal new word', () => {
  const text = { title: 'Hospitality and Stewardship' };
  const plain = suggestTags(input(text), [], new Set()).map(s => s.name);
  // Equal scores sort alphabetically, so "Hospitality" is first without a vocabulary...
  assert.deepEqual(plain, ['Hospitality', 'Stewardship']);
  // ...and a workspace tag moves "Stewardship" ahead, keeping the workspace's spelling.
  const used = suggestTags(input(text), [{ name: 'stewardship', uses: 3 }], new Set());
  assert.deepEqual(used.map(s => [s.name, s.existing, s.uses]), [['stewardship', true, 3], ['Hospitality', false, 0]]);
});

test('suggester accepts an existing workspace tag on a single mention', () => {
  const notes = ['A passing mention of missions in one sentence.'];
  assert.deepEqual(suggestTags(input({ title: 'The', notes }), [], new Set()).map(s => s.name), []);
  assert.deepEqual(suggestTags(input({ title: 'The', notes }), [{ name: 'Missions', uses: 1 }], new Set()).map(s => s.name), ['Missions']);
});

test('suggester excludes names in the exclude set and never reads past its text limits', () => {
  const base = input({ title: 'Prayer and Fasting' });
  assert.deepEqual(suggestTags(base, [], new Set(['prayer'])).map(s => s.name), ['Fasting']);
  assert.deepEqual(suggestTags(base, [], new Set()).map(s => s.name), ['Fasting', 'Prayer']);
  const filler = 'lorem '.repeat(4000);
  const far = suggestTags(input({ title: 'x', notes: [filler + ' zanzibar zanzibar zanzibar'] }), [], new Set()).map(s => s.name);
  assert.ok(!far.includes('Zanzibar'), far.join());
  const nearEnd = suggestTags(input({ title: 'x', notes: [filler.slice(0, 10000) + ' zanzibar zanzibar zanzibar'] }), [], new Set()).map(s => s.name);
  assert.ok(nearEnd.includes('Zanzibar'), nearEnd.join());
});

// ---------------------------------------------------------------------------------------
// API: access, validation, idempotency, cache and audit
// ---------------------------------------------------------------------------------------

test('Owner, Admin and Editor can write tags, Viewer gets 403 on writes and 200 on reads', async () => {
  await withFixture(async f => {
    for (const who of ['owner', 'admin', 'editor']) {
      const res = await add(f, who, 'Role ' + who);
      assert.equal(res.status, 201, who + ' ' + res.text);
    }
    const tagId = f.db.query("SELECT id FROM tags WHERE name = 'Role owner'")[0].id;
    const before = states(f.db, A);
    const denied = [
      await add(f, 'viewer', 'Nope'),
      await f.call('DELETE', f.w(T('/tags/' + tagId)), 'viewer'),
      await f.call('POST', f.w(T('/tag-suggestions/accept')), 'viewer', { name: 'Nope' }),
      await f.call('POST', f.w(T('/tag-suggestions/hide')), 'viewer', { name: 'Nope' })
    ];
    for (const res of denied) assert.equal(res.status, 403, res.text);
    assert.deepEqual(states(f.db, A), before);
    for (const path of [T('/tags'), T('/tag-suggestions'), '/tags']) assert.equal((await f.call('GET', f.w(path), 'viewer')).status, 200, path);
    assert.equal((await f.call('DELETE', f.w(T('/tags/' + tagId)), 'admin')).status, 200);
    assert.equal((await f.call('DELETE', f.w(T('/tags/' + tagId)), 'outsider')).status, 404);
  });
});

test('ids from another workspace, deleted sermons and merged-away sermons', async () => {
  await withFixture(async f => {
    assert.equal((await add(f, 'editor', 'Alpha')).status, 201);
    const alpha = f.db.query("SELECT id FROM tags WHERE name = 'Alpha'")[0].id;
    // Another workspace's sermon id, through this workspace's path: bare 404 on every route.
    const foreign = ids.sermon2;
    assert.equal((await add(f, 'editor', 'X', foreign)).status, 404);
    assert.equal((await f.call('GET', f.w(`/sermons/${foreign}/tags`), 'editor')).status, 404);
    assert.equal((await f.call('GET', f.w(`/sermons/${foreign}/tag-suggestions`), 'editor')).status, 404);
    assert.equal((await f.call('POST', f.w(`/sermons/${foreign}/tag-suggestions/hide`), 'editor', { name: 'X' })).status, 404);
    // A tag id of this workspace on a sermon that does not carry it.
    sermon(f.db, B, 'Second');
    assert.equal((await f.call('DELETE', f.w(`/sermons/${B}/tags/${alpha}`), 'editor')).status, 404);
    // A tag id from the other workspace.
    f.db.execute("INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,'Beta','beta')", [uuid(90), ids.w2]);
    f.db.execute("INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,'manual',0)", [ids.w2, ids.sermon2, uuid(90)]);
    assert.equal((await f.call('DELETE', f.w(T('/tags/' + uuid(90))), 'editor')).status, 404);
    assert.equal(f.db.query('SELECT status FROM sermon_tags WHERE tag_id = ?', [uuid(90)])[0].status, 'manual');
    assert.deepEqual((await f.call('GET', f.w('/tags'), 'editor')).json.tags.map(t => t.name), ['Alpha']);
    // A soft-deleted sermon.
    assert.equal((await f.call('DELETE', f.w('/sermons/' + B), 'editor')).status, 200);
    assert.equal((await add(f, 'editor', 'Gone', B)).status, 404);
    assert.equal((await f.call('GET', f.w(`/sermons/${B}/tags`), 'editor')).status, 404);
    // A merged-away sermon: reads redirect, writes are refused with the survivor's id.
    sermon(f.db, C, 'Third');
    assert.equal((await f.call('POST', f.w(`/sermons/${C}/merge`), 'editor', { target_sermon_id: A })).status, 200);
    const write = await add(f, 'editor', 'Late', C);
    assert.equal(write.status, 409);
    assert.equal(write.json.merged_into, A);
    assert.equal((await f.call('GET', f.w(`/sermons/${C}/tags`), 'editor')).status, 307);
    assert.deepEqual(states(f.db, C), []);
  });
});

test('tag names: 1 to 40 characters, no control characters; at most 20 tags returns 400 with a field code', async () => {
  await withFixture(async f => {
    for (const name of ['', '   ', 'x'.repeat(41), 'a\nb', 'a\tb', 'a\u0000b', 'a\u007fb', 7, null, ['x']]) {
      const res = await add(f, 'editor', name);
      assert.equal(res.status, 400, JSON.stringify(name));
      assert.equal(res.json.field, 'name');
    }
    assert.equal((await f.call('POST', f.w(T('/tags')), 'editor', { name: 'ok', extra: 1 })).status, 400);
    assert.equal((await add(f, 'editor', 'y'.repeat(40))).status, 201);
    assert.equal((await add(f, 'editor', '  Spaced   out  ')).json.tag.name, 'Spaced out');
    for (let i = 0; i < 18; i++) assert.equal((await add(f, 'editor', 'tag ' + i)).status, 201);
    assert.equal(cache(f.db, A).length, 20);
    const over = await add(f, 'editor', 'one too many');
    assert.equal(over.status, 400);
    assert.deepEqual([over.json.error, over.json.field], ['tag_limit', 'tags']);
    const accept = await f.call('POST', f.w(T('/tag-suggestions/accept')), 'editor', { name: 'one too many' });
    assert.equal(accept.status, 400);
    assert.equal(cache(f.db, A).length, 20);
    assert.equal(f.db.query("SELECT COUNT(*) n FROM tags WHERE name = 'one too many'")[0].n, 0);
    // Re-adding a tag already present is not "over the limit".
    assert.equal((await add(f, 'editor', 'TAG 3')).status, 200);
    // Hidden and removed rows do not count toward the limit.
    const first = f.db.query("SELECT id FROM tags WHERE name = 'tag 0'")[0].id;
    assert.equal((await f.call('DELETE', f.w(T('/tags/' + first)), 'editor')).status, 200);
    assert.equal((await add(f, 'editor', 'one too many')).status, 201);
    // PATCH with more than 20 is also a 400.
    const patch = await f.call('PATCH', f.w('/sermons/' + A), 'editor', { tags: Array.from({ length: 21 }, (_, i) => 'p' + i) });
    assert.equal(patch.status, 400);
    assert.equal(patch.json.field, 'tags');
  });
});

test('adding or accepting an existing name reuses the workspace tag row; a new name_key creates one', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Second');
    assert.equal((await add(f, 'editor', 'Grace')).status, 201);
    assert.deepEqual(tagRows(f.db).map(r => r.name), ['Grace']);
    const id = f.db.query("SELECT id FROM tags WHERE name = 'Grace'")[0].id;
    // Another sermon, different case and spacing: same row, original spelling kept.
    const second = await add(f, 'admin', '  GRACE ', B);
    assert.equal(second.status, 201);
    assert.equal(second.json.tag.id, id);
    assert.equal(second.json.tag.name, 'Grace');
    const accepted = await f.call('POST', f.w(`/sermons/${B}/tag-suggestions/accept`), 'editor', { name: 'grace' });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.json.created, false);
    assert.equal(f.db.query('SELECT COUNT(*) n FROM tags')[0].n, 1);
    // Re-adding on the same sermon is a no-op: one row, one audit entry per real change.
    assert.equal((await add(f, 'editor', 'grace')).json.created, false);
    assert.equal(audits(f.db).length, 2);
    // Accepting a new name creates exactly one new tag, as 'accepted'.
    const fresh = await f.call('POST', f.w(T('/tag-suggestions/accept')), 'editor', { name: 'Hope' });
    assert.equal(fresh.status, 201);
    assert.equal(fresh.json.tag.status, 'accepted');
    assert.deepEqual(tagRows(f.db).map(r => r.name), ['Grace', 'Hope']);
    assert.deepEqual(states(f.db, A), ['Grace:manual', 'Hope:accepted']);
    // The same name in the other workspace is a separate row.
    f.db.execute("INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,'Grace','grace')", [uuid(91), ids.w2]);
    assert.equal(f.db.query("SELECT COUNT(*) n FROM tags WHERE name_key = 'grace'")[0].n, 2);
    fkClean(f.db);
  });
});

test('every tag write records an audit row and keeps tags_json in sync (accept, hide, add, remove)', async () => {
  await withFixture(async f => {
    const get = async () => (await f.call('GET', f.w('/sermons/' + A), 'viewer')).json.tags;
    assert.deepEqual(await get(), []);
    assert.equal((await add(f, 'editor', 'One')).status, 201);
    assert.deepEqual([cache(f.db, A), await get()], [['One'], ['One']]);
    assert.equal((await f.call('POST', f.w(T('/tag-suggestions/accept')), 'editor', { name: 'Two' })).status, 201);
    assert.deepEqual(cache(f.db, A), ['One', 'Two']);
    const hide = await f.call('POST', f.w(T('/tag-suggestions/hide')), 'editor', { name: 'Three' });
    assert.deepEqual([hide.status, hide.json.hidden], [200, true]);
    assert.deepEqual(cache(f.db, A), ['One', 'Two']);
    const one = f.db.query("SELECT id FROM tags WHERE name = 'One'")[0].id;
    const removed = await f.call('DELETE', f.w(T('/tags/' + one)), 'editor');
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json.tags.map(t => t.name), ['Two']);
    assert.deepEqual([cache(f.db, A), await get()], [['Two'], ['Two']]);
    assert.deepEqual(audits(f.db).map(a => a.action), ['sermon.tag.add', 'sermon.tag.accept', 'sermon.tag.hide', 'sermon.tag.remove']);
    for (const a of audits(f.db)) {
      assert.equal(a.target_id, A);
      assert.ok(JSON.parse(a.details_json).tag_id);
      assert.ok(!/One|Two|Three/.test(a.details_json), 'audit rows carry ids, never names');
    }
    // Removing it again, or hiding an active tag, writes nothing more.
    assert.equal((await f.call('DELETE', f.w(T('/tags/' + one)), 'editor')).status, 404);
    assert.equal((await f.call('POST', f.w(T('/tag-suggestions/hide')), 'editor', { name: 'two' })).status, 409);
    assert.equal(audits(f.db).length, 4);
    assert.deepEqual(states(f.db, A), ['One:removed', 'Two:accepted', 'Three:hidden'].sort((x, y) => states(f.db, A).indexOf(x) - states(f.db, A).indexOf(y)));
  });
});

test('PATCH and create write tags through the model; replacing keeps order, status and removed memory', async () => {
  await withFixture(async f => {
    const created = await f.call('POST', f.w('/sermons'), 'editor', { title: 'Fresh', tags: ['Beta', 'alpha', 'ALPHA', 'Gamma'] });
    assert.equal(created.status, 201);
    assert.deepEqual(created.json.tags, ['Beta', 'alpha', 'Gamma']);
    const id = created.json.id;
    assert.deepEqual(states(f.db, id), ['Beta:manual', 'alpha:manual', 'Gamma:manual']);
    // Tags only: no other field in the body is fine, and the request order is the stored order.
    const patched = await f.call('PATCH', f.w('/sermons/' + id), 'editor', { tags: ['Gamma', 'Delta', 'beta'] });
    assert.equal(patched.status, 200, patched.text);
    assert.deepEqual(patched.json.tags, ['Gamma', 'Delta', 'Beta']);
    assert.deepEqual(cache(f.db, id), ['Gamma', 'Delta', 'Beta']);
    assert.deepEqual(states(f.db, id).filter(s => s.endsWith('removed')), ['alpha:removed']);
    assert.equal(f.db.query("SELECT COUNT(*) n FROM tags WHERE name_key = 'beta'")[0].n, 1);
    assert.deepEqual(audits(f.db, 'sermon.update').length, 1);
    const cleared = await f.call('PATCH', f.w('/sermons/' + id), 'editor', { tags: [] });
    assert.deepEqual(cleared.json.tags, []);
    assert.equal((await f.call('PATCH', f.w('/sermons/' + id), 'editor', {})).status, 400);
    assert.equal((await f.call('PATCH', f.w('/sermons/' + id), 'editor', { tags: ['ok', 'bad\tname'] })).status, 400);
    // Removed tags are not suggested again.
    f.db.execute('UPDATE sermons SET title = ? WHERE id = ?', ['Delta Gamma Beta alpha', id]);
    const names = await suggestions(f, id);
    for (const gone of ['Delta', 'Gamma', 'Beta', 'alpha', 'Alpha']) assert.ok(!names.includes(gone), names.join());
    fkClean(f.db);
  });
});

test('hidden and removed tags are never re-suggested for that sermon; an explicit add brings one back', async () => {
  await withFixture(async f => {
    f.db.execute('UPDATE sermons SET title = ?, description = ? WHERE id = ?', ['Forgiveness and Mercy', 'Forgiveness mercy and compassion. Compassion for neighbors.', A]);
    const names = await suggestions(f);
    assert.ok(names.includes('Forgiveness') && names.includes('Mercy') && names.includes('Compassion'), names.join());
    assert.equal((await f.call('POST', f.w(T('/tag-suggestions/hide')), 'editor', { name: 'Mercy' })).status, 200);
    assert.equal((await f.call('POST', f.w(T('/tag-suggestions/accept')), 'editor', { name: 'compassion' })).status, 201);
    assert.equal((await add(f, 'editor', 'Forgiveness')).status, 201);
    const forgiveness = f.db.query("SELECT id FROM tags WHERE name = 'Forgiveness'")[0].id;
    await f.call('DELETE', f.w(T('/tags/' + forgiveness)), 'editor');
    const after = await suggestions(f);
    for (const name of ['Mercy', 'Compassion', 'Forgiveness']) assert.ok(!after.includes(name), name + ' in ' + after.join());
    // Hiding twice, or hiding a removed one, is a harmless no-op.
    const again = await f.call('POST', f.w(T('/tag-suggestions/hide')), 'editor', { name: 'MERCY' });
    assert.deepEqual([again.status, again.json.changed], [200, false]);
    // Hidden for A only: another sermon may still get it.
    sermon(f.db, B, 'Mercy at Home');
    assert.ok((await suggestions(f, B)).includes('Mercy'));
    // Adding a hidden name by hand makes it a tag again, at the end.
    assert.equal((await add(f, 'editor', 'mercy')).status, 201);
    assert.deepEqual(states(f.db, A).filter(s => !s.endsWith('removed')), ['compassion:accepted', 'Mercy:manual']);
    assert.equal(f.db.query("SELECT COUNT(*) n FROM tags WHERE name_key = 'mercy'")[0].n, 1);
  });
});

test('suggestions come from the sermon text and prefer tags the workspace already uses', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Church Planting');
    assert.equal((await add(f, 'editor', 'Stewardship', B)).status, 201);
    f.db.execute('UPDATE sermons SET title = ?, description = ? WHERE id = ?', ['Hospitality and Stewardship', null, A]);
    const res = await f.call('GET', f.w(T('/tag-suggestions')), 'viewer');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.suggestions.map(s => [s.name, s.existing, s.uses]), [['Stewardship', true, 1], ['Hospitality', false, 0], ['John', false, 0]]);
    assert.deepEqual(audits(f.db).length, 1, 'suggesting writes nothing');
    // Indexed note text counts, and a sermon deleted from the workspace stops counting toward "already used".
    f.db.execute("INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)",
      [ids.w1, A, ids.version1, 'Discipleship discipleship discipleship matters.']);
    assert.ok((await suggestions(f)).includes('Discipleship'));
    await f.call('DELETE', f.w('/sermons/' + B), 'editor');
    assert.deepEqual((await f.call('GET', f.w(T('/tag-suggestions')), 'viewer')).json.suggestions.find(s => s.name === 'Stewardship').existing, false);
  });
});

// ---------------------------------------------------------------------------------------
// Merge and unmerge
// ---------------------------------------------------------------------------------------

const merge = (f, source, target = A, body = {}) => f.call('POST', f.w(`/sermons/${source}/merge`), 'editor', { target_sermon_id: target, ...body });

test('merge copies accepted and manual tags onto the survivor, union by name, source keeps its own', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    for (const name of ['Grace', 'Hope']) await add(f, 'editor', name);
    await add(f, 'editor', 'Mine only');
    await add(f, 'editor', 'Joy', B);
    await f.call('POST', f.w(`/sermons/${B}/tag-suggestions/accept`), 'editor', { name: 'grace' });
    await f.call('POST', f.w(`/sermons/${B}/tag-suggestions/accept`), 'editor', { name: 'Faith' });
    await add(f, 'editor', 'Hidden one', B);
    const hiddenOne = f.db.query("SELECT id FROM tags WHERE name = 'Hidden one'")[0].id;
    await f.call('DELETE', f.w(`/sermons/${B}/tags/${hiddenOne}`), 'editor');
    await f.call('POST', f.w(`/sermons/${B}/tag-suggestions/hide`), 'editor', { name: 'Peace' });
    const res = await merge(f, B);
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.target.tags, ['Grace', 'Hope', 'Mine only', 'Joy', 'Faith']);
    assert.deepEqual(cache(f.db, A), ['Grace', 'Hope', 'Mine only', 'Joy', 'Faith']);
    assert.deepEqual(states(f.db, A), ['Grace:manual', 'Hope:manual', 'Mine only:manual', 'Joy:manual', 'Faith:accepted']);
    // Hidden and removed rows are not copied; the source's own tags are untouched.
    assert.deepEqual(states(f.db, B), ['Joy:manual', 'Grace:accepted', 'Faith:accepted', 'Hidden one:removed', 'Peace:hidden']);
    assert.deepEqual(cache(f.db, B), ['Joy', 'Grace', 'Faith']);
    const copied = rows(f.db, 'SELECT t.name FROM sermon_tags st JOIN tags t ON t.id = st.tag_id WHERE st.sermon_id = ? AND st.merge_id IS NOT NULL ORDER BY st.position', [A]);
    assert.deepEqual(copied.map(r => r.name), ['Joy', 'Faith']);
    const audit = JSON.parse(rows(f.db, "SELECT details_json FROM audit_events WHERE action = 'sermon.merge'")[0].details_json);
    assert.deepEqual([audit.tags_copied, audit.tags_dropped, audit.dropped_tag_ids], [2, 0, []]);
    fkClean(f.db);
  });
});

test('merge caps the survivor at 20 tags and records the overflow in the merge audit row', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    for (let i = 0; i < 15; i++) await add(f, 'editor', 'a' + i);
    for (let i = 0; i < 12; i++) await add(f, 'editor', 'b' + i, B);
    const dropIds = ['b5', 'b6', 'b7', 'b8', 'b9', 'b10', 'b11'].map(n => f.db.query('SELECT id FROM tags WHERE name = ?', [n])[0].id);
    const res = await merge(f, B);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.target.tags.length, 20);
    assert.deepEqual(res.json.target.tags.slice(15), ['b0', 'b1', 'b2', 'b3', 'b4']);
    const audit = JSON.parse(rows(f.db, "SELECT details_json FROM audit_events WHERE action = 'sermon.merge'")[0].details_json);
    assert.equal(audit.tags_copied, 5);
    assert.equal(audit.tags_dropped, 7);
    assert.deepEqual([...audit.dropped_tag_ids].sort(), [...dropIds].sort());
    assert.equal(rows(f.db, "SELECT COUNT(*) n FROM sermon_tags WHERE sermon_id = ? AND status IN ('manual','accepted')", [A])[0].n, 20);
    // The dropped tags are still on the source, so an unmerge loses nothing.
    assert.equal(states(f.db, B).length, 12);
    const merged = rows(f.db, 'SELECT id FROM sermon_merges')[0].id;
    const undone = await f.call('POST', f.w('/sermon-merges/' + merged + '/unmerge'), 'editor', {});
    assert.equal(undone.status, 200, undone.text);
    assert.equal(undone.json.source.tags.length, 12);
    assert.equal(undone.json.target.tags.length, 15);
    assert.deepEqual(cache(f.db, A), Array.from({ length: 15 }, (_, i) => 'a' + i));
  });
});

test('unmerge removes only the tags the merge copied and restores the source tags', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    await add(f, 'editor', 'Shared');
    await add(f, 'editor', 'Survivor only');
    await add(f, 'editor', 'Shared', B);
    await add(f, 'editor', 'Source only', B);
    await add(f, 'editor', 'Kept by hand', B);
    await add(f, 'editor', 'Removed later', B);
    const merged = await merge(f, B);
    assert.deepEqual(merged.json.target.tags, ['Shared', 'Survivor only', 'Source only', 'Kept by hand', 'Removed later']);
    // After the merge: a person removes one copied tag, adds a new tag and then re-adds one the merge copied.
    const gone = f.db.query("SELECT id FROM tags WHERE name = 'Removed later'")[0].id;
    assert.equal((await f.call('DELETE', f.w(T('/tags/' + gone)), 'editor')).status, 200);
    assert.equal((await add(f, 'editor', 'Added after')).status, 201);
    await f.call('PATCH', f.w('/sermons/' + A), 'editor', { tags: ['Shared', 'Survivor only', 'Source only', 'Kept by hand', 'Added after'] });
    const mergeId = f.db.query('SELECT id FROM sermon_merges')[0].id;
    const dry = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'editor', { dry_run: true });
    assert.equal(dry.status, 200);
    assert.deepEqual(cache(f.db, A), ['Shared', 'Survivor only', 'Source only', 'Kept by hand', 'Added after'], 'a dry run changes nothing');
    const undone = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'editor', {});
    assert.equal(undone.status, 200, undone.text);
    // PATCH left the copied tags in the list untouched (still marked), so they go; the one added later stays.
    assert.deepEqual(undone.json.target.tags, ['Shared', 'Survivor only', 'Added after']);
    assert.deepEqual(undone.json.source.tags, ['Shared', 'Source only', 'Kept by hand', 'Removed later']);
    assert.deepEqual(cache(f.db, B), ['Shared', 'Source only', 'Kept by hand', 'Removed later']);
    assert.equal(rows(f.db, 'SELECT COUNT(*) n FROM sermon_tags WHERE merge_id IS NOT NULL')[0].n, 0);
    const audit = JSON.parse(rows(f.db, "SELECT details_json FROM audit_events WHERE action = 'sermon.unmerge'")[0].details_json);
    assert.equal(audit.tags_removed, 2, 'Removed later was taken off by a person, so it is theirs');
    fkClean(f.db);
  });
});

test('a tag a person re-adds or removes after a merge belongs to them, not to the merge', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    await add(f, 'editor', 'Copied', B);
    await add(f, 'editor', 'Also copied', B);
    assert.equal((await merge(f, B)).status, 200);
    const gone = f.db.query("SELECT id FROM tags WHERE name = 'Also copied'")[0].id;
    await f.call('DELETE', f.w(T('/tags/' + gone)), 'editor');
    assert.equal((await add(f, 'editor', 'also copied')).status, 201);
    const mergeId = f.db.query('SELECT id FROM sermon_merges')[0].id;
    const undone = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'editor', {});
    assert.equal(undone.status, 200);
    assert.deepEqual(undone.json.target.tags, ['Also copied'], 'the tag the person re-added stays');
    assert.deepEqual(undone.json.source.tags, ['Copied', 'Also copied']);
  });
});

test('unmerge keeps the deleted-sermon guard: a deleted source is refused before any tag changes', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    await add(f, 'editor', 'Copied', B);
    assert.equal((await merge(f, B)).status, 200);
    const mergeId = f.db.query('SELECT id FROM sermon_merges')[0].id;
    // The source was soft-deleted after the merge (T5 guard): unmerge is a 409 and must not touch tags.
    f.db.execute("UPDATE sermons SET deleted_at = datetime('now', '+1 minute') WHERE id = ?", [B]);
    const before = JSON.stringify([states(f.db, A), states(f.db, B), cache(f.db, A), cache(f.db, B)]);
    const res = await f.call('POST', f.w(`/sermon-merges/${mergeId}/unmerge`), 'editor', {});
    assert.equal(res.status, 409);
    assert.equal(res.json.error, 'sermon_deleted');
    assert.equal(JSON.stringify([states(f.db, A), states(f.db, B), cache(f.db, A), cache(f.db, B)]), before);
    assert.equal(f.db.query('SELECT unmerged_at FROM sermon_merges')[0].unmerged_at, null);
  });
});

test('merging again after an unmerge copies the tags again', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    await add(f, 'editor', 'Copied', B);
    assert.equal((await merge(f, B)).status, 200);
    const first = f.db.query('SELECT id FROM sermon_merges')[0].id;
    assert.equal((await f.call('POST', f.w(`/sermon-merges/${first}/unmerge`), 'editor', {})).status, 200);
    assert.deepEqual(cache(f.db, A), []);
    const again = await merge(f, B);
    assert.equal(again.status, 200, again.text);
    assert.deepEqual(again.json.target.tags, ['Copied']);
    assert.equal(rows(f.db, 'SELECT COUNT(*) n FROM sermon_tags WHERE sermon_id = ? AND merge_id IS NOT NULL', [A])[0].n, 1);
  });
});

test('a merge of sermons with no tags leaves the merge and unmerge audit rows exactly as before', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    assert.equal((await merge(f, B)).status, 200);
    const mergeId = f.db.query('SELECT id FROM sermon_merges')[0].id;
    assert.deepEqual(Object.keys(JSON.parse(rows(f.db, "SELECT details_json FROM audit_events WHERE action = 'sermon.merge'")[0].details_json)).sort(),
      ['merge_id', 'moved_events', 'moved_references', 'moved_versions', 'source_sermon_id']);
    assert.equal((await f.call('POST', f.w('/sermon-merges/' + mergeId + '/unmerge'), 'editor', {})).status, 200);
    assert.ok(!('tags_removed' in JSON.parse(rows(f.db, "SELECT details_json FROM audit_events WHERE action = 'sermon.unmerge'")[0].details_json)));
  });
});

test('the write statements enforce the 20-tag limit and a live sermon themselves, so a racing request cannot overfill', async () => {
  await withFixture(async f => {
    const ctx = { env: f.env, workspaceId: ids.w1, actorId: ids.editor };
    for (let i = 0; i < 20; i++) assert.equal((await add(f, 'editor', 'n' + i)).status, 201);
    // The API pre-check is bypassed here: two requests that both saw 19 tags would reach the batch like this.
    const over = addTagStatements(ctx, A, { by: 'name', name: 'twenty-first' }, 'manual');
    assert.equal((await f.env.DB.batch(over.statements))[over.write].meta.changes, 0);
    assert.equal(cache(f.db, A).length, 20);
    assert.equal(rows(f.db, "SELECT COUNT(*) n FROM sermon_tags WHERE sermon_id = ? AND status IN ('manual','accepted')", [A])[0].n, 20);
    assert.equal(audits(f.db).length, 20, 'a refused write records no audit row');
    // A deleted sermon takes no tag writes either.
    sermon(f.db, B, 'Gone');
    f.db.execute('UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [B]);
    for (const make of [addTagStatements(ctx, B, { by: 'name', name: 'late' }, 'manual'), hideTagStatements(ctx, B, { by: 'name', name: 'late2' })]) {
      assert.equal((await f.env.DB.batch(make.statements))[make.write].meta.changes, 0);
    }
    assert.equal(rows(f.db, 'SELECT COUNT(*) n FROM sermon_tags WHERE sermon_id = ?', [B])[0].n, 0);
  });
});

// ---------------------------------------------------------------------------------------
// Tag ids: stored suggestions, accept and hide by tag id
// ---------------------------------------------------------------------------------------

const refresh = (f, who = 'editor', id = A) => f.call('POST', f.w(`/sermons/${id}/tag-suggestions`), who);
const byId = (f, who, tagId, action, sermonId = A) => f.call('POST', f.w(`/sermons/${sermonId}/tags/${tagId}/${action}`), who);
const setText = (f, title, description = null, id = A) => f.db.execute('UPDATE sermons SET title = ?, description = ? WHERE id = ?', [title, description, id]);

test('POST /tag-suggestions stores suggestions as tag rows with ids; accept and hide take that tag id', async () => {
  await withFixture(async f => {
    setText(f, 'Forgiveness and Mercy', 'Compassion for neighbors. Compassion and mercy.');
    const stored = await refresh(f);
    assert.equal(stored.status, 200, stored.text);
    const byName = Object.fromEntries(stored.json.suggestions.map(s => [s.name, s.tag_id]));
    for (const name of ['Forgiveness', 'Mercy', 'Compassion']) assert.match(byName[name], /^[0-9a-f-]{36}$/, name);
    // The rows are suggestions, not tags: nothing is active, tags_json is unchanged, and the audit log is untouched.
    assert.deepEqual(states(f.db, A).sort(), ['Compassion:suggested', 'Forgiveness:suggested', 'John:suggested', 'Mercy:suggested'].sort().filter(s => states(f.db, A).includes(s)));
    assert.deepEqual(cache(f.db, A), []);
    assert.equal(audits(f.db, '').length, 0);
    const listed = (await f.call('GET', f.w(T('/tags')), 'viewer')).json;
    assert.deepEqual(listed.tags, []);
    assert.deepEqual(listed.suggested.map(s => s.name).sort(), Object.keys(byName).sort());
    // Accept by id: the row becomes accepted, tags_json follows, one audit row.
    const accepted = await byId(f, 'editor', byName.Mercy, 'accept');
    assert.equal(accepted.status, 201, accepted.text);
    assert.deepEqual([accepted.json.tag.id, accepted.json.tag.status], [byName.Mercy, 'accepted']);
    assert.deepEqual(cache(f.db, A), ['Mercy']);
    assert.equal(f.db.query("SELECT COUNT(*) n FROM tags WHERE name = 'Mercy'")[0].n, 1, 'the stored tag row is reused');
    // Hide by id: the row becomes hidden, so a later refresh does not bring it back.
    const hidden = await byId(f, 'editor', byName.Compassion, 'hide');
    assert.deepEqual([hidden.status, hidden.json.hidden, hidden.json.changed], [200, true, true]);
    assert.deepEqual(states(f.db, A).filter(s => s.startsWith('Compassion')), ['Compassion:hidden']);
    const again = await refresh(f);
    const names = again.json.suggestions.map(s => s.name);
    assert.ok(names.includes('Forgiveness') && !names.includes('Mercy') && !names.includes('Compassion'), names.join());
    assert.deepEqual(audits(f.db).map(a => a.action), ['sermon.tag.accept', 'sermon.tag.hide']);
    assert.deepEqual(audits(f.db).map(a => JSON.parse(a.details_json).tag_id), [byName.Mercy, byName.Compassion]);
    // GET reports the same tag ids without writing.
    const get = await f.call('GET', f.w(T('/tag-suggestions')), 'viewer');
    assert.deepEqual(get.json.suggestions.map(s => s.name), names);
    assert.ok(get.json.suggestions.every(s => /^[0-9a-f-]{36}$/.test(s.tag_id)));
    fkClean(f.db);
  });
});

test('GET /tags returns the hidden tags and suggestions computed from the sermon as it is now, writing nothing', async () => {
  await withFixture(async f => {
    const get = async who => (await f.call('GET', f.w(T('/tags')), who)).json;
    setText(f, 'Forgiveness and Mercy', 'Compassion for neighbors. Compassion and mercy.');
    // Nothing is stored yet: the read still has suggestions, with no tag ids, and the viewer's read writes nothing.
    const first = await get('viewer');
    assert.deepEqual(first.suggested.map(s => s.name).sort(), ['Compassion', 'Forgiveness', 'John', 'Mercy']);
    assert.ok(first.suggested.every(s => s.id === null && s.existing === false));
    assert.deepEqual([first.tags, first.hidden, first.limit], [[], [], 20]);
    assert.deepEqual(states(f.db, A), []);
    assert.equal(f.db.query('SELECT COUNT(*) n FROM tags')[0].n, 0);
    // A title change is reflected at once: nothing stale is served.
    setText(f, 'Stewardship Matters', 'Stewardship of money. Stewardship matters.');
    const second = await get('viewer');
    assert.ok(second.suggested.some(s => s.name === 'Stewardship') && !second.suggested.some(s => s.name === 'Forgiveness'), second.suggested.map(s => s.name).join());
    // So is indexed note text.
    f.db.execute("INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)",
      [ids.w1, A, ids.version1, 'Generosity generosity generosity. Generosity again.']);
    assert.ok((await get('viewer')).suggested.some(s => s.name === 'Generosity'));
    // Stored suggestions give their tag id; accept and hide by that id.
    const stored = Object.fromEntries((await refresh(f)).json.suggestions.map(s => [s.name, s.tag_id]));
    const withIds = await get('viewer');
    assert.deepEqual(Object.fromEntries(withIds.suggested.map(s => [s.name, s.id])), stored);
    assert.equal((await byId(f, 'editor', stored.Stewardship, 'hide')).status, 200);
    assert.equal((await byId(f, 'editor', stored.Generosity, 'accept')).status, 201);
    const after = await get('viewer');
    assert.deepEqual(after.hidden, [{ id: stored.Stewardship, name: 'Stewardship' }]);
    assert.deepEqual(after.tags, [{ id: stored.Generosity, name: 'Generosity', status: 'accepted' }]);
    assert.ok(!after.suggested.some(s => ['Stewardship', 'Generosity'].includes(s.name)), 'decided names are not suggested again');
    // A removed tag is not hidden and not suggested.
    assert.equal((await f.call('DELETE', f.w(T('/tags/' + stored.Generosity)), 'editor')).status, 200);
    const removed = await get('viewer');
    assert.deepEqual(removed.hidden.map(h => h.name), ['Stewardship']);
    assert.ok(!removed.suggested.some(s => s.name === 'Generosity'));
    fkClean(f.db);
  });
});

test('refresh replaces suggestions nobody decided and leaves decided rows alone', async () => {
  await withFixture(async f => {
    setText(f, 'Hospitality. Matters');
    const first = await refresh(f);
    assert.deepEqual(first.json.suggestions.map(s => s.name), ['Hospitality', 'John', 'Matters']);
    setText(f, 'Stewardship. Matters');
    const second = await refresh(f);
    assert.deepEqual(second.json.suggestions.map(s => s.name), ['John', 'Matters', 'Stewardship']);
    assert.deepEqual(states(f.db, A).sort(), ['John:suggested', 'Matters:suggested', 'Stewardship:suggested']);
    assert.equal(f.db.query('SELECT COUNT(*) n FROM tags')[0].n, 4, 'the tag row of a dropped suggestion stays in the vocabulary');
    assert.deepEqual((await f.call('GET', f.w('/tags'), 'viewer')).json.tags, [], 'unused tags are not listed');
    // Adding a suggested name by hand turns that row into a manual tag; it is not suggested again.
    assert.equal((await add(f, 'editor', 'matters')).status, 201);
    assert.deepEqual(states(f.db, A).sort(), ['John:suggested', 'Matters:manual', 'Stewardship:suggested']);
    assert.ok(!(await refresh(f)).json.suggestions.some(s => s.name === 'Matters'));
    // A refresh on a Viewer, a foreign sermon, a deleted sermon and a merged-away one.
    assert.equal((await refresh(f, 'viewer')).status, 403);
    assert.equal((await refresh(f, 'editor', ids.sermon2)).status, 404);
    sermon(f.db, B, 'Gone');
    await f.call('DELETE', f.w('/sermons/' + B), 'editor');
    assert.equal((await refresh(f, 'editor', B)).status, 404);
  });
});

test('accept and hide by tag id: roles, ids from other workspaces, repeats, limit and conflicts', async () => {
  await withFixture(async f => {
    setText(f, 'Discipleship. Journey');
    const { suggestions } = (await refresh(f)).json;
    const id = suggestions.find(s => s.name === 'Discipleship').tag_id;
    for (const action of ['accept', 'hide']) {
      assert.equal((await byId(f, 'viewer', id, action)).status, 403, action);
      assert.equal((await byId(f, 'outsider', id, action)).status, 404, action);
      // A tag id of the other workspace, and an id nothing has.
      f.db.execute("INSERT OR IGNORE INTO tags(id,workspace_id,name,name_key) VALUES (?,?,'Beta','beta')", [uuid(90), ids.w2]);
      assert.equal((await byId(f, 'editor', uuid(90), action)).status, 404, action);
      assert.equal((await byId(f, 'editor', uuid(95), action)).status, 404, action);
      assert.equal((await byId(f, 'editor', 'not-a-uuid', action)).status, 404, action);
      // The sermon: foreign, deleted.
      assert.equal((await byId(f, 'editor', id, action, ids.sermon2)).status, 404, action);
    }
    assert.deepEqual(states(f.db, A).filter(s => s.startsWith('Discipleship')), ['Discipleship:suggested']);
    for (const who of ['owner', 'admin']) {
      const res = await byId(f, who, id, 'hide');
      assert.equal(res.status, 200, who);
      f.db.execute("UPDATE sermon_tags SET status = 'suggested' WHERE tag_id = ?", [id]);
    }
    assert.equal((await byId(f, 'admin', id, 'accept')).status, 201);
    // Repeating accept is a 200 no-op; hiding an active tag is a conflict; both change nothing.
    const before = states(f.db, A);
    assert.deepEqual([(await byId(f, 'editor', id, 'accept')).status, (await byId(f, 'editor', id, 'accept')).json.created], [200, false]);
    assert.equal((await byId(f, 'editor', id, 'hide')).status, 409);
    assert.deepEqual(states(f.db, A), before);
    // After a removal, accepting by id brings the tag back; hiding a removed tag is a no-op.
    await f.call('DELETE', f.w(T('/tags/' + id)), 'editor');
    assert.equal((await byId(f, 'editor', id, 'hide')).json.changed, false);
    assert.equal((await byId(f, 'editor', id, 'accept')).status, 201);
    // The 20-tag limit applies to accept by id too.
    for (let i = 0; i < 19; i++) await add(f, 'editor', 'fill ' + i);
    assert.equal(cache(f.db, A).length, 20);
    f.db.execute("INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,'Extra','extra')", [uuid(96), ids.w1]);
    const over = await byId(f, 'editor', uuid(96), 'accept');
    assert.deepEqual([over.status, over.json.error, over.json.field], [400, 'tag_limit', 'tags']);
    // A merged-away sermon id is answered by the alias layer.
    sermon(f.db, C, 'Third');
    await f.call('POST', f.w(`/sermons/${C}/merge`), 'editor', { target_sermon_id: A });
    const merged = await byId(f, 'editor', id, 'hide', C);
    assert.deepEqual([merged.status, merged.json.merged_into], [409, A]);
  });
});

// ---------------------------------------------------------------------------------------
// NFKC identity
// ---------------------------------------------------------------------------------------

test('tag identity is NFKC, lowercase and collapsed whitespace', async () => {
  assert.equal(tagName('①'), '1');
  assert.equal(tagName('ＡＢＣ\u00a0\u3000Ｄ'), 'ABC D');
  assert.equal(tagName('ﬁnd'), 'find');
  assert.equal(tagKey(tagName('Éxodo')), 'éxodo');
  for (const bad of ['\u0085', 'a\u0001', ' \u00a0 ']) assert.throws(() => tagName(bad), /invalid_request/);
  assert.equal([...tagName('Ｘ'.repeat(40))].length, 40);
  assert.throws(() => tagName('Ｘ'.repeat(41)));
  await withFixture(async f => {
    sermon(f.db, B, 'Second');
    const one = await add(f, 'editor', '1');
    assert.equal(one.status, 201);
    const circled = await add(f, 'editor', '①', B);
    assert.equal(circled.status, 201);
    assert.equal(circled.json.tag.id, one.json.tag.id, 'one workspace tag for ① and 1');
    assert.equal(f.db.query('SELECT COUNT(*) n FROM tags')[0].n, 1);
    assert.equal((await add(f, 'editor', 'ＡＢＣ')).json.tag.name, 'ABC');
    assert.equal((await add(f, 'editor', 'abc')).json.created, false);
    assert.equal((await add(f, 'editor', 'ａｂｃ ')).json.created, false);
    assert.equal(f.db.query("SELECT COUNT(*) n FROM tags WHERE name_key = 'abc'")[0].n, 1);
    const patched = await f.call('PATCH', f.w('/sermons/' + B), 'editor', { tags: ['①', 'Ｆｕｌｌ', 'full', 'ﬁre'] });
    assert.deepEqual(patched.json.tags, ['1', 'Full', 'fire']);
    assert.equal(f.db.query('SELECT COUNT(*) n FROM tags WHERE name_key = ?', ['1'])[0].n, 1);
  });
});

// The backfill runs NFKC itself (SQLite has none) from tables generated with this engine's NFKD, NFC and
// toLowerCase. The engine running the test can have another Unicode version than the one that generated them, so a
// handful of characters assigned or changed between versions may disagree. Anything beyond that means a table is wrong.
const migrationTables = () => {
  const migration = readFileSync(new URL('../migrations/0016_tags.sql', import.meta.url), 'utf8');
  const unq = s => s.replace(/''/g, "'");
  const rows = (table, cols) => {
    const body = (migration.match(new RegExp('INSERT INTO ' + table + '\\([^)]*\\) VALUES\\n[\\s\\S]*?\\);\\n', 'g')) || []).join('\n');
    const cell = "'((?:[^']|'')*)'", num = '(\\d+)';
    const re = new RegExp('\\(' + cols.map(c => (c === 'n' ? num : cell)).join(',') + '\\)', 'g');
    return [...body.matchAll(re)].map(m => m.slice(1).map((v, i) => (cols[i] === 'n' ? Number(v) : unq(v))));
  };
  return {
    migration,
    nfkd: rows('tag_nfkd_tmp', ['s', 's']),
    ccc: rows('tag_ccc_tmp', ['s', 'n']),
    comp: rows('tag_comp_tmp', ['s', 's', 's']),
    lower: rows('tag_lower_tmp', ['s', 's'])
  };
};
const everyChar = function* () {
  for (let cp = 0x20; cp <= 0x10ffff; cp++) {
    if ((cp >= 0xd800 && cp <= 0xdfff) || (cp >= 0x7f && cp <= 0x9f)) continue;
    yield String.fromCodePoint(cp);
  }
};

test('0016 backfill tables agree with this engine (NFKD, combining order, composition, lowercase)', () => {
  const { nfkd, ccc, comp, lower } = migrationTables();
  assert.ok(nfkd.length > 5000 && ccc.length > 900 && comp.length > 900 && lower.length > 1400, [nfkd.length, ccc.length, comp.length, lower.length].join(' '));
  const hangul = ch => ch >= '가' && ch <= '힣';
  const mismatch = (listed, expected) => {
    const have = new Map(listed), want = new Map(expected);
    let drift = 0;
    for (const [k, v] of want) if (have.get(k) !== v) drift++;
    for (const k of have.keys()) if (!want.has(k)) drift++;
    return drift;
  };
  const nfkdWant = [], lowerWant = [];
  for (const ch of everyChar()) {
    const d = ch.normalize('NFKD');
    if (d !== ch && !hangul(ch)) nfkdWant.push([ch, d]);
    const l = ch.toLowerCase();
    if (l !== ch) lowerWant.push([ch, l]);
  }
  assert.ok(mismatch(nfkd, nfkdWant) <= 40, 'nfkd table drift ' + mismatch(nfkd, nfkdWant));
  assert.ok(mismatch(lower, lowerWant) <= 40, 'lowercase table drift ' + mismatch(lower, lowerWant));
  let compDrift = 0;
  for (const [a, b, r] of comp) if ((a + b).normalize('NFC') !== r) compDrift++;
  assert.ok(compDrift <= 40, 'composition table drift ' + compDrift);
  // Combining classes are ranks: a mark of a lower rank is never moved behind a higher one, equal ranks keep their order.
  const byRank = new Map();
  for (const [ch, rank] of ccc) byRank.set(rank, [...(byRank.get(rank) || []), ch]);
  const ranks = [...byRank.keys()].sort((x, y) => x - y);
  assert.ok(ranks.length >= 50, 'ranks ' + ranks.length);
  let orderDrift = 0;
  ranks.forEach((rank, i) => {
    const mark = byRank.get(rank)[0], same = byRank.get(rank).at(-1);
    if ((mark + same).normalize('NFD') !== mark + same) orderDrift++;
    if (i === 0) return;
    const lowerMark = byRank.get(ranks[i - 1])[0];
    if ((lowerMark + mark).normalize('NFD') !== lowerMark + mark || (mark + lowerMark).normalize('NFD') !== lowerMark + mark) orderDrift++;
  });
  assert.ok(orderDrift <= 5, 'combining order drift ' + orderDrift);
});

// Characters whose Unicode properties have not changed in years, so the differential test below does not depend on
// the engine's Unicode version.
const STABLE = [
  ...'aeiouAEIOUnNcCszZ', ...'ǝơƯ', ...'ａＡﬁǅ①', '¨', '´', 'Å', 'Ω', 'ẛ', ' ', '　', '\u2028', '﻿', ' ', ' ', ' ',
  'İ', 'Σ', 'ς', 'É', 'é', 'ا', 'ٔ', 'ٕ', 'ש', 'ׁ', 'ׂ', 'ำ', 'ຳ', 'ཱ', 'ི', 'ཱི', '̈́', 'ͅ', 'ι',
  'ᄀ', 'ᅡ', 'ᆨ', 'ᇂ', '가', '각', '힣', 'ㄱ', 'ㅏ', '゙', '゚', 'か', 'は', 'ে', 'া', 'େ', 'ା',
  ...Array.from({ length: 0x70 }, (_, i) => String.fromCodePoint(0x300 + i)), '̖', '̣', '̴', 'ً', 'ุ', '่', '़', '्'
];

test('0016 backfill gives the name and key tagName and tagKey give, across character boundaries', () => {
  const { migration } = migrationTables();
  const dir = new URL('../migrations/', import.meta.url);
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of readdirSync(dir).filter(n => n.endsWith('.sql') && n < '0016_tags.sql').sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  db.exec("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES ('u','a@example.test','A')");
  const put = db.prepare('INSERT INTO sermons(id,workspace_id,title,tags_json) VALUES (?,?,?,?)');
  const makeWorkspace = db.prepare("INSERT INTO workspaces(id,name,owner_account_id) VALUES (?,'W','u')");
  // Targeted: canonical reordering across a compatibility decomposition (review finding F6), composition across
  // characters, Hangul jamo, and one string per character that changes under NFKC.
  const cases = [
    '¨̖', '¨̖̣', 'é', 'ệ', 'á̖̣', 'Å', 'Å', '각', '한', '각',
    '´̣', 'ﬁ́', 'ཱི', '่ำ', 'Ｇｒａｃｅ 　ＡＢＣ①', 'ΣΑΣ', 'İstanbul', 'x﻿y', '  \u2028  '
  ];
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let i = 0; i < 4000; i++) cases.push(Array.from({ length: 1 + rnd(7) }, () => STABLE[rnd(STABLE.length)]).join(''));
  db.exec('BEGIN');
  cases.forEach((text, i) => { makeWorkspace.run('w' + i); put.run('s' + i, 'w' + i, 'S', JSON.stringify([text])); });
  db.exec('COMMIT');
  db.exec(migration);
  const got = new Map(db.prepare('SELECT workspace_id, name, name_key FROM tags').all().map(r => [r.workspace_id, r]));
  let blank = 0;
  cases.forEach((text, i) => {
    const row = got.get('w' + i), label = [...text].map(c => 'U+' + c.codePointAt(0).toString(16)).join(' ');
    let name = null;
    try { name = tagName(text); } catch { /* blank */ }
    if (name === null) { blank++; assert.equal(row, undefined, label); return; }
    assert.ok(row, 'missing tag for ' + label);
    assert.equal(row.name, name, 'name of ' + label);
    assert.equal(row.name_key, tagKey(name), 'key of ' + label);
  });
  assert.ok(blank > 3, 'blank names are skipped');
  assert.equal(got.get('w0').name, '̖̈', 'U+00A8 U+0316 sorts its marks across the decomposition');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'tag_%_tmp' OR name LIKE 'legacy%'").get().n, 0, 'temporary tables are dropped');
  db.close();
});

test('0016 backfill keeps one tag for spellings that differ only by character order or composition', () => {
  const dir = new URL('../migrations/', import.meta.url);
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of readdirSync(dir).filter(n => n.endsWith('.sql') && n < '0016_tags.sql').sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  db.exec("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES ('u','a@example.test','A')");
  db.exec("INSERT INTO workspaces(id,name,owner_account_id) VALUES ('w','W','u')");
  db.prepare('INSERT INTO sermons(id,workspace_id,title,tags_json) VALUES (?,?,?,?)')
    .run('s1', 'w', 'S1', JSON.stringify(['¨̖', '̖̈', ' ̖̈', 'é', 'é', 'É', '가', '가']));
  db.exec(readFileSync(new URL('0016_tags.sql', dir), 'utf8'));
  assert.deepEqual(db.prepare('SELECT name, name_key FROM tags ORDER BY name_key').all().map(r => [r.name, r.name_key]),
    [['é', 'é'], ['̖̈', '̖̈'], ['가', '가']]);
  db.close();
});

test('0016 backfill collapses NFKC duplicates inside a workspace and keeps the first spelling', () => {
  const dir = new URL('../migrations/', import.meta.url);
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of readdirSync(dir).filter(n => n.endsWith('.sql') && n < '0016_tags.sql').sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  db.exec("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES ('u','a@example.test','A')");
  db.exec("INSERT INTO workspaces(id,name,owner_account_id) VALUES ('w','W','u')");
  const put = db.prepare('INSERT INTO sermons(id,workspace_id,title,tags_json) VALUES (?,?,?,?)');
  put.run('s1', 'w', 'S1', JSON.stringify(['①', '1', 'ＡＢＣ', 'abc', 'Éxodo', 'éxodo', 'a\u00a0\u3000b', 'A B']));
  put.run('s2', 'w', 'S2', JSON.stringify(['ABC', '１']));
  db.exec(readFileSync(new URL('0016_tags.sql', dir), 'utf8'));
  assert.deepEqual(db.prepare("SELECT name, name_key FROM tags ORDER BY name_key").all().map(r => [r.name, r.name_key]),
    [['1', '1'], ['a b', 'a b'], ['ABC', 'abc'], ['Éxodo', 'éxodo']]);
  assert.equal(db.prepare("SELECT tags_json FROM sermons WHERE id = 's1'").get().tags_json, '["1","ABC","Éxodo","a b"]');
  assert.equal(db.prepare("SELECT tags_json FROM sermons WHERE id = 's2'").get().tags_json, '["ABC","1"]');
  db.close();
});

test('a merge replaces an undecided suggestion on the survivor with the source tag', async () => {
  await withFixture(async f => {
    sermon(f.db, B, 'Duplicate');
    setText(f, 'Mercy. Compassion');
    assert.deepEqual((await refresh(f)).json.suggestions.map(s => s.name), ['Compassion', 'John', 'Mercy']);
    await add(f, 'editor', 'mercy', B);
    const res = await merge(f, B);
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.target.tags, ['Mercy']);
    assert.deepEqual(states(f.db, A).sort(), ['Compassion:suggested', 'John:suggested', 'Mercy:manual']);
    assert.equal(f.db.query("SELECT COUNT(*) n FROM tags WHERE name_key = 'mercy'")[0].n, 1);
    fkClean(f.db);
  });
});
