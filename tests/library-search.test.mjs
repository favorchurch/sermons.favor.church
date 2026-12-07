// The Library search box: it filters locations on the page, a Locations | Everything toggle sits beside it, and
// Everything opens the Search page with the typed text. The Library never lists sermons itself. Also the workspace
// isolation of GET /search/quick, which the Search page uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { createApp } from '../public/assets/js/app.js';
import { createApi } from '../public/assets/js/api.js';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';

const uuid = (group, n) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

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

async function mountApp(f, actor, { hash = '#/library', api = realApi(f, actor) } = {}) {
  const document = new FakeDocument();
  globalThis.document = document;
  const dom = { root: document.make('main'), header: document.make('header'), announcer: document.make('div') };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: document.make('div'),
    getHash: () => current, setHash: next => { current = next; app.render(); }, today: () => '2026-11-13',
    navigate() {}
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
const cardNames = dom => all(dom.root, e => e.hasAttribute('data-location-card')).map(card => textOf(one(card, e => e.hasClass('card-link'))));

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
async function withApp(run, { log = null, ...options } = {}) {
  const f = await fixture();
  const seeded = seed(f);
  try { await run(f, seeded, await mountApp(f, 'owner', log ? { ...options, api: realApi(f, 'owner', { log }) } : options)); } finally { f.db.close(); }
}


const modeButton = (dom, mode) => one(dom.root, e => e.getAttribute('data-search-mode') === mode, `no ${mode} button`);
const quickPaths = log => log.filter(path => path.includes('/search/quick'));

test('the Library search has a Locations | Everything toggle beside the box, Locations selected by default', async () => {
  await withApp(async (f, seeded, dom) => {
    const group = one(dom.root, e => e.getAttribute('aria-label') === 'Search in');
    assert.equal(group.getAttribute('role'), 'group');
    const buttons = all(group, e => e.hasAttribute('data-search-mode'));
    assert.deepEqual(buttons.map(b => b.getAttribute('data-search-mode')), ['locations', 'everything']);
    assert.deepEqual(buttons.map(b => textOf(b)), ['Locations', 'Everything']);
    assert.ok(buttons.every(b => b.tag === 'button' && b.getAttribute('type') === 'button'), 'real buttons');
    assert.deepEqual(buttons.map(b => b.getAttribute('aria-pressed')), ['true', 'false'], 'Locations is the default mode');
    assert.equal(group.parent, el(dom, 'location-search').parent.parent, 'it sits in the same bar as the box');
    assert.equal(el(dom, 'location-search').getAttribute('placeholder'), 'Search locations');
  });
});

test('Locations mode filters the locations on the page: no sermons are listed and no search request is made', async () => {
  const log = [];
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'harbor');
    assert.deepEqual(cardNames(dom), ['Harbor Chapel']);
    assert.equal(all(dom.root, e => e.hasAttribute('data-library-sermon')).length, 0, 'no sermon rows in the Library');
    assert.equal(all(dom.root, e => e.hasAttribute('data-search-group')).length, 0, 'no result groups either');
    assert.equal(quickPaths(log).length, 0, 'typing sends no /search/quick request');
    assert.match(textOf(el(dom, 'result-count')), /Showing 1 location matching “harbor”/);
    assert.equal(dom.hash(), '#/library', 'still on the Library');
  }, { log });
});

test('a search with no matching location shows the locations empty state, never a sermon match', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'Lights');
    assert.deepEqual(cardNames(dom), [], 'a sermon title is not a location match');
    assert.match(textOf(one(dom.root, e => e.hasClass('state-empty'))), /No locations match your search/);
  });
});

test('Locations mode pressed again stays on the Library', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'harbor');
    modeButton(dom, 'locations').dispatch('click');
    assert.equal(dom.hash(), '#/library');
    assert.equal(modeButton(dom, 'locations').getAttribute('aria-pressed'), 'true');
  });
});

test('choosing Everything opens the Search page with the typed text', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'harbor lights');
    modeButton(dom, 'everything').dispatch('click');
    await settle();
    assert.equal(dom.hash(), '#/search?q=harbor+lights&scope=everything');
    assert.ok(one(dom.root, e => e.getAttribute('data-view') === 'search'), 'the Search page is showing');
    assert.equal(el(dom, 'search-q').value, 'harbor lights', 'its box carries the query');
  });
});

test('A12: a query with no location hit offers "Search everything for \'<q>\'", which opens the Search page in Everything mode', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, '  zzzz   qqqq ');
    const action = one(dom.root, e => e.getAttribute('data-action') === 'search-everything');
    assert.equal(action.tag, 'button');
    assert.equal(textOf(action), "Search everything for 'zzzz qqqq'", 'the query is shown tidied');
    assert.ok(one(dom.root, e => e.getAttribute('data-action') === 'clear-search'), 'Clear search stays beside it');
    action.dispatch('click');
    await settle();
    assert.equal(dom.hash(), '#/search?q=zzzz+qqqq&scope=everything');
    assert.equal(el(dom, 'search-q').value, 'zzzz qqqq');
    assert.equal(el(dom, 'search-q').getAttribute('placeholder'), 'Search sermons or locations', 'Everything view placeholder');
    const everything = all(dom.root, e => e.getAttribute('data-scope') === 'everything')[0];
    assert.equal(everything.getAttribute('aria-pressed'), 'true');
  });
});

test('A12: the Search everything action is absent while a location matches, and carries Include archived', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'harbor');
    assert.equal(all(dom.root, e => e.getAttribute('data-action') === 'search-everything').length, 0, 'a location matched');
    await type(dom, 'Lights');
    assert.equal(all(dom.root, e => e.getAttribute('data-action') === 'search-everything').length, 1, 'a sermon title is not a location hit');
    one(dom.root, e => e.getAttribute('data-include-archived') !== null && e.getAttribute('id') === 'include-archived').dispatch('change', { target: { checked: true } });
    await settle();
    await type(dom, 'Lights');
    one(dom.root, e => e.getAttribute('data-action') === 'search-everything').dispatch('click');
    await settle();
    assert.equal(dom.hash(), '#/search?q=Lights&scope=everything&archived=1');
  });
});

test('A12: a location hidden only by the place filters is not a miss, so no Search everything action', async () => {
  await withApp(async (f, seeded, dom) => {
    dom.go('#/library?continent=oceania');
    await settle();
    await type(dom, 'harbor');
    assert.match(textOf(one(dom.root, e => e.hasClass('state-empty'))), /No locations match your filters/);
    assert.equal(all(dom.root, e => e.getAttribute('data-action') === 'search-everything').length, 0);
  });
});

test('Everything with nothing typed opens an empty Search page, and Include archived is carried along', async () => {
  await withApp(async (f, seeded, dom) => {
    modeButton(dom, 'everything').dispatch('click');
    await settle();
    assert.equal(dom.hash(), '#/search?scope=everything');
  });
  await withApp(async (f, seeded, dom) => {
    const archived = el(dom, 'include-archived');
    archived.dispatch('change', { target: { checked: true } });
    await settle();
    await type(dom, 'harbor');
    modeButton(dom, 'everything').dispatch('click');
    await settle();
    assert.equal(dom.hash(), '#/search?q=harbor&scope=everything&archived=1');
  });
});

test('coming back to the Library from Search shows Locations mode with the same search and results', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'harbor');
    modeButton(dom, 'everything').dispatch('click');
    await settle();
    dom.go('#/library');
    await settle();
    assert.equal(modeButton(dom, 'locations').getAttribute('aria-pressed'), 'true');
    assert.equal(modeButton(dom, 'everything').getAttribute('aria-pressed'), 'false');
    assert.equal(el(dom, 'location-search').value, 'harbor');
    assert.deepEqual(cardNames(dom), ['Harbor Chapel']);
  });
});

test('the Library search never shows another workspace\'s locations', async () => {
  await withApp(async (f, seeded, dom) => {
    await type(dom, 'beta');
    assert.deepEqual(cardNames(dom), [], 'workspace 2\'s Harbor Beta is not here');
    await type(dom, 'harbor');
    assert.deepEqual(cardNames(dom), ['Harbor Chapel']);
    assert.doesNotMatch(textOf(dom.root), /Beta|Secret/);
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
