import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { retryExtraction, uploadPdf } from '../src/sources/api.ts';

const version = 'd2000000-0000-4000-8000-000000000001';
const key = `workspaces/${ids.w1}/pdfs/test.pdf`;
const held = `workspaces/${ids.w1}/extracted/${version}.txt`;
const secret = 'Private sermon text';
const bytes = new TextEncoder().encode('%PDF-secret bytes');

class Bucket {
  objects = new Map([[key, bytes]]);
  async head(k) { return this.objects.has(k) ? {} : null; }
  async get(k) {
    const data = this.objects.get(k);
    if (!data) return null;
    return { arrayBuffer: async () => data.slice().buffer };
  }
  async put(k, value) { this.objects.set(k, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value)); }
  async delete(k) { this.objects.delete(k); }
}

async function setup() {
  const f = await fixture();
  f.env.PRIVATE_PDFS = new Bucket();
  f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state) VALUES(?,?,?,?,?,?,?)`,
    [version, ids.w1, ids.sermon1, 'Retry', 'pdf', key, 'failed']);
  const path = f.w(`/sermons/${ids.sermon1}/versions/${version}/retry-extraction`);
  const ctx = { env: f.env, request: new Request(origin + path, { method: 'POST' }), url: new URL(origin + path), workspaceId: ids.w1,
    actorId: ids.editor, role: 'editor', params: { sermonId: ids.sermon1, versionId: version } };
  const state = () => f.db.query('SELECT indexing_state FROM sermon_versions WHERE id=?', [version])[0].indexing_state;
  const audit = () => f.db.query('SELECT action,details_json FROM audit_events');
  return { ...f, ctx, path, state, audit };
}
const stub = async () => ({ text: secret });
const response = async p => { const r = await p; return { status: r.status, json: await r.json() }; };

test('failed extraction retries to awaiting consent without exposing content', async () => {
  const f = await setup();
  try {
    const result = await response(retryExtraction(f.ctx, stub));
    assert.deepEqual(result, { status: 200, json: { version_id: version, state: 'awaiting_consent', failure_reason: null } });
    assert.equal(f.state(), 'awaiting_consent');
    assert.equal(new TextDecoder().decode(f.env.PRIVATE_PDFS.objects.get(held)), secret);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_texts')[0].n, 0);
    assert.equal(f.audit().filter(x => x.action === 'version.pdf_retry').length, 1);
    assert.doesNotMatch(JSON.stringify([result, f.audit()]), /Private sermon text|PDF-secret bytes/);
  } finally { f.db.close(); }
});

test('failed retry records the reason and remains retryable', async () => {
  const f = await setup();
  try {
    const result = await response(retryExtraction(f.ctx, async () => ({ failure: 'no_text' })));
    assert.deepEqual(result.json, { version_id: version, state: 'failed', failure_reason: 'no_text' });
    assert.equal(f.state(), 'failed');
    assert.equal(f.env.PRIVATE_PDFS.objects.has(held), false);
    assert.equal(JSON.parse(f.audit().find(x => x.action === 'version.pdf_extract_failed').details_json).reason, 'no_text');
    assert.equal(f.audit().filter(x => x.action === 'version.pdf_retry').length, 1);
  } finally { f.db.close(); }
});

test('concurrent retries extract once', async () => {
  const f = await setup();
  try {
    let unblock;
    const gate = new Promise(resolve => { unblock = resolve; });
    let started;
    const entered = new Promise(resolve => { started = resolve; });
    let count = 0;
    const extract = async () => { count++; started(); await gate; return { text: secret }; };
    const first = retryExtraction(f.ctx, extract);
    await entered;
    const second = await f.call('POST', f.path, 'editor', {});
    assert.equal(second.status, 409);
    unblock();
    assert.equal((await response(first)).json.state, 'awaiting_consent');
    assert.equal(count, 1);
    assert.equal(f.audit().filter(x => x.action === 'version.pdf_retry').length, 2);
  } finally { f.db.close(); }
});

test('retry cannot race an upload that is extracting', async () => {
  const f = await setup();
  try {
    f.db.execute("UPDATE sermon_versions SET indexing_state='not_indexed', r2_object_key=NULL WHERE id=?", [version]);
    let unblock;
    const gate = new Promise(resolve => { unblock = resolve; });
    let started;
    const entered = new Promise(resolve => { started = resolve; });
    const upload = uploadPdf({ ...f.ctx, request: new Request(origin + f.path, {
      method: 'POST', headers: { 'content-type': 'application/pdf' }, body: bytes
    }) }, async () => { started(); await gate; return { text: secret }; });
    await entered;
    const retry = await f.call('POST', f.path, 'editor', {});
    assert.equal(retry.status, 409);
    assert.equal(f.state(), 'queued');
    unblock();
    assert.equal((await response(upload)).json.indexing_state, 'awaiting_consent');
    assert.equal(new TextDecoder().decode(f.env.PRIVATE_PDFS.objects.get(held)), secret);
  } finally { f.db.close(); }
});

test('a revoke during extraction does not leave held text', async () => {
  const f = await setup();
  try {
    let unblock;
    const gate = new Promise(resolve => { unblock = resolve; });
    let started;
    const entered = new Promise(resolve => { started = resolve; });
    const pending = retryExtraction(f.ctx, async () => { started(); await gate; return { text: secret }; });
    await entered;
    const revoke = await f.call('POST', f.w(`/sermons/${ids.sermon1}/versions/${version}/revoke`), 'owner', {});
    assert.equal(revoke.status, 200);
    unblock();
    await assert.rejects(pending, error => error.code === 'state_changed');
    assert.equal(f.state(), 'revoked');
    assert.equal(f.env.PRIVATE_PDFS.objects.has(held), false);
  } finally { f.db.close(); }
});

test('route rejects non-retryable states, viewers, foreign versions and deleted sermons', async () => {
  const f = await setup();
  try {
    for (const state of ['indexed', 'awaiting_consent']) {
      f.db.execute('UPDATE sermon_versions SET indexing_state=? WHERE id=?', [state, version]);
      assert.equal((await f.call('POST', f.path, 'editor', {})).status, 409);
    }
    assert.equal((await f.call('POST', f.path, 'viewer', {})).status, 403);
    const foreign = f.w(`/sermons/${ids.sermon2}/versions/${ids.version2}/retry-extraction`);
    assert.equal((await f.call('POST', foreign, 'editor', {})).status, 404);
    f.db.execute('UPDATE sermons SET deleted_at=CURRENT_TIMESTAMP WHERE id=?', [ids.sermon1]);
    assert.equal((await f.call('POST', f.path, 'editor', {})).status, 404);
    assert.equal(f.audit().filter(x => x.action === 'version.pdf_retry').length, 2);
  } finally { f.db.close(); }
});

test('interrupted extraction requires a stored PDF and no held text', async () => {
  const f = await setup();
  try {
    f.db.execute("UPDATE sermon_versions SET indexing_state='not_indexed' WHERE id=?", [version]);
    f.env.PRIVATE_PDFS.objects.delete(key);
    const missing = await f.call('POST', f.path, 'editor', {});
    assert.equal(missing.status, 409);
    assert.equal(missing.json.error, 'pdf_missing');
    f.env.PRIVATE_PDFS.objects.set(key, bytes);
    await f.env.PRIVATE_PDFS.put(held, secret);
    assert.equal((await f.call('POST', f.path, 'editor', {})).status, 409);
    await f.env.PRIVATE_PDFS.delete(held);
    assert.equal((await response(retryExtraction(f.ctx, stub))).json.state, 'awaiting_consent');
  } finally { f.db.close(); }
});
