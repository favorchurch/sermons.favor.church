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
  defaultPreachingDate,
  isNearExactMatch,
  manilaToday,
  mostRecentSunday,
  normalizeTitle,
  parseGoogleDocInput,
  resolveInitialPlaceId,
  resolveNotesFeatures,
  validateDocxFile,
  validatePdfFile
} = await import(J('add-preaching-model.js'));

const { buildTitleGroups, rankSermons, sermonRowMeta } = await import(J('sermon-picker-model.js'));
const { ApiError, createApi } = await import(J('api.js'));
const { createApp } = await import(J('app.js'));
const { hrefFor, sermonHref } = await import(J('router.js'));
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
    fetchImpl: (path, init = {}) => (f.requests ??= []).push(`${init.method || 'GET'} ${path}`) && handleRequest(new Request(origin + path, {
      method: init.method || 'GET',
      headers: { ...init.headers, cookie: `${SESSION_COOKIE}=${f.tokens[actor]}`, ...(['GET', 'HEAD'].includes(init.method || 'GET') ? {} : { origin }) },
      body: init.body
    }), f.env)
  });
}

async function mountApp(f, actor = 'owner', { hash = '#/library', layout = 'a', today = '2026-12-08', features = null, api = realApi(f, actor) } = {}) {
  if (layout) f.db.execute('UPDATE user_accounts SET layout_theme = ? WHERE id = ?', [layout, ids[actor]]);
  const document = new FakeDocument();
  document.documentElement = new FakeElement(document, 'html');
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div') };
  document.body.append(dom.header, dom.root);
  let current = hash;
  const app = createApp({
    api,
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
    // This person's own last preaching was at Harbor Chapel: that is what the form prefills.
    assert.equal((await f.call('POST', f.w(`/sermons/${ids.sermon1}/events`), 'editor', { preached_on: '2025-05-04', place_id: ids.place1 })).status, 201);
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

    // Prefilled date (most recent Sunday = 2026-12-06) at once, and the last-used location once the server has answered
    assert.equal(one(dialog, e => e.getAttribute('name') === 'preached_on').value, '2026-12-06');
    await until(() => one(dialog, e => e.getAttribute('name') === 'place_id').value === ids.place1, 'last-used location prefilled');
    assert.equal(locationBox(dialog).value, 'Harbor Chapel');
    assert.ok(f.requests.some(r => r === `GET /api/workspaces/${ids.w1}/places/last-used`), 'read from the server, not browser storage');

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
    const banner = one(dialog, e => e.hasAttribute('data-adding-to'));
    const savedHint = one(dialog, e => e.hasAttribute('data-saved-notes-hint'));
    // The sermons to match come from the sermon-choices endpoint, so typing waits for them if it must.
    await until(() => {
      titleInput.value = 'Alpha Hpoe Sermon';
      titleInput.dispatch('input');
      return !banner.hasAttribute('hidden');
    }, 'sermon choices loaded and typo matched');
    assert.ok(f.requests.some(r => r.startsWith(`GET /api/workspaces/${ids.w1}/sermon-choices`)));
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
    f.env.GOOGLE_DOCS_NOTES = 'true';
    f.env.GOOGLE_DRIVE_NOTES = 'true';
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
    await until(() => !dlg.open && /Preaching saved with 5 notes/.test(textOf(domOn.toast)), 'form saved, then its 5 notes uploaded');
    await until(() => domOn.app.state.phase === 'ready' && /All Notes Preaching/.test(textOf(domOn.root)), 'detail settled after save');
    const createdSermon = f.db.query("SELECT id FROM sermons WHERE title = 'All Notes Preaching'")[0];
    assert.ok(createdSermon, 'new sermon created');
    const createdEvent = f.db.query('SELECT id FROM preaching_events WHERE sermon_id = ?', [createdSermon.id]);
    assert.equal(createdEvent.length, 1);
    const saved = f.db.query('SELECT kind, label, google_document_id FROM preaching_notes WHERE event_id = ? ORDER BY created_at, rowid', [createdEvent[0].id]);
    assert.deepEqual(saved.map(n => n.kind), ['pdf', 'text', 'google_doc', 'google_doc', 'drive'], 'every kind is a note on the preaching, in the order added');
    assert.deepEqual(saved.map(n => n.label).slice(0, 2), ['handout.pdf', 'Pasted notes']);
    assert.equal(saved[4].google_document_id, '1AbCdEfGhIjKlMnOpQr');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_versions WHERE sermon_id = ?', [createdSermon.id])[0].n, 0, 'notes are not versions any more');
    // The sermon page lists the saved notes, so "saved with 5 notes" is not contradicted by an empty page.
    const savedNotes = one(domOn.root, e => e.hasAttribute('data-saved-notes'));
    assert.match(textOf(savedNotes), /Notes\s*\(5\)/);
    assert.equal(all(savedNotes, e => e.hasAttribute('data-note-id')).length, 5);
    assert.match(textOf(savedNotes), /handout\.pdf/);
    assert.match(textOf(savedNotes), /Google Doc/);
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
    await until(() => {
      titleInput.value = 'Alpha';
      titleInput.dispatch('input');
      return all(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).length === 1;
    }, 'sermon choices loaded');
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
  assert.match(appCss, /@media \(max-width: 720px\)\s*\{\s*html\[data-layout\] \.workspace-bar \.workspace-crumb-nav > \.crumb-link\s*\{[^}]*flex:\s*0 1 auto;[^}]*text-overflow:\s*ellipsis/, 'phone breadcrumb shrinks the workspace and location names so the page label stays on the row');
  assert.match(otherCss, /html\[data-layout="a"\] \.dialog \.notes-btn,\s*html\[data-layout="c"\] \.dialog \.notes-btn\b/, 'other.css scopes .notes-btn inside .dialog to beat generic button padding');
  assert.match(otherCss, /html\[data-layout="a"\] :is\(\.search-page, \.settings, \.dialog, \.state-form\) \.field \.combo-control input\.combo-input,\s*html\[data-layout="c"\] :is\(\.search-page, \.settings, \.dialog, \.state-form\) \.field \.combo-control input\.combo-input\s*\{\s*padding-right:\s*44px;\s*\}/, 'other.css combo-input padding-right beats .field input padding rule specificity');
  assert.match(appCss, /main:has\(\.latest-float\)\s*\{[^}]*padding-right:\s*336px/, 'desktop Original layout reserves room on the right for Recent sermons float');
  assert.match(layoutCss, /html\[data-layout="a"\] main:has\(\.latest-float\),\s*html\[data-layout="c"\] main:has\(\.latest-float\)\s*\{\s*padding-right:\s*336px/, 'desktop layouts A and C reserve room on the right for Recent sermons float');
  assert.match(appCss, /\.latest-float\[data-open=true\] \.lf-bar\s*\{\s*display:\s*none;\s*\}/, 'mobile sheet hides duplicate collapsed bar while open');
});

test('owner tag remove buttons are 44x44px tap targets that fit inside a 44px chip', () => {
  const appCss = readFileSync(join(root, 'public/assets/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = selector => {
    const found = [...appCss.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(m => m[1].trim() === selector);
    assert.ok(found, `app.css has a rule for ${selector}`);
    return Object.fromEntries(found[2].split(';').map(d => d.split(/:(.*)/s).map(s => s?.trim())).filter(([k]) => k));
  };
  const px = value => Number.parseFloat(value);
  const button = rule('.chip-remove');
  assert.equal(button['box-sizing'], 'border-box');
  for (const prop of ['width', 'height', 'min-width', 'min-height']) assert.equal(px(button[prop]), 44, `.chip-remove ${prop} is 44px`);
  // The icon stays small: the padded content box is what is left of the 44px box.
  assert.ok(44 - 2 * px(button.padding) >= 12 && 44 - 2 * px(button.padding) <= 24, 'the visible icon area stays small');
  // The negative vertical margins cancel the chip's 3px padding and 1px border, so the chip itself is 44px tall, not taller.
  const [top, , bottom] = button.margin.split(/\s+/).map(px);
  assert.equal(44 + top + bottom + 2 * (3 + 1), 44, 'a chip holding the button is exactly 44px tall');
  const chip = rule(':is(.chip, .chip-tag):has(> .chip-remove)');
  assert.equal(px(chip['min-height']), 44);
});

// ---------------------------------------------------------------- wired to the real APIs

const openAdd = (dom, { hash = null } = {}) => {
  if (hash) dom.go(hash);
  one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
  return one(dom.document.body, e => e.tag === 'dialog' && e.open);
};
const submitForm = dialog => one(dialog, e => e.tag === 'form').dispatch('submit');
const field = (dialog, name) => one(dialog, e => e.getAttribute('name') === name);
const locationBox = dialog => one(dialog, e => e.getAttribute('role') === 'combobox' && String(e.getAttribute('id')).startsWith('f-place_id'));
/** The save has finished its follow-up: the app is on the sermon's own page (a route change would close the next dialog). */
const landed = (dom, sermonId) => until(() => dom.hash().includes(sermonId) && /Preaching history/.test(textOf(dom.root)), 'landed on the sermon page');
const sermonCount = f => f.db.query('SELECT COUNT(*) AS n FROM sermons WHERE workspace_id = ?', [ids.w1])[0].n;

test('Add preaching: an auto-linked title attaches to that sermon, no match creates one, and Different sermon reverts to create-or-pick', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08' });

    // 1. A near-exact title links to the existing sermon: its preaching is added there and no sermon is created.
    let dialog = openAdd(dom);
    const banner = () => one(dialog, e => e.hasAttribute('data-adding-to'));
    await until(() => {
      field(dialog, 'title').value = 'Alpha Hpoe Sermon';
      field(dialog, 'title').dispatch('input');
      return !banner().hasAttribute('hidden');
    }, 'auto-link');
    submitForm(dialog);
    await until(() => !dialog.open && /Preaching saved\./.test(textOf(dom.toast)), 'linked save');
    assert.equal(sermonCount(f), 1, 'a linked title never creates a sermon');
    const linked = f.db.query('SELECT sermon_id, preached_on, date_precision FROM preaching_events WHERE preached_on = ?', ['2026-12-06']);
    assert.deepEqual(linked.map(r => ({ ...r })), [{ sermon_id: ids.sermon1, preached_on: '2026-12-06', date_precision: 'exact' }]);

    // 2. A title with no match creates the sermon and attaches the preaching to it.
    await landed(dom, ids.sermon1);
    dialog = openAdd(dom, { hash: '#/library' });
    await until(() => f.requests.filter(r => r.includes('/sermon-choices')).length >= 2, 'choices requested');
    field(dialog, 'title').value = 'Brand New Message';
    field(dialog, 'title').dispatch('input');
    assert.equal(banner().hasAttribute('hidden'), true);
    submitForm(dialog);
    await until(() => !dialog.open && sermonCount(f) === 2, 'created save');
    const created = f.db.query("SELECT id FROM sermons WHERE title = 'Brand New Message'")[0];
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [created.id])[0].n, 1);

    // 3. Different sermon drops the auto-link: saving creates a sermon with the typed title instead of attaching.
    await landed(dom, created.id);
    dialog = openAdd(dom, { hash: '#/library' });
    await until(() => {
      field(dialog, 'title').value = 'Alpha Hope Sermon';
      field(dialog, 'title').dispatch('input');
      return !banner().hasAttribute('hidden');
    }, 'auto-link again');
    one(dialog, e => e.getAttribute('data-action') === 'clear-sermon-link').dispatch('click');
    assert.equal(banner().hasAttribute('hidden'), true);
    submitForm(dialog);
    await until(() => !dialog.open && sermonCount(f) === 3, 'different sermon save');
    const twins = f.db.query("SELECT id FROM sermons WHERE title = 'Alpha Hope Sermon' ORDER BY created_at, rowid");
    assert.equal(twins.length, 2);
    const newTwin = twins.find(s => s.id !== ids.sermon1);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [newTwin.id])[0].n, 1, 'the preaching went to the new sermon');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [ids.sermon1])[0].n, 2, 'and not to the one that was dismissed');
    await landed(dom, newTwin.id);
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Add preaching: a note that fails keeps the preaching, names the note, and Retry uploads only what is left', async () => {
  const f = await fixture();
  try {
    f.env.PRIVATE_PDFS = { data: new Map(), async head(k) { return this.data.has(k) ? { key: k } : null; }, async put(k, v) { this.data.set(k, v); }, async get(k) { return this.data.get(k) || null; }, async delete(k) { this.data.delete(k); } };
    // The page believes Google Docs is on, but the server has it switched off, so the link note is refused.
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08', features: { googleDocs: true, googleDrive: false } });
    const dialog = openAdd(dom);
    field(dialog, 'title').value = 'Retry Notes Sunday';
    one(dialog, e => e.getAttribute('data-action') === 'toggle-paste-note').dispatch('click');
    field(dialog, 'pasted_notes_draft').value = 'Opening outline.';
    one(dialog, e => e.getAttribute('data-action') === 'commit-paste-note').dispatch('click');
    const link = field(dialog, 'google_doc_url');
    link.value = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr2/edit';
    one(dialog, e => e.getAttribute('data-action') === 'add-gdoc-note').dispatch('click');
    assert.equal(all(dialog, e => e.hasClass('notes-pending-item')).length, 2);

    submitForm(dialog);
    const submit = one(dialog, e => e.getAttribute('data-action') === 'submit');
    await until(() => /Retry failed notes/.test(textOf(submit)), 'retry offered');
    assert.equal(dialog.open, true, 'the dialog stays open so the failure can be seen');
    assert.doesNotMatch(textOf(dom.toast), /saved with/i, 'no success toast while a note is still failing');
    assert.match(textOf(dialog), /Notes attach to this preaching/);
    assert.doesNotMatch(textOf(dialog), /new versions/, 'notes are not described as versions');
    const errorBox = one(dialog, e => e.hasClass('form-error'));
    assert.match(textOf(errorBox), /Preaching saved\. 1 note could not be uploaded: Google Doc \(Google Docs and Drive notes are not set up/);
    const failedItem = one(dialog, e => e.hasClass('notes-pending-item'));
    assert.equal(all(dialog, e => e.hasClass('notes-pending-item')).length, 1, 'the pasted note went up and left the list');
    assert.match(textOf(failedItem), /Google Doc/);
    assert.match(textOf(one(failedItem, e => e.hasAttribute('data-note-error'))), /Not uploaded: .*not set up/);
    const eventsAfterFirst = f.db.query('SELECT id FROM preaching_events WHERE preached_on = ?', ['2026-12-06']);
    assert.equal(eventsAfterFirst.length, 1, 'the preaching exists');
    assert.equal(f.db.query('SELECT kind FROM preaching_notes WHERE event_id = ?', [eventsAfterFirst[0].id]).length, 1);
    assert.equal(field(dialog, 'title').hasAttribute('disabled'), true, 'the preaching fields are locked once it is saved');
    assert.equal(field(dialog, 'preached_on').hasAttribute('disabled'), true);

    // Retry while it still fails: nothing is logged or uploaded twice.
    submitForm(dialog);
    await until(() => !submit.hasAttribute('disabled') && /not set up/.test(textOf(errorBox)), 'second failure shown');
    assert.equal(f.db.query('SELECT id FROM preaching_events WHERE preached_on = ?', ['2026-12-06']).length, 1, 'retry never logs the preaching again');
    assert.equal(sermonCount(f), 2, 'and never creates a second sermon');
    assert.equal(f.db.query('SELECT kind FROM preaching_notes WHERE event_id = ?', [eventsAfterFirst[0].id]).length, 1);

    // The server is fixed: Retry uploads the one note that was left, and the dialog closes.
    f.env.GOOGLE_DOCS_NOTES = 'true';
    submitForm(dialog);
    await until(() => !dialog.open && /Preaching saved with 2 notes\./.test(textOf(dom.toast)), 'retry succeeded: the earlier note and this one');
    assert.deepEqual(f.db.query('SELECT kind FROM preaching_notes WHERE event_id = ? ORDER BY created_at, rowid', [eventsAfterFirst[0].id]).map(n => n.kind), ['text', 'google_doc']);
    assert.equal(f.db.query('SELECT id FROM preaching_events WHERE preached_on = ?', ['2026-12-06']).length, 1);
    await landed(dom, f.db.query("SELECT id FROM sermons WHERE title = 'Retry Notes Sunday'")[0].id);
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Add preaching: removing the failed note turns Retry into Finish, and closing early reports the missing note', async () => {
  const f = await fixture();
  try {
    f.env.PRIVATE_PDFS = { data: new Map(), async head(k) { return this.data.has(k) ? { key: k } : null; }, async put(k, v) { this.data.set(k, v); }, async get(k) { return this.data.get(k) || null; }, async delete(k) { this.data.delete(k); } };
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const attachBadDocx = dialog => {
      const input = field(dialog, 'docx');
      input.files = [new File(['this is not a zip file'], 'draft.docx', { type: docx })];
      input.dispatch('change');
    };
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08' });

    let dialog = openAdd(dom);
    field(dialog, 'title').value = 'Finish Sunday';
    attachBadDocx(dialog);
    submitForm(dialog);
    let submit = one(dialog, e => e.getAttribute('data-action') === 'submit');
    await until(() => /Retry failed notes/.test(textOf(submit)), 'docx refused');
    assert.match(textOf(one(dialog, e => e.hasClass('form-error'))), /draft\.docx \(That file is not a Word \(\.docx\) document\./);
    one(dialog, e => e.getAttribute('data-action') === 'remove-note').dispatch('click');
    assert.equal(all(dialog, e => e.hasClass('notes-pending-item')).length, 0);
    assert.match(textOf(submit), /Finish/);
    submitForm(dialog);
    await until(() => !dialog.open && /Preaching saved\./.test(textOf(dom.toast)), 'finished with no notes');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_notes').map(r => r.n)[0], 0);
    assert.equal(f.db.query('SELECT id FROM preaching_events WHERE preached_on = ?', ['2026-12-06']).length, 1);
    await landed(dom, f.db.query("SELECT id FROM sermons WHERE title = 'Finish Sunday'")[0].id);

    // Closing with the note still waiting keeps the preaching and says that the note did not upload.
    dialog = openAdd(dom, { hash: '#/library' });
    field(dialog, 'title').value = 'Closed Early Sunday';
    attachBadDocx(dialog);
    submitForm(dialog);
    submit = one(dialog, e => e.getAttribute('data-action') === 'submit');
    await until(() => /Retry failed notes/.test(textOf(submit)), 'docx refused again');
    one(dialog, e => e.getAttribute('data-action') === 'cancel').dispatch('click');
    await until(() => /1 note did not upload/.test(textOf(dom.toast)), 'early close reported');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title = 'Closed Early Sunday'")[0].n, 1, 'the preaching and its sermon are kept');
    await settle(); await settle(); await settle(); // the refresh that follows the close
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Add preaching: the last-used location fills in unless a place is given or the person has already chosen one', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.call('POST', f.w(`/sermons/${ids.sermon1}/events`), 'editor', { preached_on: '2025-05-04', place_id: ids.place1 })).status, 201);
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08' });

    // The person picks No location before the server's answer arrives: their choice stands.
    let dialog = openAdd(dom);
    locationBox(dialog).dispatch('click');
    one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-value') === '').dispatch('click');
    await settle(); await settle(); await settle();
    assert.equal(field(dialog, 'place_id').value, '', 'a choice made first is never overwritten');
    one(dialog, e => e.getAttribute('data-action') === 'cancel').dispatch('click');

    // An explicit No location context is respected, and the server is not even asked.
    const before = f.requests.filter(r => r.includes('/places/last-used')).length;
    dialog = openAdd(dom, { hash: '#/locations/none' });
    await settle(); await settle();
    assert.equal(field(dialog, 'place_id').value, '');
    assert.equal(f.requests.filter(r => r.includes('/places/last-used')).length, before);
    one(dialog, e => e.getAttribute('data-action') === 'cancel').dispatch('click');

    // Another person with no history of their own gets no prefill.
    const other = await mountApp(f, 'admin', { hash: '#/library', today: '2026-12-08' });
    dialog = openAdd(other);
    await settle(); await settle(); await settle();
    assert.equal(field(dialog, 'place_id').value, '', 'last-used is per person');
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('the date prefill is the most recent Sunday in Asia/Manila: Sunday itself, mid-week, and across midnight in Manila', () => {
  const at = iso => new Date(iso);
  assert.equal(defaultPreachingDate(at('2026-12-06T04:00:00Z')), '2026-12-06', 'Sunday itself (noon in Manila)');
  assert.equal(defaultPreachingDate(at('2026-12-09T10:00:00Z')), '2026-12-06', 'mid-week (Wednesday)');
  assert.equal(defaultPreachingDate(at('2026-12-10T02:00:00Z')), '2026-12-06', 'Thursday');
  assert.equal(defaultPreachingDate(at('2026-12-12T15:59:59Z')), '2026-12-06', 'Saturday 23:59:59 in Manila is still the previous Sunday');
  assert.equal(defaultPreachingDate(at('2026-12-12T16:00:00Z')), '2026-12-13', 'Sunday 00:00 in Manila is already Sunday');
  assert.equal(defaultPreachingDate(at('2026-12-05T17:00:00Z')), '2026-12-06', 'still Saturday in UTC, already Sunday in Manila');
  assert.equal(defaultPreachingDate(at('2026-12-06T15:59:59Z')), '2026-12-06', 'Sunday 23:59:59 in Manila');
  assert.equal(defaultPreachingDate(at('2026-12-06T16:00:00Z')), '2026-12-06', 'Monday 00:00 in Manila goes back to that Sunday');
  assert.equal(manilaToday(at('2026-12-31T16:00:00Z')), '2027-01-01', 'across the new year');
  assert.equal(defaultPreachingDate(at('2027-01-02T00:00:00Z')), '2026-12-27', 'the Sunday may be in the previous year');
  const main = readFileSync(J('main.js'), 'utf8');
  assert.match(main, /today: \(\) => manilaToday\(\)/, 'the app clock is the Manila day, not the browser\'s');
  assert.doesNotMatch(main, /localToday/);
});

test('every sermon chooser reads the sermon-choices endpoint: Merge into lists a sermon the library had not loaded', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: sermonHref(ids.sermon1), today: '2026-12-08' });
    await until(() => dom.app.state.phase === 'ready' && all(dom.root, e => e.getAttribute('data-action') === 'merge-sermon').length === 1, 'sermon page');
    const extra = 'c0000000-0000-4000-8000-0000000000c9';
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [extra, ids.w1, 'Added After Load']);
    assert.ok(!dom.app.state.items.some(s => s.id === extra), 'the library list does not have it');
    one(dom.root, e => e.getAttribute('data-action') === 'merge-sermon').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const input = one(dialog, e => e.getAttribute('data-sermon-picker') === 'choose');
    await until(() => {
      input.dispatch('focus');
      return all(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === extra).length === 1;
    }, 'merge candidates loaded from sermon-choices');
    assert.ok(f.requests.some(r => r.startsWith(`GET /api/workspaces/${ids.w1}/sermon-choices`)));
    assert.equal(all(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).length, 0, 'the sermon being merged is never offered');
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

for (const layout of ['a', 'original']) {
  test(`sermon page (${layout}): owners see a remove control on generated tags and can edit detected Scripture; everyone else cannot`, async () => {
    const f = await fixture();
    try {
      f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(['grace', 'hope']), ids.sermon1]);
      const open = async actor => {
        const dom = await mountApp(f, actor, { hash: sermonHref(ids.sermon1), today: '2026-12-08', layout });
        await until(() => dom.app.state.phase === 'ready' && /Alpha Hope Sermon/.test(textOf(dom.root)), 'sermon page');
        return dom;
      };
      for (const actor of ['editor', 'admin', 'viewer']) {
        const dom = await open(actor);
        assert.equal(all(dom.root, e => e.getAttribute('data-action') === 'remove-tag').length, 0, `${actor}: no remove control`);
        assert.equal(all(dom.root, e => e.getAttribute('data-action') === 'edit-scripture').length, 0, `${actor}: no Scripture editor`);
        assert.match(textOf(dom.root), /grace/, `${actor} still sees the tags`);
      }

      const dom = await open('owner');
      assert.deepEqual(all(dom.root, e => e.getAttribute('data-action') === 'remove-tag').map(e => e.getAttribute('aria-label')), ['Remove tag grace', 'Remove tag hope']);
      one(dom.root, e => e.getAttribute('data-action') === 'remove-tag' && e.getAttribute('data-tag') === 'grace').dispatch('click');
      await until(() => /Tag “grace” removed/.test(textOf(dom.toast)) && !/grace/.test(textOf(dom.root)), 'tag removed');
      assert.deepEqual(JSON.parse(f.db.query('SELECT tags_json FROM sermons WHERE id = ?', [ids.sermon1])[0].tags_json), ['hope']);
      assert.deepEqual(f.auditActions().slice(-1), ['sermon.update']);

      one(dom.root, e => e.getAttribute('data-action') === 'edit-scripture').dispatch('click');
      const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
      assert.equal(field(dialog, 'scripture_references').value, 'John 3:16');
      field(dialog, 'scripture_references').value = 'Romans 8:1-4\nJohn 3:16';
      submitForm(dialog);
      await until(() => !dialog.open && /Romans 8:1-4/.test(textOf(dom.root)), 'Scripture saved');
      assert.deepEqual(f.db.query('SELECT reference_text FROM sermon_scripture_refs WHERE sermon_id = ? ORDER BY position', [ids.sermon1]).map(r => r.reference_text), ['Romans 8:1-4', 'John 3:16']);
      assert.deepEqual(JSON.parse(f.db.query('SELECT tags_json FROM sermons WHERE id = ?', [ids.sermon1])[0].tags_json), ['hope'], 'editing Scripture leaves the tags alone');
    } finally {
      f.db.close();
      delete globalThis.document;
    }
  });
}

test('Docs & Privacy lists its sermons from the sermon-choices endpoint too', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08' });
    const extra = 'c0000000-0000-4000-8000-0000000000c8';
    f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [extra, ids.w1, 'Docs Only Newcomer']);
    dom.go(hrefFor({ name: 'settings', section: 'docs' })); // the library list was loaded before the insert
    assert.ok(!dom.app.state.items.some(s => s.id === extra));
    const input = one(dom.root, e => e.getAttribute('data-sermon-picker') === 'choose');
    await until(() => {
      input.dispatch('focus');
      return all(dom.root, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === extra).length === 1;
    }, 'docs picker rows from sermon-choices');
    assert.ok(f.requests.some(r => r.startsWith(`GET /api/workspaces/${ids.w1}/sermon-choices`)));
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Add preaching: when the sermon list cannot be loaded the form says so and saving adds a new sermon', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    const api = { ...real, get: path => (/\/sermon-choices/.test(path) ? Promise.reject(new Error('down')) : real.get(path)) };
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08', api });
    const dialog = openAdd(dom);
    const notice = one(dialog, e => e.hasAttribute('data-choices-notice'));
    await until(() => !notice.hasAttribute('hidden'), 'notice shown');
    assert.match(textOf(notice), /could not be loaded, so this title is not matched/);
    field(dialog, 'title').value = 'Typed Without Matching';
    submitForm(dialog);
    await until(() => !dialog.open, 'saved');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title = 'Typed Without Matching'")[0].n, 1);
    await landed(dom, f.db.query("SELECT id FROM sermons WHERE title = 'Typed Without Matching'")[0].id);
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Google Drive notes need a real picker adapter: without one the control is off, says why, and nothing is invented', async () => {
  assert.deepEqual(resolveNotesFeatures({ googleDocs: true, googleDrive: true }), {
    googleDocs: true,
    googleDrive: false,
    disabledReason: 'Choosing a file from Google Drive is not available in this workspace yet.'
  });
  assert.equal(resolveNotesFeatures({ googleDocs: true, googleDrive: true, pickDriveFile: async () => null }).googleDrive, true);
  assert.equal(resolveNotesFeatures({ googleDocs: false, googleDrive: true, pickDriveFile: async () => null }).googleDrive, true, 'the adapter and the flag are what Drive needs');
  assert.equal(resolveNotesFeatures({ googleDocs: true, googleDrive: false, pickDriveFile: async () => null }).googleDrive, false, 'an adapter alone does not turn Drive on');

  const f = await fixture();
  try {
    f.env.GOOGLE_DOCS_NOTES = 'true';
    f.env.GOOGLE_DRIVE_NOTES = 'true';
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08', features: { googleDocs: true, googleDrive: true } });
    const dialog = openAdd(dom);
    const driveBtn = one(dialog, e => e.getAttribute('data-action') === 'pick-drive-note');
    assert.equal(driveBtn.hasAttribute('disabled'), true);
    assert.equal(driveBtn.getAttribute('aria-disabled'), 'true');
    assert.match(textOf(one(dialog, e => e.hasAttribute('data-notes-disabled-reason'))), /Google Drive is not available/);
    assert.equal(one(dialog, e => e.getAttribute('data-action') === 'add-gdoc-note').hasAttribute('disabled'), false, 'Google Docs links still work');
    driveBtn.dispatch('click');
    await settle();
    assert.equal(all(dialog, e => e.hasClass('notes-pending-item')).length, 0, 'no Drive file is made up');
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});

test('Add preaching: a note the server stored but whose response was lost is not added twice when Retry sends it again', async () => {
  const f = await fixture();
  try {
    f.env.PRIVATE_PDFS = { data: new Map(), async head(k) { return this.data.has(k) ? { key: k } : null; }, async put(k, v) { this.data.set(k, v); }, async get(k) { return this.data.get(k) || null; }, async delete(k) { this.data.delete(k); } };
    f.env.GOOGLE_DOCS_NOTES = 'true';
    const real = realApi(f, 'editor');
    const keys = [];
    // The first attempt of every note reaches the server and is stored, but the answer never gets back.
    const api = {
      ...real,
      postBinary: async (path, body, type, options) => {
        const first = !keys.includes(options.headers['idempotency-key']);
        keys.push(options.headers['idempotency-key']);
        const result = await real.postBinary(path, body, type, options);
        if (first) throw new ApiError(0, 'network');
        return result;
      },
      post: async (path, body, options) => {
        if (!/\/notes$/.test(path)) return real.post(path, body, options);
        const first = !keys.includes(options.headers['idempotency-key']);
        keys.push(options.headers['idempotency-key']);
        const result = await real.post(path, body, options);
        if (first) throw new ApiError(0, 'network');
        return result;
      }
    };
    const dom = await mountApp(f, 'editor', { hash: '#/library', today: '2026-12-08', features: { googleDocs: true, googleDrive: false }, api });
    const dialog = openAdd(dom);
    field(dialog, 'title').value = 'Lost Response Sunday';
    one(dialog, e => e.getAttribute('data-action') === 'toggle-paste-note').dispatch('click');
    field(dialog, 'pasted_notes_draft').value = 'Outline that must be saved once.';
    one(dialog, e => e.getAttribute('data-action') === 'commit-paste-note').dispatch('click');
    field(dialog, 'google_doc_url').value = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr2/edit';
    one(dialog, e => e.getAttribute('data-action') === 'add-gdoc-note').dispatch('click');

    submitForm(dialog);
    const submit = one(dialog, e => e.getAttribute('data-action') === 'submit');
    await until(() => /Retry failed notes/.test(textOf(submit)), 'both uploads reported as failed');
    const event = f.db.query("SELECT e.id FROM preaching_events e JOIN sermons s ON s.id = e.sermon_id WHERE s.title = 'Lost Response Sunday'")[0];
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_notes WHERE event_id = ?', [event.id])[0].n, 2, 'the server did store both');
    assert.equal(all(dialog, e => e.hasClass('notes-pending-item')).length, 2, 'and the page, which never heard back, still lists both');

    submitForm(dialog);
    await until(() => !dialog.open && /Preaching saved with 2 notes\./.test(textOf(dom.toast)), 'retry completes');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_notes WHERE event_id = ?', [event.id])[0].n, 2, 'the retry added nothing');
    assert.deepEqual(f.db.query('SELECT kind FROM preaching_notes WHERE event_id = ? ORDER BY created_at, rowid', [event.id]).map(n => n.kind), ['text', 'google_doc']);
    assert.equal(keys.length, 4);
    assert.equal(new Set(keys).size, 2, 'each note kept its own key across the retry');
    assert.ok(keys.every(k => /^[A-Za-z0-9_-]{8,128}$/.test(k)));
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'note.create'")[0].n, 2, 'and audited once each');
    await landed(dom, f.db.query("SELECT id FROM sermons WHERE title = 'Lost Response Sunday'")[0].id);
  } finally {
    f.db.close();
    delete globalThis.document;
  }
});
