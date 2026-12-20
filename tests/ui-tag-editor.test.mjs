// T4: the Tags section of the sermon detail. The app runs under the small fake DOM against the real API handler and in-memory
// D1, so what the page shows is what GET /sermons/:id/tags and the tag writes answer. Owner, Admin and Editor can accept, hide,
// add and remove tags and every change shows at once with no reload; a Viewer sees the tags and no control.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';
import { DatabaseMock } from './helpers/d1.mjs';
import { PREVIEW_FULL_TAGS, seedPreviewData } from '../scripts/theme-preview-data.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => `${root}public/assets/js/${path}`;
const { createApp } = await import(J('app.js'));
const { ApiError, createApi } = await import(J('api.js'));
const { cleanTagName, tagErrorText } = await import(J('tags-model.js'));

const LIMIT_TEXT = 'A sermon can have up to 20 tags. Remove one to add another.';
const A = ids.sermon1;
const B = '77000000-0000-4000-8000-000000000002';
const uuid = (kind, n) => `${kind}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = n => uuid('a9', n);

/** The real Worker handler as `actor`; every request is recorded as "METHOD path". `fail` can refuse a request first. */
function realApi(f, actor, calls = [], fail = () => null, hold = null) {
  const fetchImpl = async (path, init, depth = 0) => {
    calls.push(init.method + ' ' + path);
    const refused = fail(init.method, path);
    if (refused instanceof Response) return refused; // a server answer (a 409, say), not a lost connection
    if (refused) throw refused;
    if (hold) await hold(init.method, path); // a write that is still in flight until the test lets it go
    const response = await handleRequest(new Request(origin + path, {
      method: init.method,
      headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) },
      body: init.body
    }), f.env);
    // Like a browser, follow the merged-sermon 307 to the survivor's path.
    const location = response.headers.get('location');
    return response.status === 307 && location && depth < 5 ? fetchImpl(location, init, depth + 1) : response;
  };
  return createApi({ fetchImpl });
}

async function mountApp(f, actor, { hash = `#/sermons/${A}`, layout = 'original', calls = [], fail, hold } = {}) {
  const api = realApi(f, actor, calls, fail, hold);
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  document.documentElement.setAttribute('data-layout', layout);
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), toast: document.make('div'), announcer: document.make('div'), pushed: [], calls };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: dom.toast,
    getHash: () => current,
    setHash: next => { dom.pushed.push(next); current = next; app.render(); },
    replaceHash: next => { current = next; app.render(); }, redirect: next => { current = next; app.render(); },
    today: () => '2026-11-13', navigate() {}, initialLayout: layout
  });
  dom.go = next => { current = next; app.render(); };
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
/** The title is a stop word, so only the description suggests anything: Compassion and Mercy. */
const setText = f => f.db.execute('UPDATE sermons SET title = ?, description = ? WHERE id = ?', ['Sermon', 'Compassion for neighbors. Compassion and mercy. Mercy matters.', A]);

/** Alpha Hope (the fixture's sermon) has the tags grace (typed) and trust (accepted), the hidden "secret", and a description that suggests Compassion and Mercy. */
function seed(f, { active = ['grace', 'trust'] } = {}) {
  setText(f);
  const names = [...active, 'secret'];
  names.forEach((name, i) => f.db.execute('INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,?,?)', [T(i + 1), ids.w1, name, name]));
  active.forEach((name, i) => f.db.execute('INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,?,?)',
    [ids.w1, A, T(i + 1), i === 1 ? 'accepted' : 'manual', i]));
  f.db.execute("INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,'hidden',9)", [ids.w1, A, T(active.length + 1)]);
  f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(active), A]);
}
const rowStates = f => Object.fromEntries(f.db.query('SELECT t.name, st.status FROM sermon_tags st JOIN tags t ON t.id = st.tag_id WHERE st.sermon_id = ?', [A]).map(r => [r.name, r.status]));
const serverTags = async (f, actor = 'owner') => (await f.call('GET', f.w(`/sermons/${A}/tags`), actor)).json;

// ---------------------------------------------------------------- reading the page
const section = dom => one(dom.root, e => e.hasAttribute('data-tag-editor'), 'the Tags section');
const pills = dom => all(section(dom), e => e.hasClass('tag-pill') && e.hasAttribute('data-tag-name')).map(e => e.getAttribute('data-tag-name'));
const suggestions = dom => all(section(dom), e => e.hasAttribute('data-suggestion')).map(e => e.getAttribute('data-suggestion'));
const announced = dom => textOf(dom.announcer).replace(/\u00a0/g, '').trim();
const byAttr = (node, attr, value) => one(node, e => e.getAttribute(attr) === value, `missing [${attr}=${value}]`);
const acceptButton = (dom, name) => one(byAttr(section(dom), 'data-suggestion', name), e => e.getAttribute('data-action') === 'accept-tag');
const hideButton = (dom, name) => one(byAttr(section(dom), 'data-suggestion', name), e => e.getAttribute('data-action') === 'hide-tag');
const removeButton = (dom, name) => one(byAttr(section(dom), 'data-tag-name', name), e => e.getAttribute('data-action') === 'remove-tag');
const input = dom => one(section(dom), e => e.getAttribute('id') === 'tag-add-input');
/** The links inside the Tags section: each tag's name, pointing at All Sermons filtered on it. */
const tagLinks = dom => all(section(dom), e => e.tag === 'a');
const form = dom => one(section(dom), e => e.hasAttribute('data-tag-form'));
const errorBox = dom => one(section(dom), e => e.hasAttribute('data-tag-error'));
const shownError = dom => { const box = errorBox(dom); return box.hasAttribute('hidden') ? '' : textOf(box).trim(); };
/** The "N of 20 tags" line, or null while the limit is not near. */
const count = dom => { const el = all(section(dom), e => e.hasAttribute('data-tag-count'))[0]; return el ? textOf(el).trim() : null; };
const focusKey = dom => dom.document.activeElement.getAttribute?.('data-focus-key');
/** The tags in the page header (the chips under the title), in either layout. */
const headerTags = dom => all(dom.root, e => (e.hasClass('chip-tag') || (e.hasClass('chip') && !e.hasClass('chip-ref')))).map(e => textOf(e).trim());
const ready = dom => until(() => all(dom.root, e => e.hasAttribute('data-tag-form')).length === 1, 'the tag editor to load');
const settled = dom => until(() => section(dom).getAttribute('aria-busy') !== 'true' && !all(dom.root, e => e.hasAttribute('data-tags-loading')).length, 'the write to finish');
const type = (dom, text) => { const box = input(dom); box.value = text; box.dispatch('input'); };
const submit = dom => form(dom).dispatch('submit');
const writes = dom => dom.calls.filter(call => !call.startsWith('GET '));
const sermonReads = dom => dom.calls.filter(call => call === `GET /api/workspaces/${ids.w1}/sermons/${A}`);

// ---------------------------------------------------------------- who sees what
for (const layout of ['original', 'a']) {
  test(`the editor lists the tags and the suggestions, not the hidden one (layout ${layout})`, () => withFixture(async f => {
    seed(f);
    const dom = await mountApp(f, 'owner', { layout });
    await ready(dom);
    assert.deepEqual(pills(dom), ['grace', 'trust']);
    assert.deepEqual(headerTags(dom), ['grace', 'trust'], 'the header chips are the same tags');
    assert.equal(count(dom), null, 'the count line is not shown far from the limit');
    assert.deepEqual(suggestions(dom).sort(), ['Compassion', 'John', 'Mercy']);
    assert.ok(!suggestions(dom).includes('secret') && !pills(dom).includes('secret'), 'a hidden tag is neither offered nor listed');
    assert.equal(section(dom).getAttribute('data-tag-editor'), 'edit');
    assert.match(textOf(one(section(dom), e => e.getAttribute('id') === 'tags-title')), /Tags \(2\)/);
    // Every control is labelled for a screen reader, with the tag in its name.
    assert.equal(removeButton(dom, 'grace').getAttribute('aria-label'), 'Remove tag grace');
    assert.equal(acceptButton(dom, 'Mercy').getAttribute('aria-label'), 'Add suggested tag Mercy');
    assert.equal(hideButton(dom, 'Mercy').getAttribute('aria-label'), 'Hide suggested tag Mercy');
    // Hiding a suggestion reads as a word, so it is never mistaken for the × that removes a tag.
    assert.equal(textOf(hideButton(dom, 'Mercy')), 'Hide');
    assert.equal(textOf(removeButton(dom, 'grace')), '', 'Remove is an icon with a label');
    assert.ok(all(section(dom), e => e.tag === 'ul').every(e => e.getAttribute('role') === 'list'), 'lists keep their semantics');
    const label = one(section(dom), e => e.tag === 'label' && e.getAttribute('for') === 'tag-add-input');
    assert.equal(textOf(label), 'Add a tag');
    assert.equal(label.hasClass('sr-only'), false, 'the label is visible, not only a placeholder');
    assert.equal(input(dom).getAttribute('aria-describedby'), 'tag-error');
    assert.equal(errorBox(dom).getAttribute('role'), 'alert');
    assert.equal(shownError(dom), '', 'no message until something goes wrong');
  }));
}

for (const layout of ['original', 'a']) {
  test(`each tag in the Tags section links to All Sermons filtered on it, and the link opens that list (layout ${layout})`, () => withFixture(async f => {
    seed(f, { active: ['grace', 'Hope in God & more'] });
    const calls = [];
    const dom = await mountApp(f, 'owner', { layout, calls });
    await ready(dom);
    const links = tagLinks(dom);
    assert.deepEqual(links.map(a => textOf(a)), ['grace', 'Hope in God & more']);
    assert.deepEqual(links.map(a => a.getAttribute('href')), ['#/all-sermons?tag=grace', '#/all-sermons?tag=Hope%20in%20God%20%26%20more']);
    assert.ok(links.every(a => a.getAttribute('data-tag-link') && !a.getAttribute('href').includes('/sermons/')), 'the link filters the list, it does not reopen the sermon');
    assert.equal(removeButton(dom, 'grace').tag, 'button', 'Remove stays a separate button, not part of the link');
    // Following the link shows All Sermons with the tag as an active chip and sends it to the list endpoint.
    dom.go(links[1].getAttribute('href'));
    await until(() => all(dom.root, e => e.getAttribute('data-active-tag') === 'Hope in God & more').length === 1, 'the active tag chip on All Sermons');
    assert.ok(calls.some(call => /^GET \/api\/workspaces\/[^/]+\/all-sermons\?.*tag=Hope(%20|\+)in(%20|\+)God(%20|\+)%26(%20|\+)more/.test(call)), 'the tag reaches the list endpoint');
    await until(() => all(dom.root, e => e.getAttribute('id') === 'all-sermons-summary' && !textOf(e).includes('Loading')).length === 1, 'the list request settles before removing the fake DOM');
  }));
}

test('a tag added in the editor links to All Sermons at once, and an archived sermon turns Include archived on', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  type(dom, 'Perseverance');
  submit(dom);
  await until(() => pills(dom).includes('Perseverance'), 'the new tag');
  assert.deepEqual(tagLinks(dom).map(a => a.getAttribute('href')), ['#/all-sermons?tag=grace', '#/all-sermons?tag=trust', '#/all-sermons?tag=Perseverance']);
  assert.ok(tagLinks(dom).every(a => !a.getAttribute('href').includes('archived')), 'a live sermon does not touch Include archived');
}));

test('a tag link on an archived sermon turns Include archived on, so the sermon is in the list it opens', () => withFixture(async f => {
  seed(f);
  f.db.execute("UPDATE sermons SET archived_at = '2026-11-01T00:00:00.000Z' WHERE id = ?", [A]);
  const dom = await mountApp(f, 'viewer');
  await settle();
  const hrefs = tagLinks(dom).map(a => a.getAttribute('href'));
  assert.equal(hrefs.length, 2);
  assert.ok(hrefs.every(href => /^#\/all-sermons\?.*tag=/.test(href) && /archived/.test(href)), hrefs.join(' '));
}));

for (const actor of ['owner', 'admin', 'editor']) {
  test(`${actor} gets the editor and can add a tag`, () => withFixture(async f => {
    seed(f);
    const dom = await mountApp(f, actor);
    await ready(dom);
    type(dom, 'Perseverance');
    submit(dom);
    await until(() => pills(dom).includes('Perseverance'), 'the new tag');
    assert.deepEqual((await serverTags(f)).tags.map(t => t.name), ['grace', 'trust', 'Perseverance']);
  }));
}

test('a Viewer sees the tags and no write control, never reads suggestions, and cannot be sent to the editor', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'viewer');
  await settle();
  const box = section(dom);
  assert.equal(box.getAttribute('data-tag-editor'), 'view');
  assert.deepEqual(pills(dom), ['grace', 'trust']);
  assert.deepEqual(all(box, e => ['button', 'input', 'form'].includes(e.tag)), [], 'no write control of any kind inside the section');
  assert.deepEqual(tagLinks(dom).map(a => a.getAttribute('href')), ['#/all-sermons?tag=grace', '#/all-sermons?tag=trust'], 'the only links are the read-only tag links');
  assert.equal(all(dom.root, e => e.hasAttribute('data-suggestion') || e.hasAttribute('data-tag-form')).length, 0);
  assert.equal(dom.calls.some(call => call.includes('/tags')), false, 'the Viewer page does not even read the tag list');
  assert.deepEqual(headerTags(dom), ['grace', 'trust']);
  // The suggestions exist on the server for a Viewer to read, and the page still does not show them.
  assert.ok((await serverTags(f, 'viewer')).suggested.length > 0);
  assert.doesNotMatch(textOf(box), /Compassion|Mercy|Suggested/);
}));

test('a Viewer with no tags is told so, and an editor with none sees the empty line and the box', () => withFixture(async f => {
  setText(f);
  const viewer = await mountApp(f, 'viewer');
  await settle();
  assert.equal(textOf(one(section(viewer), e => e.hasAttribute('data-tags-empty'))), 'No tags yet.');
  const owner = await mountApp(f, 'owner');
  await ready(owner);
  assert.equal(textOf(one(section(owner), e => e.hasAttribute('data-tags-empty'))), 'No tags yet.');
  assert.equal(count(owner), null);
}));

test('the Find in notes tab neither shows the editor nor reads the tags', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner', { hash: `#/sermons/${A}?tab=notes` });
  await settle();
  assert.equal(all(dom.root, e => e.hasAttribute('data-tag-editor')).length, 0);
  assert.equal(dom.calls.some(call => call.includes('/tags')), false);
}));

// ---------------------------------------------------------------- accept, hide, add, remove
test('accepting a suggestion adds the tag at once: the list, the header, the count and the server, with no reload', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const reads = sermonReads(dom).length;
  acceptButton(dom, 'Compassion').dispatch('click');
  await until(() => pills(dom).includes('Compassion'), 'Compassion among the tags');
  await settled(dom);
  assert.deepEqual(pills(dom), ['grace', 'trust', 'Compassion']);
  assert.deepEqual(headerTags(dom), ['grace', 'trust', 'Compassion']);
  assert.equal(count(dom), null, 'the count line is not shown far from the limit');
  assert.match(textOf(one(section(dom), e => e.getAttribute('id') === 'tags-title')), /Tags \(3\)/);
  assert.deepEqual(suggestions(dom), ['John', 'Mercy'], 'the accepted word is no longer offered');
  assert.deepEqual(dom.pushed, [], 'the address did not change');
  assert.equal(sermonReads(dom).length, reads, 'the sermon was not loaded again: only the tag list was read');
  assert.ok(writes(dom).some(call => call === `POST /api/workspaces/${ids.w1}/sermons/${A}/tag-suggestions/accept`), 'a suggestion without a tag id is accepted by name');
  assert.equal(rowStates(f).Compassion, 'accepted');
  assert.equal(f.db.query('SELECT tags_json FROM sermons WHERE id = ?', [A])[0].tags_json, JSON.stringify(['grace', 'trust', 'Compassion']));
  // Focus moved to the next suggestion, so keyboard use can go on, and the change was announced.
  assert.equal(focusKey(dom), 'suggest-accept-0');
  assert.equal(announced(dom), 'Added tag Compassion.', 'the change is announced');
}));

test('a suggestion that already has a tag id is accepted and hidden by id', () => withFixture(async f => {
  seed(f);
  await f.call('POST', f.w(`/sermons/${A}/tag-suggestions`), 'owner', {}); // stores the suggestions, so each has a tag id
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const stored = Object.fromEntries((await serverTags(f)).suggested.map(s => [s.name, s.id]));
  assert.ok(stored.Compassion && stored.Mercy);
  acceptButton(dom, 'Mercy').dispatch('click');
  await until(() => pills(dom).includes('Mercy'), 'Mercy accepted');
  await settled(dom);
  hideButton(dom, 'Compassion').dispatch('click');
  await until(() => !suggestions(dom).includes('Compassion'), 'Compassion hidden');
  await settled(dom);
  assert.ok(writes(dom).includes(`POST /api/workspaces/${ids.w1}/sermons/${A}/tags/${stored.Mercy}/accept`));
  assert.ok(writes(dom).includes(`POST /api/workspaces/${ids.w1}/sermons/${A}/tags/${stored.Compassion}/hide`));
  assert.deepEqual([rowStates(f).Mercy, rowStates(f).Compassion], ['accepted', 'hidden']);
}));

test('hiding a suggestion removes it, adds no tag, and it stays gone after a reload of the page', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const reads = sermonReads(dom).length;
  hideButton(dom, 'Mercy').dispatch('click');
  await until(() => !suggestions(dom).includes('Mercy'), 'Mercy hidden');
  await settled(dom);
  assert.equal(sermonReads(dom).length, reads, 'hide does not reload the sermon');
  assert.deepEqual(pills(dom), ['grace', 'trust']);
  assert.deepEqual(headerTags(dom), ['grace', 'trust']);
  assert.deepEqual(suggestions(dom), ['Compassion', 'John']);
  assert.ok(writes(dom).some(call => call.endsWith('/tag-suggestions/hide')), 'hidden by name');
  assert.equal(rowStates(f).Mercy, 'hidden');
  assert.equal(focusKey(dom), 'suggest-accept-1', 'focus lands on the accept button of the neighbour, now John');
  assert.equal(announced(dom), 'Hid suggested tag Mercy.');
  const again = await mountApp(f, 'owner');
  await ready(again);
  assert.deepEqual(suggestions(again), ['Compassion', 'John'], 'a hidden suggestion is not offered again for this sermon');
}));

test('typing a tag and pressing Add (or Enter) adds it, clears the box and keeps focus there', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const reads = sermonReads(dom).length;
  type(dom, '  Prayer   Walks ');
  submit(dom);
  await until(() => pills(dom).includes('Prayer Walks'), 'the typed tag, with its spaces collapsed');
  await settled(dom);
  assert.equal(sermonReads(dom).length, reads, 'add does not reload the sermon');
  assert.deepEqual(headerTags(dom), ['grace', 'trust', 'Prayer Walks']);
  assert.equal(input(dom).value, '', 'the box is empty again');
  assert.equal(focusKey(dom), 'tag-add-input');
  assert.equal(rowStates(f)['Prayer Walks'], 'manual');
  assert.equal(announced(dom), 'Added tag Prayer Walks.');
  assert.equal(count(dom), null, 'the count line is not shown far from the limit');
  // The add button is a submit button of the same form.
  assert.equal(one(form(dom), e => e.getAttribute('data-action') === 'add-tag').getAttribute('type'), 'submit');
  // A name that is a suggestion becomes a tag, and the suggestion goes.
  type(dom, 'mercy');
  submit(dom);
  await until(() => pills(dom).includes('mercy'), 'mercy added by hand');
  await settled(dom);
  assert.ok(!suggestions(dom).includes('Mercy'), 'the suggestion is not offered next to the tag');
}));

test('removing a tag takes it off at once, from the list, the header and the server, and focus lands on a neighbour', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const reads = sermonReads(dom).length;
  removeButton(dom, 'grace').dispatch('click');
  await until(() => !pills(dom).includes('grace'), 'grace removed');
  await settled(dom);
  assert.equal(sermonReads(dom).length, reads, 'remove does not reload the sermon');
  assert.deepEqual(pills(dom), ['trust']);
  assert.deepEqual(headerTags(dom), ['trust']);
  assert.equal(count(dom), null, 'the count line is not shown far from the limit');
  assert.ok(writes(dom).some(call => call.startsWith('DELETE ') && call.includes(`/sermons/${A}/tags/${T(1)}`)));
  assert.equal(rowStates(f).grace, 'removed');
  assert.equal(announced(dom), 'Removed tag grace.');
  assert.equal(focusKey(dom), `tag-remove-${T(2)}`, 'focus went to the next tag\'s remove button');
  removeButton(dom, 'trust').dispatch('click');
  await until(() => pills(dom).length === 0, 'no tags left');
  await settled(dom);
  assert.equal(textOf(one(section(dom), e => e.hasAttribute('data-tags-empty'))), 'No tags yet.');
  assert.equal(focusKey(dom), 'tag-add-input', 'with none left focus goes to the box');
  assert.deepEqual(headerTags(dom), []);
}));

test('the Library list the app caches shows the changed tags without a reload', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  type(dom, 'Cached');
  submit(dom);
  await until(() => pills(dom).includes('Cached'), 'Cached added');
  await settled(dom);
  const item = dom.app.state.items.find(entry => entry.id === A);
  assert.ok(item.tags.includes('Cached'), 'the cached list entry has the new tag');
}));

// ---------------------------------------------------------------- errors, inline
async function fill(f, count) {
  const names = Array.from({ length: count }, (_, i) => `tag${i + 1}`);
  names.forEach((name, i) => {
    f.db.execute('INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,?,?)', [T(i + 50), ids.w1, name, name]);
    f.db.execute("INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,'manual',?)", [ids.w1, A, T(i + 50), i]);
  });
  f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(names), A]);
}

test('over the limit: the server refusal shows inline for Add and for a suggestion, nothing changes, and removing one lets it through', () => withFixture(async f => {
  setText(f);
  await fill(f, 20);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  assert.equal(count(dom), '20 of 20 tags');
  type(dom, 'One too many');
  submit(dom);
  await until(() => shownError(dom) !== '', 'the limit message');
  await settled(dom);
  assert.equal(shownError(dom), LIMIT_TEXT);
  assert.equal(errorBox(dom).getAttribute('role'), 'alert');
  assert.equal(input(dom).getAttribute('aria-invalid'), 'true');
  assert.equal(input(dom).value, 'One too many', 'what was typed is kept');
  assert.equal(pills(dom).length, 20);
  assert.equal(focusKey(dom), 'tag-add-input');
  assert.deepEqual(dom.pushed, []);
  assert.ok(writes(dom).some(call => call === `POST /api/workspaces/${ids.w1}/sermons/${A}/tags`), 'the server, not the page, decided');
  // Typing again clears the message.
  type(dom, 'Another');
  assert.equal(shownError(dom), '');
  assert.equal(input(dom).hasAttribute('aria-invalid'), false);
  // A suggestion is refused the same way and stays offered.
  acceptButton(dom, 'Compassion').dispatch('click');
  await until(() => shownError(dom) !== '', 'the limit message for a suggestion');
  await settled(dom);
  assert.equal(shownError(dom), LIMIT_TEXT);
  assert.ok(suggestions(dom).includes('Compassion'));
  assert.equal(focusKey(dom), 'suggest-accept-' + suggestions(dom).indexOf('Compassion'), 'focus stays on the button that was pressed');
  assert.equal(pills(dom).length, 20);
  // Remove one: the message goes and the same add now works.
  removeButton(dom, 'tag20').dispatch('click');
  await until(() => !pills(dom).includes('tag20'), 'tag20 removed');
  await settled(dom);
  assert.equal(shownError(dom), '', 'a successful write clears the earlier message');
  acceptButton(dom, 'Compassion').dispatch('click');
  await until(() => pills(dom).includes('Compassion'), 'Compassion accepted under the limit');
  await settled(dom);
  assert.equal(pills(dom).length, 20);
}));

test('the "N of 20 tags" line appears only from 18 tags', () => withFixture(async f => {
  setText(f);
  await fill(f, 17);
  const few = await mountApp(f, 'owner');
  await ready(few);
  assert.equal(count(few), null);
  type(few, 'eighteen');
  submit(few);
  await until(() => pills(few).includes('eighteen'), 'the 18th tag');
  await settled(few);
  assert.equal(count(few), '18 of 20 tags');
}));

test('a name the page can check is refused beside the box without a request, and the typed text stays', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const before = dom.calls.length;
  for (const [typed, message] of [
    ['', 'Type a tag to add.'], ['   ', 'Type a tag to add.'],
    ['x'.repeat(41), 'A tag can be up to 40 characters.'],
    ['Grace', '“Grace” is already a tag on this sermon.'],
    ['ＴＲＵＳＴ', '“TRUST” is already a tag on this sermon.'] // fullwidth letters are NFKC-folded, then compared without case
  ]) {
    type(dom, typed);
    submit(dom);
    assert.equal(shownError(dom), message, JSON.stringify(typed));
    assert.equal(input(dom).value, typed);
    assert.equal(focusKey(dom), 'tag-add-input');
  }
  assert.equal(dom.calls.length, before, 'no request for any of them');
  type(dom, 'x'.repeat(40));
  submit(dom);
  await until(() => pills(dom).includes('x'.repeat(40)), 'a 40 character tag is accepted');
  assert.deepEqual(cleanTagName('a\tb'), { error: 'A tag cannot contain tabs or line breaks.' });
}));

test('a failed write says so beside the box, keeps what was typed and the list, and does not close or navigate', () => withFixture(async f => {
  seed(f);
  let broken = true;
  const dom = await mountApp(f, 'owner', { fail: (method, path) => (broken && method === 'POST' ? new ApiError(500, 'preview_error') : null) });
  await ready(dom);
  type(dom, 'Will Fail');
  submit(dom);
  await until(() => shownError(dom) !== '', 'an error');
  await settled(dom);
  assert.equal(shownError(dom), describeText(500));
  assert.equal(input(dom).value, 'Will Fail');
  assert.deepEqual(pills(dom), ['grace', 'trust']);
  assert.deepEqual(headerTags(dom), ['grace', 'trust']);
  // The same press works once the server does.
  broken = false;
  submit(dom);
  await until(() => pills(dom).includes('Will Fail'), 'the retry');
  await settled(dom);
  assert.equal(shownError(dom), '');
}));
const describeText = status => (status === 500 ? 'Something went wrong on our side. Try again in a moment.' : '');

test('the first read failing shows the message with Try again, and Try again loads the editor', () => withFixture(async f => {
  seed(f);
  let broken = true;
  const dom = await mountApp(f, 'owner', { fail: (method, path) => (broken && method === 'GET' && path.endsWith('/tags') ? new ApiError(500, 'preview_error') : null) });
  await until(() => all(dom.root, e => e.hasAttribute('data-tag-error')).length === 1, 'the failure message');
  assert.equal(textOf(one(section(dom), e => e.hasAttribute('data-tag-error'))), describeText(500));
  assert.equal(all(section(dom), e => e.tag === 'input').length, 0, 'no box while the list is unknown');
  broken = false;
  one(section(dom), e => e.getAttribute('data-action') === 'retry-tags').dispatch('click');
  await ready(dom);
  assert.deepEqual(pills(dom), ['grace', 'trust']);
}));

test('a refusal the server gives for a stale page (a tag already gone) reloads the list and says what happened', () => withFixture(async f => {
  seed(f);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  f.db.execute("UPDATE sermon_tags SET status = 'removed' WHERE tag_id = ?", [T(1)]); // another person took grace off
  removeButton(dom, 'grace').dispatch('click');
  await until(() => !pills(dom).includes('grace'), 'the page catches up');
  await settled(dom);
  assert.deepEqual(pills(dom), ['trust']);
  assert.match(shownError(dom), /no longer exists/);
  assert.doesNotMatch(announced(dom), /tag/i, 'a refused write is not announced as done');
  assert.equal(focusKey(dom), 'tag-add-input', 'the pressed button is gone, so focus goes to the box');
}));

test('a 409 from hiding a tag the sermon has just gained says so and reloads the list', () => withFixture(async f => {
  seed(f);
  let refuse = true;
  const dom = await mountApp(f, 'owner', { fail: (method, path) => (refuse && method === 'POST' && path.endsWith('/tag-suggestions/hide') ? new Response(JSON.stringify({ error: 'already_tagged' }), { status: 409 }) : null) });
  await ready(dom);
  hideButton(dom, 'Mercy').dispatch('click');
  await until(() => shownError(dom) !== '', 'the 409 message');
  await settled(dom);
  assert.equal(shownError(dom), 'That tag changed while you were working. The list has been reloaded.');
  assert.ok(dom.calls.filter(call => call.endsWith('/tags') && call.startsWith('GET')).length >= 2, 'the list was read again');
  assert.doesNotMatch(announced(dom), /tag/i, 'a refused write is not announced as done');
  refuse = false;
}));

test('a write refused because the sermon was merged moves the page to the survivor, never showing its tags under the old title', () => withFixture(async f => {
  seed(f);
  f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [B, ids.w1, 'Survivor Sermon']);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const merged = await f.call('POST', f.w(`/sermons/${A}/merge`), 'owner', { target_sermon_id: B });
  assert.equal(merged.status, 200, merged.text);
  acceptButton(dom, 'Compassion').dispatch('click');
  await until(() => all(dom.root, e => e.getAttribute('id') === 'sermon-title').some(e => textOf(e) === 'Survivor Sermon'), 'the survivor sermon');
  await dom.app.idle();
  assert.match(textOf(dom.toast), /belonged to a sermon that was merged/);
  assert.equal(all(dom.root, e => e.getAttribute('id') === 'sermon-title').map(textOf).includes('Sermon'), false, 'the merged sermon\'s title is gone');
}));

test('a write that was saved but whose list could not be read again says so, and offers Try again instead of a stale list', () => withFixture(async f => {
  seed(f);
  let writes = 0;
  const dom = await mountApp(f, 'owner', { fail: (method, path) => { if (method === 'POST') writes++; return writes > 0 && method === 'GET' && path.endsWith('/tags') ? new ApiError(500, 'preview_error') : null; } });
  await ready(dom);
  acceptButton(dom, 'Compassion').dispatch('click');
  await until(() => all(dom.root, e => e.hasAttribute('data-tag-error')).length === 1 && all(dom.root, e => e.getAttribute('data-action') === 'retry-tags').length === 1, 'the reload failure');
  assert.equal(textOf(one(section(dom), e => e.hasAttribute('data-tag-error'))), 'Saved, but the list could not be reloaded.');
  assert.equal(all(section(dom), e => e.tag === 'input').length, 0, 'the out-of-date list cannot be edited');
  assert.equal(rowStates(f).Compassion, 'accepted', 'the write did happen');
  writes = -1000; // reads work again
  one(section(dom), e => e.getAttribute('data-action') === 'retry-tags').dispatch('click');
  await ready(dom);
  assert.ok(pills(dom).includes('Compassion'));
  assert.ok(headerTags(dom).includes('Compassion'));
  assert.ok(dom.app.state.items.find(item => item.id === A).tags.includes('Compassion'));
}));

test('returning to the same sermon while a write is pending refreshes the new editor', () => withFixture(async f => {
  seed(f);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let holding = false;
  const dom = await mountApp(f, 'owner', { hold: async method => { if (holding && method === 'POST') await gate; } });
  await ready(dom);
  holding = true;
  acceptButton(dom, 'Compassion').dispatch('click');
  dom.go('#/library');
  dom.go(`#/sermons/${A}`);
  await ready(dom);
  assert.ok(!pills(dom).includes('Compassion'));
  release();
  await until(() => pills(dom).includes('Compassion'), 'the returned editor refreshes');
  await dom.app.idle();
  assert.ok(headerTags(dom).includes('Compassion'));
  assert.ok(dom.app.state.items.find(item => item.id === A).tags.includes('Compassion'));
}));

test('a write still running when the person leaves the page changes nothing on the page they went to', () => withFixture(async f => {
  seed(f);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let holding = false;
  const dom = await mountApp(f, 'owner', { hold: async (method) => { if (holding && method === 'POST') await gate; } });
  await ready(dom);
  holding = true;
  acceptButton(dom, 'Compassion').dispatch('click');
  assert.equal(section(dom).getAttribute('aria-busy'), 'true', 'the section says it is busy while the write runs');
  dom.go('#/library');
  await new Promise(resolve => setTimeout(resolve, 50)); // the held write must not be awaited through idle(): it waits for the release below
  let draws = 0;
  const original = dom.root.replaceChildren.bind(dom.root);
  dom.root.replaceChildren = (...nodes) => { draws++; return original(...nodes); };
  const after = draws;
  release();
  await new Promise(resolve => setTimeout(resolve, 200));
  await dom.app.idle();
  assert.equal(draws, after, 'the late write did not redraw the page the person is on');
  assert.equal(all(dom.root, e => e.hasAttribute('data-tag-editor')).length, 0);
  assert.equal(announced(dom), 'Added tag Compassion.', 'it was saved, so the change is announced');
  assert.equal(rowStates(f).Compassion, 'accepted');
}));

test('focus the person moved elsewhere while a write ran is left where it is, and text typed meanwhile is kept', () => withFixture(async f => {
  seed(f);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let holding = false;
  const dom = await mountApp(f, 'owner', { hold: async method => { if (holding && method === 'POST') await gate; } });
  await ready(dom);
  type(dom, 'First');
  holding = true;
  submit(dom);
  type(dom, 'Second'); // typed while the first is still being sent
  const elsewhere = dom.document.make('button');
  dom.document.body.append(elsewhere);
  elsewhere.focus();
  release();
  await until(() => pills(dom).includes('First'), 'First added');
  await settled(dom);
  // A boolean, not the elements: a failing assert.equal would try to print the whole fake document.
  assert.ok(dom.document.activeElement === elsewhere, 'focus was not pulled back into the editor');
  assert.equal(input(dom).value, 'Second', 'only the text that was sent is cleared');
}));

test('two quick presses send one write, and another sermon starts with its own editor', () => withFixture(async f => {
  seed(f);
  f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [B, ids.w1, 'Second Sermon']);
  const dom = await mountApp(f, 'owner');
  await ready(dom);
  const button = acceptButton(dom, 'Compassion');
  button.dispatch('click');
  button.dispatch('click');
  await until(() => pills(dom).includes('Compassion'), 'accepted');
  await settled(dom);
  assert.equal(writes(dom).filter(call => call.endsWith('/tag-suggestions/accept')).length, 1);
  type(dom, 'half typed');
  dom.go(`#/sermons/${B}`);
  await until(() => all(dom.root, e => e.getAttribute('id') === 'sermon-title').some(e => textOf(e) === 'Second Sermon'), 'the second sermon');
  await ready(dom);
  assert.deepEqual(pills(dom), []);
  assert.equal(input(dom).value, '', 'a draft belongs to its sermon');
}));

// ---------------------------------------------------------------- pure pieces, styles and fixtures
test('tag name checks follow the server rules and error text is plain', () => {
  assert.deepEqual(cleanTagName(' Grace  and   Peace '), { name: 'Grace and Peace' });
  assert.deepEqual(cleanTagName('ＡＢＣ'), { name: 'ABC' });
  assert.deepEqual(cleanTagName('a', [{ name: 'A' }]), { error: '“a” is already a tag on this sermon.' });
  assert.equal(cleanTagName('é'.repeat(40)).name.length, 40);
  assert.ok(cleanTagName('😀'.repeat(41)).error, 'counted in characters, not code units');
  assert.ok(cleanTagName('😀'.repeat(40)).name);
  assert.equal(tagErrorText(new ApiError(400, 'tag_limit', 'tags')), LIMIT_TEXT);
  assert.equal(tagErrorText(new ApiError(400, 'invalid_request', 'name')), 'A tag is 1 to 40 characters, with no tabs or line breaks.');
  assert.match(tagErrorText(new ApiError(404, 'not_found')), /no longer exists/);
  assert.match(tagErrorText(new ApiError(409, 'already_tagged')), /changed while you were working/);
  assert.equal(tagErrorText(new ApiError(0, 'network')), 'Something went wrong on our side. Try again in a moment.');
});

test('the Edit sermon dialog now says the limit in words too', async () => {
  const { describeError } = await import(J('api.js'));
  assert.equal(describeError(new ApiError(400, 'tag_limit', 'tags')), LIMIT_TEXT);
  assert.equal(describeError(new ApiError(400, 'invalid_request', 'tags')), 'Check the tags and try again.');
});

test('style sheets: every tag control is a 44 px target on the design tokens, and the box is 16 px on a phone', () => {
  const app = readFileSync(`${root}public/assets/app.css`, 'utf8');
  const browse = readFileSync(`${root}public/assets/themes/browse.css`, 'utf8');
  const block = app.slice(app.indexOf('/* Tags on the sermon detail'), app.indexOf('.all-sermons-table .cell-title { min-width'));
  assert.ok(block.length > 500, 'found the tag editor rules');
  assert.match(block, /\.tag-pill-button, \.tag-suggest-add, \.tag-suggest-hide \{[^}]*min-width: 44px; min-height: 44px;/);
  assert.match(block, /\.tag-pill, \.tag-suggest \{[^}]*min-height: 44px;/);
  assert.match(block, /\.tag-add-row \.input \{[^}]*min-height: 44px;/);
  assert.match(block, /@media \(max-width: 640px\) \{\s*\.tag-add-row \.input \{ font-size: 16px; \}/);
  assert.match(block, /\.tag-pill-button:focus-visible, \.tag-suggest-add:focus-visible, \.tag-suggest-hide:focus-visible \{ outline-offset: -3px;/, 'the focus ring is not clipped by the pill');
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, 'tokens only, no new colours');
  assert.doesNotMatch(block, /transition|animation/, 'no motion');
  assert.doesNotMatch(block, /box-shadow/, 'no new shadow');
  const themed = browse.slice(browse.indexOf('/* Tags on the sermon detail in layouts A and C'), browse.indexOf('/* All Sermons: List, Timeline'));
  assert.ok(themed.length > 300);
  assert.doesNotMatch(themed, /#[0-9a-fA-F]{3,8}\b/, 'layouts A and C use their theme variables');
});

test('the tag editor files carry no external URL and no HTML sink', () => {
  for (const file of ['views/tag-editor.js', 'tags-model.js']) {
    const text = readFileSync(J(file), 'utf8');
    assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|https?:\/\//, file);
  }
});

test('the preview fixtures seed suggested tags on Grace Enough for Today for the default and viewer roles, and a full one for the limit', () => {
  const sermon = 'b1000000-0000-4000-8000-000000000001';
  for (const role of ['owner', 'viewer', 'editor']) {
    const db = new DatabaseMock();
    try {
      seedPreviewData(db, { role });
      const rows = Object.fromEntries(db.query('SELECT t.name, st.status FROM sermon_tags st JOIN tags t ON t.id = st.tag_id WHERE st.sermon_id = ?', [sermon]).map(r => [r.name, r.status]));
      assert.equal(rows.sufficient, 'suggested', role);
      assert.equal(rows.peace, 'suggested', role);
      assert.equal(rows.weakness, 'hidden', role);
      assert.deepEqual([rows.grace, rows.sufficiency], ['manual', 'accepted']);
      assert.equal(db.query("SELECT COUNT(*) n FROM sermon_tags WHERE sermon_id = ? AND status IN ('manual','accepted')", [sermon])[0].n, 2);
    } finally { db.close(); }
  }
  const full = new DatabaseMock();
  try {
    seedPreviewData(full, { tagsFull: true });
    assert.equal(full.query("SELECT COUNT(*) n FROM sermon_tags WHERE sermon_id = ? AND status IN ('manual','accepted')", [sermon])[0].n, 20);
    assert.equal(PREVIEW_FULL_TAGS.length, 20);
    assert.deepEqual(JSON.parse(full.query('SELECT tags_json FROM sermons WHERE id = ?', [sermon])[0].tags_json), PREVIEW_FULL_TAGS);
  } finally { full.close(); }
});

test('the preview server answers suggestions for the default and viewer fixtures and 20 of 20 for tags-full', async () => {
  const { createPreviewServer } = await import('../scripts/theme-preview.mjs');
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const path = '/api/workspaces/c1000000-0000-4000-8000-000000000001/sermons/b1000000-0000-4000-8000-000000000001/tags';
    for (const fixtureName of ['default', 'viewer']) {
      const body = await (await fetch(base + path, { headers: { cookie: `sb_preview=${fixtureName}` } })).json();
      assert.ok(body.suggested.length >= 3, fixtureName);
      assert.ok(body.suggested.some(s => s.name.toLowerCase() === 'sufficient' && s.id), 'a stored suggestion carries its tag id');
      assert.deepEqual(body.tags.map(t => t.name), ['grace', 'sufficiency']);
    }
    const full = await (await fetch(base + path, { headers: { cookie: 'sb_preview=tags-full' } })).json();
    assert.equal(full.tags.length, 20);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});
