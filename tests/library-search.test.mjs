// The Library search box: a Locations group (filtered on the page) and a Sermons group (GET /search/quick),
// the controller behind the sermon stage, and the workspace isolation of what it shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { createApp } from '../public/assets/js/app.js';
import { createApi } from '../public/assets/js/api.js';
import { MAX_WORDS, createLibrarySearch } from '../public/assets/js/library-search.js';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';

const uuid = (group, n) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------
// the controller
// ---------------------------------------------------------------------------------------

/** A client whose answers the test releases by hand, and a clock it advances by hand. */
function harness({ delay = 300 } = {}) {
  const calls = [];
  const client = { quickSearch: (q, options) => new Promise((resolve, reject) => calls.push({ q, options, resolve, reject })) };
  const timers = [];
  const schedule = (fn, ms) => { timers.push({ fn, ms }); return timers.length - 1; };
  const cancel = id => { if (timers[id]) timers[id].cancelled = true; };
  const tick = () => { for (const timer of timers) if (!timer.cancelled && !timer.done) { timer.done = true; timer.fn(); } };
  const redraws = [];
  const search = createLibrarySearch({ client, delay, schedule, cancel });
  search.bind(() => redraws.push(search.status(calls.at(-1)?.q ?? '', calls.at(-1)?.options.archived)));
  return { search, calls, tick, timers, redraws };
}
const flush = () => pause(0);

test('typing is debounced: one request goes out once the typing stops, for the last text only', async () => {
  const { search, calls, tick, timers } = harness();
  for (const text of ['h', 'ha', 'har', 'harbor']) search.input(text, false);
  assert.equal(calls.length, 0, 'nothing is sent while typing');
  assert.equal(timers.filter(t => !t.cancelled).length, 1, 'only the newest wait is alive');
  assert.equal(timers[0].ms, 300);
  tick();
  assert.deepEqual(calls.map(c => c.q), ['harbor']);
  assert.deepEqual(calls[0].options, { archived: false });
  assert.deepEqual(search.status('harbor', false), { key: '["harbor",false]', phase: 'loading' });
  calls[0].resolve({ sermonMatches: [] });
  await flush();
  assert.equal(search.status('harbor', false).phase, 'ready');
});

test('a status is only for the exact text and archived choice that was asked, so an old answer never shows for a new query', async () => {
  const { search, calls, tick } = harness();
  search.input('harbor', false);
  tick();
  calls[0].resolve({ sermonMatches: [{ sermon_id: 'x' }] });
  await flush();
  assert.equal(search.status('harbor', false).phase, 'ready');
  assert.equal(search.status('harbor ', false).phase, 'ready', 'spacing around the text is ignored, like the address does');
  assert.equal(search.status('harbors', false).phase, 'loading');
  assert.equal(search.status('harbor', true).phase, 'loading', 'Include archived is part of the question');
  assert.equal(search.status('   ', false).phase, 'idle');
});

test('an answer that arrives after a newer search was sent is dropped', async () => {
  const { search, calls, tick, redraws } = harness();
  search.input('first', false);
  tick();
  search.input('second', false);
  tick();
  assert.deepEqual(calls.map(c => c.q), ['first', 'second']);
  calls[1].resolve({ sermonMatches: [{ sermon_id: 'b' }] });
  await flush();
  calls[0].resolve({ sermonMatches: [{ sermon_id: 'a' }] });
  await flush();
  assert.equal(search.status('second', false).data.sermonMatches[0].sermon_id, 'b');
  assert.equal(search.status('first', false).phase, 'loading', 'the late first answer was not kept');
  assert.equal(redraws.length, 1, 'only the answer still wanted redraws the page');
});

test('a search of more than 12 words is never sent, and a failed one can be sent again', async () => {
  const { search, calls, tick } = harness();
  const long = Array.from({ length: MAX_WORDS + 1 }, (_, i) => `w${i}`).join(' ');
  search.input(long, false);
  search.ensure(long, false);
  tick();
  assert.equal(calls.length, 0);
  assert.equal(search.status(long, false).phase, 'too-long');
  const twelve = Array.from({ length: MAX_WORDS }, (_, i) => `w${i}`).join(' ');
  search.ensure(twelve, false);
  assert.equal(calls.length, 1, 'twelve words are allowed');
  calls[0].reject(new Error('boom'));
  await flush();
  assert.equal(search.status(twelve, false).phase, 'failed');
  search.retry(twelve, false);
  assert.equal(calls.length, 2);
  assert.equal(search.status(twelve, false).phase, 'loading');
});

test('words are counted as the server counts them: a search with no word is not sent, and apostrophes and hyphens split words', () => {
  const { search, calls, tick } = harness();
  for (const text of ['-', '&', '?', '...']) {
    search.input(text, false);
    search.ensure(text, false);
    search.retry(text, false);
    assert.equal(search.status(text, false).phase, 'idle', `"${text}" has no word to search for`);
  }
  tick();
  assert.equal(calls.length, 0);
  // Under 12 tokens, over 12 server words: the server would answer 400.
  for (const text of [Array(7).fill("don't").join(' '), 'a-b-c-d-e-f-g-h-i-j-k-l-m']) {
    search.input(text, false);
    search.ensure(text, false);
    assert.equal(search.status(text, false).phase, 'too-long', text);
  }
  tick();
  assert.equal(calls.length, 0);
  // Over 12 tokens, 12 server words: the server accepts it.
  const accepted = [...Array(12).keys()].map(i => `w${i}`).join(' ') + ' - ?';
  search.ensure(accepted, false);
  assert.equal(calls.length, 1);
});

test('ensure sends at once, holds the answer for the same search, and reset makes the next page ask again', async () => {
  const { search, calls, timers } = harness();
  search.ensure('harbor', false);
  assert.equal(calls.length, 1);
  assert.equal(timers.length, 0, 'no wait for a page built over a search already typed');
  calls[0].resolve({ sermonMatches: [] });
  await flush();
  search.ensure('harbor', false);
  search.input('harbor', false);
  assert.equal(calls.length, 1, 'the held answer serves a rebuilt page');
  search.reset();
  assert.equal(search.status('harbor', false).phase, 'loading');
  search.ensure('harbor', false);
  assert.equal(calls.length, 2);
});

test('clearing the box cancels a pending send', () => {
  const { search, calls, tick } = harness();
  search.input('harbor', false);
  search.input('', false);
  tick();
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------------------------------
// the page, under a fake DOM, against the real API handler
// ---------------------------------------------------------------------------------------

let inFlight = 0;
function realApi(f, actor, { log = [] } = {}) {
  const fetchImpl = async (path, init) => {
    inFlight++;
    log.push(path);
    try {
      return await handleRequest(new Request(origin + path, {
        method: init.method,
        headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) },
        body: init.body
      }), f.env);
    } finally { inFlight--; }
  };
  return createApi({ fetchImpl });
}

async function mountApp(f, actor, { hash = '#/library', searchDelay = 0, api = realApi(f, actor) } = {}) {
  const document = new FakeDocument();
  globalThis.document = document;
  const dom = { root: document.make('main'), header: document.make('header'), announcer: document.make('div') };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: document.make('div'),
    getHash: () => current, setHash: next => { current = next; app.render(); }, today: () => '2026-11-13',
    navigate() {}, searchDelay
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  return dom;
}
async function settle() {
  await pause(20);
  for (let i = 0; i < 1000 && inFlight > 0; i++) await pause(5);
  await pause(20);
}
const el = (dom, id) => one(dom.root, e => e.getAttribute('id') === id);
async function type(dom, text) {
  const box = el(dom, 'location-search');
  box.value = text;
  box.dispatch('input', { target: box });
  await settle();
}
const groups = dom => all(dom.root, e => e.hasAttribute('data-search-group')).map(g => g.getAttribute('data-search-group'));
const groupOf = (dom, kind) => one(dom.root, e => e.getAttribute('data-search-group') === kind, `no ${kind} group`);
// Sorted: the server's order (newest first) is its own contract and is tested there.
const sermonTitles = dom => all(dom.root, e => e.hasAttribute('data-library-sermon')).map(item => textOf(one(item, e => e.hasClass('result-title')))).sort();
const cardNames = dom => all(dom.root, e => e.hasAttribute('data-location-card')).map(card => textOf(one(card, e => e.hasClass('card-link'))));
const live = dom => textOf(el(dom, 'library-sermon-status'));

/** Workspace 1 gets "Harbor Lights" at Harbor Chapel and Lakeside Hall, an archived "Harbor Past", and an unplaced "Harbor Draft".
 * Workspace 2 gets a place and a sermon that also match "harbor", and one that matches an operator. */
function seed(f) {
  const lakeside = uuid('e', 3);
  f.db.execute('INSERT INTO places(id,workspace_id,display_name,city,country) VALUES (?,?,?,?,?)', [lakeside, ids.w1, 'Lakeside Hall', 'Brisbane', 'Australia']);
  const add = (n, workspace, title, extra = {}) => {
    f.db.execute('INSERT INTO sermons(id,workspace_id,title,archived_at) VALUES (?,?,?,?)', [uuid('c', n), workspace, title, extra.archived ? '2025-01-01 00:00:00' : null]);
    return uuid('c', n);
  };
  const event = (n, workspace, sermon, place, on) =>
    f.db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,'exact')", [uuid('f', n), workspace, sermon, place, on]);
  const lights = add(10, ids.w1, 'Harbor Lights');
  event(10, ids.w1, lights, ids.place1, '2025-05-04');
  event(11, ids.w1, lights, lakeside, '2025-06-01');
  const past = add(11, ids.w1, 'Harbor Past', { archived: true });
  event(12, ids.w1, past, ids.place1, '2024-01-07');
  add(12, ids.w1, 'Harbor Draft');
  f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [uuid('e', 4), ids.w2, 'Harbor Beta']);
  const secret = add(13, ids.w2, 'Harbor Secret');
  event(13, ids.w2, secret, uuid('e', 4), '2025-07-01');
  add(14, ids.w2, 'Operator Secret');
  return { lights, past, lakeside };
}
async function withApp(run, options) {
  const f = await fixture();
  const seeded = seed(f);
  try { await run(f, seeded, await mountApp(f, 'owner', options)); } finally { f.db.close(); }
}

test('a query that matches both a location and a sermon shows a Locations group and a Sermons group', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'harbor');
    assert.equal(el(dom, 'results').getAttribute('data-search-phase'), 'ready', 'the capture hook says the answer landed');
    assert.deepEqual(groups(dom), ['locations', 'sermons']);
    assert.deepEqual(cardNames(dom), ['Harbor Chapel']);
    assert.deepEqual(sermonTitles(dom), ['Harbor Draft', 'Harbor Lights'], 'archived is left out by default');
    assert.match(textOf(groupOf(dom, 'locations')), /^Locations \(1\)/);
    assert.match(textOf(groupOf(dom, 'sermons')), /^Sermons \(2\)/);
    assert.match(textOf(el(dom, 'result-count')), /Showing 1 location and 2 sermons matching “harbor”/);
    assert.match(live(dom), /Showing 1 location and 2 sermons/, 'the persistent live region speaks the result');
    assert.ok(el(dom, 'library-sermon-status').getAttribute('aria-live') === 'polite' && el(dom, 'library-sermon-status').getAttribute('role') === 'status');
    assert.equal(el(dom, 'location-search').getAttribute('aria-controls'), 'results');
  });
});

test('a location-only match shows just the Locations group, and a sermon-only match just the Sermons group', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'chapel');
    assert.deepEqual(groups(dom), ['locations']);
    assert.deepEqual(sermonTitles(dom), []);
    assert.match(textOf(el(dom, 'result-count')), /Showing 1 location and 0 sermons matching “chapel”/);

    await type(dom, 'lights');
    assert.deepEqual(groups(dom), ['sermons']);
    assert.deepEqual(cardNames(dom), []);
    assert.deepEqual(sermonTitles(dom), ['Harbor Lights']);
    assert.equal(all(dom.root, e => e.hasClass('state-empty')).length, 0);
  });
});

test('a search that matches nothing shows the empty state with a way back, and no groups', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'zzzz');
    assert.deepEqual(groups(dom), []);
    assert.equal(all(dom.root, e => e.hasClass('state-empty')).length, 1);
    assert.match(textOf(dom.root), /No locations or sermons match your search/);
    assert.match(textOf(el(dom, 'result-count')), /Showing 0 locations and 0 sermons matching “zzzz”/);
    const clear = all(dom.root, e => e.tag === 'button' && textOf(e) === 'Clear search');
    assert.ok(clear.length >= 1);
    clear.at(-1).dispatch('click');
    assert.equal(el(dom, 'location-search').value, '');
    assert.deepEqual(groups(dom), [], 'the plain directory has no search groups');
    assert.deepEqual(cardNames(dom), ['Harbor Chapel', 'Lakeside Hall', 'No location']);
  });
});

test('Include archived adds the archived sermon and Archived shows on it, and turning it off takes it away', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'harbor');
    assert.ok(!sermonTitles(dom).includes('Harbor Past'));
    const toggle = el(dom, 'include-archived');
    toggle.checked = true;
    toggle.dispatch('change', { target: toggle });
    await settle();
    assert.deepEqual(sermonTitles(dom), ['Harbor Draft', 'Harbor Lights', 'Harbor Past']);
    const past = one(dom.root, e => e.getAttribute('data-library-sermon') === seeded.past);
    assert.match(textOf(past), /Archived/);
    assert.equal(el(dom, 'location-search').value, 'harbor', 'the search stays in the box');
    toggle.checked = false;
    toggle.dispatch('change', { target: toggle });
    await settle();
    assert.deepEqual(sermonTitles(dom), ['Harbor Draft', 'Harbor Lights']);
  });
});

test('a sermon hit shows every location it was preached at, and each link opens the sermon with that location', async () => {
  await withApp(async (f, { lights, lakeside }, dom) => {
    await type(dom, 'lights');
    const item = one(dom.root, e => e.getAttribute('data-library-sermon') === lights);
    const links = all(item, e => e.hasClass('occurrence-link')).map(a => [textOf(a), a.getAttribute('href')]);
    assert.deepEqual(links, [
      ['Lakeside Hall', `#/sermons/${lights}?loc=${lakeside}`],
      ['Harbor Chapel', `#/sermons/${lights}?loc=${ids.place1}`]
    ], 'newest preaching first');
    assert.match(textOf(item), /Jun 1, 2025/);
    assert.match(textOf(item), /May 4, 2025/);
    assert.equal(one(item, e => e.hasClass('result-title')).getAttribute('href'), `#/sermons/${lights}?loc=${lakeside}`);

    await type(dom, 'draft');
    const draft = one(dom.root, e => e.hasAttribute('data-library-sermon'));
    assert.match(textOf(draft), /No location/);
    assert.match(one(draft, e => e.hasClass('result-title')).getAttribute('href'), /\?loc=none$/);
  });
});

test('the title of a sermon opens it under a location that is already listed above it', async () => {
  await withApp(async (f, { lights }, dom) => {
    await type(dom, 'harbor');
    const item = one(dom.root, e => e.getAttribute('data-library-sermon') === lights);
    assert.equal(one(item, e => e.hasClass('result-title')).getAttribute('href'), `#/sermons/${lights}?loc=${ids.place1}`);
  });
});

test('opening a sermon from a hit, then going back, restores the search, the filters and the view without asking again; clearing restores the directory', async () => {
  const f = await fixture();
  const { lights } = seed(f);
  try {
    const log = [];
    const dom = await mountApp(f, 'owner', { api: realApi(f, 'owner', { log }) });
    const quick = () => log.filter(path => path.includes('/search/quick')).length;
    dom.go('#/library/rows?country=australia');
    await settle();
    assert.deepEqual(all(dom.root, e => e.hasClass('quick-row')).map(row => textOf(one(row, e => e.tag === 'strong'))), ['Lakeside Hall']);
    await type(dom, 'harbor');
    assert.deepEqual(sermonTitles(dom), ['Harbor Lights'], 'the place filter narrows sermons by where they were preached');
    const href = one(one(dom.root, e => e.getAttribute('data-library-sermon') === lights), e => e.hasClass('result-title')).getAttribute('href');
    assert.equal(href, `#/sermons/${lights}?loc=${uuid('e', 3)}`);

    dom.go(href);
    await settle();
    const crumb = one(dom.root, e => e.hasClass('breadcrumb'));
    assert.deepEqual(all(crumb, e => e.hasClass('crumb-link')).map(a => [textOf(a), a.getAttribute('href')]), [
      ['Library', '#/library?country=australia'], ['Lakeside Hall', `#/locations/${uuid('e', 3)}`]
    ]);

    const asked = quick();
    assert.equal(asked, 1);
    dom.go('#/library/rows?country=australia');
    await settle();
    assert.deepEqual(dom.app.state.locationFilters, { continent: '', country: 'australia', city: '' });
    assert.equal(quick(), asked, 'Back is served from the held answer, not a new request');
    assert.equal(el(dom, 'location-search').value, 'harbor');
    assert.ok(one(dom.root, e => e.hasClass('library-rows')), 'the view is the one chosen');
    assert.deepEqual(groups(dom), ['sermons'], 'the Australia filter leaves the sermon, and Lakeside Hall does not match "harbor"');
    assert.equal(el(dom, 'location-filter-country').value, 'australia');

    all(dom.root, e => e.tag === 'button' && textOf(e) === 'Clear search')[0].dispatch('click');
    assert.deepEqual(groups(dom), []);
    assert.deepEqual(all(dom.root, e => e.hasClass('quick-row')).map(row => textOf(one(row, e => e.tag === 'strong'))), ['Lakeside Hall']);
    assert.equal(el(dom, 'location-filter-country').value, 'australia', 'the filter survives clearing the search');
  } finally { f.db.close(); }
});

test('the sermon request waits for typing to pause: three keystrokes send one request, and an empty box sends none', async () => {
  const f = await fixture();
  seed(f);
  try {
    const log = [];
    const dom = await mountApp(f, 'owner', { searchDelay: 40, api: realApi(f, 'owner', { log }) });
    const quick = () => log.filter(path => path.includes('/search/quick')).length;
    const box = el(dom, 'location-search');
    for (const text of ['h', 'ha', 'harb']) { box.value = text; box.dispatch('input', { target: box }); }
    assert.equal(quick(), 0, 'nothing is sent while typing');
    assert.deepEqual(cardNames(dom), ['Harbor Chapel'], 'locations filter on every keystroke, before the sermon answer');
    assert.match(textOf(el(dom, 'result-count')), /^Showing 1 location matching “harb”$/);
    assert.equal(el(dom, 'results').getAttribute('data-search-phase'), 'loading');
    await settle();
    await pause(60);
    await settle();
    assert.equal(quick(), 1);
    assert.deepEqual(log.filter(path => path.includes('/search/quick')).map(path => new URL(path, origin).searchParams.get('q')), ['harb']);
    box.value = '';
    box.dispatch('input', { target: box });
    await pause(80);
    assert.equal(quick(), 1, 'an empty box asks for nothing');
  } finally { f.db.close(); }
});

test('loading and failure are announced through the live region and the failure can be retried', async () => {
  const f = await fixture();
  seed(f);
  try {
    let failing = true;
    const base = realApi(f, 'owner');
    const api = { ...base, get: path => (failing && path.includes('/search/quick') ? Promise.reject(new (class extends Error { constructor() { super('x'); this.status = 500; } })()) : base.get(path)) };
    const dom = await mountApp(f, 'owner', { api });
    await type(dom, 'lights');
    assert.equal(live(dom), 'Sermon search failed.');
    const alert = one(dom.root, e => e.getAttribute('role') === 'alert');
    assert.match(textOf(alert), /Sermon search could not run/);
    assert.deepEqual(groups(dom), ['sermons'], 'the group holds the error');
    assert.match(textOf(el(dom, 'result-count')), /sermon search failed/);
    failing = false;
    all(alert, e => e.tag === 'button' && textOf(e) === 'Try again')[0].dispatch('click');
    assert.equal(live(dom), 'Searching sermons…');
    assert.ok(one(dom.root, e => e.getAttribute('aria-busy') === 'true'), 'the wait is marked busy');
    await settle();
    assert.deepEqual(sermonTitles(dom), ['Harbor Lights']);
    assert.match(live(dom), /Showing 0 locations and 1 sermon matching “lights”/);
  } finally { f.db.close(); }
});

test('F3: once the search answers, the Locations group is the API\'s locations, not the page\'s own filter', async () => {
  const f = await fixture();
  const seeded = seed(f);
  try {
    let answer;
    const base = realApi(f, 'owner');
    const api = { ...base, get: path => (path.includes('/search/quick') ? base.get(path).then(data => ({ ...data, locations: answer(data.locations) })) : base.get(path)) };
    const dom = await mountApp(f, 'owner', { api });
    // The API names only Lakeside Hall; the directory filter alone would show Harbor Chapel for "harbor".
    answer = () => [{ place_id: seeded.lakeside }];
    await type(dom, 'harbor');
    assert.deepEqual(cardNames(dom), ['Lakeside Hall']);
    assert.match(textOf(groupOf(dom, 'locations')), /^Locations \(1\)/);

    // No locations in the answer: no Locations group, even though the page's own filter matches a place.
    answer = () => [];
    await type(dom, 'harbo');
    assert.deepEqual(groups(dom), ['sermons']);
    assert.deepEqual(cardNames(dom), []);

    // A place the directory does not hold is skipped, and the place filters still narrow the answer.
    answer = () => [{ place_id: uuid('e', 99) }, { place_id: seeded.lakeside }, { place_id: ids.place1 }];
    await type(dom, 'harbor');
    assert.deepEqual(cardNames(dom).sort(), ['Harbor Chapel', 'Lakeside Hall']);
    const country = el(dom, 'location-filter-country');
    country.value = 'australia';
    country.dispatch('change', { target: country });
    assert.deepEqual(cardNames(dom), ['Lakeside Hall']);
  } finally { f.db.close(); }
});

test('a long search says sermons are searched with up to 12 words instead of sending it', async () => {
  const f = await fixture();
  seed(f);
  try {
    const log = [];
    const dom = await mountApp(f, 'owner', { api: realApi(f, 'owner', { log }) });
    await type(dom, Array.from({ length: 13 }, (_, i) => `harbor${i}`).join(' '));
    assert.equal(log.filter(path => path.includes('/search/quick')).length, 0);
    assert.match(textOf(dom.root), /up to 12 words/);
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------------------------------
// isolation
// ---------------------------------------------------------------------------------------

test('the Library search never shows another workspace\'s locations or sermons, and its operators are plain words', async () => {
  await withApp(async (f, seeded, dom) => {
    for (const query of ['harbor', 'harbor OR secret', 'secret', 'harbor*', 'NEAR(harbor secret)', '"harbor', 'beta']) {
      await type(dom, query);
      const shown = textOf(dom.root);
      assert.doesNotMatch(shown, /Beta|Secret/, `${query}: nothing from workspace 2 appears`);
    }
    await type(dom, 'harbor AND lights');
    assert.deepEqual(groups(dom), [], '"AND" is a word that must appear too, so it narrows nothing in and widens nothing');
    await type(dom, 'harbor OR secret');
    assert.deepEqual(sermonTitles(dom), [], '"OR" does not turn into "either side"');
    assert.deepEqual(cardNames(dom), [], 'nor does it for locations');
    await type(dom, 'harbor*');
    assert.deepEqual(sermonTitles(dom), []);
    assert.deepEqual(cardNames(dom), []);
  });
});

test('the quick-search API answers each workspace only with its own locations and sermons, operators included', async () => {
  const f = await fixture();
  seed(f);
  try {
    const q = text => encodeURIComponent(text);
    const own = await f.call('GET', f.w(`/search/quick?q=${q('harbor')}`), 'owner');
    assert.equal(own.status, 200);
    assert.deepEqual(own.json.locations.map(l => l.display_name), ['Harbor Chapel']);
    assert.deepEqual(own.json.sermonMatches.map(s => s.sermon_title).sort(), ['Harbor Draft', 'Harbor Lights']);
    assert.doesNotMatch(own.text, /Beta|Secret/);

    const theirs = await f.call('GET', `/api/workspaces/${ids.w2}/search/quick?q=${q('harbor')}`, 'owner2');
    assert.deepEqual(theirs.json.locations.map(l => l.display_name), ['Harbor Beta']);
    assert.deepEqual(theirs.json.sermonMatches.map(s => s.sermon_title), ['Harbor Secret']);
    assert.doesNotMatch(theirs.text, /Alpha|Lights|Chapel|Lakeside/);

    for (const query of ['harbor OR secret', 'harbor AND lights', 'harbor*', 'NEAR(harbor secret)', '"harbor', 'col:title harbor', '-harbor', '^harbor']) {
      const response = await f.call('GET', f.w(`/search/quick?q=${q(query)}`), 'owner');
      assert.equal(response.status, 200, `${query} is accepted as plain words`);
      assert.deepEqual(response.json.sermonMatches, [], `${query} matches nothing`);
      assert.deepEqual(response.json.locations, [], `${query} matches no location either`);
      assert.doesNotMatch(response.text, /Beta|Secret/);
    }
    const crossed = await f.call('GET', `/api/workspaces/${ids.w2}/search/quick?q=${q('harbor')}`, 'owner');
    assert.equal(crossed.status, 404, 'a member of workspace 1 cannot search workspace 2');
    assert.deepEqual(crossed.json, { error: 'not_found' });
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------------------------------
// wiring: what the page does around the search
// ---------------------------------------------------------------------------------------

const quickPaths = log => log.filter(path => path.includes('/search/quick'));

test('a write drops the held answer, so the next page build shows the new sermon', async () => {
  const f = await fixture();
  seed(f);
  try {
    const log = [];
    const dom = await mountApp(f, 'owner', { api: realApi(f, 'owner', { log }) });
    await type(dom, 'harbor');
    assert.deepEqual(sermonTitles(dom), ['Harbor Draft', 'Harbor Lights']);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [uuid('c', 40), ids.w1, 'Harbor New']);
    await dom.app.refreshLibrary();
    dom.app.render();
    await settle();
    assert.equal(quickPaths(log).length, 2, 'the held answer was dropped and asked for again');
    assert.deepEqual(sermonTitles(dom), ['Harbor Draft', 'Harbor Lights', 'Harbor New']);
  } finally { f.db.close(); }
});

test('turning Include archived on sends exactly one new search, with include_archived=true', async () => {
  const f = await fixture();
  seed(f);
  try {
    const log = [];
    const dom = await mountApp(f, 'owner', { api: realApi(f, 'owner', { log }) });
    await type(dom, 'harbor');
    assert.equal(quickPaths(log).length, 1);
    assert.doesNotMatch(quickPaths(log)[0], /include_archived=true/);
    const toggle = el(dom, 'include-archived');
    toggle.checked = true;
    toggle.dispatch('change', { target: toggle });
    await settle();
    assert.equal(quickPaths(log).length, 2, 'the place counts reloading does not ask a second time');
    assert.match(quickPaths(log)[1], /include_archived=true/);
  } finally { f.db.close(); }
});

test('switching workspace never shows the previous workspace\'s held search', async () => {
  const f = await fixture();
  seed(f);
  f.db.execute('INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,?,CURRENT_TIMESTAMP)', [ids.w2, ids.owner, 'viewer']);
  try {
    const dom = await mountApp(f, 'owner');
    await type(dom, 'harbor');
    assert.deepEqual(sermonTitles(dom), ['Harbor Draft', 'Harbor Lights']);
    const toggle = one(dom.header, e => e.getAttribute('data-test') === 'workspace-switcher');
    toggle.dispatch('click');
    const beta = one(dom.header, e => e.tag === 'button' && /Private Beta/.test(textOf(e)));
    beta.dispatch('click');
    await settle();
    await type(dom, 'harbor');
    assert.deepEqual(sermonTitles(dom), ['Harbor Secret'], 'only the other workspace\'s own sermon');
    assert.deepEqual(cardNames(dom), ['Harbor Beta']);
    assert.doesNotMatch(textOf(dom.root).toLowerCase(), /lights|draft|chapel|lakeside/);
  } finally { f.db.close(); }
});

test('when the sermon search fails, the Locations group stays and the page says which stage failed; a too-long search keeps its notice', async () => {
  const f = await fixture();
  seed(f);
  try {
    const base = realApi(f, 'owner');
    const api = { ...base, get: path => (path.includes('/search/quick') ? Promise.reject(Object.assign(new Error('x'), { status: 500 })) : base.get(path)) };
    const dom = await mountApp(f, 'owner', { api });
    await type(dom, 'harbor');
    assert.equal(el(dom, 'results').getAttribute('data-search-phase'), 'failed');
    assert.deepEqual(groups(dom), ['locations', 'sermons'], 'the sermon group holds the error');
    assert.deepEqual(cardNames(dom), ['Harbor Chapel'], 'locations keep filtering on the page');
    await type(dom, Array.from({ length: 13 }, (_, i) => `harbor${i}`).join(' '));
    assert.equal(el(dom, 'results').getAttribute('data-search-phase'), 'too-long');
  } finally { f.db.close(); }
});

test('the Locations group follows the chosen sort when the answer arrives', async () => {
  const f = await fixture();
  const seeded = seed(f);
  try {
    const base = realApi(f, 'owner');
    const api = { ...base, get: path => (path.includes('/search/quick') ? base.get(path).then(data => ({ ...data, locations: [{ place_id: seeded.lakeside }, { place_id: ids.place1 }] })) : base.get(path)) };
    const dom = await mountApp(f, 'owner', { api });
    const sort = el(dom, 'location-sort');
    sort.value = 'name';
    sort.dispatch('change', { target: sort });
    await type(dom, 'harbor');
    assert.deepEqual(cardNames(dom), ['Harbor Chapel', 'Lakeside Hall'], 'Location A–Z, not the API order');
  } finally { f.db.close(); }
});
