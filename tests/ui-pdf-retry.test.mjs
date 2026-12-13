import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDocument, all, textOf } from './helpers/fake-dom.mjs';
import { sermonPage } from '../public/assets/js/views/sermon.js';
import { ApiError } from '../public/assets/js/api.js';
import { createLibraryClient } from '../public/assets/js/data.js';

function page(role, retry, layout = 'a') {
  globalThis.document = new FakeDocument();
  document.documentElement = { getAttribute: () => layout };
  const version = { id: 'v1', label: 'Notes', source_type: 'pdf', indexing_state: 'failed' };
  const root = sermonPage({ role, retryExtraction: retry, sermon: { id: 's1', title: 'Test', versions: [version], locations: [], tags: [] } });
  document.body.append(root);
  return { root, version };
}
const retryButtons = root => all(root, e => e.getAttribute('data-action') === 'retry-extraction');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

for (const layout of ['a', 'original']) {
  test(`retry extraction success updates status in ${layout}`, async () => {
    const calls = [];
    const { root, version } = page('editor', async id => { calls.push(id); return { state: 'awaiting_consent' }; }, layout);
    retryButtons(root)[0].dispatch('click');
    await tick();
    assert.deepEqual(calls, ['v1']);
    assert.equal(version.indexing_state, 'awaiting_consent');
    assert.match(textOf(root), /Awaiting owner consent/);
    assert.match(textOf(root), /Text read from the PDF/);
    assert.equal(retryButtons(root).length, 0);
  });
}
test('failed retry remains available and 409 asks for refresh', async () => {
  let calls = 0;
  const { root } = page('owner', async () => { calls++; if (calls === 1) return { state: 'failed', failure_reason: 'no_text' }; throw new ApiError(409, 'state_changed'); });
  retryButtons(root)[0].dispatch('click'); await tick();
  assert.match(textOf(root), /No text was found in this PDF/);
  assert.equal(retryButtons(root).length, 1);
  retryButtons(root)[0].dispatch('click'); await tick();
  assert.match(textOf(root), /latest status could not be loaded/);
  assert.equal(retryButtons(root).length, 1);
});
test('viewer has no retry button', () => {
  const { root } = page('viewer', () => { throw new Error('must not call'); });
  assert.equal(retryButtons(root).length, 0);
});
test('client posts to the version retry endpoint', async () => {
  const calls = [];
  const client = createLibraryClient({ post: (...args) => { calls.push(args); } }, 'w1');
  await client.retryExtraction('s1', 'v1');
  assert.deepEqual(calls, [['/api/workspaces/w1/sermons/s1/versions/v1/retry-extraction']]);
});

test('queued retry is shown only after the last update is over 15 minutes old', () => {
  for (const [updatedAt, expected] of [[new Date(Date.now() - 16 * 60000).toISOString(), 1], [new Date(Date.now() - 14 * 60000).toISOString(), 0], [null, 0], ['invalid', 0]]) {
    const { version } = page('editor', async () => ({}));
    version.indexing_state = 'queued'; version.updated_at = updatedAt;
    const root = sermonPage({ role: 'editor', retryExtraction: async () => ({}), sermon: { id: 's1', title: 'Test', versions: [version], locations: [], tags: [] } });
    assert.equal(retryButtons(root).length, expected, String(updatedAt));
  }
});
test('retry failure reasons are plain alerts', async () => {
  for (const [reason, expected] of [['storage', 'The file could not be read from storage.'], ['no_text', 'No text was found in this PDF.'], ['unreadable', 'This PDF could not be read.'], ['text_too_large', 'The text in this PDF is too large to read.']]) {
    const { root } = page('editor', async () => ({ state: 'failed', failure_reason: reason }));
    retryButtons(root)[0].dispatch('click'); await tick();
    const alert = all(root, e => e.getAttribute('role') === 'alert');
    assert.equal(textOf(alert[0]), expected);
    assert.match(alert[0].getAttribute('class'), /form-error/);
  }
});

test('app wires retry and keeps pending and result across rerenders', async () => {
  const { fixture, ids, origin } = await import('./helpers/library-fixture.mjs');
  const { handleRequest } = await import('../src/auth/app.ts');
  const { SESSION_COOKIE } = await import('../src/auth/security.ts');
  const { createApp } = await import('../public/assets/js/app.js');
  const { createApi } = await import('../public/assets/js/api.js');
  const f = await fixture();
  try {
    f.db.execute("UPDATE sermon_versions SET source_type='pdf', google_document_id=NULL, indexing_state='failed' WHERE id=?", [ids.version1]);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const calls = [];
    const api = createApi({ fetchImpl: async (path, init) => {
      calls.push([path, init.method]);
      if (path.endsWith('/retry-extraction')) { await pending; return Response.json({ state: 'awaiting_consent', version_id: ids.version1 }); }
      return handleRequest(new Request(origin + path, { method: init.method, headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens.editor, ...(init.method === 'GET' ? {} : { origin }) }, body: init.body }), f.env);
    } });
    globalThis.document = new FakeDocument();
    const root = document.make('main'); document.body.append(root);
    const app = createApp({ api, root, headerRoot: document.make('header'), announcer: document.make('div'), toastRoot: document.make('div'), getHash: () => '#/sermons/' + ids.sermon1, setHash() {}, redirect() {}, today: () => '2026-11-13', navigate() {} });
    await app.start();
    for (let i = 0; i < 100 && !retryButtons(root).length; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(retryButtons(root).length, 1);
    retryButtons(root)[0].dispatch('click');
    app.render();
    assert.ok(retryButtons(root)[0].hasAttribute('disabled'));
    retryButtons(root)[0].dispatch('click');
    assert.equal(calls.filter(([path]) => path.endsWith('/retry-extraction')).length, 1);
    release();
    for (let i = 0; i < 100 && !/Awaiting owner consent/.test(textOf(root)); i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(textOf(root), /Awaiting owner consent/);
    assert.match(textOf(root), /Text read from the PDF/);
    assert.equal(retryButtons(root).length, 0);
    assert.ok(calls.some(([path, method]) => method === 'POST' && path.endsWith(`/sermons/${ids.sermon1}/versions/${ids.version1}/retry-extraction`)));
  } finally { f.db.close(); }
});

test('409 conflicts reload the current version status and explain missing files or held text', async () => {
  const { fixture, ids, origin } = await import('./helpers/library-fixture.mjs');
  const { handleRequest } = await import('../src/auth/app.ts');
  const { SESSION_COOKIE } = await import('../src/auth/security.ts');
  const { createApp } = await import('../public/assets/js/app.js');
  const { createApi } = await import('../public/assets/js/api.js');
  for (const [code, expected] of [
    ['not_retryable', "This PDF's status changed. The latest status is shown."],
    ['state_changed', "This PDF's status changed. The latest status is shown."],
    ['pdf_missing', 'No PDF file is available for this version. Check Docs & Privacy. The latest status is shown.'],
    ['text_already_held', 'Text has already been read for this PDF. Check Docs & Privacy. The latest status is shown.']
  ]) {
    const f = await fixture();
    try {
      f.db.execute("UPDATE sermon_versions SET source_type='pdf', google_document_id=NULL, indexing_state='failed' WHERE id=?", [ids.version1]);
      let gets = 0;
      let releaseRefresh;
      const refreshPending = new Promise(resolve => { releaseRefresh = resolve; });
      const api = createApi({ fetchImpl: async (path, init) => {
        if (path.endsWith('/retry-extraction')) {
          if (code === 'not_retryable' || code === 'state_changed') f.db.execute("UPDATE sermon_versions SET indexing_state='indexed' WHERE id=?", [ids.version1]);
          return Response.json({ error: code }, { status: 409 });
        }
        if (path.endsWith('/sermons/' + ids.sermon1)) { gets++; if (gets === 2) await refreshPending; }
        return handleRequest(new Request(origin + path, { method: init.method, headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens.editor, ...(init.method === 'GET' ? {} : { origin }) }, body: init.body }), f.env);
      } });
      globalThis.document = new FakeDocument();
      const root = document.make('main'); document.body.append(root);
      const app = createApp({ api, root, headerRoot: document.make('header'), announcer: document.make('div'), toastRoot: document.make('div'), getHash: () => '#/sermons/' + ids.sermon1, setHash() {}, redirect() {}, today: () => '2026-11-13', navigate() {} });
      await app.start();
      for (let i = 0; i < 100 && !retryButtons(root).length; i++) await new Promise(resolve => setTimeout(resolve, 10));
      retryButtons(root)[0].dispatch('click');
      for (let i = 0; i < 100 && gets < 2; i++) await new Promise(resolve => setTimeout(resolve, 10));
      app.render();
      assert.ok(retryButtons(root)[0].hasAttribute('disabled'));
      releaseRefresh();
      for (let i = 0; i < 100 && !/latest status is shown/.test(textOf(root)); i++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(gets >= 2, code);
      const changed = code === 'not_retryable' || code === 'state_changed';
      assert.match(textOf(root), changed ? /Indexed/ : /Indexing failed/);
      assert.equal(retryButtons(root).length, changed ? 0 : 1);
      const alert = all(root, e => e.getAttribute('role') === 'alert');
      assert.ok(alert.some(node => textOf(node) === expected), code);
    } finally { f.db.close(); }
  }
});
