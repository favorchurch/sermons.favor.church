// Search, Find in notes, Settings (Places, People & Access, Import Review, Docs & Privacy,
// Workspace). The app runs under a small fake DOM against the real API handler and in-memory D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleRequest } from '../src/auth/app.ts';
import { sha256, SESSION_COOKIE, canManageMember as serverCanManage, canInvite as serverCanInvite } from '../src/auth/security.ts';
import { indexVersion } from '../src/search/index.ts';
import { fixture, ids, origin, ROLES } from './helpers/library-fixture.mjs';
import { PREVIEW_GUEST_NOTES } from '../scripts/theme-preview-data.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const csv = readFileSync(new URL('./fixtures/anonymous-history.csv', import.meta.url), 'utf8');

// ---------------------------------------------------------------- minimal fake DOM

class FakeText {
  constructor(text) { this.nodeType = 3; this.text = text; this.parent = null; }
  get textContent() { return this.text; }
}
class FakeElement {
  constructor(doc, tag) {
    this.doc = doc; this.tag = tag; this.nodeType = 1; this.attrs = new Map(); this.children = [];
    this.parent = null; this.listeners = {}; this.open = false; this._value = undefined;
    this.style = { setProperty: (name, value) => { (this.styles ||= {})[name] = value; } };
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  hasClass(name) { return (this.attrs.get('class') || '').split(/\s+/).includes(name); }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  dispatch(type, event = {}) {
    const e = { type, target: this, preventDefault() {}, ...event };
    for (const handler of this.listeners[type] || []) handler(e);
  }
  adopt(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = this;
    return node;
  }
  append(...nodes) { for (const node of nodes) this.children.push(this.adopt(typeof node === 'string' ? new FakeText(node) : node)); }
  replaceChildren(...nodes) { for (const child of this.children) child.parent = null; this.children = []; this.append(...nodes); }
  remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } }
  get isConnected() { let node = this; while (node.parent) node = node.parent; return node === this.doc.body; }
  get textContent() { return this.children.map(child => child.textContent).join(''); }
  set textContent(text) { this.replaceChildren(String(text)); }
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.tag === 'textarea') return this.textContent;
    if (this.tag === 'select') {
      const options = all(this, e => e.tag === 'option');
      return (options.find(o => o.hasAttribute('selected')) || options[0])?.getAttribute('value') ?? '';
    }
    return this.getAttribute('value') ?? '';
  }
  set value(v) { this._value = String(v); }
  focus() { this.doc.activeElement = this; }
  select() {}
  showModal() { this.open = true; }
  close() { if (!this.open) return; this.open = false; this.dispatch('close'); }
  closest(selector) { for (let node = this; node && node.nodeType === 1; node = node.parent) if (matches(node, selector)) return node; return null; }
  querySelectorAll(selector) { return all(this, e => matches(e, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
class FakeDocument {
  constructor() { this.body = new FakeElement(this, 'body'); this.activeElement = this.body; this.title = ''; }
  createElement(tag) { return new FakeElement(this, tag); }
  createTextNode(text) { return new FakeText(text); }
  make(tag) { return this.createElement(tag); }
}
function matchesCompound(el, compound) {
  let rest = compound.trim();
  const tag = /^[a-z][a-z0-9]*/i.exec(rest);
  if (tag) { if (el.tag !== tag[0].toLowerCase()) return false; rest = rest.slice(tag[0].length); }
  while (rest) {
    let m;
    if ((m = /^#([\w-]+)/.exec(rest))) { if (el.getAttribute('id') !== m[1]) return false; }
    else if ((m = /^\.([\w-]+)/.exec(rest))) { if (!el.hasClass(m[1])) return false; }
    else if ((m = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(rest))) { if (m[2] === undefined ? !el.hasAttribute(m[1]) : el.getAttribute(m[1]) !== m[2]) return false; }
    else if ((m = /^:not\((.+?\])\)/.exec(rest))) { if (matchesCompound(el, m[1])) return false; }
    else throw new Error('fake DOM cannot match selector part: ' + rest);
    rest = rest.slice(m[0].length);
  }
  return true;
}
const matches = (el, selector) => selector.split(/,\s*(?![^(]*\))/).some(part => matchesCompound(el, part));
function all(node, predicate) {
  const found = [];
  for (const child of node.children || []) {
    if (child.nodeType === 1 && predicate(child)) found.push(child);
    if (child.nodeType === 1) found.push(...all(child, predicate));
  }
  return found;
}
const one = (node, predicate, message = 'expected element not found') => {
  const found = all(node, predicate)[0];
  assert.ok(found, message);
  return found;
};
const textOf = node => node?.textContent ?? '';

// ---------------------------------------------------------------- modules under test

const { highlightParts, shapeSearch, stagesFor, matchedOn, noteReason, truncated } = await import(J('search-model.js'));
const { parseRoute, hrefFor, notesHref, legacyRedirect, SETTINGS_SECTIONS } = await import(J('router.js'));
const { rowActions, filterRows, pageOf, flagLabel, statusInfo, PAGE_SIZE } = await import(J('import-model.js'));
const perms = await import(J('permissions.js'));
const { ApiError, describeError, createApi } = await import(J('api.js'));
const { pdfProblem } = await import(J('views/docs-privacy.js'));
const { createApp } = await import(J('app.js'));

// ---------------------------------------------------------------- app harness (real API handler)

let requestsInFlight = 0;
function realApi(f, actor, { onCall } = {}) {
  const fetchImpl = async (path, init) => {
    onCall?.(init.method, path);
    return handleRequest(new Request(origin + path, {
      method: init.method,
      headers: { ...init.headers, ...(actor ? { cookie: SESSION_COOKIE + '=' + f.tokens[actor] } : {}), ...(init.method === 'GET' ? {} : { origin }) },
      body: init.body
    }), f.env);
  };
  return createApi({ fetchImpl: async (...args) => { requestsInFlight++; try { return await fetchImpl(...args); } finally { requestsInFlight--; } } });
}

async function mountApp(f, actor, { hash = '', api, today = '2026-11-13', initialLayout } = {}) {
  const calls = [];
  api ||= realApi(f, actor, { onCall: (method, path) => calls.push(`${method} ${path}`) });
  const document = new FakeDocument();
  document.documentElement = document.make('html');
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div'), calls };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: dom.toast,
    getHash: () => current, setHash: next => { current = next; app.render(); },
    storage: { get: () => null, set() {} }, today: () => today, initialLayout,
    navigate: url => { dom.navigated = url; }
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  return dom;
}
const buttons = (node, label) => all(node, e => e.tag === 'button' && textOf(e).trim() === label);
const byAction = (node, action) => all(node, e => e.getAttribute('data-action') === action);
// One short pause, then for as long as any API request is still running (a loaded host can take far longer than a fixed
// pause), then one more turn so the answer is drawn.
async function settle() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 20));
  await pause();
  for (let i = 0; i < 1000 && requestsInFlight > 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
  await pause();
}
const searchDone = dom =>
  all(dom.root, e => e.getAttribute('aria-busy') === 'true').length === 0 &&
  (all(dom.root, e => e.hasClass('result-group')).length > 0 || all(dom.root, e => e.hasClass('inline-error')).length > 0 || /0 results/.test(textOf(dom.root)));
// One card per sermon: a card is a metadata card when the sermon matched by metadata, a notes card when its notes matched.
const sermonItems = node => all(node, e => e.hasClass('result-item') && e.hasAttribute('data-has-metadata'));
const noteItems = node => all(node, e => e.hasClass('result-item') && e.hasAttribute('data-has-notes'));
const locationGroup = (node, placeId) => one(node, e => e.getAttribute('data-search-location') === placeId, `location group ${placeId}`);
async function until(check, message) {
  for (let i = 0; i < 150; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}
const openDialog = dom => one(dom.document.body, e => e.tag === 'dialog' && e.open, 'expected an open dialog');
const noDialog = dom => all(dom.document.body, e => e.tag === 'dialog' && e.open).length === 0;
const section = (node, title) => one(node, e => e.tag === 'section' && textOf(e.children[0]).startsWith(title), `section ${title}`);

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}

// ---------------------------------------------------------------- library with indexed notes

const SERMON3 = 'c1000000-0000-4000-8000-000000000003';
const vid = n => `d1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOTES = 'Opening. For God so loved the world, John 3:16 says it plainly. Later we read Jn 3:16-18 again and Romans 8 closes the sermon.';
function consent(db, versionId, state = 'queued') {
  db.execute('UPDATE sermon_versions SET index_consent_by=?, index_consent_at=?, indexing_state=? WHERE id=?', [ids.owner, '2025-06-01 10:00:00', state, versionId]);
}
const index = (f, versionId, text) => indexVersion(f.env.DB, { workspaceId: ids.w1, versionId, text, actorId: ids.owner });

/** Sermon 1 gets versions in every search state. Sermon 3 is about John 3 but its notes never say so. */
async function withLibrary(run) {
  await withFixture(async f => {
    consent(f.db, ids.version1);
    await index(f, ids.version1, NOTES);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage) VALUES (?,?,?,?)', [SERMON3, ids.w1, 'Beta Light Sermon', 'John 3:14-17']);
    f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, SERMON3, 'John 3:14-17']);
    f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id) VALUES (?,?,?,?,?,?)`, [vid(3), ids.w1, SERMON3, 'Original', 'google_doc', 'thirdDocId0003']);
    consent(f.db, vid(3));
    await index(f, vid(3), 'This message speaks about harbors, lanterns and Psalm 107 only.');
    for (const [n, label, state] of [[10, 'Indexed miss', 'indexed'], [11, 'Waiting', 'awaiting_consent'], [12, 'Pulled', 'revoked'], [13, 'Fresh', 'not_indexed']]) {
      f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type) VALUES (?,?,?,?,?)`, [vid(n), ids.w1, ids.sermon1, label, 'pdf']);
      if (state === 'indexed') { consent(f.db, vid(n)); await index(f, vid(n), 'Only harbors and lanterns here.'); }
      else f.db.execute('UPDATE sermon_versions SET indexing_state=? WHERE id=?', [state, vid(n)]);
    }
    await run(f);
  });
}

// ================================================================= pure models

test('highlightParts splits text on ranges, merges overlaps and drops bad ranges', () => {
  assert.deepEqual(highlightParts('For God so loved', [{ start: 4, end: 7 }]), [
    { text: 'For ', mark: false }, { text: 'God', mark: true }, { text: ' so loved', mark: false }]);
  assert.deepEqual(highlightParts('abcdef', [{ start: 3, end: 5 }, { start: 0, end: 2 }, { start: 1, end: 4 }]), [
    { text: 'abcde', mark: true }, { text: 'f', mark: false }], 'unsorted and overlapping ranges merge');
  assert.deepEqual(highlightParts('abc', [{ start: 2, end: 99 }]), [{ text: 'ab', mark: false }, { text: 'c', mark: true }], 'end clamps to the text');
  for (const bad of [[{ start: 5, end: 9 }], [{ start: 2, end: 2 }], [{ start: -1, end: 2 }], [{ start: 'a', end: 2 }], [null], null, 'x']) {
    assert.deepEqual(highlightParts('abc', bad), [{ text: 'abc', mark: false }], JSON.stringify(bad));
  }
  assert.deepEqual(highlightParts(undefined, [{ start: 0, end: 1 }]), []);
  // Offsets are UTF-16 code units, so text after an astral character lines up.
  const text = 'a😀 Grace';
  assert.equal(highlightParts(text, [{ start: 4, end: 9 }]).find(p => p.mark).text, 'Grace');
  assert.equal(highlightParts(text, [{ start: 4, end: 9 }]).map(p => p.text).join(''), text);
});

const ready = data => ({ phase: 'ready', data });
const refQuery = { kind: 'reference', label: 'John 3:16' };

test('P9: "No location" is not counted as a location in the search count', () => {
  const textQuery = { kind: 'text' };
  const placed = { place_id: 'p1', place_name: 'Harbor Chapel', preached_on: '2026-01-01', date_precision: 'exact' };
  const count = sermonMatches => shapeSearch({ scope: 'everything', quick: ready({ query: textQuery, sermonMatches, limit: 50 }), deep: ready({ query: textQuery, notesMatches: [], limit: 50 }), q: 'grace' }).summary;
  assert.equal(count([{ sermon_id: 's1', occasions: [placed] }, { sermon_id: 's2', occasions: [] }]), '2 sermons in 1 location and 1 with no location for “grace”');
  assert.equal(count([{ sermon_id: 's1', occasions: [placed] }, { sermon_id: 's2', occasions: [] }, { sermon_id: 's3', occasions: [] }]), '3 sermons in 1 location and 2 with no location for “grace”');
  assert.equal(count([{ sermon_id: 's2', occasions: [] }]), '1 sermon with no location for “grace”');
  assert.equal(count([{ sermon_id: 's1', occasions: [placed] }]), '1 sermon in 1 location for “grace”', 'with every sermon placed the line is unchanged');
});

test('F26: the search count words what the cards show, so one sermon under three locations is "1 sermon in 3 locations"', () => {
  const occasions = ['p1', 'p2', 'p3'].map((id, i) => ({ place_id: id, place_name: `Place ${i + 1}`, preached_on: '2026-01-0' + (i + 1), date_precision: 'exact' }));
  const textQuery = { kind: 'text' };
  const quick = ready({ query: textQuery, sermonMatches: [{ sermon_id: 's1', occasions }], limit: 50 });
  const deep = ready({ query: textQuery, notesMatches: [{ sermon_id: 's1', version_id: 'v1', occasions }], limit: 50 });
  const shaped = shapeSearch({ scope: 'everything', quick, deep, q: 'grace' });
  assert.equal(shaped.locationGroups.length, 3);
  assert.equal(shaped.summary, '1 sermon in 3 locations for “grace”', 'a sermon found in its metadata and its notes is still one sermon');
  // A location that matched by name only is counted after the sermons, not as a place the sermon was preached.
  const withPlace = ready({ query: textQuery, sermonMatches: [{ sermon_id: 's1', occasions: occasions.slice(0, 1) }], locations: [{ place_id: 'p9', display_name: 'Grace Hall' }], limit: 50 });
  assert.equal(shapeSearch({ scope: 'everything', quick: withPlace, deep: ready({ query: textQuery, notesMatches: [], limit: 50 }), q: 'grace' }).summary, '1 sermon in 1 location, plus 1 matching location for “grace”');
  const placesOnly = ready({ query: textQuery, sermonMatches: [], locations: [{ place_id: 'p8', display_name: 'Grace Hall' }, { place_id: 'p9', display_name: 'Grace Annex' }], limit: 50 });
  assert.equal(shapeSearch({ scope: 'everything', quick: placesOnly, deep: ready({ query: textQuery, notesMatches: [], limit: 50 }), q: 'grace' }).summary, '2 matching locations for “grace”');
  assert.equal(shapeSearch({ scope: 'everything', quick: ready({ query: textQuery, sermonMatches: [], limit: 50 }), deep: ready({ query: textQuery, notesMatches: [], limit: 50 }), q: 'zz' }).summary, '0 results for “zz”');
  // Places lists the matching locations from its own answer and never waits for the quick request.
  const placesAnswer = ready({ query: textQuery, scope: 'places', locations: [{ place_id: 'p8', display_name: 'Grace Hall' }], limit: 50 });
  const places = shapeSearch({ scope: 'places', quick: null, deep: placesAnswer, q: 'grace' });
  assert.deepEqual([places.locationGroups.length, places.summary, places.pending, places.usesQuick], [1, '1 matching location for “grace”', false, false]);
  // Sermons and Note text show only their own part, even when the answer carries more.
  const sermonsAnswer = ready({ query: textQuery, scope: 'sermons', sermonMatches: [{ sermon_id: 's1', occasions }], notesMatches: [{ sermon_id: 's2', occasions }], locations: [{ place_id: 'p9', display_name: 'Grace Hall' }], limit: 50 });
  const sermonsOnly = shapeSearch({ scope: 'sermons', quick: null, deep: sermonsAnswer, q: 'grace' });
  assert.deepEqual([sermonsOnly.sermons.length, sermonsOnly.notes.length, sermonsOnly.locations.length], [1, 0, 0]);
  const notesOnly = shapeSearch({ scope: 'note_text', quick: null, deep: sermonsAnswer, q: 'grace' });
  assert.deepEqual([notesOnly.sermons.length, notesOnly.notes.length, notesOnly.locations.length], [0, 1, 0]);
});

test('scope decides which result groups are shown, and each stage counts only when it has landed', () => {
  const quick = ready({ query: refQuery, sermonMatches: [{ sermon_id: 'a' }, { sermon_id: 'c' }], limit: 50 });
  const deep = ready({ query: refQuery, metadataMatches: [{ sermon_id: 'a' }], notesMatches: [{ sermon_id: 'b' }], sermonMatches: [{ sermon_id: 'a' }, { sermon_id: 'c' }], limit: 50 });
  assert.deepEqual(stagesFor('everything'), { quick: true, deep: true });
  for (const scope of ['places', 'sermons', 'note_text']) assert.deepEqual(stagesFor(scope), { quick: false, deep: true }, `${scope} needs one request`);
  const everything = shapeSearch({ scope: 'everything', quick, deep, q: 'John 3:16' });
  assert.deepEqual([everything.showSermons, everything.sermons.length, everything.notes.length, everything.pending], [true, 2, 1, false]);
  assert.equal(everything.summary, '3 sermons with no location for Bible reference John 3:16');
  // Sermons reads its list from its own (deep) answer, and a reference still finds the passage matches there.
  const sermons = shapeSearch({ scope: 'sermons', quick: null, deep, q: 'John 3:16' });
  assert.deepEqual([sermons.showSermons, sermons.sermons.length, sermons.notes.length, sermons.reference], [true, 2, 0, true]);
  const inside = shapeSearch({ scope: 'note_text', quick: null, deep, q: 'John 3:16' });
  assert.deepEqual([inside.showSermons, inside.sermons.length, inside.notes.length, inside.reference], [false, 0, 1, true], 'Note text shows only the notes group');
  // Quick landed, deep still pending: the count is what is shown so far.
  const early = shapeSearch({ scope: 'everything', quick, deep: { phase: 'loading' }, q: 'John 3:16' });
  assert.deepEqual([early.sermons.length, early.notes.length, early.pending, early.summary], [2, 0, true, '2 sermons with no location so far for Bible reference John 3:16']);
  // A failed stage shows nothing and is not "pending", and the other stage still counts.
  const failed = shapeSearch({ scope: 'everything', quick: { phase: 'failed', error: new ApiError(503) }, deep, q: 'x' });
  assert.deepEqual([failed.sermons.length, failed.notes.length, failed.pending, failed.summary], [0, 1, false, '1 sermon with no location for Bible reference John 3:16']);
  // A scope that did not ask for quick is not waiting for it.
  assert.equal(shapeSearch({ scope: 'note_text', quick: null, deep }).pending, false);
  assert.equal(shapeSearch({ scope: 'sermons', quick: null, deep: { phase: 'loading' } }).pending, true);
  assert.equal(shapeSearch({ scope: 'everything', quick: null, deep }).pending, true);
  assert.deepEqual(shapeSearch({ scope: 'everything', quick: null, deep: null }).sermons, []);
  assert.equal(matchedOn(['title', 'tags']), 'Matched in title and tags');
  assert.equal(matchedOn(['title', 'series', 'passage']), 'Matched in title, series and passage');
  assert.equal(matchedOn(['scripture']), 'Matched in Scripture');
  assert.equal(matchedOn(['bogus']), '');
  assert.equal(matchedOn(null), '');
  assert.match(noteReason('pending'), /consent/);
  assert.match(noteReason('revoked'), /revoked/);
  assert.match(noteReason('unindexed'), /not been indexed/);
  assert.match(noteReason('mystery'), /cannot be searched/);
});

test('search, notes tab and settings routes parse strictly and round-trip', () => {
  const id = ids.sermon1;
  assert.deepEqual(parseRoute('#/search'), { name: 'search', q: '', scope: 'everything', archived: false });
  assert.deepEqual(parseRoute('#/search?q=%20John%20%203:16%20&scope=places&archived=1'), { name: 'search', q: 'John 3:16', scope: 'places', archived: true });
  // The names from before the four scopes still parse, as Sermons and Note text.
  assert.equal(parseRoute('#/search?scope=bible').scope, 'sermons');
  assert.equal(parseRoute('#/search?scope=notes').scope, 'note_text');
  assert.equal(parseRoute('#/search?scope=constructor').scope, 'everything');
  assert.equal(parseRoute('#/search?scope=nonsense').scope, 'everything');
  assert.equal(parseRoute('#/search?q=' + 'x'.repeat(500)).q.length, 200);
  assert.equal(parseRoute('#/search/extra').name, 'missing');
  assert.deepEqual(parseRoute(`#/sermons/${id}?tab=notes&q=grace`), { name: 'sermon', id, tab: 'notes', q: 'grace' });
  assert.deepEqual(parseRoute(`#/sermons/${id}?tab=other`), { name: 'sermon', id });
  assert.deepEqual(parseRoute('#/settings'), { name: 'settings', section: 'workspace' });
  assert.deepEqual(parseRoute('#/settings/places'), { name: 'locations', legacy: 'settings-places' });
  assert.equal(parseRoute('#/settings/nope').name, 'missing');
  assert.equal(parseRoute('#/settings/places/x').name, 'missing');
  assert.equal(parseRoute('#/settings/import?batch=not-a-uuid').batch, null);
  assert.equal(parseRoute(`#/settings/import?batch=${id.toUpperCase()}`).batch, id);
  assert.deepEqual(parseRoute(`#/settings/docs?sermon=${id}`), { name: 'legacy-docs', sermon: id });
  assert.deepEqual(parseRoute('#/settings/docs'), { name: 'legacy-docs', sermon: null });
  assert.equal(legacyRedirect('#/settings/docs'), '#/library');
  assert.equal(legacyRedirect(`#/settings/docs?sermon=${id}`), null);
  assert.equal(SETTINGS_SECTIONS.some(([key]) => key === 'docs'), false);
  for (const route of [
    { name: 'search', q: 'grace & peace?', scope: 'note_text', archived: true },
    { name: 'sermon', id, tab: 'notes', q: 'John 3:16' },
    { name: 'settings', section: 'import', batch: id },
    { name: 'settings', section: 'people' }
  ]) assert.deepEqual(parseRoute(hrefFor(route)), route, hrefFor(route));
  assert.equal(notesHref(id, 'a b'), `#/sermons/${id}?tab=notes&q=a+b`);
});

test('import rows allow only the actions the server accepts', () => {
  const row = (status, extra = {}) => ({ id: status, status, parse_outcome: 'parsed', proposed_title: 'T', flags: [], ...extra });
  const can = r => Object.entries(rowActions(r)).filter(([, v]) => v).map(([k]) => k);
  assert.deepEqual(can(row('unreviewed')), ['attest', 'ignore']);
  assert.deepEqual(can(row('attested')), ['ignore', 'approve']);
  assert.deepEqual(can(row('ignored')), ['attest']);
  assert.deepEqual(can(row('approved')), ['rollback']);
  assert.deepEqual(can(row('rollback_conflict')), ['rollback']);
  assert.deepEqual(can(row('rolled_back')), ['attest']);
  assert.deepEqual(can(row('unreviewed', { parse_outcome: 'invalid' })), ['ignore'], 'unreadable rows can only be ignored');
  assert.deepEqual(can(row('attested', { proposed_title: null })), ['ignore'], 'no title, no approval');
  assert.deepEqual(can(row('mystery')), []);
});

test('import filters and paging', () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({
    id: String(i), status: i % 4 === 0 ? 'approved' : i % 4 === 1 ? 'rollback_conflict' : 'unreviewed',
    parse_outcome: i === 7 ? 'invalid' : 'parsed', flags: i % 3 === 0 ? ['undated'] : []
  }));
  assert.equal(filterRows(rows, 'all').length, 120);
  assert.equal(filterRows(rows, 'approved').length, 30);
  assert.equal(filterRows(rows, 'blocked').length, 30);
  assert.equal(filterRows(rows, 'invalid').length, 1);
  assert.equal(filterRows(rows, 'flagged').length, 40);
  assert.equal(filterRows(rows, 'unreviewed').length, 60);
  const last = pageOf(rows, 99);
  assert.deepEqual([last.page, last.pages, last.rows.length], [2, 3, 120 - 2 * PAGE_SIZE]);
  assert.deepEqual([pageOf([], 4).page, pageOf([], 4).pages], [0, 1]);
  assert.equal(flagLabel('suspected_duplicate_event'), 'Possible duplicate');
  assert.equal(flagLabel('some_new_flag'), 'some new flag');
  assert.deepEqual(statusInfo('approved'), { label: 'Approved', tone: 'good' });
  assert.equal(statusInfo('???').label, 'Unknown');
});

test('UI permission helpers match the server for every role pair', () => {
  const all4 = ['owner', 'admin', 'editor', 'viewer'];
  for (const actor of all4) {
    const offered = perms.assignableRoles(actor);
    for (const role of all4) assert.equal(offered.includes(role), serverCanInvite(actor, role), `${actor} may invite ${role}`);
    for (const existing of all4) {
      const ui = perms.canManageMember(actor, existing);
      assert.equal(ui, serverCanManage(actor, existing, 'revoke'), `${actor} may revoke ${existing}`);
      for (const next of all4) assert.equal(ui && offered.includes(next), serverCanManage(actor, existing, next), `${actor} may set ${existing} -> ${next}`);
    }
  }
  assert.deepEqual(all4.map(r => perms.canSeeSection(r, 'import')), [true, true, true, false]);
  assert.deepEqual(all4.map(r => perms.canSeeSection(r, 'people')), [true, true, false, false]);
  assert.deepEqual(all4.map(r => perms.canSeeSection(r, 'workspace')), [true, true, true, true]);
  assert.deepEqual(all4.map(r => perms.canSeeSection(r, 'docs')), [false, false, false, false]);
  assert.deepEqual(all4.map(r => perms.canSeeSection(r, 'places')), [false, false, false, false]);
  assert.equal(perms.canSeeSection('owner', 'nope'), false);
});

test('new error messages are fixed text, and a PDF is pre-checked locally', () => {
  assert.match(describeError(new ApiError(429, 'invite_limit_reached')), /20 invitations/);
  assert.match(describeError(new ApiError(400, 'invalid_invitation')), /email address and role/);
  assert.match(describeError(new ApiError(409, 'invalid_row_state')), /row changed/);
  assert.match(describeError(new ApiError(415, 'unsupported_media_type')), /not a PDF/);
  assert.match(describeError(new ApiError(413, 'too_large')), /size limit/);
  assert.match(describeError(new ApiError(409, 'pdf_already_uploaded')), /already has a file/);
  assert.match(describeError(new ApiError(400, 'invalid_request', 'q')), /Check the search/);
  assert.match(describeError(new ApiError(400, 'invalid_request', 'target_place_id')), /location to merge into/);
  assert.ok(!describeError(new ApiError(409, '<script>')).includes('<'));
  assert.equal(pdfProblem(null), 'Choose a PDF file first.');
  assert.equal(pdfProblem({ name: 'a.pdf', type: 'application/pdf', size: 10 }), null);
  assert.equal(pdfProblem({ name: 'a.pdf', type: '', size: 10 }), null, 'some systems report no type');
  assert.match(pdfProblem({ name: 'a.txt', type: 'text/plain', size: 10 }), /not a PDF/);
  assert.match(pdfProblem({ name: 'a.txt', type: '', size: 10 }), /not a PDF/);
  assert.match(pdfProblem({ name: 'a.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 }), /over 10 MB/);
  assert.match(pdfProblem({ name: 'a.pdf', type: 'application/pdf', size: 0 }), /empty/);
});

// ================================================================= members route (src/auth/app.ts)

test('GET members lists active accepted members for Owner and Admin only', async () => {
  await withFixture(async f => {
    f.db.execute('INSERT INTO user_accounts(id,email_normalized,display_name) VALUES (?,?,?),(?,?,?)', ['a0000000-0000-4000-8000-0000000000e1', 'pending@example.test', 'Pending Pat', 'a0000000-0000-4000-8000-0000000000e2', 'gone@example.test', 'Gone Gil']);
    f.db.execute('INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,?,NULL)', [ids.w1, 'a0000000-0000-4000-8000-0000000000e1', 'editor']);
    f.db.execute('INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at,revoked_at) VALUES (?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)', [ids.w1, 'a0000000-0000-4000-8000-0000000000e2', 'viewer']);
    for (const actor of ['owner', 'admin']) {
      const res = await f.call('GET', f.w('/members'), actor);
      assert.equal(res.status, 200, res.text);
      assert.equal(res.headers.get('cache-control'), 'no-store, private');
      assert.deepEqual(res.json.members.map(m => [m.role, m.display_name, m.email]), [
        ['owner', 'owner', 'owner@example.test'], ['admin', 'admin', 'admin@example.test'],
        ['editor', 'editor', 'editor@example.test'], ['viewer', 'viewer', 'viewer@example.test']]);
      assert.deepEqual(Object.keys(res.json.members[0]).sort(), ['accepted_at', 'account_id', 'display_name', 'email', 'role']);
      assert.ok(res.json.members.every(m => typeof m.accepted_at === 'string' && m.accepted_at.length > 0), 'accepted_at is returned for every member');
      assert.ok(!res.text.includes('Pending Pat') && !res.text.includes('Gone Gil') && !res.text.includes('owner2'), 'no pending, revoked or other-workspace people');
    }
    for (const actor of ['editor', 'viewer']) {
      const res = await f.call('GET', f.w('/members'), actor);
      assert.equal(res.status, 403, actor);
      assert.ok(!res.text.includes('@example.test'));
    }
    assert.equal((await f.call('GET', f.w('/members'), 'outsider')).status, 404);
    assert.equal((await f.call('GET', f.w('/members'), null)).status, 401);
    assert.equal((await f.call('GET', `/api/workspaces/${ids.w2}/members`, 'owner')).status, 404, 'another workspace is not readable');
    assert.equal((await f.call('POST', f.w('/members'), 'owner', {})).status, 404, 'only GET was added');
    assert.equal((await f.call('GET', f.w(`/members/${ids.viewer}`), 'owner')).status, 404);
  });
});

// ================================================================= header and global search

test('every role sees icon-only Library, All Sermons, Search and Settings with accessible names and aria-current', async () => {
  await withFixture(async f => {
    for (const role of ROLES) {
      const dom = await mountApp(f, role);
      const nav = one(dom.header, e => e.tag === 'nav' && e.getAttribute('aria-label') === 'Main');
      const links = all(nav, e => e.tag === 'a');
      assert.deepEqual(links.map(textOf), ['Library', 'All Sermons', 'Search', 'Settings']);
      assert.deepEqual(links.map(a => a.getAttribute('aria-label')), ['Library', 'All Sermons', 'Search', 'Settings']);
      assert.deepEqual(links.map(a => a.getAttribute('data-tip')), ['Library', 'All Sermons', 'Search', 'Settings']);
      assert.ok(links.every(a => a.getAttribute('title') === null), 'no native title: it would show a second tooltip');
      assert.ok(!links.some(a => /calendar/i.test(a.getAttribute('href') + textOf(a))));
      assert.equal(textOf(one(nav, e => e.getAttribute('aria-current') === 'page')), 'Library');
      dom.go('#/search');
      assert.equal(textOf(one(dom.header, e => e.tag === 'a' && e.getAttribute('aria-current') === 'page')), 'Search');
      dom.go('#/all-sermons');
      assert.equal(textOf(one(dom.header, e => e.tag === 'a' && e.getAttribute('aria-current') === 'page')), 'All Sermons');
      for (const hash of ['#/library/places/' + ids.place1, '#/locations/complete', '#/sermons/' + ids.sermon1]) {
        dom.go(hash);
        assert.equal(textOf(one(dom.header, e => e.tag === 'a' && e.getAttribute('aria-current') === 'page')), 'Library', hash + ' is under Library');
      }
      dom.go('#/settings/workspace');
      assert.equal(textOf(one(dom.header, e => e.tag === 'a' && e.getAttribute('aria-current') === 'page')), 'Settings');
    }
  });
});

test('a nav icon shows an accessible tooltip on focus and hover, and hides it on Escape, blur and mouse leave (F15)', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'viewer');
    const link = one(dom.header, e => e.tag === 'a' && e.getAttribute('data-nav') === 'search');
    const tipShown = () => all(dom.document.body, e => e.getAttribute('role') === 'tooltip' && !e.hasAttribute('hidden'));
    assert.equal(tipShown().length, 0, 'no tooltip before focus');
    link.focus();
    link.dispatch('focus');
    const [tip] = tipShown();
    assert.ok(tip, 'keyboard focus shows a tooltip');
    assert.equal(textOf(tip), 'Search');
    assert.equal(link.getAttribute('aria-describedby'), tip.getAttribute('id'), 'the tooltip describes its control');
    link.dispatch('keydown', { key: 'Escape' });
    assert.equal(tipShown().length, 0, 'Escape dismisses it');
    assert.equal(link.getAttribute('aria-describedby'), null);
    link.dispatch('focus');
    link.dispatch('blur');
    assert.equal(tipShown().length, 0, 'blur hides it');
    const other = one(dom.header, e => e.tag === 'a' && e.getAttribute('data-nav') === 'all-sermons');
    other.dispatch('mouseenter');
    assert.equal(textOf(tipShown()[0]), 'All Sermons', 'hover shows it too');
    other.dispatch('mouseleave');
    assert.equal(tipShown().length, 0, 'leaving hides it');

    // A mouse click focuses the link without :focus-visible: no tooltip from that focus.
    link.matches = selector => selector !== ':focus-visible';
    link.focus();
    link.dispatch('focus');
    assert.equal(tipShown().length, 0, 'click focus shows no tooltip');
    link.dispatch('mouseenter');
    link.dispatch('mouseleave');
    assert.equal(tipShown().length, 0, 'after a click, moving the pointer away hides it even though the link keeps focus');
    // Keyboard focus keeps it while the pointer passes over and away.
    link.matches = () => true;
    link.dispatch('focus');
    link.dispatch('mouseleave');
    assert.equal(textOf(tipShown()[0]), 'Search', 'a keyboard-focused control keeps its tooltip when the pointer leaves');
    other.dispatch('mouseenter');
    assert.equal(link.getAttribute('aria-describedby'), null, 'the tooltip moved to the hovered control');
    assert.equal(textOf(tipShown()[0]), 'All Sermons');
    // A header re-render replaces the owner, which then never gets blur or mouseleave: the tooltip goes with it.
    dom.go('#/search');
    assert.equal(tipShown().length, 0, 'navigating re-renders the header and hides the tooltip');
  });
});

test('the Search nav link opens the search page and submits normalized queries', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'viewer');
    const searchNav = one(dom.header, e => e.tag === 'a' && e.getAttribute('href') === '#/search');
    dom.document.documentElement = { getAttribute: () => 'a' };
    dom.go(searchNav.getAttribute('href'));
    assert.equal(textOf(one(dom.root, e => e.hasClass('search-sub'))), 'Find locations, sermons by title, Scripture or tag, or words inside your notes.');
    const form = one(dom.root, e => e.tag === 'form');
    const input = one(form, e => e.getAttribute('id') === 'search-q');
    input.value = '  John   3:16 ';
    form.dispatch('submit');
    assert.equal(dom.hash(), '#/search?q=John+3%3A16&scope=everything');
    await until(() => searchDone(dom), 'results');
    assert.equal(all(dom.root, e => e.hasClass('result-group')).length, 2);
    assert.equal(dom.document.activeElement.getAttribute('id'), 'page-title', 'focus moves to the page heading');
    const nextInput = one(dom.root, e => e.getAttribute('id') === 'search-q');
    nextInput.value = '   ';
    const before = dom.hash();
    one(dom.root, e => e.tag === 'form').dispatch('submit');
    assert.equal(dom.hash(), '#/search?scope=everything', 'a blank box clears the query cleanly');
    assert.notEqual(before, '');
  });
});

test('search groups by location and separates Sermon metadata from Found in notes with context links', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'viewer', { hash: '#/search?q=John%203:16&scope=everything' });
    await until(() => searchDone(dom), 'both stages landed');
    assert.equal(all(dom.root, e => e.hasClass('result-group')).length, 2);
    const harbor = locationGroup(dom.root, ids.place1);
    const noLoc = locationGroup(dom.root, 'none');
    assert.match(textOf(harbor), /Harbor Chapel/);
    assert.match(textOf(noLoc), /No location/);
    assert.equal(all(noLoc, e => e.tag === 'a' && textOf(e) === 'Open location').length, 0, 'the No location group has no Open location link');
    assert.equal(all(harbor, e => e.tag === 'a' && textOf(e) === 'Open location').length, 1, 'real locations keep their link');

    const passages = sermonItems(dom.root);
    const notes = noteItems(dom.root);
    assert.deepEqual(passages.map(item => textOf(one(item, e => e.hasClass('result-title')))).sort(), ['Alpha Hope Sermon', 'Beta Light Sermon']);
    for (const item of passages.filter(item => !item.hasAttribute('data-has-notes'))) {
      assert.match(textOf(item), /Its notes were not read/);
      assert.equal(all(item, e => e.tag === 'mark').length, 0, 'passage matches never show note text');
      assert.ok(!textOf(item).includes('God so loved'));
    }
    // A sermon that matched by passage and in its notes is one card, and the group counts sermons, not cards.
    const alphaCards = all(dom.root, e => e.hasClass('result-item') && /Alpha Hope Sermon/.test(textOf(one(e, c => c.hasClass('result-title')))));
    assert.equal(alphaCards.length, 1, 'one card for the sermon under its location');
    assert.ok(alphaCards[0].hasAttribute('data-has-metadata') && alphaCards[0].hasAttribute('data-has-notes'));
    for (const group of all(dom.root, e => e.hasClass('result-group'))) {
      const cards = all(group, e => e.hasClass('result-item')).length;
      assert.equal(textOf(one(group, e => e.hasClass('count'))), `(${cards})`, 'the group count is the number of sermon cards');
    }
    assert.match(textOf(harbor), /Matched in Scripture and passage/);
    assert.match(textOf(noLoc), /Matched in passage \(John 3:14-17\)/);

    // Notes match appears under Harbor Chapel with version, match count and highlighted excerpt.
    assert.equal(notes.length, 1);
    assert.match(textOf(notes[0]), /Alpha Hope Sermon/);
    assert.match(textOf(notes[0]), /Original Alpha/);
    assert.match(textOf(notes[0]), /Google Doc/);
    assert.match(textOf(notes[0]), /2\u00a0matches/, 'a count keeps its words together');
    const marks = all(notes[0], e => e.tag === 'mark').map(textOf);
    assert.ok(marks.length >= 1 && marks.every(m => /John 3:16|Jn 3:16/.test(m)), `marks: ${marks}`);
    assert.match(textOf(one(notes[0], e => e.hasClass('excerpt'))), /God so loved the world/);
    assert.match(textOf(dom.root), /2 sermons in 1 location and 1 with no location for Bible reference John 3:16/);

    // Context-specific links preserve location and search return parameters.
    const noteLink = one(notes[0], e => e.tag === 'a' && e.hasAttribute('data-notes-link')).getAttribute('href');
    assert.ok(noteLink.startsWith(`#/sermons/${ids.sermon1}?`), noteLink);
    assert.match(noteLink, new RegExp(`loc=${ids.place1}`));
    assert.match(noteLink, /tab=notes/);
    assert.match(noteLink, /from=search/);
    assert.match(noteLink, /sq=John\+3%3A16/);
    // Location + date list is shown on the hit.
    assert.match(textOf(one(harbor, e => e.hasClass('occurrence-list'))), /Harbor Chapel.*Mar\u00a09,\u00a02025/);
  });
});

test('scopes: each chip sends its own scope to GET /search and shows only its part', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/search?q=John%203:16&scope=note_text' });
    await until(() => searchDone(dom), 'results');
    assert.equal(noteItems(dom.root).length, 1, 'Note text shows notes hits');
    assert.equal(sermonItems(dom.root).length, 0, 'Note text hides metadata hits');
    assert.match(textOf(dom.root), /Found in notes/);
    assert.ok(!textOf(dom.root).includes('Sermon metadata'));
    const chips = () => all(dom.root, e => e.getAttribute('data-scope')).map(e => [e.getAttribute('data-scope'), textOf(e), e.getAttribute('aria-pressed')]);
    assert.deepEqual(chips(), [['places', 'Locations', 'false'], ['sermons', 'Sermons', 'false'], ['note_text', 'Note text', 'true'], ['everything', 'Everything', 'false']]);
    const searches = () => dom.calls.filter(c => c.includes('/search?'));
    const quickCalls = () => dom.calls.filter(c => c.includes('/search/quick?')).length;
    assert.equal(searches().length, 1);
    assert.match(searches()[0], /[?&]scope=note_text(&|$)/, 'the chosen scope is sent');
    assert.equal(quickCalls(), 0, 'Note text does not ask for the quick pass');

    // Each chip asks the server for its own scope, and shows only that scope's part.
    one(dom.root, e => e.getAttribute('data-scope') === 'sermons').dispatch('click');
    await until(() => sermonItems(dom.root).length === 2, 'sermons landed');
    assert.equal(noteItems(dom.root).length, 0, 'Sermons shows no note text');
    assert.equal(searches().length, 2);
    assert.match(searches()[1], /[?&]scope=sermons(&|$)/);
    assert.equal(quickCalls(), 0, 'Sermons is one request, GET /search with its scope');
    assert.equal(one(dom.root, e => e.getAttribute('data-scope') === 'sermons').getAttribute('aria-pressed'), 'true');

    one(dom.root, e => e.getAttribute('data-scope') === 'everything').dispatch('click');
    await until(() => searchDone(dom) && sermonItems(dom.root).length === 2 && noteItems(dom.root).length === 1, 'everything landed');
    assert.match(searches()[2], /[?&]scope=everything(&|$)/);
    assert.equal(quickCalls(), 1, 'Everything adds the quick pass');

    one(dom.root, e => e.getAttribute('data-scope') === 'note_text').dispatch('click');
    await until(() => sermonItems(dom.root).length === 0 && noteItems(dom.root).length === 1 && searchDone(dom), 'note text again');
    assert.equal(searches().length, 4, 'a chip always sends its scope, even for a query already searched');
    assert.match(searches()[3], /[?&]scope=note_text(&|$)/);

    // A plain phrase: Places finds locations only, Everything shows notes only for words no sermon metadata has.
    dom.go('#/search?q=Harbor&scope=places');
    await until(() => all(dom.root, e => e.getAttribute('data-search-location') === ids.place1).length === 1 && searchDone(dom), 'places results');
    assert.match(searches().at(-1), /[?&]scope=places(&|$)/);
    assert.equal(sermonItems(dom.root).length, 0, 'Places lists no sermons');
    assert.equal(noteItems(dom.root).length, 0);
    assert.match(textOf(one(dom.root, e => e.hasClass('result-count'))), /^1 matching location for “Harbor”$/);
    dom.go('#/search?q=lanterns&scope=everything');
    await until(() => searchDone(dom), 'phrase results');
    assert.deepEqual(noteItems(dom.root).map(item => textOf(one(item, e => e.hasClass('result-title')))).sort(), ['Alpha Hope Sermon', 'Beta Light Sermon']);
    assert.equal(sermonItems(dom.root).length, 0, 'no sermon metadata says lanterns');
  });
});

test('Bible reference queries still return results in Sermons, Note text and Everything', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/search?q=John%203:16&scope=sermons' });
    await until(() => searchDone(dom) && sermonItems(dom.root).length === 2, 'sermons by passage');
    assert.match(textOf(dom.root), /Sermon passage/);
    assert.match(textOf(one(dom.root, e => e.hasClass('result-count'))), /for Bible reference John 3:16$/);
    dom.go('#/search?q=John%203:16&scope=note_text');
    await until(() => searchDone(dom) && noteItems(dom.root).length === 1, 'notes by reference');
    assert.equal(sermonItems(dom.root).length, 0);
    dom.go('#/search?q=John%203:16&scope=everything');
    await until(() => searchDone(dom) && sermonItems(dom.root).length === 2 && noteItems(dom.root).length === 1, 'both parts');
    // A plain phrase is not refused in Sermons: it is searched as text and says nothing about references.
    dom.go('#/search?q=lanterns&scope=sermons');
    await until(() => searchDone(dom), 'phrase in sermons');
    assert.ok(!/not a Bible reference/.test(textOf(dom.root)));
    assert.match(textOf(dom.root), /No matching sermons\./);
  });
});

test('search handles no query, no results, archived sermons, and server errors', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'editor', { hash: '#/search' });
    assert.match(textOf(dom.root), /Notes only appear once an Owner has allowed them/);
    assert.match(textOf(dom.root), /location names and aliases, sermon titles, series, Scripture, tags and the text of indexed notes/i, 'the idle copy says what is searched');
    assert.equal(dom.calls.filter(c => c.includes('/search?')).length, 0, 'no request without a query');

    dom.go('#/search?q=zzzznotthere&scope=everything');
    await until(() => /^0 results for/.test(textOf(one(dom.root, e => e.hasClass('result-count')))), 'empty result');
    assert.match(textOf(dom.root), /No matching locations, sermons, or indexed notes/);

    // Archived sermons are excluded until asked for.
    f.db.execute('UPDATE sermons SET archived_at=CURRENT_TIMESTAMP WHERE id=?', [SERMON3]);
    dom.go('#/search?q=Psalm%20107&scope=everything');
    await until(() => /0 results/.test(textOf(dom.root)), 'archived excluded');
    dom.go('#/search?q=Psalm%20107&scope=everything&archived=1');
    await until(() => /1 sermon with no location for/.test(textOf(dom.root)), 'archived included');
    assert.equal(all(dom.root, e => e.getAttribute('id') === 'search-archived')[0].hasAttribute('checked'), true);

    // Ticking the box and searching asks for archived sermons too.
    const form = one(dom.root, e => e.tag === 'form');
    const box = one(dom.root, e => e.getAttribute('id') === 'search-archived');
    box.checked = false;
    form.dispatch('submit');
    assert.equal(dom.hash(), '#/search?q=Psalm+107&scope=everything');

    // Too many words is rejected by the server and shown as a fixed message.
    dom.go('#/search?q=' + encodeURIComponent('one two three four five six seven eight nine ten eleven twelve thirteen'));
    await until(() => all(dom.root, e => e.hasClass('inline-error')).length === 2, 'both stages show the validation error');
    assert.match(textOf(dom.root), /Check the search and try again/);

    // A failing server: alert with Try again that runs the search once more.
    let failing = true;
    const base = realApi(f, 'editor');
    const flaky = { ...base, get: async path => { if (failing && path.includes('/search?')) throw new ApiError(503, 'temporarily_unavailable'); return base.get(path); } };
    const broken = await mountApp(f, 'editor', { api: flaky, hash: '#/search?q=lanterns' });
    await until(() => all(broken.root, e => e.hasClass('inline-error')).length === 1 && all(broken.root, e => e.getAttribute('aria-busy') === 'true').length === 0, 'error shown');
    assert.equal(one(broken.root, e => e.hasClass('inline-error')).getAttribute('role'), 'alert');
    assert.match(textOf(broken.root), /Search could not run/);
    failing = false;
    buttons(broken.root, 'Try again')[0].dispatch('click');
    await until(() => all(broken.root, e => e.hasClass('inline-error')).length === 0 && searchDone(broken), 'retry works');
    assert.equal(noteItems(broken.root).length, 1, 'the archived sermon stays out');
  });
});

test('searching again with the same text runs the search again', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/search?q=lanterns&scope=everything' });
    await until(() => searchDone(dom), 'first run');
    const count = () => dom.calls.filter(c => c.includes('/search?')).length;
    const quickCount = () => dom.calls.filter(c => c.includes('/search/quick?')).length;
    assert.deepEqual([count(), quickCount()], [1, 1]);
    one(dom.root, e => e.tag === 'form').dispatch('submit'); // same address
    await until(() => count() === 2 && quickCount() === 2, 'second request for both stages');
  });
});

test('the sign-off search fixture uses plain prose while keeping a match', () => {
  assert.match(PREVIEW_GUEST_NOTES, /grace is enough/);
  assert.doesNotMatch(PREVIEW_GUEST_NOTES, /[<>]/);
});

test('search results never inject note text as markup', async () => {
  await withFixture(async f => {
    consent(f.db, ids.version1);
    await index(f, ids.version1, 'Look: <img src=x onerror=alert(1)> and <b>grace</b> abounds.');
    const dom = await mountApp(f, 'owner', { hash: '#/search?q=grace&scope=notes' });
    await until(() => all(dom.root, e => e.tag === 'mark').length > 0, 'highlight');
    assert.equal(all(dom.root, e => e.tag === 'img' || e.tag === 'b').length, 0);
    assert.match(textOf(one(dom.root, e => e.hasClass('excerpt'))), /<img src=x onerror=alert\(1\)>/);
    assert.deepEqual(all(dom.root, e => e.tag === 'mark').map(textOf), ['grace']);
  });
});

// ================================================================= Find in notes tab

test('Find in notes lists matched, not in notes and not searchable versions', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'viewer', { hash: notesHref(ids.sermon1, 'John 3:16') });
    await until(() => all(dom.root, e => e.hasClass('version-result')).length === 5, 'five versions');
    assert.equal(textOf(one(dom.root, e => e.tag === 'h1')), 'Alpha Hope Sermon');
    assert.equal(one(dom.root, e => e.getAttribute('id') === 'notes-q').value, 'John 3:16', 'query is prefilled');
    const byLabel = Object.fromEntries(all(dom.root, e => e.hasClass('version-result')).map(li => [textOf(one(li, e => e.tag === 'strong')), li]));
    assert.equal(byLabel['Original Alpha'].getAttribute('data-status'), 'matched');
    assert.match(textOf(byLabel['Original Alpha']), /Found in notes/);
    assert.match(textOf(byLabel['Original Alpha']), /2\u00a0matches/);
    assert.ok(all(byLabel['Original Alpha'], e => e.tag === 'mark').length >= 1);
    assert.equal(byLabel['Indexed miss'].getAttribute('data-status'), 'not_in_notes');
    assert.match(textOf(byLabel['Indexed miss']), /notes do not contain it/);
    assert.equal(all(byLabel['Indexed miss'], e => e.tag === 'mark').length, 0);
    assert.equal(byLabel.Waiting.getAttribute('data-status'), 'not_searchable');
    assert.match(textOf(byLabel.Waiting), /Waiting for an Owner to consent/);
    assert.match(textOf(byLabel.Pulled), /Access was revoked/);
    assert.match(textOf(byLabel.Fresh), /not been indexed/);
    for (const label of ['Waiting', 'Pulled', 'Fresh']) assert.equal(all(byLabel[label], e => e.tag === 'mark' || e.hasClass('excerpt')).length, 0, `${label} shows no text`);
    assert.match(textOf(dom.root), /Found in 1 version of 5/);
    // Tabs
    const tabs = one(dom.root, e => e.tag === 'nav' && e.getAttribute('aria-label') === 'Sermon sections');
    assert.equal(textOf(one(tabs, e => e.getAttribute('aria-current') === 'page')), 'Find in notes');
    assert.equal(all(dom.root, e => e.hasClass('detail-grid')).length, 0);
    // Back to Details keeps the sermon page as before.
    dom.go(`#/sermons/${ids.sermon1}`);
    assert.equal(all(dom.root, e => e.hasClass('detail-grid')).length, 1);
    assert.equal(textOf(one(dom.root, e => e.tag === 'nav' && e.getAttribute('aria-label') === 'Sermon sections', 'tabs').children.find(c => c.getAttribute?.('aria-current') === 'page')), 'Details');
  });
});

test('Find in notes: no query, new query, miss and unknown sermon', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'editor', { hash: notesHref(ids.sermon1, '') });
    await until(() => all(dom.root, e => e.getAttribute('id') === 'notes-q').length === 1, 'panel');
    assert.match(textOf(dom.root), /Type something to see which versions/);
    assert.equal(dom.calls.filter(c => c.includes('find-in-notes')).length, 0);
    const input = one(dom.root, e => e.getAttribute('id') === 'notes-q');
    input.value = 'romans 8';
    one(dom.root, e => e.getAttribute('id') === 'notes-title').parent.querySelector('form').dispatch('submit');
    assert.equal(dom.hash(), notesHref(ids.sermon1, 'romans 8'));
    await until(() => all(dom.root, e => e.hasClass('version-result')).length === 5, 'results');
    assert.match(textOf(dom.root), /Found in 1 version of 5/);
    dom.go(notesHref(ids.sermon1, 'nothing like this'));
    await until(() => /Found in 0 versions of 5/.test(textOf(dom.root)), 'miss');
    // A sermon from another workspace is a not-found state, and the query never reaches it.
    const other = await mountApp(f, 'owner', { hash: notesHref(ids.sermon2, 'secret') });
    await until(() => /Sermon not found/.test(textOf(other.root)), 'a sermon from another workspace is not found');
    assert.equal(other.calls.filter(c => c.includes('find-in-notes')).length, 0);
  });
});

// ================================================================= Settings shell and role gating

const sectionNames = dom => all(one(dom.root, e => e.tag === 'nav' && e.getAttribute('aria-label') === 'Settings sections'), e => e.tag === 'a').map(textOf);

test('Settings shows each role only the sections it can use', async () => {
  await withFixture(async f => {
    const expected = {
      owner: ['People & Access', 'Import Review', 'Trash', 'Workspace'],
      admin: ['People & Access', 'Import Review', 'Trash', 'Workspace'],
      editor: ['Import Review', 'Trash', 'Workspace'],
      viewer: ['Workspace']
    };
    for (const role of ROLES) {
      const dom = await mountApp(f, role, { hash: '#/settings/workspace' });
      await settle();
      assert.deepEqual(sectionNames(dom), expected[role], role);
    }
  });
});

test('a hidden section is refused in the UI and never calls its API', async () => {
  await withFixture(async f => {
    const editor = await mountApp(f, 'editor', { hash: '#/settings/people' });
    await settle();
    assert.match(textOf(editor.root), /People & Access is not available to your role/);
    assert.equal(byAction(editor.root, 'invite').length, 0);
    assert.ok(!editor.calls.some(c => c.includes('/members')), 'no members request');
    const viewer = await mountApp(f, 'viewer', { hash: '#/settings/import?batch=' + ids.sermon1 });
    await settle();
    assert.match(textOf(viewer.root), /Ask an Owner or Admin if you need access/);
    assert.ok(!viewer.calls.some(c => c.includes('/imports')));
    // The server still refuses even if someone calls it directly.
    assert.equal((await f.call('GET', f.w(`/imports/${ids.sermon1}/summary`), 'viewer')).status, 403);
    assert.equal((await f.call('GET', f.w('/members'), 'editor')).status, 403);
  });
});

test('Workspace section shows the workspace, the role, and what each role can do', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'editor', { hash: '#/settings/workspace' });
    await settle();
    const text = textOf(dom.root);
    assert.match(text, /Private Alpha/);
    assert.match(text, /Your role.*Editor/);
    assert.match(text, /1 sermon · 1 preaching/);
    const rows = all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').map(tr => all(tr, e => e.tag === 'th' || e.tag === 'td').map(textOf));
    assert.deepEqual(rows, [
      ['View, search and download', 'Yes', 'Yes', 'Yes', 'Yes'],
      ['Add and edit sermons, locations and PDFs', 'Yes', 'Yes', 'Yes', '—'],
      ['Delete sermons and restore them from Trash', 'Yes', 'Yes', 'Yes', '—'],
      ['Invite people and change roles', 'Yes', 'Yes', '—', '—'],
      ['Review imports', 'Yes', 'Yes', 'Yes', '—'],
      ['Consent to indexing and revoke it', 'Yes', '—', '—', '—']]);
    f.db.execute('INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,?,CURRENT_TIMESTAMP)', [ids.w2, ids.editor, 'viewer']);
    const two = await mountApp(f, 'editor', { hash: '#/settings/workspace' });
    await settle();
    const open = buttons(two.root, 'Open Private Beta');
    assert.equal(open.length, 1);
    open[0].dispatch('click');
    await settle();
    assert.equal(two.app.state.workspaceId, ids.w2);
  });
});

// ================================================================= Place tools on a Library place page

const placePage = (id) => '#/library/places/' + id;
/** Opens the Edit location modal from a place page and expands one of its groups (aliases or merge). */
async function openPlaceTools(dom, tool) {
  await until(() => byAction(dom.root, 'edit-location').length === 1, 'the Edit location button');
  byAction(dom.root, 'edit-location')[0].dispatch('click');
  const dialog = openDialog(dom);
  assert.ok(dialog.hasAttribute('data-place-tools'), 'the tools are on the modal');
  if (tool) {
    const toggle = one(dialog, e => e.getAttribute('data-tool-toggle') === tool);
    if (toggle.getAttribute('aria-expanded') !== 'true') toggle.dispatch('click');
  }
  return dialog;
}
const mergeSelect = dialog => one(one(dialog, e => e.getAttribute('id') === 'place-tool-merge'), e => e.tag === 'select');
const pickTarget = (dialog, target) => {
  const select = mergeSelect(dialog);
  select.value = target;
  select.dispatch('change');
  return select;
};

test('place tools: edit renames with conflicts shown on the field and the page and library refreshed', async () => {
  await withFixture(async f => {
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', ['e0000000-0000-4000-8000-0000000000b1', ids.w1, 'Main Campus']);
    f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'The Harbor')", [ids.w1, ids.place1]);
    const dom = await mountApp(f, 'editor', { hash: placePage(ids.place1) });
    await until(() => byAction(dom.root, 'edit-location').length === 1, 'Edit location');
    assert.equal(textOf(one(dom.root, e => e.tag === 'h1')), 'Harbor Chapel');
    const dialog = await openPlaceTools(dom, 'aliases');
    assert.match(textOf(dialog), /The Harbor/, 'the alias is listed in the modal');
    const input = one(dialog, e => e.getAttribute('name') === 'display_name');
    assert.equal(input.value, 'Harbor Chapel');
    assert.equal(dom.document.activeElement, input);
    input.value = 'main campus'; // collides with another place, ignoring case
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await settle(); await settle();
    assert.ok(dialog.open, 'stays open on conflict');
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.match(textOf(dialog), /already in use/);
    input.value = 'Harbor Church';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => noDialog(dom), 'dialog closed');
    await until(() => textOf(one(dom.root, e => e.tag === 'h1')) === 'Harbor Church', 'page refreshed');
    assert.equal(f.db.query('SELECT display_name FROM places WHERE id=?', [ids.place1])[0].display_name, 'Harbor Church');
    assert.ok(f.auditActions().includes('place.rename'));
    // The library's cached events pick up the new name.
    dom.go(`#/sermons/${ids.sermon1}`);
    await until(() => /Harbor Church/.test(textOf(dom.root)), 'sermon page shows new name');
  });
});

test('place tools: merge preview counts preachings as the rows do and names archived ones separately (F24)', async () => {
  await withFixture(async f => {
    const target = 'e0000000-0000-4000-8000-0000000000c1', archived = 'c0000000-0000-4000-8000-0000000000c1';
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [target, ids.w1, 'Main Campus']);
    f.db.execute('INSERT INTO sermons(id,workspace_id,title,archived_at) VALUES (?,?,?,CURRENT_TIMESTAMP)', [archived, ids.w1, 'Archived Talk']);
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?),(?,?,?,?,?,?),(?,?,?,?,?,?)', [
      'f0000000-0000-4000-8000-0000000000c1', ids.w1, ids.sermon1, target, '2025-05-04', 'exact',
      'f0000000-0000-4000-8000-0000000000c2', ids.w1, archived, target, '2024-05-04', 'exact',
      'f0000000-0000-4000-8000-0000000000c3', ids.w1, archived, ids.place1, '2024-06-04', 'exact']);
    const dom = await mountApp(f, 'admin', { hash: placePage(ids.place1) });
    const dialog = await openPlaceTools(dom, 'merge');
    pickTarget(dialog, target);
    byAction(dialog, 'preview')[0].dispatch('click');
    await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'impact shown');
    const impact = textOf(one(dialog, e => e.hasClass('impact')));
    // The page shows 1 (Harbor) and 1 (Main Campus); the API counts 2 and 4 with archived sermons.
    assert.match(impact, /move 1 preaching \(plus 1 archived\) to “Main Campus” \(2 in total afterwards, plus 2 archived\)/);

    // With Include archived on, the counts include archived preachings too, so the preview has no remainder.
    byAction(dialog, 'cancel')[0].dispatch('click');
    await until(() => noDialog(dom), 'merge dialog closed');
    dom.go('#/library');
    await until(() => all(dom.root, e => e.hasAttribute('data-include-archived')).length === 1, 'library switch');
    const box = one(dom.root, e => e.hasAttribute('data-include-archived'));
    box.checked = true;
    box.dispatch('change');
    await settle();
    dom.go(placePage(ids.place1));
    const again = await openPlaceTools(dom, 'merge');
    pickTarget(again, target);
    byAction(again, 'preview')[0].dispatch('click');
    await until(() => all(again, e => e.hasClass('impact')).length === 1, 'impact shown again');
    const full = textOf(one(again, e => e.hasClass('impact')));
    assert.match(full, /move 2 preachings to “Main Campus” \(4 in total afterwards\)/);
    assert.doesNotMatch(full, /archived/);
  });
});

test('place tools: merge needs a preview of the impact, and the address becomes the survivor\'s page', async () => {
  await withFixture(async f => {
    const target = 'e0000000-0000-4000-8000-0000000000b1', other = 'e0000000-0000-4000-8000-0000000000b2';
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?),(?,?,?)', [target, ids.w1, 'Main Campus', other, ids.w1, 'Annex']);
    f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'Old Dock')", [ids.w1, ids.place1]);
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?)', ['f0000000-0000-4000-8000-0000000000b1', ids.w1, ids.sermon1, target, '2025-05-04', 'exact']);
    const dom = await mountApp(f, 'admin', { hash: placePage(ids.place1) });
    const dialog = await openPlaceTools(dom, 'merge');
    const submit = buttons(dialog, 'Merge locations')[0];
    const select = mergeSelect(dialog);
    assert.ok(submit.hasAttribute('disabled'), 'merge is disabled before any preview');
    assert.deepEqual(all(select, e => e.tag === 'option').map(textOf), ['Choose a location…', 'Annex', 'Main Campus'], 'the place itself is not offered');

    // Preview with nothing chosen asks for a choice.
    byAction(dialog, 'preview')[0].dispatch('click');
    await settle();
    assert.match(textOf(dialog), /Choose the location to merge into/);

    pickTarget(dialog, target);
    byAction(dialog, 'preview')[0].dispatch('click');
    await until(() => all(dialog, e => e.hasClass('impact')).length === 1, 'impact shown');
    const impact = textOf(one(dialog, e => e.hasClass('impact')));
    assert.match(impact, /Merging “Harbor Chapel” into “Main Campus”/);
    assert.match(impact, /move 1 preaching to “Main Campus” \(2 in total afterwards\)/);
    assert.match(impact, /move 1 alias: Old Dock/);
    assert.match(impact, /keep “Harbor Chapel” as an alias/);
    assert.match(impact, /cannot be undone/);
    assert.ok(!submit.hasAttribute('disabled'));
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM places')[0].n, 4, 'previewing changes nothing');

    // Changing the choice invalidates the preview.
    pickTarget(dialog, other);
    assert.ok(submit.hasAttribute('disabled'));
    assert.equal(all(dialog, e => e.hasClass('impact')).length, 0);
    pickTarget(dialog, target);
    byAction(dialog, 'preview')[0].dispatch('click');
    await until(() => !submit.hasAttribute('disabled'), 'preview again');
    submit.dispatch('click');
    await until(() => noDialog(dom), 'merged');
    assert.deepEqual(f.db.query('SELECT display_name FROM places ORDER BY display_name').map(r => r.display_name), ['Annex', 'Beta Chapel', 'Main Campus']);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE place_id=?', [target])[0].n, 2);
    assert.deepEqual(f.db.query('SELECT alias FROM place_aliases WHERE place_id=? ORDER BY alias', [target]).map(r => r.alias), ['Harbor Chapel', 'Old Dock']);
    assert.deepEqual(f.auditActions(), ['place.merge']);
    await until(() => dom.hash() === placePage(target), 'the address is replaced by the survivor');
    await until(() => textOf(one(dom.root, e => e.tag === 'h1')) === 'Main Campus', 'the survivor\'s page is shown');
    assert.equal(dom.app.state.places.length, 2, 'the merged place left the list (Annex and the survivor remain)');
  });
});

test('place tools: a viewer sees the history, no Edit location or other write controls, and the server still refuses', async () => {
  await withFixture(async f => {
    f.db.execute("INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,'The Harbor')", [ids.w1, ids.place1]);
    const dom = await mountApp(f, 'viewer', { hash: placePage(ids.place1) });
    await until(() => textOf(one(dom.root, e => e.tag === 'h1')) === 'Harbor Chapel', 'the page');
    assert.match(textOf(dom.root), /View-only access/);
    assert.match(textOf(dom.root), /Preaching history/);
    assert.equal(all(dom.document.body, e => e.hasAttribute('data-place-tools')).length, 0, 'no tools anywhere');
    for (const action of ['edit-location', 'merge-location', 'new-location', 'add-alias', 'remove-alias', 'add-preaching']) assert.equal(byAction(dom.root, action).length, 0, action);
    assert.equal((await f.call('PATCH', f.w(`/places/${ids.place1}`), 'viewer', { display_name: 'X' })).status, 403);
    assert.equal((await f.call('POST', f.w(`/places/${ids.place1}/aliases`), 'viewer', { alias: 'X' })).status, 403);
  });
});

// ================================================================= People & Access

const memberRow = (dom, name) => one(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody' && textOf(e.children[0]).startsWith(name), `member ${name}`);

test('people: Owner invites; with email off the row shows the link and code once, and the invitee can accept with either', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/settings/people' });
    await until(() => all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length === 4, 'members');
    assert.deepEqual(all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').map(tr => textOf(tr.children[2])), ['Owner', 'Admin', 'Editor', 'Viewer']);
    assert.match(textOf(memberRow(dom, 'owner')), /You/);
    assert.equal(byAction(memberRow(dom, 'owner'), 'role').length, 0, 'you cannot change yourself');

    byAction(dom.root, 'invite')[0].dispatch('click');
    const dialog = openDialog(dom);
    assert.deepEqual(all(one(dialog, e => e.tag === 'select'), e => e.tag === 'option').map(textOf), ['Admin', 'Editor', 'Viewer'], 'Owner is never offered');
    // A bad email is reported on the field.
    one(dialog, e => e.getAttribute('name') === 'email').value = 'nonsense';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await settle(); await settle();
    assert.ok(dialog.open);
    // QA11: the message is on the email field (aria-invalid, described by its error), and nothing reached the server.
    const emailInput = one(dialog, e => e.getAttribute('name') === 'email');
    assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
    assert.match(textOf(dialog), /Enter their full email address/);
    assert.ok(!/email address and role/.test(textOf(dialog)), 'no form-level message');
    one(dialog, e => e.getAttribute('name') === 'email').value = 'outsider@example.test';
    one(dialog, e => e.tag === 'select').value = 'editor';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => all(dom.root, e => e.hasAttribute('data-invite-link')).length === 1, 'the link and code are shown on the new row');
    assert.ok(noDialog(dom), 'no token dialog: the dialog closed and the row carries the link');
    const row = one(dom.root, e => e.getAttribute('data-invite-email') === 'outsider@example.test');
    const code = one(row, e => e.getAttribute('data-invite-value') === 'copy-code').value;
    const link = one(row, e => e.getAttribute('data-invite-value') === 'copy-link').value;
    assert.match(code, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(link, origin + '/invite/' + code);
    assert.equal(one(row, e => e.getAttribute('data-invite-value') === 'copy-code').hasAttribute('readonly'), true);
    assert.match(textOf(row), /Email not sent/);
    assert.match(textOf(row), /Send outsider@example\.test this link yourself/);
    assert.match(textOf(dom.toast), /Invitation created for outsider@example\.test/);
    // Only the hash is stored.
    const stored = f.db.query('SELECT token_hash, invited_role FROM workspace_invitations')[0];
    assert.equal(stored.token_hash, await sha256(code));
    assert.equal(stored.invited_role, 'editor');
    // Copy button: falls back to a hint when the clipboard is unavailable.
    byAction(row, 'copy-code')[0].dispatch('click');
    await settle();
    assert.match(textOf(dom.toast), /Code copied|Select the text and copy it/);
    assert.ok(!dom.hash().includes(code), 'the code never reaches the address');
    // The invitee redeems it with the matching account.
    const accepted = await f.call('POST', '/api/invitations/accept', 'outsider', { token: code });
    assert.equal(accepted.status, 200, accepted.text);
    dom.go('#/settings/people');
    await dom.app.start();
    dom.go('#/settings/people');
    await until(() => all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length === 5, 'new member listed');
    assert.match(textOf(memberRow(dom, 'outsider')), /Editor/);
    assert.equal(all(dom.root, e => e.hasAttribute('data-invite-email')).length, 0, 'an accepted invitation leaves the pending list');
  });
});

test('people: role change and revoke use confirmations and the right rules', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/settings/people' });
    await until(() => all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length === 4, 'members');
    byAction(memberRow(dom, 'viewer'), 'role')[0].dispatch('click');
    let dialog = openDialog(dom);
    assert.deepEqual(all(one(dialog, e => e.tag === 'select'), e => e.tag === 'option').map(textOf), ['Admin', 'Editor', 'Viewer']);
    assert.equal(one(dialog, e => e.tag === 'select').value, 'viewer');
    one(dialog, e => e.tag === 'select').value = 'editor';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => noDialog(dom), 'closed');
    await until(() => /Editor/.test(textOf(memberRow(dom, 'viewer')).replace('viewer', '')), 'row shows the new role');
    assert.equal(f.db.query('SELECT role FROM workspace_memberships WHERE account_id=? AND workspace_id=?', [ids.viewer, ids.w1])[0].role, 'editor');
    assert.deepEqual(f.auditActions(), ['membership.role_change']);

    byAction(memberRow(dom, 'editor'), 'revoke')[0].dispatch('click');
    dialog = openDialog(dom);
    assert.match(textOf(dialog), /editor \(editor@example\.test\) will lose access/);
    assert.equal(dom.document.activeElement.tag, 'button');
    assert.equal(textOf(dom.document.activeElement), 'Cancel', 'Cancel has focus');
    assert.equal(f.db.query('SELECT revoked_at FROM workspace_memberships WHERE account_id=?', [ids.editor])[0].revoked_at, null, 'nothing happens before confirming');
    buttons(dialog, 'Revoke access')[0].dispatch('click');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => noDialog(dom), 'revoked');
    await until(() => all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length === 3, 'row gone');
    assert.notEqual(f.db.query('SELECT revoked_at FROM workspace_memberships WHERE account_id=? AND workspace_id=?', [ids.editor, ids.w1])[0].revoked_at, null);
    assert.equal((await f.call('GET', f.w('/sermons'), 'editor')).status, 404, 'access is gone');
  });
});

test('people: an Admin manages Editors and Viewers only, and invites no Admins', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'admin', { hash: '#/settings/people' });
    await until(() => all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length === 4, 'members');
    assert.equal(byAction(memberRow(dom, 'owner'), 'role').length + byAction(memberRow(dom, 'owner'), 'revoke').length, 0, 'owner is untouchable');
    assert.equal(byAction(memberRow(dom, 'admin'), 'role').length, 0, 'not even yourself');
    assert.equal(byAction(memberRow(dom, 'editor'), 'role').length, 1);
    assert.equal(byAction(memberRow(dom, 'viewer'), 'revoke').length, 1);
    byAction(memberRow(dom, 'editor'), 'role')[0].dispatch('click');
    assert.deepEqual(all(one(openDialog(dom), e => e.tag === 'select'), e => e.tag === 'option').map(textOf), ['Editor', 'Viewer']);
    buttons(openDialog(dom), 'Cancel')[0].dispatch('click');
    byAction(dom.root, 'invite')[0].dispatch('click');
    assert.deepEqual(all(one(openDialog(dom), e => e.tag === 'select'), e => e.tag === 'option').map(textOf), ['Editor', 'Viewer']);
  });
});

test('people: the invitation limit and server errors are shown without server text', async () => {
  await withFixture(async f => {
    for (let i = 0; i < 20; i++) await f.call('POST', f.w('/invitations'), 'owner', { email: `n${i}@example.test`, role: 'viewer' });
    const dom = await mountApp(f, 'owner', { hash: '#/settings/people' });
    await until(() => byAction(dom.root, 'invite').length === 1, 'ready');
    byAction(dom.root, 'invite')[0].dispatch('click');
    const dialog = openDialog(dom);
    one(dialog, e => e.getAttribute('name') === 'email').value = 'late@example.test';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await settle(); await settle();
    assert.ok(dialog.open);
    assert.match(textOf(dialog), /limit of 20 invitations a day/);
    // F27: the message and the buttons sit together in the dialog footer, which stays in view on a phone.
    const footer = one(dialog, e => e.hasClass('dialog-footer'), 'dialog footer');
    assert.equal(all(footer, e => e.hasClass('form-error') && !e.hasAttribute('hidden')).length, 1, 'the shown message is in the footer');
    assert.equal(byAction(footer, 'submit').length, 1, 'the submit button is in the footer');
    assert.equal(all(dom.document.body, e => e.getAttribute('id') === 'invite-token').length, 0);
  });
});

test('a person with no workspace can redeem an invitation code', async () => {
  await withFixture(async f => {
    const invite = await f.call('POST', f.w('/invitations'), 'owner', { email: 'outsider@example.test', role: 'viewer' });
    const dom = await mountApp(f, 'outsider');
    assert.equal(dom.app.state.phase, 'no-workspace');
    assert.equal(all(dom.header, e => e.tag === 'nav').length, 0, 'no navigation before there is a workspace');
    const form = all(dom.root, e => e.tag === 'form')[1];
    one(form, e => e.getAttribute('name') === 'token').value = 'wrong-code';
    form.dispatch('submit');
    await until(() => !one(form, e => e.hasClass('form-error')).hasAttribute('hidden'), 'error shown');
    assert.match(textOf(form), /does not work/);
    one(form, e => e.getAttribute('name') === 'token').value = `  ${invite.json.token} `;
    form.dispatch('submit');
    await until(() => dom.app.state.phase === 'ready', 'joined');
    assert.equal(dom.app.state.role, 'viewer');
    assert.equal(dom.app.state.workspaceId, ids.w1);
  });
});

// ================================================================= Import Review

const importRow = (dom, number) => one(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody' && textOf(e.children[1]) === String(number), `row ${number}`);
const rowStatus = (f, number) => f.db.query('SELECT status FROM import_review_rows WHERE source_row=? AND workspace_id=?', [number, ids.w1])[0]?.status;
function chooseFile(dom, selector, file) { one(dom.root, selector).files = [file]; }
const csvFile = (text = csv) => new File([text], 'history.csv', { type: 'text/csv' });

async function openImport(f) {
  const dom = await mountApp(f, 'owner', { hash: '#/settings/import' });
  await settle();
  chooseFile(dom, e => e.getAttribute('id') === 'import-file', csvFile());
  byAction(dom.root, 'stage')[0].dispatch('click');
  try { await until(() => all(dom.root, e => e.hasClass('import-table')).length === 1, 'review table'); }
  catch (e) { console.error('DBGSTATE', textOf(dom.root).slice(0, 600), dom.calls.slice(4).join(',')); throw e; }
  return dom;
}

test('import review: upload, summary counts and a row table with flags', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/settings/import' });
    await settle();
    assert.match(textOf(dom.root), /No file is open/);
    // Nothing chosen, then a wrong file.
    byAction(dom.root, 'stage')[0].dispatch('click');
    await settle();
    assert.match(textOf(dom.root), /Choose a CSV file first/);
    chooseFile(dom, e => e.getAttribute('id') === 'import-file', csvFile('not,the,right\nfile'));
    byAction(dom.root, 'stage')[0].dispatch('click');
    await until(() => /could not be uploaded\. Check its size and column headers/.test(textOf(dom.root)), 'bad csv message');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM import_review_batches')[0].n, 0);

    chooseFile(dom, e => e.getAttribute('id') === 'import-file', csvFile());
    byAction(dom.root, 'stage')[0].dispatch('click');
    await until(() => all(dom.root, e => e.hasClass('import-table')).length === 1, 'review table');
    const batch = f.db.query('SELECT id FROM import_review_batches')[0].id;
    assert.equal(dom.hash(), `#/settings/import?batch=${batch}`, 'the batch is in the address, so a reload reopens it');
    const counts = Object.fromEntries(all(dom.root, e => e.hasClass('tile')).map(t => [t.getAttribute('data-count'), textOf(t.children[0])]));
    assert.deepEqual(counts, { total: '4', new: '3', matched: '0', duplicate: '0', error: '1' });
    assert.equal(all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length, 4);
    assert.match(textOf(dom.root), /4 rows/);
    const first = importRow(dom, 5);
    assert.match(textOf(first), /A New Beginning, Again/);
    assert.ok(all(first, e => e.getAttribute('data-flag') === 'first_day_precision_review').length === 1);
    assert.match(textOf(first), /Dated the 1st: check precision/);
    assert.match(textOf(first), /Owner unknown/);
    assert.match(textOf(first), /Needs review/);
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title='A New Beginning, Again'")[0].n, 0, 'staging creates nothing');

    // The same file again reopens the same review.
    dom.go('#/settings/import');
    await settle();
    chooseFile(dom, e => e.getAttribute('id') === 'import-file', csvFile());
    byAction(dom.root, 'stage')[0].dispatch('click');
    await until(() => dom.hash() === `#/settings/import?batch=${batch}`, 'same batch');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM import_review_batches')[0].n, 1);
    assert.match(textOf(dom.toast), /already uploaded/);
  });
});

test('import review: attest needs confirmation, approve is separate, ignore and rollback work', async () => {
  await withFixture(async f => {
    const dom = await openImport(f);
    const first = importRow(dom, 5);
    assert.equal(byAction(first, 'approve').length, 0, 'cannot approve before attesting');
    byAction(first, 'attest')[0].dispatch('click');
    let dialog = openDialog(dom);
    assert.match(textOf(dialog), /Confirm that you have permission to import/);
    assert.match(textOf(dialog), /Nothing is created yet/);
    assert.equal(textOf(dom.document.activeElement), 'Cancel');
    assert.equal(rowStatus(f, 5), 'unreviewed', 'opening the dialog changes nothing');
    buttons(dialog, 'Cancel')[0].dispatch('click');
    assert.equal(rowStatus(f, 5), 'unreviewed');

    byAction(first, 'attest')[0].dispatch('click');
    dialog = openDialog(dom);
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => rowStatus(f, 5) === 'attested' && noDialog(dom), 'attested');
    await until(() => byAction(importRow(dom, 5), 'approve').length === 1, 'approve offered');
    assert.match(textOf(importRow(dom, 5)), /Permission confirmed/);
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title='A New Beginning, Again'")[0].n, 0, 'attesting alone creates nothing');
    assert.match(textOf(one(dom.root, e => e.getAttribute('data-count') === 'attested')), /Permission confirmed: 1/);
    assert.equal(dom.document.activeElement, one(dom.root, e => e.hasClass('review-status')), 'focus moves to the status line');
    assert.match(textOf(dom.root), /Permission confirmed for 1 row/);

    byAction(importRow(dom, 5), 'approve')[0].dispatch('click');
    await until(() => rowStatus(f, 5) === 'approved', 'approved');
    await until(() => byAction(importRow(dom, 5), 'rollback').length === 1, 'rollback offered');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title='A New Beginning, Again'")[0].n, 1);
    assert.match(textOf(dom.root), /Row 5 approved/);
    // The library the app holds is refreshed.
    await until(() => dom.app.state.items.some(item => item.title === 'A New Beginning, Again'), 'the library the app holds is refreshed');

    // Rollback asks first, and succeeds when nothing was edited.
    byAction(importRow(dom, 5), 'rollback')[0].dispatch('click');
    dialog = openDialog(dom);
    assert.match(textOf(dialog), /only if nobody has edited or used them/);
    assert.equal(rowStatus(f, 5), 'approved', 'not rolled back before confirming');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => rowStatus(f, 5) === 'rolled_back' && noDialog(dom), 'rolled back');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title='A New Beginning, Again'")[0].n, 0);
    await until(() => /Row rolled back/.test(textOf(dom.root)), 'message');
    await until(() => byAction(importRow(dom, 5), 'attest').length === 1, 'a rolled-back row can be reviewed again');
    assert.equal(textOf(byAction(importRow(dom, 5), 'attest')[0]), 'Review again');

    // Ignore needs no dialog and is reversible through Review again.
    const second = Number(f.db.query("SELECT source_row FROM import_review_rows WHERE parse_outcome='parsed' AND source_row<>5 ORDER BY source_row")[0].source_row);
    byAction(importRow(dom, second), 'ignore')[0].dispatch('click');
    await until(() => rowStatus(f, second) === 'ignored', 'ignored');
    await until(() => textOf(byAction(importRow(dom, second), 'attest')[0]) === 'Review again', 'review again offered');
    assert.deepEqual(f.auditActions().filter(a => a.startsWith('import.')), ['import.upload', 'import.attest', 'import.approve', 'import.rollback', 'import.ignore']);
  });
});

test('import review: an edited sermon blocks rollback and the row says so', async () => {
  await withFixture(async f => {
    const dom = await openImport(f);
    byAction(importRow(dom, 5), 'attest')[0].dispatch('click');
    one(openDialog(dom), e => e.tag === 'form').dispatch('submit');
    await until(() => byAction(importRow(dom, 5), 'approve').length === 1, 'attested');
    byAction(importRow(dom, 5), 'approve')[0].dispatch('click');
    await until(() => byAction(importRow(dom, 5), 'rollback').length === 1, 'approved');
    f.db.execute("UPDATE sermons SET updated_at=CURRENT_TIMESTAMP WHERE title='A New Beginning, Again'");
    byAction(importRow(dom, 5), 'rollback')[0].dispatch('click');
    one(openDialog(dom), e => e.tag === 'form').dispatch('submit');
    await until(() => rowStatus(f, 5) === 'rollback_conflict' && noDialog(dom), 'conflict');
    await until(() => /edited or is in use/.test(textOf(dom.root)), 'conflict message');
    await until(() => /Rollback blocked/.test(textOf(importRow(dom, 5))), 'the row says the rollback is blocked');
    assert.match(textOf(importRow(dom, 5)), /Resolve it by hand/);
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title='A New Beginning, Again'")[0].n, 1, 'the edited sermon is kept');
    assert.equal(textOf(byAction(importRow(dom, 5), 'rollback')[0]), 'Try rollback again');
  });
});

test('import review: bulk attest and approve, filters, and unreadable rows', async () => {
  await withFixture(async f => {
    const dom = await openImport(f);
    const parsedRows = f.db.query("SELECT source_row FROM import_review_rows WHERE parse_outcome='parsed' ORDER BY source_row").map(r => Number(r.source_row));
    const invalidRow = Number(f.db.query("SELECT source_row FROM import_review_rows WHERE parse_outcome<>'parsed'")[0].source_row);
    assert.equal(parsedRows.length, 3);
    const bad = importRow(dom, invalidRow);
    assert.deepEqual(all(bad, e => e.tag === 'button').map(b => b.getAttribute('data-action')), ['ignore'], 'an unreadable row can only be ignored');
    assert.equal(all(bad, e => e.tag === 'input').length, 0, 'and cannot be selected');
    assert.match(textOf(bad), /Could not be read/);

    const bulkAttest = () => byAction(dom.root, 'attest-selected')[0];
    assert.ok(bulkAttest().hasAttribute('disabled'));
    for (const number of parsedRows.slice(0, 2)) {
      const box = one(importRow(dom, number), e => e.tag === 'input');
      box.checked = true;
      box.dispatch('change');
    }
    assert.match(textOf(bulkAttest()), /Confirm permission \(2\)/);
    assert.match(textOf(dom.root), /2 rows selected/);
    assert.ok(!bulkAttest().hasAttribute('disabled'));
    bulkAttest().dispatch('click');
    const dialog = openDialog(dom);
    assert.match(textOf(dialog), /Confirm permission for 2 rows\?/);
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => parsedRows.slice(0, 2).every(n => rowStatus(f, n) === 'attested') && noDialog(dom), 'two attested');
    assert.equal(rowStatus(f, parsedRows[2]), 'unreviewed');
    await until(() => /0 rows selected/.test(textOf(dom.root)), 'selection clears after attesting');

    // Select all on the page selects only rows that can take a bulk action, then approve the attested ones.
    const header = one(dom.root, e => e.tag === 'thead');
    const all1 = one(header, e => e.tag === 'input');
    all1.checked = true;
    all1.dispatch('change');
    assert.match(textOf(bulkAttest()), /Confirm permission \(1\)/, 'only the unreviewed row can still be attested');
    assert.match(textOf(byAction(dom.root, 'approve-selected')[0]), /Approve selected \(2\)/);
    byAction(dom.root, 'approve-selected')[0].dispatch('click');
    await until(() => parsedRows.slice(0, 2).every(n => rowStatus(f, n) === 'approved'), 'two approved');
    assert.equal(rowStatus(f, parsedRows[2]), 'unreviewed');
    await until(() => /Approved: 2/.test(textOf(one(dom.root, e => e.getAttribute('data-count') === 'approved'))), 'summary updated');

    // Filters
    const filter = value => one(dom.root, e => e.getAttribute('data-import-filter') === value);
    filter('approved').dispatch('click');
    assert.equal(filter('approved').getAttribute('aria-pressed'), 'true');
    assert.equal(filter('all').getAttribute('aria-pressed'), 'false');
    assert.equal(all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length, 2);
    assert.match(textOf(dom.root), /2 rows match this filter/);
    filter('invalid').dispatch('click');
    assert.equal(all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length, 1);
    filter('ignored').dispatch('click');
    assert.match(textOf(dom.root), /No rows to show/);
  });
});

test('import review: a failed action is reported and the table stays correct', async () => {
  await withFixture(async f => {
    const dom = await openImport(f);
    byAction(importRow(dom, 5), 'attest')[0].dispatch('click');
    const dialog = openDialog(dom);
    // Someone else approves the row after this page loaded: attest now conflicts.
    f.db.execute("UPDATE import_review_rows SET status='approved', attested_by=?, attested_at=CURRENT_TIMESTAMP WHERE source_row=5", [ids.owner]);
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => /row changed while you were working/.test(textOf(dialog)), 'conflict shown in the dialog');
    assert.ok(dialog.open);
    assert.match(textOf(dialog), /Reload the list/);
    buttons(dialog, 'Cancel')[0].dispatch('click');
  });
});

test('import review: pages of 50 with Previous and Next', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/settings/import' });
    const header = 'Date Preached,Sermon Title,Category,Tags,Stories Shared,Location\nPlease insert rows below this row\n';
    const body = Array.from({ length: 120 }, (_, i) => `2024-${String(1 + (i % 12)).padStart(2, '0')}-${String(2 + (i % 20)).padStart(2, '0')},Sermon number ${i},,,,Hall ${i % 3}`).join('\n');
    await settle();
    chooseFile(dom, e => e.getAttribute('id') === 'import-file', csvFile(header + body + '\n'));
    byAction(dom.root, 'stage')[0].dispatch('click');
    await until(() => all(dom.root, e => e.hasClass('import-table')).length === 1, 'table');
    const shown = () => all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length;
    assert.equal(shown(), 50);
    assert.match(textOf(dom.root), /Page 1 of 3/);
    assert.ok(byAction(dom.root, 'prev')[0].hasAttribute('disabled'));
    byAction(dom.root, 'next')[0].dispatch('click');
    byAction(dom.root, 'next')[0].dispatch('click');
    assert.equal(shown(), 20);
    assert.match(textOf(dom.root), /Page 3 of 3/);
    assert.ok(byAction(dom.root, 'next')[0].hasAttribute('disabled'));
    byAction(dom.root, 'prev')[0].dispatch('click');
    assert.match(textOf(dom.root), /Page 2 of 3/);
  });
});

// ================================================================= Docs & Privacy

class BucketMock {
  objects = new Map();
  async head(key) { return this.objects.has(key) ? { key } : null; }
  async get(key) {
    const bytes = this.objects.get(key);
    if (!bytes) return null;
    return { size: bytes.byteLength, body: new Blob([bytes]).stream(), text: async () => new TextDecoder().decode(bytes) };
  }
  async put(key, value, options = {}) {
    if (options.onlyIf?.etagDoesNotMatch === '*' && this.objects.has(key)) return null;
    this.objects.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value));
    return { key };
  }
  async delete(key) { this.objects.delete(key); }
}
function makePdf(text) {
  const stream = text ? `BT /F1 12 Tf 72 700 Td (${text}) Tj ET` : '';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
const pdfFile = (text, name = 'notes.pdf') => new File([makePdf(text)], name, { type: 'application/pdf' });
const PDF_VERSION = vid(50);
const sermonHash = `#/sermons/${ids.sermon1}`;
const docsHash = `#/settings/docs?sermon=${ids.sermon1}`;

async function withDocs(run) {
  await withFixture(async f => {
    f.env.PRIVATE_PDFS = new BucketMock();
    f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type) VALUES (?,?,?,?,?)`, [PDF_VERSION, ids.w1, ids.sermon1, 'Printed notes', 'pdf']);
    await run(f);
  });
}
const docsModal = dom => one(dom.document.body, e => e.tag === 'dialog' && e.open && e.getAttribute('data-dialog') === 'docs-privacy', 'expected docs-privacy modal');
const versionCard = (node, label) => one(node, e => e.hasClass('version-card') && textOf(e.children[0]).startsWith(label), `version ${label}`);
const versionState = f => f.db.query('SELECT indexing_state FROM sermon_versions WHERE id=?', [PDF_VERSION])[0].indexing_state;

async function openDocsFromSermon(dom) {
  await until(() => all(dom.root, e => e.getAttribute('data-action') === 'manage-docs').length === 1, 'manage docs button');
  const link = byAction(dom.root, 'manage-docs')[0];
  link.focus();
  link.dispatch('click');
  const modal = docsModal(dom);
  await until(() => all(modal, e => e.hasClass('version-card')).length >= 1, 'modal versions');
  return { link, modal };
}

test('docs: upload a PDF, then an Owner consents and it becomes searchable, then revokes; modal and sermon detail both refresh and focus returns', async () => {
  await withDocs(async f => {
    const editor = await mountApp(f, 'editor', { hash: sermonHash });
    const { modal } = await openDocsFromSermon(editor);
    assert.equal(all(modal, e => e.hasClass('version-card')).length, 2);
    // Focus moved into the modal on open.
    assert.equal(editor.document.activeElement.getAttribute('data-action'), 'close-dialog');
    const card = versionCard(modal, 'Printed notes');
    assert.match(textOf(card), /Not indexed/);
    assert.equal(byAction(card, 'download').length, 0, 'no file yet');
    // Local checks come first and send nothing.
    byAction(card, 'upload')[0].dispatch('click');
    await settle();
    assert.match(textOf(card), /Choose a PDF file first/);
    one(card, e => e.tag === 'input').files = [new File(['hello'], 'notes.txt', { type: 'text/plain' })];
    byAction(card, 'upload')[0].dispatch('click');
    await settle();
    assert.match(textOf(card), /not a PDF/);
    assert.ok(!editor.calls.some(c => c.startsWith('POST') && c.endsWith('/pdf')), 'nothing uploaded yet');
    // A real upload: held privately, awaiting an Owner (simulate real-browser focus loss when disabling the button).
    one(card, e => e.tag === 'input').files = [pdfFile('Grace upon grace as John 3:16 says')];
    const uploadBtn = byAction(card, 'upload')[0];
    const origUploadSetAttr = uploadBtn.setAttribute.bind(uploadBtn);
    uploadBtn.setAttribute = (k, v) => {
      origUploadSetAttr(k, v);
      if (k === 'disabled' && editor.document.activeElement === uploadBtn) editor.document.activeElement = editor.document.body;
    };
    uploadBtn.focus();
    uploadBtn.dispatch('click');
    await until(() => versionState(f) === 'awaiting_consent', 'uploaded');
    await until(() => /Awaiting owner consent/.test(textOf(versionCard(modal, 'Printed notes'))), 'modal status shown');
    // Focus stays inside the modal on the refreshed card's Download button (not dropped to body or Done).
    assert.equal(editor.document.activeElement.closest('[data-dialog="docs-privacy"]'), modal);
    assert.equal(editor.document.activeElement.getAttribute('data-action'), 'download');
    assert.equal(editor.document.activeElement.closest('[data-version-id]')?.getAttribute('data-version-id'), PDF_VERSION);
    assert.equal(editor.document.activeElement.isConnected, true);
    // The sermon detail behind the modal also refreshed to show the new status.
    await until(() => /Awaiting owner consent/.test(textOf(versionCard(editor.root, 'Printed notes'))), 'sermon detail behind modal refreshed');
    const after = versionCard(modal, 'Printed notes');
    assert.match(textOf(after), /held privately/);
    assert.match(textOf(editor.toast), /held privately until an Owner consents/);
    assert.equal(byAction(after, 'download').length, 1);
    assert.match(one(after, e => e.getAttribute('data-action') === 'download').getAttribute('href'), new RegExp(`/versions/${PDF_VERSION}/pdf$`));
    assert.equal(byAction(after, 'consent').length + byAction(after, 'revoke').length, 0, 'an Editor cannot consent or revoke');
    assert.match(textOf(after), /Waiting for an Owner to decide/);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_texts WHERE version_id=?', [PDF_VERSION])[0].n, 0, 'not searchable yet');
    // Closing the modal returns focus to the refreshed Manage documents button on the sermon detail.
    byAction(modal, 'close-dialog')[0].dispatch('click');
    assert.ok(noDialog(editor));
    assert.equal(editor.document.activeElement.getAttribute('data-action'), 'manage-docs');

    // Owner opens the modal and consents through a confirmation (a second version is also revocable).
    f.db.execute("UPDATE sermon_versions SET indexing_state='indexed' WHERE id=?", [ids.version1]);
    const owner = await mountApp(f, 'owner', { hash: sermonHash });
    const { modal: ownerModal } = await openDocsFromSermon(owner);
    assert.equal(byAction(ownerModal, 'revoke').length, 2, 'two versions are revocable');
    const consentBtn = byAction(versionCard(ownerModal, 'Printed notes'), 'consent')[0];
    consentBtn.focus();
    consentBtn.dispatch('click');
    const dialog = one(owner.document.body, e => e.tag === 'dialog' && e.open && e.getAttribute('data-dialog') === 'confirm');
    assert.match(textOf(dialog), /Everyone in this workspace will be able to find text from “Printed notes”/);
    assert.equal(textOf(owner.document.activeElement), 'Cancel');
    assert.equal(versionState(f), 'awaiting_consent', 'nothing changes before confirming');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => versionState(f) === 'indexed' && all(owner.document.body, e => e.tag === 'dialog' && e.open).length === 1, 'indexed and confirm closed');
    await until(() => /Searchable by everyone/.test(textOf(versionCard(ownerModal, 'Printed notes'))), 'modal status updated');
    await until(() => /Indexed/.test(textOf(versionCard(owner.root, 'Printed notes'))), 'sermon detail behind modal updated');
    // After consent replaces the card, focus stays inside the modal on the same card's Download button.
    assert.equal(owner.document.activeElement.closest('[data-dialog="docs-privacy"]'), ownerModal);
    assert.equal(owner.document.activeElement.getAttribute('data-action'), 'download');
    assert.equal(owner.document.activeElement.closest('[data-version-id]')?.getAttribute('data-version-id'), PDF_VERSION);
    assert.equal(owner.document.activeElement.isConnected, true);
    const found = await f.call('GET', f.w('/search?q=' + encodeURIComponent('grace upon grace')), 'viewer');
    assert.equal(found.json.notesMatches.length, 1);
    // The Owner can revoke, after a clear warning (even when another revocable version exists, focus falls back to Done, not the other card's Revoke).
    const revokeBtn = byAction(versionCard(ownerModal, 'Printed notes'), 'revoke')[0];
    revokeBtn.focus();
    revokeBtn.dispatch('click');
    const warn = one(owner.document.body, e => e.tag === 'dialog' && e.open && e.getAttribute('data-dialog') === 'confirm');
    assert.match(textOf(warn), /extracted text is deleted/);
    assert.match(textOf(warn), /This is final/);
    assert.equal(versionState(f), 'indexed');
    one(warn, e => e.tag === 'form').dispatch('submit');
    await until(() => versionState(f) === 'revoked' && all(owner.document.body, e => e.tag === 'dialog' && e.open).length === 1, 'revoked and confirm closed');
    await until(() => /Access revoked/.test(textOf(versionCard(ownerModal, 'Printed notes'))), 'status shows revoked');
    await until(() => /Access revoked/.test(textOf(versionCard(owner.root, 'Printed notes'))), 'sermon detail shows revoked');
    assert.equal(owner.document.activeElement.closest('[data-dialog="docs-privacy"]'), ownerModal);
    assert.equal(owner.document.activeElement.getAttribute('data-action'), 'done', 'focus falls back to Done when card actions are exhausted, never to another card Revoke');
    assert.equal(owner.document.activeElement.isConnected, true);
    const revoked = versionCard(ownerModal, 'Printed notes');
    assert.equal(byAction(revoked, 'download').length + byAction(revoked, 'consent').length + byAction(revoked, 'revoke').length, 0, 'revoked is final');
    assert.equal((await f.call('GET', f.w('/search?q=' + encodeURIComponent('grace upon grace')), 'viewer')).json.notesMatches.length, 0);
    assert.deepEqual(f.auditActions().filter(a => a.startsWith('version.')), ['version.pdf_upload', 'version.pdf_extracted', 'version.consent', 'version.index', 'version.revoke']);
    // Escape-style close returns focus to the button.
    ownerModal.close();
    assert.ok(noDialog(owner));
    assert.equal(owner.document.activeElement.getAttribute('data-action'), 'manage-docs');
  });
});

test('docs: a scanned PDF is stored but reported as not searchable, and a viewer has no manage-docs link', async () => {
  await withDocs(async f => {
    const dom = await mountApp(f, 'editor', { hash: sermonHash });
    const { modal } = await openDocsFromSermon(dom);
    one(versionCard(modal, 'Printed notes'), e => e.tag === 'input').files = [pdfFile('')];
    byAction(versionCard(modal, 'Printed notes'), 'upload')[0].dispatch('click');
    await until(() => versionState(f) === 'failed', 'failed state');
    assert.match(textOf(dom.toast), /Stored, but not searchable\. That PDF has no text/);
    await until(() => /Indexing failed/.test(textOf(versionCard(modal, 'Printed notes'))), 'card updated');
    assert.match(textOf(versionCard(modal, 'Printed notes')), /cannot be searched/);
    assert.equal(byAction(versionCard(modal, 'Printed notes'), 'upload').length, 0, 'a file is already stored');
    assert.equal(byAction(versionCard(modal, 'Printed notes'), 'download').length, 1);

    const viewer = await mountApp(f, 'viewer', { hash: sermonHash });
    await until(() => /Original Alpha/.test(textOf(viewer.root)), 'viewer sermon');
    assert.equal(byAction(viewer.root, 'manage-docs').length, 0, 'Viewer sees no Manage documents link');
    assert.equal(all(viewer.root, e => /Manage documents/.test(textOf(e))).length, 0);
  });
});

test('docs: add a PDF version in one step from the modal, and the server refuses a repeat upload', async () => {
  await withDocs(async f => {
    const dom = await mountApp(f, 'admin', { hash: sermonHash });
    const { modal } = await openDocsFromSermon(dom);
    const openAdd = byAction(modal, 'open-add-pdf')[0];
    openAdd.focus();
    openAdd.dispatch('click');
    await until(() => byAction(modal, 'add-pdf').length === 1, 'add form');
    const pdfInput = one(modal, e => e.getAttribute('type') === 'file' && e.getAttribute('name') === 'pdf');
    const pdfLabel = one(modal, e => e.tag === 'label' && e.getAttribute('for') === pdfInput.getAttribute('id'));
    assert.equal(textOf(pdfLabel), 'PDF file *', 'size limit is not duplicated in the PDF field label');
    assert.match(textOf(modal), /PDF only, up to 10 MB\./);
    assert.equal(dom.document.activeElement, pdfInput, 'focus moves to file input in Add PDF form');
    // Submitting with no file marks pdf invalid; picking a valid PDF clears aria-invalid and shows the chip.
    one(modal, e => e.tag === 'form').dispatch('submit');
    assert.equal(pdfInput.getAttribute('aria-invalid'), 'true');
    assert.match(textOf(modal), /Choose a PDF file first/);
    assert.ok(one(modal, e => e.hasAttribute('data-file-chip')).hasAttribute('hidden'));
    pdfInput.files = [pdfFile('The harbor light never fails')];
    pdfInput.dispatch('change');
    assert.equal(pdfInput.getAttribute('aria-invalid'), null, 'choosing a valid file clears aria-invalid');
    assert.ok(!one(modal, e => e.hasAttribute('data-file-chip')).hasAttribute('hidden'), 'filename chip appears once valid');

    const label = one(modal, e => e.getAttribute('name') === 'label');
    label.value = 'Final script';
    one(modal, e => e.tag === 'form').dispatch('submit');
    await until(() => f.db.query("SELECT indexing_state FROM sermon_versions WHERE label='Final script'")[0]?.indexing_state === 'awaiting_consent', 'created and uploaded');
    await until(() => all(modal, e => e.hasClass('version-card')).length === 3, 'modal list shows it');
    await until(() => all(dom.root, e => e.hasClass('version-card')).length === 3, 'sermon detail behind modal shows it');
    assert.equal(dom.document.activeElement.getAttribute('data-action'), 'open-add-pdf', 'focus returns to Add PDF version button');
    assert.match(textOf(versionCard(modal, 'Final script')), /Awaiting owner consent/);

    // The same name again is a conflict shown inline on the label field, with no PDF upload sent.
    byAction(modal, 'open-add-pdf')[0].dispatch('click');
    await until(() => byAction(modal, 'add-pdf').length === 1, 'add form again');
    const dupLabel = one(modal, e => e.getAttribute('name') === 'label');
    dupLabel.value = 'Final script';
    const dupPdf = one(modal, e => e.getAttribute('type') === 'file' && e.getAttribute('name') === 'pdf');
    dupPdf.files = [pdfFile('Second')];
    dupPdf.dispatch('change');
    const callsBefore = dom.calls.length;
    one(modal, e => e.tag === 'form').dispatch('submit');
    await until(() => /already has a version with that name/.test(textOf(modal)), 'name conflict');
    assert.equal(dom.calls.slice(callsBefore).filter(c => c.startsWith('POST') && c.endsWith('/pdf')).length, 0, 'no PDF uploaded on version conflict');
    assert.equal(dupLabel.getAttribute('aria-invalid'), 'true');
    assert.equal(dom.document.activeElement, dupLabel);
    assert.equal(byAction(modal, 'add-pdf')[0].hasAttribute('disabled'), false);
    assert.equal(byAction(modal, 'cancel-add-pdf')[0].hasAttribute('disabled'), false);

    // Cancel returns to the versions list and restores focus to Add PDF version.
    byAction(modal, 'cancel-add-pdf')[0].dispatch('click');
    assert.equal(all(modal, e => e.hasClass('version-card')).length, 3);
    assert.equal(dom.document.activeElement.getAttribute('data-action'), 'open-add-pdf');
    // A second file for a version that has one is refused by the server.
    const again = await f.call('POST', f.w(`/sermons/${ids.sermon1}/versions/${f.db.query("SELECT id FROM sermon_versions WHERE label='Final script'")[0].id}/pdf`), 'admin');
    assert.ok([409, 415].includes(again.status));
  });
});

test('docs: addPdfForm handles blank label, non-label server error, partial upload failure with busy guard, and recovery', async () => {
  await withDocs(async f => {
    const base = realApi(f, 'admin');
    let failMode = null;
    let releaseReload = null;
    const api = {
      ...base,
      get: path => (failMode === 'hold-reload' && /\/sermons\/[^/]+$/.test(path)
        ? new Promise(resolve => { releaseReload = () => resolve(base.get(path)); })
        : base.get(path)),
      post: (path, body, opts) => (failMode === 'create-500' && /\/versions$/.test(path)
        ? Promise.reject(new ApiError(500, 'server_error'))
        : base.post(path, body, opts)),
      postBinary: (path, body, type, opts) => (failMode === 'upload-500' && /\/pdf$/.test(path)
        ? Promise.reject(new ApiError(500, 'server_error'))
        : base.postBinary(path, body, type, opts))
    };
    const dom = await mountApp(f, 'admin', { hash: sermonHash, api });
    const { modal } = await openDocsFromSermon(dom);
    byAction(modal, 'open-add-pdf')[0].dispatch('click');
    await until(() => byAction(modal, 'add-pdf').length === 1, 'add form');

    const pdfInput = one(modal, e => e.getAttribute('type') === 'file' && e.getAttribute('name') === 'pdf');
    const label = one(modal, e => e.getAttribute('name') === 'label');
    pdfInput.files = [pdfFile('Test PDF')];
    pdfInput.dispatch('change');
    // Blank whitespace label fails locally.
    label.value = '   ';
    one(modal, e => e.tag === 'form').dispatch('submit');
    assert.equal(label.getAttribute('aria-invalid'), 'true');
    assert.match(textOf(modal), /Enter a version name/);

    // Non-label server error goes to formError.
    label.value = 'Draft A';
    label.dispatch('input');
    assert.equal(label.getAttribute('aria-invalid'), null);
    failMode = 'create-500';
    one(modal, e => e.tag === 'form').dispatch('submit');
    await until(() => !one(modal, e => e.hasClass('form-error') && e.getAttribute('role') === 'alert').hasAttribute('hidden'), 'formError shown');
    assert.match(textOf(one(modal, e => e.hasClass('form-error') && e.getAttribute('role') === 'alert')), /Something went wrong/);

    // Partial failure: createVersion succeeds, uploadPdf fails; buttons stay busy until reload completes, then list opens with notice.
    failMode = 'upload-500';
    const origGet = api.get;
    api.get = path => {
      if (/\/sermons\/[^/]+$/.test(path) && failMode === 'upload-500') {
        failMode = null;
        return new Promise(resolve => { releaseReload = () => resolve(base.get(path)); });
      }
      return origGet(path);
    };
    one(modal, e => e.tag === 'form').dispatch('submit');
    await until(() => typeof releaseReload === 'function', 'reload pending after partial failure');
    assert.equal(one(modal, e => e.tag === 'form').getAttribute('aria-busy'), 'true', 'form stays busy during reload');
    assert.equal(byAction(modal, 'add-pdf')[0].hasAttribute('disabled'), true, 'submit stays disabled during reload');
    assert.equal(byAction(modal, 'cancel-add-pdf')[0].hasAttribute('disabled'), true, 'cancel stays disabled during reload');
    releaseReload();
    await until(() => all(modal, e => e.hasClass('version-card')).length === 3, 'returned to list with created version');
    assert.match(textOf(modal), /The version was created, but the file did not upload.*Use Upload PDF on it to try again/);

    // Uploading on the created version card clears the stale partialNotice.
    const createdCard = versionCard(modal, 'Draft A');
    one(createdCard, e => e.tag === 'input').files = [pdfFile('Retried PDF text')];
    byAction(createdCard, 'upload')[0].dispatch('click');
    await until(() => /Awaiting owner consent/.test(textOf(versionCard(modal, 'Draft A'))), 'retry upload succeeded');
    assert.doesNotMatch(textOf(modal), /The version was created, but the file did not upload/);
  });
});

test('docs: uploader error notice, modal reload failure with retry, and stale reload guard', async () => {
  await withDocs(async f => {
    const base = realApi(f, 'editor');
    let failUpload = true;
    let rejectNextGet = false;
    let holdNextGet = false;
    let releaseFirst = null;
    const api = {
      ...base,
      postBinary: (path, body, type, opts) => (failUpload && /\/pdf$/.test(path)
        ? Promise.reject(new ApiError(500, 'server_error'))
        : base.postBinary(path, body, type, opts)),
      get: async path => {
        if (/\/sermons\/[^/]+$/.test(path)) {
          if (rejectNextGet) { rejectNextGet = false; throw new ApiError(503, 'unavailable'); }
          if (holdNextGet) {
            holdNextGet = false;
            const staleSnapshot = await base.get(path);
            return new Promise(resolve => { releaseFirst = () => resolve(staleSnapshot); });
          }
        }
        return base.get(path);
      }
    };
    const dom = await mountApp(f, 'editor', { hash: sermonHash, api });
    const { modal } = await openDocsFromSermon(dom);

    // Uploader failure shows inline error, re-enables upload button, and restores focus if disabling dropped activeElement to body.
    const card = versionCard(modal, 'Printed notes');
    one(card, e => e.tag === 'input').files = [pdfFile('Text')];
    const failUploadBtn = byAction(card, 'upload')[0];
    const origSetAttr = failUploadBtn.setAttribute.bind(failUploadBtn);
    failUploadBtn.setAttribute = (k, v) => {
      origSetAttr(k, v);
      if (k === 'disabled' && dom.document.activeElement === failUploadBtn) dom.document.activeElement = dom.document.body;
    };
    failUploadBtn.focus();
    failUploadBtn.dispatch('click');
    await until(() => /Something went wrong/.test(textOf(versionCard(modal, 'Printed notes'))), 'upload error shown');
    assert.equal(byAction(versionCard(modal, 'Printed notes'), 'upload')[0].hasAttribute('disabled'), false);
    assert.equal(dom.document.activeElement, failUploadBtn, 'focus returns to Upload PDF after error when disabling dropped it to body');

    // Reload failure shows alert with retry-docs; clicking retry-docs recovers.
    failUpload = false;
    rejectNextGet = true;
    one(versionCard(modal, 'Printed notes'), e => e.tag === 'input').files = [pdfFile('Now succeeds')];
    byAction(versionCard(modal, 'Printed notes'), 'upload')[0].dispatch('click');
    await until(() => byAction(modal, 'retry-docs').length === 1, 'retry-docs shown on reload failure');
    assert.match(textOf(modal), /Versions could not be reloaded/);
    // Also test stale reload generation guard: hold first retry (2 versions), trigger a second retry after adding a 3rd version.
    holdNextGet = true;
    const staleVersionId = vid(60);
    byAction(modal, 'retry-docs')[0].dispatch('click');
    await until(() => typeof releaseFirst === 'function', 'first retry held');
    f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type) VALUES (?,?,?,?,?)`, [staleVersionId, ids.w1, ids.sermon1, 'Newer copy', 'pdf']);
    byAction(modal, 'retry-docs')[0].dispatch('click');
    await until(() => all(modal, e => e.hasClass('version-card')).length === 3, 'newer reload wins');
    releaseFirst();
    await settle();
    assert.equal(all(modal, e => e.hasClass('version-card')).length, 3, 'stale reload ignored');
  });
});

test('docs: manage-docs button opens the modal in both Original and themed layouts with aria-haspopup="dialog"', async () => {
  await withDocs(async f => {
    for (const initialLayout of ['original', 'a']) {
      const dom = await mountApp(f, 'editor', { hash: sermonHash, initialLayout });
      await until(() => byAction(dom.root, 'manage-docs').length === 1, `${initialLayout}: button`);
      const btn = byAction(dom.root, 'manage-docs')[0];
      assert.equal(btn.tag, 'button');
      assert.equal(btn.getAttribute('aria-haspopup'), 'dialog');
      assert.equal(all(dom.root, e => e.tag === 'a' && /Manage documents/.test(textOf(e))).length, 0);
      btn.focus();
      btn.dispatch('click');
      const modal = docsModal(dom);
      assert.equal(all(modal, e => e.hasClass('version-card')).length, 2);
      byAction(modal, 'done')[0].dispatch('click');
      assert.ok(noDialog(dom));
      assert.equal(dom.document.activeElement, btn);
    }
  });
});

test('docs: legacy #/settings/docs redirects to sermon detail with modal for editors, detail only for viewers, and #/library when missing or unknown', async () => {
  await withDocs(async f => {
    f.db.execute("UPDATE sermon_versions SET indexing_state='awaiting_consent' WHERE id=?", [PDF_VERSION]);
    // Owner/Admin/Editor: replaces hash with sermon detail and opens the modal.
    for (const role of ['owner', 'admin', 'editor']) {
      const dom = await mountApp(f, role, { hash: docsHash });
      await until(() => dom.hash() === sermonHash, `${role}: redirected to sermon detail`);
      await until(() => all(dom.document.body, e => e.tag === 'dialog' && e.open && e.getAttribute('data-dialog') === 'docs-privacy').length === 1, `${role}: modal opened`);
      if (role === 'owner') {
        assert.equal(byAction(docsModal(dom), 'consent').length, 1, 'Owner sees Allow search');
        assert.equal(byAction(docsModal(dom), 'revoke').length, 1, 'Owner sees Revoke');
      } else {
        assert.equal(byAction(docsModal(dom), 'consent').length + byAction(docsModal(dom), 'revoke').length, 0, `${role}: no Owner controls`);
      }
    }
    // Viewer: replaces hash with sermon detail without opening the modal or showing the link.
    const viewer = await mountApp(f, 'viewer', { hash: docsHash });
    await until(() => viewer.hash() === sermonHash && /Original Alpha/.test(textOf(viewer.root)), 'viewer redirected to sermon detail');
    assert.ok(noDialog(viewer), 'Viewer does not open modal');
    assert.equal(byAction(viewer.root, 'manage-docs').length, 0);

    // Missing sermon param or unknown sermon UUID redirects to #/library.
    const noParam = await mountApp(f, 'owner', { hash: '#/settings/docs' });
    await until(() => noParam.hash() === '#/library', 'no sermon -> library');
    const unknown = await mountApp(f, 'owner', { hash: `#/settings/docs?sermon=${vid(999)}` });
    await until(() => unknown.hash() === '#/library', 'unknown sermon -> library');
  });
});

test('settings pages move focus to the heading and set the document title', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '' });
    dom.go('#/settings/workspace');
    assert.equal(dom.document.activeElement.getAttribute('id'), 'page-title');
    assert.equal(dom.document.title, 'Settings · Sermon Bank');
    assert.equal(textOf(one(dom.root, e => e.tag === 'h1')), 'Settings');
    assert.equal(all(dom.root, e => e.tag === 'h1').length, 1, 'one h1 per page');
    dom.go('#/search');
    assert.equal(dom.document.title, 'Search · Sermon Bank');
    assert.equal(all(dom.root, e => e.tag === 'h1').length, 1);
  });
});


// ================================================================= review follow-ups

/** An API wrapper that holds every GET whose path matches `hold` until `release()` is called. */
function gatedApi(f, actor, hold) {
  const base = realApi(f, actor);
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  return { calls, api: { ...base, get: async path => { calls.push(path); if (hold.test(path)) await gate; return base.get(path); } }, release };
}
const searchText = dom => textOf(one(dom.root, e => e.getAttribute('id') === 'search-results'));

test('a slow search for an earlier query cannot overwrite the newer one', async () => {
  await withLibrary(async f => {
    const { api, release, calls } = gatedApi(f, 'owner', /search\?q=closes\+the\+sermon/);
    const dom = await mountApp(f, 'owner', { api, hash: '#/search?q=closes+the+sermon&scope=everything' });
    dom.go('#/search?q=speaks+about+harbors&scope=everything');
    await until(() => /Beta Light Sermon/.test(searchText(dom)), 'newer results');
    release();
    await settle(); await settle();
    assert.equal(calls.filter(c => c.includes('/search?')).length, 2, 'the late answer is dropped, not turned into another request');
    assert.match(searchText(dom), /Beta Light Sermon/);
    assert.ok(!searchText(dom).includes('Alpha Hope Sermon'), 'the late answer to the first query was dropped');
    assert.match(searchText(dom), /for “speaks about harbors”/);
  });
});

test('a slow Find in notes answer for an earlier query cannot overwrite the newer one', async () => {
  await withLibrary(async f => {
    const { api, release, calls } = gatedApi(f, 'owner', /find-in-notes\?q=closes\+the\+sermon/);
    const dom = await mountApp(f, 'owner', { api, hash: notesHref(ids.sermon1, 'closes the sermon') });
    await until(() => calls.some(c => c.includes('find-in-notes')), 'the first question is in flight');
    dom.go(notesHref(ids.sermon1, 'nothing like this'));
    await until(() => /Found in 0 versions of 5/.test(textOf(dom.root)), 'newer results');
    release();
    await settle(); await settle();
    assert.equal(calls.filter(c => c.includes('find-in-notes')).length, 2, 'the late answer is dropped, not turned into another request');
    assert.match(textOf(dom.root), /Found in 0 versions of 5/);
    assert.equal(all(dom.root, e => e.tag === 'mark').length, 0);
  });
});

test('coming back to a search shows what the server holds now, not an old answer', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/search?q=lanterns&scope=everything' });
    await until(() => /Alpha Hope Sermon/.test(searchText(dom)), 'first answer');
    const searches = () => dom.calls.filter(c => c.includes('/search?')).length;
    assert.equal(searches(), 1);
    dom.go('#/library/covers');
    f.db.execute("UPDATE sermon_versions SET indexing_state='revoked' WHERE id=?", [vid(10)]); // its text stops being searchable
    dom.go('#/search?q=lanterns&scope=everything');
    await until(() => searches() === 2, 'searched again');
    await until(() => /Beta Light Sermon/.test(searchText(dom)), 'new answer');
    assert.ok(!searchText(dom).includes('Alpha Hope Sermon'), 'revoked text is not shown from a cache');
    // The same goes for the notes tab.
    dom.go(notesHref(ids.sermon1, 'lanterns'));
    await until(() => /Found in 0 versions of 5/.test(textOf(dom.root)), 'notes miss');
    dom.go(`#/sermons/${ids.sermon1}`);
    f.db.execute("UPDATE sermon_versions SET indexing_state='indexed' WHERE id=?", [vid(10)]);
    dom.go(notesHref(ids.sermon1, 'lanterns'));
    await until(() => /Found in 1 version of 5/.test(textOf(dom.root)), 'notes refetched');
  });
});

test('Find in notes run again with the same text asks the server again', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: notesHref(ids.sermon1, 'romans 8') });
    await until(() => /Found in 1 version of 5/.test(textOf(dom.root)), 'first run');
    const count = () => dom.calls.filter(c => c.includes('find-in-notes')).length;
    assert.equal(count(), 1);
    one(dom.root, e => e.getAttribute('id') === 'notes-title').parent.querySelector('form').dispatch('submit');
    await until(() => count() === 2, 'second request');
  });
});

test('search says when a stage hit the server cap', async () => {
  const stage = (key, count, limit) => ({ phase: 'ready', data: { limit, [key]: new Array(count).fill({}) } });
  assert.equal(truncated(stage('notesMatches', 50, 50), 'notesMatches'), true);
  assert.equal(truncated(stage('sermonMatches', 50, 50), 'sermonMatches'), true);
  assert.equal(truncated(stage('notesMatches', 49, 50), 'notesMatches'), false);
  assert.equal(truncated(stage('sermonMatches', 50, 50), 'notesMatches'), false, 'each stage is judged on its own list');
  assert.equal(truncated({ phase: 'ready', data: { sermonMatches: [] } }, 'sermonMatches'), false);
  assert.equal(truncated({ phase: 'loading' }, 'sermonMatches'), false);
  assert.equal(truncated(null, 'sermonMatches'), false);
  await withLibrary(async f => {
    const base = realApi(f, 'owner');
    const capped = { ...base, get: async path => {
      const data = await base.get(path);
      return path.includes('/search?') || path.includes('/search/quick?') ? { ...data, limit: 1 } : data;
    } };
    const hint = node => all(node, e => e.tag === 'p' && /^Showing the first 1\./.test(textOf(e))).length;
    const dom = await mountApp(f, 'owner', { api: capped, hash: '#/search?q=lanterns' });
    await until(() => searchDone(dom), 'results');
    const noteCap = all(dom.root, e => e.tag === 'p' && /^Showing the first 1\./.test(textOf(e)));
    assert.equal(noteCap.length, 1, 'notes stage hit the cap');
    assert.equal(sermonItems(dom.root).length, 0);
    const byTitle = await mountApp(f, 'owner', { api: capped, hash: '#/search?q=beta' });
    await until(() => searchDone(byTitle), 'results');
    const quickCap = all(byTitle.root, e => e.tag === 'p' && /^Showing the first 1\./.test(textOf(e)));
    assert.equal(quickCap.length, 1, 'sermons stage hit the cap');
    assert.equal(noteItems(byTitle.root).length, 0);
    const roomy = await mountApp(f, 'owner', { hash: '#/search?q=lanterns' });
    await until(() => searchDone(roomy), 'results');
    assert.ok(!/Showing the first/.test(textOf(roomy.root)));
  });
});

test('import review: selection never reaches rows that are filtered out or on another page', async () => {
  await withFixture(async f => {
    const dom = await openImport(f);
    const parsedRows = f.db.query("SELECT source_row FROM import_review_rows WHERE parse_outcome='parsed' ORDER BY source_row").map(r => Number(r.source_row));
    const pick = number => { const box = one(importRow(dom, number), e => e.tag === 'input'); box.checked = true; box.dispatch('change'); };
    pick(parsedRows[0]); pick(parsedRows[1]);
    assert.match(textOf(dom.root), /2 rows selected/);
    const filter = value => one(dom.root, e => e.getAttribute('data-import-filter') === value);
    filter('approved').dispatch('click');
    assert.equal(filter('approved').getAttribute('aria-pressed'), 'true');
    assert.equal(filter('all').getAttribute('aria-pressed'), 'false');
    assert.match(textOf(dom.root), /0 rows selected/, 'changing the filter clears the selection');
    assert.ok(byAction(dom.root, 'attest-selected')[0].hasAttribute('disabled'));
    filter('all').dispatch('click');
    assert.equal(rowStatus(f, parsedRows[0]), 'unreviewed');
    assert.ok(all(dom.root, e => e.tag === 'input' && e.getAttribute('data-row')).every(box => !box.checked), 'no box is ticked after the change');
  });
});

test('import review: attesting one row keeps the other selections, and a bulk approve that stops says how far it got', async () => {
  await withFixture(async f => {
    const dom = await openImport(f);
    const rows = f.db.query("SELECT source_row FROM import_review_rows WHERE parse_outcome='parsed' ORDER BY source_row").map(r => Number(r.source_row));
    const pick = number => { const box = one(importRow(dom, number), e => e.tag === 'input'); box.checked = true; box.dispatch('change'); };
    // Select two rows, then attest a third on its own: the two stay selected.
    pick(rows[0]); pick(rows[1]);
    byAction(importRow(dom, rows[2]), 'attest')[0].dispatch('click');
    one(openDialog(dom), e => e.tag === 'form').dispatch('submit');
    await until(() => rowStatus(f, rows[2]) === 'attested' && noDialog(dom), 'third attested');
    await until(() => /2 rows selected/.test(textOf(dom.root)), 'selection kept');
    // Attest the two, select all three, then make the middle one un-approvable behind the page's back.
    byAction(dom.root, 'attest-selected')[0].dispatch('click');
    one(openDialog(dom), e => e.tag === 'form').dispatch('submit');
    await until(() => rowStatus(f, rows[0]) === 'attested' && rowStatus(f, rows[1]) === 'attested' && noDialog(dom), 'all attested');
    // The page re-renders after the server answers and clears the selection: wait for that before selecting again.
    await until(() => /Permission confirmed: 3/.test(textOf(one(dom.root, e => e.getAttribute('data-count') === 'attested'))), 'the summary shows all three attested');
    for (const number of rows) pick(number);
    f.db.execute("UPDATE import_review_rows SET status='ignored' WHERE source_row=?", [rows[1]]);
    byAction(dom.root, 'approve-selected')[0].dispatch('click');
    await until(() => rowStatus(f, rows[0]) === 'approved', 'first approved');
    await until(() => /Approved 1 of 3\./.test(textOf(one(dom.root, e => e.hasClass('review-status')))), 'partial message');
    assert.match(textOf(one(dom.root, e => e.hasClass('review-status'))), /row changed while you were working/);
    assert.equal(rowStatus(f, rows[1]), 'ignored');
    assert.equal(rowStatus(f, rows[2]), 'attested', 'the loop stopped at the first failure');
    assert.match(textOf(dom.root), /2 rows selected/, 'the rows that were not approved stay selected');
  });
});

test('import review: the pager keeps keyboard focus on the button that was used', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/settings/import' });
    const header = 'Date Preached,Sermon Title,Category,Tags,Stories Shared,Location\nPlease insert rows below this row\n';
    const body = Array.from({ length: 120 }, (_, i) => `2024-01-${String(2 + (i % 20)).padStart(2, '0')},Sermon number ${i},,,,Hall`).join('\n');
    await settle();
    chooseFile(dom, e => e.getAttribute('id') === 'import-file', csvFile(header + body + '\n'));
    byAction(dom.root, 'stage')[0].dispatch('click');
    await until(() => byAction(dom.root, 'next').length === 1, 'pager');
    byAction(dom.root, 'next')[0].dispatch('click');
    assert.equal(dom.document.activeElement, byAction(dom.root, 'next')[0]);
    byAction(dom.root, 'next')[0].dispatch('click'); // last page: Next is now disabled
    assert.equal(dom.document.activeElement, byAction(dom.root, 'prev')[0], 'focus falls back to the enabled button');
  });
});

test('docs: an Admin sees the document states but cannot consent or revoke', async () => {
  await withDocs(async f => {
    f.db.execute("UPDATE sermon_versions SET indexing_state='awaiting_consent' WHERE id=?", [PDF_VERSION]);
    f.db.execute(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,indexing_state) VALUES (?,?,?,?,?,?)`, [vid(51), ids.w1, ids.sermon1, 'Live copy', 'pdf', 'indexed']);
    const admin = await mountApp(f, 'admin', { hash: sermonHash });
    const { modal: adminModal } = await openDocsFromSermon(admin);
    assert.equal(all(adminModal, e => e.hasClass('version-card')).length, 3);
    assert.equal(byAction(adminModal, 'consent').length + byAction(adminModal, 'revoke').length, 0);
    assert.match(textOf(versionCard(adminModal, 'Printed notes')), /Waiting for an Owner to decide/);
    const owner = await mountApp(f, 'owner', { hash: sermonHash });
    const { modal: ownerModal } = await openDocsFromSermon(owner);
    assert.equal(all(ownerModal, e => e.hasClass('version-card')).length, 3);
    assert.equal(byAction(ownerModal, 'consent').length, 1);
    assert.equal(byAction(ownerModal, 'revoke').length, 2);
  });
});

test('the invitation code is not kept once the People section is left, and a reload never lists a token', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/settings/people' });
    await until(() => byAction(dom.root, 'invite').length === 1, 'ready');
    byAction(dom.root, 'invite')[0].dispatch('click');
    const dialog = openDialog(dom);
    one(dialog, e => e.getAttribute('name') === 'email').value = 'outsider@example.test';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => all(dom.root, e => e.hasAttribute('data-invite-link')).length === 1, 'link shown');
    const token = one(dom.root, e => e.getAttribute('data-invite-value') === 'copy-code').value;
    dom.go('#/settings/workspace');
    await settle();
    assert.equal(all(dom.document.body, e => e.getAttribute('value') === token || e.value === token).length, 0, 'no element still holds it');
    assert.ok(!textOf(dom.document.body).includes(token));
    dom.go('#/settings/people');
    await until(() => all(dom.root, e => e.hasAttribute('data-invite-email')).length === 1, 'the pending row is listed again');
    assert.equal(all(dom.root, e => e.hasAttribute('data-invite-link')).length, 0, 'the list never returns a token, so no link comes back');
    assert.ok(!textOf(dom.document.body).includes(token));
  });
});

test('someone who already has a workspace can join another with a code from Workspace settings', async () => {
  await withFixture(async f => {
    const invite = await f.call('POST', f.w('/invitations'), 'owner', { email: 'owner2@example.test', role: 'viewer' });
    const dom = await mountApp(f, 'owner2', { hash: '#/settings/workspace' });
    await settle();
    assert.equal(dom.app.state.workspaces.length, 1);
    const form = one(dom.root, e => e.hasClass('join-form'));
    one(form, e => e.getAttribute('name') === 'token').value = 'wrong';
    form.dispatch('submit');
    await until(() => !one(form, e => e.hasClass('form-error')).hasAttribute('hidden'), 'bad code refused');
    assert.equal(dom.app.state.workspaces.length, 1);
    one(form, e => e.getAttribute('name') === 'token').value = invite.json.token;
    form.dispatch('submit');
    await until(() => dom.app.state.workspaces.length === 2, 'joined');
    await until(() => buttons(dom.root, 'Open Private Alpha').length === 1, 'the new workspace is offered');
    assert.match(textOf(dom.toast), /joined the workspace/);
    assert.deepEqual(f.db.query('SELECT role FROM workspace_memberships WHERE account_id=? AND workspace_id=?', [ids.owner2, ids.w1]).map(r => r.role), ['viewer']);
  });
});

test('text typed in the search box survives a result arriving and nav updates current page', async () => {
  await withLibrary(async f => {
    const { api, release } = gatedApi(f, 'owner', /search\?q=lanterns/);
    const dom = await mountApp(f, 'owner', { api, hash: '#/search?q=lanterns&scope=everything' });
    const box = one(dom.root, e => e.getAttribute('id') === 'search-q');
    box.value = 'half a thought';
    box.focus();
    release(); // the search results region updates when its answer lands
    await until(() => searchDone(dom), 'results');
    assert.equal(one(dom.root, e => e.getAttribute('id') === 'search-q').value, 'half a thought');
    assert.equal(dom.document.activeElement.getAttribute('id'), 'search-q', 'search box keeps focus');
    // Going to another page refreshes the nav current-page marker.
    dom.go('#/all-sermons');
    assert.equal(textOf(one(dom.header, e => e.tag === 'a' && e.getAttribute('aria-current') === 'page')), 'All Sermons');
  });
});

// ---------------------------------------------------------------- browser QA regressions (docs/qa/issue-2-browser-a11y.md)

test('QA6/QA7: search results are spoken through the page live region and the search box keeps focus', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/search?q=lanterns&scope=everything' });
    await until(() => searchDone(dom), 'first run');
    assert.match(textOf(dom.announcer), /^\d+ sermons? in \d+ locations? and \d+ with no location for “lanterns”/, 'the count reaches the persistent #announcer');
    assert.equal(all(dom.root, e => e.getAttribute('role') === 'status').length, 0, 'no live region is created and destroyed with the results');
    // Search again from the keyboard: the form re-renders, and focus must stay in the search box.
    const box = one(dom.root, e => e.getAttribute('id') === 'search-q');
    box.focus();
    one(dom.root, e => e.tag === 'form').dispatch('submit');
    await until(() => dom.calls.filter(c => c.includes('/search?')).length === 2, 'second request');
    await until(() => searchDone(dom), 'second result');
    const active = dom.document.activeElement;
    assert.ok(active.isConnected, 'focus is not left on the removed search box');
    assert.equal(active.getAttribute('id'), 'search-q');
    // Choosing another chip is announced too: the search starts, then the new scope's count.
    one(dom.root, e => e.getAttribute('data-scope') === 'note_text').dispatch('click');
    await until(() => /^2 sermons in 1 location and 1 with no location for “lanterns”/.test(textOf(dom.announcer)) && dom.calls.some(c => /scope=note_text/.test(c)), 'the scope change is announced');
    dom.go('#/search?q=lanterns&scope=places');
    await until(() => /^0 results for “lanterns”/.test(textOf(dom.announcer)), 'a scope with nothing found is announced');
  });
});

test('QA6: Find in notes announces how many versions matched, and the loading state', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/sermons/' + ids.sermon1 + '?tab=notes&q=John%203:16' });
    await until(() => /Found in \d+ versions? of \d+/.test(textOf(dom.announcer)), 'count announced');
    assert.equal(all(dom.root, e => e.getAttribute('role') === 'status').length, 0);
    assert.match(textOf(one(dom.root, e => e.hasClass('result-count'))), /^Found in 1 version of/);
  });
});

// ================================================================= two-stage search (quick sermons, deep notes)

const itemTitles = group => groupItems(group).map(item => textOf(one(item, e => e.hasClass('result-title'))));
/** Record every message the page speaks through the live region. */
function recordAnnouncements(dom) {
  const spoken = [];
  const original = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'textContent');
  Object.defineProperty(dom.announcer, 'textContent', {
    configurable: true,
    get() { return original.get.call(this); },
    set(value) { spoken.push(String(value).replace(/\u00a0/g, '')); original.set.call(this, value); }
  });
  return spoken;
}

test('two-stage search: sermons render when the quick request lands, notes follow when the deep one does', async () => {
  await withLibrary(async f => {
    const { api, release, calls } = gatedApi(f, 'viewer', /\/search\?q=John/);
    const dom = await mountApp(f, 'viewer', { api, hash: '#/search' });
    const spoken = recordAnnouncements(dom);
    dom.go('#/search?q=John%203:16&scope=everything');
    // Both requests go out together.
    assert.ok(calls.some(c => c.includes('/search/quick?')), 'quick request sent');
    assert.ok(calls.some(c => /\/search\?q=/.test(c)), 'deep request sent');
    await until(() => sermonItems(dom.root).length === 2, 'metadata results in the DOM while the deep request is pending');
    assert.equal(noteItems(dom.root).length, 0);
    const busy = all(dom.root, e => e.getAttribute('aria-busy') === 'true');
    assert.equal(busy.length, 1, 'one muted hint for pending notes stage');
    assert.match(textOf(busy[0]), /^Searching notes…$/);
    assert.ok(busy[0].hasClass('muted'));
    assert.deepEqual(sermonItems(dom.root).map(item => textOf(one(item, e => e.hasClass('result-title')))).sort(), ['Alpha Hope Sermon', 'Beta Light Sermon']);
    assert.equal(textOf(one(dom.root, e => e.hasClass('result-count'))), '2 sermons in 1 location and 1 with no location so far for Bible reference John 3:16');
    dom.app.render(); dom.app.render(); // re-rendering while waiting speaks nothing more
    release();
    await until(() => searchDone(dom), 'notes landed');
    assert.equal(noteItems(dom.root).length, 1);
    assert.equal(sermonItems(dom.root).length, 2, 'the sermons stay');
    assert.equal(textOf(one(dom.root, e => e.hasClass('result-count'))), '2 sermons in 1 location and 1 with no location for Bible reference John 3:16', 'the count updates when the deep pass lands');
    dom.app.render(); dom.app.render();
    assert.deepEqual(spoken, ['Searching…', '2 sermons in 1 location and 1 with no location so far for Bible reference John 3:16', '2 sermons in 1 location and 1 with no location for Bible reference John 3:16'],
      'the live region speaks once per stage');
    const firstHref = one(sermonItems(dom.root)[0], e => e.hasClass('result-title')).getAttribute('href');
    assert.match(firstHref, /from=search/);
  });
});

test('two-stage search: the quick group can also arrive after the deep one', async () => {
  await withLibrary(async f => {
    const { api, release } = gatedApi(f, 'owner', /\/search\/quick\?q=lanterns/);
    const dom = await mountApp(f, 'owner', { api, hash: '#/search?q=lanterns&scope=everything' });
    await until(() => noteItems(dom.root).length === 2, 'notes rendered first');
    const busy = all(dom.root, e => e.getAttribute('aria-busy') === 'true');
    assert.equal(busy.length, 1);
    assert.match(textOf(busy[0]), /Searching locations and sermons…/);
    release();
    await until(() => searchDone(dom), 'sermons landed');
    assert.equal(sermonItems(dom.root).length, 0);
    assert.equal(noteItems(dom.root).length, 2);
  });
});

test('two-stage search: a later search drops an earlier search\'s late quick or deep response', async () => {
  await withLibrary(async f => {
    // Hold both stages of the first query. A different query runs to completion, then the first one lands.
    const { api, release } = gatedApi(f, 'owner', /\/search(\/quick)?\?q=Alpha&/);
    const dom = await mountApp(f, 'owner', { api, hash: '#/search' });
    const spoken = recordAnnouncements(dom);
    dom.go('#/search?q=Alpha&scope=everything');
    dom.go('#/search?q=Beta&scope=everything');
    await until(() => searchDone(dom), 'newer search done');
    const snapshot = textOf(one(dom.root, e => e.getAttribute('id') === 'search-results'));
    assert.match(snapshot, /Beta Light Sermon/);
    assert.ok(!snapshot.includes('Alpha Hope Sermon'));
    const spokenBefore = [...spoken], announcerBefore = textOf(dom.announcer);
    release();
    await settle(); await settle();
    assert.equal(textOf(one(dom.root, e => e.getAttribute('id') === 'search-results')), snapshot, 'late responses changed nothing');
    assert.deepEqual(spoken, spokenBefore, 'and spoke nothing');
    assert.equal(textOf(dom.announcer), announcerBefore);
    assert.equal(one(dom.root, e => e.getAttribute('id') === 'search-q').value, 'Beta');
    assert.ok(!spoken.some(message => message.includes('“Alpha”')), 'nothing was announced for the dropped search');
    assert.ok(spoken.at(-1).includes('“Beta”'));
  });
});

test('two-stage search: a late response is dropped when the same query is searched again', async () => {
  await withLibrary(async f => {
    const base = realApi(f, 'owner');
    const held = [];
    const slow = { ...base, get: async path => {
      const data = await base.get(path);
      if (!path.includes('/search?q=lanterns')) return data;
      if (held.length === 0) { await new Promise(resolve => held.push(resolve)); return { ...data, notesMatches: [{ ...data.notesMatches[0], sermon_title: 'STALE TITLE' }] }; }
      return data;
    } };
    const dom = await mountApp(f, 'owner', { api: slow, hash: '#/search?q=lanterns&scope=everything' });
    await until(() => held.length === 1 && sermonItems(dom.root).length === 0 && all(dom.root, e => e.getAttribute('aria-busy') === 'true').length === 1, 'first deep request held');
    one(dom.root, e => e.tag === 'form').dispatch('submit'); // same address: runs both stages again
    await until(() => searchDone(dom), 'second run done');
    held[0]();
    await settle(); await settle();
    assert.ok(!textOf(dom.root).includes('STALE TITLE'), 'the first run never overwrites the second');
  });
});

test('two-stage search: each stage fails on its own and retries on its own', async () => {
  await withLibrary(async f => {
    const base = realApi(f, 'owner');
    const fail = { quick: false, deep: false };
    const seen = [];
    const flaky = { ...base, get: async path => {
      seen.push(path);
      if (fail.deep && /\/search\?q=/.test(path)) throw new ApiError(503, 'temporarily_unavailable');
      if (fail.quick && path.includes('/search/quick?')) throw new ApiError(503, 'temporarily_unavailable');
      return base.get(path);
    } };
    const stageCalls = () => ({ quick: seen.filter(p => p.includes('/search/quick?')).length, deep: seen.filter(p => /\/search\?q=/.test(p)).length });

    // Deep fails: the metadata results stay, the page shows the notes error and Try again.
    fail.deep = true;
    const dom = await mountApp(f, 'owner', { api: flaky, hash: '#/search?q=John%203:16&scope=everything' });
    await until(() => all(dom.root, e => e.hasClass('inline-error')).length === 1 && searchDone(dom), 'deep error shown');
    assert.equal(sermonItems(dom.root).length, 2, 'metadata results are kept');
    const deepErr = one(dom.root, e => e.hasClass('inline-error'));
    assert.equal(deepErr.getAttribute('role'), 'alert');
    assert.equal(textOf(one(dom.root, e => e.hasClass('result-count'))), '2 sermons in 1 location and 1 with no location for Bible reference John 3:16', 'the count is what is shown');
    fail.deep = false;
    const before = stageCalls();
    buttons(deepErr, 'Try again')[0].dispatch('click');
    await until(() => noteItems(dom.root).length === 1, 'deep retry landed');
    assert.deepEqual(stageCalls(), { quick: before.quick, deep: before.deep + 1 }, 'only the deep request ran again');
    assert.equal(all(dom.root, e => e.hasClass('inline-error')).length, 0);
    assert.equal(sermonItems(dom.root).length, 2);

    // Quick fails: the notes stay, the page shows the quick error and Try again.
    fail.quick = true;
    dom.go('#/search?q=John%203:16&scope=everything&archived=1');
    await until(() => all(dom.root, e => e.hasClass('inline-error')).length === 1 && searchDone(dom), 'quick error shown');
    assert.equal(noteItems(dom.root).length, 1, 'note results are kept');
    const quickErr = one(dom.root, e => e.hasClass('inline-error'));
    fail.quick = false;
    const mid = stageCalls();
    buttons(quickErr, 'Try again')[0].dispatch('click');
    await until(() => sermonItems(dom.root).length === 2, 'quick retry landed');
    assert.deepEqual(stageCalls(), { quick: mid.quick + 1, deep: mid.deep }, 'only the quick request ran again');
    assert.equal(all(dom.root, e => e.hasClass('inline-error')).length, 0);
  });
});

test('two-stage search: Note text, Sermons and Places each send one request, only Everything adds the quick pass', async () => {
  await withLibrary(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/search?q=lanterns&scope=note_text' });
    await until(() => searchDone(dom), 'notes only');
    assert.equal(noteItems(dom.root).length, 2);
    assert.equal(sermonItems(dom.root).length, 0);
    assert.deepEqual(all(dom.root, e => e.hasClass('result-group')).map(e => e.getAttribute('data-search-location')), [ids.place1, 'none']);
    assert.equal(dom.calls.filter(c => c.includes('/search/quick?')).length, 0);
    assert.equal(all(dom.root, e => e.getAttribute('aria-busy') === 'true').length, 0, 'nothing is waiting for a quick pass that was never asked for');
    dom.go('#/search?q=John%203:16&scope=sermons');
    await until(() => searchDone(dom) && sermonItems(dom.root).length === 2, 'sermons with a reference');
    assert.equal(noteItems(dom.root).length, 0, 'Sermons never shows notes hits');
    assert.equal(dom.calls.filter(c => c.includes('/search/quick?')).length, 0);
    dom.go('#/search?q=John%203:16&scope=everything');
    await until(() => searchDone(dom) && sermonItems(dom.root).length === 2 && noteItems(dom.root).length === 1, 'everything');
    assert.equal(dom.calls.filter(c => c.includes('/search/quick?')).length, 1);
  });
});

test('search lists every location and date of a sermon, newest first, under each location group', async () => {
  await withLibrary(async f => {
    const annex = 'e0000000-0000-4000-8000-0000000000a9';
    f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [annex, ids.w1, 'Annex Hall']);
    const event = (n, place, day) => f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
      ['f0000000-0000-4000-8000-0000000000d' + n, ids.w1, ids.sermon1, ids.version1, place, day, 'exact']);
    event(1, ids.place1, '2025-06-01');
    event(2, annex, '2024-02-02');
    const dom = await mountApp(f, 'viewer', { hash: '#/search?q=John+3%3A16&scope=everything' });
    await until(() => searchDone(dom), 'results');
    const harbor = locationGroup(dom.root, ids.place1);
    const annexGroup = locationGroup(dom.root, annex);
    for (const group of [harbor, annexGroup]) {
      assert.ok(sermonItems(group).some(item => /Alpha Hope Sermon/.test(textOf(item))), 'the sermon is listed under each location it was preached at');
    }
    const list = one(sermonItems(harbor).find(item => /Alpha Hope Sermon/.test(textOf(item))), e => e.hasClass('occurrence-list'));
    const text = textOf(list);
    assert.match(text, /Harbor Chapel/);
    assert.match(text, /Annex Hall/, 'every location the sermon was preached at is listed');
    assert.ok(/Jun(e)?\u00a01,\u00a02025/.test(text) && /Mar(ch)?\u00a09,\u00a02025/.test(text) && /Feb(ruary)?\u00a02,\u00a02024/.test(text), 'every date is listed, each on one line');
    assert.ok(text.search(/Jun(e)?\u00a01,\u00a02025/) < text.search(/Mar(ch)?\u00a09,\u00a02025/), 'newest first within a location');
  });
});
