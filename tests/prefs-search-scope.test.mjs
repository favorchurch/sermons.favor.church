// T5: the saved Search scope. The four scopes are saved to the account and the browser, the old names (bible, notes) an
// account may still hold read back as Sermons and Note text, and the server keeps accepting them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/library-fixture.mjs';

const root = new URL('../', import.meta.url).pathname;
const { createPrefs, PREFS_KEY } = await import(root + 'public/assets/js/prefs.js');
const { ApiError } = await import(root + 'public/assets/js/api.js');

function memoryStorage(initial) {
  const data = new Map();
  if (initial !== undefined) data.set(PREFS_KEY, JSON.stringify(initial));
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, String(value)); } };
}
function fakeApi({ prefs = {}, reject = false } = {}) {
  const patches = [];
  const account = { id: 'acct-1', layout: 'original', prefs };
  return {
    patches, account,
    get: async () => ({ account }),
    patch: async (path, body) => {
      patches.push(body);
      if (reject) throw new ApiError(400, 'invalid_prefs');
      account.prefs = { ...account.prefs, ...(body.prefs || {}) };
      return { account };
    }
  };
}

test('each of the four scopes is saved to the browser and sent to the account', async () => {
  for (const scope of ['places', 'sermons', 'note_text', 'everything']) {
    const storage = memoryStorage();
    const api = fakeApi();
    const prefs = createPrefs({ storage, api });
    assert.equal((await prefs.set({ searchScope: scope })).ok, true, scope);
    assert.equal(prefs.get('searchScope'), scope);
    assert.equal(JSON.parse(storage.data.get(PREFS_KEY)).values.searchScope, scope);
    assert.deepEqual(api.patches, [{ prefs: { searchScope: scope } }]);
  }
});

test('a scope that is not one of them is refused and nothing is sent', async () => {
  for (const bad of ['web', '', 'Places', 'constructor', null, 7, undefined]) {
    const api = fakeApi();
    const prefs = createPrefs({ storage: memoryStorage(), api });
    await prefs.set({ searchScope: bad });
    assert.equal(prefs.get('searchScope'), undefined, String(bad));
    assert.equal(api.patches.length, 0, String(bad));
  }
});

test('the old names, saved in the browser or held by the account, read back as Sermons and Note text', async () => {
  for (const [old, now] of [['bible', 'sermons'], ['notes', 'note_text']]) {
    const local = createPrefs({ storage: memoryStorage({ values: { searchScope: old } }), api: fakeApi() });
    assert.equal(local.get('searchScope'), now, `browser: ${old}`);
    const remote = createPrefs({ storage: memoryStorage(), api: fakeApi() });
    remote.merge({ id: 'acct-1', layout: 'original', prefs: { searchScope: old } });
    assert.equal(remote.get('searchScope'), now, `account: ${old}`);
  }
  const prefs = createPrefs({ storage: memoryStorage(), api: fakeApi() });
  assert.equal(prefs.get('searchScope'), undefined, 'nothing saved reads as nothing, so the page defaults to Everything');
});

test('the server accepts the four scopes and the two old names, and refuses anything else', async () => {
  const f = await fixture();
  try {
    for (const scope of ['places', 'sermons', 'note_text', 'everything', 'bible', 'notes']) {
      const reply = await f.call('PATCH', '/api/me', 'owner', { prefs: { searchScope: scope } });
      assert.equal(reply.status, 200, scope);
      assert.equal(reply.json.account.prefs.searchScope, scope);
    }
    for (const bad of ['web', 'Places', '', 7, ['places']]) {
      const before = (await f.call('GET', '/api/me', 'owner')).json.account.prefs;
      const reply = await f.call('PATCH', '/api/me', 'owner', { prefs: { searchScope: bad } });
      assert.equal(reply.status, 400, JSON.stringify(bad));
      assert.deepEqual((await f.call('GET', '/api/me', 'owner')).json.account.prefs, before, 'nothing was written');
    }
    const cleared = await f.call('PATCH', '/api/me', 'owner', { prefs: { searchScope: null } });
    assert.equal(cleared.json.account.prefs.searchScope, undefined, 'null clears it');
  } finally { f.db.close(); }
});
