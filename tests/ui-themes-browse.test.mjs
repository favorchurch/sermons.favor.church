import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

class FakeText {
  constructor(text) { this.text = String(text); this.nodeType = 3; this.parent = null; }
  get textContent() { return this.text; }
}

class FakeElement {
  constructor(tag, doc) {
    this.tag = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.attrs = new Map();
    this.children = [];
    this.listeners = {};
    this.nodeType = 1;
    this.parent = null;
    this.style = { setProperty: (name, value) => { (this.styles ||= {})[name] = value; } };
    this._value = undefined;
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  hasClass(name) { return (this.attrs.get('class') || '').split(/\s+/).includes(name); }
  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? new FakeText(node) : node;
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  dispatch(type, event = {}) {
    const ev = { target: this, prevented: false, preventDefault() { this.prevented = true; }, ...event };
    for (const handler of this.listeners[type] || []) handler(ev);
    return ev;
  }
  get value() { return this._value ?? this.getAttribute('value') ?? ''; }
  set value(v) { this._value = String(v); }
  focus() { this.doc.activeElement = this; }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (sel.startsWith('.') ? cur.hasClass(sel.slice(1)) : cur.tag === sel) return cur;
      cur = cur.parent;
    }
    return null;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    return findAll(this, node => {
      if (sel.startsWith('#')) return node.getAttribute('id') === sel.slice(1);
      if (sel.startsWith('.')) return node.hasClass(sel.slice(1));
      const attr = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(sel);
      if (attr) return attr[2] === undefined ? node.hasAttribute(attr[1]) : node.getAttribute(attr[1]) === attr[2];
      return node.tag === sel.toLowerCase();
    });
  }
  get textContent() { return this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this.children = [new FakeText(v)]; }
}

function installFakeDom(layout = 'a') {
  const doc = {
    title: '',
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(_ns, tag) { return new FakeElement(tag, doc); },
    createTextNode(text) { return new FakeText(text); }
  };
  doc.documentElement = new FakeElement('html', doc);
  if (layout !== null) doc.documentElement.setAttribute('data-layout', layout);
  doc.body = new FakeElement('body', doc);
  doc.documentElement.append(doc.body);
  doc.activeElement = doc.body;
  globalThis.document = doc;
  return doc;
}

function findAll(node, predicate) {
  return node.children.flatMap(child => child.nodeType === 1 ? [...(predicate(child) ? [child] : []), ...findAll(child, predicate)] : []);
}

function findOne(node, predicate, message = 'expected element') {
  const matches = findAll(node, predicate);
  assert.ok(matches.length >= 1, message);
  return matches[0];
}

const sampleItems = [
  {
    id: 'c1000000-0000-4000-8000-000000000001',
    title: 'Walking on Water',
    series_name: 'Enough',
    scripture_references: ['Matthew 14:22-33'],
    tags: ['faith', 'courage'],
    created_at: '2026-09-01 09:00:00',
    archived_at: null,
    version_count: 2,
    preachCount: 2,
    last: { date: '2026-11-22', precision: 'exact' }
  },
  {
    id: 'c1000000-0000-4000-8000-000000000002',
    title: 'The Shepherd Who Stays',
    series_name: null,
    scripture_references: ['Psalm 23'],
    tags: ['pastoral'],
    created_at: '2026-08-10 09:00:00',
    archived_at: null,
    version_count: 1,
    preachCount: 1,
    last: { date: '2026-08-16', precision: 'exact' }
  },
  {
    id: 'c1000000-0000-4000-8000-000000000003',
    title: 'Archived Message',
    series_name: 'all',
    scripture_references: ['John 3:16'],
    tags: ['gospel'],
    created_at: '2026-07-01 09:00:00',
    archived_at: '2026-10-01 09:00:00',
    version_count: 1,
    preachCount: 1,
    last: { date: '2026-07-12', precision: 'exact' }
  },
  {
    id: 'c1000000-0000-4000-8000-000000000004',
    title: 'Archived Series Opener',
    series_name: 'Enough',
    archived_at: '2026-10-01 09:00:00',
    preachCount: 0
  }
];

const sampleSermon = {
  id: 'c1000000-0000-4000-8000-000000000001',
  title: 'Grace Enough for Today',
  series_name: 'Enough',
  description: 'Series opener on weakness and daily sufficiency.',
  scripture_references: ['2 Corinthians 12:7-10'],
  tags: ['weakness', 'pastoral'],
  created_at: '2026-09-01 09:00:00',
  updated_at: '2026-11-09 10:00:00',
  archived_at: null,
  versions: [
    { id: 'v1', label: 'Original manuscript', source_type: 'google_doc', google_document_id: 'doc1', indexing_state: 'indexed' },
    { id: 'v2', label: 'Short edit (28 min)', source_type: 'pdf', indexing_state: 'not_indexed' },
    { id: 'v3', label: 'External outline', source_type: 'external', source_url: 'https://example.test/outline', indexing_state: 'not_indexed' },
    { id: 'v4', label: 'Unsafe http link', source_type: 'external', source_url: 'http://example.test/insecure', indexing_state: 'not_indexed' }
  ],
  preaching_events: [
    { id: 'e1', preached_on: '2026-11-08', date_precision: 'exact', place_name: 'Riverbend Chapel', occasion: 'Sunday morning', version_id: 'v1' }
  ]
};

test('spineIndex and layoutOf handle determinism, series sharing, and fallback normalization', async () => {
  const { spineIndex } = await import('../public/assets/js/covers.js');
  const { layoutOf } = await import('../public/assets/js/views/covers.js');
  const idxA = spineIndex({ id: '1', title: 'One', series_name: 'Enough' });
  const idxB = spineIndex({ id: '2', title: 'Two', series_name: 'Enough' });
  assert.equal(idxA, idxB, 'sermons in the same series share a spine index');
  assert.ok(Number.isInteger(idxA) && idxA >= 0 && idxA <= 5);
  assert.ok(Number.isInteger(spineIndex({})) && spineIndex({}) >= 0 && spineIndex({}) <= 5);
  assert.equal(spineIndex({ id: 'x', title: 'Only Title' }), spineIndex({ id: 'y', title: 'Only Title' }));
  assert.notEqual(idxA, spineIndex({ series_name: 'Hope' }));
  assert.notEqual(spineIndex({ title: 'Only Title' }), spineIndex({ title: 'Another Title' }));
  assert.notEqual(spineIndex({ id: 'x' }), spineIndex({ id: 'y' }));

  installFakeDom('c');
  try {
    assert.equal(layoutOf(), 'c');
    assert.equal(layoutOf('a'), 'a');
    assert.equal(layoutOf('unknown'), 'original');
  } finally {
    delete globalThis.document;
  }
  installFakeDom(null);
  try {
    assert.equal(layoutOf(), 'original');
  } finally {
    delete globalThis.document;
  }
});

const samplePlaces = [
  { id: 'd1000000-0000-4000-8000-000000000001', display_name: 'Riverbend Chapel', city: 'Manila', country: 'Philippines', cover: 0, has_thumbnail: false, aliases: ['Riverbend Main'], sermon_count: 2, event_count: 3, first_preached_on: '2026-01-11', first_date_precision: 'exact', last_preached_on: '2026-11-22', last_date_precision: 'exact' },
  { id: 'd1000000-0000-4000-8000-000000000002', display_name: 'Lakeside Hall', city: 'Brisbane', country: 'Australia', cover: 1, has_thumbnail: false, aliases: [], sermon_count: 1, event_count: 1, first_preached_on: '2026-08-16', first_date_precision: 'exact', last_preached_on: '2026-08-16', last_date_precision: 'exact' }
];
const sampleFallback = { event_count: 0, sermon_count: 0, eventless_sermon_count: 0, first_preached_on: null, first_date_precision: null, last_preached_on: null, last_date_precision: null };
const sampleEvents = [
  { id: 'e1', sermon_id: sampleItems[0].id, place_id: samplePlaces[0].id, place_name: 'Riverbend Chapel', preached_on: '2026-11-22', date_precision: 'exact' },
  { id: 'e2', sermon_id: sampleItems[0].id, place_id: samplePlaces[0].id, place_name: 'Riverbend Chapel', preached_on: '2026-01-11', date_precision: 'exact' },
  { id: 'e3', sermon_id: sampleItems[1].id, place_id: samplePlaces[1].id, place_name: 'Lakeside Hall', preached_on: '2026-08-16', date_precision: 'exact' }
];

test('Library location directory renders Covers, Quick rows, and Table under layouts A and C with interactive controls and viewer gating', async () => {
  const { libraryPage } = await import('../public/assets/js/views/library.js');
  for (const layout of ['a', 'c']) {
    installFakeDom(layout);
    try {
      for (const view of ['covers', 'rows', 'table']) {
        const state = { layout, workspaceId: 'w1', role: 'owner', items: sampleItems, events: sampleEvents, places: samplePlaces, fallback: sampleFallback, locationQuery: '', locationSort: 'recent' };
        const page = libraryPage({ state, view, announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {} });
        assert.equal(page.getAttribute('data-view'), 'locations');
        const heading = findOne(page, n => n.tag === 'h1', `${layout}/${view} h1`);
        assert.equal(heading.textContent, 'Library');
        assert.equal(findAll(page, n => /calendar/i.test(n.textContent)).length, 0, 'no Calendar option');
        if (view === 'covers') {
          assert.equal(findAll(page, n => n.hasAttribute('data-location-card')).length, 2);
        } else if (view === 'rows') {
          assert.equal(findAll(page, n => n.hasClass('location-quick-row')).length, 2);
        } else {
          const table = findOne(page, n => n.tag === 'table' && n.hasClass('locations-table'));
          const body = findOne(table, n => n.tag === 'tbody');
          assert.deepEqual(findAll(body, n => n.tag === 'a').map(n => n.textContent), ['Riverbend Chapel', 'Lakeside Hall']);
        }
      }

      // Interactive alias search, no-match Clear search, and sort by name.
      const state = { layout, workspaceId: 'w1', role: 'owner', items: sampleItems, events: sampleEvents, places: samplePlaces, fallback: sampleFallback, locationQuery: '', locationSort: 'recent' };
      const coversPage = libraryPage({ state, view: 'covers', announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {} });
      const searchInput = findOne(coversPage, n => n.getAttribute('id') === 'location-search');
      searchInput.value = 'Riverbend Main';
      searchInput.dispatch('input');
      assert.equal(findAll(coversPage, n => n.hasAttribute('data-location-card')).length, 1);

      searchInput.value = 'nomatchxyz';
      searchInput.dispatch('input');
      assert.equal(findAll(coversPage, n => n.hasAttribute('data-location-card')).length, 0);
      assert.ok(findOne(coversPage, n => n.tag === 'svg' && n.hasClass('empty-books-art')));
      const clearBtn = findOne(coversPage, n => n.tag === 'button' && n.textContent === 'Clear search');
      clearBtn.dispatch('click');
      assert.equal(findAll(coversPage, n => n.hasAttribute('data-location-card')).length, 2);

      const sortSelect = findOne(coversPage, n => n.getAttribute('id') === 'location-sort');
      sortSelect.value = 'name';
      sortSelect.dispatch('change');
      assert.deepEqual(
        findAll(coversPage, n => n.hasClass('card-link')).map(n => n.textContent),
        ['Lakeside Hall', 'Riverbend Chapel']
      );

      // Viewer role hides Add preaching, New location, and card edit buttons.
      const viewerPage = libraryPage({
        state: { layout, workspaceId: 'w1', role: 'viewer', items: [], events: [], places: samplePlaces, fallback: sampleFallback, locationQuery: '', locationSort: 'recent' },
        view: 'covers', announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {}
      });
      // The Filters button is a view control, not an edit action.
      assert.equal(findAll(viewerPage, n => n.hasAttribute('data-action') && n.getAttribute('data-action') !== 'open-filters').length, 0);
      assert.equal(findAll(viewerPage, n => n.getAttribute('data-action') === 'open-filters').length, 1, 'a viewer still has the Filters button');
      assert.match(viewerPage.textContent, /View-only access/);
    } finally {
      delete globalThis.document;
    }
  }
});

test('Location history renders Table by default plus Covers and Quick rows under layouts A and C', async () => {
  const { locationHistoryPage } = await import('../public/assets/js/views/location-history.js');
  for (const layout of ['a', 'c']) {
    installFakeDom(layout);
    try {
      for (const view of ['table', 'rows', 'covers']) {
        const state = { layout, role: 'owner', items: sampleItems, events: sampleEvents, places: samplePlaces, fallback: sampleFallback, historyQueries: {} };
        const page = locationHistoryPage({
          location: samplePlaces[0], state, view, announce() {}, setHash() {}, setHistoryView() {}, addPreaching() {}, editLocation() {}
        });
        assert.equal(page.getAttribute('data-view'), 'location-history');
        assert.equal(findOne(page, n => n.tag === 'h1').textContent, 'Riverbend Chapel');
        if (view === 'table') {
          const rows = findAll(findOne(page, n => n.tag === 'tbody'), n => n.tag === 'tr');
          assert.equal(rows.length, 1, 'repeated occasions of one sermon collapse into one row');
          assert.match(rows[0].textContent, /Nov 22, 2026/);
          assert.match(rows[0].textContent, /\+1 earlier/, 'the earlier date sits behind the "+1 earlier" button');
          findOne(rows[0], n => n.hasClass('ch-earlier')).dispatch('click');
          assert.match(findOne(page, n => n.tag === 'tbody').textContent, /Jan 11, 2026/);
        } else if (view === 'rows') {
          assert.equal(findAll(page, n => n.hasClass('ch-row')).length, 1);
        } else {
          assert.equal(findAll(page, n => n.hasClass('sermon-card')).length, 1);
        }
      }
    } finally {
      delete globalThis.document;
    }
  }
});

test('Sermon detail and Find in notes tab render under layouts A and C with action callbacks, viewer/archived states, and version links', async () => {
  const { sermonPage } = await import('../public/assets/js/views/sermon.js');
  const { notesPanel } = await import('../public/assets/js/views/search.js');
  for (const layout of ['a', 'c']) {
    installFakeDom(layout);
    try {
      const calls = [];
      const detail = sermonPage({
        sermon: sampleSermon, role: 'owner', tab: 'details', q: '',
        edit: () => calls.push('edit'),
        logPreaching: () => calls.push('log'),
        archive: () => calls.push('archive'),
        restore: () => calls.push('restore')
      });
      assert.equal(findOne(detail, n => n.tag === 'h1').textContent, 'Grace Enough for Today');
      assert.ok(findOne(detail, n => n.tag === 'svg' && n.hasClass('detail-book-thumb'), `${layout} mini book cover`));
      const tabs = findOne(detail, n => n.hasClass('tab-bar'));
      assert.equal(findOne(tabs, n => n.getAttribute('aria-current') === 'page').textContent, 'Details');

      const logBtn = findOne(detail, n => n.getAttribute('data-action') === 'log');
      assert.ok(logBtn.hasClass('btn-primary'));
      logBtn.dispatch('click');
      findOne(detail, n => n.getAttribute('data-action') === 'edit').dispatch('click');
      findOne(detail, n => n.getAttribute('data-action') === 'archive').dispatch('click');
      assert.deepEqual(calls, ['log', 'edit', 'archive']);

      assert.ok(findOne(detail, n => n.hasClass('panel') && n.hasClass('edge-list-mobile')));
      assert.equal(findAll(detail, n => n.hasClass('version-row')).length, 4);
      // Only google_doc and https:// external versions get .version-link; pdf and http:// do not.
      const links = findAll(detail, n => n.hasClass('version-link'));
      assert.equal(links.length, 2);
      assert.match(links[0].getAttribute('href'), /^https:\/\/docs\.google\.com\/document\/d\/doc1\/edit$/);
      assert.equal(links[1].getAttribute('href'), 'https://example.test/outline');

      // Both tabs show the same action layout (#35 item 12), and Find in notes is the active tab.
      const notes = notesPanel({
        sermon: sampleSermon,
        route: { id: sampleSermon.id, tab: 'notes', q: 'grace' },
        result: {
          phase: 'ready',
          data: {
            versions: [
              { label: 'Original manuscript', source_type: 'google_doc', status: 'matched', match_count: 1, excerpts: [{ text: 'My grace is sufficient.', highlights: [{ start: 3, end: 8 }] }] }
            ]
          }
        },
        announce() {}, find() {}, retry() {}
      });
      const notesPage = sermonPage({
        sermon: sampleSermon, role: 'owner', tab: 'notes', q: 'grace', notes,
        edit() {}, logPreaching() {}, archive() {}, restore() {}
      });
      assert.ok(findOne(notesPage, n => n.hasClass('notes-panel')));
      const notesLogBtn = findOne(notesPage, n => n.getAttribute('data-action') === 'log');
      assert.ok(notesLogBtn.hasClass('btn') && notesLogBtn.hasClass('btn-primary'));
      assert.equal(findOne(notesPage, n => n.hasClass('tab-bar')).querySelector('[aria-current="page"]').textContent, 'Find in notes');
      assert.equal(findOne(notesPage, n => n.tag === 'mark').textContent, 'grace');

      // Archived sermon hides Log preaching, shows Archived pill and Restore button, and handles empty description/events/versions.
      let restored = false;
      const archived = sermonPage({
        sermon: { id: sampleSermon.id, title: 'Old Draft', archived_at: '2026-10-01 00:00:00', versions: [], preaching_events: [] },
        role: 'owner', tab: 'details', q: '',
        edit() {}, logPreaching() {}, archive() {}, restore: () => { restored = true; }
      });
      assert.equal(findAll(archived, n => n.getAttribute('data-action') === 'log').length, 0);
      assert.match(archived.textContent, /Archived/);
      assert.match(archived.textContent, /No description yet\./);
      assert.match(archived.textContent, /No versions attached yet\./);
      findOne(archived, n => n.getAttribute('data-action') === 'restore').dispatch('click');
      assert.equal(restored, true);

      // Viewer role hides all write actions and shows View-only access.
      const viewer = sermonPage({ sermon: sampleSermon, role: 'viewer', tab: 'details', q: '' });
      assert.equal(findAll(viewer, n => n.hasAttribute('data-action')).length, 0);
      assert.match(viewer.textContent, /View-only access/);
    } finally {
      delete globalThis.document;
    }
  }
});

test('Loading, empty, error, denied states and panel render themed states under A and C and original states under Original', async () => {
  const { loadingState, emptyState, errorState, deniedState } = await import('../public/assets/js/views/states.js');
  const { panel } = await import('../public/assets/js/views/panel.js');
  for (const layout of ['a', 'c']) {
    installFakeDom(layout);
    try {
      const loading = loadingState('Loading library…');
      assert.ok(loading.hasClass('skeleton-list') && loading.hasClass('edge-list-mobile'));
      assert.equal(loading.getAttribute('role'), null, 'loading skeleton is not a live region');
      assert.equal(findAll(loading, n => n.hasClass('skeleton-row')).length, 6);

      const actionBtn = document.createElement('button');
      actionBtn.textContent = 'Create first draft';
      const empty = emptyState({ title: 'Nothing here', body: 'Add a sermon.', actions: [actionBtn] });
      assert.ok(empty.hasClass('state-panel'));
      assert.equal(empty.getAttribute('role'), 'status');
      assert.ok(findOne(empty, n => n.tag === 'svg' && n.hasClass('empty-books-art')));
      assert.ok(findOne(empty, n => n.hasClass('state-actions')));

      const err = errorState({ title: 'Could not load', body: 'Try again.' });
      assert.ok(err.hasClass('state-panel-error'));
      assert.equal(err.getAttribute('role'), 'alert');
      assert.equal(findAll(err, n => n.tag === 'svg').length, 0);

      const denied = deniedState({ title: 'No access', body: 'Ask an owner.' });
      assert.ok(denied.hasClass('state-panel'));
      assert.equal(denied.getAttribute('role'), 'alert');
      assert.ok(findOne(denied, n => n.tag === 'svg' && n.hasClass('empty-books-art')));

      let resolveLoad;
      const p = panel({
        label: 'places',
        load: () => new Promise(r => { resolveLoad = r; }),
        render: () => { const el = document.createElement('div'); el.setAttribute('class', 'loaded-ok'); return el; }
      });
      const loadingStatus = n => n.hasClass('muted') && n.getAttribute('role') === 'status';
      assert.ok(findOne(p.node, loadingStatus));
      resolveLoad([]);
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(findAll(p.node, loadingStatus).length, 0);
      assert.ok(findOne(p.node, n => n.hasClass('loaded-ok')));
    } finally {
      delete globalThis.document;
    }
  }

  // Original renders location directory, sermon detail, and original state screens cleanly.
  installFakeDom('original');
  try {
    const { libraryPage } = await import('../public/assets/js/views/library.js');
    const { sermonPage } = await import('../public/assets/js/views/sermon.js');
    const lib = libraryPage({
      state: { layout: 'original', role: 'owner', items: sampleItems, events: sampleEvents, places: samplePlaces, fallback: sampleFallback, locationQuery: '', locationSort: 'recent' },
      view: 'covers', announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {}
    });
    assert.equal(lib.getAttribute('data-view'), 'locations');
    assert.equal(findAll(lib, n => n.hasAttribute('data-location-card')).length, 2);

    const det = sermonPage({ sermon: sampleSermon, role: 'owner', tab: 'details', q: '', edit() {}, logPreaching() {}, archive() {}, restore() {} });
    assert.ok(findOne(det, n => n.hasClass('detail-head')));
    assert.equal(findAll(det, n => n.hasClass('detail-book-thumb')).length, 0);

    const loading = loadingState('Loading…');
    assert.equal(findAll(loading, n => n.hasClass('skeleton-card')).length, 8);
    const empty = emptyState({ title: 'Empty', body: 'None' });
    assert.ok(findOne(empty, n => n.tag === 'img' && n.getAttribute('src') === '/assets/icon.svg'));
  } finally {
    delete globalThis.document;
  }
});

function extractMediaBlock(css, query) {
  const idx = css.indexOf(query);
  assert.ok(idx >= 0, `expected ${query} block`);
  const open = css.indexOf('{', idx);
  let depth = 1;
  for (let i = open + 1; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  assert.fail(`unclosed ${query} block`);
}

test('browse.css is linked in index.html, scopes all selectors, defines responsive & mobile edge-to-edge rules, and browse views contain no emoji or star glyphs', async () => {
  const html = await readFile(join(root, 'public/index.html'), 'utf8');
  assert.match(html, /href="\/assets\/themes\/browse\.css"/);
  const rawCss = await readFile(join(root, 'public/assets/themes/browse.css'), 'utf8');
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

  const tablet = extractMediaBlock(css, '@media (max-width: 1120px)');
  assert.match(tablet, /\.detail-grid[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);

  const railTablet = extractMediaBlock(css, '@media (max-width: 960px)');
  assert.match(railTablet, /html\[data-layout="a"\]\s+\.sermon-row[\s\S]*grid-template-columns:\s*4px\s+minmax\(0,\s*1fr\)\s+18px/);

  const mobile = extractMediaBlock(css, '@media (max-width: 720px)');
  const [, edgeSelectors, edgeRules] = mobile.match(/([^{}]+\.edge-list-mobile[^{}]*)\{([^{}]+)\}/) || [];
  assert.deepEqual(edgeSelectors?.split(',').map(selector => selector.trim()).sort(),
    ['a', 'c'].flatMap(layout => ['.edge-list-mobile', '.notes-panel .version-results'].map(selector => `html[data-layout="${layout}"] ${selector}`)));
  assert.match(edgeRules, /margin-left:\s*-16px[\s\S]*margin-right:\s*-16px[\s\S]*border-radius:\s*0/);
  assert.match(mobile, /\.data-table\s+th[\s\S]*border:\s*0;\s*padding:\s*3px\s+0/);
  assert.match(mobile, /html\[data-layout="c"\]\s+\.filter-selects[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);

  const narrow = extractMediaBlock(css, '@media (max-width: 420px)');
  const [, tabRules] = narrow.match(/html\[data-layout="a"\] \.view-tabs,\s*html\[data-layout="c"\] \.view-tabs\s*\{([^}]+)\}/) || [];
  assert.ok(tabRules, 'narrow tab rules apply to A and C');
  assert.match(tabRules, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(tabRules, /overflow:\s*visible;/);

  for (const rel of [
    'public/assets/js/covers.js',
    'public/assets/js/locations-model.js',
    'public/assets/js/views/covers.js',
    'public/assets/js/views/library.js',
    'public/assets/js/views/location-history.js',
    'public/assets/js/views/place-tools.js',
    'public/assets/js/views/sermon.js',
    'public/assets/js/views/panel.js',
    'public/assets/js/views/states.js',
    'public/assets/themes/browse.css'
  ]) {
    const source = await readFile(join(root, rel), 'utf8');
    assert.doesNotMatch(source, /\p{Emoji_Presentation}|[\u2605\u2606\u2736-\u273f]/u, rel);
  }
});

test('theme C gives state views top padding so the card clears the top bar, and Original is untouched', async () => {
  const rawCss = await readFile(join(root, 'public/assets/themes/browse.css'), 'utf8');
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const [, rules] = css.match(/html\[data-layout="c"\] main:has\(> \.state\)\s*\{([^}]+)\}/) || [];
  assert.ok(rules, 'C state-view top padding rule exists');
  assert.match(rules, /padding-top:\s*28px;/);
  const mobile = extractMediaBlock(css, '@media (max-width: 720px)');
  assert.match(mobile, /html\[data-layout="c"\] main:has\(> \.state\)\s*\{[^}]*padding-top:\s*16px;/);
  for (const [, selector] of css.matchAll(/([^{}]*main:has\(> \.state\)[^{}]*)\{/g)) {
    assert.match(selector.trim(), /^html\[data-layout="c"\] main:has/, 'every state padding rule is scoped to C');
  }
});

test('A and C let long sermon detail text wrap within the available width', async () => {
  const css = await readFile(join(root, 'public/assets/themes/browse.css'), 'utf8');
  assert.match(css, /html\[data-layout="a"\] \.detail, html\[data-layout="c"\] \.detail\s*\{[^}]*overflow-wrap:\s*anywhere;/);
  assert.match(css, /html\[data-layout="a"\] \.detail-chips > li, html\[data-layout="c"\] \.detail-chips > li\s*\{[^}]*max-width:\s*100%;/);
});

test('layout C series filter pills constrain and wrap long labels', async () => {
  const css = await readFile(join(root, 'public/assets/themes/browse.css'), 'utf8');
  const [, pillRules] = css.match(/html\[data-layout="c"\] \.series-pill\s*\{([^}]+)\}/) || [];
  assert.ok(pillRules, 'series pill styles exist');
  assert.match(pillRules, /max-width:\s*100%;/);
  assert.match(pillRules, /overflow-wrap:\s*anywhere;/);
  assert.doesNotMatch(pillRules, /display:\s*(?:inline-)?flex;/);
});

test('F28: a quick-row thumbnail photo gets the same dark scrim as the card cover', async () => {
  const { locationMiniArt, locationCoverArt } = await import('../public/assets/js/views/covers.js');
  installFakeDom('a');
  try {
    const client = { placeThumbnailHref: (id, v) => `/thumbs/${id}?v=${v}` };
    const place = { id: 'p1', display_name: 'Lakeside Hall', has_thumbnail: true, thumbnail_updated_at: '2026-11-01' };
    const wrap = node => ({ children: [node] });
    assert.ok(findOne(wrap(locationCoverArt(place, client)), n => n.hasClass('location-cover-scrim'), 'card cover has the scrim'));
    const mini = wrap(locationMiniArt(place, client));
    findOne(mini, n => n.hasClass('location-mini-img'), 'the photo is shown');
    findOne(mini, n => n.hasClass('location-cover-scrim'), 'the quick-row thumbnail darkens the photo like the card cover');
    const illustrated = wrap(locationMiniArt({ id: 'p2', display_name: 'Harborview Hall' }, client));
    assert.equal(findAll(illustrated, n => n.hasClass('location-cover-scrim')).length, 0, 'an illustrated thumbnail keeps its flat palette');
  } finally {
    delete globalThis.document;
  }
});

test('F40: an illustrated quick-row thumbnail carries the same motif pattern as its location card', async () => {
  const { locationMiniArt, locationCoverArt, sermonMiniArt } = await import('../public/assets/js/views/covers.js');
  installFakeDom('a');
  try {
    const wrap = node => ({ children: [node] });
    const places = [{ id: 'p2', display_name: 'Harborview Hall' }, { id: 'p3', display_name: 'Hilltop Community Center' }, { id: 'none', isFallback: true, display_name: 'No location' }];
    for (const place of places) {
      const card = locationCoverArt(place, {});
      const motif = (card.attrs.get('class') || '').split(/\s+/).find(c => c.startsWith('motif-'));
      assert.ok(motif, `${place.display_name}: the card cover has a motif`);
      for (const size of ['sm', 'lg']) {
        const mini = locationMiniArt(place, {}, { size });
        assert.ok(mini.hasClass(motif), `${place.display_name} ${size}: the thumbnail uses the card's ${motif}`);
        const art = findOne(wrap(mini), n => n.hasClass('cover-art'), `${place.display_name} ${size}: the thumbnail draws the motif art`);
        assert.equal(findAll(wrap(art), n => n.tag === 'i').length, 3, 'the motif art has its three strokes');
        findOne(wrap(mini), n => n.hasClass('cover-edge'), 'the thumbnail has the cover spine edge');
      }
    }
    const sermonMini = sermonMiniArt({ id: 's1', title: 'Grace Enough for Today' });
    assert.ok((sermonMini.attrs.get('class') || '').split(/\s+/).some(c => c.startsWith('motif-')), 'a history quick-row thumbnail has its sermon cover motif');
    findOne(wrap(sermonMini), n => n.hasClass('cover-art'), 'and draws it');
  } finally {
    delete globalThis.document;
  }
  // Scaled to thumbnail size with no animation.
  const css = await readFile(join(root, 'public/assets/app.css'), 'utf8');
  assert.match(css, /\.location-mini \.cover-art\s*\{[^}]*zoom:\s*\.\d+;[^}]*animation:\s*none;/);
});

test('F25, F27, F29: one centred column for every page, a sticky phone dialog footer, and a full-height rail panel', async () => {
  const strip = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
  const [browse, layout, app] = await Promise.all(['themes/browse.css', 'themes/layout.css', 'app.css']
    .map(async name => strip(await readFile(join(root, 'public/assets', name), 'utf8'))));

  // F25: Search and Settings share the Library's centred max-width column, in both layouts.
  const column = [...browse.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .find(([, selector, body]) => /\.browse-page/.test(selector) && /max-width:\s*1120px/.test(body) && /margin:\s*0 auto/.test(body));
  assert.ok(column, 'the shared column rule exists');
  for (const layoutKey of ['a', 'c']) {
    for (const cls of ['browse-page', 'search-page', 'settings']) {
      assert.match(column[1], new RegExp(`html\\[data-layout="${layoutKey}"\\] :is\\([^)]*\\.${cls}\\b`), `${cls} in layout ${layoutKey}`);
    }
  }

  // F27 / U15: the form message and the actions stick to the bottom of the dialog's scroll area at every width, so
  // Save is never below the fold of a tall form, and a phone's action row sits side by side to leave room for fields.
  const phone = extractMediaBlock(app, '@media (max-width: 720px)');
  const footerRule = app.match(/(?:^|\n)\.dialog-footer\s*\{([^}]*)\}/);
  assert.ok(footerRule, 'base footer rule');
  assert.match(footerRule[1], /position:\s*sticky;[^}]*bottom:/);
  assert.doesNotMatch(phone, /\.dialog-footer\s*\{[^}]*position:\s*static/);
  const dialogRule = app.match(/(?:^|\n)\.dialog\s*\{([^}]*)\}/)[1];
  assert.match(dialogRule, /max-height:\s*calc\(100dvh/);
  assert.match(dialogRule, /overflow-y:\s*auto/);
  assert.doesNotMatch(extractMediaBlock(await readFile(join(root, 'public/assets/themes/other.css'), 'utf8'), '@media (max-width: 720px)'), /\.dialog-actions\s*\{[^}]*flex-direction:\s*column/);

  // F29: the rail is full viewport height, its panel is painted down the whole page on desktop,
  // and the phone top bar does not inherit the full height.
  const rail = layout.match(/html\[data-layout="a"\] \.theme-rail\s*\{([^}]*)\}/);
  assert.match(rail[1], /min-height:\s*100dvh;/);
  const wide = extractMediaBlock(layout, '@media (min-width: 721px)');
  assert.match(wide, /html\[data-layout="a"\] body\s*\{[^}]*linear-gradient\(to right, var\(--theme-paper\)[^}]*var\(--rail-w/);
  const narrow = extractMediaBlock(layout, '@media (max-width: 720px)');
  assert.match(narrow, /html\[data-layout="a"\] \.theme-rail\s*\{[^}]*min-height:\s*0;/);
});

test('#35 item 12: the sermon detail actions have one layout on the Details and Find in notes tabs', async () => {
  const { sermonPage } = await import('../public/assets/js/views/sermon.js');
  const actionsOf = tab => {
    installFakeDom('a');
    try {
      const page = sermonPage({ sermon: sampleSermon, role: 'owner', tab, q: '', notes: document.createElement('div'), edit() {}, logPreaching() {}, archive() {}, restore() {} });
      const bar = findOne(page, n => n.hasClass('detail-actions'));
      return bar.children.map(button => [button.getAttribute('data-action'), button.getAttribute('class')]);
    } finally { delete globalThis.document; }
  };
  const details = actionsOf('details');
  assert.deepEqual(actionsOf('notes'), details, 'same buttons, same classes, whichever tab is open');
  assert.ok(details.some(([action, cls]) => action === 'log' && /btn-primary/.test(cls)), 'Add preaching is the primary action');
});

test('#35 item 6: the themed loading page keeps its heading, the rows stay in the same column, and no id pulls focus to it', async () => {
  const { loadingState } = await import('../public/assets/js/views/states.js');
  for (const layout of ['a', 'c']) {
    installFakeDom(layout);
    try {
      const page = loadingState('Loading library…', 'Library');
      assert.ok(page.hasClass('browse-page'));
      const heading = findOne(page, n => n.tag === 'h1', 'the page heading');
      assert.ok(heading.hasClass('page-title'));
      assert.equal(heading.getAttribute('id'), null);
      const rows = findOne(page, n => n.hasClass('skeleton-list'));
      assert.equal(rows.getAttribute('aria-busy'), 'true');
      assert.equal(findAll(rows, n => n.hasClass('skeleton-row')).length, 6);
      const bare = loadingState('Loading sermon…');
      assert.ok(bare.hasClass('skeleton-list'), 'a page with no heading of its own gets the rows alone');
      assert.equal(findAll(bare, n => n.tag === 'h1').length, 0);
    } finally { delete globalThis.document; }
  }
});

test('#35 U32: the Original loading screen keeps the page heading above its skeleton cards', async () => {
  const { loadingState } = await import('../public/assets/js/views/states.js');
  installFakeDom('original');
  try {
    const page = loadingState('Loading library…', 'Library');
    const heading = findOne(page, n => n.tag === 'h1', 'the Original loading screen keeps the page heading');
    assert.ok(heading.hasClass('page-title'));
    assert.equal(heading.textContent, 'Library');
    assert.equal(heading.getAttribute('id'), null, 'no id, so focus is not pulled to it');
    const screen = findOne(page, n => n.hasClass('state-loading'), 'the skeleton screen under the heading');
    assert.equal(screen.getAttribute('aria-busy'), 'true');
    assert.equal(findAll(screen, n => n.hasClass('skeleton-card')).length, 8);
    const bare = loadingState('Loading sermon…');
    assert.ok(bare.hasClass('state-loading'), 'a page with no heading of its own gets the screen alone');
    assert.equal(findAll(bare, n => n.tag === 'h1').length, 0);
  } finally { delete globalThis.document; }
});
