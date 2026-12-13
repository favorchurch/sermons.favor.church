import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import entry from '../src/index.ts';
import { applyGeneratedMetadata, detectReferences } from '../src/jobs/sermon-metadata.ts';
import { MAX_JOB_ATTEMPTS, processNote, queueNoteJob, runNoteJob, sweepNoteJobs } from '../src/jobs/note-jobs.ts';
import { noteJobs } from '../src/sources/note-jobs.ts';
import { DOCX_MIME } from '../src/sources/docx.ts';
import { noteTextKey } from '../src/sources/notes.ts';
import { searchSermonsByKeywords } from '../src/search/keywords.ts';

// ---- fixtures -------------------------------------------------------------------------------------------------

const PARAGRAPHS = [
  'Faithfulness is the thread of the whole story. God keeps covenant with his people even when the people forget.',
  'The covenant began with Abraham, and the covenant was renewed at Sinai. Covenant love does not give up.',
  'Hope grows where faithfulness is practiced. Hope is not a feeling, hope is a promise we hold in the dark.',
  'John 3:16 reminds us how far the love of God reaches. Romans 8:28 says all things work together. Romans 8:28 again.',
  'We pray Psalm 23. We remember the covenant. Pray with open hands and an honest heart.',
  'Faithfulness in small things prepares us for the great things. Faithfulness is learned slowly.'
];
const NOTE = PARAGRAPHS.join('\n');
const OTHER = Array.from({ length: 8 }, () => 'Harvest and gratitude fill the table. Gratitude opens the door to joy, harvest follows the sower.').join('\n');

function zip(entries) {
  const enc = new TextEncoder();
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const raw = enc.encode(data), body = deflateRawSync(raw), nameBytes = enc.encode(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(raw), 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body); centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}
const makeDocx = text => zip([
  { name: '[Content_Types].xml', data: '<Types/>' },
  { name: 'word/document.xml', data: '<?xml version="1.0"?><w:document xmlns:w="x"><w:body>' + text.split('\n').map(p => '<w:p><w:r><w:t>' + p + '</w:t></w:r></w:p>').join('') + '</w:body></w:document>' }
]);

function makePdf(text) {
  const stream = 'BT /F1 12 Tf 72 700 Td (' + text + ') Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'; });
  const xref = out.length;
  out += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new TextEncoder().encode(out);
}

class BucketMock {
  objects = new Map();
  async head(key) { return this.objects.has(key) ? { key } : null; }
  async get(key) {
    const bytes = this.objects.get(key);
    if (!bytes) return null;
    return { size: bytes.byteLength, body: new Blob([bytes]).stream(), text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.slice().buffer };
  }
  async put(key, value, options = {}) {
    if (options.onlyIf?.etagDoesNotMatch === '*' && this.objects.has(key)) return null;
    this.objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value));
    return { key };
  }
  async delete(key) { this.objects.delete(key); }
}

const GOOGLE_ON = { GOOGLE_DOCS_NOTES: 'true', GOOGLE_DRIVE_NOTES: 'true' };
let noteCounter = 0;
const noteId = () => 'a1000000-0000-4000-8000-' + String(++noteCounter).padStart(12, '0');
const SERMON = ids.sermon1;

async function withFixture(run, flags = {}) {
  const f = await fixture();
  f.bucket = new BucketMock();
  Object.assign(f.env, { PRIVATE_PDFS: f.bucket }, flags);
  const original = noteJobs.enqueue;
  noteJobs.enqueue = queueNoteJob;
  f.ref = id => ({ workspaceId: ids.w1, noteId: id });
  f.raw = async (method, path, actor, body, headers = {}) => {
    const response = await handleRequest(new Request(origin + path, {
      method, headers: { ...(actor ? { cookie: SESSION_COOKIE + '=' + f.tokens[actor] } : {}), ...(method === 'GET' ? {} : { origin }), ...headers }, body: method === 'GET' ? undefined : body
    }), f.env);
    return { status: response.status, json: await response.json().catch(() => null) };
  };
  /** Create a note through the real route, so the job is queued by the real hand-off. */
  f.upload = async (text, type = 'text/plain; charset=utf-8', event = ids.event1) => {
    const result = await f.raw('POST', '/api/workspaces/' + ids.w1 + '/events/' + event + '/notes', 'editor', text, { 'content-type': type });
    assert.equal(result.status, 201);
    return result.json.id;
  };
  /** Insert a note row (and its file) directly, for kinds and states the routes do not produce. */
  f.insert = async (kind, { id = noteId(), event = ids.event1, key = null, bytes = null, doc = null, extra = {} } = {}) => {
    if (bytes) f.bucket.objects.set(key, bytes);
    f.db.execute('INSERT INTO preaching_notes(id, workspace_id, event_id, kind, label, r2_object_key, google_document_id, source_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, ids.w1, event, kind, 'Note', key, doc, extra.version ?? null]);
    await queueNoteJob(f.env, { action: 'created', workspaceId: ids.w1, eventId: event, noteId: id, kind });
    return id;
  };
  f.sermon = (id = SERMON) => { const row = f.db.query('SELECT tags_json, scripture_passage FROM sermons WHERE id = ?', [id])[0];
    return { tags: JSON.parse(row.tags_json), refs: f.db.query('SELECT reference_text FROM sermon_scripture_refs WHERE sermon_id = ? ORDER BY position', [id]).map(r => r.reference_text), passage: row.scripture_passage }; };
  /** Names the note job left as suggestions (rule 25: they become tags only on + Add), in position order. */
  f.suggested = (id = SERMON) => f.db.query("SELECT t.name FROM sermon_tags st JOIN tags t ON t.id = st.tag_id WHERE st.sermon_id = ? AND st.status = 'suggested' ORDER BY st.position", [id]).map(r => r.name);
  f.job = id => ({ ...f.db.query('SELECT status, attempts, error_code FROM note_jobs WHERE note_id = ?', [id])[0] });
  f.keywords = id => f.db.query('SELECT keyword, score FROM note_keywords WHERE note_id = ? ORDER BY keyword', [id]);
  /** Move a failed job past its backoff, as the passing of minutes would. */
  f.age = () => f.db.execute("UPDATE note_jobs SET updated_at = datetime('now', '-1 hours') WHERE status = 'failed'");
  f.owner = (body, id = SERMON) => f.call('PATCH', f.w('/sermons/' + id), 'editor', body);
  try { await run(f); } finally { noteJobs.enqueue = original; f.db.close(); }
}

// ---- the job per kind -------------------------------------------------------------------------------------------

test('creating a note queues a job; the sweep extracts, stores text, keywords, tags and Scripture', async () => {
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    assert.deepEqual(f.job(id), { status: 'pending', attempts: 0, error_code: null });
    assert.deepEqual(f.sermon(), { tags: [], refs: ['John 3:16'], passage: 'John 3:16' }, 'nothing changes before the sweep');

    assert.deepEqual(await sweepNoteJobs(f.env), { done: 1, failed: 0, skipped: 0, gone: 0, busy: 0 });
    assert.deepEqual(f.job(id), { status: 'done', attempts: 1, error_code: null });
    assert.equal(f.db.query('SELECT char_count FROM preaching_notes WHERE id = ?', [id])[0].char_count, NOTE.length);
    assert.ok(f.keywords(id).some(k => k.keyword === 'covenant'));

    const sermon = f.sermon();
    assert.deepEqual(sermon.tags, [], 'generated tags are not applied (rule 25)');
    assert.ok(f.suggested().includes('covenant') && f.suggested().includes('faithfulness'), f.suggested().join());
    assert.deepEqual(sermon.refs, ['John 3:16', 'Romans 8:28', 'Psalms 23'], 'owner reference kept, others appended, most cited first');
    assert.equal(sermon.passage, 'John 3:16; Romans 8:28; Psalms 23', 'legacy display column follows');
    assert.deepEqual(f.db.query("SELECT kind, value, state FROM sermon_generated_metadata ORDER BY kind, value").map(r => r.kind + ':' + r.value + ':' + r.state).filter(s => s.startsWith('reference')),
      ['reference:John 3:16:applied', 'reference:Psalms 23:applied', 'reference:Romans 8:28:applied'], 'the owner\'s own reference is recorded too, so removing it sticks');
    assert.ok(f.auditActions().includes('sermon.generated_metadata'));
    assert.deepEqual(await sweepNoteJobs(f.env), { done: 0, failed: 0, skipped: 0, gone: 0, busy: 0 }, 'a finished job is not run again');
  });
});

test('pdf and docx notes are extracted from the stored file and the text is kept with the note', async () => {
  await withFixture(async f => {
    const pdf = await f.insert('pdf', { key: 'workspaces/' + ids.w1 + '/pdfs/p.pdf', bytes: makePdf('Covenant covenant covenant. Romans 8:28.') });
    const docx = await f.insert('docx', { key: 'workspaces/' + ids.w1 + '/docx/d.docx', bytes: makeDocx('Mercy mercy mercy and Hebrews 11:1\nPsalm 23') });
    await sweepNoteJobs(f.env);
    assert.equal(f.job(pdf).status, 'done');
    assert.equal(f.job(docx).status, 'done');
    assert.match(await (await f.bucket.get(noteTextKey(ids.w1, pdf))).text(), /Covenant covenant covenant/);
    assert.match(await (await f.bucket.get(noteTextKey(ids.w1, docx))).text(), /^Mercy mercy mercy and Hebrews 11:1\nPsalm 23$/);
    assert.ok(f.keywords(pdf).some(k => k.keyword === 'covenant'));
    assert.ok(f.keywords(docx).some(k => k.keyword === 'mercy'));
    assert.ok(f.sermon().refs.includes('Hebrews 11:1') && f.sermon().refs.includes('Romans 8:28'));
    assert.equal(f.db.query('SELECT char_count FROM preaching_notes WHERE id = ?', [docx])[0].char_count, 'Mercy mercy mercy and Hebrews 11:1\nPsalm 23'.length);
  });
});

test('a docx whose held text is gone is extracted again from the file', async () => {
  await withFixture(async f => {
    const id = await f.upload(makeDocx(NOTE), DOCX_MIME);
    assert.ok(f.bucket.objects.has(noteTextKey(ids.w1, id)));
    f.bucket.objects.delete(noteTextKey(ids.w1, id));
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).status, 'done');
    assert.equal(await (await f.bucket.get(noteTextKey(ids.w1, id))).text(), NOTE);
  });
});

test('Google notes are skipped unless switched on and a fetcher is wired, and run when both are', async () => {
  const doc = 'googleDoc0123456';
  await withFixture(async f => {
    const id = await f.insert('google_doc', { doc });
    await sweepNoteJobs(f.env, { googleText: async () => assert.fail('must not fetch when the feature is off') });
    assert.deepEqual(f.job(id), { status: 'skipped', attempts: 1, error_code: 'google_not_configured' });
  });
  await withFixture(async f => {
    const id = await f.insert('google_doc', { doc });
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).status, 'skipped', 'no fetcher wired');
  }, GOOGLE_ON);
  await withFixture(async f => {
    const seen = [];
    const id = await f.insert('google_doc', { doc });
    const drive = await f.insert('drive', { doc: 'driveFile012345' });
    await sweepNoteJobs(f.env, { googleText: async (documentId, kind) => { seen.push([documentId, kind]); return NOTE; } });
    assert.deepEqual(seen, [[doc, 'google_doc'], ['driveFile012345', 'drive']]);
    assert.equal(f.job(id).status, 'done');
    assert.equal(f.job(drive).status, 'done');
    assert.equal(await (await f.bucket.get(noteTextKey(ids.w1, id))).text(), NOTE);
    assert.ok(f.keywords(id).length > 0);
  }, GOOGLE_ON);
  await withFixture(async f => {
    const id = await f.insert('google_doc', { doc });
    await sweepNoteJobs(f.env, { googleText: async () => null });
    assert.deepEqual(f.job(id), { status: 'failed', attempts: 1, error_code: 'google_unavailable' }, 'an unreachable document is retried');
  }, { GOOGLE_DOCS_NOTES: 'true' });
  await withFixture(async f => {
    const id = await f.insert('drive', { doc: 'driveFile012345' });
    await sweepNoteJobs(f.env, { googleText: async () => NOTE });
    assert.equal(f.job(id).status, 'skipped', 'Docs switched on does not switch Drive on');
  }, { GOOGLE_DOCS_NOTES: 'true' });
});

// ---- failures and retries ---------------------------------------------------------------------------------------

test('failed jobs retry from the sweep up to the limit, then stay failed', async () => {
  await withFixture(async f => {
    const id = await f.insert('text');   // its text object is missing: a storage problem that may pass
    for (let attempt = 1; attempt <= MAX_JOB_ATTEMPTS; attempt++) {
      if (attempt > 1) {
        assert.deepEqual(await sweepNoteJobs(f.env), { done: 0, failed: 0, skipped: 0, gone: 0, busy: 0 }, 'a failed job waits out its backoff');
        assert.equal(f.job(id).attempts, attempt - 1);
        f.age();
      }
      assert.deepEqual(await sweepNoteJobs(f.env), { done: 0, failed: 1, skipped: 0, gone: 0, busy: 0 });
      assert.deepEqual(f.job(id), { status: 'failed', attempts: attempt, error_code: 'text_missing' });
    }
    f.age();
    assert.deepEqual(await sweepNoteJobs(f.env), { done: 0, failed: 0, skipped: 0, gone: 0, busy: 0 }, 'out of attempts');
    assert.equal(await runNoteJob(f.env, f.ref(id)), 'busy');
    assert.equal(f.job(id).attempts, MAX_JOB_ATTEMPTS);
  });
});

test('a failed job that recovers on retry becomes done', async () => {
  await withFixture(async f => {
    const id = await f.insert('text');
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).status, 'failed');
    f.bucket.objects.set(noteTextKey(ids.w1, id), new TextEncoder().encode(NOTE));
    f.age();
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.job(id), { status: 'done', attempts: 2, error_code: null });
    assert.ok(f.keywords(id).length > 0);
  });
});

test('a file that can never be read fails once and is not retried', async () => {
  await withFixture(async f => {
    const broken = await f.insert('pdf', { key: 'workspaces/' + ids.w1 + '/pdfs/b.pdf', bytes: new TextEncoder().encode('%PDF-1.4 not really a pdf') });
    const blank = await f.insert('pdf', { key: 'workspaces/' + ids.w1 + '/pdfs/c.pdf', bytes: makePdf('') });
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.job(broken), { status: 'failed', attempts: MAX_JOB_ATTEMPTS, error_code: 'unreadable' });
    assert.equal(f.job(blank).status, 'failed');
    assert.equal(f.job(blank).error_code, 'no_text');
    assert.deepEqual(await sweepNoteJobs(f.env), { done: 0, failed: 0, skipped: 0, gone: 0, busy: 0 });
    assert.equal(f.keywords(broken).length, 0);
    assert.equal(f.bucket.objects.has(noteTextKey(ids.w1, broken)), false, 'no text stored for a failed extraction');
  });
});

test('job rows hold codes only, never note text', async () => {
  await withFixture(async f => {
    await f.upload('The secretphrase belongs to this sermon only ' + NOTE);
    await sweepNoteJobs(f.env);
    assert.ok(!JSON.stringify(f.db.query('SELECT * FROM note_jobs')).includes('secretphrase'));
    assert.ok(!JSON.stringify(f.db.query('SELECT * FROM audit_events')).includes('secretphrase'));
  });
});

test('an unexpected error is recorded as a retryable failure', async () => {
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    f.bucket.get = async () => { throw new Error('bucket down: secretphrase'); };
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.job(id), { status: 'failed', attempts: 1, error_code: 'storage_error' });
    assert.ok(!JSON.stringify(f.db.query('SELECT * FROM note_jobs')).includes('secretphrase'));
  });
});

test('a skipped or deleted sermon, and a revoked source, derive nothing', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermon_versions SET indexing_state = 'revoked' WHERE id = ?", [ids.version1]);
    const revoked = await f.insert('text', { extra: { version: ids.version1 } });
    f.bucket.objects.set(noteTextKey(ids.w1, revoked), new TextEncoder().encode(NOTE));
    f.db.execute("INSERT INTO note_keywords(workspace_id, note_id, keyword, score) VALUES (?, ?, 'stale', 1)", [ids.w1, revoked]);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.job(revoked), { status: 'skipped', attempts: 1, error_code: 'revoked' });
    assert.equal(f.keywords(revoked).length, 0, 'existing keywords are cleared');
    assert.deepEqual(f.sermon(), { tags: [], refs: ['John 3:16'], passage: 'John 3:16' });
  });
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    f.db.execute('UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [SERMON]);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.job(id), { status: 'skipped', attempts: 1, error_code: 'sermon_deleted' });
    assert.equal(f.keywords(id).length, 0);
  });
});

test('a note deleted while its job runs leaves no text or keywords behind', async () => {
  await withFixture(async f => {
    const id = await f.insert('google_doc', { doc: 'googleDoc0123456' });
    const outcome = await runNoteJob(f.env, f.ref(id), { googleText: async () => { f.db.execute('DELETE FROM preaching_notes WHERE id = ?', [id]); return NOTE; } });
    assert.equal(outcome, 'gone');
    assert.equal(f.bucket.objects.size, 0);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_keywords')[0].n, 0);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_jobs')[0].n, 0, 'the job row went with the note');
  }, GOOGLE_ON);
});

test('deleting a note through the route removes its job, keywords and text', async () => {
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    const removed = await f.raw('DELETE', '/api/workspaces/' + ids.w1 + '/events/' + ids.event1 + '/notes/' + id, 'editor');
    assert.equal(removed.status, 200);
    for (const table of ['note_jobs', 'note_keywords']) assert.equal(f.db.query('SELECT COUNT(*) AS n FROM ' + table)[0].n, 0, table);
    assert.equal(f.bucket.objects.size, 0);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_jobs')[0].n, 0, 'a delete queues no job');
  });
});

// ---- claims and leases ------------------------------------------------------------------------------------------

test('two runs of one job never both process it', async () => {
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    const outcomes = await Promise.all([runNoteJob(f.env, f.ref(id)), runNoteJob(f.env, f.ref(id))]);
    assert.deepEqual(outcomes.sort(), ['busy', 'done']);
    assert.equal(f.job(id).attempts, 1);
  });
});

test('a run that died holds its lease until it expires, then the sweep takes it over', async () => {
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    f.db.execute("UPDATE note_jobs SET status = 'running', attempts = 1, lease_until = datetime('now', '+120 seconds') WHERE note_id = ?", [id]);
    assert.equal(await runNoteJob(f.env, f.ref(id)), 'busy');
    f.db.execute("UPDATE note_jobs SET lease_until = datetime('now', '-1 seconds') WHERE note_id = ?", [id]);
    assert.deepEqual(await sweepNoteJobs(f.env), { done: 1, failed: 0, skipped: 0, gone: 0, busy: 0 });
    assert.equal(f.job(id).attempts, 2);
  });
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    f.db.execute("UPDATE note_jobs SET status = 'running', attempts = ?, lease_until = datetime('now', '-1 seconds') WHERE note_id = ?", [MAX_JOB_ATTEMPTS, id]);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.job(id), { status: 'failed', attempts: MAX_JOB_ATTEMPTS, error_code: 'lease_expired' }, 'never left running forever');
  });
});

test('the sweep runs at most its batch, oldest first', async () => {
  await withFixture(async f => {
    const made = [];
    for (let i = 0; i < 4; i++) made.push(await f.upload('Harvest ' + i + ' ' + OTHER));
    assert.equal((await sweepNoteJobs(f.env, {}, 3)).done, 3);
    assert.deepEqual(made.map(id => f.job(id).status), ['done', 'done', 'done', 'pending']);
  });
});

// ---- idempotence ------------------------------------------------------------------------------------------------

const snapshot = f => JSON.stringify({
  sermon: f.sermon(), keywords: f.db.query('SELECT note_id, keyword, score FROM note_keywords ORDER BY note_id, keyword'),
  generated: f.db.query('SELECT kind, value, state FROM sermon_generated_metadata ORDER BY kind, value'),
  chars: f.db.query('SELECT id, char_count FROM preaching_notes ORDER BY id'),
  texts: [...f.bucket.objects.keys()].sort()
});

test('running the job twice stores the same result', async () => {
  await withFixture(async f => {
    const pdf = await f.insert('pdf', { key: 'workspaces/' + ids.w1 + '/pdfs/p.pdf', bytes: makePdf('Covenant covenant Romans 8:28 covenant faithfulness') });
    const text = await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    const first = snapshot(f);
    assert.ok(f.suggested().length > 0);
    // Queue them again (as a re-upload would) and run: same rows, same tags, no duplicate references.
    for (const id of [pdf, text]) await queueNoteJob(f.env, { action: 'created', workspaceId: ids.w1, eventId: ids.event1, noteId: id, kind: 'x' });
    await sweepNoteJobs(f.env);
    assert.equal(snapshot(f), first);
    for (const id of [pdf, text]) assert.equal((await processNote(f.env, f.ref(id))).status, 'done');
    assert.equal(snapshot(f), first);
    assert.equal(f.auditActions().filter(a => a === 'sermon.generated_metadata').length, 2, 'only the first run per note changed the sermon');
  });
});

test('queueing again resets a finished job to pending, and a delete queues nothing', async () => {
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    await noteJobs.enqueue(f.env, { action: 'deleted', workspaceId: ids.w1, eventId: ids.event1, noteId: id, kind: 'text' });
    assert.equal(f.job(id).status, 'done');
    await noteJobs.enqueue(f.env, { action: 'created', workspaceId: ids.w1, eventId: ids.event1, noteId: id, kind: 'text' });
    assert.deepEqual(f.job(id), { status: 'pending', attempts: 0, error_code: null });
    await noteJobs.enqueue(f.env, { action: 'created', workspaceId: ids.w1, eventId: ids.event1, noteId: 'a1000000-0000-4000-8000-00000000dead', kind: 'text' });
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_jobs')[0].n, 1, 'no job for a note that does not exist');
  });
});

// ---- owner edits are never overwritten --------------------------------------------------------------------------

test('a reference the owner removed is not added back, and owner references stay', async () => {
  await withFixture(async f => {
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon().refs, ['John 3:16', 'Romans 8:28', 'Psalms 23']);
    // The owner keeps one of their own, drops a generated reference and adds another.
    assert.equal((await f.owner({ scripture_references: ['John 3:16', 'Psalms 23', 'Genesis 1:1'] })).status, 200);
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon().refs, ['John 3:16', 'Psalms 23', 'Genesis 1:1'], 'Romans 8:28 was removed by the owner and stays removed');
    assert.equal(f.db.query("SELECT state FROM sermon_generated_metadata WHERE kind = 'reference' AND value = 'Romans 8:28'")[0].state, 'removed');
    assert.equal(f.sermon().passage, 'John 3:16; Psalms 23; Genesis 1:1', 'the owner-written display text is not rewritten');
  });
});

test('an owner who clears every reference keeps it that way', async () => {
  await withFixture(async f => {
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    await f.owner({ scripture_references: [] });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon().refs, []);
  });
});

test('a generated tag the owner dismissed is not suggested back; owner tags stay', async () => {
  await withFixture(async f => {
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.ok(f.suggested().includes('covenant'));
    assert.deepEqual(f.sermon().tags, []);
    // A person clicks Hide on the covenant suggestion, and types a tag of their own.
    f.db.execute("UPDATE sermon_tags SET status = 'hidden' WHERE sermon_id = ? AND tag_id = (SELECT id FROM tags WHERE name_key = 'covenant')", [SERMON]);
    assert.equal((await f.owner({ tags: ['Easter'] })).status, 200);
    await f.upload(NOTE + '\nCovenant covenant covenant.');
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon().tags, ['Easter'], 'owner tag kept, nothing generated added');
    assert.ok(!f.suggested().map(t => t.toLowerCase()).includes('covenant'), 'dismissed suggestion stays dismissed');
    assert.ok(tagRows(f).includes('covenant:hidden'));
  });
});

test('a tag the owner already has, in any letter case, is not duplicated', async () => {
  await withFixture(async f => {
    await f.owner({ tags: ['Covenant', 'Faithfulness'] });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    const tags = f.sermon().tags.map(t => t.toLowerCase());
    assert.equal(new Set(tags).size, tags.length);
    assert.deepEqual(f.sermon().tags.slice(0, 2), ['Covenant', 'Faithfulness']);
  });
});

test('references already covered by an owner reference are not added again', async () => {
  await withFixture(async f => {
    await f.owner({ scripture_references: ['Jn 3', 'Rom 8:25-30'] });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon().refs, ['Jn 3', 'Rom 8:25-30', 'Psalms 23'], 'John 3:16 is inside Jn 3, Romans 8:28 inside 8:25-30');
  });
});

test('the 20 tag and 20 reference limits of the sermon page hold', async () => {
  await withFixture(async f => {
    const tags = Array.from({ length: 20 }, (_, i) => 'tag' + i);
    const refs = Array.from({ length: 19 }, (_, i) => 'Psalm ' + (i + 100));
    await f.owner({ tags, scripture_references: refs });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon().tags, tags);
    assert.equal(f.sermon().refs.length, 20, 'room for exactly one more');
    assert.deepEqual(f.sermon().refs.slice(0, 19), refs);
  });
});

test('generated metadata lands only on the note\'s own sermon and workspace', async () => {
  await withFixture(async f => {
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon(ids.sermon2), { tags: [], refs: ['Psalm 23'], passage: 'Psalm 23' });
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_generated_metadata WHERE workspace_id = ?', [ids.w2])[0].n, 0);
  });
});

test('a short note adds Scripture and keywords but no tags', async () => {
  await withFixture(async f => {
    const id = await f.upload('Romans 8:28 and a little covenant covenant.');
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.sermon().tags, []);
    assert.ok(f.sermon().refs.includes('Romans 8:28'));
    assert.ok(f.keywords(id).some(k => k.keyword === 'covenant'));
  });
});

// ---- search and wiring ------------------------------------------------------------------------------------------

test('after the job, sermon search finds the sermon by a word that is only in its notes', async () => {
  await withFixture(async f => {
    await f.upload(NOTE + '\nSinai Sinai Sinai Sinai');
    const search = word => searchSermonsByKeywords(f.env.DB, ids.w1, word, { limit: 10 });
    assert.deepEqual(await search('sinai'), []);
    await sweepNoteJobs(f.env);
    assert.deepEqual((await search('sinai')).map(hit => hit.sermon_id), [SERMON]);
  });
});

test('the worker installs the real hand-off and runs the sweep on its cron trigger', async () => {
  assert.equal(noteJobs.enqueue, queueNoteJob);
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    const waiting = [];
    await entry.scheduled({}, f.env, { waitUntil: p => waiting.push(p) });
    await Promise.all(waiting);
    assert.equal(f.job(id).status, 'done');
  });
});

// ---- generated tags live in the tag model ------------------------------------------------------------------------

const tagRows = f => f.db.query("SELECT t.name, st.status FROM sermon_tags st JOIN tags t ON t.id = st.tag_id WHERE st.sermon_id = ? ORDER BY st.position", [SERMON]).map(r => r.name + ':' + r.status);

test('generated tags are suggested rows of the tag model; the sermon\'s tags and tags_json do not change', async () => {
  await withFixture(async f => {
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    const rows = tagRows(f);
    assert.ok(rows.includes('covenant:suggested') && rows.every(r => r.endsWith(':suggested')), rows.join());
    assert.deepEqual(f.sermon().tags, [], 'tags_json lists active tags only');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermon_generated_metadata WHERE kind = 'tag'")[0].n, 0, 'suggestions leave no applied marker');
    assert.deepEqual(await sweepNoteJobs(f.env), { done: 0, failed: 0, skipped: 0, gone: 0, busy: 0 });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(tagRows(f), rows, 'a second note with the same text changes nothing');
  });
});

test('a tag the owner removed or dismissed in the tag model is never generated back, even with no marker', async () => {
  await withFixture(async f => {
    for (const [name, status] of [['covenant', 'removed'], ['faithfulness', 'hidden']]) {
      f.db.execute('INSERT INTO tags(id, workspace_id, name, name_key) VALUES (?, ?, ?, ?)', ['t-' + name, ids.w1, name, name]);
      f.db.execute('INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position) VALUES (?, ?, ?, ?, 0)', [ids.w1, SERMON, 't-' + name, status]);
    }
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    const rows = tagRows(f);
    assert.ok(rows.includes('covenant:removed') && rows.includes('faithfulness:hidden'), rows.join());
    assert.ok(!f.sermon().tags.includes('covenant') && !f.sermon().tags.includes('faithfulness'));
    assert.deepEqual(f.sermon().tags, []);
    assert.ok(f.suggested().length > 0, 'other generated tags are still suggested');
  });
});

test('a stored suggestion the job generates stays a suggestion: only a person accepts it', async () => {
  await withFixture(async f => {
    f.db.execute("INSERT INTO tags(id, workspace_id, name, name_key) VALUES ('t-cov', ?, 'Covenant', 'covenant')", [ids.w1]);
    f.db.execute("INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position) VALUES (?, ?, 't-cov', 'suggested', 0)", [ids.w1, SERMON]);
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.ok(tagRows(f).includes('Covenant:suggested'), tagRows(f).join());
    assert.ok(!tagRows(f).some(r => r.endsWith(':accepted')), 'nothing accepted without + Add');
    assert.deepEqual(f.sermon().tags, []);
  });
});

test('generated suggestions never use up the 20 tag limit', async () => {
  await withFixture(async f => {
    await f.owner({ tags: Array.from({ length: 19 }, (_, i) => 'tag' + i) });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.equal(f.sermon().tags.length, 19, 'no generated tag is applied');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermon_tags WHERE sermon_id = ? AND status IN ('manual', 'accepted')", [SERMON])[0].n, 19);
    assert.ok(f.suggested().length > 0, 'they are offered as suggestions instead');
  });
});

test('the sermon page lists the job\'s suggestions, and + Add is what makes one a tag', async () => {
  await withFixture(async f => {
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    const stored = f.suggested();
    assert.ok(stored.length > 0);
    const list = await f.call('GET', f.w(`/sermons/${SERMON}/tags`), 'editor');
    assert.equal(list.status, 200);
    const offered = list.json.suggested;
    for (const name of stored) {
      const s = offered.find(x => x.name.toLowerCase() === name.toLowerCase());
      assert.ok(s && s.id, `${name} is offered with its tag id`);
    }
    assert.deepEqual(list.json.tags, [], 'nothing is a tag yet');
    const pick = offered.find(x => x.name === stored[0]);
    assert.equal((await f.call('POST', f.w(`/sermons/${SERMON}/tags/${pick.id}/accept`), 'editor')).status, 201);
    assert.deepEqual(f.sermon().tags, [stored[0]]);
    assert.ok(!f.suggested().includes(stored[0]));
  });
});

// ---- races, failures and recovery -------------------------------------------------------------------------------

const SERMON_B = 'c0000000-0000-4000-8000-0000000000b1';
const addSermonB = f => f.db.execute('INSERT INTO sermons(id, workspace_id, title) VALUES (?, ?, ?)', [SERMON_B, ids.w1, 'Sermon B']);
/** Run \`edit\` after applyGeneratedMetadata has read the sermon and before it writes: an owner edit that lands in between. */
const applyWithRace = async (f, edit, input) => {
  const real = f.db.batch.bind(f.db);
  f.db.batch = async statements => { f.db.batch = real; edit(); return real(statements); };
  return applyGeneratedMetadata(f.env.DB, { workspaceId: ids.w1, sermonId: SERMON, noteId: 'x', tags: [], references: [], ...input });
};
const ref = (book, chapter, verseStart = null, verseEnd = verseStart) => ({ book, chapter, verseStart, verseEnd, count: 1, first: 0 });

test('an owner edit between the read and the write is respected by the write itself', async () => {
  await withFixture(async f => {
    // A concurrent job records a removal for a tag and a reference this run was about to add.
    await applyWithRace(f, () => f.db.execute("INSERT INTO sermon_generated_metadata(workspace_id, sermon_id, kind, value, state) VALUES (?, ?, 'tag', 'hope', 'removed'), (?, ?, 'reference', 'Romans 8:28', 'removed')",
      [ids.w1, SERMON, ids.w1, SERMON]), { tags: ['hope'], references: [ref('Romans', 8, 28)] });
    assert.deepEqual(f.sermon(), { tags: [], refs: ['John 3:16'], passage: 'John 3:16' });
  });
  await withFixture(async f => {
    // The owner fills every tag and reference slot, and adds one of the candidates themselves.
    const tags = Array.from({ length: 19 }, (_, i) => 'tag' + i).concat('HOPE');
    const refs = Array.from({ length: 20 }, (_, i) => 'Psalms ' + (i + 100));
    await applyWithRace(f, () => {
      f.db.execute('DELETE FROM sermon_tags WHERE sermon_id = ?', [SERMON]);
      tags.forEach((name, i) => {
        f.db.execute('INSERT OR IGNORE INTO tags(id, workspace_id, name, name_key) VALUES (?, ?, ?, ?)', ['t' + i, ids.w1, name, name.toLowerCase()]);
        f.db.execute("INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position) SELECT ?, ?, id, 'manual', ? FROM tags WHERE workspace_id = ? AND name_key = ?",
          [ids.w1, SERMON, i, ids.w1, name.toLowerCase()]);
      });
      f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(tags), SERMON]);
      f.db.execute('DELETE FROM sermon_scripture_refs WHERE sermon_id = ?', [SERMON]);
      refs.forEach((text, i) => f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id, sermon_id, position, reference_text) VALUES (?, ?, ?, ?)', [ids.w1, SERMON, i, text]));
    }, { tags: ['hope', 'grace'], references: [ref('Romans', 8, 28)] });
    assert.deepEqual(f.sermon().tags, tags, 'no duplicate of HOPE and no tag over the limit of 20');
    assert.deepEqual(f.sermon().refs, refs);
  });
  await withFixture(async f => {
    await applyWithRace(f, () => f.db.execute('UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [SERMON]),
      { tags: ['hope'], references: [ref('Romans', 8, 28)] });
    assert.deepEqual(f.sermon(), { tags: [], refs: ['John 3:16'], passage: 'John 3:16' }, 'nothing written to a sermon deleted meanwhile');
  });
});

test('a tag the owner removes or dismisses between the read and the write is not generated back', async () => {
  for (const status of ['removed', 'hidden']) {
    await withFixture(async f => {
      await applyWithRace(f, () => {
        f.db.execute("INSERT INTO tags(id, workspace_id, name, name_key) VALUES ('t-hope', ?, 'hope', 'hope')", [ids.w1]);
        f.db.execute('INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position) VALUES (?, ?, ?, ?, 0)', [ids.w1, SERMON, 't-hope', status]);
      }, { tags: ['hope', 'grace'] });
      assert.deepEqual(f.sermon().tags, [], status);
      assert.deepEqual(tagRows(f).sort(), ['grace:suggested', 'hope:' + status]);
    });
  }
});

test('an old run that finishes after its job was taken over cannot overwrite the newer result', async () => {
  const doc = 'googleDoc0123456';
  await withFixture(async f => {
    const id = await f.insert('google_doc', { doc });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const slow = runNoteJob(f.env, f.ref(id), { googleText: async () => {
      const lease = f.db.query("SELECT lease_until > datetime('now', '+200 seconds') AS long, status FROM note_jobs")[0];
      assert.deepEqual({ ...lease }, { long: 1, status: 'running' }, 'the claim holds a lease of minutes');
      await gate;
      return null;
    } });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(await runNoteJob(f.env, f.ref(id), { googleText: async () => NOTE }), 'busy', 'a live lease is respected');
    f.db.execute("UPDATE note_jobs SET lease_until = datetime('now', '-1 seconds')");
    assert.equal(await runNoteJob(f.env, f.ref(id), { googleText: async () => NOTE }), 'done');
    release();
    assert.equal(await slow, 'busy', 'the old run lost its claim');
    assert.deepEqual(f.job(id), { status: 'done', attempts: 2, error_code: null });
  }, GOOGLE_ON);
});

test('a storage or database error inside the job is a retryable failure, and the sweep goes on', async () => {
  await withFixture(async f => {
    const first = await f.upload(NOTE), second = await f.upload(OTHER);
    const real = f.db.batch.bind(f.db);
    f.db.batch = async statements => { f.db.batch = real; throw new Error('d1 down: secretphrase'); };
    assert.deepEqual(await sweepNoteJobs(f.env), { done: 1, failed: 1, skipped: 0, gone: 0, busy: 0 });
    assert.deepEqual(f.job(first), { status: 'failed', attempts: 1, error_code: 'internal_error' });
    assert.equal(f.job(second).status, 'done', 'the next job still ran');
    f.age();
    await sweepNoteJobs(f.env);
    assert.equal(f.job(first).status, 'done', 'and the failed one recovers');
  });
  await withFixture(async f => {
    const id = await f.insert('google_doc', { doc: 'googleDoc0123456' });
    f.bucket.put = async () => { throw new Error('r2 down'); };
    await sweepNoteJobs(f.env, { googleText: async () => NOTE });
    assert.deepEqual(f.job(id), { status: 'failed', attempts: 1, error_code: 'internal_error' });
    assert.equal(f.keywords(id).length, 0);
  }, GOOGLE_ON);
  await withFixture(async f => {
    const first = await f.upload(NOTE), second = await f.upload(OTHER);
    const real = f.db.prepare.bind(f.db);
    let thrown = false;
    f.db.prepare = sql => {
      const statement = real(sql);
      if (thrown || !sql.startsWith('UPDATE note_jobs SET status = ?')) return statement;
      thrown = true;
      return { bind: () => ({ run: async () => { throw new Error('d1 down'); } }) };
    };
    const counts = await sweepNoteJobs(f.env);
    assert.deepEqual(counts, { done: 1, failed: 1, skipped: 0, gone: 0, busy: 0 }, 'one job could not record its result; the sweep did not stop');
    assert.equal(f.job(first).status, 'running', 'its lease runs out and the job is due again');
    assert.equal(f.job(second).status, 'done');
  });
});

test('a note whose hand-off failed is queued by the next sweep', async () => {
  await withFixture(async f => {
    noteJobs.enqueue = async () => { throw new Error('queue down'); };
    const id = await f.upload(NOTE);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_jobs')[0].n, 0);
    assert.equal((await sweepNoteJobs(f.env)).done, 1);
    assert.equal(f.job(id).status, 'done');
  });
});

test('a note skipped for a reason that has passed is picked up again', async () => {
  const doc = 'googleDoc0123456';
  await withFixture(async f => {
    const id = await f.insert('google_doc', { doc });
    await sweepNoteJobs(f.env, { googleText: async () => NOTE });
    assert.equal(f.job(id).status, 'skipped');
    Object.assign(f.env, GOOGLE_ON);
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).status, 'skipped', 'switching Google on is not enough without a fetcher');
    await sweepNoteJobs(f.env, { googleText: async () => NOTE });
    assert.equal(f.job(id).status, 'done');
  });
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    f.db.execute('UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [SERMON]);
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).error_code, 'sermon_deleted');
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).status, 'skipped', 'still deleted: nothing to do');
    f.db.execute('UPDATE sermons SET deleted_at = NULL WHERE id = ?', [SERMON]);
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).status, 'done', 'restored sermon: the note is processed');
  });
});

test('a note whose preaching moved to another sermon mid-run updates the sermon it is on now', async () => {
  await withFixture(async f => {
    addSermonB(f);
    const id = await f.insert('google_doc', { doc: 'googleDoc0123456' });
    await sweepNoteJobs(f.env, { googleText: async () => {
      f.db.execute('UPDATE preaching_events SET sermon_id = ?, version_id = NULL WHERE id = ?', [SERMON_B, ids.event1]);
      return NOTE;
    } });
    assert.equal(f.job(id).status, 'done');
    assert.deepEqual(f.sermon(SERMON), { tags: [], refs: ['John 3:16'], passage: 'John 3:16' }, 'the old sermon is untouched');
    assert.ok(f.suggested(SERMON_B).includes('covenant'));
    assert.ok(f.sermon(SERMON_B).refs.includes('Romans 8:28'));
  }, GOOGLE_ON);
});

test('what an owner removed after a merge is not added back through the merged-away sermon', async () => {
  for (const unmerged of [false, true]) {
    await withFixture(async f => {
      addSermonB(f);
      f.db.execute("INSERT INTO sermon_generated_metadata(workspace_id, sermon_id, kind, value) VALUES (?, ?, 'reference', 'Romans 8:28'), (?, ?, 'tag', 'covenant')", [ids.w1, SERMON_B, ids.w1, SERMON_B]);
      f.db.execute("INSERT INTO sermon_merges(id, workspace_id, source_sermon_id, target_sermon_id, plan_json, moved_version_count, moved_event_count, moved_reference_count, unmerged_at) VALUES ('m1', ?, ?, ?, '{}', 0, 0, 0, ?)",
        [ids.w1, SERMON_B, SERMON, unmerged ? '2026-01-01 00:00:00' : null]);
      await f.upload(NOTE);
      await sweepNoteJobs(f.env);
      const sermon = f.sermon();
      assert.equal(sermon.refs.includes('Romans 8:28'), unmerged, 'blocked while the merge stands');
      assert.equal(f.suggested().includes('covenant'), unmerged);
    });
  }
});

test('a version-linked note whose version is not revoked is processed', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermon_versions SET indexing_state = 'indexed' WHERE id = ?", [ids.version1]);
    const id = await f.insert('text', { extra: { version: ids.version1 } });
    f.bucket.objects.set(noteTextKey(ids.w1, id), new TextEncoder().encode(NOTE));
    await sweepNoteJobs(f.env);
    assert.equal(f.job(id).status, 'done');
    assert.ok(f.keywords(id).length > 0);
    assert.ok(f.suggested().length > 0);
  });
});

test('a tag the owner typed and later removed is not generated back either', async () => {
  await withFixture(async f => {
    await f.owner({ tags: ['Covenant', 'Faithfulness'] });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.deepEqual(f.db.query("SELECT value, state FROM sermon_generated_metadata WHERE kind = 'tag' AND value IN ('covenant', 'faithfulness') ORDER BY value").map(r => r.value + ':' + r.state),
      ['covenant:applied', 'faithfulness:applied'], 'owner tags matching the note are recorded');
    await f.owner({ tags: ['Faithfulness'] });
    await f.upload(NOTE);
    await sweepNoteJobs(f.env);
    assert.ok(!f.sermon().tags.map(t => t.toLowerCase()).includes('covenant'));
  });
});

test('Scripture detection ignores prose that only looks like a chapter', () => {
  const text = 'I read Mark 5 times and spent Job 2 weeks on it. Then Psalm 23. John 3:16 and Romans 8:28 matter. Genesis 1 is long. Hebrews 11 and Hebrews 11 again.';
  const found = detectReferences(text, 10).map(r => r.book + ' ' + r.chapter + (r.verseStart ? ':' + r.verseStart : ''));
  assert.deepEqual(found.sort(), ['Hebrews 11', 'John 3:16', 'Psalms 23', 'Romans 8:28']);
  assert.deepEqual(detectReferences('See John 3:16 and John 3:16, Romans 8:28.', 1).map(r => r.book), ['John'], 'most cited first, then limited');
});

test('the display text the owner wrote is left alone when nothing is added', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermons SET scripture_passage = 'Jn 3 (opening)' WHERE id = ?", [SERMON]);
    await f.upload('Short note about John 3:16 only.');
    await sweepNoteJobs(f.env);
    assert.equal(f.sermon().passage, 'Jn 3 (opening)');
    await f.upload('Short note about Romans 8:28 only.');
    await sweepNoteJobs(f.env);
    assert.equal(f.sermon().passage, 'John 3:16; Romans 8:28', 'adding a reference refreshes the joined display text');
  });
});

test('queueing a note again does not reset a job that is running', async () => {
  await withFixture(async f => {
    const id = await f.upload(NOTE);
    f.db.execute("UPDATE note_jobs SET status = 'running', attempts = 1, lease_until = datetime('now', '+120 seconds')");
    await queueNoteJob(f.env, { action: 'created', workspaceId: ids.w1, eventId: ids.event1, noteId: id, kind: 'text' });
    assert.deepEqual(f.job(id), { status: 'running', attempts: 1, error_code: null });
  });
});
