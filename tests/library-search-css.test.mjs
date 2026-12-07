// Library search CSS rules checked against the shipped stylesheets: U14 (white title on dark location covers)
// and F8 (continent, country and city never stack one per line outside the Filters sheet).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, hex, rule } from './helpers/contrast.mjs';

const read = name => readFileSync(new URL(`../public/assets/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('app.css');
const browse = read('themes/browse.css');

test('U14: titles on dark location covers are white and clear AA on each cover', () => {
  const darkRule = /^([^{}]*\.location-cover-title[^{}]*)\{([^}]*)\}/gm;
  const found = [...app.matchAll(darkRule)].filter(m => /color:\s*#fff\b/.test(m[2]));
  assert.equal(found.length, 1, 'one rule gives dark-cover titles the white colour');
  const selectors = found[0][1].split(',').map(s => s.trim());
  const covers = { moss: rule(app, '.cover-moss').background, night: rule(app, '.cover-night').background, pine: rule(app, '.cover-pine').background, photo: rule(app, '.location-cover.has-photo').background };
  for (const [name, background] of Object.entries(covers)) {
    const base = name === 'photo' ? '.location-cover.has-photo' : `.cover-${name}`;
    for (const target of ['.location-cover-title', '.location-cover-title .card-link']) {
      assert.ok(selectors.includes(`${base} ${target}`), `${base} ${target} is white`);
    }
    assert.ok(contrast(hex('#fff'), hex(background)) >= 4.5, `white on ${name}: ${contrast(hex('#fff'), hex(background)).toFixed(2)}`);
  }
  for (const light of ['linen', 'sage', 'clay', 'paper']) {
    assert.ok(!selectors.some(s => s.startsWith(`.cover-${light} `)), `${light} keeps its dark title`);
  }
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
