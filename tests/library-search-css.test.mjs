// Library search CSS rules checked against the shipped stylesheets: U14/r9 (the place line on dark location covers)
// and F8 (continent, country and city never stack one per line outside the Filters sheet).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, hex, rule } from './helpers/contrast.mjs';

const read = name => readFileSync(new URL(`../public/assets/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('app.css');
const browse = read('themes/browse.css');

test('U14/r9: the City, Country line on dark location covers is white and every cover keeps AA contrast', () => {
  const darkRule = /^([^{}]*\.location-cover-place[^{}]*)\{([^}]*)\}/gm;
  const found = [...app.matchAll(darkRule)].filter(m => /color:\s*#fff\b/.test(m[2]));
  assert.equal(found.length, 1, 'one rule gives dark-cover place lines the white colour');
  const selectors = found[0][1].split(',').map(s => s.trim());
  const covers = { moss: rule(app, '.cover-moss').background, night: rule(app, '.cover-night').background, pine: rule(app, '.cover-pine').background, photo: rule(app, '.location-cover.has-photo').background };
  for (const [name, background] of Object.entries(covers)) {
    const base = name === 'photo' ? '.location-cover.has-photo' : `.cover-${name}`;
    assert.ok(selectors.includes(`${base} .location-cover-place`), `${base} .location-cover-place is white`);
    assert.ok(contrast(hex('#fff'), hex(background)) >= 4.5, `white on ${name}: ${contrast(hex('#fff'), hex(background)).toFixed(2)}`);
  }
  for (const light of ['linen', 'sage', 'clay', 'paper']) {
    assert.ok(!selectors.some(s => s.startsWith(`.cover-${light} `)), `${light} keeps the cover's own colour`);
    const { background, color } = rule(app, `.cover-${light}`);
    assert.ok(contrast(hex(color), hex(background)) >= 4.5, `${light} text on its cover: ${contrast(hex(color), hex(background)).toFixed(2)}`);
  }
  const place = rule(app, '.location-cover-place');
  assert.equal(place['font-weight'], '400', 'the place line is not bold');
});

test('r9: the location name is the bold headline under the cover, in the base and in the A and C themes', () => {
  assert.equal(rule(app, '.location-card-title')['font-weight'], '700');
  assert.match(browse, /\.card-body h2\.location-card-title[^{]*\{[^}]*font-weight:\s*700/);
  assert.doesNotMatch(app + browse, /location-cover-title/, 'the name no longer sits in the cover');
});

test('F8: the place selects stay on one line in the 641-720px band, in the base and in the A and C themes', () => {
  for (const [name, css] of [['app.css', app], ['browse.css', browse]]) {
    const blocks = [...css.matchAll(/\.filter-places\s*\{([^}]*)\}/g)].map(m => m[1]);
    const grids = blocks.map(b => /grid-template-columns:\s*([^;]+)/.exec(b)?.[1]).filter(Boolean);
    assert.ok(grids.length > 0, `${name} sets a grid for the place selects`);
    for (const columns of grids) {
      assert.match(columns, /repeat\(3,\s*minmax\(0,\s*1fr\)\)/, `${name}: three columns, not one per line`);
    }
  }
});
