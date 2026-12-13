import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';
import { createPreviewServer, FILTERS_STATES, FOCUS_TARGETS, PROTOTYPE_STATES, parseArgs, SLOW_WRITE_MS } from '../scripts/theme-preview.mjs';
import * as previewModule from '../scripts/theme-preview.mjs';
import { runInNewContext } from 'node:vm';
import { validateThumbnailFile } from '../public/assets/js/locations-model.js';
import { PREVIEW_OWNER, PREVIEW_SAME_TITLE_SERMON_ID, PREVIEW_SURVIVOR_SERMON_ID } from '../scripts/theme-preview-data.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));

test('preview flags are parsed and invalid values fail closed', () => {
  assert.equal(parseArgs([]).port, 4181);
  assert.deepEqual(parseArgs(['--port', '4321', '--signed-out', '--layout', 'c', '--empty']), { port: 4321, signedOut: true, layout: 'c', empty: true });
  for (const args of [['--port', '0'], ['--port', 'abc'], ['--layout', 'other'], ['--oops']]) assert.throws(() => parseArgs(args));
});

test('preview routes through the real handler, has prototype seed data, and rejects untrusted hosts', async () => {
  const { server, db } = await createPreviewServer({ layout: 'c' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.equal(address.address, '127.0.0.1');
    const base = `http://127.0.0.1:${address.port}`;
    const account = await fetch(base + '/api/me');
    assert.equal(account.status, 200);
    const accountBody = await account.json();
    assert.equal(accountBody.account.email_normalized, PREVIEW_OWNER.email);
    assert.equal(accountBody.account.layout, 'c');
    const shell = await fetch(base + '/');
    assert.equal(shell.status, 200);
    assert.match(await shell.text(), /assets\/js\/main\.js/);
    assert.equal((await fetch(base + '/assets/fonts/inter-latin.woff2')).status, 200);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM workspaces')[0].n, 2);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM sermons WHERE deleted_at IS NULL')[0].n, 14, 'live sermons');
    const sameTitled = db.query("SELECT id, title FROM sermons WHERE deleted_at IS NULL AND title = 'Grace Enough for Today' ORDER BY id");
    assert.deepEqual(sameTitled.map(r => r.id), [PREVIEW_SURVIVOR_SERMON_ID, PREVIEW_SAME_TITLE_SERMON_ID], 'two distinct active sermons share the exact title');
    assert.equal(db.query('SELECT COUNT(*) AS n FROM sermons WHERE deleted_at IS NOT NULL')[0].n, 1, 'one merged duplicate, hidden by deleted_at');
    assert.equal(db.query('SELECT COUNT(*) AS n FROM sermons WHERE archived_at IS NOT NULL')[0].n, 1, 'one archived sermon, for the Include archived switch');
    assert.ok(db.query("SELECT COUNT(DISTINCT substr(preached_on,1,7)) AS n FROM preaching_events WHERE preached_on LIKE '2026-%'")[0].n >= 4);
    assert.ok(db.query('SELECT COUNT(*) AS n FROM places')[0].n >= 4);
    assert.ok(db.query('SELECT COUNT(*) AS n FROM note_texts')[0].n >= 12);
    assert.ok(db.query('SELECT COUNT(*) AS n FROM sermon_scripture_refs')[0].n >= 12);
    const rejected = await new Promise((resolve, reject) => httpRequest({ hostname: '127.0.0.1', port: address.port, path: '/', headers: { host: `attacker.test:${address.port}` } }, response => { response.resume(); resolve(response); }).on('error', reject).end());
    assert.equal(rejected.statusCode, 421);
    assert.match(rejected.headers['content-type'], /text\/plain/);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('the preview session outlives a long capture: requests after the real session TTL still render the signed-in app', async t => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(base + '/api/me')).status, 200, 'signed in at the start');
    // Open a lazily created fixture before the clock moves, as a long capture does.
    assert.equal((await fetch(base + '/api/me?preview=viewer')).status, 200);
    // Jump past both the old one-hour preview session and the app's seven-day session.
    const later = Date.now() + 8 * 24 * 60 * 60 * 1000;
    t.mock.timers.enable({ apis: ['Date'], now: later });
    for (const fixture of ['default', 'viewer']) {
      const me = await fetch(`${base}/api/me?preview=${fixture}`);
      assert.equal(me.status, 200, `${fixture}: still signed in after the session TTL`);
      assert.equal((await me.json()).account.email_normalized, PREVIEW_OWNER.email);
    }
    assert.equal((await fetch(base + '/api/workspaces?preview=default')).status, 200, 'app data still loads after the session TTL');
  } finally { t.mock.timers.reset(); await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('preview_focus focuses a listed nav control, unknown targets fail, the slow fixture resets per page load, and Sermon 1 has PDF notes', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await (await fetch(base + '/?preview=default&preview_focus=nav-search')).text();
    assert.match(page, /<script src="\/__preview\/focus-nav-search\.js"><\/script>/);
    const stub = await fetch(base + '/__preview/focus-nav-search.js');
    assert.equal(stub.status, 200);
    assert.match(stub.headers.get('content-type'), /javascript/);
    assert.match(await stub.text(), /"\[data-nav=search\]"/);
    assert.equal((await fetch(base + '/?preview_focus=%5Bonclick%5D')).status, 400, 'only listed targets');
    // preview_filters works the Library's Filters sheet on a phone; only listed values are served.
    const withFilters = await (await fetch(base + '/?preview=default&preview_filters=archived')).text();
    assert.match(withFilters, /<script src="\/__preview\/filters-archived\.js"><\/script>/);
    for (const state of FILTERS_STATES) {
      const filtersStub = await fetch(base + '/__preview/filters-' + state + '.js');
      assert.equal(filtersStub.status, 200, state);
      assert.match(filtersStub.headers.get('content-type'), /javascript/);
      const code = await filtersStub.text();
      assert.match(code, /data-action=open-filters/);
      assert.match(code, /data-preview-filters/);
      assert.match(code, /toggle\.click\(\)/);
      assert.match(code, state === 'archived' ? /if \(true\) \{/ : /if \(false\) \{/, `${state} only turns the switch on in archived mode`);
    }
    assert.equal((await fetch(base + '/?preview_filters=%5Bonclick%5D')).status, 400, 'only listed filters states');
    assert.doesNotMatch(await (await fetch(base + '/?preview=default')).text(), /__preview\/filters-/);
    assert.doesNotMatch(await (await fetch(base + '/?preview=default')).text(), /__preview\/focus-/);

    const pdf = db.query("SELECT r2_object_key FROM sermon_versions WHERE sermon_id = 'b1000000-0000-4000-8000-000000000001' AND source_type = 'pdf'");
    assert.equal(pdf.length, 1, 'Grace Enough for Today has stored PDF notes');
    const listed = await (await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/sermons')).json();
    const find = value => (Array.isArray(value) ? value.map(find).find(Boolean)
      : value && typeof value === 'object' ? (value.id === 'b1000000-0000-4000-8000-000000000001' && 'has_pdf' in value ? value : Object.values(value).map(find).find(Boolean)) : null);
    assert.equal(find(listed)?.has_pdf, true, 'the API reports its PDF notes, so history shows the indicator');

    const stored = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/sermons/b1000000-0000-4000-8000-000000000001/versions/e1000000-0000-4000-8000-000000000101/pdf');
    assert.equal(stored.status, 200, 'the seeded PDF notes open');
    assert.match(stored.headers.get('content-type') || '', /application\/pdf/);
    assert.match(Buffer.from(await stored.arrayBuffer()).toString('latin1', 0, 5), /^%PDF-/);
    for (const target of Object.keys(FOCUS_TARGETS)) assert.equal((await fetch(base + '/__preview/focus-' + target + '.js')).status, 200, target);

    const expectedProtos = [
      'easy-add-empty',
      'easy-add-auto-linked',
      'easy-add-several-notes',
      'easy-add-more-details',
      'easy-add-picker-open',
      'easy-add-upload-failed',
      'merge-picker-open',
      'easy-add-integrations-enabled',
      'easy-add-gdoc-added',
      'easy-add-drive-picked',
      'sermon-docs-modal',
      'sermon-docs-consent',
      'sermon-docs-revoke',
      'sermon-docs-add',
      'recent-panel-open',
      'sermon-detail-breadcrumb',
      'sermon-owner-tags',
      'sermon-owner-scripture-edit'
    ];
    assert.deepEqual([...PROTOTYPE_STATES].sort(), [...expectedProtos].sort(), 'PROTOTYPE_STATES matches exact expected prototype set');
    for (const proto of expectedProtos) {
      const protoPage = await fetch(`${base}/?preview=default&preview_layout=a&preview_proto=${proto}`);
      assert.equal(protoPage.status, 200, proto);
      const protoHtml = await protoPage.text();
      assert.match(protoHtml, new RegExp(`<script src="/__preview/proto-${proto}\\.js"></script>`), proto);
      const pStub = await fetch(`${base}/__preview/proto-${proto}.js`);
      assert.equal(pStub.status, 200, proto);
      assert.match(pStub.headers.get('content-type'), /javascript/);
      const code = await pStub.text();
      assert.ok(code.trim().length > 0, `${proto} stub is non-empty`);
      new Function(code);
    }
    const severalNotesStub = await (await fetch(`${base}/__preview/proto-easy-add-several-notes.js`)).text();
    assert.doesNotMatch(severalNotesStub, /__SB_FEATURES__/, 'easy-add-several-notes keeps Google integrations off so disabled reasons show');
    assert.match(await (await fetch(`${base}/__preview/proto-merge-picker-open.js`)).text(), /merge-sermon/);
    assert.match(await (await fetch(`${base}/__preview/proto-sermon-docs-modal.js`)).text(), /#\/sermons\/[\s\S]*\[data-action="manage-docs"\]/);
    const modalPage = await fetch(`${base}/?preview=sermon-docs-modal&preview_layout=a`);
    assert.equal(modalPage.status, 200);
    assert.match(await modalPage.text(), /<script src="\/__preview\/proto-sermon-docs-modal\.js"><\/script>/);
    const modalSermon = await (await apiGet(base, `/sermons/${GRACE}`, 'sermon-docs-modal')).json();
    assert.deepEqual([...new Set(modalSermon.versions.map(v => v.indexing_state))].sort(), ['awaiting_consent', 'failed', 'indexed', 'not_indexed', 'revoked'], 'sermon-docs-modal fixture covers every indexing state');
    const editorModalPage = await fetch(`${base}/?preview=sermon-docs-modal-editor&preview_layout=a`);
    assert.equal(editorModalPage.status, 200);
    assert.match(await editorModalPage.text(), /<script src="\/__preview\/proto-sermon-docs-modal\.js"><\/script>/);
    const editorWorkspaces = (await (await fetch(`${base}/api/workspaces`, { headers: { cookie: 'sb_preview=sermon-docs-modal-editor' } })).json()).workspaces;
    assert.equal(editorWorkspaces.find(w => w.id === W1).role, 'editor');
    const consented = await fetch(`${base}/api/workspaces/${W1}/sermons/${GRACE}/versions/e1000000-0000-4000-8000-000000000104/consent`, {
      method: 'POST', headers: { cookie: 'sb_preview=sermon-docs-modal' }
    });
    assert.equal(consented.status, 200, 'awaiting_consent version in sermon-docs-modal has held text and can be consented');
    await fetch(`${base}/?preview=sermon-docs-modal&preview_layout=a`);
    const resetModalSermon = await (await apiGet(base, `/sermons/${GRACE}`, 'sermon-docs-modal')).json();
    assert.equal(resetModalSermon.versions.find(v => v.id === 'e1000000-0000-4000-8000-000000000104')?.indexing_state, 'awaiting_consent', 'sermon-docs-modal resets on each page load');
    // Integrations are on only in easy-add-integrations-enabled, with a picker adapter so the Drive control is enabled.
    const integrationsStub = await (await fetch(`${base}/__preview/proto-easy-add-integrations-enabled.js`)).text();
    assert.match(integrationsStub, /__SB_FEATURES__ = \{ googleDocs: true, googleDrive: true, pickDriveFile:/);
    // The Docs link and Drive pick states switch integrations on too; Drive's stub resolves to a fixed file and nothing reaches Google.
    const gdocStub = await (await fetch(`${base}/__preview/proto-easy-add-gdoc-added.js`)).text();
    assert.match(gdocStub, /__SB_FEATURES__ = \{ googleDocs: true, googleDrive: true, pickDriveFile:/);
    assert.match(gdocStub, /input\[name="google_doc_url"\][\s\S]*docs\.google\.com\/document\/d\/[\s\S]*add-gdoc-note/);
    const driveStub = await (await fetch(`${base}/__preview/proto-easy-add-drive-picked.js`)).text();
    assert.match(driveStub, /pickDriveFile: async \(\) => \(\{ label: 'Sunday outline \(Drive\)', documentId: '[^']+'/);
    assert.match(driveStub, /data-action="pick-drive-note"[\s\S]*\.click\(\)/);
    assert.doesNotMatch(driveStub, /accounts\.google\.com|apis\.google\.com|gapi/, 'the Drive stub does not touch Google');
    for (const other of ['easy-add-empty', 'easy-add-upload-failed', 'easy-add-more-details']) {
      assert.doesNotMatch(await (await fetch(`${base}/__preview/proto-${other}.js`)).text(), /__SB_FEATURES__/, `${other} keeps Google integrations off`);
    }
    // sermon-owner-scripture-edit opens the sermon page, then the owner's Edit Scripture dialog, on a sermon that also has tags.
    const scriptureStub = await (await fetch(`${base}/__preview/proto-sermon-owner-scripture-edit.js`)).text();
    assert.match(scriptureStub, /data-action="edit-scripture"/);
    assert.match(scriptureStub, /\.click\(\)/);
    assert.match(await (await fetch(`${base}/__preview/proto-recent-panel-open.js`)).text(), /sb-latest-float-min/);
    // sermon-owner-tags opens the sermon page and the preview gives that sermon generated tags to show a remove control on.
    assert.match(await (await fetch(`${base}/__preview/proto-sermon-owner-tags.js`)).text(), /remove-tag/);
    const ownerTagsSermon = await (await fetch(`${base}/api/workspaces/c1000000-0000-4000-8000-000000000001/sermons/b1000000-0000-4000-8000-000000000001`)).json();
    assert.deepEqual((ownerTagsSermon.sermon || ownerTagsSermon).tags, ['grace', 'weakness', 'sufficiency']);

    // easy-add-upload-failed fails the first PDF upload, passes on retry, and isolates writes from default.
    const uploadStubCode = await (await fetch(`${base}/__preview/proto-easy-add-upload-failed.js`)).text();
    const realCalls = [];
    const mockWin = {
      fetch: async (input, init) => {
        realCalls.push(String(input));
        return { ok: true, status: 200 };
      }
    };
    const noopDoc = { querySelector: () => null };
    new Function('window', 'document', 'location', 'setInterval', 'clearInterval', 'setTimeout', uploadStubCode)(
      mockWin, noopDoc, { href: 'http://127.0.0.1:4181/' }, () => 1, () => {}, () => {}
    );
    const pdfPath = '/api/workspaces/c1000000-0000-4000-8000-000000000001/sermons/s1/versions/v1/pdf';
    const firstTry = await mockWin.fetch(new Request(`http://127.0.0.1:4181${pdfPath}`, { method: 'POST' }));
    assert.equal(firstTry.status, 500, 'first upload attempt fails in preview (including Request object)');
    assert.equal(realCalls.length, 0);
    const retryTry = await mockWin.fetch(pdfPath, { method: 'POST' });
    assert.equal(retryTry.status, 200, 'retry passes through to real fetch');
    assert.equal(realCalls.length, 1);

    // Add preaching sends notes to the preaching (/events/:id/notes) where that route exists: the first note write fails
    // there too, other writes and reads are untouched, and a retry passes.
    for (const notePath of ['/api/workspaces/c1000000-0000-4000-8000-000000000001/events/e1/notes', '/api/workspaces/c1000000-0000-4000-8000-000000000001/events/e1/notes/']) {
      const calls = [];
      const win = { fetch: async input => { calls.push(String(input)); return { ok: true, status: 200 }; } };
      new Function('window', 'document', 'location', 'setInterval', 'clearInterval', 'setTimeout', uploadStubCode)(
        win, noopDoc, { href: 'http://127.0.0.1:4181/' }, () => 1, () => {}, () => {}
      );
      const eventsBase = '/api/workspaces/c1000000-0000-4000-8000-000000000001/events/e1';
      assert.equal((await win.fetch(eventsBase + '/notes', { method: 'GET' })).status, 200, 'listing notes is not failed');
      assert.equal((await win.fetch(eventsBase, { method: 'POST' })).status, 200, 'other writes are not failed');
      assert.equal((await win.fetch(eventsBase + '/notes/n1', { method: 'DELETE' })).status, 200, 'removing a note is not failed');
      assert.equal(calls.length, 3);
      assert.equal((await win.fetch(notePath, { method: 'POST' })).status, 500, `first note write fails: ${notePath}`);
      assert.equal(calls.length, 3, 'the failed write never reaches the server');
      assert.equal((await win.fetch(notePath, { method: 'POST' })).status, 200, 'the retry passes through');
      assert.equal(calls.length, 4);
    }

    // Execute every interactive protoStub against a mock DOM/window harness to verify selectors and callbacks run cleanly.
    for (const proto of ['easy-add-empty', 'easy-add-auto-linked', 'easy-add-several-notes', 'easy-add-more-details', 'easy-add-picker-open', 'easy-add-upload-failed', 'easy-add-integrations-enabled', 'easy-add-gdoc-added', 'easy-add-drive-picked', 'merge-picker-open', 'sermon-docs-modal', 'sermon-docs-consent', 'sermon-docs-revoke', 'sermon-docs-add', 'recent-panel-open', 'sermon-owner-scripture-edit']) {
      const code = await (await fetch(`${base}/__preview/proto-${proto}.js`)).text();
      const events = [];
      const makeEl = (sel, attrs = {}) => ({
        value: '',
        files: null,
        attrs: { ...attrs },
        clicked: false,
        focused: false,
        click() { this.clicked = true; events.push(`${sel}:click`); },
        focus() { this.focused = true; events.push(`${sel}:focus`); },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return this.attrs[k] ?? null; },
        scrollIntoView() { events.push(`${sel}:scroll`); },
        dispatchEvent(ev) { events.push(`${sel}:${ev.type}`); },
        querySelector(sub) { return map[sub] || null; }
      });
      const map = {
        '[data-action="add-preaching"]': makeEl('add'),
        '[data-action="merge-sermon"]': makeEl('merge'),
        '[data-action="edit-scripture"]': makeEl('edit-scripture'),
        '[data-action="pick-drive-note"]': makeEl('drive'),
        'input[name="google_doc_url"]': makeEl('gdoc-input'),
        '[data-action="add-gdoc-note"]': makeEl('gdoc-add'),
        '[data-latest-float]': makeEl('float', { 'data-min': 'true', 'data-open': 'false' }),
        '.lf-restore': makeEl('restore'),
        '.lf-bar': makeEl('bar'),
        'dialog[data-dialog="add-preaching"][open]': makeEl('add-dialog'),
        'dialog[data-dialog="merge-sermon"][open] [data-sermon-picker="choose"]': makeEl('merge-picker'),
        '[data-action="manage-docs"]': makeEl('manage-docs'),
        'dialog[data-dialog="docs-privacy"][open] [data-action="consent"]': makeEl('docs-consent'),
        'dialog[data-dialog="docs-privacy"][open] [data-action="revoke"]': makeEl('docs-revoke'),
        'dialog[data-dialog="docs-privacy"][open] [data-action="open-add-pdf"]': makeEl('docs-open-add'),
        'input[name="title"]': makeEl('title'),
        'input[name="occasion"]': makeEl('occasion'),
        'input[name="pdf"]': makeEl('pdf'),
        'input[name="docx"]': makeEl('docx'),
        '[data-more-details]': makeEl('more'),
        '[data-action="toggle-paste-note"]': makeEl('paste-toggle'),
        'textarea[name="pasted_notes_draft"]': makeEl('paste-area'),
        '[data-action="commit-paste-note"]': makeEl('paste-commit'),
        '[data-notes-list]': makeEl('notes-list'),
        '[data-action="submit"]': makeEl('submit')
      };
      map['[data-latest-float]'].querySelector = sub => map[sub] || null;
      const timers = [];
      const win = { innerWidth: 1440, fetch: async () => ({ ok: true, status: 200 }) };
      const doc = { querySelector: s => map[s] || null };
      class DT { constructor() { const list = []; this.items = { add: f => list.push(f) }; this.files = list; } }
      class KE { constructor(type) { this.type = type; } }
      runInNewContext(code, {
        window: win, document: doc, location: { hash: '', href: 'http://127.0.0.1:4181/' },
        localStorage: { setItem() {} }, DataTransfer: DT, File, Event, KeyboardEvent: KE, Uint8Array,
        setInterval: fn => { timers.push(fn); return timers.length; }, clearInterval() {}, setTimeout: fn => { timers.push(fn); return timers.length; }
      });
      for (let i = 0; i < timers.length && i < 10; i++) timers[i]();
      assert.ok(events.length > 0, `${proto} stub exercised DOM actions (${events.join(', ')})`);
      if (proto === 'sermon-docs-modal') assert.ok(events.includes('manage-docs:click'), 'sermon-docs-modal clicks Manage documents and privacy');
      if (proto === 'sermon-docs-consent') assert.ok(events.includes('manage-docs:click') && events.includes('docs-consent:click'));
      if (proto === 'sermon-docs-revoke') assert.ok(events.includes('manage-docs:click') && events.includes('docs-revoke:click'));
      if (proto === 'sermon-docs-add') assert.ok(events.includes('manage-docs:click') && events.includes('docs-open-add:click'));
      if (proto === 'easy-add-gdoc-added') {
        assert.ok(events.includes('gdoc-input:input') && events.includes('gdoc-add:click'), 'a Docs link is typed and added');
        assert.ok(!events.includes('drive:click'), 'the Drive picker is not used');
      }
      if (proto === 'easy-add-drive-picked') {
        assert.ok(events.includes('drive:click'), 'the Drive picker is opened');
        assert.ok(!events.includes('gdoc-add:click'), 'no Docs link is added');
      }
      if (proto === 'sermon-owner-scripture-edit') assert.ok(events.includes('edit-scripture:click'), 'the owner Scripture editor is opened');
      if (proto === 'easy-add-integrations-enabled') assert.ok(events.includes('add:click'), 'Add preaching is opened');
    }

    const failProtoRes = await fetch(`${base}/?preview=default&preview_proto=easy-add-upload-failed`);
    assert.match(failProtoRes.headers.getSetCookie().join('\n'), /sb_proto=easy-add-upload-failed/);
    const protoPost = await fetch(`${base}/api/workspaces/${W1}/places`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_proto=easy-add-upload-failed' },
      body: JSON.stringify({ display_name: 'Upload Proto Hall' })
    });
    assert.equal(protoPost.status, 201);
    assert.doesNotMatch(JSON.stringify(db.query('SELECT display_name FROM places')), /Upload Proto Hall/, 'easy-add-upload-failed does not mutate default');
    await fetch(`${base}/?preview=default&preview_proto=easy-add-upload-failed`);
    const protoPlacesAfterReset = await (await fetch(`${base}/api/workspaces/${W1}/places`, { headers: { cookie: 'sb_proto=easy-add-upload-failed' } })).json();
    assert.ok(!protoPlacesAfterReset.places.some(p => p.display_name === 'Upload Proto Hall'), 'easy-add-upload-failed resets on each page load');

    // Closing the server closes evicted resetting databases without leaving open handles or unhandled rejections.
    const { server: s2, db: d2 } = await createPreviewServer({ layout: 'a' });
    await new Promise(r => s2.listen(0, '127.0.0.1', r));
    const b2 = `http://127.0.0.1:${s2.address().port}`;
    await fetch(`${b2}/?preview=fresh`);
    await fetch(`${b2}/?preview=fresh`); // evicts first fresh store onto timer
    await new Promise(r => s2.close(r));
    d2.close();

    assert.equal((await fetch(`${base}/?preview_proto=unknown-proto`)).status, 400, 'unknown preview_proto rejected');

    // A location created in the slow fixture is gone after the next page load, so the save can be captured again.
    await fetch(base + '/?preview=slow');
    const created = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=slow' }, body: JSON.stringify({ display_name: 'Reset Hall' })
    });
    assert.equal(created.status, 201);
    const places = async () => (await (await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', { headers: { cookie: 'sb_preview=slow' } })).json());
    assert.match(JSON.stringify(await places()), /Reset Hall/);
    await fetch(base + '/?preview=slow');
    assert.doesNotMatch(JSON.stringify(await places()), /Reset Hall/);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('signed-out and empty preview modes work, and src never imports the preview server', async () => {
  const preview = await createPreviewServer({ signedOut: true, empty: true, layout: 'original' });
  try {
    await new Promise(resolve => preview.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${preview.server.address().port}`;
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Sign in to open your workspace/);
    assert.equal((await fetch(base + '/api/me')).status, 401);
    assert.equal(preview.db.query('SELECT COUNT(*) AS n FROM sermons')[0].n, 0);
  } finally { await new Promise(resolve => preview.server.close(resolve)); preview.db.close(); }

  async function walk(directory) {
    const paths = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      paths.push(...(entry.isDirectory() ? await walk(path) : [path]));
    }
    return paths;
  }
  const files = await walk(resolve(repo, 'src'));
  for (const path of files.filter(path => /\.(?:[cm]?js|tsx?)$/.test(path))) {
    assert.doesNotMatch(await readFile(path, 'utf8'), /theme-preview(?:-data)?\.mjs/, `${path.slice(repo.length + 1)} imports preview code`);
  }
});

/** Runs a served preview_file stub against a dialog file input stand-in; returns the input after two timer ticks. */
function runFileStub(code, inputName) {
  let tick = null;
  const input = { dataset: {}, files: null, events: [], dispatchEvent(event) { this.events.push(event.type); } };
  const document = { querySelector: selector => (selector === `dialog[open] input[type=file][name=${inputName}]` ? input : null) };
  class DataTransfer { constructor() { const list = []; this.items = { add: file => list.push(file) }; this.files = list; } }
  runInNewContext(code, { document, DataTransfer, File, Event, Uint8Array, atob, setInterval: fn => { tick = fn; return 1; }, clearInterval() {}, setTimeout() {} });
  assert.equal(typeof tick, 'function', 'the stub polls for the input');
  tick(); tick();
  return input;
}

test('preview_file feeds each listed synthetic file through the dialog input once, the app checks reject or accept it as named, and unknown kinds are refused', async () => {
  const FILE_KINDS = previewModule.FILE_KINDS;
  assert.ok(FILE_KINDS, 'FILE_KINDS is exported');
  const { validatePdfFile } = await import('../public/assets/js/views/dialogs.js');
  assert.equal(typeof validatePdfFile, 'function', 'the add-preaching PDF check is exported');
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await (await fetch(base + '/?preview=default&preview_file=thumb-too-large')).text();
    assert.match(page, /<script src="\/__preview\/file-thumb-too-large\.js"><\/script>/);
    assert.doesNotMatch(await (await fetch(base + '/?preview=default')).text(), /__preview\/file-/);
    assert.equal((await fetch(base + '/?preview_file=%2Fetc%2Fpasswd')).status, 400, 'only listed kinds');
    const expected = {
      'thumb-bad-type': [validateThumbnailFile, /PNG, JPEG or WebP/],
      'thumb-too-large': [validateThumbnailFile, /2 MB or smaller/],
      'thumb-valid': [validateThumbnailFile, ''],
      'pdf-bad-type': [validatePdfFile, /not a PDF/],
      'pdf-too-large': [validatePdfFile, /10 MB or smaller/],
      'pdf-valid': [validatePdfFile, '']
    };
    assert.deepEqual(Object.keys(FILE_KINDS).sort(), Object.keys(expected).sort());
    for (const [kind, [check, outcome]] of Object.entries(expected)) {
      const stub = await fetch(base + '/__preview/file-' + kind + '.js');
      assert.equal(stub.status, 200, kind);
      assert.match(stub.headers.get('content-type'), /javascript/);
      const input = runFileStub(await stub.text(), FILE_KINDS[kind].input);
      assert.deepEqual(input.events, ['change'], kind + ': one change event, not repeated on the next tick');
      assert.equal(input.dataset.previewFile, 'set');
      const [file] = input.files;
      assert.equal(file.name, FILE_KINDS[kind].name, kind);
      assert.equal(file.type, FILE_KINDS[kind].type, kind);
      if (outcome === '') assert.equal(check(file), '', kind + ' is accepted');
      else assert.match(check(file), outcome, kind + ' is refused');
      const head = Buffer.from(await file.slice(0, 5).arrayBuffer());
      if (kind === 'thumb-valid') assert.equal(head.toString('latin1', 1, 4), 'PNG', 'a real PNG');
      if (kind === 'pdf-valid') assert.equal(head.toString('latin1'), '%PDF-', 'a real PDF');
    }
    assert.equal(runFileStub(await (await fetch(base + '/__preview/file-pdf-valid.js')).text(), 'thumbnail').events.length, 0, 'a PDF kind never fills the thumbnail field');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('the save-error fixture fails workspace writes with a server error and leaves the data unchanged', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const places = () => db.query('SELECT COUNT(*) AS n FROM places')[0].n;
    const placesUrlFor = id => base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places/' + id;
    const before = places();
    assert.equal((await fetch(base + '/?preview=save-error')).status, 200);
    const failed = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body: JSON.stringify({ display_name: 'Never Hall' })
    });
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { error: 'preview_error' });
    assert.equal(places(), before, 'nothing was written');
    const name = () => db.query("SELECT display_name FROM places WHERE id = 'd1000000-0000-4000-8000-000000000001'")[0].display_name;
    const renamed = await fetch(placesUrlFor('d1000000-0000-4000-8000-000000000001'), { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body: JSON.stringify({ display_name: 'Never Renamed' }) });
    assert.equal(renamed.status, 500);
    assert.equal(name(), 'Riverbend Chapel', 'PATCH is refused too');
    const removed = await fetch(placesUrlFor('d1000000-0000-4000-8000-000000000006'), { method: 'DELETE', headers: { cookie: 'sb_preview=save-error' } });
    assert.equal(removed.status, 500);
    assert.equal(places(), before, 'DELETE is refused too');
    const workspaces = () => db.query('SELECT COUNT(*) AS n FROM workspaces')[0].n;
    const workspacesBefore = workspaces();
    const newWorkspace = await fetch(base + '/api/workspaces', { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body: JSON.stringify({ name: 'Never Church' }) });
    assert.equal(newWorkspace.status, 500, 'creating a workspace is refused too');
    const accepted = await fetch(base + '/api/invitations/accept', { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body: JSON.stringify({ token: 'x' }) });
    assert.equal(accepted.status, 500, 'accepting an invitation is refused too');
    assert.equal(workspaces(), workspacesBefore, 'no workspace was written to the default data');
    const layout = await fetch(base + '/api/me', { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body: JSON.stringify({ layout: 'c' }) });
    assert.notEqual(layout.status, 500, 'saving the layout choice still works');
    const read = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', { headers: { cookie: 'sb_preview=save-error' } });
    assert.equal(read.status, 200, 'reads still work');
    // The refused writes are checked in the save-error data itself, which is not the default store above.
    const seen = (await read.json()).places;
    assert.ok(seen.length > 0, 'the save-error data has locations');
    assert.ok(!seen.some(p => p.display_name === 'Never Hall'), 'POST wrote nothing to the save-error data');
    assert.equal(seen.find(p => p.id === 'd1000000-0000-4000-8000-000000000001')?.display_name, 'Riverbend Chapel', 'PATCH wrote nothing to the save-error data');
    assert.ok(seen.some(p => p.id === 'd1000000-0000-4000-8000-000000000006'), 'DELETE removed nothing from the save-error data');
    const ownWorkspaces = (await (await fetch(base + '/api/workspaces', { headers: { cookie: 'sb_preview=save-error' } })).json()).workspaces;
    assert.ok(!ownWorkspaces.some(w => w.name === 'Never Church'), 'no workspace was written to the save-error data');
    const saved = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=default' }, body: JSON.stringify({ display_name: 'Default Hall' })
    });
    assert.equal(saved.status, 201, 'the default fixture still writes');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('the fresh fixture writes at once and starts from fresh data on each page load', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const placesUrl = base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places';
    const names = async () => JSON.stringify(await (await fetch(placesUrl, { headers: { cookie: 'sb_preview=fresh' } })).json());
    await fetch(base + '/?preview=fresh');
    // Record the timer delays requested while the write runs: the slow fixture holds a write with one multi-second
    // timer, and this proves the fresh fixture sets none without depending on how busy the host is.
    const realSetTimeout = globalThis.setTimeout;
    const delays = [];
    globalThis.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return realSetTimeout(fn, ms, ...rest); };
    let created;
    try {
      created = await fetch(placesUrl, { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=fresh' }, body: JSON.stringify({ display_name: 'Fresh Hall' }) });
    } finally { globalThis.setTimeout = realSetTimeout; }
    assert.equal(created.status, 201);
    assert.ok(!delays.includes(SLOW_WRITE_MS), 'no slow-fixture delay');
    assert.match(await names(), /Fresh Hall/);
    assert.doesNotMatch(JSON.stringify(db.query('SELECT display_name FROM places')), /Fresh Hall/, 'the default data is untouched');
    await fetch(base + '/?preview=fresh');
    assert.doesNotMatch(await names(), /Fresh Hall/, 'a page load resets the fresh data');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

// The default data shows a merge that already happened: the survivor and the old address must agree with each other.
const W1 = 'c1000000-0000-4000-8000-000000000001';
const GRACE = 'b1000000-0000-4000-8000-000000000001';
const WALKING = 'b1000000-0000-4000-8000-000000000002';
const DRAFT = 'b1000000-0000-4000-8000-000000000900';
const RIVERBEND = 'd1000000-0000-4000-8000-000000000001';
const apiGet = (base, path, fixture = 'default') => fetch(`${base}/api/workspaces/${W1}${path}`, { headers: { cookie: `sb_preview=${fixture}` } });

test('the default data holds a finished merge: the hidden duplicate is out of every list and its data reads on the survivor', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const list = (await (await apiGet(base, '/sermons')).json()).sermons;
    assert.ok(!list.some(s => s.id === WALKING), 'the merged duplicate is not a live sermon');
    assert.ok(list.some(s => s.id === DRAFT), 'the unmerged duplicate is');
    const survivor = await (await apiGet(base, `/sermons/${GRACE}`)).json();
    assert.equal(survivor.preaching_events.length, 5, 'Oct 18, Jan 11, the moved Sep 20, Aug 23 and Nov 29');
    assert.equal(survivor.preaching_events.filter(e => e.place_id === RIVERBEND).length, 3, 'Riverbend Chapel: Oct 18, Jan 11 and the moved Sep 20');
    assert.deepEqual(survivor.versions.map(v => v.label).sort(), ['Guest edition', 'Original manuscript', 'Original manuscript (Riverbend Chapel)', 'PDF notes']);
    assert.ok(survivor.scripture_references.includes('Matthew 14:22-33'), 'the moved Scripture reference');
    assert.deepEqual(survivor.locations.map(l => l.dates.length).sort(), [1, 1, 3]);
    // Nothing is left on the hidden row, so no history or count can still include it.
    for (const table of ['preaching_events', 'sermon_versions', 'sermon_scripture_refs', 'note_texts']) {
      assert.equal(db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE sermon_id = ?`, [WALKING])[0].n, 0, table);
    }
    const old = await apiGet(base, `/sermons/${WALKING}`);
    assert.ok(old.redirected, 'the old address redirects');
    assert.equal(new URL(old.url).pathname.split('/').pop(), GRACE);
    assert.equal((await old.json()).preaching_events.length, 5, 'the old address reads the same survivor');
    const places = (await (await apiGet(base, '/places')).json()).places;
    const riverbend = places.find(p => p.id === RIVERBEND);
    assert.deepEqual([riverbend.sermon_count, riverbend.event_count], [3, 5], 'Grace (3), Love, Seeds; the moved preaching counts once');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('the editor fixture is an Editor and starts from the seeded data on each page load', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    await fetch(base + '/?preview=editor');
    const workspaces = (await (await fetch(base + '/api/workspaces', { headers: { cookie: 'sb_preview=editor' } })).json()).workspaces;
    assert.equal(workspaces.find(w => w.id === W1).role, 'editor');
    const merge = (dryRun) => fetch(`${base}/api/workspaces/${W1}/sermons/${DRAFT}/merge`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=editor' },
      body: JSON.stringify({ target_sermon_id: GRACE, ...(dryRun ? { dry_run: true } : {}) })
    });
    assert.equal((await merge(true)).status, 200, 'an Editor can preview');
    assert.equal((await merge(false)).status, 200, 'and confirm');
    const survivorEvents = async () => (await (await apiGet(base, `/sermons/${GRACE}`, 'editor')).json()).preaching_events.length;
    assert.equal(await survivorEvents(), 6);
    await fetch(base + '/?preview=editor');
    assert.equal(await survivorEvents(), 5, 'a page load starts over, so the next width sees an unmerged duplicate');
    const viewer = await fetch(`${base}/api/workspaces/${W1}/sermons/${DRAFT}/merge`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=viewer' }, body: JSON.stringify({ target_sermon_id: GRACE })
    });
    assert.equal(viewer.status, 403, 'a Viewer cannot');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('the save-error fixture lets the merge dry run through and fails the confirm, writing nothing', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    await fetch(base + '/?preview=save-error');
    const post = body => fetch(`${base}/api/workspaces/${W1}/sermons/${DRAFT}/merge`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body
    });
    const preview = await post(JSON.stringify({ target_sermon_id: GRACE, dry_run: true }));
    assert.equal(preview.status, 200);
    assert.ok((await preview.json()).versions_to_move.length > 0, 'a real preview');
    for (const body of [JSON.stringify({ target_sermon_id: GRACE }), JSON.stringify({ target_sermon_id: GRACE, dry_run: false }), '{not json', '']) {
      const confirm = await post(body);
      assert.equal(confirm.status, 500, `confirm refused: ${body}`);
      assert.deepEqual(await confirm.json(), { error: 'preview_error' });
    }
    const graceAfter = await (await apiGet(base, `/sermons/${GRACE}`, 'save-error')).json();
    assert.equal(graceAfter.preaching_events.length, 5, 'no preaching moved on failed confirm');
    const draftAfter = await apiGet(base, `/sermons/${DRAFT}`, 'save-error');
    assert.equal(draftAfter.status, 200);
    assert.equal(draftAfter.redirected, false, 'draft was not hidden/redirected');
    assert.equal((await draftAfter.json()).id, DRAFT);
    const other = await fetch(`${base}/api/workspaces/${W1}/sermons/${DRAFT}`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body: JSON.stringify({ title: 'X' }) });
    assert.equal(other.status, 500, 'other writes are still refused');
    assert.equal(previewModule.isSermonMergePreview('POST', `/api/workspaces/${W1}/sermons/${DRAFT}/merge`, Buffer.from('{"dry_run":"true"}')), false, 'only a boolean true');
    assert.equal(previewModule.isSermonMergePreview('POST', `/api/workspaces/${W1}/places/${DRAFT}/merge`, Buffer.from('{"dry_run":true}')), false, 'only sermon merges');
    assert.equal(previewModule.isSermonMergePreview('PATCH', `/api/workspaces/${W1}/sermons/${DRAFT}/merge`, Buffer.from('{"dry_run":true}')), false);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('docs/qa/visual-states.md: the stated count, unique names, known fixtures, focus targets, files and sort labels, and a wait before each first action', async () => {
  const { FIXTURES, FILE_KINDS, MOTION_STATES } = previewModule;
  const { LOCATION_SORTS } = await import('../public/assets/js/locations-model.js');
  const doc = await readFile(resolve(fileURLToPath(new URL('..', import.meta.url)), 'docs/qa/visual-states.md'), 'utf8');
  const block = doc.slice(doc.indexOf('## States'));
  const text = block.slice(block.indexOf('```text') + 7, block.indexOf('```', block.indexOf('```text') + 7));
  const states = text.split('\n').filter(line => / = navigate /.test(line));
  const stated = Number(/(\d+) states, run against/.exec(doc)?.[1]);
  assert.equal(states.length, stated, 'the doc states how many states it lists');
  const names = states.map(line => line.split(' = ')[0]);
  assert.equal(new Set(names).size, names.length, 'state names are unique');
  const sortLabels = LOCATION_SORTS.map(([, label]) => label);
  for (const line of states) {
    const [name, body] = line.split(' = ');
    const steps = body.split(' -> expect ')[0].split(' ;; ');
    const url = new URL(steps[0].replace(/^navigate /, ''), 'http://preview.test');
    assert.ok(FIXTURES.includes(url.searchParams.get('preview')), `${name}: known fixture`);
    assert.ok(['a', 'c', 'original'].includes(url.searchParams.get('preview_layout')), `${name}: known layout`);
    assert.equal(url.searchParams.get('state'), name, `${name}: &state= matches its name`);
    const focus = url.searchParams.get('preview_focus');
    if (focus !== null) assert.ok(Object.hasOwn(FOCUS_TARGETS, focus), `${name}: known focus target ${focus}`);
    const motion = url.searchParams.get('preview_motion');
    if (motion !== null) assert.ok(MOTION_STATES.includes(motion), `${name}: known motion state ${motion}`);
    const filters = url.searchParams.get('preview_filters');
    if (filters !== null) {
      assert.ok(FILTERS_STATES.includes(filters), `${name}: known filters state ${filters}`);
      // A modal sheet blocks typing behind it, so a state that turns Include archived on waits for the script to finish before it types.
      if (filters === 'archived') assert.match(steps[1], /^wait html\[data-preview-filters=done\]$/, `${name}: waits for the filters script`);
    }
    const file = url.searchParams.get('preview_file');
    if (file !== null) assert.ok(Object.hasOwn(FILE_KINDS, file), `${name}: known file kind ${file}`);
    const firstAction = steps.findIndex(step => /^(click|type|select) /.test(step));
    if (firstAction > 0) assert.match(steps[firstAction - 1], /^wait /, `${name}: waits before its first action`);
    for (const step of steps) {
      const sort = /^select #location-sort label:(.+)$/.exec(step);
      if (sort) assert.ok(sortLabels.includes(sort[1]), `${name}: sort label ${sort[1]} exists`);
    }
  }
});
