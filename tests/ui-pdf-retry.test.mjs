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
    assert.match(textOf(root), /Extraction complete/);
    assert.equal(retryButtons(root).length, 0);
  });
}
test('failed retry remains available and 409 asks for refresh', async () => {
  let calls = 0;
  const { root } = page('owner', async () => { calls++; if (calls === 1) return { state: 'failed' }; throw new ApiError(409, 'state_changed'); });
  retryButtons(root)[0].dispatch('click'); await tick();
  assert.match(textOf(root), /Extraction failed again/);
  assert.equal(retryButtons(root).length, 1);
  retryButtons(root)[0].dispatch('click'); await tick();
  assert.match(textOf(root), /Refresh the page/);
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

test('queued PDF offers retry and server decides whether its claim is stale', async () => {
  for (const error of [null, new ApiError(409, 'not_retryable')]) {
    const { root, version } = page('editor', async () => { if (error) throw error; return { state: 'indexed' }; });
    version.indexing_state = 'queued';
    const rerender = sermonPage({ role: 'editor', retryExtraction: async () => { if (error) throw error; return { state: 'indexed' }; }, sermon: { id: 's1', title: 'Test', versions: [version], locations: [], tags: [] } });
    retryButtons(rerender)[0].dispatch('click'); await tick();
    assert.match(textOf(rerender), error ? /Refresh the page/ : /Extraction complete/);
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
    assert.match(textOf(root), /Extraction complete/);
    assert.equal(retryButtons(root).length, 0);
    assert.ok(calls.some(([path, method]) => method === 'POST' && path.endsWith(`/sermons/${ids.sermon1}/versions/${ids.version1}/retry-extraction`)));
  } finally { f.db.close(); }
});
