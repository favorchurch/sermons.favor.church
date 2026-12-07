import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_FILTERS } from '../public/assets/js/locations-model.js';
import { COMPACT_QUERY, libraryPage } from '../public/assets/js/views/library.js';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';

const place = (id, display_name, country, city, sermon_count = 0) => ({
  id, display_name, country, city, sermon_count, event_count: sermon_count, aliases: [], isFallback: false,
  last_preached_on: null, last_date_precision: 'unknown'
});
const PLACES = [
  place('manila', 'Riverbend Chapel', 'Philippines', 'Manila', 4),
  place('cebu', 'Harbor Hall', 'the Philippines', 'Cebu', 7),
  place('seoul', 'Hilltop Center', 'South Korea', 'Seoul', 2),
  place('brisbane', 'Lakeside Hall', 'Australia', 'Brisbane', 9)
];
const byId = (root, id) => one(root, e => e.getAttribute('id') === id, 'no element #' + id);
const maybeById = (root, id) => all(root, e => e.getAttribute('id') === id)[0] || null;
const names = page => all(page, e => e.hasAttribute('data-location-card')).map(card => textOf(one(card, e => e.hasClass('card-link'))));
const choose = (select, value) => { select.value = value; select.dispatch('change', { target: select }); };
const SHEET = 'library-filter-sheet';

/** A matchMedia stand-in: `set(true)` is a phone, `set(false)` a wide screen, and it tells the page about the change. */
function installMedia(matches) {
  const listeners = new Set();
  const mq = {
    matches, query: null,
    listeners,
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
    set(next) { mq.matches = next; for (const fn of [...listeners]) fn({ matches: next }); }
  };
  globalThis.matchMedia = query => { mq.query = query; return mq; };
  return mq;
}
const cleanup = () => { delete globalThis.document; delete globalThis.matchMedia; };

function mountPage({ compact = true, view = 'covers', state = {}, ctx = {} } = {}) {
  globalThis.document = new FakeDocument();
  const mq = installMedia(compact);
  const calls = { filters: [], archived: [] };
  const full = {
    role: 'owner', items: [], events: [], places: PLACES, fallback: { event_count: 0, sermon_count: 0, eventless_sermon_count: 0 },
    locationQuery: '', locationSort: undefined, includeArchived: false, ...state
  };
  const page = libraryPage({
    state: full, view, announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {},
    setLocationFilters: filters => calls.filters.push({ ...filters }),
    setIncludeArchived: on => { calls.archived.push(on); full.includeArchived = on; },
    ...ctx
  });
  globalThis.document.body.append(page);
  const button = byId(page, 'library-filters-button');
  // The sheet joins the page when the Filters button opens it, so it is looked up after the click and kept.
  const mounted = { page, state: full, calls, mq, button, badge: byId(page, 'library-filters-count'), sheet: null };
  mounted.open = () => { button.dispatch('click'); mounted.sheet = byId(page, SHEET); return mounted.sheet; };
  return mounted;
}
const sheetButtons = sheet => all(sheet, e => e.tag === 'button' || e.tag === 'select' || e.tag === 'input');

test('the view switch is three icon-only buttons, each named by an aria-label and a title, with the open view aria-pressed', () => {
  try {
    for (const [view, label] of [['covers', 'Covers'], ['rows', 'Quick rows'], ['table', 'Table']]) {
      const { page } = mountPage({ compact: false, view });
      const buttons = all(page, e => e.hasAttribute('data-view-option'));
      assert.deepEqual(buttons.map(b => b.getAttribute('aria-label')), ['Covers', 'Quick rows', 'Table']);
      assert.deepEqual(buttons.map(b => b.getAttribute('title')), ['Covers', 'Quick rows', 'Table']);
      for (const b of buttons) {
        assert.equal(b.tag, 'button');
        assert.equal(textOf(b).trim(), '', 'no visible text: the icon is the label');
        assert.ok(all(b, e => e.tag === 'svg').length === 1, 'one icon');
      }
      assert.deepEqual(buttons.map(b => b.getAttribute('aria-pressed')), buttons.map(b => String(b.getAttribute('data-view-option') === view)), view);
      assert.equal(buttons.find(b => b.getAttribute('aria-pressed') === 'true').getAttribute('aria-label'), label);
      assert.equal(one(page, e => e.hasClass('view-switcher')).getAttribute('role'), 'group');
    }
  } finally { cleanup(); }
});

test('the search box asks for locations, at any width', () => {
  try {
    for (const compact of [true, false]) {
      const { page } = mountPage({ compact });
      const search = byId(page, 'location-search');
      assert.equal(search.getAttribute('placeholder'), 'Search locations');
      assert.equal(textOf(one(page, e => e.tag === 'label' && e.getAttribute('for') === 'location-search')), 'Search locations');
    }
  } finally { cleanup(); }
});

test('r8: the Locations | Everything toggle adds no line on a phone: it sits inside the search box, beside the Filters button in one row', () => {
  try {
    const mode = page => one(page, e => e.getAttribute('aria-label') === 'Search in');
    const phone = mountPage({ compact: true });
    const wrap = one(phone.page, e => e.hasClass('search-input-wrap'));
    assert.equal(mode(phone.page).parent, wrap, 'on a phone the toggle is inside the search box');
    const row = one(phone.page, e => e.hasClass('filter-left'));
    assert.equal(row.children.length, 2, 'the row holds two things');
    assert.ok(row.children[0].hasClass('search-input-wrap') && row.children[1].hasClass('filters-btn'), 'the box and the Filters button only');
    for (const b of all(mode(phone.page), e => e.hasAttribute('data-search-mode'))) {
      assert.ok(b.getAttribute('aria-label'), 'icon-only on a phone, so each button is named by aria-label');
      assert.equal(all(b, e => e.tag === 'svg').length, 1);
    }
    assert.ok(all(phone.page, e => e.hasAttribute('data-view-option')).every(b => !row.children.includes(b)), 'the view icons stay out of the search row');
    phone.mq.set(false);
    const wide = mode(phone.page);
    assert.equal(wide.parent, one(phone.page, e => e.hasClass('filter-left')), 'on a wide screen it sits beside the box');
    phone.mq.set(true);
    assert.equal(mode(phone.page).parent, wrap, 'and moves back inside on a phone');
    assert.equal(all(phone.page, e => e.getAttribute('aria-label') === 'Search in').length, 1, 'never duplicated');
  } finally { cleanup(); }
});

test('r8: continent, country and city stay on one line on a wide screen and in the Filters sheet on a phone', () => {
  try {
    const wide = mountPage({ compact: false });
    const places = one(wide.page, e => e.hasClass('filter-places'));
    assert.deepEqual(all(places, e => e.tag === 'select').map(s => s.getAttribute('id')), ['location-filter-continent', 'location-filter-country', 'location-filter-city'], 'one row of three selects');
    const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
    assert.match(css, /\.filter-places \{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap;/, 'a flex row on desktop');
    assert.ok(!/filter-places[^}]*grid-template-columns[^}]*\}\s*\.filter-places \.select \{ width: auto/.test(css));
    const phone = mountPage({ compact: true });
    assert.equal(all(phone.page, e => e.hasClass('filter-places'))[0].children.length, 0, 'nothing stacked on the page: the selects wait in the sheet');
  } finally { cleanup(); }
});

test('the Filters button counts the controls that are off their default, and hides its count at zero', () => {
  try {
    const { page, button, badge, state } = mountPage({ compact: false });
    assert.equal(button.getAttribute('aria-label'), 'Filters');
    assert.equal(button.getAttribute('data-action'), 'open-filters', 'the hook the visual states use');
    assert.equal(badge.hasAttribute('hidden'), true, 'no count at 0');
    choose(byId(page, 'location-filter-continent'), 'asia');
    assert.equal(textOf(badge), '1');
    assert.equal(badge.hasAttribute('hidden'), false);
    assert.equal(button.getAttribute('aria-label'), 'Filters, 1 active');
    choose(byId(page, 'location-filter-country'), 'philippines');
    assert.equal(textOf(badge), '2');
    choose(byId(page, 'location-sort'), 'name');
    assert.equal(textOf(badge), '3', 'a sort other than the default counts');
    choose(byId(page, 'location-sort'), 'sermons');
    assert.equal(textOf(badge), '2', 'back to the default sort stops counting');
    choose(byId(page, 'location-filter-continent'), '');
    assert.equal(textOf(badge), '1', 'the country is still picked');
    choose(byId(page, 'location-filter-country'), '');
    assert.equal(textOf(badge), '0');
    assert.equal(badge.hasAttribute('hidden'), true);
    assert.equal(button.getAttribute('aria-label'), 'Filters', 'the name drops its count too');
    assert.deepEqual(state.locationFilters, NO_FILTERS);
  } finally { cleanup(); }
  try {
    const { badge, button } = mountPage({ compact: false, state: { includeArchived: true } });
    assert.equal(textOf(badge), '1', 'Include archived counts');
    assert.equal(button.getAttribute('aria-label'), 'Filters, 1 active');
  } finally { cleanup(); }
});

test('on a phone the sort, archived and place controls sit in the sheet, and the page holds only the search and the Filters button', () => {
  try {
    const { page, mq, open } = mountPage();
    assert.equal(mq.query, COMPACT_QUERY);
    assert.equal(COMPACT_QUERY, '(max-width: 640px)');
    assert.equal(maybeById(page, SHEET), null, 'a closed sheet is not on the page');
    const sheet = open();
    const inSheet = id => maybeById(sheet, id);
    for (const id of ['location-sort', 'include-archived', 'location-filter-continent', 'location-filter-country', 'location-filter-city', 'library-filters-clear']) {
      assert.ok(inSheet(id), id + ' is in the sheet');
    }
    assert.equal(maybeById(page, 'location-filter-clear'), null, 'the places row Clear filters is replaced by the sheet Clear all');
    const bar = one(page, e => e.hasClass('filter-bar'));
    assert.equal(all(bar, e => e.tag === 'select').length, 0, 'no selects in the bar');
    assert.ok(maybeById(bar, 'location-search') && maybeById(bar, 'library-filters-button'), 'one row: search and Filters');
    // The title row carries the view switch beside Add preaching, so the list starts high on the screen.
    assert.equal(all(one(page, e => e.hasClass('page-head-actions')), e => e.hasAttribute('data-view-option')).length, 3);
  } finally { cleanup(); }
});

test('on a wide screen the controls stay where they were and the sheet holds none of them', () => {
  try {
    const { page, open } = mountPage({ compact: false });
    const sheet = open();
    assert.equal(all(sheet, e => e.tag === 'select').length, 0);
    assert.equal(all(sheet, e => e.tag === 'input').length, 0);
    const bar = one(page, e => e.hasClass('filter-bar'));
    assert.ok(maybeById(bar, 'location-sort') && maybeById(bar, 'include-archived'));
    assert.ok(maybeById(page, 'location-filter-clear') && maybeById(page, 'location-filter-continent'));
    assert.equal(all(one(page, e => e.hasClass('filter-right')), e => e.hasAttribute('data-view-option')).length, 3, 'the view switch stays in the toolbar');
  } finally { cleanup(); }
});

test('the Filters button opens a modal dialog named by its title, with focus on the title', () => {
  try {
    const { button, open, page } = mountPage();
    assert.equal(button.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(button.getAttribute('aria-controls'), SHEET);
    const sheet = open();
    assert.equal(sheet.open, true);
    assert.equal(sheet.tag, 'dialog');
    assert.equal(sheet.getAttribute('role'), 'dialog');
    assert.equal(sheet.getAttribute('aria-modal'), 'true');
    const title = byId(sheet, sheet.getAttribute('aria-labelledby'));
    assert.equal(textOf(title), 'Filters');
    assert.equal(globalThis.document.activeElement, title);
    assert.ok(sheet.isConnected && page.isConnected);
    assert.deepEqual(all(sheet, e => e.tag === 'label' && e.hasClass('sheet-label')).map(textOf), ['Sort by', 'Continent', 'Country', 'City']);
    assert.ok(all(sheet, e => e.tag === 'label').some(e => /Include archived/.test(textOf(e))));
    assert.equal(textOf(byId(sheet, 'library-filters-clear')), 'Clear all');
  } finally { cleanup(); }
});

test('Tab and Shift+Tab stay inside the open sheet', () => {
  try {
    const { open } = mountPage();
    const sheet = open();
    const items = sheetButtons(sheet).filter(e => !e.hasAttribute('disabled'));
    assert.ok(items.length >= 7, 'close, sort, archived, three place selects, Clear all and Show');
    const last = items.at(-1), first = items[0];
    assert.equal(first.getAttribute('data-action'), 'close-filters');
    assert.equal(last.getAttribute('data-action'), 'apply-filters');
    let prevented = 0;
    last.focus();
    sheet.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault() { prevented++; } });
    assert.equal(globalThis.document.activeElement, first, 'Tab on the last control wraps to the first');
    sheet.dispatch('keydown', { key: 'Tab', shiftKey: true, preventDefault() { prevented++; } });
    assert.equal(globalThis.document.activeElement, last, 'Shift+Tab on the first control wraps to the last');
    assert.equal(prevented, 2);
    items[2].focus();
    sheet.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault() { prevented++; } });
    assert.equal(prevented, 2, 'a Tab in the middle is left to the browser');
    // Focus starts on the title, which is not a tab stop: Shift+Tab from it must still wrap, Tab from it goes to the first control.
    const title = byId(sheet, sheet.getAttribute('aria-labelledby'));
    assert.equal(items.includes(title), false, 'the title is not in the tab order');
    title.focus();
    sheet.dispatch('keydown', { key: 'Tab', shiftKey: true, preventDefault() { prevented++; } });
    assert.equal(globalThis.document.activeElement, last, 'Shift+Tab from the title wraps to the last control');
    assert.equal(prevented, 3);
    title.focus();
    sheet.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault() { prevented++; } });
    assert.equal(prevented, 3, 'Tab from the title is left to the browser');
  } finally { cleanup(); }
});

test('Escape, the backdrop, Close and Show all close the sheet, and focus returns to the Filters button each time', () => {
  try {
    const { open, button, page, state } = mountPage();
    let sheet = null;
    const closers = {
      Escape: () => sheet.dispatch('keydown', { key: 'Escape' }),
      backdrop: () => sheet.dispatch('click', { target: sheet }),
      Close: () => one(sheet, e => e.getAttribute('data-action') === 'close-filters').dispatch('click'),
      Show: () => one(sheet, e => e.getAttribute('data-action') === 'apply-filters').dispatch('click')
    };
    for (const [name, close] of Object.entries(closers)) {
      sheet = open();
      assert.equal(sheet.open, true, name + ': open');
      assert.equal(state.filterSheetOpen, true, name + ': the page remembers the sheet is open');
      close();
      assert.equal(sheet.open, false, name + ': closed');
      assert.equal(state.filterSheetOpen, false, name + ': the page forgets it, so a redraw does not reopen it');
      assert.equal(globalThis.document.activeElement, button, name + ': focus is back on the button');
      assert.equal(button.hasAttribute('data-focus-return'), true, name + ': the return ring is drawn');
      assert.equal(sheet.isConnected, false, name + ': a closed sheet leaves the page');
    }
    sheet = open();
    const panel = one(sheet, e => e.hasClass('filter-sheet-panel'));
    sheet.dispatch('click', { target: panel });
    sheet.dispatch('click', { target: byId(sheet, 'location-sort') });
    assert.equal(sheet.open, true, 'a click that lands inside the sheet does not close it');
    assert.ok(page.isConnected);
  } finally { cleanup(); }
});

test('a filter chosen in the sheet applies at once, shows on the button, and Clear all puts sort, archived and places back', () => {
  try {
    const { page, open, state, calls, badge, button } = mountPage({ state: { includeArchived: true } });
    const sheet = open();
    const done = one(sheet, e => e.getAttribute('data-action') === 'apply-filters');
    assert.equal(textOf(done), 'Show 4 locations');
    choose(byId(sheet, 'location-filter-continent'), 'asia');
    assert.deepEqual(names(page), ['Harbor Hall', 'Riverbend Chapel', 'Hilltop Center']);
    assert.equal(textOf(done), 'Show 3 locations');
    choose(byId(sheet, 'location-filter-country'), 'philippines');
    choose(byId(sheet, 'location-sort'), 'name');
    assert.deepEqual(names(page), ['Harbor Hall', 'Riverbend Chapel']);
    assert.deepEqual(calls.filters.at(-1), { continent: 'asia', country: 'philippines', city: '' });
    assert.equal(textOf(badge), '4', 'continent, country, sort and archived');
    assert.equal(button.getAttribute('aria-label'), 'Filters, 4 active');

    byId(sheet, 'library-filters-clear').dispatch('click');
    assert.deepEqual(calls.filters.at(-1), NO_FILTERS);
    assert.equal(state.locationSort, 'sermons', 'sort is back to the default');
    assert.equal(byId(sheet, 'location-sort').value, 'sermons');
    assert.deepEqual(calls.archived, [false], 'Include archived is turned off');
    assert.equal(names(page).length, 4);
    assert.equal(textOf(done), 'Show 4 locations');
    assert.equal(globalThis.document.activeElement, byId(sheet, 'location-sort'), 'focus stays in the sheet');
    assert.equal(sheet.open, true, 'Clear all leaves the sheet open');
  } finally { cleanup(); }
  try {
    const { open, badge, state } = mountPage();
    const sheet = open();
    choose(byId(sheet, 'location-filter-continent'), 'oceania');
    assert.equal(textOf(badge), '1');
    byId(sheet, 'library-filters-clear').dispatch('click');
    assert.equal(badge.hasAttribute('hidden'), true, 'hidden at 0');
    assert.equal(byId(globalThis.document.body, 'library-filters-button').getAttribute('aria-label'), 'Filters');
    assert.deepEqual(state.locationFilters, NO_FILTERS);
  } finally { cleanup(); }
});

test('filters stay set through a search and clearing it, and through leaving the page and coming back', () => {
  try {
    const first = mountPage();
    const sheet = first.open();
    choose(byId(sheet, 'location-filter-continent'), 'asia');
    const search = byId(first.page, 'location-search');
    search.value = 'harbor';
    search.dispatch('input', { target: search });
    assert.deepEqual(names(first.page), ['Harbor Hall']);
    search.value = '';
    search.dispatch('input', { target: search });
    assert.deepEqual(names(first.page), ['Harbor Hall', 'Riverbend Chapel', 'Hilltop Center'], 'the filter survives the search');
    assert.equal(textOf(first.badge), '1');
    // Leaving and returning draws a new page from the same state (and the address, in the app).
    const back = mountPage({ state: { locationFilters: first.state.locationFilters, locationSort: 'name' } });
    assert.equal(textOf(back.badge), '2', 'the continent and the sort come back');
    assert.deepEqual(names(back.page), ['Harbor Hall', 'Hilltop Center', 'Riverbend Chapel']);
  } finally { cleanup(); }
});

test('a page drawn while the sheet was open (Include archived reloads the counts) opens it again where the person was', async () => {
  try {
    const { page, state } = mountPage({ state: { filterSheetOpen: true, filterSheetFocus: 'location-sort' } });
    await Promise.resolve();
    const sheet = byId(page, SHEET);
    assert.equal(sheet.open, true);
    assert.equal(globalThis.document.activeElement, byId(sheet, 'location-sort'));
    assert.equal(state.filterSheetOpen, true);
  } finally { cleanup(); }
  try {
    const { page, state } = mountPage({ compact: false, state: { filterSheetOpen: true } });
    await Promise.resolve();
    assert.equal(maybeById(page, SHEET), null, 'a wide screen has no sheet to reopen');
    assert.equal(state.filterSheetOpen, false);
  } finally { cleanup(); }
});

test('crossing the phone breakpoint moves the controls between the bar and the sheet, and closes an open sheet on the way out', () => {
  try {
    const { page, mq, open } = mountPage();
    const sheet = open();
    assert.ok(maybeById(sheet, 'location-sort'));
    choose(byId(sheet, 'location-filter-continent'), 'asia');
    mq.set(false);
    assert.equal(sheet.open, false, 'the sheet closes when the screen grows');
    assert.ok(maybeById(one(page, e => e.hasClass('filter-bar')), 'location-sort'), 'the sort is back in the bar');
    assert.equal(byId(page, 'location-filter-continent').value, 'asia', 'the same control, still set');
    assert.equal(all(page, e => e.getAttribute('id') === 'location-sort').length, 1, 'one set of ids at any width');
    mq.set(true);
    assert.ok(maybeById(sheet, 'location-sort'), 'back on a phone the sort is in the sheet');
    assert.equal(maybeById(page, 'location-sort'), null, 'and not in the bar');
    assert.equal(maybeById(page, 'location-filter-clear'), null);
    assert.equal(byId(open(), 'location-filter-continent').value, 'asia', 'still set');
  } finally { cleanup(); }
});

test('a viewer has no New location button on either layout, and the view switch still sits in the title row on a phone', () => {
  try {
    for (const compact of [true, false]) {
      const { page } = mountPage({ compact, state: { role: 'viewer' } });
      assert.equal(all(page, e => e.getAttribute('data-action') === 'new-location').length, 0);
      assert.doesNotMatch(textOf(page), /null|undefined/);
      assert.equal(all(page, e => e.hasAttribute('data-view-option')).length, 3);
      assert.match(textOf(one(page, e => e.hasClass('page-head-actions'))), /View-only access/);
    }
  } finally { cleanup(); }
});

test('a redrawn Library stops the old page listening for width changes, so listeners do not pile up', () => {
  try {
    globalThis.document = new FakeDocument();
    const mq = installMedia(true);
    const draw = () => libraryPage({
      state: { role: 'owner', items: [], events: [], places: PLACES, fallback: { event_count: 0, sermon_count: 0, eventless_sermon_count: 0 }, locationQuery: '' },
      view: 'covers', announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {}, setLocationFilters() {}
    });
    for (let i = 0; i < 5; i++) globalThis.document.body.append(draw());
    assert.equal(mq.listeners.size, 1, 'only the newest page listens');
  } finally { cleanup(); }
});

test('a click on a view icon asks for that view', () => {
  try {
    const views = [];
    const { page } = mountPage({ compact: false, ctx: { setLocationView: view => views.push(view) } });
    for (const view of ['rows', 'table', 'covers']) one(page, e => e.getAttribute('data-view-option') === view).dispatch('click');
    assert.deepEqual(views, ['rows', 'table', 'covers']);
  } finally { cleanup(); }
});

test('the sheet remembers the control in use, and the Include archived switch records itself for browsers that do not focus a tapped checkbox', async () => {
  try {
    const first = mountPage();
    const sheet = first.open();
    sheet.dispatch('focusin', { target: byId(sheet, 'location-filter-country') });
    assert.equal(first.state.filterSheetFocus, 'location-filter-country');
    byId(sheet, 'include-archived').dispatch('change', { target: { checked: true } });
    assert.deepEqual(first.calls.archived, [true]);
    assert.equal(first.state.filterSheetFocus, 'include-archived', 'no focusin fired, but the redraw still returns to the switch');
    // The redraw: a new page from the same state opens the sheet on that switch.
    const again = mountPage({ state: first.state });
    await Promise.resolve();
    const reopened = byId(again.page, SHEET);
    assert.equal(reopened.open, true);
    assert.equal(globalThis.document.activeElement, byId(reopened, 'include-archived'));
  } finally { cleanup(); }
});

test('Clear filters in the no-match message puts focus on the search box on a phone, where the selects are not on the page', () => {
  try {
    const { page, state } = mountPage({ state: { locationFilters: { continent: 'oceania', country: '', city: '' } } });
    const search = byId(page, 'location-search');
    search.value = 'riverbend';
    search.dispatch('input', { target: search });
    assert.equal(names(page).length, 0);
    all(one(page, e => e.hasClass('state-empty')), e => e.tag === 'button').find(e => textOf(e).trim() === 'Clear filters').dispatch('click');
    assert.deepEqual(names(page), ['Riverbend Chapel']);
    // ok(a === b), not equal(a, b): a failed equal on two fake elements prints their whole circular trees and never finishes.
    assert.ok(globalThis.document.activeElement === search, 'focus lands on something that is on the page');
    assert.deepEqual(state.locationFilters, NO_FILTERS);
  } finally { cleanup(); }
});

test('a Library page that has left the document stops listening for width changes', () => {
  try {
    const { page, mq } = mountPage();
    assert.equal(mq.listeners.size, 1);
    page.remove();
    mq.set(false);
    assert.equal(mq.listeners.size, 0, 'the first change after the page is gone drops the listener');
  } finally { cleanup(); }
});

test('phone CSS folds the Locations to complete link under the title, out of the flow, so it adds no row above the first card', () => {
  const css = readFileSync(new URL('../public/assets/themes/browse.css', import.meta.url), 'utf8');
  const phone = css.split('@media (max-width: 640px) {').slice(1).map(part => part.slice(0, part.indexOf('\n}\n'))).find(part => part.includes('.complete-row'));
  assert.ok(phone, 'a 640px block styles .complete-row');
  assert.match(phone, /\.library \.complete-row[^{]*\{[^}]*position: absolute/, 'the link row leaves the flow');
  assert.match(phone, /\.library \.complete-link[^{]*\{[^}]*height: 18px/, 'the link is one slim line');
  const reach = /\.complete-link::after[^{]*\{[^}]*inset: -(\d+)px -?\d+px 0 0/.exec(phone);
  assert.ok(reach, 'the tap area grows upward only, over the title: the search box sits just below the link');
  assert.ok(18 + Number(reach[1]) >= 44, 'the tap area is at least 44px tall');
  assert.match(phone, /\.complete-link::before[^{]*\{[^}]*content: "To complete"/, 'the short label');
  assert.match(phone, /\.complete-link \.ic[^{]*\{[^}]*display: none/, 'no pin, so the label and badge fit left of the actions');
  assert.ok(!phone.replace(/:not\(\.complete-count\)/g, '').includes('.complete-count'), 'no rule targets the count badge, so it stays');
});
