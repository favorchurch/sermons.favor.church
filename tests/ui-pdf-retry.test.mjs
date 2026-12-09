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
