// Design prototype for the compact location history. Simulated interactions over synthetic data.
// This is not production code: it exists to show the design. Engineers write the real view their own way.
(function () {
  'use strict';
  const M = window.MOCK;
  const params = new URLSearchParams(location.search);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const stored = key => { try { return localStorage.getItem(key); } catch (e) { return null; } };
  const store = (key, value) => { try { localStorage.setItem(key, value); } catch (e) { /* blocked storage */ } };

  // ---------- small DOM helpers ----------
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
    for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) el.append(child);
    return el;
  }
  const ICONS = {
    search: [['circle', { cx: 11, cy: 11, r: 7 }], ['path', { d: 'm20 20-3.5-3.5' }]],
    sliders: [['path', { d: 'M4 7h16' }], ['path', { d: 'M4 17h16' }], ['circle', { cx: 9, cy: 7, r: 2.6 }], ['circle', { cx: 15, cy: 17, r: 2.6 }]],
    close: [['path', { d: 'm6 6 12 12' }], ['path', { d: 'M18 6 6 18' }]],
    covers: [['rect', { x: 3, y: 4, width: 7, height: 7, rx: 1 }], ['rect', { x: 14, y: 4, width: 7, height: 7, rx: 1 }], ['rect', { x: 3, y: 14, width: 7, height: 7, rx: 1 }], ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1 }]],
    rows: [['path', { d: 'M4 6h16' }], ['path', { d: 'M4 12h16' }], ['path', { d: 'M4 18h16' }]],
    table: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }], ['path', { d: 'M3 10h18' }], ['path', { d: 'M9 4v16' }]],
    file: [['path', { d: 'M6 3h8l5 5v13H6Z' }], ['path', { d: 'M14 3v6h5' }], ['path', { d: 'M9 14h7' }], ['path', { d: 'M9 17h5' }]],
    edit: [['path', { d: 'M12 20h9' }], ['path', { d: 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z' }]],
    plus: [['path', { d: 'M12 5v14' }], ['path', { d: 'M5 12h14' }]],
    book: [['rect', { x: 5, y: 3, width: 14, height: 18, rx: 2 }], ['path', { d: 'M5 17h14' }], ['path', { d: 'M9 7h6' }]],
    church: [['path', { d: 'M12 2v5' }], ['path', { d: 'M9 4h6' }], ['path', { d: 'M12 7l7 6v8H5v-8l7-6Z' }], ['path', { d: 'M9 21v-5h6v5' }], ['path', { d: 'M2 21h20' }]],
    pin: [['path', { d: 'M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z' }], ['circle', { cx: 12, cy: 10, r: 2.5 }]],
    chevronDown: [['path', { d: 'm6 9 6 6 6-6' }]],
    chevronUp: [['path', { d: 'm6 15 6-6 6 6' }]],
    chevronRight: [['path', { d: 'm9 18 6-6-6-6' }]],
    arrowLeft: [['path', { d: 'M19 12H5' }], ['path', { d: 'm12 19-7-7 7-7' }]],
    // New in this design: the resting mark on a sortable table heading.
    sortBoth: [['path', { d: 'm8 9 4-4 4 4' }], ['path', { d: 'm8 15 4 4 4-4' }]],
    // New in this design: the phone sort button. Two arrows, one up and one down.
    sort: [['path', { d: 'M7 4v16' }], ['path', { d: 'm3 8 4-4 4 4' }], ['path', { d: 'M17 20V4' }], ['path', { d: 'm13 16 4 4 4-4' }]]
  };
  function icon(name, size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    const set = { class: 'ic', width: size || 18, height: size || 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
    for (const [k, v] of Object.entries(set)) svg.setAttribute(k, v);
    for (const [tag, attrs] of ICONS[name] || []) { const node = document.createElementNS(SVG_NS, tag); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); svg.append(node); }
    return svg;
  }
  function emptyBooksArt() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<svg class="empty-books-art" width="76" height="52" viewBox="0 0 76 52" aria-hidden="true"><path d="M12 14c0-2.2 1.8-4 4-4h18c2.2 0 4 1.8 4 4v26c0-1.6-1.4-3-3-3H14a2 2 0 0 1-2-2V14z" fill="var(--theme-active)" stroke="var(--theme-accent)" stroke-width="1.5"/><path d="M64 14c0-2.2-1.8-4-4-4H42c-2.2 0-4 1.8-4 4v26c0-1.6 1.4-3 3-3h21a2 2 0 0 0 2-2V14z" fill="var(--theme-paper)" stroke="var(--theme-accent)" stroke-width="1.5"/><path d="M46 10h4v12l-2-1.8-2 1.8z" fill="var(--book-ribbon)"/><path d="M18 19h12M18 24h10M18 29h8" stroke="var(--theme-accent)" stroke-width="1.4" stroke-linecap="round" opacity=".55"/><path d="M46 25h11M46 30h9" stroke="var(--theme-muted)" stroke-width="1.4" stroke-linecap="round" opacity=".45"/><rect x="6" y="43" width="64" height="3.5" rx="1.75" fill="var(--book-clay-bg)"/></svg>';
    return wrap.firstChild;
  }

  // ---------- formatting, as the shipped app does it ----------
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const parseDay = v => { const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null; return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; };
  const formatDay = v => { const d = parseDay(v); return d ? MONTHS[d.m - 1].slice(0, 3) + ' ' + d.d + ', ' + d.y : 'Date unknown'; };
  function formatWhen(date, precision) { const d = parseDay(date); if (!d || precision === 'unknown') return 'Date unknown'; if (precision === 'year') return d.y + ' (year only)'; if (precision === 'month') return MONTHS[d.m - 1] + ' ' + d.y + ' (month only)'; return formatDay(date); }
  function formatWhenShort(date, precision) { const d = parseDay(date); if (!d || precision === 'unknown') return 'Date unknown'; if (precision === 'year') return String(d.y); if (precision === 'month') return MONTHS[d.m - 1] + ' ' + d.y; return formatDay(date); }
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  const PALETTES = ['moss', 'linen', 'night', 'sage', 'clay', 'pine', 'paper'];
  const MOTIFS = ['rings', 'rays', 'hills', 'waves'];
  function hash(text) { let x = 0x811c9dc5; for (let i = 0; i < text.length; i++) { x ^= text.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; } return x; }
  const coverFor = sermon => { const x = hash(sermon.id); return { palette: PALETTES[x % PALETTES.length], motif: MOTIFS[(x >>> 8) % MOTIFS.length] }; };

  // ---------- state ----------
  const SORTS = [
    ['date-desc', 'Date: newest first', 'Newest', 'Newest'],
    ['date-asc', 'Date: oldest first', 'Oldest', 'Oldest'],
    ['count-desc', 'Times preached: most first', 'Most preached', 'Most'],
    ['count-asc', 'Times preached: least first', 'Least preached', 'Least'],
    ['title-asc', 'Title: A–Z', 'Title A–Z', 'A–Z'],
    ['title-desc', 'Title: Z–A', 'Title Z–A', 'Z–A']
  ];
  const DEFAULT_SORT = 'date-desc';
  const VIEWS = [['covers', 'Covers'], ['rows', 'Quick rows'], ['table', 'Table']];
  const OCCASION_CAP = 6; // dates shown when a history opens; the rest sit behind "Show N more dates"
  const valid = (value, list, fallback) => (list.includes(value) ? value : fallback);
  const state = {
    loc: valid(params.get('loc'), M.locations.map(l => l.id), 'riverbend'),
    role: valid(params.get('role'), ['owner', 'editor', 'viewer'], 'owner'),
    layout: valid(params.get('layout'), ['a', 'c', 'original'], 'a'),
    rail: valid(params.get('rail'), ['collapsed', 'expanded'], 'collapsed'),
    view: valid(params.get('view') || stored('proto_ch_view'), VIEWS.map(v => v[0]), 'table'),
    sort: valid(params.get('sort') || stored('proto_ch_sort'), SORTS.map(s => s[0]), DEFAULT_SORT),
    archived: params.get('archived') === '1',
    queries: {},
    open: new Set((params.get('open') || '').split(',').filter(Boolean)),
    more: new Set((params.get('more') || '').split(',').filter(Boolean)),
    scroll: {},
    sheetOpen: false
  };
  if (params.get('q')) state.queries[state.loc] = params.get('q');
  const canEdit = () => state.role !== 'viewer';
  const media = window.matchMedia('(max-width: 640px)');
  const isCompact = () => media.matches;
  const announce = text => { document.getElementById('announcer').textContent = text; };

  // ---------- model ----------
  function rowsFor(locId) {
    const loc = M.locations.find(l => l.id === locId);
    const source = loc.mirror || locId;
    const sermons = M.sermons.filter(s => state.archived || !s.archived);
    const byId = new Map(sermons.map(s => [s.id, s]));
    const groups = new Map();
    for (const event of M.events) {
      if (loc.fallback ? event.loc !== null : event.loc !== source) continue;
      const sermon = byId.get(event.sid); if (!sermon) continue;
      if (!groups.has(sermon.id)) groups.set(sermon.id, { sermon, events: [] });
      groups.get(sermon.id).events.push(event);
    }
    if (loc.fallback) { const preached = new Set(M.events.map(e => e.sid)); for (const s of sermons) if (!preached.has(s.id)) groups.set(s.id, { sermon: s, events: [] }); }
    return [...groups.values()].map(({ sermon, events }) => {
      const dated = e => (parseDay(e.date) && e.precision !== 'unknown' ? e.date : null);
      const sorted = events.slice().sort((a, b) => { const x = dated(a), y = dated(b); if (x && y) return y.localeCompare(x); return x ? -1 : y ? 1 : 0; });
      const first = sorted.find(dated) || null;
      return { sermon, events: sorted, count: sorted.length, last: first ? { date: first.date, precision: first.precision } : null };
    });
  }
  // Tie rules. Sermons with no usable date always sit at the end of a date sort, in either direction:
  // first the ones preached on an unknown date, then the ones never preached. Every tie ends on title A–Z.
  function sortRows(rows, sort) {
    const title = (a, b) => a.sermon.title.localeCompare(b.sermon.title, undefined, { sensitivity: 'base', numeric: true });
    const id = (a, b) => a.sermon.id.localeCompare(b.sermon.id);
    const undated = (a, b) => (a.last ? 0 : 1) - (b.last ? 0 : 1) || (a.last || b.last ? 0 : (b.count > 0) - (a.count > 0));
    const newest = (a, b) => undated(a, b) || (a.last && b.last ? b.last.date.localeCompare(a.last.date) : 0);
    const oldest = (a, b) => undated(a, b) || (a.last && b.last ? a.last.date.localeCompare(b.last.date) : 0);
    const by = {
      'date-desc': (a, b) => newest(a, b) || title(a, b) || id(a, b),
      'date-asc': (a, b) => oldest(a, b) || title(a, b) || id(a, b),
      'count-desc': (a, b) => b.count - a.count || newest(a, b) || title(a, b) || id(a, b),
      'count-asc': (a, b) => a.count - b.count || newest(a, b) || title(a, b) || id(a, b),
      'title-asc': (a, b) => title(a, b) || newest(a, b) || id(a, b),
      'title-desc': (a, b) => title(b, a) || newest(a, b) || id(a, b)
    };
    return rows.slice().sort(by[sort] || by[DEFAULT_SORT]);
  }
  function matches(sermon, query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = [sermon.title, sermon.series, ...sermon.refs].join(' ').toLowerCase();
    return words.every(word => hay.includes(word));
  }

  // ---------- pieces ----------
  const sermonHref = (id, locId) => '#/sermons/' + id + '?loc=' + locId;
  function miniArt(cls, motif, iconName, size) {
    return h('span', { class: cls + ' motif-' + motif, 'aria-hidden': 'true' }, h('span', { class: 'cover-art' }, h('i'), h('i'), h('i')), h('span', { class: 'cover-edge' }), icon(iconName, size));
  }
  const sermonMiniArt = sermon => { const c = coverFor(sermon); return miniArt('location-mini location-mini-sm ch-art cover-' + c.palette, c.motif, 'book', 16); };
  function coverArt(sermon) {
    const c = coverFor(sermon);
    return h('div', { class: 'bookcover cover-' + c.palette + ' motif-' + c.motif, 'aria-hidden': 'true' }, h('span', { class: 'cover-line' }), h('span', { class: 'cover-art' }, h('i'), h('i'), h('i')), h('span', { class: 'cover-edge' }), h('span', { class: 'cover-index' }, sermon.refs[0] ? sermon.refs[0].toUpperCase() : null), h('span', { class: 'cover-series' }, sermon.series || sermon.title));
  }
  const refList = (refs, joiner) => refs.map((ref, i) => [h('span', { class: 'ch-ref' }, ref + (i < refs.length - 1 ? joiner : '')), i < refs.length - 1 ? ' ' : null]);
  const archivedPill = sermon => (sermon.archived ? h('span', { class: 'pill pill-warn' }, 'Archived') : null);
  const NOTES_TIP = 'A PDF of this sermon\'s notes is stored. It is not necessarily the version used on each date.';
  const notesChip = (row, label) => (row.sermon.hasNotes ? h('span', { class: 'notes-badge ch-notes', title: NOTES_TIP }, icon('file', 14), label || 'PDF notes') : null);
  const latestText = row => (row.last ? formatWhenShort(row.last.date, row.last.precision) : row.count ? 'Date unknown' : 'No preaching date yet');

  /** One line per occasion: its date and the version used that day. Shipped markup, with a cap for long histories. */
  function occasionLine(event) {
    return h('div', { class: 'occasion' },
      h('span', { class: 'date-entry' }, formatWhen(event.date, event.precision), event.precision === 'needs_review' ? h('span', { class: 'pill pill-warn' }, 'Needs review') : null),
      h('span', { class: 'version-entry', 'data-version-used': '' }, event.version || null));
  }
  function occasionsList(row, events) {
    const all = events || row.events;
    const showAll = state.more.has(row.sermon.id) || all.length <= OCCASION_CAP;
    const shown = showAll ? all : all.slice(0, OCCASION_CAP);
    const rest = all.length - shown.length;
    return [
      h('div', { class: 'dates-stack occasions' }, ...shown.map(occasionLine)),
      rest === 0 && row.sermon.hasNotes && !events ? h('p', { class: 'ch-notes-note' }, 'A PDF of this sermon\'s notes is stored. It is not necessarily the version used on each date.') : null,
      rest > 0 ? h('button', { type: 'button', class: 'btn btn-quiet btn-sm ch-more-dates', 'data-action': 'more-dates', onclick: () => { state.more.add(row.sermon.id); refresh({ focus: '[data-history="' + row.sermon.id + '"]' }); } }, 'Show ' + plural(rest, 'more date')) : null
    ];
  }
  function toggleHistory(row, focusSelector) {
    const id = row.sermon.id;
    if (state.open.has(id)) { state.open.delete(id); state.more.delete(id); } else state.open.add(id);
    refresh({ focus: focusSelector });
    announce(state.open.has(id) ? plural(row.count, 'date') + ' shown for ' + row.sermon.title : 'Dates hidden for ' + row.sermon.title);
  }
  /** The count control: how many times here, and the way into the dates. */
  function countToggle(row, variant) {
    const open = state.open.has(row.sermon.id);
    const times = row.count + '×';
    if (!row.count) return variant === 'card' ? null : h('span', { class: 'ch-count-none', 'aria-hidden': 'true' });
    return h('button', {
      type: 'button', class: 'ch-toggle ch-toggle-' + variant, 'data-toggle': row.sermon.id, 'data-many': row.count > 1 ? '' : null,
      'aria-expanded': String(open), 'aria-controls': 'history-' + variant + '-' + row.sermon.id,
      'aria-label': row.count + '× here. Dates and versions for ' + row.sermon.title + ', preached ' + plural(row.count, 'time') + ' here',
      title: 'Preached ' + plural(row.count, 'time') + ' here',
      onclick: () => toggleHistory(row, '[data-toggle="' + row.sermon.id + '"]')
    }, h('span', { class: 'ch-pill' }, h('span', { class: 'ch-times' }, times, h('span', { class: variant === 'card' ? null : 'ch-here' }, ' here')), icon('chevronDown', 14)));
  }
  function editButton(row) {
    return h('button', { type: 'button', class: 'btn btn-sm sermon-edit-btn', 'aria-label': 'Edit ' + row.sermon.title, onclick: () => toast('Edit sermon opens the existing editor over this page (unchanged).') }, icon('edit', 14), 'Edit');
  }

  // ---------- Quick rows ----------
  function quickRows(rows, locId) {
    return h('ul', { class: 'ch-rows', 'data-rows': '' }, ...rows.map(row => {
      const s = row.sermon; const open = state.open.has(s.id);
      return h('li', { class: 'ch-row', 'data-open': String(open), 'data-sermon': s.id },
        h('a', { class: 'ch-row-link', href: sermonHref(s.id, locId), 'data-solo': s.refs.length ? null : '' },
          sermonMiniArt(s),
          h('span', { class: 'ch-title' }, h('strong', null, s.title), archivedPill(s)),
          h('span', { class: 'ch-meta' },
            h('span', { class: 'ch-date' + (row.last ? '' : ' ch-date-none') }, latestText(row)),
            s.refs.length ? h('span', { class: 'ch-scripture' }, refList(s.refs, ';')) : null,
            row.sermon.hasNotes ? [s.refs.length ? h('span', { class: 'ch-gap' }, ' ') : null, notesChip(row)] : null)),
        countToggle(row, 'row'),
        open ? h('div', { class: 'ch-history', id: 'history-row-' + s.id, 'data-history': s.id, tabindex: '-1', role: 'group', 'aria-label': 'Dates preached here' }, occasionsList(row)) : null);
    }));
  }

  // ---------- Table ----------
  const TABLE_SORTS = { title: ['title-asc', 'title-desc'], date: ['date-desc', 'date-asc'], count: ['count-desc', 'count-asc'] };
  function sortHeading(label, key, extraClass) {
    const [primary, reverse] = TABLE_SORTS[key];
    const active = state.sort === primary || state.sort === reverse;
    const ascending = state.sort === 'title-asc' || state.sort === 'date-asc' || state.sort === 'count-asc';
    const next = state.sort === primary ? reverse : primary;
    return h('th', { scope: 'col', class: extraClass, 'aria-sort': active ? (ascending ? 'ascending' : 'descending') : null },
      h('button', { type: 'button', class: 'ch-th-sort', 'data-th-sort': key, title: 'Sort by ' + SORTS.find(x => x[0] === next)[1].toLowerCase(), onclick: () => setSort(next, '[data-th-sort="' + key + '"]') },
        label, icon(active ? (ascending ? 'chevronUp' : 'chevronDown') : 'sortBoth', 14)));
  }
  function historyTable(rows, locId) {
    const editor = canEdit();
    return h('div', { class: 'table-wrap' }, h('table', { class: 'sermon-table history-table ch-table' },
      h('caption', { class: 'sr-only' }, 'Preaching history'),
      h('thead', null, h('tr', null,
        sortHeading('Sermon', 'title'), h('th', { scope: 'col' }, 'Scripture'), sortHeading('Latest date and version', 'date'), sortHeading('Times here', 'count', 'num'), h('th', { scope: 'col' }, 'Sermon notes'), editor ? h('th', { scope: 'col' }, 'Actions') : null)),
      h('tbody', null, ...rows.map(row => {
        const s = row.sermon; const href = sermonHref(s.id, locId); const open = state.open.has(s.id); const earlier = row.count - 1;
        return h('tr', { class: 'clickable-row', 'data-sermon': s.id, onclick: event => { if (event.target.closest('a, button, input, select')) return; leaveTo(href); } },
          h('th', { scope: 'row', 'data-label': 'Sermon' }, h('a', { class: 'row-title-link', href }, s.title), archivedPill(s)),
          h('td', { 'data-label': 'Scripture' }, s.refs.length ? refList(s.refs, ';') : null),
          h('td', { 'data-label': 'Latest date and version', class: 'ch-dates-cell' },
            !row.count ? h('span', { class: 'muted' }, 'No preaching date yet') : [
              h('div', { class: 'dates-stack occasions' }, occasionLine(row.events[0])),
              earlier > 0 ? h('button', {
                type: 'button', class: 'ch-earlier', 'data-toggle': s.id, 'aria-expanded': String(open), 'aria-controls': 'history-table-' + s.id,
                'aria-label': (open ? 'Hide ' : 'Show ') + plural(earlier, 'earlier date') + ' for ' + s.title,
                onclick: () => toggleHistory(row, '[data-toggle="' + s.id + '"]')
              }, open ? 'Hide earlier' : '+' + earlier + ' earlier', icon('chevronDown', 14)) : null,
              open && earlier > 0 ? h('div', { class: 'ch-earlier-list', id: 'history-table-' + s.id, 'data-history': s.id, tabindex: '-1' }, occasionsList(row, row.events.slice(1))) : null
            ]),
          h('td', { 'data-label': 'Times here', class: 'num tabular' }, String(row.count)),
          h('td', { 'data-label': 'Sermon notes' }, notesChip(row, 'Sermon PDF notes')),
          editor ? h('td', { 'data-label': 'Actions', class: 'actions-cell' }, editButton(row)) : null);
      }))));
  }

  // ---------- Covers ----------
  function historyCovers(rows, locId) {
    const editor = canEdit();
    return h('div', { class: 'cards-grid history-cards-grid ch-cards' }, ...rows.map((row, order) => {
      const s = row.sermon; const open = state.open.has(s.id);
      return h('article', { class: 'sermon-card', 'data-sermon': s.id, style: '--order:' + Math.min(order, 24), onclick: event => { if (event.target.closest('a, button')) return; leaveTo(sermonHref(s.id, locId)); } },
        coverArt(s),
        h('div', { class: 'card-body' },
          h('h3', null, h('a', { class: 'card-link', href: sermonHref(s.id, locId) }, s.title)),
          s.refs.length ? h('p', { class: 'card-scripture' }, s.refs.join(' · ')) : null,
          h('p', { class: 'card-meta' }, row.last ? 'Last preached ' + formatWhenShort(row.last.date, row.last.precision) : latestText(row)),
          row.sermon.hasNotes ? h('p', { class: 'card-meta ch-card-notes' }, notesChip(row, 'Sermon PDF notes')) : null,
          s.archived ? h('p', { class: 'ch-card-flags' }, archivedPill(s)) : null,
          row.count ? h('div', { class: 'ch-card-foot' }, countToggle(row, 'card')) : null,
          open ? h('div', { class: 'ch-history ch-card-history', id: 'history-card-' + s.id, 'data-history': s.id, tabindex: '-1', role: 'group', 'aria-label': 'Dates preached here' }, occasionsList(row)) : null,
          editor ? editButton(row) : null));
    }));
  }

  function emptyState(title, body, actions) {
    return h('section', { class: 'state state-empty state-panel' }, emptyBooksArt(), h('h2', { class: 'section-heading' }, title), h('p', { class: 'body-copy muted' }, body), actions.length ? h('div', { class: 'state-actions' }, ...actions) : null);
  }

  // ---------- the page ----------
  let refresh = () => {};
  let setSort = () => {};
  function historyPage() {
    const loc = M.locations.find(l => l.id === state.loc);
    const editor = canEdit();
    const results = h('div', { class: 'results', id: 'history-results' });
    const count = h('p', { class: 'result-count ch-count', id: 'history-result-count' });
    const search = h('input', { id: 'history-search', class: 'input', type: 'search', placeholder: 'Search sermons preached here…', value: state.queries[loc.id] || '', autocomplete: 'off', 'aria-controls': 'history-results', oninput: event => { state.queries[loc.id] = event.target.value; refresh(); } });
    const searchWrap = h('div', { class: 'search-input-wrap filter-search' }, h('label', { class: 'sr-only', for: 'history-search' }, 'Search sermons preached here'), icon('search', 16), search);

    const sortSelect = h('select', { id: 'history-sort', class: 'select', 'aria-label': 'Sort sermons', onchange: event => setSort(event.target.value) }, ...SORTS.map(([value, label]) => h('option', { value }, label)));
    const archivedInput = h('input', { id: 'include-archived', type: 'checkbox', role: 'switch', onchange: event => { state.archived = event.target.checked; refresh(); } });
    const archived = h('label', { class: 'check archived-switch', for: 'include-archived' }, archivedInput, ' Include archived');
    const viewSwitch = h('div', { class: 'segmented view-switcher', role: 'group', 'aria-label': 'Preaching history display mode' }, ...VIEWS.map(([view, label]) => h('button', { type: 'button', 'data-view-option': view, 'aria-label': label, title: label, 'aria-pressed': String(view === state.view), onclick: () => { state.view = view; store('proto_ch_view', view); for (const b of viewSwitch.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-view-option') === view)); page.className = pageClass(); refresh(); } }, icon(view, 20))));

    // Phone: one button shows the current order and opens the sheet that holds the sort and Include archived.
    const sortLabel = h('span', { class: 'ch-sort-long' });
    const sortShort = h('span', { class: 'ch-sort-short' });
    const archivedDot = h('span', { class: 'ch-sort-dot', hidden: true }, h('span', { class: 'sr-only' }, ', archived included'));
    const sortButton = h('button', { type: 'button', class: 'btn filters-btn ch-sort-btn', id: 'history-sort-button', 'data-action': 'open-sort', 'aria-haspopup': 'dialog', 'aria-controls': 'history-sort-sheet', onclick: () => openSheet() }, icon('sort', 18), h('span', { class: 'sr-only' }, 'Sort and filter: '), h('span', { class: 'filters-label ch-sort-label' }, sortLabel, sortShort), archivedDot);
    const slot = (label, forId) => { const s = h('div', { class: 'sheet-slot' }); return { slot: s, field: h('div', { class: 'sheet-field' }, label ? h('label', { class: 'sheet-label', for: forId }, label) : null, s) }; };
    const fields = { sort: slot('Sort by', 'history-sort'), archived: slot(null) };
    const sheetTitle = h('h2', { id: 'history-sort-sheet-title', class: 'sheet-title', tabindex: '-1' }, 'Sort and filter');
    const sheetDone = h('button', { type: 'button', class: 'btn btn-primary sheet-done', onclick: () => sheet.close() }, 'Show sermons');
    const sheet = h('dialog', { id: 'history-sort-sheet', class: 'filter-sheet', 'aria-labelledby': 'history-sort-sheet-title', onclick: event => { if (event.target === sheet) sheet.close(); }, onclose: () => { state.sheetOpen = false; sheet.remove(); sortButton.focus(); } },
      h('div', { class: 'filter-sheet-panel' },
        h('div', { class: 'filter-sheet-head' }, sheetTitle, h('button', { type: 'button', class: 'icon-btn sheet-close', 'aria-label': 'Close sort and filter', onclick: () => sheet.close() }, icon('close', 18))),
        h('div', { class: 'filter-sheet-body' }, fields.sort.field, fields.archived.field),
        h('div', { class: 'filter-sheet-foot' },
          h('button', { type: 'button', class: 'btn sheet-clear', onclick: () => { state.archived = false; archivedInput.checked = false; setSort(DEFAULT_SORT); sortSelect.focus(); } }, 'Clear all'),
          sheetDone)));
    function openSheet() { if (sheet.open) return; state.sheetOpen = true; page.append(sheet); sheet.showModal(); sheetTitle.focus(); }

    const headRight = h('div', { class: 'ch-head-right' });
    const filterLeft = h('div', { class: 'filter-left' });
    const filterRight = h('div', { class: 'filter-right' });
    const selects = h('div', { class: 'filter-selects' });
    let arranged = null;
    function arrange() {
      const compact = isCompact();
      if (compact === arranged) return; arranged = compact;
      search.setAttribute('placeholder', window.innerWidth <= 960 ? 'Search sermons…' : 'Search sermons preached here…');
      if (compact) {
        filterLeft.replaceChildren(searchWrap, sortButton);
        fields.sort.slot.replaceChildren(sortSelect); fields.archived.slot.replaceChildren(archived);
        filterRight.replaceChildren(); headRight.replaceChildren(viewSwitch);
      } else {
        if (sheet.open) sheet.close();
        filterLeft.replaceChildren(searchWrap);
        selects.replaceChildren(sortSelect);
        filterRight.replaceChildren(selects, archived, viewSwitch); headRight.replaceChildren();
      }
    }

    const all = () => rowsFor(loc.id);
    const pageClass = () => 'location-history history-' + state.view + ' browse-page';
    setSort = (next, focusSelector) => { state.sort = next; store('proto_ch_sort', next); refresh({ focus: focusSelector }); announce('Sorted by ' + SORTS.find(x => x[0] === next)[1].toLowerCase()); };
    refresh = (options) => {
      const rows = all();
      const q = (state.queries[loc.id] || '').trim();
      const shown = sortRows(rows.filter(row => !q || matches(row.sermon, q)), state.sort);
      sortSelect.value = state.sort; archivedInput.checked = state.archived;
      sortLabel.textContent = SORTS.find(x => x[0] === state.sort)[2];
      sortShort.textContent = SORTS.find(x => x[0] === state.sort)[3];
      archivedDot.hidden = !state.archived;
      if (q) count.removeAttribute('data-idle'); else count.setAttribute('data-idle', '');
      sheetDone.textContent = 'Show ' + plural(shown.length, 'sermon');
      count.textContent = q ? shown.length + ' of ' + plural(rows.length, 'sermon') : plural(rows.length, 'sermon');
      announce('Showing ' + plural(shown.length, 'sermon') + (q ? ' matching “' + q + '”' : ''));
      if (!shown.length) {
        results.replaceChildren(rows.length === 0
          ? emptyState('No sermons preached here yet', editor ? 'Add the first preaching for this location.' : 'Nothing has been logged at this location yet.', editor ? [h('button', { type: 'button', class: 'btn btn-primary', onclick: addPreaching }, 'Add preaching')] : [])
          : emptyState('No matching sermons', 'Try a different title, Scripture reference, or tag.', [h('button', { type: 'button', class: 'btn', onclick: () => { state.queries[loc.id] = ''; search.value = ''; refresh(); search.focus(); } }, 'Clear search')]));
      } else if (state.view === 'covers') results.replaceChildren(historyCovers(shown, loc.id));
      else if (state.view === 'rows') results.replaceChildren(quickRows(shown, loc.id));
      else results.replaceChildren(historyTable(shown, loc.id));
      if (options && options.focus) { const target = results.querySelector(options.focus); if (target) target.focus({ preventScroll: false }); }
    };

    const rowsNow = all();
    const lastDated = sortRows(rowsNow, 'date-desc')[0];
    const stat = (value, label) => h('div', { class: 'stat-item' }, h('strong', { class: 'tabular' }, String(value)), h('span', null, label));
    const page = h('div', { class: pageClass(), 'data-view': 'location-history', 'data-location-id': loc.id },
      state.layout === 'original' ? h('div', { class: 'back-bar' }, h('a', { class: 'back-link', href: '#/library' }, icon('arrowLeft', 16), 'Library')) : null,
      h('header', { class: 'location-hero' },
        miniArt('location-mini location-mini-lg cover-' + loc.palette, loc.motif, loc.fallback ? 'pin' : 'church', 24),
        h('div', { class: 'location-hero-info' }, h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, loc.name), h('p', { class: 'page-summary' }, loc.place)),
        h('div', { class: 'page-head-actions' },
          editor && !loc.fallback ? h('button', { type: 'button', class: 'btn', 'data-action': 'edit-location', 'aria-label': 'Edit location', title: 'Edit location', onclick: () => toast('Edit location opens the existing dialog (unchanged).') }, icon('edit', 16), h('span', { class: 'btn-label' }, 'Edit location')) : null,
          editor ? h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'add-preaching', 'aria-label': 'Add preaching', title: 'Add preaching', onclick: addPreaching }, icon('plus', 16), h('span', { class: 'btn-label' }, 'Add preaching')) : h('span', { class: 'pill' }, 'View-only access'))),
      h('div', { class: 'stats-strip' }, stat(rowsNow.length, 'Unique sermons'), stat(rowsNow.reduce((sum, r) => sum + r.count, 0), 'Preachings'), lastDated && lastDated.last ? stat(formatWhenShort(lastDated.last.date, lastDated.last.precision), 'Last preached') : null),
      h('div', { class: 'ch-head' }, h('div', { class: 'ch-head-left' }, h('h2', { class: 'section-heading' }, 'Preaching history'), count), headRight),
      h('div', { class: 'filter-bar' }, filterLeft, filterRight),
      results);
    arrange();
    media.onchange = () => { if (page.isConnected) arrange(); };
    refresh();
    if ((state.sheetOpen || params.get('sheet') === '1') && isCompact()) queueMicrotask(openSheet);
    return page;
  }
  function addPreaching() { toast('Add preaching opens the existing dialog with this location filled in (unchanged).'); }

  // ---------- sermon detail stand-in (out of scope, shown only to prove the way back) ----------
  function detailStub(id, locId) {
    const sermon = M.sermons.find(s => s.id === id) || M.sermons[0];
    const loc = M.locations.find(l => l.id === locId) || M.locations[0];
    return h('div', { class: 'browse-page proto-detail' },
      h('header', { class: 'location-hero' }, sermonMiniArt(sermon), h('div', { class: 'location-hero-info' }, h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, sermon.title), h('p', { class: 'page-summary' }, sermon.refs.join('; ') || 'No Scripture reference'))),
      h('p', { class: 'proto-note' }, 'Stand-in for the sermon detail page. The real page is unchanged and outside this design. Go back to see that the search, sort, view, open histories and scroll position are all kept.'),
      h('p', null, h('a', { class: 'btn', href: '#/locations/' + loc.id }, icon('arrowLeft', 16), 'Back to ' + loc.name)));
  }

  // ---------- shell, routing, prototype chrome ----------
  function leaveTo(href) { location.hash = href; }
  let toastTimer = null;
  function toast(text) {
    let node = document.querySelector('.proto-toast');
    if (!node) { node = h('div', { class: 'proto-toast', role: 'status' }); document.body.append(node); }
    node.textContent = 'Prototype: ' + text; node.setAttribute('data-show', '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => node.removeAttribute('data-show'), 3200);
  }
  function crumbs(parts) {
    const nav = document.querySelector('.workspace-crumb-nav'); if (!nav) return;
    const first = nav.querySelector('.workspace-crumb'); const lead = nav.querySelector(':scope > svg');
    const sep = () => h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, icon('chevronRight', 14));
    nav.replaceChildren(...[lead, first].filter(Boolean), ...parts.flatMap((part, i) => [sep(), i === parts.length - 1 ? h('span', { class: 'crumb-current', 'aria-current': 'page' }, part[0]) : h('a', { class: 'crumb-link', href: part[1] }, part[0])]));
  }
  function renderShell() {
    const shell = window.SHELLS[state.layout];
    const root = document.documentElement;
    root.setAttribute('data-layout', state.layout); root.setAttribute('data-rail', state.rail);
    document.getElementById('app-header').innerHTML = shell.header;
    const roleLabel = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' }[state.role];
    const toggle = document.querySelector('[data-action="toggle-rail"]');
    if (toggle) {
      const show = () => { const expanded = state.rail === 'expanded'; toggle.setAttribute('aria-expanded', String(expanded)); toggle.setAttribute('aria-label', expanded ? 'Collapse navigation' : 'Expand navigation'); toggle.setAttribute('data-tip', expanded ? 'Collapse navigation' : 'Expand navigation'); const mark = toggle.querySelector('svg path:last-of-type'); if (mark) mark.setAttribute('d', expanded ? 'm16 15-3-3 3-3' : 'm14 9 3 3-3 3'); const label = toggle.querySelector('.nav-label'); if (label) label.textContent = expanded ? 'Collapse' : 'Expand'; };
      toggle.addEventListener('click', () => { state.rail = state.rail === 'expanded' ? 'collapsed' : 'expanded'; root.setAttribute('data-rail', state.rail); show(); });
      show();
    }
    document.querySelectorAll('#app-header a[href^="#/"]').forEach(a => a.addEventListener('click', event => { if (a.getAttribute('data-nav') !== 'library' && !a.classList.contains('theme-brand')) { event.preventDefault(); toast('The rest of the app is unchanged and not part of this prototype.'); } }));
    return { shell, roleLabel };
  }
  function route() {
    const { shell, roleLabel } = renderShell();
    const main = document.getElementById('main');
    const hashValue = location.hash || '';
    const sermonMatch = /^#\/sermons\/([^?]+)(?:\?loc=(.+))?$/.exec(hashValue);
    const locMatch = /^#\/locations\/([^?]+)/.exec(hashValue);
    if (locMatch && M.locations.some(l => l.id === locMatch[1])) state.loc = locMatch[1];
    const holder = h('div'); holder.innerHTML = shell.pre;
    main.replaceChildren(...holder.childNodes);
    main.querySelectorAll('[data-workspace-role], .workspace-toggle-role').forEach(node => { node.textContent = roleLabel; });
    const loc = M.locations.find(l => l.id === state.loc);
    if (sermonMatch) {
      const sermon = M.sermons.find(s => s.id === sermonMatch[1]);
      crumbs([[loc.name, '#/locations/' + loc.id], [sermon ? sermon.title : 'Sermon']]);
      main.append(detailStub(sermonMatch[1], sermonMatch[2] || state.loc));
      window.scrollTo(0, 0);
    } else {
      crumbs([[loc.name]]);
      main.append(historyPage());
      window.scrollTo(0, state.scroll[state.loc] || 0);
    }
    protoPanel();
  }
  document.addEventListener('click', event => { const link = event.target.closest && event.target.closest('a[href^="#/sermons/"]'); if (link) state.scroll[state.loc] = window.scrollY; }, true);
  window.addEventListener('hashchange', route);

  function protoPanel() {
    const host = document.getElementById('proto-root');
    if (params.get('chrome') === '0') { host.replaceChildren(); return; }
    const wasOpen = host.querySelector('details') ? host.querySelector('details').open : false;
    const choose = (label, value, options, onchange) => h('label', null, h('span', null, label), h('select', { onchange: event => onchange(event.target.value) }, ...options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))));
    host.replaceChildren(h('details', { class: 'proto-panel', open: wasOpen },
      h('summary', null, 'Prototype controls'),
      h('p', null, 'Not part of the design. Synthetic data.'),
      choose('Location', state.loc, M.locations.map(l => [l.id, l.id === 'riverbend' ? l.name + ' (213 sermons)' : l.id === 'harborview' ? l.name + ' (empty)' : l.id === 'longname' ? 'Long location name' : l.name]), value => { state.loc = value; if (location.hash.startsWith('#/locations/')) location.hash = '#/locations/' + value; else route(); }),
      choose('Role', state.role, [['owner', 'Owner'], ['editor', 'Editor'], ['viewer', 'Viewer (read only)']], value => { state.role = value; route(); }),
      choose('Layout', state.layout, [['a', 'Side rail (default)'], ['c', 'Top bar'], ['original', 'Original']], value => { state.layout = value; route(); }),
      h('button', { type: 'button', onclick: () => { try { localStorage.removeItem('proto_ch_view'); localStorage.removeItem('proto_ch_sort'); } catch (e) { /* ignore */ } location.href = location.pathname; } }, 'Reset everything')));
  }
  route();
})();
