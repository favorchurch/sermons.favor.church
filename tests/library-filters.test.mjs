import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { createApp } from '../public/assets/js/app.js';
import { createApi } from '../public/assets/js/api.js';
import { continentOf, countryInfo } from '../public/assets/js/countries.js';
import {
  DEFAULT_LOCATION_SORT, LOCATION_SORTS, NO_FILTERS, UNKNOWN_FILTER, filterAndSortLocations, locationFacets, locationFilterOptions
} from '../public/assets/js/locations-model.js';
import { hrefFor, libraryHref, parseRoute } from '../public/assets/js/router.js';
import { libraryPage } from '../public/assets/js/views/library.js';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';

const place = (id, display_name, country, city, sermon_count = 0, event_count = sermon_count, extra = {}) => ({
  id, display_name, country, city, sermon_count, event_count, aliases: [], isFallback: false,
  last_preached_on: null, last_date_precision: 'unknown', ...extra
});
const PLACES = [
  place('manila', 'Riverbend Chapel', 'Philippines', 'Manila', 4),
  place('cebu', 'Harbor Hall', 'the Philippines', 'Cebu', 7),
  place('seoul', 'Hilltop Center', 'South Korea', 'Seoul', 2),
  place('brisbane', 'Lakeside Hall', 'Australia', 'Brisbane', 9),
  place('atlantis', 'Deep Sea Hall', 'Atlantis', 'Poseidonis', 1),
  place('nowhere', 'Camp Hall', null, null, 3)
];
const ids_ = list => list.map(p => p.id).join(',');

test('a country resolves to its continent, whatever the spelling, and an unknown country has none', () => {
  assert.equal(continentOf('Philippines'), 'Asia');
  assert.equal(continentOf('  the PHILIPPINES '), 'Asia');
  assert.equal(continentOf('PH'), 'Asia');
  assert.equal(continentOf('Australia'), 'Oceania');
  assert.equal(continentOf('USA'), 'North America');
  assert.equal(continentOf('Brazil'), 'South America');
  assert.equal(continentOf('Nigeria'), 'Africa');
  assert.equal(continentOf('Germany'), 'Europe');
  assert.equal(continentOf("Côte d'Ivoire"), 'Africa');
  assert.equal(continentOf('Atlantis'), null);
  assert.equal(continentOf(''), null);
  assert.equal(continentOf(null), null);
  assert.deepEqual(countryInfo('Atlantis'), { name: 'Atlantis', continent: null }, 'an unknown country keeps its own text');
  assert.equal(countryInfo('ph').name, 'Philippines', 'a code is shown as the country name');
});

test('a location with no country, no city or an unrecognised country sits under Unknown at that level', () => {
  const facets = place => Object.fromEntries(Object.entries(locationFacets(place)).map(([level, f]) => [level, f.value]));
  assert.deepEqual(facets(place('a', 'A', 'Philippines', 'Manila')), { continent: 'asia', country: 'philippines', city: 'manila' });
  assert.deepEqual(facets(place('b', 'B', 'Atlantis', 'Poseidonis')), { continent: UNKNOWN_FILTER, country: 'atlantis', city: 'poseidonis' });
  assert.deepEqual(facets(place('c', 'C', null, null)), { continent: UNKNOWN_FILTER, country: UNKNOWN_FILTER, city: UNKNOWN_FILTER });
  assert.deepEqual(facets(place('d', 'D', 'Philippines', '  ')), { continent: 'asia', country: 'philippines', city: UNKNOWN_FILTER });
});

test('filter options list only what the locations hold, narrow as a continent and country are chosen, and put Unknown last', () => {
  const labels = options => options.map(o => o.label);
  const none = locationFilterOptions(PLACES, NO_FILTERS);
  assert.deepEqual(labels(none.options.continent), ['Asia', 'Oceania', 'Unknown']);
  assert.deepEqual(labels(none.options.country), ['Atlantis', 'Australia', 'Philippines', 'South Korea', 'Unknown'], 'the same country spelled two ways is one option');
  assert.equal(none.options.country.find(o => o.label === 'Philippines').count, 2);

  const asia = locationFilterOptions(PLACES, { ...NO_FILTERS, continent: 'asia' });
  assert.deepEqual(labels(asia.options.country), ['Philippines', 'South Korea']);
  assert.deepEqual(labels(asia.options.city), ['Cebu', 'Manila', 'Seoul']);

  const philippines = locationFilterOptions(PLACES, { continent: 'asia', country: 'philippines', city: '' });
  assert.deepEqual(labels(philippines.options.city), ['Cebu', 'Manila']);

  const unknown = locationFilterOptions(PLACES, { continent: UNKNOWN_FILTER, country: '', city: '' });
  assert.deepEqual(labels(unknown.options.country), ['Atlantis', 'Unknown'], 'Unknown continent holds the unrecognised country and the location without one');
});

test('a selection that no longer fits its parent is dropped, so a stale address cannot hide every location', () => {
  assert.deepEqual(
    locationFilterOptions(PLACES, { continent: 'oceania', country: 'philippines', city: 'manila' }).filters,
    { continent: 'oceania', country: '', city: '' }, 'a country outside the chosen continent is cleared along with its city');
  assert.deepEqual(
    locationFilterOptions(PLACES, { continent: 'europe', country: '', city: '' }).filters,
    NO_FILTERS, 'a continent no location is in is cleared');
  assert.deepEqual(
    locationFilterOptions(PLACES, { continent: 'asia', country: 'philippines', city: 'seoul' }).filters,
    { continent: 'asia', country: 'philippines', city: '' }, 'a city outside the chosen country is cleared');
  assert.deepEqual(
    locationFilterOptions(PLACES, { continent: '', country: 'south korea', city: '' }).filters,
    { continent: '', country: 'south korea', city: '' }, 'a country can be chosen without a continent');
});

test('filters combine with each other and the name search, and every location shows with no filter', () => {
  assert.equal(filterAndSortLocations(PLACES, {}).length, PLACES.length, 'all locations by default');
  assert.equal(ids_(filterAndSortLocations(PLACES, { filters: { ...NO_FILTERS, continent: 'asia' } })), 'cebu,manila,seoul');
  assert.equal(ids_(filterAndSortLocations(PLACES, { filters: { continent: 'asia', country: 'philippines', city: '' } })), 'cebu,manila');
  assert.equal(ids_(filterAndSortLocations(PLACES, { filters: { continent: 'asia', country: 'philippines', city: 'manila' } })), 'manila');
  assert.equal(ids_(filterAndSortLocations(PLACES, { filters: { continent: UNKNOWN_FILTER, country: '', city: '' } })), 'nowhere,atlantis');
  assert.equal(ids_(filterAndSortLocations(PLACES, { query: 'harbor', filters: { ...NO_FILTERS, continent: 'asia' } })), 'cebu');
  assert.equal(ids_(filterAndSortLocations(PLACES, { query: 'harbor', filters: { ...NO_FILTERS, continent: 'oceania' } })), '');
});

test('the directory is sorted by unique sermon count, largest first, unless another sort is chosen', () => {
  assert.equal(DEFAULT_LOCATION_SORT, 'sermons');
  assert.equal(LOCATION_SORTS[0][0], 'sermons');
  assert.deepEqual(LOCATION_SORTS.map(([value]) => value).sort(), ['count', 'name', 'recent', 'sermons'], 'the existing sorts stay');
  assert.equal(ids_(filterAndSortLocations(PLACES, {})), 'brisbane,cebu,manila,nowhere,seoul,atlantis');
  assert.equal(ids_(filterAndSortLocations(PLACES, { sort: 'name' })), 'nowhere,atlantis,cebu,seoul,brisbane,manila');
  const tied = [place('x', 'Zed', 'Australia', null, 5, 1), place('y', 'Yan', 'Australia', null, 5, 8), place('z', 'Xan', 'Australia', null, 6, 0)];
  assert.equal(ids_(filterAndSortLocations(tied, {})), 'z,y,x', 'a tie on sermons falls back to preachings');
  assert.equal(ids_(filterAndSortLocations(tied, { sort: 'count' })), 'y,x,z', 'Most preachings still sorts by preachings');
  assert.equal(ids_(filterAndSortLocations(PLACES, { filters: { ...NO_FILTERS, continent: 'asia' } })), 'cebu,manila,seoul', 'filtered lists keep the sermon order');
});

test('the Library address carries the filters, drops empty ones, and an address without them is unchanged', () => {
  assert.deepEqual(parseRoute('#/library'), { name: 'library', view: 'covers' });
  assert.deepEqual(parseRoute('#/library/rows'), { name: 'library', view: 'rows' });
  assert.deepEqual(parseRoute('#/library/rows?continent=asia&country=philippines&city=manila'),
    { name: 'library', view: 'rows', filters: { continent: 'asia', country: 'philippines', city: 'manila' } });
  assert.deepEqual(parseRoute('#/library?continent=Asia&city=%20%20'), { name: 'library', view: 'covers', filters: { continent: 'asia' } });
  assert.equal(hrefFor({ name: 'library', view: 'table', filters: { continent: 'asia', country: '', city: 'manila' } }), '#/library/table?continent=asia&city=manila');
  assert.equal(hrefFor({ name: 'library', filters: { ...NO_FILTERS } }), '#/library');
  assert.equal(libraryHref({ continent: 'oceania', country: '', city: '' }), '#/library?continent=oceania');
  assert.equal(libraryHref(undefined), '#/library');
  const filters = { continent: 'unknown', country: 'south korea', city: "o'brien" };
  assert.deepEqual(parseRoute(libraryHref(filters)).filters, filters, 'the address round-trips');
});

// The page under a fake DOM.
const filterControls = page => ({
  continent: one(page, e => e.getAttribute('id') === 'location-filter-continent'),
  country: one(page, e => e.getAttribute('id') === 'location-filter-country'),
  city: one(page, e => e.getAttribute('id') === 'location-filter-city'),
  clear: one(page, e => e.getAttribute('id') === 'location-filter-clear'),
  search: one(page, e => e.getAttribute('id') === 'location-search')
});
const optionLabels = select => all(select, e => e.tag === 'option').map(textOf);
const choose = (select, value) => { select.value = value; select.dispatch('change', { target: select }); };
const names = page => all(page, e => e.hasAttribute('data-location-card')).map(card => textOf(one(card, e => e.hasClass('card-link'))));
function mountPage({ view = 'covers', state = {}, ctx = {} } = {}) {
  globalThis.document = new FakeDocument();
  const calls = [];
  const full = {
    role: 'owner', items: [], events: [], places: PLACES, fallback: { event_count: 0, sermon_count: 0, eventless_sermon_count: 0 },
    locationQuery: '', locationSort: undefined, ...state
  };
  const page = libraryPage({
    state: full, view, announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {},
    setLocationFilters: filters => calls.push({ ...filters }), ...ctx
  });
  globalThis.document.body.append(page);
  return { page, state: full, calls };
}

test('the Library lists every location by default, biggest sermon count first, with the three filters closed over All', () => {
  const { page, calls } = mountPage();
  assert.deepEqual(names(page), ['Lakeside Hall', 'Harbor Hall', 'Riverbend Chapel', 'Camp Hall', 'Hilltop Center', 'Deep Sea Hall']);
  const controls = filterControls(page);
  assert.deepEqual(optionLabels(controls.continent), ['All continents', 'Asia', 'Oceania', 'Unknown']);
  assert.equal(controls.continent.value, '');
  assert.equal(controls.clear.hasAttribute('disabled'), true, 'nothing to clear yet');
  const sort = one(page, e => e.getAttribute('id') === 'location-sort');
  assert.equal(all(sort, e => e.tag === 'option').find(o => o.hasAttribute('selected')).getAttribute('value'), 'sermons');
  assert.equal(calls.length, 0, 'drawing the page does not rewrite the address');
});

test('choosing a continent narrows the countries, a country narrows the cities, and each choice is reported for the address', () => {
  const { page, calls, state } = mountPage();
  const controls = filterControls(page);
  choose(controls.continent, 'asia');
  assert.deepEqual(names(page), ['Harbor Hall', 'Riverbend Chapel', 'Hilltop Center']);
  assert.deepEqual(optionLabels(controls.country), ['All countries', 'Philippines', 'South Korea']);
  assert.deepEqual(optionLabels(controls.city), ['All cities', 'Cebu', 'Manila', 'Seoul']);
  choose(controls.country, 'philippines');
  assert.deepEqual(optionLabels(controls.city), ['All cities', 'Cebu', 'Manila']);
  choose(controls.city, 'manila');
  assert.deepEqual(names(page), ['Riverbend Chapel']);
  assert.deepEqual(calls.at(-1), { continent: 'asia', country: 'philippines', city: 'manila' });
  assert.deepEqual(state.locationFilters, { continent: 'asia', country: 'philippines', city: 'manila' });
  assert.match(textOf(page), /Showing 1 location in Asia \/ Philippines \/ Manila/);
  assert.equal(controls.clear.hasAttribute('disabled'), false);

  choose(controls.continent, 'oceania');
  assert.deepEqual(calls.at(-1), { continent: 'oceania', country: '', city: '' }, 'a country outside the new continent is cleared');
  assert.deepEqual(names(page), ['Lakeside Hall']);
  assert.equal(controls.country.value, '');
});

test('Unknown gathers locations with no country or city, and the name search works inside a filter', () => {
  const { page } = mountPage();
  const controls = filterControls(page);
  choose(controls.continent, UNKNOWN_FILTER);
  assert.deepEqual(names(page), ['Camp Hall', 'Deep Sea Hall']);
  assert.deepEqual(optionLabels(controls.city), ['All cities', 'Poseidonis', 'Unknown']);
  choose(controls.city, UNKNOWN_FILTER);
  assert.deepEqual(names(page), ['Camp Hall']);
  choose(controls.city, '');
  controls.search.value = 'deep';
  controls.search.dispatch('input', { target: controls.search });
  assert.deepEqual(names(page), ['Deep Sea Hall']);
});

test('the filters work in Quick rows and Table, and Clear resets all three and puts focus back on the first', () => {
  for (const [view, finder] of [['rows', e => e.hasClass('location-quick-row')], ['table', e => e.tag === 'tbody']]) {
    const { page, calls } = mountPage({ view });
    const controls = filterControls(page);
    const rowCount = () => (view === 'rows' ? all(page, finder).length : all(one(page, finder), e => e.tag === 'tr').length);
    assert.equal(rowCount(), 6);
    choose(controls.continent, 'asia');
    choose(controls.country, 'south korea');
    assert.equal(rowCount(), 1, view);
    controls.clear.dispatch('click', { target: controls.clear });
    assert.equal(rowCount(), 6, view);
    assert.deepEqual(calls.at(-1), NO_FILTERS);
    assert.equal(controls.continent.value, '');
    assert.equal(globalThis.document.activeElement, controls.continent, 'focus returns to the first filter');
    assert.equal(controls.clear.hasAttribute('disabled'), true);
  }
});

test('a filter in the address is applied on first draw, and a stale one is ignored instead of emptying the list', () => {
  const picked = mountPage({ state: { locationFilters: { continent: 'asia', country: 'philippines', city: '' } } });
  assert.deepEqual(names(picked.page), ['Harbor Hall', 'Riverbend Chapel']);
  assert.equal(filterControls(picked.page).country.value, 'philippines');
  const stale = mountPage({ state: { locationFilters: { continent: 'europe', country: '', city: '' } } });
  assert.equal(names(stale.page).length, 6);
  assert.deepEqual(stale.state.locationFilters, NO_FILTERS);
});

test('filtered to no match, the page says so and offers Clear filters (and Clear search when a search is also set)', () => {
  const { page, calls } = mountPage();
  const controls = filterControls(page);
  choose(controls.continent, 'oceania');
  controls.search.value = 'riverbend';
  controls.search.dispatch('input', { target: controls.search });
  assert.equal(names(page).length, 0);
  assert.match(textOf(page), /No locations match your filters/);
  // The buttons inside the empty state itself, not the toolbar's Clear filters.
  const emptyButtons = () => all(one(page, e => e.hasClass('state-empty')), e => e.tag === 'button');
  assert.deepEqual(emptyButtons().map(e => textOf(e).trim()), ['Clear search', 'Clear filters']);
  emptyButtons().find(e => textOf(e).trim() === 'Clear search').dispatch('click');
  assert.deepEqual(names(page), ['Lakeside Hall']);
  choose(controls.continent, '');
  assert.equal(names(page).length, 6);
  assert.deepEqual(calls.at(-1), NO_FILTERS);
});

test('the empty state\'s own Clear filters resets every filter and keeps the search', () => {
  const { page, calls } = mountPage();
  const controls = filterControls(page);
  choose(controls.continent, 'oceania');
  controls.search.value = 'riverbend';
  controls.search.dispatch('input', { target: controls.search });
  assert.equal(names(page).length, 0);
  const clear = all(one(page, e => e.hasClass('state-empty')), e => e.tag === 'button').find(e => textOf(e).trim() === 'Clear filters');
  clear.dispatch('click');
  assert.deepEqual(names(page), ['Riverbend Chapel'], 'every filter is cleared, the search still applies');
  assert.equal(controls.search.value, 'riverbend');
  assert.deepEqual(calls.at(-1), NO_FILTERS);
});

// The sermon page loads its sermon after the route renders: wait until its back navigation is drawn.
const sermonNavDrawn = async dom => {
  for (let i = 0; i < 200 && !all(dom.root, e => e.hasClass('crumb-link') || e.hasClass('back-link')).some(e => /Library/.test(textOf(e))); i++) await new Promise(r => setTimeout(r, 10));
};

// The whole app, against the real API handler and an in-memory database.
async function mountApp(f, { hash }) {
  const document = new FakeDocument();
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div'), replaced: [] };
  let current = hash;
  const api = createApi({
    fetchImpl: (path, init) => handleRequest(new Request(origin + path, {
      method: init.method,
      headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens.owner, ...(init.method === 'GET' ? {} : { origin }) },
      body: init.body
    }), f.env)
  });
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: dom.toast,
    getHash: () => current, setHash: next => { current = next; app.render(); },
    replaceHash: next => { current = next; dom.replaced.push(next); },
    storage: { get: () => null, set() {} }, today: () => '2026-11-13', navigate() {}
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  await app.idle();
  return dom;
}

test('the app keeps the filters in the address without redrawing, and Back from a location returns to the same list', async () => {
  const f = await fixture();
  try {
    f.db.execute('UPDATE places SET city = ?, country = ? WHERE id = ?', ['Manila', 'Philippines', ids.place1]);
    f.db.execute('INSERT INTO places(id,workspace_id,display_name,city,country) VALUES (?,?,?,?,?),(?,?,?,?,?)',
      ['d2000000-0000-4000-8000-000000000001', ids.w1, 'Lakeside Hall', 'Brisbane', 'Australia', 'd2000000-0000-4000-8000-000000000002', ids.w1, 'Camp Hall', null, null]);
    const dom = await mountApp(f, { hash: '#/library' });
    let controls = filterControls(dom.root);
    assert.equal(names(dom.root).length, 3);
    choose(controls.continent, 'oceania');
    assert.deepEqual(names(dom.root), ['Lakeside Hall']);
    assert.equal(dom.hash(), '#/library?continent=oceania', 'the address now names the filter');
    assert.ok(filterControls(dom.root).continent === controls.continent, 'the page was not redrawn, so the filter keeps focus');
    choose(controls.continent, 'asia');
    choose(controls.country, 'philippines');
    assert.equal(dom.hash(), '#/library?continent=asia&country=philippines');
    assert.deepEqual(names(dom.root), ['Harbor Chapel']);

    const filtered = dom.hash();
    dom.go('#/locations/' + ids.place1);
    const back = one(dom.root, e => e.hasClass('back-link'));
    assert.equal(back.getAttribute('href'), filtered, 'the location page links back to the filtered list');
    // The sermon page links back to the same filtered list, from its location crumb and from its plain back link.
    dom.go(`#/sermons/${ids.sermon1}?loc=${ids.place1}`);
    await sermonNavDrawn(dom);
    const libraryCrumb = one(dom.root, e => e.hasClass('crumb-link') && /Library/.test(textOf(e)));
    assert.equal(libraryCrumb.getAttribute('href'), filtered, 'the sermon crumb links back to the filtered list');
    dom.go(`#/sermons/${ids.sermon1}`);
    await sermonNavDrawn(dom);
    assert.equal(one(dom.root, e => e.hasClass('back-link')).getAttribute('href'), filtered, 'the sermon back link keeps the filters');
    dom.go(filtered);
    controls = filterControls(dom.root);
    assert.deepEqual(names(dom.root), ['Harbor Chapel']);
    assert.equal(controls.continent.value, 'asia');
    assert.equal(controls.country.value, 'philippines');

    controls.clear.dispatch('click', { target: controls.clear });
    assert.equal(dom.hash(), '#/library');
    assert.equal(names(dom.root).length, 3);
    dom.go('#/library/rows?continent=unknown');
    assert.deepEqual(all(dom.root, e => e.hasClass('location-quick-row')).map(row => textOf(one(row, e => e.tag === 'strong'))), ['Camp Hall']);

    // In the themed layout (a), the single-row breadcrumb replaces "Library" with the workspace title and keeps the filtered href.
    f.db.execute("UPDATE user_accounts SET layout_theme = 'a' WHERE id = ?", [ids.owner]);
    const themed = await mountApp(f, { hash: filtered });
    themed.go('#/locations/' + ids.place1);
    const locCrumb = one(themed.root, e => e.hasClass('workspace-crumb'));
    assert.equal(textOf(locCrumb), 'Private Alpha');
    assert.equal(locCrumb.getAttribute('href'), filtered, 'themed location breadcrumb links back to the filtered library');
    assert.equal(all(themed.root, e => e.hasClass('back-bar')).length, 0, 'no second back-bar row on themed location history');
    themed.go(`#/sermons/${ids.sermon1}?loc=${ids.place1}`);
    for (let i = 0; i < 200 && !all(themed.root, e => e.getAttribute('data-view') === 'sermon-detail').length; i++) await new Promise(r => setTimeout(r, 10));
    const sermonCrumb = one(themed.root, e => e.hasClass('workspace-crumb'));
    assert.equal(textOf(sermonCrumb), 'Private Alpha');
    assert.equal(sermonCrumb.getAttribute('href'), filtered, 'themed sermon breadcrumb links back to the filtered library');
    assert.equal(all(themed.root, e => e.hasClass('breadcrumb')).length, 1, 'only one breadcrumb row on themed sermon detail');
  } finally { f.db.close(); }
});
