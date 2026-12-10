import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  assert.equal(prompt.getAttribute('rows'), '8');
  assert.match(textOf(node), /workspace's pastors/);
  assert.match(textOf(node), /Existing sermons are matched automatically/);
  assert.match(textOf(node), /Each row needs a title and a location\. Date can be blank\./);
  assert.equal(textOf(one(node, e => e.getAttribute('data-action') === 'stage')), 'Upload for review');
  assert.match(prompt.value, /title, date and place columns are required, and the place column holds the location\..*date may be blank/);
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
    assert.ok(label.hasClass(match === 'duplicate' ? 'pill-warn' : match === 'error' ? 'pill-danger' : 'pill-neutral'));
  }
  assert.equal(all(node, e => e.hasClass('tile')).length, 5);
  assert.equal(all(node, e => e.getAttribute('data-count') === 'parsed' || e.getAttribute('data-count') === 'invalid').length, 0);
  assert.match(textOf(one(node, e => e.hasClass('import-counts'))), /Flagged: 0.*Permission confirmed: 0.*Approved: 0/);
  assert.match(textOf(one(node, e => e.hasClass('import-legend'))), /New:.*Matched:.*Duplicate:.*Error:/);
  assert.equal(all(node, e => e.hasClass('flags-empty')).length, 4);
  assert.match(textOf(node), /New location/);
  assert.match(textOf(node), /Existing sermon at this location/);
  assert.match(textOf(node), /Already preached on this date/);
  assert.match(textOf(node), /Title required/);
});

test('preparation is open for a new import and collapses for an existing review', async () => {
  for (const [batch, open] of [[null, true], ['batch', false]]) {
    const { node } = page('owner', batch);
    await tick();
    const toggle = one(node, e => e.getAttribute('data-tool-toggle') === 'import-upload');
    const body = one(node, e => e.getAttribute('id') === toggle.getAttribute('aria-controls'));
    assert.equal(toggle.getAttribute('aria-expanded'), String(open));
    assert.equal(body.hasAttribute('hidden'), !open);
    toggle.dispatch('click');
    assert.equal(toggle.getAttribute('aria-expanded'), String(!open));
    assert.equal(body.hasAttribute('hidden'), open);
  }
});

test('desktop review table keeps title and actions readable inside a scrollable wrapper', async () => {
  const { node } = page('owner', 'batch');
  await tick();
  const table = one(node, e => e.hasClass('import-table'));
  assert.ok(table.parent.hasClass('table-wrap'));
  assert.ok(one(table, e => e.getAttribute('data-label') === 'Sermon'));
  assert.ok(one(table, e => e.getAttribute('data-label') === 'Flags'));
  assert.ok(one(table, e => e.getAttribute('data-label') === 'Actions'));
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  const desktop = css.split('@media (min-width: 1501px) {')[1].split('\n}')[0];
  assert.match(css, /\.table-wrap \{[^}]*overflow-x: auto/);
  assert.match(css.split('@media (min-width: 721px) {')[1].split('\n}')[0], /\.review \.table-box \{ min-width: 0; \}/);
  assert.match(desktop, /\.import-table td\[data-label='Sermon'\] \{ min-width: 16rem; \}/);
  assert.match(desktop, /thead th:nth-child\(2\).*th\[data-label='Row'\].*td\[data-label='Date'\].*td\[data-label='Status'\].*td\[data-label='Actions'\] \.btn\) \{ white-space: nowrap; \}/);
  assert.match(desktop, /\.import-table td\[data-label='Status'\] p \{ white-space: normal; \}/);
  assert.match(desktop, /\.import-table td\[data-label='Flags'\] \{ width: 1%; \}/);
});

test('1280px card mode has no table-only minimum width', () => {
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  // Remove the wide-table media block; everything left includes the rules active at 1280px.
  const wideBlock = /@media \(min-width: 1501px\) \{[\s\S]*?\n\}/;
  assert.match(css, wideBlock);
  assert.doesNotMatch(css.replace(wideBlock, ''), /\.import-table\s*\{[^}]*\bmin-width\s*:/,
    'the card table must fit its wrapper without a table-only minimum width');
});

test('phone review layout has labelled rows, readable pills and two-column summary', () => {
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.import-summary \{ grid-template-columns: repeat\(2/);
  assert.match(css, /\.import-summary \[data-count='total'\] \{ grid-column: 1 \/ -1/);
  assert.match(css, /th\[data-label='Row'\]::before \{ content: 'Row'/);
  assert.match(css, /td\.flags-empty \{ display: none/);
  assert.match(css, /#import-prompt \{[^}]*field-sizing: content/);
  assert.match(css, /td\[data-label='Sermon'\] \{ min-width: 16rem/);
  assert.match(css, /td\[data-label='Actions'\]\) \{ width: 240px; min-width: 240px; white-space: nowrap/);
  assert.match(css, /\.import-table \.check \{ min-width: 44px; min-height: 44px/);
  assert.match(css, /\.check input \{ width: 24px; height: 24px/);
  // The table scrolls inside its panel, never the page: the grid children must be allowed to shrink.
  assert.match(css, /\.review > \* \{ min-width: 0; \}/);
  assert.match(css, /@supports not \(field-sizing: content\) \{ #import-prompt \{ min-height: 14lh; \} \}/, 'browsers without field-sizing keep a tall prompt box');
  // The Actions column is never off screen: below 1501px every row is a card (no sideways scroll), above it the table fits.
  assert.doesNotMatch(css, /import-scroll/, 'no scrolling table that hides the Actions column');
  assert.match(css, /@media \(min-width: 1501px\) \{\n  \.import-table thead th \{ white-space: nowrap; \}/, 'the 240px Actions column belongs to the wide table only');
  assert.match(css, /@media \(max-width: 1500px\) \{[\s\S]*?\.import-table, \.import-table tbody \{ display: block; width: 100%; \}/, 'rows stack as cards up to 1500px');
  // S1: a compact card, not one ruled line per field. The cell rules are as strong as the layout themes' own.
  assert.match(css, /html\[data-layout\] \.settings \.sermon-table\.import-table td, html\[data-layout\] \.settings \.sermon-table\.import-table th \{ display: block; width: auto; min-width: 0; border: 0; padding: 0;/, 'no inherited cell border or padding');
  assert.match(css, /html\[data-layout\] \.settings \.sermon-table\.import-table tbody tr \{[^}]*grid-template-columns: repeat\(auto-fit, minmax\(180px, 1fr\)\);[^}]*border: 1px solid var\(--line\); border-radius: 10px;/, 'a card is a grid');
  assert.match(css, /\.import-table tbody \{ display: grid; gap: 10px; padding: 10px; \}/, 'cards are inset from the panel border');
  assert.match(css, /td\[data-label='Flags'\], \.import-table td\[data-label='Actions'\] \{ grid-column: 1 \/ -1; \}/, 'Actions take their own line');
  assert.match(css, /\.sermon-table\.import-table td:empty, \.sermon-table\.import-table td\.flags-empty, html\[data-layout\] \.settings \.sermon-table\.import-table td:empty, html\[data-layout\] \.settings \.sermon-table\.import-table td\.flags-empty \{ display: none; \}/, 'an empty checkbox or flags cell takes no room');
  assert.match(css, /td\[data-label='Select'\]::before \{ position: absolute; width: 1px; height: 1px;[^}]*clip: rect\(0 0 0 0\)/, 'the Select label is for screen readers only');
  assert.match(css, /@media \(min-width: 721px\) and \(max-width: 1500px\) \{\n  \.import-table \.row-actions \{ flex-direction: row; flex-wrap: wrap; \}/, 'card actions sit side by side on a tablet or small laptop');
  // The filter is one row at every width, and its selector is stronger than the shared .segmented wrap rule.
  assert.match(css, /html\[data-layout\] \.segmented\.import-filter \{ display: flex; flex-wrap: nowrap; max-width: 100%; overflow-x: auto;/, 'the filter is one scrolling row');
  assert.match(css, /html\[data-layout\] \.segmented\.import-filter button \{ flex: none; min-height: 44px; white-space: nowrap; \}/, 'its buttons never wrap or shrink');
  assert.match(css, /\.review \.result-count \{ padding: 12px 14px 0;/, 'the row count keeps clear of the table border');
  assert.match(css, /#import-prompt \{ max-height: 14lh/, 'the phone prompt does not push the upload below the fold');
  const other = readFileSync(new URL('../public/assets/themes/other.css', import.meta.url), 'utf8');
  assert.match(other, /\.search-page \.btn-sm:where\(:not\(\.layout-option\)\) \{ min-height: 44px;/, 'Open location on Search is a 44px target in Layouts A and C');
});

test('card review exposes the page select-all control without changing the wide table', async () => {
  const { node } = page('owner', 'batch');
  await tick();
  const table = one(node, e => e.hasClass('import-table'));
  const header = one(table, e => e.getAttribute('aria-label') === 'Select every row on this page that can be selected');
  assert.equal(textOf(header.parent), 'Select all on this page');
  const selectable = all(table, e => e.getAttribute('data-row'));
  assert.equal(selectable.length, 3, 'only parsed rows can be selected');
  header.checked = true;
  header.dispatch('change');
  assert.ok(selectable.every(box => box.checked));
  header.checked = false;
  header.dispatch('change');
  assert.ok(selectable.every(box => !box.checked));
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  const cards = css.split('@media (max-width: 1500px) {')[1].split('\n}')[0];
  assert.match(css, /\.import-select-all-text \{ display: none; \}/, 'wide table retains its existing header');
  assert.match(cards, /\.sermon-table\.import-table thead \{ position: static; width: auto; height: auto; overflow: visible; clip: auto; display: block; \}/, 'the select-all header is not clipped on cards');
  assert.match(cards, /\.import-table thead \.import-select-all-text \{ display: inline; \}/, 'card users can see what the checkbox does');
  assert.match(cards, /\.import-table thead \.check \{[^}]*min-height: 44px/, 'the page selection target is at least 44px tall');
});

test('review filter is an accessible segmented control and selects rows without a native select', async () => {
  const { node } = page('owner', 'batch');
  await tick();
  const group = one(node, e => e.getAttribute('aria-label') === 'Show rows');
  assert.equal(group.getAttribute('role'), 'group');
  assert.equal(all(group, e => e.tag === 'select').length, 0);
  const allRows = one(group, e => e.getAttribute('data-import-filter') === 'all');
  const errors = one(group, e => e.getAttribute('data-import-filter') === 'invalid');
  assert.equal(allRows.getAttribute('aria-pressed'), 'true');
  const checkboxes = all(node, e => e.tag === 'input' && e.getAttribute('type') === 'checkbox');
  assert.equal(checkboxes.length, 4, 'header and three selectable rows');
  assert.ok(checkboxes.every(box => box.parent.tag === 'label' && box.parent.hasClass('check')));
  errors.dispatch('click');
  assert.equal(errors.getAttribute('aria-pressed'), 'true');
  assert.equal(allRows.getAttribute('aria-pressed'), 'false');
  assert.equal(all(node, e => e.tag === 'tr' && e.parent.tag === 'tbody').length, 1);
});
