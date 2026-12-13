// T5: the Search page's scope chips (Places, Sermons, Note text, Everything), the snippet with its highlighted match, the old
// #/search?scope=bible and scope=notes addresses, and the "search everything" jump from the Library and All Sermons quick
// filters. The app runs under the small fake DOM against the real API handler and in-memory D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { indexVersion } from '../src/search/index.ts';
import { fixture, ids, origin, ROLES } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const { createApp } = await import(J('app.js'));
const { createApi } = await import(J('api.js'));
const { legacyRedirect, parseRoute, hrefFor, hasSearchScope, SCOPES, canonicalScope } = await import(J('router.js'));
const { highlightParts, shapeSearch } = await import(J('search-model.js'));
const { filterRows, filterEntries } = await import(J('all-sermons-model.js'));

/** The real Worker handler as `actor`; every request is recorded as "METHOD path". */
function realApi(f, actor, calls) {
  const fetchImpl = async (path, init) => {
    calls.push(init.method + ' ' + path);
    return handleRequest(new Request(origin + path, {
      method: init.method,
      headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) },
      body: init.body
    }), f.env);
  };
  return createApi({ fetchImpl });
}

async function mountApp(f, actor, { hash = '#/search', layout = 'original' } = {}) {
  const calls = [];
  const api = realApi(f, actor, calls);
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  document.documentElement.setAttribute('data-layout', layout);
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div'), pushed: [], replaced: [], calls };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: dom.toast,
    getHash: () => current,
    setHash: next => { dom.pushed.push(next); current = next; app.render(); },
    replaceHash: next => { dom.replaced.push(next); current = next; app.render(); },
    redirect: next => { dom.replaced.push(next); current = next; },
    today: () => '2026-11-13', navigate() {}, initialLayout: layout
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  await app.idle();
  return dom;
}

async function until(check, message) {
  for (let i = 0; i < 300; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
async function withFixture(run) {
  const f = await fixture();
  try { await run(f); await settle(); } finally { f.db.close(); delete globalThis.document; }
}

// ---------------------------------------------------------------- data
const uuid = (kind, n) => `${kind}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const S = n => (n === 1 ? ids.sermon1 : uuid('c8', n));
const V = n => (n === 1 ? ids.version1 : uuid('d8', n));
let eventSeq = 100;

/** A sermon with one Google Doc version whose notes are indexed, preached once at Harbor Chapel. */
async function addSermon(f, n, { title, passage = null, notes, tag = null, on = '2025-06-01', place = ids.place1 }) {
  if (n !== 1) {
    f.db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage) VALUES (?,?,?,?)', [S(n), ids.w1, title, passage]);
    if (passage) f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, S(n), passage]);
    f.db.execute('INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id) VALUES (?,?,?,?,?,?)', [V(n), ids.w1, S(n), 'Original', 'google_doc', 'docId' + String(n).padStart(8, '0')]);
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)', [uuid('f8', ++eventSeq), ids.w1, S(n), V(n), place, on, 'exact']);
  }
  if (notes) {
    f.db.execute('UPDATE sermon_versions SET index_consent_by=?, index_consent_at=?, indexing_state=? WHERE id=?', [ids.owner, '2025-06-01 10:00:00', 'queued', V(n)]);
    await indexVersion(f.env.DB, { workspaceId: ids.w1, versionId: V(n), text: notes, actorId: ids.owner });
  }
  if (tag) {
    const id = uuid('a8', n);
    f.db.execute('INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,?,?)', [id, ids.w1, tag, tag]);
    f.db.execute('INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,?,0)', [ids.w1, S(n), id, 'manual']);
  }
}

const START_NOTES = 'Grace carries us through the week and into the next one.';
const MIDDLE_NOTES = 'We began slowly. '.repeat(10) + 'Paul hears that grace is enough' + ' and we keep listening to him.'.repeat(5);
const END_NOTES = 'We rest in the one thing that holds: grace';
const MARKUP_NOTES = 'Use <b>grace</b> & <script>alert(1)</script> <img src=x onerror=alert(2)> daily';

/** Sermon 1 (Alpha Hope Sermon, John 3:16) plus four whose notes put "grace" at the start, middle and end of a snippet and among markup characters. */
async function seed(f) {
  await addSermon(f, 1, { notes: 'For God so loved the world, John 3:16 says it plainly.' });
  await addSermon(f, 2, { title: 'Beta Start', passage: 'Romans 5:20', notes: START_NOTES, tag: 'grace', on: '2025-06-01' });
  await addSermon(f, 3, { title: 'Gamma Middle', passage: 'Psalm 23', notes: MIDDLE_NOTES, on: '2025-07-06' });
  await addSermon(f, 4, { title: 'Delta End', notes: END_NOTES, on: '2025-08-03' });
  await addSermon(f, 5, { title: 'Epsilon Markup', notes: MARKUP_NOTES, on: '2025-09-07' });
}

// ---------------------------------------------------------------- reading the page
const chips = dom => all(dom.root, e => e.hasAttribute('data-scope') && e.tag === 'button');
const pressed = dom => chips(dom).filter(e => e.getAttribute('aria-pressed') === 'true').map(e => e.getAttribute('data-scope'));
const chip = (dom, scope) => one(dom.root, e => e.tag === 'button' && e.getAttribute('data-scope') === scope, `no ${scope} chip`);
const searchCalls = dom => dom.calls.filter(call => call.includes('/search?'));
const quickCalls = dom => dom.calls.filter(call => call.includes('/search/quick?'));
const resultItems = dom => all(dom.root, e => e.hasClass('result-item'));
const itemFor = (dom, title) => one(dom.root, e => e.hasClass('result-item') && textOf(one(e, c => c.hasClass('result-title'))).trim() === title, `no result for ${title}`);
const settled = dom => all(dom.root, e => e.getAttribute('aria-busy') === 'true').length === 0;
const done = dom => settled(dom) && (resultItems(dom).length > 0 || all(dom.root, e => e.getAttribute('data-state') === 'no-match' || e.hasClass('search-group-empty')).length > 0);
const type = (box, value) => { box.value = value; box.dispatch('input'); };
const sermonRows = dom => all(dom.root, e => e.hasAttribute('data-sermon-row'));
const byAttr = (dom, attr, value) => one(dom.root, e => e.getAttribute(attr) === value, `missing [${attr}=${value}]`);

// ---------------------------------------------------------------- scope chips

test('the Search page has four scope chips, Places, Sermons, Note text and Everything, and Everything is the default', () => withFixture(async f => {
  const dom = await mountApp(f, 'owner', { hash: '#/search' });
  assert.deepEqual(chips(dom).map(e => [e.getAttribute('data-scope'), textOf(e).trim()]), [['places', 'Places'], ['sermons', 'Sermons'], ['note_text', 'Note text'], ['everything', 'Everything']]);
  assert.deepEqual(SCOPES.map(([key]) => key), ['places', 'sermons', 'note_text', 'everything']);
  assert.deepEqual(pressed(dom), ['everything']);
  assert.equal(one(dom.root, e => e.getAttribute('role') === 'group' && e.getAttribute('aria-label') === 'Search in').children.length, 4);
  assert.equal(searchCalls(dom).length, 0, 'no request without a query');
}));

test('each chip sends its scope to GET /search', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/search?q=grace&scope=everything' });
  await until(() => done(dom), 'everything results');
  assert.match(searchCalls(dom).at(-1), /[?&]scope=everything(&|$)/);
  assert.equal(quickCalls(dom).length, 1, 'Everything also asks for the quick pass');
  for (const scope of ['places', 'sermons', 'note_text', 'everything']) {
    const before = searchCalls(dom).length;
    chip(dom, scope).dispatch('click');
    await until(() => pressed(dom).join() === scope && searchCalls(dom).length === before + 1, `${scope} chip sent its request`);
    assert.match(searchCalls(dom).at(-1), new RegExp(`[?&]scope=${scope}(&|$)`), `the ${scope} chip sends scope=${scope}`);
    assert.equal(dom.hash(), `#/search?q=grace&scope=${scope}`);
    await until(() => settled(dom), `${scope} settled`);
  }
  assert.equal(quickCalls(dom).length, 2, 'only the Everything chip asks for the quick pass, and it did so twice');
}));

test('a chip keeps Include archived: the address and the request carry it for every scope', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/search?q=grace&scope=everything&archived=1' });
  await until(() => done(dom), 'everything results');
  for (const scope of ['places', 'sermons', 'note_text', 'everything']) {
    const before = searchCalls(dom).length;
    byAttr(dom, 'id', 'search-archived').checked = true; // a browser sets this from the checked attribute; the fake DOM does not
    chip(dom, scope).dispatch('click');
    await until(() => pressed(dom).join() === scope && searchCalls(dom).length === before + 1, `${scope} chip sent its request`);
    assert.equal(dom.hash(), `#/search?q=grace&scope=${scope}&archived=1`);
    assert.match(searchCalls(dom).at(-1), /include_archived=true/, `the ${scope} chip keeps Include archived`);
    await until(() => settled(dom), `${scope} settled`);
  }
  const off = await mountApp(f, 'owner', { hash: '#/search?q=grace&scope=everything' });
  await until(() => done(off), 'results without archived');
  chip(off, 'sermons').dispatch('click');
  await until(() => off.hash() === '#/search?q=grace&scope=sermons', 'no archived when it is off');
  assert.match(searchCalls(off).at(-1), /include_archived=false/);
}));

test('the scope that is sent is the one in the address, and the other parts of the query are kept', () => withFixture(async f => {
  await seed(f);
  for (const scope of ['places', 'sermons', 'note_text', 'everything']) {
    const dom = await mountApp(f, 'owner', { hash: `#/search?q=grace&scope=${scope}&archived=1` });
    await until(() => settled(dom) && searchCalls(dom).length > 0, `${scope} asked`);
    const call = searchCalls(dom).at(-1);
    assert.match(call, new RegExp(`[?&]scope=${scope}(&|$)`));
    assert.match(call, /include_archived=true/);
    assert.match(call, /[?&]q=grace(&|$)/);
    assert.deepEqual(pressed(dom), [scope]);
  }
}));

test('each scope shows only its part: Places lists locations, Sermons sermons, Note text snippets', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/search?q=harbor&scope=places' });
  await until(() => all(dom.root, e => e.getAttribute('data-search-location') === ids.place1).length === 1 && settled(dom), 'places');
  assert.equal(resultItems(dom).length, 0, 'Places lists no sermons');
  assert.match(textOf(one(dom.root, e => e.hasClass('result-count'))), /^1 matching location for “harbor”$/);
  assert.match(textOf(one(dom.root, e => e.hasClass('search-group-empty'))), /5 sermons · 5 preachings/);
  assert.equal(all(dom.root, e => e.tag === 'mark').length, 0);

  dom.go('#/search?q=beta&scope=sermons');
  await until(() => resultItems(dom).length === 1 && settled(dom), 'sermons');
  assert.equal(textOf(one(itemFor(dom, 'Beta Start'), e => e.hasClass('result-meta'))).includes('Found in notes'), false, 'Sermons never reads notes');
  assert.equal(all(dom.root, e => e.hasAttribute('data-has-notes')).length, 0);

  dom.go('#/search?q=grace&scope=note_text');
  await until(() => resultItems(dom).length === 4 && settled(dom), 'note text');
  assert.equal(all(dom.root, e => e.hasAttribute('data-has-metadata')).length, 0, 'Note text shows no sermon metadata');
  assert.equal(all(dom.root, e => e.hasClass('excerpt')).length, 4, 'every note hit shows a snippet');
}));

test('Bible reference queries still return results in Sermons, Note text and Everything', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/search?q=John%203%3A16&scope=sermons' });
  await until(() => resultItems(dom).length === 1 && settled(dom), 'sermons by passage');
  assert.match(textOf(itemFor(dom, 'Alpha Hope Sermon')), /Sermon passage/);
  dom.go('#/search?q=John%203%3A16&scope=note_text');
  await until(() => resultItems(dom).length === 1 && settled(dom) && all(dom.root, e => e.hasAttribute('data-has-notes')).length === 1, 'notes by reference');
  assert.equal(all(dom.root, e => e.tag === 'mark').length, 1);
  dom.go('#/search?q=John%203%3A16&scope=everything');
  await until(() => settled(dom) && resultItems(dom).length === 1 && all(dom.root, e => e.hasAttribute('data-has-notes')).length === 1 && all(dom.root, e => e.hasAttribute('data-has-metadata')).length === 1, 'both parts, one card');
}));

test('Owner, Editor and Viewer each get the chips and the same results, and nobody gets a write control', () => withFixture(async f => {
  await seed(f);
  for (const role of ROLES) {
    const dom = await mountApp(f, role, { hash: '#/search?q=grace&scope=note_text' });
    await until(() => resultItems(dom).length === 4 && settled(dom), `${role} results`);
    assert.deepEqual(chips(dom).map(e => e.getAttribute('data-scope')), ['places', 'sermons', 'note_text', 'everything'], role);
    assert.deepEqual(pressed(dom), ['note_text'], role);
    const writeControls = all(dom.root, e => ['button', 'a'].includes(e.tag) && /^(add|edit|delete|new|archive|import)/i.test(textOf(e).trim()));
    assert.equal(writeControls.length, 0, `${role} sees no write control on Search`);
  }
}));

// ---------------------------------------------------------------- old addresses

test('#/search?scope=bible and scope=notes are replaced by Sermons and Note text', () => {
  assert.equal(legacyRedirect('#/search?q=John%203%3A16&scope=bible'), '#/search?q=John+3%3A16&scope=sermons');
  assert.equal(legacyRedirect('#/search?q=grace&scope=notes&archived=1'), '#/search?q=grace&scope=note_text&archived=1');
  assert.equal(legacyRedirect('#/search?scope=bible'), '#/search?scope=sermons');
  for (const hash of ['#/search', '#/search?q=x', '#/search?scope=everything', '#/search?scope=places', '#/search?scope=sermons', '#/search?scope=note_text',
    '#/search?scope=constructor', '#/search?scope=nonsense', '#/sermons/' + ids.sermon1 + '?scope=bible', '#/library?scope=bible']) {
    assert.equal(legacyRedirect(hash), null, hash);
  }
  assert.equal(hasSearchScope('#/search?scope=bible'), true);
  for (const [legacy, scope] of [['bible', 'sermons'], ['notes', 'note_text'], ['everything', 'everything'], ['places', 'places'], ['nonsense', 'everything'], ['constructor', 'everything'], [undefined, 'everything']]) {
    assert.equal(canonicalScope(legacy), scope, String(legacy));
    assert.equal(parseRoute(`#/search?q=x&scope=${legacy}`).scope, scope);
  }
  assert.equal(hrefFor({ name: 'search', q: 'x', scope: 'note_text' }), '#/search?q=x&scope=note_text');
  // A sermon opened from a search that used an old name returns to the new one.
  assert.equal(parseRoute(`#/sermons/${ids.sermon1}?from=search&sq=grace&scope=notes`).searchReturn.scope, 'note_text');
});

test('opening an old scope address replaces it, never pushes it, and selects the new chip', () => withFixture(async f => {
  await seed(f);
  for (const [legacy, scope, selector] of [['bible', 'sermons', 'sermons'], ['notes', 'note_text', 'note_text']]) {
    const dom = await mountApp(f, 'owner', { hash: `#/search?q=grace&scope=${legacy}` });
    assert.deepEqual(dom.replaced, [`#/search?q=grace&scope=${scope}`], `${legacy} is replaced by ${scope}`);
    assert.deepEqual(dom.pushed, [], 'Back never returns to the old address');
    assert.equal(dom.hash(), `#/search?q=grace&scope=${scope}`);
    assert.deepEqual(pressed(dom), [selector]);
    await until(() => settled(dom) && searchCalls(dom).length > 0, 'searched');
    assert.match(searchCalls(dom).at(-1), new RegExp(`[?&]scope=${scope}(&|$)`), 'the new name is what the server is asked');
    assert.ok(!searchCalls(dom).some(call => /scope=(bible|notes)/.test(call)), 'the old name is never sent');
  }
}));

// ---------------------------------------------------------------- snippets

const excerptOf = item => one(item, e => e.hasClass('excerpt'));
/** The pieces of a snippet in order: [{ text, mark }]. */
const pieces = excerpt => excerpt.children.map(child => ({ text: textOf(child), mark: child.nodeType === 1 && child.tag === 'mark' }));
async function serverExcerpt(f, q, title) {
  const body = (await f.call('GET', f.w(`/search?q=${encodeURIComponent(q)}&scope=note_text`), 'owner')).json;
  return body.notesMatches.find(hit => hit.sermon_title === title).excerpt;
}

test('highlight offsets at the start, middle and end of a snippet land on the matched words', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/search?q=grace&scope=note_text' });
  await until(() => resultItems(dom).length === 4 && settled(dom), 'snippets');
  const cases = [['Beta Start', 'start'], ['Gamma Middle', 'middle'], ['Delta End', 'end']];
  for (const [title, where] of cases) {
    const server = await serverExcerpt(f, 'grace', title);
    const shown = pieces(excerptOf(itemFor(dom, title)));
    assert.equal(shown.map(p => p.text).join(''), server.text, `${where}: the snippet text is what the server sent, nothing added or lost`);
    const [first] = server.highlights;
    const marks = shown.filter(p => p.mark);
    assert.ok(marks.length >= 1, where);
    assert.equal(marks[0].text, where === 'start' ? 'Grace' : 'grace', `${where}: the match keeps the casing of the notes`);
    const before = shown.slice(0, shown.findIndex(p => p.mark)).map(p => p.text).join('');
    assert.equal(before.length, first.start, `${where}: the mark starts at the server's offset`);
    if (where === 'start') { assert.equal(first.start, 0); assert.equal(shown[0].mark, true, 'the snippet opens on the match'); }
    if (where === 'middle') { assert.ok(first.start > 20 && first.end < server.text.length - 20, 'text before and after'); assert.equal(shown[0].mark, false); assert.equal(shown.at(-1).mark, false); }
    if (where === 'end') { assert.equal(first.end, server.text.length); assert.equal(shown.at(-1).mark, true, 'the snippet closes on the match'); assert.equal(shown.at(-1).text, 'grace'); }
  }
  // A snippet that starts partway through the notes is marked (the page draws an ellipsis from it); one that starts at the top is not.
  const middle = await serverExcerpt(f, 'grace is enough', 'Gamma Middle');
  assert.ok(middle.text_offset > 0);
  assert.equal(excerptOf(itemFor(dom, 'Gamma Middle')).hasAttribute('data-cut-start'), true);
  assert.equal(excerptOf(itemFor(dom, 'Beta Start')).hasAttribute('data-cut-start'), false);
  assert.equal(excerptOf(itemFor(dom, 'Delta End')).hasAttribute('data-cut-start'), (await serverExcerpt(f, 'grace', 'Delta End')).text_offset > 0);
}));

test('a snippet with markup characters stays text: no element, no entity, the characters shown as typed', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/search?q=grace&scope=note_text' });
  await until(() => resultItems(dom).length === 4 && settled(dom), 'snippets');
  const item = itemFor(dom, 'Epsilon Markup');
  const excerpt = excerptOf(item);
  assert.equal(textOf(excerpt), MARKUP_NOTES, 'the characters < > & are shown exactly');
  assert.deepEqual(all(excerpt, e => true).map(e => e.tag), ['mark'], 'the only element in a snippet is the highlight');
  assert.deepEqual(pieces(excerpt).filter(p => p.mark).map(p => p.text), ['grace']);
  for (const tag of ['b', 'script', 'img', 'em']) assert.equal(all(dom.root, e => e.tag === tag).length, 0, `no <${tag}> element`);
  assert.equal(all(dom.root, e => e.hasAttribute('onerror')).length, 0);
  // The same through the model, for a response the server never sent.
  const text = '<img src=x onerror=alert(1)>grace&amp;<b>';
  assert.deepEqual(highlightParts(text, [{ start: 28, end: 33 }]).map(p => p.text), ['<img src=x onerror=alert(1)>', 'grace', '&amp;<b>']);
}));

test('a highlight past the end of the text is cut to it, and overlapping ranges are merged', () => {
  assert.deepEqual(highlightParts('grace is enough', [{ start: 9, end: 99 }]), [{ text: 'grace is ', mark: false }, { text: 'enough', mark: true }]);
  assert.deepEqual(highlightParts('grace', [{ start: 5, end: 9 }]), [{ text: 'grace', mark: false }], 'a range that starts after the text is dropped');
  assert.deepEqual(highlightParts('grace is enough', [{ start: 0, end: 7 }, { start: 4, end: 9 }]).map(p => [p.text, p.mark]), [['grace is ', true], ['enough', false]]);
  assert.deepEqual(highlightParts('🙏 grace', [{ start: 3, end: 8 }]).map(p => [p.text, p.mark]), [['🙏 ', false], ['grace', true]]);
});

test('a highlight can sit at the first and the last character of a snippet', () => {
  assert.deepEqual(highlightParts('grace is enough', [{ start: 0, end: 5 }]), [{ text: 'grace', mark: true }, { text: ' is enough', mark: false }]);
  assert.deepEqual(highlightParts('is enough grace', [{ start: 10, end: 15 }]), [{ text: 'is enough ', mark: false }, { text: 'grace', mark: true }]);
  assert.deepEqual(highlightParts('grace', [{ start: 0, end: 5 }]), [{ text: 'grace', mark: true }]);
  assert.deepEqual(highlightParts('a grace b', [{ start: 2, end: 7 }]).map(p => p.mark), [false, true, false]);
  assert.deepEqual(highlightParts('grace and grace', [{ start: 0, end: 5 }, { start: 10, end: 15 }]).map(p => [p.text, p.mark]), [['grace', true], [' and ', false], ['grace', true]]);
});

test('each scope shapes only its own part, even when the stage holds more', () => {
  const data = { query: { kind: 'text' }, locations: [{ id: 'p1', name: 'Harbor' }], sermonMatches: [{ sermon_id: 's1', place_id: 'p1' }], notesMatches: [{ sermon_id: 's2', place_id: 'p1' }] };
  const stage = { phase: 'ready', data };
  const shape = scope => shapeSearch({ scope, quick: scope === 'everything' ? stage : null, deep: stage, q: 'x' });
  const counts = s => [s.sermons.length, s.notes.length, s.locations.length];
  assert.deepEqual(counts(shape('places')), [0, 0, 1]);
  assert.deepEqual(counts(shape('sermons')), [1, 0, 0]);
  assert.deepEqual(counts(shape('note_text')), [0, 1, 0]);
  assert.deepEqual(counts(shape('everything')), [1, 1, 1]);
});

// ---------------------------------------------------------------- quick filters jump to the Search page

test('the Library quick filter jumps to Everything with the query kept', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/library' });
  type(byAttr(dom, 'id', 'location-search'), 'harbor');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.deepEqual(dom.pushed, ['#/search?q=harbor&scope=everything']);
  await until(() => done(dom), 'search ran');
  assert.equal(byAttr(dom, 'id', 'search-q').value, 'harbor', 'the Search page opens with the query in its box');
  assert.deepEqual(pressed(dom), ['everything']);
  assert.match(searchCalls(dom).at(-1), /[?&]q=harbor&scope=everything/);
  // Spaces are tidied, not lost, and an empty box jumps with no query.
  dom.go('#/library');
  type(byAttr(dom, 'id', 'location-search'), 'harbor');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.doesNotMatch(dom.pushed.at(-1), /archived/, 'no archived while the switch is off');
  dom.go('#/library');
  type(byAttr(dom, 'id', 'location-search'), '  grace   is enough ');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.equal(dom.pushed.at(-1), '#/search?q=grace+is+enough&scope=everything');
  dom.go('#/library');
  assert.equal(byAttr(dom, 'id', 'location-search').value, '  grace   is enough ', 'the Library keeps what was typed');
  type(byAttr(dom, 'id', 'location-search'), '');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.equal(dom.pushed.at(-1), '#/search?scope=everything');

  // Include archived is carried from the Library too. The switch is shared, so turn it on from All Sermons.
  dom.go('#/all-sermons');
  await until(() => all(dom.root, e => e.getAttribute('id') === 'include-archived').length === 1, 'switch');
  const archived = byAttr(dom, 'id', 'include-archived');
  archived.checked = true;
  archived.dispatch('change');
  await settle();
  dom.go('#/library');
  type(byAttr(dom, 'id', 'location-search'), 'harbor');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.equal(dom.pushed.at(-1), '#/search?q=harbor&scope=everything&archived=1');
}));

test('the All Sermons quick filter jumps to Everything with the query kept, from the toggle and from the no-match action', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons' });
  await until(() => sermonRows(dom).length === 5, 'rows');
  const box = byAttr(dom, 'id', 'all-sermons-search');
  assert.deepEqual(all(dom.root, e => e.hasAttribute('data-search-mode')).map(e => [e.getAttribute('data-search-mode'), e.getAttribute('aria-pressed')]), [['sermons', 'true'], ['everything', 'false']]);
  type(box, '  grace   is enough ');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.deepEqual(dom.pushed, ['#/search?q=grace+is+enough&scope=everything'], 'the toggle tidies spaces like the no-match action');
  dom.go('#/all-sermons');
  await until(() => sermonRows(dom).length === 0, 'rows filtered by the untidy words');
  type(byAttr(dom, 'id', 'all-sermons-search'), '');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.equal(dom.pushed.at(-1), '#/search?scope=everything', 'an empty box jumps with no query');
  dom.pushed.length = 0;
  dom.go('#/all-sermons');
  await until(() => sermonRows(dom).length === 5, 'rows again');
  type(byAttr(dom, 'id', 'all-sermons-search'), 'grace');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.deepEqual(dom.pushed, ['#/search?q=grace&scope=everything']);
  await until(() => done(dom), 'search ran');
  assert.equal(byAttr(dom, 'id', 'search-q').value, 'grace');
  assert.deepEqual(pressed(dom), ['everything']);
  assert.match(searchCalls(dom).at(-1), /[?&]q=grace&scope=everything/);

  // A filter nothing matches offers the same jump. The page keeps the words it was left with, as the Library does.
  dom.go('#/all-sermons');
  await until(() => sermonRows(dom).length === 1, 'rows again, still filtered by "grace"');
  assert.equal(byAttr(dom, 'id', 'all-sermons-search').value, 'grace');
  type(byAttr(dom, 'id', 'all-sermons-search'), '  zzzz  qqq ');
  assert.equal(sermonRows(dom).length, 0);
  const action = byAttr(dom, 'data-action', 'search-everything');
  assert.equal(textOf(action).trim(), "Search everything for 'zzzz qqq'");
  action.dispatch('click');
  assert.equal(dom.pushed.at(-1), '#/search?q=zzzz+qqq&scope=everything');
  await until(() => settled(dom) && all(dom.root, e => e.getAttribute('data-state') === 'no-match').length === 1, 'nothing found');

  // Include archived is carried, as the Library carries it.
  dom.go('#/all-sermons');
  await until(() => all(dom.root, e => e.getAttribute('id') === 'include-archived').length === 1, 'switch');
  const archived = byAttr(dom, 'id', 'include-archived');
  archived.checked = true;
  archived.dispatch('change');
  await settle();
  type(byAttr(dom, 'id', 'all-sermons-search'), 'grace');
  byAttr(dom, 'data-search-mode', 'everything').dispatch('click');
  assert.equal(dom.pushed.at(-1), '#/search?q=grace&scope=everything&archived=1');
}));

// ---------------------------------------------------------------- the All Sermons quick filter

test('the All Sermons quick filter narrows the list as you type, sends nothing, and keeps focus in the box', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons' });
  await until(() => sermonRows(dom).length === 5, 'rows');
  const calls = dom.calls.length;
  const box = byAttr(dom, 'id', 'all-sermons-search');
  box.focus();
  const titles = () => sermonRows(dom).map(row => textOf(one(row, e => e.hasClass('row-title-link'))).trim()).sort();
  type(box, 'beta');
  assert.deepEqual(titles(), ['Beta Start']);
  assert.equal(textOf(byAttr(dom, 'id', 'all-sermons-summary')), 'Showing 1 of 5 sermons matching “beta”', 'the page summary says what is left');
  assert.equal(dom.document.activeElement, box, 'typing keeps focus in the box');
  assert.equal(box, byAttr(dom, 'id', 'all-sermons-search'), 'the box is not replaced while typing');
  type(box, 'psalm');
  assert.deepEqual(titles(), ['Gamma Middle'], 'Scripture is searched');
  type(box, 'harbor');
  assert.equal(titles().length, 5, 'a location is searched');
  type(box, 'GRACE');
  assert.deepEqual(titles(), ['Beta Start'], 'a tag is searched, case does not matter');
  type(box, 'beta  start');
  assert.deepEqual(titles(), ['Beta Start'], 'every word must match, in any order');
  type(box, 'start beta');
  assert.deepEqual(titles(), ['Beta Start']);
  type(box, 'beta middle');
  assert.deepEqual(titles(), [], 'a word that is on another sermon does not match');
  type(box, '');
  assert.equal(titles().length, 5);
  assert.equal(textOf(byAttr(dom, 'id', 'all-sermons-summary')), '5 sermons · 5 preachings', 'the summary is back to the whole list');
  assert.equal(all(dom.root, e => e.getAttribute('id') === 'all-sermons-count').length, 0, 'there is no separate count line');
  assert.equal(dom.calls.length, calls, 'filtering reads what is loaded and sends no request');
}));

test('the filter is kept through a sort, a tag and a view change, and works in the Timeline', () => withFixture(async f => {
  await seed(f);
  const dom = await mountApp(f, 'owner', { hash: '#/all-sermons' });
  await until(() => sermonRows(dom).length === 5, 'rows');
  type(byAttr(dom, 'id', 'all-sermons-search'), 'a');
  const before = sermonRows(dom).length;
  const select = byAttr(dom, 'id', 'all-sermons-sort');
  select.value = 'title';
  select.dispatch('change');
  await until(() => dom.calls.some(call => call.includes('sort=title')) && sermonRows(dom).length === before, 'sorted');
  assert.equal(byAttr(dom, 'id', 'all-sermons-search').value, 'a', 'the words are still in the box after a redraw');
  type(byAttr(dom, 'id', 'all-sermons-search'), 'beta');
  byAttr(dom, 'data-all-view', 'timeline').dispatch('click');
  await until(() => all(dom.root, e => e.hasClass('timeline-entry')).length === 1, 'timeline narrowed');
  assert.equal(byAttr(dom, 'id', 'all-sermons-search').value, 'beta');
  assert.equal(textOf(byAttr(dom, 'id', 'all-sermons-summary')), 'Showing 1 of 5 preachings matching “beta”');
  type(byAttr(dom, 'id', 'all-sermons-search'), 'zzzz');
  assert.match(textOf(one(dom.root, e => e.hasClass('state-empty') || e.hasClass('state'))), /No preachings match your filter/);
  byAttr(dom, 'data-action', 'clear-filter').dispatch('click');
  await until(() => all(dom.root, e => e.hasClass('timeline-entry')).length === 5, 'cleared');
  assert.equal(byAttr(dom, 'id', 'all-sermons-search').value, '');
}));

test('Owner, Editor and Viewer each get the quick filter, and the no-match view has no write control', () => withFixture(async f => {
  await seed(f);
  for (const role of ROLES) {
    const dom = await mountApp(f, role, { hash: '#/all-sermons' });
    await until(() => sermonRows(dom).length === 5, `${role} rows`);
    type(byAttr(dom, 'id', 'all-sermons-search'), 'zzzz');
    assert.equal(sermonRows(dom).length, 0, role);
    assert.equal(textOf(byAttr(dom, 'data-action', 'search-everything')).trim(), "Search everything for 'zzzz'", role);
    assert.equal(all(dom.root, e => e.hasAttribute('data-empty-action')).length, 0, `${role}: a filter that matches nothing is not "no sermons yet", so it offers no Add sermon`);
  }
}));

test('the filter models match whole words in any order, fold accents and read the fields a row shows', () => {
  const rows = [
    { title: 'Café Grace', scripture_references: ['John 3:16'], locations: [{ name: 'Harbor Chapel' }], tags: [{ name: 'trust' }] },
    { title: 'Other', scripture_references: [], locations: [{ name: 'Lakeside' }], tags: [] }
  ];
  assert.equal(filterRows(rows, 'cafe').length, 1, 'accents fold');
  assert.equal(filterRows(rows, 'grace cafe').length, 1);
  assert.equal(filterRows(rows, 'john harbor trust').length, 1, 'scripture, location and tag together');
  assert.equal(filterRows(rows, 'john lakeside').length, 0);
  assert.equal(filterRows(rows, '   ').length, 2, 'blank means everything');
  assert.deepEqual(filterRows([{ title: 'x' }], 'x'), [{ title: 'x' }], 'missing fields are fine');
  const entries = [{ sermon_id: 's1', title: 'A', place_name: 'Harbor', occasion: 'Easter', version_label: 'Guest edition', tags: [{ name: 'hope' }] }, { sermon_id: 's2', title: 'B', tags: [] }];
  assert.equal(filterEntries(entries, 'easter').length, 1);
  assert.equal(filterEntries(entries, 'guest hope').length, 1);
  assert.equal(filterEntries(entries, 'romans', id => (id === 's2' ? 'Romans 8' : '')).length, 1, 'scripture comes from the sermon');
});

test('style sheets: a snippet drops the leading space of a cut and draws its ellipsis from the attribute, the chips are 44px', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.excerpt \{[^}]*white-space: pre-line/);
  assert.match(css, /\.excerpt\[data-cut-start\]::before \{ content: '…'; \}/);
  assert.match(css, /\.search-page \.search-options \.segmented button,[^{]*\{ height: 44px; min-height: 44px; \}/);
  assert.match(css, /\.all-toolbar \.filter-left \{ flex: 1 1 340px; max-width: 460px;/);
});
