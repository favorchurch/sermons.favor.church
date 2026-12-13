// A1 / L-compact-history F1: the history sort select keeps its prototype height in Safari.
// A native Safari select ignores min-height (22 px in the toolbar, 25 px in the phone sheet), so the place page gives
// #history-sort appearance:none and its own arrow. The shared .select rules other screens use stay native.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('public/assets/app.css');
const browse = read('public/assets/themes/browse.css');
const proto = read('docs/prototypes/compact-history/compact-history.css');

/** Every top-level or media-nested rule as [selectors, declarations]. */
const rules = css => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [
  sel.trim().split(',').map(s => s.trim()),
  Object.fromEntries(body.split(';').map(d => d.trim()).filter(Boolean).map(d => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]))
]);
const px = value => Number(/^(\d+)px$/.exec(value || '')?.[1]);

test('F1: #history-sort drops the native look on the place page only, so Safari honours its 42/44 px min-height', () => {
  const own = rules(app).filter(([sels]) => sels.some(s => s.includes('#history-sort')));
  assert.equal(own.length, 1, 'one rule styles the sort select');
  const [sels, decl] = own[0];
  for (const sel of sels) assert.match(sel, /^html body \.location-history\.browse-page #history-sort$/, 'scoped to the place page');
  assert.equal(decl.appearance, 'none');
  assert.equal(decl['-webkit-appearance'], 'none', 'Safari reads the prefixed property');
  assert.ok(px(decl['padding-right']) >= 28, 'room for the drawn arrow');
  assert.match(decl['background-image'] || '', /linear-gradient[\s\S]*var\(--muted\)/, 'the arrow is drawn with a shipped token');
  assert.equal(decl['background-repeat'], 'no-repeat');
  for (const banned of ['min-height', 'height', 'font-size', 'width', 'background', 'background-color'])
    assert.ok(!(banned in decl), `${banned} stays with the shared and prototype rules`);
});

test('F1: the heights the select now keeps are the prototype\'s, and the shared .select rules stay native for other screens', () => {
  const find = (css, selector) => rules(css).filter(([sels]) => sels.includes(selector)).map(([, d]) => d);
  // The prototype adds no select height of its own: the toolbar select uses the shared .select height and the sheet the
  // shared .filter-sheet .select height, in the Original layout and in layouts A and C.
  assert.ok(!/#history-sort|select[^{]*\{[^}]*\bheight/.test(proto), 'the prototype sets no select height');
  assert.equal(px(find(app, '.select')[0]['min-height']), 42, 'Original toolbar: 42 px');
  assert.equal(px(find(app, '.filter-sheet .select')[0]['min-height']), 44, 'Original sheet: 44 px');
  assert.equal(px(find(browse, 'html[data-layout="a"] .select')[0]['min-height']), 44, 'layouts A and C toolbar: 44 px');
  assert.equal(px(find(browse, 'html[data-layout="a"] .filter-sheet .select')[0]['min-height']), 44, 'layouts A and C sheet: 44 px');
  for (const [name, css] of [['app.css', app], ['browse.css', browse]])
    for (const [sels, decl] of rules(css))
      if (sels.some(s => /\.select\b/.test(s) && !s.includes('#history-sort')))
        assert.ok(!('appearance' in decl) && !('-webkit-appearance' in decl), `${name}: ${sels.join(', ')} keeps the native select`);
});
