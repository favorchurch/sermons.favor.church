import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { DOCX_MIME, extractDocxText, wordXmlToText } from '../src/sources/docx.ts';
import { noteJobs } from '../src/sources/note-jobs.ts';
import { MAX_NOTES_PER_EVENT } from '../src/sources/notes.ts';

// ---- fixtures -------------------------------------------------------------------------------------------------

/** Minimal zip writer: [{name, data, method}] with method 8 (deflate) or 0 (stored). */
function zip(entries, { sizeOverride } = {}) {
  const enc = new TextEncoder();
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data, method = 8 } of entries) {
    const raw = typeof data === 'string' ? enc.encode(data) : data;
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const nameBytes = enc.encode(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(raw), 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(sizeOverride ?? raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body); centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const documentXml = body => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + W_NS + '><w:body>' + body + '</w:body></w:document>';
const para = (...runs) => '<w:p>' + runs.map(r => '<w:r>' + r + '</w:r>').join('') + '</w:p>';
const t = text => '<w:t xml:space="preserve">' + text + '</w:t>';

const SERMON_BODY = documentXml(
  para(t('Grace &amp; peace')) +
  para(t('John 3:16'), '<w:tab/>', t('For God so loved &lt;the world&gt; &#8212; &#x4F60;')) +
  para(t('line one'), '<w:br/>', t('line two')) +
  para('<w:delText>removed words</w:delText>') +
  '<w:p><w:r><mc:AlternateContent><mc:Choice><w:t>boxed</w:t></mc:Choice><mc:Fallback><w:t>boxed</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>' +
  para('<w:t/>') + para(t('')) + para(t('The end'))
);
const makeDocx = (body = SERMON_BODY, extra = []) => zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: body }, ...extra]);
const EXPECTED = 'Grace & peace\nJohn 3:16\tFor God so loved <the world> — 你\nline one\nline two\n\nboxed\n\nThe end'; // the deleted-text paragraph leaves one blank line; empty runs collapse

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
  puts = [];
  async head(key) { return this.objects.has(key) ? { key } : null; }
  async get(key) {
    const bytes = this.objects.get(key);
    if (!bytes) return null;
    return { size: bytes.byteLength, body: new Blob([bytes]).stream(), text: async () => new TextDecoder().decode(bytes) };
  }
  async put(key, value, options = {}) {
    if (options.onlyIf?.etagDoesNotMatch === '*' && this.objects.has(key)) return null;
    this.puts.push(key);
    this.objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value));
    return { key };
  }
  async delete(key) { this.objects.delete(key); }
}

const GOOGLE_ON = { GOOGLE_DOCS_NOTES: 'true', GOOGLE_DRIVE_NOTES: 'true' };
const DOC_ID = 'docId_0123456789';
const FILE_ID = 'driveFile_012345';

async function withFixture(run, flags = {}) {
  const f = await fixture();
  f.bucket = new BucketMock();
  Object.assign(f.env, { PRIVATE_PDFS: f.bucket }, flags);
  const base = (event = ids.event1) => '/api/workspaces/' + ids.w1 + '/events/' + event + '/notes';
  f.base = base;
  f.raw = async (method, path, actor, bytes, headers = {}) => {
    const response = await handleRequest(new Request(origin + path, {
      method, headers: { ...(actor ? { cookie: SESSION_COOKIE + '=' + f.tokens[actor] } : {}), ...(method === 'GET' ? {} : { origin }), ...headers },
      body: method === 'GET' ? undefined : bytes
    }), f.env);
    const body = new Uint8Array(await response.arrayBuffer());
    let json = null;
    try { json = JSON.parse(new TextDecoder().decode(body)); } catch { /* binary */ }
    return { status: response.status, headers: response.headers, body, json };
  };
  f.file = (actor, bytes, type, { event, label, key } = {}) => f.raw('POST', base(event) + (label ? '?label=' + encodeURIComponent(label) : ''), actor, bytes,
    { 'content-type': type, ...(key ? { 'idempotency-key': key } : {}) });
  f.pdf = (actor, text = 'Grace upon grace', opts) => f.file(actor, makePdf(text), 'application/pdf', opts);
  f.docx = (actor, bytes = makeDocx(), opts) => f.file(actor, bytes, DOCX_MIME, opts);
  f.text = (actor, text, opts) => f.file(actor, text, 'text/plain; charset=utf-8', opts);
  f.link = (actor, body, event, key) => f.call('POST', base(event), actor, body, key ? { 'idempotency-key': key } : undefined);
  f.rows = () => f.db.query('SELECT * FROM preaching_notes ORDER BY created_at, rowid');
  f.audits = () => f.auditActions().filter(a => a.startsWith('note.'));
  const calls = [];
  const original = noteJobs.enqueue;
  noteJobs.enqueue = async (_env, job) => { calls.push(job); };
  f.jobs = calls;
  try { await run(f); } finally { noteJobs.enqueue = original; f.db.close(); }
}

const NOTHING_STORED = f => {
  assert.equal(f.rows().length, 0);
  assert.equal(f.bucket.objects.size, 0);
  assert.deepEqual(f.audits(), []);
  assert.deepEqual(f.jobs, []);
};

// ---- docx extraction (unit) -------------------------------------------------------------------------------------

test('docx text is extracted from a zip fixture without a native dependency', async () => {
  const result = await extractDocxText(makeDocx());
  assert.equal(result.text, EXPECTED);
  const stored = await extractDocxText(makeDocx(SERMON_BODY, []).slice());
  assert.equal(stored.text, EXPECTED);
  const uncompressed = await extractDocxText(zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: SERMON_BODY, method: 0 }]));
  assert.equal(uncompressed.text, EXPECTED, 'stored (uncompressed) entries are read too');
});

test('docx extraction reports a reason instead of partial text', async () => {
  assert.deepEqual(await extractDocxText(new TextEncoder().encode('just text')), { failure: 'not_a_docx' });
  assert.deepEqual(await extractDocxText(makePdf('x')), { failure: 'not_a_docx' });
  assert.deepEqual(await extractDocxText(zip([{ name: 'hello.txt', data: 'hi' }])), { failure: 'not_a_docx' }, 'a zip with no Word body');
  assert.deepEqual(await extractDocxText(makeDocx(documentXml(para(t('   ')) + para('<w:tab/>')))), { failure: 'no_text' });
  assert.deepEqual(await extractDocxText(makeDocx(documentXml(para(t('x'.repeat(400_001)))))), { failure: 'text_too_large' });
  const good = makeDocx();
  assert.deepEqual(await extractDocxText(good.slice(0, good.length - 30)), { failure: 'unreadable' }, 'truncated zip has no directory');
  assert.deepEqual(await extractDocxText(zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: '<w:t>x</w:t>' }], { sizeOverride: 5 })),
    { failure: 'unreadable' }, 'declared size must match the real one');
  assert.deepEqual(await extractDocxText(zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: new Uint8Array([0xff, 0xfe, 0xfd]) }])),
    { failure: 'unreadable' }, 'body that is not UTF-8');
});

test('docx extraction refuses a zip that would expand past the cap', async () => {
  const big = new Uint8Array(40 * 1024 * 1024); // 40 MiB of zeros deflates to a few KB
  const bomb = zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: big }]);
  assert.ok(bomb.length < 100_000);
  assert.deepEqual(await extractDocxText(bomb), { failure: 'unreadable' });
});

test('wordXmlToText decodes entities and ignores self-closed text runs', () => {
  assert.equal(wordXmlToText('<w:p><w:t>a&amp;b</w:t><w:t xml:space="preserve"/><w:t>c&#0;&#xD800;&unknown;</w:t></w:p>'), 'a&bc&unknown;\n');
});

// ---- API --------------------------------------------------------------------------------------------------------

test('uploading appends: several notes per preaching, five kinds, newest last', async () => {
  await withFixture(async f => {
    const pdf = await f.pdf('editor', 'one', { label: 'Printed' });
    assert.equal(pdf.status, 201);
    assert.equal(pdf.json.kind, 'pdf'); assert.equal(pdf.json.label, 'Printed'); assert.equal(pdf.json.event_id, ids.event1);
    assert.equal((await f.pdf('editor', 'two')).status, 201, 'a second PDF is another note, not a replacement');
    const docx = await f.docx('admin', makeDocx(), { label: 'Manuscript.docx' });
    assert.equal(docx.status, 201); assert.equal(docx.json.char_count, EXPECTED.length);
    const text = await f.text('owner', 'Pasted\r\nnotes ', { label: 'Outline' });
    assert.equal(text.status, 201); assert.equal(text.json.kind, 'text'); assert.equal(text.json.char_count, 'Pasted\nnotes'.length);
    const doc = await f.link('editor', { kind: 'google_doc', url: 'https://docs.google.com/document/d/' + DOC_ID + '/edit?usp=sharing' });
    assert.equal(doc.status, 201); assert.equal(doc.json.google_document_id, DOC_ID); assert.equal(doc.json.source_url, 'https://docs.google.com/document/d/' + DOC_ID + '/edit');
    const drive = await f.link('editor', { kind: 'drive', google_document_id: FILE_ID, label: 'Picked' });
    assert.equal(drive.status, 201); assert.equal(drive.json.kind, 'drive');
    assert.deepEqual(f.rows().map(r => r.kind), ['pdf', 'pdf', 'docx', 'text', 'google_doc', 'drive']);
    const listed = await f.call('GET', f.base(), 'viewer');
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json.notes.map(n => n.kind), ['pdf', 'pdf', 'docx', 'text', 'google_doc', 'drive']);
    assert.deepEqual(listed.json.notes.map(n => n.has_file), [true, true, true, true, false, false]);
    assert.equal(f.audits().filter(a => a === 'note.create').length, 6);
    const sermon = await f.call('GET', f.w('/sermons/' + ids.sermon1), 'viewer');
    assert.equal(sermon.json.notes.length, 6, 'sermon detail lists the notes of its preachings');
    assert.ok(!/r2_object_key|workspaces\//.test(JSON.stringify([listed.json, sermon.json, pdf.json])), 'storage keys never leave the server');
  }, GOOGLE_ON);
});

test('every note write calls enqueueNoteJob, and a failing hand-off does not undo the note', async () => {
  await withFixture(async f => {
    const created = await f.text('editor', 'hello');
    assert.deepEqual(f.jobs, [{ action: 'created', workspaceId: ids.w1, eventId: ids.event1, noteId: created.json.id, kind: 'text' }]);
    assert.equal((await f.call('DELETE', f.base() + '/' + created.json.id, 'editor')).status, 200);
    assert.deepEqual(f.jobs[1], { action: 'deleted', workspaceId: ids.w1, eventId: ids.event1, noteId: created.json.id, kind: 'text' });
    assert.ok(!JSON.stringify(f.jobs).includes('hello'), 'jobs carry ids, never text');
    noteJobs.enqueue = async () => { throw new Error('queue down'); };
    assert.equal((await f.text('editor', 'again')).status, 201);
    assert.equal(f.rows().length, 1);
  });
});

test('a refused write never calls enqueueNoteJob', async () => {
  await withFixture(async f => {
    await f.text('viewer', 'x'); await f.pdf('editor', 'x', { event: ids.event2 });
    await f.link('editor', { kind: 'drive', google_document_id: FILE_ID });
    assert.deepEqual(f.jobs, []);
  });
});

test('no endpoint replaces or edits a note', async () => {
  await withFixture(async f => {
    const made = await f.text('editor', 'original', { label: 'Mine' });
    const path = f.base() + '/' + made.json.id;
    for (const method of ['PUT', 'PATCH', 'POST']) {
      const response = await f.raw(method, path, 'owner', '{"label":"changed"}', { 'content-type': 'application/json' });
      assert.ok([404, 405].includes(response.status), method + ' has no route');
    }
    assert.equal(f.rows()[0].label, 'Mine');
    const again = await f.text('editor', 'replacement', { label: 'Mine' });
    assert.equal(again.status, 201); assert.notEqual(again.json.id, made.json.id);
    assert.equal(f.rows().length, 2);
    const file = await f.raw('GET', path + '/file', 'viewer');
    assert.equal(new TextDecoder().decode(file.body), 'original', 'the first note is untouched');
  });
});

test('identical files become separate notes that share one stored object', async () => {
  await withFixture(async f => {
    const first = await f.pdf('editor', 'same'), second = await f.pdf('editor', 'same');
    assert.equal(first.status, 201); assert.equal(second.status, 201);
    assert.notEqual(first.json.id, second.json.id);
    assert.equal(f.rows().length, 2);
    assert.equal(f.bucket.puts.length, 1, 'one object for one content hash');
    assert.equal((await f.call('DELETE', f.base() + '/' + first.json.id, 'editor')).status, 200);
    const kept = await f.raw('GET', f.base() + '/' + second.json.id + '/file', 'viewer');
    assert.equal(kept.status, 200, 'deleting one note leaves the shared file for the other');
    assert.equal((await f.call('DELETE', f.base() + '/' + second.json.id, 'editor')).status, 200);
    assert.equal(f.bucket.objects.size, 0, 'the last note out removes the file');
  });
});

test('deleting a note keeps a file that a version still references', async () => {
  await withFixture(async f => {
    const made = await f.pdf('editor', 'legacy');
    const key = f.rows()[0].r2_object_key;
    f.db.execute('INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key) VALUES (?,?,?,?,?,?)',
      ['d2000000-0000-4000-8000-000000000001', ids.w1, ids.sermon1, 'Printed', 'pdf', key]);
    assert.equal((await f.call('DELETE', f.base() + '/' + made.json.id, 'editor')).status, 200);
    assert.ok(f.bucket.objects.has(key));
  });
});

test('delete is per note, removes held text and is limited to editors', async () => {
  await withFixture(async f => {
    const keep = await f.text('editor', 'keep me');
    const doomed = await f.docx('editor');
    const textKeys = () => [...f.bucket.objects.keys()].filter(k => k.includes('/note-text/'));
    assert.equal(textKeys().length, 2);
    const path = f.base() + '/' + doomed.json.id;
    assert.equal((await f.call('DELETE', path, 'viewer')).status, 403);
    assert.equal(f.rows().length, 2, 'a viewer deleted nothing');
    for (const actor of ['editor', 'admin', 'owner']) {
      const other = await f.text(actor, 'by ' + actor);
      assert.equal((await f.call('DELETE', f.base() + '/' + other.json.id, actor)).status, 200, actor + ' may delete');
    }
    assert.equal((await f.call('DELETE', path, 'editor')).json.deleted, true);
    assert.equal((await f.call('DELETE', path, 'editor')).status, 404, 'already gone');
    assert.deepEqual(f.rows().map(r => r.id), [keep.json.id]);
    assert.equal(textKeys().length, 1, 'the deleted note\'s text and file are gone, the other note\'s text stays');
    assert.equal([...f.bucket.objects.keys()].filter(k => k.includes('/docx/')).length, 0);
    assert.ok(f.audits().includes('note.delete'));
  });
});

test('workspace authorization matches the preaching routes: viewers read, editors write, non-members get 404', async () => {
  await withFixture(async f => {
    const made = await f.pdf('editor', 'secret notes');
    const id = made.json.id;
    // viewers read
    assert.equal((await f.call('GET', f.base(), 'viewer')).status, 200);
    assert.equal((await f.raw('GET', f.base() + '/' + id + '/file', 'viewer')).status, 200);
    // viewers cannot write
    assert.equal((await f.pdf('viewer')).status, 403);
    assert.equal((await f.text('viewer', 'x')).status, 403);
    assert.equal((await f.link('viewer', { kind: 'google_doc', google_document_id: DOC_ID })).status, 403);
    assert.equal((await f.call('DELETE', f.base() + '/' + id, 'viewer')).status, 403);
    // a signed-in user with no membership gets 404 everywhere and learns nothing
    const outsider = [
      await f.call('GET', f.base(), 'outsider'), await f.raw('GET', f.base() + '/' + id + '/file', 'outsider'),
      await f.pdf('outsider'), await f.text('outsider', 'x'), await f.call('DELETE', f.base() + '/' + id, 'outsider')
    ];
    for (const r of outsider) { assert.equal(r.status, 404); assert.ok(!new TextDecoder().decode(r.body ?? new Uint8Array()).includes('secret')); }
    assert.equal((await f.call('GET', f.base())).status, 401, 'no session');
    assert.equal(f.rows().length, 1);
  });
});

test('an event of another workspace is never reachable through this one', async () => {
  await withFixture(async f => {
    // w1 path with w2's event id, and w2 path as the w1 editor
    for (const [method, path, actor] of [['GET', f.base(ids.event2), 'editor'], ['GET', '/api/workspaces/' + ids.w2 + '/events/' + ids.event2 + '/notes', 'editor']]) {
      assert.equal((await f.call(method, path, actor)).status, 404);
    }
    assert.equal((await f.pdf('editor', 'x', { event: ids.event2 })).status, 404);
    assert.equal((await f.text('editor', 'x', { event: ids.event2 })).status, 404);
    assert.equal((await f.link('editor', { kind: 'drive', google_document_id: FILE_ID }, ids.event2)).status, 404);
    const own = await f.text('editor', 'mine');
    assert.equal((await f.call('DELETE', f.base(ids.event2) + '/' + own.json.id, 'editor')).status, 404, 'note id under the wrong event');
    assert.equal((await f.call('DELETE', '/api/workspaces/' + ids.w2 + '/events/' + ids.event2 + '/notes/' + own.json.id, 'owner2')).status, 404);
    assert.equal(f.rows().length, 1);
    assert.equal((await f.call('GET', f.base('not-a-uuid'), 'editor')).status, 404);
  });
});

test('Google notes are refused with 409 and nothing stored when the feature config is absent', async () => {
  await withFixture(async f => {
    for (const body of [
      { kind: 'google_doc', url: 'https://docs.google.com/document/d/' + DOC_ID + '/edit' },
      { kind: 'google_doc', google_document_id: DOC_ID },
      { kind: 'drive', google_document_id: FILE_ID, label: 'Picked' }
    ]) {
      const r = await f.link('editor', body);
      assert.equal(r.status, 409);
      assert.equal(r.json.error, 'google_notes_not_set_up');
      assert.equal(r.json.message, 'Google notes are not set up');
    }
    NOTHING_STORED(f);
    // other kinds keep working while Google is off
    assert.equal((await f.text('editor', 'still fine')).status, 201);
  });
});

test('each Google kind follows its own flag', async () => {
  await withFixture(async f => {
    assert.equal((await f.link('editor', { kind: 'google_doc', google_document_id: DOC_ID })).status, 201);
    assert.equal((await f.link('editor', { kind: 'drive', google_document_id: FILE_ID })).status, 409);
    assert.equal(f.rows().length, 1);
  }, { GOOGLE_DOCS_NOTES: 'true', GOOGLE_DRIVE_NOTES: 'false' });
  await withFixture(async f => {
    assert.equal((await f.link('editor', { kind: 'drive', google_document_id: FILE_ID })).status, 201);
    assert.equal((await f.link('editor', { kind: 'google_doc', google_document_id: DOC_ID })).status, 409);
    assert.equal(f.rows().length, 1);
  }, { GOOGLE_DRIVE_NOTES: 'true' });
});

test('Google note input is validated', async () => {
  await withFixture(async f => {
    const bad = [
      { kind: 'google_doc' }, { kind: 'google_doc', google_document_id: 'short' },
      { kind: 'google_doc', url: 'https://example.com/document/d/' + DOC_ID + '/edit' },
      { kind: 'google_doc', url: 'http://docs.google.com/document/d/' + DOC_ID + '/edit' },
      { kind: 'google_doc', url: 'https://docs.google.com/spreadsheets/d/' + DOC_ID + '/edit' },
      { kind: 'google_doc', url: 'https://docs.google.com/document/d/' + DOC_ID + '/edit', google_document_id: 'otherDoc_012345' },
      { kind: 'google_doc', google_document_id: DOC_ID, source_url: 'https://docs.google.com/x' },
      { kind: 'drive' }, { kind: 'drive', google_document_id: FILE_ID, source_url: 'https://evil.example/x' },
      { kind: 'drive', google_document_id: FILE_ID, source_url: 'http://drive.google.com/file/d/' + FILE_ID },
      { kind: 'drive', google_document_id: FILE_ID, url: 'https://drive.google.com/x' },
      { kind: 'pdf', google_document_id: FILE_ID }, { kind: 'text' }, {}, { kind: 'drive', google_document_id: FILE_ID, label: '   x'.repeat(100) },
      { kind: 'drive', google_document_id: FILE_ID, extra: 1 }
    ];
    for (const body of bad) assert.equal((await f.link('editor', body)).status, 400, JSON.stringify(body));
    NOTHING_STORED(f);
    const ok = await f.link('editor', { kind: 'drive', google_document_id: FILE_ID, source_url: 'https://drive.google.com/file/d/' + FILE_ID + '/view' });
    assert.equal(ok.status, 201); assert.equal(ok.json.label, 'Google Drive file');
  }, GOOGLE_ON);
});

test('PDF and docx uploads are validated by size, media type and content', async () => {
  await withFixture(async f => {
    assert.equal((await f.file('editor', makePdf('x'), 'image/png')).status, 415);
    assert.equal((await f.file('editor', makePdf('x'), 'application/octet-stream')).status, 415);
    assert.equal((await f.file('editor', new Uint8Array([1, 2, 3]), 'application/pdf')).json.error, 'not_a_pdf');
    assert.equal((await f.file('editor', makePdf('x'), DOCX_MIME)).json.error, 'not_a_docx', 'a PDF sent as a Word file');
    assert.equal((await f.file('editor', makeDocx(), 'application/pdf')).json.error, 'not_a_pdf', 'a Word file sent as a PDF');
    assert.equal((await f.file('editor', new Uint8Array(0), 'application/pdf')).status, 400);
    const bigPdf = new Uint8Array(10 * 1024 * 1024 + 1); bigPdf.set(new TextEncoder().encode('%PDF-1.4'));
    assert.equal((await f.file('editor', bigPdf, 'application/pdf')).status, 413);
    assert.equal((await f.file('editor', bigPdf, DOCX_MIME)).status, 413);
    assert.equal((await f.raw('POST', f.base(), 'editor', makePdf('x'), { 'content-type': 'application/pdf', 'content-length': '99999999' })).status, 413, 'declared size is checked up front');
    assert.equal((await f.docx('editor', zip([{ name: 'a.txt', data: 'x' }]))).status, 415);
    assert.equal((await f.docx('editor', makeDocx(documentXml(para(t(' '))))) ).status, 422);
    assert.equal((await f.docx('editor', makeDocx().slice(0, 100))).status, 422);
    assert.equal((await f.file('editor', 'x', 'text/html')).status, 415);
    assert.equal((await f.file('editor', 'x', '')).status, 415);
    NOTHING_STORED(f);
    assert.equal((await f.file('editor', makePdf('x'), 'Application/PDF; charset=binary')).status, 201, 'media type parameters and case are ignored');
  });
});

test('pasted text is validated and normalised', async () => {
  await withFixture(async f => {
    assert.equal((await f.text('editor', '   \n ')).status, 400);
    assert.equal((await f.file('editor', new Uint8Array([0xff, 0xfe]), 'text/plain')).status, 400, 'not UTF-8');
    assert.equal((await f.text('editor', 'x'.repeat(400_001))).status, 413);
    assert.equal((await f.text('editor', 'ok', { label: 'y'.repeat(121) })).status, 400);
    NOTHING_STORED(f);
    assert.equal((await f.text('editor', 'ok', { label: ' \n ' })).json.label, 'Pasted notes', 'a blank label falls back to the default');
    const stored = [...f.bucket.objects.entries()].find(([key]) => key.includes('/note-text/'));
    assert.equal(new TextDecoder().decode(stored[1]), 'ok');
    assert.ok(f.rows().every(r => r.r2_object_key === null));
  });
});

test('docx upload stores the file and its extracted text in private storage', async () => {
  await withFixture(async f => {
    const made = await f.docx('editor', makeDocx(), { label: 'Sunday.docx' });
    const row = f.rows()[0];
    assert.match(row.r2_object_key, new RegExp('^workspaces/' + ids.w1 + '/docx/[0-9a-f]{64}\\.docx$'));
    const text = f.bucket.objects.get('workspaces/' + ids.w1 + '/note-text/' + made.json.id + '.txt');
    assert.equal(new TextDecoder().decode(text), EXPECTED);
    const download = await f.raw('GET', f.base() + '/' + made.json.id + '/file', 'viewer');
    assert.equal(download.headers.get('content-type'), DOCX_MIME);
    assert.match(download.headers.get('content-disposition'), /^attachment;/);
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await f.raw('GET', f.base() + '/' + made.json.id + '/file', 'viewer')).body.length, makeDocx().length);
  });
});

test('a preaching holds at most 25 notes', async () => {
  await withFixture(async f => {
    for (let i = 0; i < MAX_NOTES_PER_EVENT; i++) assert.equal((await f.text('editor', 'n' + i)).status, 201);
    const refused = await f.text('editor', 'one too many');
    assert.equal(refused.status, 409); assert.equal(refused.json.error, 'too_many_notes');
    assert.equal((await f.pdf('editor', 'late')).status, 409);
    assert.equal((await f.link('editor', { kind: 'drive', google_document_id: FILE_ID })).status, 409);
    assert.equal(f.rows().length, MAX_NOTES_PER_EVENT);
    assert.equal(f.bucket.objects.size, MAX_NOTES_PER_EVENT, 'a refused upload leaves no object behind');
    const other = await f.text('editor', 'other event', { event: ids.event1 });
    assert.equal(other.status, 409);
  }, GOOGLE_ON);
});

test('the cap is enforced by the insert itself when the early check passes', async () => {
  await withFixture(async f => {
    for (let i = 0; i < MAX_NOTES_PER_EVENT - 1; i++) f.db.execute('INSERT INTO preaching_notes(id,workspace_id,event_id,kind,label) VALUES (?,?,?,?,?)', ['e' + String(i).padStart(7, '0') + '-0000-4000-8000-000000000000', ids.w1, ids.event1, 'text', 'x']);
    // Two requests race past the early count; only one may insert.
    const results = await Promise.all([f.pdf('editor', 'race one'), f.pdf('editor', 'race two')]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal(f.rows().length, MAX_NOTES_PER_EVENT);
    assert.equal([...f.bucket.objects.keys()].filter(k => k.includes('/pdfs/')).length, 1, 'the loser\'s file is cleaned up');
    assert.equal(f.audits().length, 1);
  });
});

test('copied preaching PDFs download like their version and stop at revoke', async () => {
  await withFixture(async f => {
    const key = 'workspaces/' + ids.w1 + '/pdfs/' + 'a'.repeat(64) + '.pdf';
    await f.bucket.put(key, makePdf('legacy'));
    f.db.execute('INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key) VALUES (?,?,?,?,?,?)', ['d2000000-0000-4000-8000-000000000001', ids.w1, ids.sermon1, 'Printed', 'pdf', key]);
    f.db.execute(`INSERT INTO preaching_notes(id,workspace_id,event_id,kind,label,r2_object_key,content_type,source_version_id)
      VALUES ('e0000000-0000-4000-8000-0000000000aa',?,?,'pdf','Printed',?,'application/pdf','d2000000-0000-4000-8000-000000000001')`, [ids.w1, ids.event1, key]);
    const path = f.base() + '/e0000000-0000-4000-8000-0000000000aa/file';
    assert.equal((await f.raw('GET', path, 'viewer')).status, 200);
    f.db.execute("UPDATE sermon_versions SET indexing_state='revoked' WHERE id='d2000000-0000-4000-8000-000000000001'");
    assert.equal((await f.raw('GET', path, 'viewer')).status, 410);
  });
});

test('notes belong to their preaching: a sermon merge keeps them, deleting the preaching deletes them', async () => {
  await withFixture(async f => {
    const second = 'c0000000-0000-4000-8000-0000000000a2';
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [second, ids.w1, 'Duplicate']);
    const made = await f.text('editor', 'travels');
    const merged = await f.call('POST', f.w('/sermons/' + ids.sermon1 + '/merge'), 'editor', { target_sermon_id: second });
    assert.equal(merged.status, 200);
    const detail = await f.call('GET', f.w('/sermons/' + second), 'viewer');
    assert.deepEqual(detail.json.notes.map(n => n.id), [made.json.id], 'the surviving sermon lists the moved preaching\'s note');
    assert.equal((await f.call('GET', f.base(), 'viewer')).json.notes.length, 1);
    f.db.execute('DELETE FROM preaching_events WHERE id=?', [ids.event1]);
    assert.equal(f.rows().length, 0, 'deleting the preaching deletes its notes');
  });
});

test('notes list oldest first even when created in the same second', async () => {
  await withFixture(async f => {
    for (const id of ['f0000000', 'e0000000', 'd0000000']) {
      f.db.execute("INSERT INTO preaching_notes(id,workspace_id,event_id,kind,label,created_at) VALUES (?,?,?,'text',?,'2026-01-01 00:00:00')", [id + '-0000-4000-8000-000000000000', ids.w1, ids.event1, id]);
    }
    assert.deepEqual((await f.call('GET', f.base(), 'viewer')).json.notes.map(n => n.label), ['f0000000', 'e0000000', 'd0000000']);
    assert.deepEqual((await f.call('GET', f.w('/sermons/' + ids.sermon1), 'viewer')).json.notes.map(n => n.label), ['f0000000', 'e0000000', 'd0000000']);
  });
});

test('a storage error while cleaning up after a delete does not fail the delete', async () => {
  await withFixture(async f => {
    const made = await f.text('editor', 'x');
    f.bucket.delete = async () => { throw new Error('r2 down'); };
    const response = await f.call('DELETE', f.base() + '/' + made.json.id, 'editor');
    assert.equal(response.status, 200); assert.equal(response.json.files_removed, false);
    assert.equal(f.rows().length, 0);
    assert.equal(f.jobs.at(-1).action, 'deleted');
  });
});

// ---- retry safety (Idempotency-Key) ---------------------------------------------------------------------------

const KEY = 'pending-note-0001';
const sends = {
  pdf: (f, key, extra) => f.pdf('editor', 'same pdf', { key, ...extra }),
  docx: (f, key, extra) => f.docx('editor', makeDocx(), { key, ...extra }),
  text: (f, key, extra) => f.text('editor', 'same text', { key, ...extra }),
  google_doc: (f, key) => f.link('editor', { kind: 'google_doc', google_document_id: DOC_ID }, undefined, key),
  drive: (f, key) => f.link('editor', { kind: 'drive', google_document_id: FILE_ID }, undefined, key)
};

for (const [kind, send] of Object.entries(sends)) {
  test('a retried ' + kind + ' note returns the original result and adds nothing', async () => {
    await withFixture(async f => {
      const first = await send(f, KEY);
      assert.equal(first.status, 201);
      assert.equal(first.headers.get('idempotent-replayed'), null);
      const writes = { puts: f.bucket.puts.length, objects: f.bucket.objects.size, audits: f.auditActions().length, jobs: f.jobs.length };
      for (let attempt = 0; attempt < 2; attempt++) {
        const again = await send(f, KEY);
        assert.equal(again.status, 201);
        assert.equal(again.headers.get('idempotent-replayed'), 'true');
        assert.deepEqual(again.json, first.json, 'the original note, byte for byte');
      }
      assert.equal(f.rows().length, 1);
      assert.deepEqual({ puts: f.bucket.puts.length, objects: f.bucket.objects.size, audits: f.auditActions().length, jobs: f.jobs.length }, writes, 'a replay writes, audits and enqueues nothing');
      assert.ok(!JSON.stringify(first.json).includes(KEY), 'the key is not echoed in the note');
    }, GOOGLE_ON);
  });
}

test('a key reused for a different note is refused and adds nothing', async () => {
  await withFixture(async f => {
    assert.equal((await f.text('editor', 'first', { key: KEY, label: 'One' })).status, 201);
    const writes = { puts: f.bucket.puts.length, audits: f.auditActions().length, jobs: f.jobs.length };
    for (const other of [
      f.text('editor', 'different text', { key: KEY, label: 'One' }), f.text('editor', 'first', { key: KEY, label: 'Two' }),
      f.pdf('editor', 'a pdf', { key: KEY, label: 'One' }), f.link('editor', { kind: 'drive', google_document_id: FILE_ID, label: 'One' }, undefined, KEY)
    ]) {
      const response = await other;
      assert.equal(response.status, 409); assert.equal(response.json.error, 'idempotency_key_reused');
    }
    assert.equal(f.rows().length, 1);
    assert.deepEqual({ puts: f.bucket.puts.length, audits: f.auditActions().length, jobs: f.jobs.length }, writes);
  }, GOOGLE_ON);
});

test('two requests with one key at the same moment add one note and both answer with it', async () => {
  await withFixture(async f => {
    for (const send of [sends.text, sends.pdf]) {
      const key = 'race-' + send.name + '-key-1';
      const [a, b] = await Promise.all([send(f, key), send(f, key)]);
      assert.deepEqual([a.status, b.status], [201, 201]);
      assert.equal(a.json.id, b.json.id);
    }
    assert.equal(f.rows().length, 2, 'one row per key');
    assert.equal(f.auditActions().filter(a => a === 'note.create').length, 2);
    const pdf = f.rows().find(r => r.kind === 'pdf');
    assert.ok(f.bucket.objects.has(pdf.r2_object_key), 'the losing request does not remove the winner\'s file');
    assert.equal((await f.raw('GET', f.base() + '/' + pdf.id + '/file', 'viewer')).status, 200);
  });
});

test('keys are per preaching, per note and end with the note', async () => {
  await withFixture(async f => {
    const otherEvent = 'f0000000-0000-4000-8000-0000000000a9';
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,date_precision) VALUES (?,?,?,?)', [otherEvent, ids.w1, ids.sermon1, 'unknown']);
    const a = await f.text('editor', 'same', { key: KEY });
    const b = await f.text('editor', 'same', { key: KEY, event: otherEvent });
    assert.notEqual(a.json.id, b.json.id, 'the same key on another preaching is another note');
    const c = await f.text('editor', 'same', { key: 'pending-note-0002' });
    assert.notEqual(a.json.id, c.json.id, 'a new key is a new note, even with identical content');
    assert.equal((await f.call('DELETE', f.base() + '/' + a.json.id, 'editor')).status, 200);
    const again = await f.text('editor', 'same', { key: KEY });
    assert.equal(again.status, 201); assert.equal(again.headers.get('idempotent-replayed'), null);
    assert.notEqual(again.json.id, a.json.id, 'after an explicit delete the key is free again');
    assert.equal(f.rows().length, 3);
  });
});

test('a retry still gets the original note when the preaching is full, a new note does not', async () => {
  await withFixture(async f => {
    for (let i = 0; i < MAX_NOTES_PER_EVENT - 1; i++) assert.equal((await f.text('editor', 'n' + i)).status, 201);
    const last = await f.text('editor', 'last one', { key: KEY });
    assert.equal(last.status, 201);
    const again = await f.text('editor', 'last one', { key: KEY });
    assert.equal(again.status, 201); assert.equal(again.json.id, last.json.id);
    assert.equal((await f.text('editor', 'last one', { key: 'pending-note-0002' })).status, 409);
    assert.equal(f.rows().length, MAX_NOTES_PER_EVENT);
  });
});

test('a malformed Idempotency-Key is rejected before anything is stored', async () => {
  await withFixture(async f => {
    for (const key of ['short', 'has space in it', 'a'.repeat(129), 'semi;colon-key', 'ünïcode-key-0001']) {
      const response = await f.raw('POST', f.base(), 'editor', 'x', { 'content-type': 'text/plain', 'idempotency-key': key });
      assert.equal(response.status, 400, key);
    }
    NOTHING_STORED(f);
  });
});

test('replays and conflicts follow the same authorization as a first write', async () => {
  await withFixture(async f => {
    assert.equal((await f.text('editor', 'mine', { key: KEY })).status, 201);
    assert.equal((await f.text('viewer', 'mine', { key: KEY })).status, 403);
    assert.equal((await f.text('outsider', 'mine', { key: KEY })).status, 404);
    assert.equal((await f.text('editor', 'mine', { key: KEY, event: ids.event2 })).status, 404);
  });
});
