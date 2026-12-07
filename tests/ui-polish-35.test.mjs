// Issue #35 polish: the stylesheet rules behind each item, read from the shipped CSS. Each test names the behaviour it
// protects (a state looks like itself, a value stays on one line), never a colour or wording that could change freely.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, hex } from './helpers/contrast.mjs';

const root = new URL('../', import.meta.url).pathname;
const read = name => readFileSync(root + 'public/assets/' + name, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = { app: read('app.css'), layout: read('themes/layout.css'), browse: read('themes/browse.css'), other: read('themes/other.css') };

/** Every rule as { selector, body, media }, media being the enclosing at-rule prelude or ''. */
function rules(source) {
  const found = [];
  const walk = (text, media) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const prelude = text.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
      const body = text.slice(open + 1, j - 1);
      if (prelude.startsWith('@media')) walk(body, prelude);
      else if (!prelude.startsWith('@')) found.push({ selector: prelude.replace(/\s+/g, ' '), body, media });
      i = j;
    }
  };
  walk(source, '');
  return found;
}
const decl = (body, property) => new RegExp('(?:^|;|\\s)' + property + '\\s*:\\s*([^;]+)').exec(body)?.[1].trim();
/** Rules whose selector list contains a selector matching \`pattern\`. */
const withSelector = (source, pattern) => rules(source).filter(r => r.selector.split(/,\s*(?![^(]*\))/).some(s => pattern.test(s)));
const both = suffix => new RegExp('^html\\[data-layout="[ac]"\\] ' + suffix + '$');
const variable = (source, name) => new RegExp(name + ':\\s*([^;]+);').exec(source)?.[1].trim();

test('#35 item 1: a Layout card shows hover only where a pointer can hover, and focus is its own ring, not the selected look', () => {
  const card = withSelector(css.layout, both('\\.layout-option:hover'));
  assert.ok(card.length >= 1);
  for (const r of card) assert.match(r.media, /\(hover:\s*hover\)/, 'a tap on a phone must not leave a hover look on the card');
  const pressedHover = withSelector(css.layout, both('\\.layout-option\\[aria-pressed="true"\\]:hover'));
  assert.ok(pressedHover.length >= 1, 'the selected card has its own hover rule');
  for (const r of pressedHover) assert.match(r.media, /\(hover:\s*hover\)/);

  const [focus] = withSelector(css.layout, both('\\.layout-option:focus-visible'));
  assert.ok(focus, 'a focus-visible rule for the card');
  assert.match(decl(focus.body, 'outline'), /var\(--focus\)/, 'the ring uses the theme focus colour');
  assert.equal(decl(focus.body, 'border-color'), undefined, 'focus does not borrow the selected border');
  assert.equal(decl(focus.body, 'background'), undefined, 'focus does not borrow the selected fill');
  const [blurred] = withSelector(css.layout, both('\\.layout-option:focus:not\\(:focus-visible\\)'));
  assert.ok(blurred, 'a pointer-focused card has no ring');
  assert.equal(decl(blurred.body, 'border-color'), undefined);

  const [base] = withSelector(css.layout, both('\\.layout-option'));
  assert.equal(decl(base.body, 'background'), 'var(--theme-paper)', 'an unselected card has no tint');
  // Only the chosen card is filled. Hover (chosen or not) and focus never set a fill, so they cannot pass for selection.
  const hoverStates = withSelector(css.layout, /\.layout-option(?:\[aria-pressed="true"\])?:hover/);
  assert.ok(hoverStates.length >= 2);
  for (const r of hoverStates) assert.equal(decl(r.body, 'background'), undefined, r.selector + ' sets no fill');
  const [pressed] = withSelector(css.layout, both('\\.layout-option\\[aria-pressed="true"\\]'));
  const pressedFill = decl(pressed.body, 'background');
  assert.ok(pressedFill && pressedFill !== decl(base.body, 'background'), 'the chosen card has its own tint');
  assert.notEqual(decl(pressed.body, 'border-color'), decl(base.body, 'border').split(' ').pop(), 'the chosen card has its own border colour');
  assert.ok(decl(pressed.body, 'box-shadow'), 'and an inset ring');
});

test('#35 item 1: the chosen Layout card has a tint and a visible mark that are not focus', () => {
  const [mark] = withSelector(css.layout, both('\\.layout-option-mark'));
  assert.ok(mark, 'a style for the selected mark');
  assert.notEqual(decl(mark.body, 'display'), 'none', 'the mark is shown');
  assert.ok(decl(mark.body, 'background'), 'the mark is a filled chip');
  const [focus] = withSelector(css.layout, both('\\.layout-option:focus-visible'));
  assert.equal(decl(focus.body, 'box-shadow'), undefined, 'focus stays a ring and never reuses the selected inset ring');
  const [pressed] = withSelector(css.layout, both('\\.layout-option\\[aria-pressed="true"\\]'));
  assert.equal(decl(pressed.body, 'outline'), undefined, 'selection is a border and mark, not an outline that focus also draws');
  assert.ok(contrast(hex(variable(css.layout, '--theme-accent-strong')), hex(variable(css.layout, '--theme-paper'))) >= 4.5, 'mark text is readable on its chip');
});

test('#35 item 2: the focus ring in layouts A and C is the theme green, with enough contrast on every surface', () => {
  assert.equal(variable(css.layout, '--focus'), 'var(--theme-accent-strong)');
  assert.equal(variable(css.other, '--o-focus'), 'var(--focus)');
  assert.equal(variable(css.app, '--focus'), 'var(--accent-strong)', 'Original shares the green ring');
  for (const [name, source] of Object.entries(css)) assert.doesNotMatch(source, /#1d5fa8/i, name + ' has no blue ring left');
  const green = hex(variable(css.layout, '--theme-accent-strong'));
  assert.ok(green[1] > green[0] && green[1] > green[2], 'the ring colour is a green');
  for (const surface of ['--theme-paper', '--theme-rail', '--theme-ground', '--theme-active']) {
    assert.ok(contrast(green, hex(variable(css.layout, surface))) >= 3, 'ring is visible on ' + surface);
  }
});

test('#35 item 3: the Library toolbar never clips the sort select or the search placeholder', () => {
  const [select] = withSelector(css.browse, both('\\.filter-selects \\.select')).filter(r => !r.media);
  assert.equal(decl(select.body, 'flex'), 'none', 'the select keeps the width of its longest option');
  assert.ok(decl(select.body, 'min-width'));
  const [search] = withSelector(css.browse, both('\\.filter-search')).filter(r => !r.media);
  assert.match(decl(search.body, 'min-width'), /220px/, 'the search box never shrinks below its placeholder');
  const phone = withSelector(css.browse, /\.filter-selects$/).filter(r => /max-width/.test(r.media));
  assert.ok(phone.length);
  for (const r of phone) assert.equal(decl(r.body, 'grid-template-columns'), 'minmax(0, 1fr)', 'one full-width column in both layouts, not a half-width cell');
});

test('#35 item 4: date cells stay on one line in every layout and width', () => {
  const dates = withSelector(css.browse, /\.row-col-date$/);
  assert.ok(dates.length >= 2);
  for (const r of dates) if (decl(r.body, 'white-space')) assert.equal(decl(r.body, 'white-space'), 'nowrap', r.selector + ' in ' + (r.media || 'base'));
  assert.ok(dates.some(r => /max-width/.test(r.media) && decl(r.body, 'white-space') === 'nowrap'), 'the phone rule sets it');
  const cells = withSelector(css.browse, both('\\.sermon-table td\\.tabular'));
  assert.equal(decl(cells[0].body, 'white-space'), 'nowrap');
});

test('#35 item 5: loading skeleton bars are visibly darker than the page and never fade out', () => {
  const bar = withSelector(css.browse, both('\\.skel-bar')).find(r => decl(r.body, 'height'));
  assert.equal(decl(bar.body, 'background'), 'var(--browse-skeleton)');
  const paper = hex(variable(css.layout, '--theme-paper'));
  assert.ok(contrast(hex(variable(css.browse, '--browse-skeleton')), paper) >= 1.25, 'bars stand out from the white rows');
  const pulse = /@keyframes skelPulse\s*\{[\s\S]*?50%\s*\{\s*opacity:\s*([\d.]+)/.exec(css.browse);
  assert.ok(Number(pulse[1]) >= 0.55, 'the pulse keeps the bars readable');
});

test('#35 item 6: the loading page fills the column its heading sits in', () => {
  const [fill] = withSelector(css.browse, both('\\.loading-page > \\.skeleton-list'));
  assert.equal(decl(fill.body, 'max-width'), 'none');
  assert.equal(decl(fill.body, 'margin'), '0');
});

test('#35 item 6: the loading rows stretch across the list instead of shrinking to their content and centring', () => {
  const [list] = withSelector(css.browse, both('\\.skeleton-list')).filter(r => decl(r.body, 'display') === 'block');
  assert.equal(decl(list.body, 'justify-items'), 'stretch', '.state centres its items, so the themed list must override it');
  assert.notEqual(decl(withSelector(css.app, /^\.state$/)[0].body, 'justify-items'), 'stretch', 'the base .state rule is what the override answers');
});

test('#35 item 10, 11: stacked phone tables left-align their values and always stack row actions', () => {
  const phone = rules(css.app).filter(r => /max-width:\s*720px/.test(r.media));
  const values = phone.find(r => /\.sermon-table td\.num/.test(r.selector));
  assert.equal(decl(values.body, 'text-align'), 'left', 'numbers and dates line up under their label');
  const actions = phone.find(r => r.selector === '.sermon-table .row-actions');
  assert.equal(decl(actions.body, 'flex-direction'), 'column', 'actions stack even when two would fit on one line');
  assert.equal(decl(actions.body, 'align-items'), 'stretch');
  const buttons = phone.find(r => r.selector === '.sermon-table .row-actions .btn');
  assert.equal(decl(buttons.body, 'width'), '100%');
});

test('#35 item 14: the Original header wordmark never wraps to a second line and stays visible on phones', () => {
  const [brand] = rules(css.app).filter(r => r.selector === '.brand-name' && !r.media);
  assert.equal(decl(brand.body, 'white-space'), 'nowrap');
  for (const r of rules(css.app).filter(r => /max-width/.test(r.media))) {
    for (const selector of r.selector.split(',').map(s => s.trim())) {
      if (selector === '.brand-text' || selector === '.brand-name') assert.notEqual(decl(r.body, 'display'), 'none', selector + ' is shown on a phone');
    }
  }
});

test('#35 items 8, 13: in C a browse page and the state cards share the column and top spacing of the toolbar', () => {
  const [top] = withSelector(css.browse, /^html\[data-layout="c"\] \.browse-page$/);
  assert.ok(top && decl(top.body, 'padding-top'), 'C pages get top padding');
  assert.equal(withSelector(css.browse, /^html\[data-layout="a"\] \.browse-page$/).length, 0, 'A already has it from main');
  const column = rules(css.browse).find(r => r.selector === 'html[data-layout="c"] :is(.browse-page, .search-page, .settings)' && decl(r.body, 'max-width'));
  const width = decl(column.body, 'max-width');
  const cards = rules(css.browse).filter(r => /^html\[data-layout="c"\] \.state-panel, html\[data-layout="c"\] \.skeleton-list$/.test(r.selector));
  assert.equal(cards.length, 1);
  assert.equal(decl(cards[0].body, 'max-width'), width, 'state cards are as wide as the toolbar');
  const source = css.browse;
  assert.ok(source.indexOf(cards[0].selector) > source.indexOf('html[data-layout="a"] .state-panel, html[data-layout="c"] .state-panel {'), 'it comes after the base rule, so it wins');
});

/** Whether a rule's media query applies at a viewport width (rules with no width query always apply). */
const widthApplies = (media, width) => {
  const max = /max-width:\s*(\d+)px/.exec(media), min = /min-width:\s*(\d+)px/.exec(media);
  return (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
};
/** Specificity as [classes and attributes, elements], enough to order the selectors this test meets. */
const specificity = selector => [(selector.match(/\.[\w-]+|\[[^\]]*\]/g) || []).length, (selector.match(/(^|[\s>])(html|td|th)\b/g) || []).length];
/** The text-align a cell gets at a width: the matching rule with the highest specificity, the later one on a tie, as the browser picks. */
function cascadedAlign(width, pattern) {
  let winner = null;
  for (const source of Object.values(css)) {
    for (const r of rules(source)) {
      const value = decl(r.body, 'text-align');
      if (!value || !widthApplies(r.media, width)) continue;
      for (const selector of r.selector.split(/,\s*(?![^(]*\))/).map(s => s.trim())) {
        if (!pattern.test(selector)) continue;
        const spec = specificity(selector);
        // Later rules come later in the loop, so an equal specificity replaces the earlier winner.
        const beats = !winner || spec[0] > winner.spec[0] || (spec[0] === winner.spec[0] && spec[1] >= winner.spec[1]);
        if (beats) winner = { spec, value, selector };
      }
    }
  }
  return winner;
}

test('#35 U31: a Settings role matrix value is left-aligned at phone width in every layout, and stays centred on the desktop table', () => {
  const value = /\.(sermon-table|abilities)\s+td$/;
  for (const width of [390, 640]) {
    const won = cascadedAlign(width, value);
    assert.equal(won?.value, 'left', `at ${width}px the rule that wins for a value is ${won?.selector}: ${won?.value}`);
  }
  assert.equal(cascadedAlign(1280, value)?.value, 'center', 'the desktop table keeps its centred values');
});

test('#35 U32: the Original loading skeleton has the fill and pulse of the side-rail and top-bar bars, and shows on the Original page', () => {
  const [card] = withSelector(css.app, /^\.skeleton-card$/);
  assert.equal(decl(card.body, 'background'), variable(css.browse, '--browse-skeleton'), 'the same flat fill, not a gradient that lightens to white');
  assert.match(decl(card.body, 'animation'), /^skelPulse\b/, 'the same pulse as the bars, not a shimmer');
  assert.ok(contrast(hex(variable(css.browse, '--browse-skeleton')), hex(variable(css.app, '--background'))) >= 1.25, 'visible on the Original page background');
});

const J = name => new URL('../public/assets/js/' + name, import.meta.url).href;

test('the No location card says how many of its sermons were never preached, so its sermon and preaching counts can differ', async () => {
  const { fallbackLocation, placeSubtitle } = await import(J('locations-model.js'));
  const counted = (eventless, sermons = 2, events = 1) => placeSubtitle(fallbackLocation({ sermon_count: sermons, event_count: events, eventless_sermon_count: eventless }));
  const none = counted(0, 1, 1);
  assert.notEqual(counted(1), none, 'an event-less sermon shows up in the subtitle');
  assert.ok(counted(1).includes('1'), 'with its number');
  assert.ok(counted(3, 5, 2).includes('3'), 'and a different number when there are more');
  assert.equal(counted(0), none, 'no event-less sermon, no extra text');
  assert.equal(placeSubtitle({ id: 'x', city: 'Manila', country: 'Philippines', eventless_sermon_count: 4 }), 'Manila, Philippines', 'a real location is untouched');
});
