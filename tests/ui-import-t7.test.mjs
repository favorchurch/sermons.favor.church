import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';
import { settingsPage } from '../public/assets/js/views/settings.js';

const workspaceId = 'c1000000-0000-4000-8000-000000000001';
const matches = ['new', 'matched', 'duplicate', 'error'];
const reasons = ['unknown_place', 'title_and_place', 'title_place_date', 'missing_title'];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function page(role, batch = null) {
  globalThis.document = new FakeDocument();
  const rows = matches.map((match, i) => ({ id: `row-${i}`, source_row: i + 2, proposed_title: `Sermon ${i}`, proposed_place: 'Chapel', proposed_date: null, parse_outcome: match === 'error' ? 'invalid' : 'parsed', flags: [], status: 'unreviewed', match, match_reason: reasons[i] }));
  const calls = [];
  const client = {
    importSummary: async id => { calls.push(['summary', id]); return { total: 4, new: 1, matched: 1, duplicate: 1, error: 1, parsed: 3, invalid: 1, flagged: 0, attested: 0, approved: 0 }; },
    importRows: async id => { calls.push(['rows', id]); return rows; }
  };
  const node = settingsPage({ route: { section: 'import', batch }, state: { role, workspaceId }, client, toast() {}, setHash() {}, refreshLibrary() {} });
  document.body.append(node);
  return { node, calls };
}

test('Owner, Admin and Editor can open import; Viewer has no import controls or API calls', async () => {
  for (const role of ['owner', 'admin', 'editor']) {
    const { node, calls } = page(role, 'batch');
    await tick();
    assert.ok(one(node, e => e.getAttribute('id') === 'import-file'), role);
    assert.deepEqual(calls, [['summary', 'batch'], ['rows', 'batch']]);
  }
  const { node, calls } = page('viewer', 'batch');
  await tick();
  assert.match(textOf(node), /not available to your role/);
  assert.equal(all(node, e => e.getAttribute('id') === 'import-file').length, 0);
  assert.equal(all(node, e => e.getAttribute('data-action') === 'copy-import-prompt').length, 0);
  assert.deepEqual(calls, []);
});

test('template link is workspace scoped and copy button copies the visible prompt', async () => {
  let copied;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async value => { copied = value; } } } });
  const { node } = page('owner');
  const link = one(node, e => e.tag === 'a' && textOf(e) === 'Download CSV template');
  assert.equal(link.getAttribute('href'), `/api/workspaces/${workspaceId}/imports/template`);
  assert.ok(link.hasAttribute('download'));
  const prompt = one(node, e => e.getAttribute('id') === 'import-prompt');
  one(node, e => e.getAttribute('data-action') === 'copy-import-prompt').dispatch('click');
  await tick();
  assert.equal(copied, prompt.value);
  assert.match(copied, /title,date,place,city,country,scripture,series,link/);
  assert.match(textOf(node), /Prompt copied/);
  navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  one(node, e => e.getAttribute('data-action') === 'copy-import-prompt').dispatch('click');
  await tick();
  assert.match(textOf(node), /copy it manually/);
  assert.equal(document.activeElement, prompt);
});

test('review shows each match count and each row label and reason', async () => {
  const { node } = page('owner', 'batch');
  await tick();
  for (const match of matches) {
    const tile = one(node, e => e.getAttribute('data-count') === match);
    assert.equal(textOf(tile.children[0]), '1');
    const label = one(node, e => e.getAttribute('data-match') === match);
    assert.equal(textOf(label), match[0].toUpperCase() + match.slice(1));
  }
  assert.match(textOf(node), /New place/);
  assert.match(textOf(node), /Existing sermon at this place/);
  assert.match(textOf(node), /Already preached on this date/);
  assert.match(textOf(node), /Title required/);
});
