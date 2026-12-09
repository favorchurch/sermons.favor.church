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
  const heldObjects = () => [...f.env.PRIVATE_PDFS.objects].filter(([k]) => k === held || k.startsWith(held + '.'));
  const heldText = () => {
    const stamp = f.db.query('SELECT updated_at FROM sermon_versions WHERE id=?', [version])[0].updated_at;
    const data = f.env.PRIVATE_PDFS.objects.get(`${held}.${stamp}`) ?? f.env.PRIVATE_PDFS.objects.get(held);
    return data ? new TextDecoder().decode(data) : null;
  };
  return { ...f, ctx, path, state, audit, heldObjects, heldText };
}
const stub = async () => ({ text: secret });
const response = async p => { const r = await p; return { status: r.status, json: await r.json() }; };

test('failed extraction retries to awaiting consent without exposing content', async () => {
  const f = await setup();
  try {
    const result = await response(retryExtraction(f.ctx, stub));
    assert.deepEqual(result, { status: 200, json: { version_id: version, state: 'awaiting_consent', failure_reason: null } });
    assert.equal(f.state(), 'awaiting_consent');
    assert.equal(f.heldText(), secret);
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
    assert.equal(f.heldObjects().length, 0);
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
    assert.equal(f.heldText(), secret);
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
    assert.equal(f.heldObjects().length, 0);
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

test('two simultaneous failed-version claims permit only one extractor', async () => {
  const f = await setup();
  try {
    const get = f.env.PRIVATE_PDFS.get.bind(f.env.PRIVATE_PDFS);
    let arrivals = 0, release;
    const gate = new Promise(resolve => { release = resolve; });
    f.env.PRIVATE_PDFS.get = async k => {
      const object = await get(k);
      if (++arrivals === 2) release();
      await gate;
      return object;
    };
    let extracts = 0;
    const extract = async () => { extracts++; return { text: secret }; };
    const results = await Promise.allSettled([retryExtraction(f.ctx, extract), retryExtraction(f.ctx, extract)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const rejected = results.find(r => r.status === 'rejected');
    assert.equal(rejected.reason.code, 'state_changed');
    assert.equal(extracts, 1);
    assert.equal(f.state(), 'awaiting_consent');
  } finally { f.db.close(); }
});

test('fresh queued extraction is refused and an old queued claim is retried', async () => {
  const f = await setup();
  try {
    f.db.execute("UPDATE sermon_versions SET indexing_state='queued', updated_at=CURRENT_TIMESTAMP WHERE id=?", [version]);
    const fresh = await f.call('POST', f.path, 'editor', {});
    assert.equal(fresh.status, 409);
    assert.equal(fresh.json.error, 'not_retryable');
    assert.equal(f.state(), 'queued');
    f.env.PRIVATE_PDFS.objects.delete(key);
    const missing = await f.call('POST', f.path, 'editor', {});
    assert.equal(missing.status, 409);
    assert.equal(missing.json.error, 'not_retryable');
    f.env.PRIVATE_PDFS.objects.set(key, bytes);
    f.db.execute("UPDATE sermon_versions SET r2_object_key=NULL WHERE id=?", [version]);
    const noKey = await f.call('POST', f.path, 'editor', {});
    assert.equal(noKey.status, 409);
    assert.equal(noKey.json.error, 'not_retryable');
    f.db.execute("UPDATE sermon_versions SET r2_object_key=?, updated_at=datetime('now', '-16 minutes') WHERE id=?", [key, version]);
    const old = await response(retryExtraction(f.ctx, stub));
    assert.equal(old.json.state, 'awaiting_consent');
    assert.equal(f.heldText(), secret);
    assert.equal(f.audit().filter(x => x.action === 'version.pdf_retry').length, 4);
  } finally { f.db.close(); }
});

test('a superseded worker cannot overwrite or remove the newer extraction', async () => {
  const f = await setup();
  try {
    let release, entered;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    const old = retryExtraction(f.ctx, async () => { entered(); await gate; return { text: 'obsolete text' }; });
    const settled = old.then(value => ({ value }), error => ({ error }));
    await started;
    f.db.execute("UPDATE sermon_versions SET indexing_state='queued', updated_at=datetime('now', '-16 minutes'), index_consent_at=datetime('now', '-16 minutes') WHERE id=?", [version]);
    assert.equal((await response(retryExtraction(f.ctx, stub))).json.state, 'awaiting_consent');
    release();
    assert.equal((await settled).error?.code, 'state_changed');
    assert.equal(f.state(), 'awaiting_consent');
    assert.equal(f.heldText(), secret);
  } finally { f.db.close(); }
});

test('existing active owner consent indexes the retried extraction', async () => {
  const f = await setup();
  try {
    f.db.execute('UPDATE sermon_versions SET index_consent_by=?, index_consent_at=CURRENT_TIMESTAMP WHERE id=?', [ids.owner, version]);
    const result = await response(retryExtraction(f.ctx, stub));
    assert.equal(result.json.state, 'indexed');
    assert.equal(f.state(), 'indexed');
    assert.equal(f.db.query('SELECT body FROM note_texts WHERE version_id=?', [version])[0].body, secret);
    assert.equal(f.heldObjects().length, 0);
  } finally { f.db.close(); }
});

test('stale owner consent does not authorize indexing on retry', async () => {
  const f = await setup();
  try {
    // An active editor is not an Owner and cannot authorize indexing.
    f.db.execute('UPDATE sermon_versions SET index_consent_by=?, index_consent_at=CURRENT_TIMESTAMP WHERE id=?', [ids.editor, version]);
    const result = await response(retryExtraction(f.ctx, stub));
    assert.equal(result.json.state, 'awaiting_consent');
    assert.equal(f.state(), 'awaiting_consent');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_texts WHERE version_id=?', [version])[0].n, 0);
    assert.equal(f.heldText(), secret);
  } finally { f.db.close(); }
});

test('indexing error after concurrent revoke reports conflict, not failed', async () => {
  const f = await setup();
  try {
    f.db.execute('UPDATE sermon_versions SET index_consent_by=?, index_consent_at=CURRENT_TIMESTAMP WHERE id=?', [ids.owner, version]);
    const prepare = f.db.prepare.bind(f.db);
    let injected = false;
    f.db.prepare = sql => {
      const statement = prepare(sql);
      if (!injected && sql.includes('SELECT 1 AS found FROM sermon_versions v') && sql.includes('index_consent_at')) {
        injected = true;
        return { bind: (...args) => {
          const bound = statement.bind(...args);
          return { ...bound, first: async () => {
            const revoke = await f.call('POST', f.w(`/sermons/${ids.sermon1}/versions/${version}/revoke`), 'owner', {});
            assert.equal(revoke.status, 200);
            throw new Error('injected database error');
          } };
        } };
      }
      return statement;
    };
    await assert.rejects(retryExtraction(f.ctx, stub), error => error.code === 'state_changed');
    assert.equal(injected, true);
    assert.equal(f.state(), 'revoked');
    assert.equal(f.heldObjects().length, 0);
  } finally { f.db.close(); }
});

test('a stale contender cannot claim after a failed retry returns to failed', async () => {
  const f = await setup();
  try {
    const get = f.env.PRIVATE_PDFS.get.bind(f.env.PRIVATE_PDFS);
    let arrivals = 0, bothEntered, releaseFirst, releaseSecond;
    const both = new Promise(resolve => { bothEntered = resolve; });
    const firstGate = new Promise(resolve => { releaseFirst = resolve; });
    const secondGate = new Promise(resolve => { releaseSecond = resolve; });
    f.env.PRIVATE_PDFS.get = async k => {
      const object = await get(k);
      const order = ++arrivals;
      if (order === 2) bothEntered();
      await (order === 1 ? firstGate : secondGate);
      return object;
    };
    let extracts = 0;
    const first = retryExtraction(f.ctx, async () => { extracts++; return { failure: 'no_text' }; });
    const second = retryExtraction(f.ctx, async () => { extracts++; return { text: secret }; });
    const secondSettled = second.then(value => ({ value }), error => ({ error }));
    await both;
    releaseFirst();
    assert.equal((await response(first)).json.state, 'failed');
    releaseSecond();
    assert.equal((await secondSettled).error?.code, 'state_changed');
    assert.equal(extracts, 1);
  } finally { f.db.close(); }
});

test('an expired worker paused during R2 put cannot overwrite the reclaimed text', async () => {
  const f = await setup();
  try {
    const put = f.env.PRIVATE_PDFS.put.bind(f.env.PRIVATE_PDFS);
    let entered, release, heldPuts = 0;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    f.env.PRIVATE_PDFS.put = async (k, value, options) => {
      if ((k === held || k.startsWith(held + '.')) && ++heldPuts === 1) { entered(); await gate; }
      return put(k, value, options);
    };
    const old = retryExtraction(f.ctx, async () => ({ text: 'obsolete text' }));
    const oldSettled = old.then(value => ({ value }), error => ({ error }));
    await started;
    f.db.execute("UPDATE sermon_versions SET indexing_state='queued', updated_at=datetime('now', '-16 minutes'), index_consent_at=datetime('now', '-16 minutes') WHERE id=?", [version]);
    assert.equal((await response(retryExtraction(f.ctx, stub))).json.state, 'awaiting_consent');
    release();
    assert.equal((await oldSettled).error?.code, 'state_changed');
    assert.equal(f.state(), 'awaiting_consent');
    assert.equal(f.heldText(), secret);
  } finally { f.db.close(); }
});

test('a superseded retry cannot replace the newer indexed text', async () => {
  const f = await setup();
  try {
    f.db.execute('UPDATE sermon_versions SET index_consent_by=?, index_consent_at=CURRENT_TIMESTAMP WHERE id=?', [ids.owner, version]);
    const prepare = f.db.prepare.bind(f.db);
    let injected = false, entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    f.db.prepare = sql => {
      const statement = prepare(sql);
      if (!injected && sql.includes('SELECT 1 AS found FROM sermon_versions v') && sql.includes('index_consent_at')) {
        injected = true;
        return { bind: (...args) => {
          const bound = statement.bind(...args);
          return { ...bound, first: async () => { const result = await bound.first(); entered(); await gate; return result; } };
        } };
      }
      return statement;
    };
    const old = retryExtraction(f.ctx, async () => ({ text: 'obsolete John 3:16' }));
    const oldSettled = old.then(value => ({ value }), error => ({ error }));
    await started;
    f.db.execute("UPDATE sermon_versions SET indexing_state='queued', updated_at=datetime('now', '-16 minutes'), index_consent_at=datetime('now', '-16 minutes') WHERE id=?", [version]);
    const current = await response(retryExtraction(f.ctx, async () => ({ text: 'new Romans 8:28' })));
    assert.equal(current.json.state, 'indexed');
    release();
    const result = await oldSettled;
    assert.ok(result.error, 'the superseded worker must not report success');
    assert.equal(f.state(), 'indexed');
    assert.equal(f.db.query('SELECT body FROM note_texts WHERE version_id=?', [version])[0].body, 'new Romans 8:28');
    assert.deepEqual(f.db.query('SELECT book, chapter, verse_start FROM note_reference_tokens WHERE version_id=?', [version]).map(row => ({ ...row })),
      [{ book: 'Romans', chapter: 8, verse_start: 28 }]);
  } finally { f.db.close(); }
});

test('a superseded consent operation cannot overwrite the reclaimed retry index', async () => {
  const f = await setup();
  try {
    f.db.execute("UPDATE sermon_versions SET indexing_state='awaiting_consent' WHERE id=?", [version]);
    await f.env.PRIVATE_PDFS.put(held, 'obsolete consent text');
    const get = f.env.PRIVATE_PDFS.get.bind(f.env.PRIVATE_PDFS);
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    f.env.PRIVATE_PDFS.get = async k => {
      const object = await get(k);
      if ((k !== held && !k.startsWith(held + '.')) || !object) return object;
      return { ...object, text: async () => {
        const body = new TextDecoder().decode(await object.arrayBuffer());
        entered(); await gate; return body;
      } };
    };
    const consent = f.call('POST', f.w(`/sermons/${ids.sermon1}/versions/${version}/consent`), 'owner', {});
    await started;
    f.db.execute("UPDATE sermon_versions SET indexing_state='queued', updated_at=datetime('now', '-16 minutes'), index_consent_at=datetime('now', '-16 minutes') WHERE id=?", [version]);
    const current = await response(retryExtraction(f.ctx, stub));
    assert.equal(current.json.state, 'indexed');
    release();
    const result = await consent;
    assert.equal(result.status, 409);
    assert.equal(f.state(), 'indexed');
    assert.equal(f.db.query('SELECT body FROM note_texts WHERE version_id=?', [version])[0].body, secret);
  } finally { f.db.close(); }
});

test('fresh consent on old held text cannot be reclaimed as a stale extraction', async () => {
  const f = await setup();
  try {
    f.db.execute("UPDATE sermon_versions SET indexing_state='awaiting_consent', updated_at=datetime('now', '-16 minutes') WHERE id=?", [version]);
    await f.env.PRIVATE_PDFS.put(held, secret);
    const get = f.env.PRIVATE_PDFS.get.bind(f.env.PRIVATE_PDFS);
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    f.env.PRIVATE_PDFS.get = async k => {
      const object = await get(k);
      if (k !== held || !object) return object;
      return { ...object, text: async () => { entered(); await gate; return new TextDecoder().decode(await object.arrayBuffer()); } };
    };
    const consent = f.call('POST', f.w(`/sermons/${ids.sermon1}/versions/${version}/consent`), 'owner', {});
    await started;
    try {
      const retry = await f.call('POST', f.path, 'editor', {});
      assert.equal(retry.status, 409);
      assert.equal(retry.json.error, 'not_retryable');
    } finally { release(); }
    assert.equal((await consent).status, 200);
    assert.equal(f.state(), 'indexed');
  } finally { f.db.close(); }
});
