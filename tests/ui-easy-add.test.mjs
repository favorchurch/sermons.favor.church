// Unit and integration tests for easy Add preaching, shared sermon picker, and single-row breadcrumbs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';

const root = new URL('../', import.meta.url).pathname;
const J = path => join(root, 'public/assets/js', path);

const {
  findNearExactMatch,
  formatNoteEntrySummary,
  isNearExactMatch,
  mostRecentSunday,
  normalizeTitle,
  parseGoogleDocInput,
  resolveInitialPlaceId,
  resolveNotesFeatures,
  validateDocxFile,
  validatePdfFile
} = await import(J('add-preaching-model.js'));

const { buildTitleGroups, rankSermons, sermonRowMeta } = await import(J('sermon-picker-model.js'));
const { createApi } = await import(J('api.js'));
const { createApp } = await import(J('app.js'));
const { createSermonPicker } = await import(J('views/sermon-picker.js'));

const settle = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(predicate, label = 'condition') {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await settle();
  }
  throw new Error('timed out waiting for ' + label);
}

function realApi(f, actor) {
  return createApi({
    fetchImpl: (path, init = {}) => handleRequest(new Request(origin + path, {
      method: init.method || 'GET',
      headers: { ...init.headers, cookie: `${SESSION_COOKIE}=${f.tokens[actor]}`, ...(['GET', 'HEAD'].includes(init.method || 'GET') ? {} : { origin }) },
      body: init.body
    }), f.env)
  });
}

async function mountApp(f, actor = 'owner', { hash = '#/library', layout = 'a', today = '2026-12-08', features = null } = {}) {
  if (layout) f.db.execute('UPDATE user_accounts SET layout_theme = ? WHERE id = ?', [layout, ids[actor]]);
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div') };
  document.body.append(dom.header, dom.root);
  let current = hash;
  const app = createApp({
    api: realApi(f, actor),
    root: dom.root,
    headerRoot: dom.header,
    announcer: dom.announcer,
    toastRoot: dom.toast,
    getHash: () => current,
    setHash: next => { current = next; app.render(); },
    replaceHash: next => { current = next; },
    today: () => today,
    navigate() {},
    features
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  await app.start();
  await app.idle();
  return dom;
}

// ---------------------------------------------------------------- add-preaching-model unit tests

test('normalizeTitle and isNearExactMatch handle case, punctuation, whitespace, accents, and small typos', () => {
  assert.equal(normalizeTitle("  Grace,  Enough—for\tToday! "), 'grace enough for today');
  assert.equal(normalizeTitle("God’s Café & Mercy"), 'gods cafe mercy');

  assert.equal(isNearExactMatch('grace enough for today', 'Grace Enough for Today'), true, 'case insensitive');
  assert.equal(isNearExactMatch('  Grace: Enough — for Today! ', 'Grace Enough for Today'), true, 'punctuation and whitespace');
  assert.equal(isNearExactMatch("Gods Grace", "God's Grace"), true, 'apostrophe');
  assert.equal(isNearExactMatch('Garce Enough for Today', 'Grace Enough for Today'), true, 'transposition typo');
  assert.equal(isNearExactMatch('Grace Enogh for Toddy', 'Grace Enough for Today'), true, 'two typos on long title');
  assert.equal(isNearExactMatch('Walkng on Watr', 'Walking on Water'), true, 'omitted letters');
  assert.equal(isNearExactMatch('Hpoe', 'Hope'), true, '4-letter transposition');

  assert.equal(isNearExactMatch('Grace', 'Peace'), false, 'different short word');
  assert.equal(isNearExactMatch('Faith', 'Hope'), false, 'unrelated title');
  assert.equal(isNearExactMatch('Gr', 'Grace'), false, 'too short for fuzzy auto-link');
  assert.equal(isNearExactMatch('Gra', 'Grace'), false, 'minLen=3 never fuzzy matches');
  assert.equal(isNearExactMatch('Psalm 23', 'Psalm 24'), false, 'distinct numbered Psalm must not auto-link');
  assert.equal(isNearExactMatch('Romans 8', 'Romans 9'), false, 'distinct numbered book must not auto-link');
  assert.equal(isNearExactMatch('1234567', '12345ab'), false, '7-char with dist 2 is false');
  assert.equal(isNearExactMatch('abcd1234', 'abcd1299'), false, '8-char dist 2 exceeds 20%');
  assert.equal(isNearExactMatch('abcdefghij', 'abcdefghkl'), true, '10-char dist 2 meets <=20%');
  assert.equal(isNearExactMatch('', 'Grace'), false, 'empty title never matches');
});

test('findNearExactMatch prefers closer and more recent sermons, skips archived and dismissed', () => {
  const sermons = [
    { id: 's-old', title: 'Grace Enough', last: { date: '2026-01-01', precision: 'exact' }, created_at: '2026-01-01' },
    { id: 's-new', title: 'Grace Enough', last: { date: '2026-11-01', precision: 'exact' }, created_at: '2026-02-01' },
    { id: 's-typo', title: 'Grace Enought', last: { date: '2026-12-01', precision: 'exact' }, created_at: '2026-03-01' },
    { id: 's-arch', title: 'Archived Grace', archived_at: '2026-10-01', last: { date: '2026-12-05', precision: 'exact' } }
  ];
  assert.equal(findNearExactMatch('grace enough', sermons).id, 's-new', 'exact match beats typo and newer wins tie');
  assert.equal(findNearExactMatch('grace enough', sermons, { dismissedIds: new Set(['s-new']) }).id, 's-old', 'dismissed sermon is skipped');
  assert.equal(findNearExactMatch('archived grace', sermons), null, 'archived sermons are not auto-linked');
});

test('mostRecentSunday, resolveInitialPlaceId, file/link validators, and feature config', () => {
  assert.equal(mostRecentSunday('2026-12-06'), '2026-12-06', 'Sunday returns itself');
  assert.equal(mostRecentSunday('2026-12-08'), '2026-12-06', 'Tuesday goes back to Sunday');
  assert.equal(mostRecentSunday('2026-12-07'), '2026-12-06', 'Monday goes back to Sunday');
  assert.equal(mostRecentSunday('2026-12-12'), '2026-12-06', 'Saturday goes back to Sunday');

  const places = [{ id: 'p1', display_name: 'Chapel' }, { id: 'p2', display_name: 'Hall' }];
  assert.equal(resolveInitialPlaceId({ defaultPlaceId: 'p2', lastUsedPlaceId: 'p1', places }), 'p2');
  assert.equal(resolveInitialPlaceId({ defaultPlaceId: null, lastUsedPlaceId: 'p1', places }), 'p1');
  assert.equal(resolveInitialPlaceId({ defaultPlaceId: 'missing', lastUsedPlaceId: 'missing', places }), '');

  assert.equal(validatePdfFile({ type: 'application/pdf', size: 100, name: 'a.pdf' }), '');
  assert.match(validatePdfFile({ type: 'application/pdf', size: 0, name: 'empty.pdf' }), /empty/);
  assert.match(validatePdfFile({ type: 'application/pdf', size: 10 * 1024 * 1024 + 1, name: 'big.pdf' }), /10 MB/);
  assert.match(validatePdfFile({ type: 'text/plain', size: 100, name: 'a.txt' }), /not a PDF/);
  assert.equal(validateDocxFile({ type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 100, name: 'a.docx' }), '');
  assert.equal(validateDocxFile({ type: '', size: 100, name: 'a.DOCX' }), '');
  assert.match(validateDocxFile({ type: 'application/pdf', size: 100, name: 'fake.docx' }), /\.docx/);
  assert.match(validateDocxFile({ type: '', size: 0, name: 'empty.docx' }), /empty/);
  assert.match(validateDocxFile({ type: 'application/pdf', size: 100, name: 'a.pdf' }), /\.docx/);

  assert.equal(parseGoogleDocInput('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit').documentId, '1AbCdEfGhIjKlMnOpQrStUv');
  assert.equal(parseGoogleDocInput('https://docs.google.com/document/u/0/d/1AbCdEfGhIjKlMnOpQrStUv/edit').documentId, '1AbCdEfGhIjKlMnOpQrStUv');
  assert.equal(parseGoogleDocInput('1AbCdEfGhIjKlMnOpQrStUv').documentId, '1AbCdEfGhIjKlMnOpQrStUv');
  assert.match(parseGoogleDocInput('http://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit').error, /docs\.google\.com/);
  assert.match(parseGoogleDocInput('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/edit').error, /Google Doc/);
  assert.match(parseGoogleDocInput('https://example.com/doc').error, /docs\.google\.com/);

  assert.equal(formatNoteEntrySummary({ kind: 'text', text: 'One two three' }).detail, '3 words');
  assert.deepEqual(resolveNotesFeatures(null), {
    googleDocs: false,
    googleDrive: false,
    disabledReason: 'Google Docs and Drive are not connected in this workspace yet.'
  });
});

// ---------------------------------------------------------------- sermon-picker-model + ARIA/keyboard

test('sermonRowMeta gives same-titled sermons different details even with identical or missing Scripture and series', () => {
  const places = [{ id: 'p1', display_name: 'Riverbend Chapel' }];
  const twin = extra => ({ title: 'Grace', preachCount: 1, last: { date: '2026-05-03', precision: 'exact', place_id: 'p1' }, ...extra });
  const groups = {
    'identical Scripture and series': [
      twin({ id: 'aaaa0000-1111-4222-8333-000000a1b2c3', created_at: '2026-01-04T10:00:00Z', scripture_references: ['Eph 2:8'], series_name: 'Grace' }),
      twin({ id: 'bbbb0000-1111-4222-8333-000000d4e5f6', created_at: '2026-01-04T10:00:00Z', scripture_references: ['Eph 2:8'], series_name: 'Grace' })
    ],
    'missing Scripture and series': [
      twin({ id: 'cccc0000-1111-4222-8333-000000111111', created_at: '2026-01-04T10:00:00Z' }),
      twin({ id: 'dddd0000-1111-4222-8333-000000222222', created_at: '2026-01-04T10:00:00Z', scripture_references: [], series_name: null })
    ],
    'missing created date and identical metadata': [
      twin({ id: 'eeee0000-1111-4222-8333-000000333333' }),
      twin({ id: 'ffff0000-1111-4222-8333-000000444444' })
    ]
  };
  for (const [name, group] of Object.entries(groups)) {
    const rows = group.map(sermon => sermonRowMeta(sermon, places, group));
    for (const row of rows) assert.equal(row.sameTitle, true, name);
    const text = rows.map(row => [row.lastPreached, row.countText, row.distinguisher].join(' | '));
    assert.equal(new Set(text).size, rows.length, `${name}: every row reads differently (${text.join(' // ')})`);
  }
  const missing = sermonRowMeta(groups['missing Scripture and series'][0], places, groups['missing Scripture and series']);
  assert.equal(missing.distinguisher, 'No Scripture · Added Jan 4, 2026 · Ref\u00a0111111');
  assert.equal(sermonRowMeta(groups['missing created date and identical metadata'][0], places, groups['missing created date and identical metadata']).distinguisher, 'No Scripture · Ref\u00a0333333');
  const solo = twin({ id: 'solo' });
  assert.equal(sermonRowMeta(solo, places, [solo]).distinguisher, '', 'a unique title shows no distinguisher');
});

test('sermonRowMeta extends the reference until same-titled sermons with a shared ID tail differ', () => {
  const twin = id => ({ id, title: 'Grace', created_at: '2026-01-04T10:00:00Z', scripture_references: ['Eph 2:8'], preachCount: 1, last: { date: '2026-05-03', precision: 'exact', place_id: 'p1' } });
  const places = [{ id: 'p1', display_name: 'Riverbend Chapel' }];
  const group = [twin('aaaa0000-1111-4222-8333-111111abc123'), twin('bbbb0000-1111-4222-8333-222222abc123'), twin('cccc0000-1111-4222-8333-333333def456')];
  const details = group.map(s => sermonRowMeta(s, places, group).distinguisher);
  assert.equal(new Set(details).size, group.length, details.join(' // '));
  assert.equal(details[0], 'Eph 2:8 · Added Jan 4, 2026 · Ref\u00a01abc123', 'the shared tail is extended by one character');
  assert.equal(details[1], 'Eph 2:8 · Added Jan 4, 2026 · Ref\u00a02abc123');
  assert.equal(details[2], 'Eph 2:8 · Added Jan 4, 2026 · Ref\u00a03def456', 'every row in the group uses the same reference length');
  const groups = buildTitleGroups(group);
  assert.deepEqual(group.map(s => sermonRowMeta(s, places, groups).distinguisher), details, 'the precomputed groups give the same details');
});

test('rankSermons orders closest match then most recent, and sermonRowMeta distinguishes same-titled sermons', () => {
  const places = [{ id: 'p1', display_name: 'Riverbend Chapel' }, { id: 'p2', display_name: 'Lakeside Hall' }];
  const sermons = [
    { id: 's1', title: 'Walking on Water', preachCount: 1, last: { date: '2026-11-20', precision: 'exact', place_id: 'p1' }, scripture_references: ['Matt 14'] },
    { id: 's2', title: 'Grace', preachCount: 2, last: { date: '2026-06-01', precision: 'exact', place_id: 'p1' }, scripture_references: ['Eph 2'] },
    { id: 's3', title: 'Grace Enough', preachCount: 3, last: { date: '2026-11-29', precision: 'exact', place_id: 'p2' }, scripture_references: ['2 Cor 12:9'] },
    { id: 's4', title: 'Grace Enough', preachCount: 0, last: null, scripture_references: ['Romans 5:1'] }
  ];

  assert.deepEqual(rankSermons(sermons, '').map(s => s.id), ['s3', 's1', 's2', 's4'], 'empty query sorts most recent first');
  assert.deepEqual(rankSermons(sermons, 'grace').map(s => s.id), ['s2', 's3', 's4'], 'exact match first, then prefix matches ordered by most recent');

  const m3 = sermonRowMeta(sermons[2], places, sermons);
  assert.equal(m3.lastPreached, 'Last preached Nov 29, 2026 at Lakeside Hall');
  assert.equal(m3.countText, '3 preachings');
  assert.equal(m3.sameTitle, true);
  assert.equal(m3.distinguisher, '2 Cor 12:9 · Ref\u00a0s3', 'Scripture first, then a short reference from the ID');

    const m4 = sermonRowMeta(sermons[3], places, sermons);
  assert.equal(m4.lastPreached, 'Not preached yet');
  assert.equal(m4.countText, '0 preachings');
  assert.equal(m4.distinguisher, 'Romans 5:1 · Ref\u00a0s4');

  const uniqueMeta = sermonRowMeta(sermons[0], places, sermons);
  assert.equal(uniqueMeta.sameTitle, false);
  assert.equal(uniqueMeta.distinguisher, '');

  assert.deepEqual(rankSermons(sermons, 'Matt 14').map(s => s.id), ['s1'], 'Tier 1 Scripture metadata match');
  assert.deepEqual(rankSermons(sermons, 'Walkng').map(s => s.id), ['s1'], 'Tier 2 typo match');
  assert.deepEqual(rankSermons(sermons, 'Water').map(s => s.id), ['s1'], 'Tier 3 non-prefix word match');
  assert.deepEqual(rankSermons(sermons, '', { excludeIds: ['s1', 's4'] }).map(s => s.id), ['s3', 's2']);
});

test('shared sermon picker implements combobox/listbox/aria-activedescendant and Arrow/Enter/Esc', () => {
  const document = new FakeDocument();
  globalThis.document = document;
  try {
    const places = [{ id: 'p1', display_name: 'Riverbend Chapel' }];
    const sermons = [
      { id: 's1', title: 'Grace Enough', preachCount: 2, last: { date: '2026-10-18', precision: 'exact', place_id: 'p1' }, scripture_references: ['2 Cor 12'] },
      { id: 's2', title: 'Grace Enough', preachCount: 0, last: null, scripture_references: ['Rom 8'] }
    ];
    let picked = null;
    const picker = createSermonPicker({
      id: 'test-picker',
      name: 'target_sermon_id',
      label: 'Merge into',
      sermons,
      places,
      onSelect: s => { picked = s; }
    });
    document.body.append(picker.wrapper);

    const input = picker.control;
    const listbox = picker.listbox;
    assert.equal(input.getAttribute('role'), 'combobox');
    assert.equal(input.getAttribute('aria-controls'), listbox.getAttribute('id'));
    assert.equal(listbox.getAttribute('role'), 'listbox');
    assert.equal(input.getAttribute('aria-expanded'), 'false');

    input.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(input.getAttribute('aria-expanded'), 'true');
    const opts = all(listbox, e => e.getAttribute('role') === 'option');
    assert.equal(opts.length, 2);
    assert.equal(input.getAttribute('aria-activedescendant'), opts[0].getAttribute('id'));

    input.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(input.getAttribute('aria-activedescendant'), opts[1].getAttribute('id'));

    let stopped = false;
    input.dispatch('keydown', { key: 'Escape', stopPropagation() { stopped = true; } });
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    assert.equal(input.getAttribute('aria-activedescendant'), null);
    assert.equal(stopped, true, 'Escape stops propagation while closing listbox');

    input.dispatch('keydown', { key: 'ArrowDown' });
    input.dispatch('keydown', { key: 'ArrowDown' });
    input.dispatch('keydown', { key: 'Enter' });
    assert.equal(picked?.id, 's2');
    assert.equal(picker.getValue(), 's2');
    assert.equal(input.getAttribute('aria-expanded'), 'false');
  } finally {
    delete globalThis.document;
  }
});

// ---------------------------------------------------------------- Add preaching UI + Breadcrumbs integration

test('Add preaching: layout order, auto-link + Different sermon, More details collapsed, no Scripture/Create-new, and 5 note kinds', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08' });
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);

    // No Scripture field and no "Create a new sermon" option
    assert.equal(all(dialog, e => e.getAttribute('name') === 'scripture_references').length, 0);
    assert.equal(all(dialog, e => e.getAttribute('name') === 'sermon_id').length, 0);
    assert.doesNotMatch(textOf(dialog), /Create a new sermon/);

    // Order: title + notes appear before location/date and collapsed More details
    const formKids = one(dialog, e => e.tag === 'form').children;
    const titleIdx = formKids.findIndex(k => all(k, e => e.getAttribute('name') === 'title').length > 0);
    const notesIdx = formKids.findIndex(k => k.hasAttribute?.('data-notes-area'));
    const ctxIdx = formKids.findIndex(k => k.hasClass?.('add-context-row'));
    const detailsIdx = formKids.findIndex(k => k.hasAttribute?.('data-more-details'));
    assert.ok(titleIdx >= 0 && notesIdx >= 0 && ctxIdx >= 0 && detailsIdx >= 0, 'all main form sections exist');
    assert.ok(titleIdx < notesIdx && notesIdx < ctxIdx && ctxIdx < detailsIdx, 'title -> notes -> location/date -> More details');

    const details = one(dialog, e => e.hasAttribute('data-more-details'));
    assert.equal(details.hasAttribute('open'), false, 'More details is collapsed by default');
    assert.ok(one(details, e => e.getAttribute('name') === 'occasion'));
    assert.ok(one(details, e => e.getAttribute('name') === 'date_precision'));

    // Prefilled location (most recent event at Harbor Chapel) and date (most recent Sunday = 2026-12-06)
    assert.equal(one(dialog, e => e.getAttribute('name') === 'place_id').value, ids.place1);
    assert.equal(one(dialog, e => e.getAttribute('name') === 'preached_on').value, '2026-12-06');

    // Disabled Drive & Docs when feature config is off (even clicking programmatically adds nothing)
    const gdocInput = one(dialog, e => e.getAttribute('name') === 'google_doc_url');
    const gdocBtn = one(dialog, e => e.getAttribute('data-action') === 'add-gdoc-note');
    const driveBtn = one(dialog, e => e.getAttribute('data-action') === 'pick-drive-note');
    assert.equal(gdocInput.hasAttribute('disabled'), true);
    assert.equal(gdocBtn.hasAttribute('disabled'), true);
    assert.equal(driveBtn.hasAttribute('disabled'), true);
    assert.equal(driveBtn.getAttribute('aria-disabled'), 'true');
    driveBtn.dispatch('click');
    gdocBtn.dispatch('click');
    assert.equal(all(dialog, e => e.hasClass('notes-pending-item')).length, 0);
    assert.match(textOf(one(dialog, e => e.hasAttribute('data-notes-disabled-reason'))), /not connected/);

    // Auto-link on typo + saved-notes hint + Different sermon keeps dismissed across typing; title mode Enter keeps typed text
    const titleInput = one(dialog, e => e.getAttribute('name') === 'title');
    titleInput.value = 'Alpha Hpoe Sermon';
    titleInput.dispatch('input');
    const banner = one(dialog, e => e.hasAttribute('data-adding-to'));
    const savedHint = one(dialog, e => e.hasAttribute('data-saved-notes-hint'));
    assert.equal(banner.hasAttribute('hidden'), false);
    assert.match(textOf(banner), /Adding to:\s*Alpha Hope Sermon/);
    assert.equal(savedHint.hasAttribute('hidden'), false);
    assert.match(textOf(savedHint), /1 saved version already on this sermon/);
    assert.equal(all(dialog, e => (e.tag === 'button' || e.getAttribute('role') === 'button') && /Replace/i.test(textOf(e))).length, 0, 'never shows a Replace action for saved notes');

    // Pressing Enter in title mode without ArrowDown does NOT hijack a new title with the first suggestion
    titleInput.value = 'Alpha';
    titleInput.dispatch('input');
    titleInput.dispatch('keydown', { key: 'Enter' });
    assert.equal(titleInput.value, 'Alpha', 'Enter without ArrowDown keeps typed title');

    titleInput.value = 'Alpha Hope Sermon';
    titleInput.dispatch('input');
    one(dialog, e => e.getAttribute('data-action') === 'clear-sermon-link').dispatch('click');
    assert.equal(banner.hasAttribute('hidden'), true, 'Different sermon clears the link');
    assert.equal(savedHint.hasAttribute('hidden'), true, 'Different sermon hides the saved notes hint');
    titleInput.value = 'Alpha Hope Sermn';
    titleInput.dispatch('input');
    assert.equal(banner.hasAttribute('hidden'), true, 'dismissed sermon stays unlinked while typing');

    // Feature config ON: all 5 note kinds + duplicate Google Docs save with unique labels and re-picking removed file works
    one(dialog, e => e.getAttribute('data-action') === 'cancel').dispatch('click');
    f.env.PRIVATE_PDFS = {
      data: new Map(),
      async head(k) { return this.data.has(k) ? { key: k } : null; },
      async put(k, v) { this.data.set(k, v); },
      async get(k) { return this.data.get(k) || null; },
      async delete(k) { this.data.delete(k); }
    };
    const domOn = await mountApp(f, 'editor', {
      hash: '#/library',
      today: '2026-12-08',
      features: {
        googleDocs: true,
        googleDrive: true,
        pickDriveFile: async () => ({ label: 'Drive Outline', documentId: '1AbCdEfGhIjKlMnOpQr', url: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr/edit' })
      }
    });
    one(domOn.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dlg = one(domOn.document.body, e => e.tag === 'dialog' && e.open);
    assert.equal(all(dlg, e => e.hasAttribute('data-notes-disabled-reason')).length, 0, 'disabled reason hides when enabled');
    one(dlg, e => e.getAttribute('name') === 'title').value = 'All Notes Preaching';
    const pdfIn = one(dlg, e => e.getAttribute('name') === 'pdf');
    pdfIn.files = [new File(['%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'], 'handout.pdf', { type: 'application/pdf' })];
    pdfIn.dispatch('change');
    const docxIn = one(dlg, e => e.getAttribute('name') === 'docx');
    docxIn.files = [{ type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 2400, name: 'draft.docx' }];
    docxIn.dispatch('change');
    one(dlg, e => e.getAttribute('data-action') === 'toggle-paste-note').dispatch('click');
    one(dlg, e => e.getAttribute('name') === 'pasted_notes_draft').value = 'Outline point one and two.';
    one(dlg, e => e.getAttribute('data-action') === 'commit-paste-note').dispatch('click');
    const gUrl = one(dlg, e => e.getAttribute('name') === 'google_doc_url');
    gUrl.value = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr2/edit';
    gUrl.dispatch('keydown', { key: 'Enter' });
    gUrl.value = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr3/edit';
    one(dlg, e => e.getAttribute('data-action') === 'add-gdoc-note').dispatch('click');
    one(dlg, e => e.getAttribute('data-action') === 'pick-drive-note').dispatch('click');
    await until(() => all(dlg, e => e.hasClass('notes-pending-item')).length === 6, 'all 6 queued notes added');
    assert.equal(all(dlg, e => (e.tag === 'button' || e.getAttribute('role') === 'button') && /Replace/i.test(textOf(e))).length, 0, 'no Replace action');
    all(dlg, e => e.getAttribute('data-action') === 'remove-note')[1].dispatch('click');
    assert.equal(all(dlg, e => e.hasClass('notes-pending-item')).length, 5, 'remove-before-save works');
    // Re-picking the same removed file works because the file input was reset.
    const removedDocx = { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 2400, name: 'draft.docx' };
    docxIn.files = [removedDocx];
    docxIn.dispatch('change');
    assert.equal(all(dlg, e => e.hasClass('notes-pending-item')).length, 6, 're-picking removed .docx file works');
    all(dlg, e => e.getAttribute('data-action') === 'remove-note')[5].dispatch('click');
    assert.equal(all(dlg, e => e.hasClass('notes-pending-item')).length, 5);

    // Negative note input paths: empty paste, invalid GDoc URL, invalid .docx
    const notesArea = one(dlg, e => e.hasAttribute('data-notes-area'));
    const notesErr = one(notesArea, e => e.hasClass('field-error'));
    one(dlg, e => e.getAttribute('data-action') === 'toggle-paste-note').dispatch('click');
    one(dlg, e => e.getAttribute('name') === 'pasted_notes_draft').value = '   ';
    one(dlg, e => e.getAttribute('data-action') === 'commit-paste-note').dispatch('click');
    assert.match(textOf(notesErr), /Paste some note text/);
    one(dlg, e => e.getAttribute('aria-label') === 'Close pasted notes editor').dispatch('click');

    gUrl.value = 'https://example.com/not-a-doc';
    one(dlg, e => e.getAttribute('data-action') === 'add-gdoc-note').dispatch('click');
    assert.equal(gUrl.getAttribute('aria-invalid'), 'true');
    assert.match(textOf(notesErr), /docs\.google\.com/);

    docxIn.files = [{ type: 'application/pdf', size: 100, name: 'bad.pdf' }];
    docxIn.dispatch('change');
    assert.match(textOf(notesErr), /\.docx/);
    assert.equal(all(dlg, e => e.hasClass('notes-pending-item')).length, 5, 'invalid entries are not queued');

    one(dlg, e => e.tag === 'form').dispatch('submit');
    await until(() => !dlg.open && /preview-only right now/.test(textOf(domOn.toast)), 'form saved with PDF, 2 Google Docs, Drive, and preview notes notice');
    await until(() => domOn.app.state.phase === 'ready' && /All Notes Preaching/.test(textOf(domOn.root)), 'detail settled after save');
    const createdSermon = f.db.query("SELECT id FROM sermons WHERE title = 'All Notes Preaching'")[0];
    assert.ok(createdSermon, 'new sermon created');
    const createdVersions = f.db.query('SELECT label, source_type, google_document_id FROM sermon_versions WHERE sermon_id = ? ORDER BY created_at, id', [createdSermon.id]);
    assert.equal(createdVersions.length, 4, 'PDF + 2 Google Docs + Drive saved with unique labels without 409');
    assert.deepEqual(createdVersions.map(v => v.source_type).sort(), ['google_doc', 'google_doc', 'google_doc', 'pdf']);
    assert.deepEqual(createdVersions.map(v => v.google_document_id).filter(Boolean).sort(), ['1AbCdEfGhIjKlMnOpQr', '1AbCdEfGhIjKlMnOpQr2', '1AbCdEfGhIjKlMnOpQr3']);
    assert.equal(createdVersions.find(v => v.source_type === 'pdf')?.label, 'handout');
    assert.match(textOf(domOn.toast), /preview-only right now/);
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Breadcrumbs: single-row "<workspace title> > <location> > <page>" with role badge on sermon detail and location history', async () => {
  const f = await fixture();
  try {
    for (const layout of ['a', 'c']) {
      const dom = await mountApp(f, 'editor', { hash: '#/locations/' + ids.place1, layout });
      const bar = one(dom.root, e => e.hasClass('workspace-bar'));
      assert.equal(all(dom.root, e => e.hasClass('back-bar')).length, 0, `${layout}: no second back-bar row on location history`);
      assert.equal(all(bar, e => e.hasClass('workspace-role')).length, 1, `${layout}: role badge on the same row`);
      assert.equal(textOf(one(bar, e => e.hasClass('workspace-role'))), 'Editor');
      const wsLink = one(bar, e => e.hasClass('workspace-crumb'));
      assert.equal(textOf(wsLink), 'Private Alpha');
      assert.equal(wsLink.getAttribute('href'), '#/library');
      assert.match(textOf(one(bar, e => e.hasClass('crumb-current'))), /Harbor Chapel/);

      dom.go(`#/sermons/${ids.sermon1}?loc=${ids.place1}`);
      await until(() => all(dom.root, e => e.getAttribute('data-view') === 'sermon-detail').length === 1, 'sermon detail');
      const sermonBar = one(dom.root, e => e.hasClass('workspace-bar'));
      const nav = one(sermonBar, e => e.tag === 'nav' && e.getAttribute('aria-label') === 'Breadcrumb');
      assert.equal(all(nav, e => e.hasClass('workspace-role')).length, 0, `${layout}: role pill sits alongside <nav>, not inside Breadcrumb`);
      assert.equal(all(dom.root, e => e.hasClass('breadcrumb')).length, 1, `${layout}: exactly one breadcrumb row`);
      assert.equal(all(dom.root, e => e.hasClass('back-bar')).length, 0, `${layout}: no back-bar`);
      const crumbs = all(nav, e => e.hasClass('crumb-link') || e.hasClass('crumb-current')).map(textOf);
      assert.deepEqual(crumbs, ['Private Alpha', 'Harbor Chapel', 'Sermon details']);
      assert.equal(one(nav, e => e.hasClass('workspace-crumb')).getAttribute('href'), '#/library');
      assert.equal(all(nav, e => e.hasClass('crumb-link'))[1].getAttribute('href'), '#/locations/' + ids.place1);
      assert.equal(textOf(one(sermonBar, e => e.hasClass('workspace-role'))), 'Editor');
    }

    // Extra breadcrumb routes & missing location guard
    const dom = await mountApp(f, 'editor', { hash: `#/sermons/${ids.sermon1}?loc=none`, layout: 'a' });
    await until(() => all(dom.root, e => e.getAttribute('data-view') === 'sermon-detail').length === 1, 'sermon detail loc=none');
    assert.deepEqual(all(one(dom.root, e => e.hasClass('workspace-crumb-nav')), e => e.hasClass('crumb-link') || e.hasClass('crumb-current')).map(textOf),
      ['Private Alpha', 'No location', 'Sermon details']);

    dom.go('#/locations/c0000000-0000-4000-8000-999999999999');
    const missingNav = one(dom.root, e => e.hasClass('workspace-crumb-nav'));
    assert.deepEqual(all(missingNav, e => e.hasClass('crumb-link') || e.hasClass('crumb-current')).map(textOf), ['Private Alpha'], 'missing location omits phantom crumb');
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Edge regressions: titlePicker clear syncs banner, locationPicker blur reverts unmatched input, #/locations/none preserves No location, and dropzone recovers from bad file', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/locations/none', today: '2026-12-08' });
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);

    // #/locations/none preserves empty place_id (No location) even when another location has recent preachings
    const hiddenPlace = one(dialog, e => e.getAttribute('name') === 'place_id');
    assert.equal(hiddenPlace.value, '', 'explicit No location context stays No location');
    const locInput = one(dialog, e => e.getAttribute('role') === 'combobox' && e.getAttribute('placeholder') === 'Search locations');
    assert.equal(locInput.value, 'No location');
    locInput.dispatch('click');
    const noneOpt = one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-value') === '');
    assert.equal(noneOpt.getAttribute('aria-selected'), 'true', 'No location carries aria-selected=true');

    // Typing partial unmatched location then blurring reverts display text AND hidden place_id to the previously selected real place
    locInput.dispatch('click');
    one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-value') === ids.place1).dispatch('click');
    assert.equal(hiddenPlace.value, ids.place1);
    locInput.value = 'UnmatchedXYZ';
    locInput.dispatch('input');
    locInput.dispatch('blur');
    assert.equal(hiddenPlace.value, ids.place1, 'blur restores real selected place_id');
    assert.equal(locInput.value, 'Harbor Chapel', 'blur restores display text for real selected place');

    // Picking an option in title mode then clicking clear (x) hides "Adding to:" banner;
    // typing after ArrowDown resets activeIndex so Enter does not hijack a new title
    const titleInput = one(dialog, e => e.getAttribute('name') === 'title');
    titleInput.value = 'Alpha';
    titleInput.dispatch('input');
    titleInput.dispatch('keydown', { key: 'ArrowDown' });
    titleInput.value = 'Alpha New';
    titleInput.dispatch('input');
    titleInput.dispatch('keydown', { key: 'Enter' });
    assert.equal(titleInput.value, 'Alpha New', 'typing after ArrowDown resets activeIndex in title mode');

    titleInput.value = 'Alpha';
    titleInput.dispatch('input');
    one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
    const banner = one(dialog, e => e.hasAttribute('data-adding-to'));
    assert.equal(banner.hasAttribute('hidden'), false);
    const titleField = titleInput.parent.parent.parent;
    one(titleField, e => e.hasClass('combo-clear')).dispatch('click');
    assert.equal(banner.hasAttribute('hidden'), true, 'clearing title picker via x clears linkedSermon');

    // Invalid PDF file input blocks submit; dropping non-PDF shows drop error, valid PDF clears it and adds to queue
    const submit = one(dialog, e => e.getAttribute('data-action') === 'submit');
    const pdfIn = one(dialog, e => e.getAttribute('name') === 'pdf');
    pdfIn.files = [{ type: 'text/plain', size: 20, name: 'bad.txt' }];
    pdfIn.dispatch('change');
    assert.equal(submit.hasAttribute('disabled'), true, 'invalid file input disables Submit');

    const dz = one(dialog, e => e.hasAttribute('data-notes-dropzone'));
    dz.dispatch('drop', {
      dataTransfer: { files: [{ type: 'text/plain', size: 10, name: 'note.txt' }] }
    });
    const notesAlert = one(dialog, e => e.hasAttribute('data-notes-area') && all(e, x => x.hasClass('field-error')).length > 0);
    const errEl = one(notesAlert, e => e.hasClass('field-error'));
    assert.match(textOf(errEl), /Drop a PDF or \.docx file/);

    dz.dispatch('drop', {
      dataTransfer: { files: [{ type: 'application/pdf', size: 120, name: 'recovered.pdf' }] }
    });
    assert.equal(submit.hasAttribute('disabled'), false, 'dropping valid PDF clears stale invalid file error and unlocks Submit');
    assert.equal(errEl.hasAttribute('hidden'), true, 'dropping valid PDF clears error alert');
    assert.ok(all(dialog, e => e.hasClass('notes-pending-item')).some(item => /recovered\.pdf/.test(textOf(item))), 'dropped PDF is added to pending notes');

    // Pressing Shift+Tab on More details summary respects exact date, New location, and Month/Unknown precision
    const summary = one(dialog, e => e.tag === 'summary');
    const dateInput = one(dialog, e => e.getAttribute('name') === 'preached_on');
    let stopped = false;
    summary.dispatch('keydown', { key: 'Tab', shiftKey: true, stopPropagation() { stopped = true; } });
    assert.equal(stopped, true, 'Shift+Tab on summary stops propagation');
    assert.equal(dom.document.activeElement, dateInput, 'Shift+Tab focuses visible exact date field');

    const precisionSel = one(dialog, e => e.getAttribute('name') === 'date_precision');
    precisionSel.value = 'month';
    precisionSel.dispatch('change');
    summary.dispatch('keydown', { key: 'Tab', shiftKey: true, stopPropagation() {} });
    assert.equal(dom.document.activeElement, locInput, 'Shift+Tab in month mode focuses location picker instead of trapping forward into More details');

    locInput.dispatch('click');
    one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-value') === '__new__').dispatch('click');
    const newLocInput = one(dialog, e => e.getAttribute('name') === 'display_name');
    summary.dispatch('keydown', { key: 'Tab', shiftKey: true, stopPropagation() {} });
    assert.equal(dom.document.activeElement, newLocInput, 'Shift+Tab focuses New location name when open');
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('CSS specificity and responsive rules for Add preaching dialogs', () => {
  const appCss = readFileSync(join(root, 'public/assets/app.css'), 'utf8');
  const otherCss = readFileSync(join(root, 'public/assets/themes/other.css'), 'utf8');
  const layoutCss = readFileSync(join(root, 'public/assets/themes/layout.css'), 'utf8');
  assert.match(appCss, /\.notes-gdoc-input\s*\{[^}]*flex:\s*1 1 0%/, 'Google Docs input uses flex-basis 0% so column layout never stretches height');
  assert.match(appCss, /\.dialog \.notes-actions\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/, 'mobile dialog notes buttons stay 2-column');
  assert.match(appCss, /\.dialog \.add-context-row\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/, 'mobile dialog context row stacks cleanly');
  assert.match(otherCss, /html\[data-layout="a"\] \.dialog \.notes-btn,\s*html\[data-layout="c"\] \.dialog \.notes-btn\b/, 'other.css scopes .notes-btn inside .dialog to beat generic button padding');
  assert.match(otherCss, /html\[data-layout="a"\] :is\(\.search-page, \.settings, \.dialog, \.state-form\) \.field \.combo-control input\.combo-input,\s*html\[data-layout="c"\] :is\(\.search-page, \.settings, \.dialog, \.state-form\) \.field \.combo-control input\.combo-input\s*\{\s*padding-right:\s*44px;\s*\}/, 'other.css combo-input padding-right beats .field input padding rule specificity');
  assert.match(appCss, /main:has\(\.latest-float\)\s*\{[^}]*padding-right:\s*336px/, 'desktop Original layout reserves room on the right for Recent sermons float');
  assert.match(layoutCss, /html\[data-layout="a"\] main:has\(\.latest-float\),\s*html\[data-layout="c"\] main:has\(\.latest-float\)\s*\{\s*padding-right:\s*336px/, 'desktop layouts A and C reserve room on the right for Recent sermons float');
  assert.match(appCss, /\.latest-float\[data-open=true\] \.lf-bar\s*\{\s*display:\s*none;\s*\}/, 'mobile sheet hides duplicate collapsed bar while open');
});

test('Add preaching: failed note upload stays open with Retry, keeps aria-busy during link, and handles newly added notes cleanly', async () => {
  const f = await fixture();
  let app;
  try {
    let uploadShouldFail = true;
    let releasePatch;
    let holdPatch = false;
    const real = realApi(f, 'editor');
    const failingApi = {
      ...real,
      postBinary: async (path, body, contentType) => {
        if (uploadShouldFail) throw new Error('network');
        return real.postBinary(path, body, contentType);
      },
      patch: async (path, body) => {
        if (holdPatch && /\/events\//.test(path)) await new Promise(r => { releasePatch = r; });
        return real.patch(path, body);
      }
    };
    f.env.PRIVATE_PDFS = {
      data: new Map(),
      async head(k) { return this.data.has(k) ? { key: k } : null; },
      async put(k, v) { this.data.set(k, v); },
      async get(k) { return this.data.get(k) || null; },
      async delete(k) { this.data.delete(k); }
    };

    const document = new FakeDocument();
    document.documentElement = new FakeElement(document, 'html');
    globalThis.document = document;
    const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div') };
    document.body.append(dom.header, dom.root);
    let current = '#/library';
    app = createApp({
      api: failingApi,
      root: dom.root,
      headerRoot: dom.header,
      announcer: dom.announcer,
      toastRoot: dom.toast,
      getHash: () => current,
      setHash: next => { current = next; app.render(); },
      replaceHash: next => { current = next; },
      today: () => '2026-12-08',
      navigate() {},
      features: { googleDocs: true, googleDrive: false }
    });
    await app.start();
    await app.idle();

    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    one(dialog, e => e.getAttribute('name') === 'title').value = 'Retry Proof Sermon';
    const pdfIn = one(dialog, e => e.getAttribute('name') === 'pdf');
    pdfIn.files = [new File(['%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'], 'retry-notes.pdf', { type: 'application/pdf' })];
    pdfIn.dispatch('change');
    one(dialog, e => e.tag === 'form').dispatch('submit');

    await until(() => all(dialog, e => e.getAttribute('data-note-status') === 'failed').length === 1, 'failed note rendered');
    assert.equal(dialog.open, true, 'dialog remains open on upload failure');
    const createdSermonsAfterFail = f.db.query("SELECT id FROM sermons WHERE title = 'Retry Proof Sermon'");
    assert.equal(createdSermonsAfterFail.length, 1);
    const versionsAfterFail = f.db.query('SELECT id FROM sermon_versions WHERE sermon_id = ?', [createdSermonsAfterFail[0].id]);
    assert.equal(versionsAfterFail.length, 1, 'PDF version created once before PDF bytes failed');

    // Add a second pending note AFTER failure; retrying the failed PDF must keep aria-busy while linkFirstVersion runs,
    // and must NOT close the dialog and drop Note B.
    const gUrl = one(dialog, e => e.getAttribute('name') === 'google_doc_url');
    gUrl.value = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr8/edit';
    one(dialog, e => e.getAttribute('data-action') === 'add-gdoc-note').dispatch('click');
    uploadShouldFail = false;
    holdPatch = true;
    const formEl = one(dialog, e => e.tag === 'form');
    const submitBtn = one(dialog, e => e.getAttribute('data-action') === 'submit');
    one(dialog, e => e.getAttribute('data-action') === 'retry-note').dispatch('click');
    await until(() => typeof releasePatch === 'function', 'linkFirstVersion in flight');
    assert.equal(formEl.getAttribute('aria-busy'), 'true', 'form stays aria-busy while linkFirstVersion runs');
    assert.equal(submitBtn.hasAttribute('disabled'), true, 'submit stays disabled while linkFirstVersion runs');
    releasePatch();
    await until(() => formEl.getAttribute('aria-busy') !== 'true' && all(dialog, e => e.getAttribute('data-note-status') === 'uploaded').length === 1, 'retry finished');
    assert.equal(dialog.open, true, 'dialog stays open because newly added Note B is still pending');
    assert.equal(submitBtn.textContent, 'Upload notes');

    // Submit uploads remaining Note B without duplicating earlier PDF or event, then closes.
    formEl.dispatch('submit');
    await until(() => !dialog.open && /Preaching saved\./.test(textOf(dom.toast)), 'final submit uploads remaining note and closes');
    assert.equal(f.db.query('SELECT id FROM preaching_events WHERE sermon_id = ?', [createdSermonsAfterFail[0].id]).length, 1);
    assert.equal(f.db.query('SELECT id FROM sermon_versions WHERE sermon_id = ?', [createdSermonsAfterFail[0].id]).length, 2, 'PDF + Note B saved without duplicates');

    // Saving routes to the sermon page, which renders after the toast. Let that render finish before the document goes away.
    await until(() => current.includes(createdSermonsAfterFail[0].id) && /Preaching history/.test(textOf(dom.root)), 'landed on the saved sermon page');
    await app.idle();
  } finally {
    // The save refreshes the page after the toast. Let that and any pending timers finish before the globals go away.
    await app?.idle().catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 0));
    f.db.close();
    delete globalThis.document;
  }
});
