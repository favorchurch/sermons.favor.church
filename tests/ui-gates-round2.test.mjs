// Orchestrator final gates round 2 (T9): copy, tap targets and separators that a screenshot review caught.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const css = read('public/assets/app.css');
const importView = read('public/assets/js/views/settings-import.js');
// The source spells the non-breaking space as an escape, so compare against the real character.
const searchView = read('public/assets/js/views/search.js').replaceAll('\\u00a0', '\u00a0');
const allSermons = read('public/assets/js/views/all-sermons.js');
const NBSP = '\u00a0';

test('P4: the import page says location in prose and keeps "place" only as the CSV column name', () => {
  const prose = importView.replace(/^title,date,place,city,country,scripture,series,link$/m, '').replace(/^\s*\/\/.*$/gm, '').replace(/'data-action': 'stage'/g, '').replace(/\bproposed_place\b/g, '').replace(/\.\/place-tools\.js/g, '');
  assert.doesNotMatch(prose, /\bstag(e|ed|ing)\b/i, 'no "stage" wording: say upload');
  for (const text of ['Upload a CSV above to start a review.', 'Prepare or upload another CSV', 'Uploading only adds the rows for review.']) assert.ok(prose.includes(text), text);
  const stripped = prose.replace(/the place column holds the location/, '').replace(/title, date and place columns are required/, '');
  assert.doesNotMatch(stripped, /\bplaces?\b/, 'only the column header and the sentence naming it say place');
  assert.match(importView, /Do not invent titles, dates, locations, or other details/);
  assert.match(importView, /Every row needs a title and a location/);
});

test('P3: All Sermons has no native sort select at any width, only the Sort and filter popover', () => {
  assert.doesNotMatch(allSermons, /all-sermons-sort/);
  assert.doesNotMatch(allSermons, /h\('select'/);
  assert.doesNotMatch(allSermons, /all-desktop-controls/);
  assert.doesNotMatch(css, /\.all-desktop-controls/);
  assert.match(css, /\.all-compact-filter \{ display: block; position: relative; \}/, 'the popover is shown at every width');
  assert.doesNotMatch(css, /\.all-compact-filter \{ display: none; \}/);
});

test('S3: a suggestion is a tight Add and Hide pair with a wider gap between pairs', () => {
  assert.match(css, /\.tag-suggest-list \{ gap: 12px 24px; \}/);
  assert.match(css, /\.tag-suggest \{ gap: 2px; \}/);
});

test('P6: a suggested tag and its Hide button are 44px targets', () => {
  assert.match(css, /\.tag-suggest-hide \{ padding: 0 12px;/);
  assert.match(css, /\.tag-pill-button, \.tag-suggest-add, \.tag-suggest-hide \{[^}]*min-width: 44px; min-height: 44px;/);
});

test('P7: a search card separator is attached to the item before it, so a wrapped line never starts with a dot', () => {
  assert.match(searchView, new RegExp('`' + NBSP + '· \\${dateStr}`'), 'the occurrence date');
  assert.ok(searchView.includes("join('" + NBSP + "· ')"), 'the sermon details and the location sub-line');
  assert.ok(searchView.includes("const nowrap = text => String(text).replace(/ /g, '" + NBSP + "')"), 'S4: counts and dates keep their words together');
  assert.ok(searchView.includes("nowrap(formatWhenShort(") && searchView.includes("nowrap(plural(hit.match_count") && searchView.includes("nowrap(plural(version.match_count"), 'S4: the date, the match count on a card and the match count on a version');
  assert.match(searchView, /class: 'occurrence-text'/, 'the location and its dates are one run of text');
  assert.match(searchView, /class: 'result-meta-text'/, 'the version label and its details are one run of text');
  assert.match(css, /\.result-meta-text \{ flex: 1 1 14em; min-width: 0; \}/);
  assert.match(css, /\.occurrence-item \{ display: grid; grid-template-columns: auto minmax\(0, 1fr\);/);
  assert.ok(searchView.includes('`' + NBSP + '· ${SOURCE_LABELS[hit.source_type] || \'Source\'}' + NBSP + '· ${nowrap(plural(hit.match_count, \'match\', \'matches\'))}' + NBSP + '· `'), 'the notes match line');
  assert.doesNotMatch(searchView, /` · /, 'no separator that starts after a breaking space');
  assert.doesNotMatch(searchView, /join\(' · '\)/);
});
