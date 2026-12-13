// A Library place page (#/library/places/<id>, and #/library/places/none for No location): the place's preaching history.
// Owner, Admin and Editor get Edit location, whose modal holds the place tools (name, thumbnail, aliases, merge).
// Opens in Table by default and persists historyView independently of Library's locationView. The six sorts
// (historySort) are shared by Covers, Quick rows and Table and saved the same way. Each row's count pill ("3×") opens
// that sermon's dates and versions in place. Design: docs/prototypes/compact-history (Gold Stamp r1), DESIGN.md rules 36-40.
import { FOCUSABLE, focusWithRing, h, wrapFocus } from '../dom.js';
import { VIEWS, libraryHref, sermonHref } from '../router.js';
import { matchesQuery } from '../library-model.js';
import {
  DEFAULT_HISTORY_SORT, HISTORY_OCCASION_CAP, HISTORY_SORTS, HISTORY_SORT_KEYS, placeSubtitle, sermonsForLocation, sortHistoryRows, visibleLibrary
} from '../locations-model.js';
import { formatWhen, formatWhenShort, plural } from '../format.js';
import { canEdit } from '../permissions.js';
import { coverArt, isThemed, lineIcon, locationMiniArt, sermonMiniArt } from './covers.js';
import { COMPACT_QUERY, archivedSwitch, viewSwitcher } from './library.js';
import { emptyState } from './states.js';

const NOTES_NOTE = 'A PDF of this sermon\'s notes is stored. It is not necessarily the version used on each date.';
const sortEntry = key => HISTORY_SORTS.find(([value]) => value === key) || HISTORY_SORTS[0];
/** The Table headings that sort: [first press, second press]. */
const TABLE_SORTS = { title: ['title-asc', 'title-desc'], date: ['date-desc', 'date-asc'], count: ['count-desc', 'count-asc'] };
const ASCENDING = new Set(['title-asc', 'date-asc', 'count-asc']);
let stopWatchingWidth = null;

/** Scripture references, each kept whole (it never breaks inside itself), joined the way the page shows them. */
function refList(refs, joiner) {
  return refs.map((ref, i) => [h('span', { class: 'ch-ref' }, ref + (i < refs.length - 1 ? joiner : '')), i < refs.length - 1 ? ' ' : null]);
}

const archivedPill = sermon => (sermon.archived_at ? h('span', { class: 'pill pill-warn' }, 'Archived') : null);

/** Whether the sermon has stored PDF notes at all. It is about the sermon, not the version a given date used. */
function notesChip(row, label = 'PDF notes') {
  return row.hasNotes ? h('span', { class: 'notes-badge ch-notes', title: NOTES_NOTE }, lineIcon('file', 14), label) : null;
}

function latestText(row) {
  if (row.lastHere) return formatWhenShort(row.lastHere.date, row.lastHere.precision);
  return row.countHere ? 'Date unknown' : 'No preaching date yet';
}

/** One line per occasion: its date and the version used that day (blank when none). The pair shares a grid row. */
function occasionLine(event) {
  return h('div', { class: 'occasion' },
    h('span', { class: 'date-entry' },
      formatWhen(event.preached_on, event.date_precision),
      event.date_precision === 'needs_review' ? h('span', { class: 'pill pill-warn' }, 'Needs review') : null),
    h('span', { class: 'version-entry', 'data-version-used': '' }, event.version_label || null));
}

/** Edit sermon from a history row or card: the editor opens over this view, never in Settings. */
function editSermonButton(row, editSermon) {
  return h('button', {
    type: 'button', class: 'btn btn-sm sermon-edit-btn', id: `edit-sermon-${row.sermon.id}`,
    'data-action': 'edit-sermon', 'data-sermon-id': row.sermon.id,
    'aria-label': `Edit ${row.sermon.title}`,
    onclick: () => editSermon(row.sermon)
  }, lineIcon('edit', 14), 'Edit');
}

export function locationHistoryPage(ctx) {
  const { location: loc, state, client, view } = ctx;
  const activeView = VIEWS.includes(view) ? view : 'table';
  const editor = canEdit(state.role);
  const editSermon = editor && ctx.editSermon ? ctx.editSermon : null;
  const visible = visibleLibrary(state.items, state.events, state.includeArchived);
  const allRows = sermonsForLocation(loc.id, visible.items, visible.events);
  const subtitle = placeSubtitle(loc);
  // Open histories and their "Show N more dates" belong to this place and outlive a redraw, a view change and a visit to a sermon.
  state.historyOpen ||= {};
  const opened = state.historyOpen[loc.id] ||= { open: new Set(), more: new Set() };
  let sort = HISTORY_SORT_KEYS.includes(ctx.sort) ? ctx.sort : DEFAULT_HISTORY_SORT;
  const href = id => sermonHref(id, { loc: loc.id });

  const results = h('div', { class: 'results', id: 'history-results' });
  const count = h('p', { class: 'result-count ch-count', id: 'history-result-count' });
  const search = h('input', {
    id: 'history-search', class: 'input', type: 'search', placeholder: 'Search sermons preached here…',
    value: state.historyQueries?.[loc.id] || '', autocomplete: 'off', 'aria-controls': 'history-results',
    oninput: event => { state.historyQueries[loc.id] = event.target.value; refresh(); }
  });
  const searchWrap = h('div', { class: 'search-input-wrap filter-search' },
    h('label', { class: 'sr-only', for: 'history-search' }, 'Search sermons preached here'),
    lineIcon('search', 16),
    search);

  // ---------- the count pill and the opened dates ----------
  function occasionsList(row, events = null) {
    const list = events || row.events;
    const showAll = opened.more.has(row.sermon.id) || list.length <= HISTORY_OCCASION_CAP;
    const shown = showAll ? list : list.slice(0, HISTORY_OCCASION_CAP);
    const rest = list.length - shown.length;
    return [
      h('div', { class: 'dates-stack occasions' }, ...shown.map(occasionLine)),
      rest === 0 && row.hasNotes && !events ? h('p', { class: 'ch-notes-note' }, NOTES_NOTE) : null,
      rest > 0 ? h('button', {
        type: 'button', class: 'btn btn-quiet btn-sm ch-more-dates', 'data-action': 'more-dates', 'data-sermon-id': row.sermon.id,
        onclick: () => { opened.more.add(row.sermon.id); refresh({ focus: `[data-history="${row.sermon.id}"]` }); }
      }, `Show ${plural(rest, 'more date')}`) : null
    ];
  }

  function toggleHistory(row) {
    const id = row.sermon.id;
    if (opened.open.has(id)) { opened.open.delete(id); opened.more.delete(id); } else opened.open.add(id);
    refresh({ focus: `[data-toggle="${id}"]`, quiet: true });
    ctx.announce?.(opened.open.has(id) ? `${plural(row.countHere, 'date')} shown for ${row.sermon.title}` : `Dates hidden for ${row.sermon.title}`);
  }

  /** How many times here, and the way into the dates. A sermon never preached here has no pill. */
  function countToggle(row, variant) {
    if (!row.countHere) return variant === 'card' ? null : h('span', { class: 'ch-count-none', 'aria-hidden': 'true' });
    const id = row.sermon.id;
    return h('button', {
      type: 'button', class: `ch-toggle ch-toggle-${variant}`, 'data-toggle': id, 'data-many': row.countHere > 1 ? '' : null,
      'aria-expanded': String(opened.open.has(id)), 'aria-controls': `history-${variant}-${id}`,
      'aria-label': `Preached ${plural(row.countHere, 'time')} here. Show dates and versions for ${row.sermon.title}`,
      title: `Preached ${plural(row.countHere, 'time')} here`,
      onclick: () => toggleHistory(row)
    }, h('span', { class: 'ch-pill' },
      h('span', { class: 'ch-times' }, `${row.countHere}×`, h('span', { class: variant === 'card' ? null : 'ch-here' }, ' here')),
      lineIcon('chevronDown', 14)));
  }

  const historyGroup = (row, variant, extraClass = '') => h('div', {
    class: `ch-history${extraClass}`, id: `history-${variant}-${row.sermon.id}`, 'data-history': row.sermon.id,
    tabindex: '-1', role: 'group', 'aria-label': 'Dates preached here'
  }, occasionsList(row));

  // ---------- Quick rows ----------
  function quickRows(rows) {
    return h('ul', { class: 'ch-rows', 'data-rows': '' }, ...rows.map(row => {
      const { sermon } = row;
      const refs = sermon.scripture_references || [];
      const open = opened.open.has(sermon.id);
      return h('li', { class: 'ch-row', 'data-open': String(open), 'data-sermon': sermon.id },
        h('a', { class: 'ch-row-link', href: href(sermon.id), 'data-solo': refs.length ? null : '' },
          sermonMiniArt(sermon, { className: 'ch-art', iconSize: 16 }),
          h('span', { class: 'ch-title' }, h('strong', null, sermon.title), archivedPill(sermon)),
          h('span', { class: 'ch-meta' },
            h('span', { class: `ch-date${row.lastHere ? '' : ' ch-date-none'}` }, latestText(row)),
            refs.length ? h('span', { class: 'ch-scripture' }, refList(refs, ';')) : null,
            row.hasNotes ? [refs.length ? h('span', { class: 'ch-gap' }, ' ') : null, notesChip(row)] : null)),
        countToggle(row, 'row'),
        open ? historyGroup(row, 'row') : null);
    }));
  }

  // ---------- Table ----------
  function sortHeading(label, key, extraClass) {
    const [primary, reverse] = TABLE_SORTS[key];
    const active = sort === primary || sort === reverse;
    const ascending = ASCENDING.has(sort);
    const next = sort === primary ? reverse : primary;
    return h('th', { scope: 'col', class: extraClass, 'aria-sort': active ? (ascending ? 'ascending' : 'descending') : null },
      h('button', {
        type: 'button', class: 'ch-th-sort', 'data-th-sort': key, title: `Sort by ${sortEntry(next)[1].toLowerCase()}`,
        onclick: () => setSort(next, `[data-th-sort="${key}"]`)
      }, label, lineIcon(active ? (ascending ? 'chevronUp' : 'chevronDown') : 'sortBoth', 14)));
  }

  function historyTable(rows) {
    return h('div', { class: 'table-wrap' }, h('table', { class: 'sermon-table history-table ch-table' },
      h('caption', { class: 'sr-only' }, 'Preaching history'),
      h('thead', null, h('tr', null,
        sortHeading('Sermon', 'title'),
        h('th', { scope: 'col' }, 'Scripture'),
        sortHeading('Latest date and version', 'date'),
        sortHeading('Times here', 'count', 'num'),
        h('th', { scope: 'col' }, 'Sermon notes'),
        editSermon ? h('th', { scope: 'col' }, 'Actions') : null)),
      h('tbody', null, ...rows.map(row => {
        const { sermon } = row;
        const link = href(sermon.id);
        const refs = sermon.scripture_references || [];
        const open = opened.open.has(sermon.id);
        const earlier = row.countHere - 1;
        return h('tr', {
          class: 'clickable-row', 'data-sermon': sermon.id,
          onclick: event => { if (event.target?.closest?.('a, button, input, select')) return; ctx.setHash(link); }
        },
        h('th', { scope: 'row', 'data-label': 'Sermon' }, h('a', { class: 'row-title-link', href: link }, sermon.title), archivedPill(sermon)),
        h('td', { 'data-label': 'Scripture' }, refs.length ? refList(refs, ';') : null),
        h('td', { 'data-label': 'Latest date and version', class: 'ch-dates-cell' },
          !row.countHere ? h('span', { class: 'muted' }, 'No preaching date yet') : [
            h('div', { class: 'dates-stack occasions' }, occasionLine(row.events[0])),
            earlier > 0 ? h('button', {
              type: 'button', class: 'ch-earlier', 'data-toggle': sermon.id, 'aria-expanded': String(open), 'aria-controls': `history-table-${sermon.id}`,
              'aria-label': `${open ? 'Hide' : 'Show'} ${plural(earlier, 'earlier date')} for ${sermon.title}`,
              onclick: () => toggleHistory(row)
            }, open ? 'Hide earlier' : `+${earlier} earlier`, lineIcon('chevronDown', 14)) : null,
            open && earlier > 0 ? h('div', { class: 'ch-earlier-list', id: `history-table-${sermon.id}`, 'data-history': sermon.id, tabindex: '-1' },
              occasionsList(row, row.events.slice(1))) : null
          ]),
        h('td', { 'data-label': 'Times here', class: 'num tabular' }, String(row.countHere)),
        h('td', { 'data-label': 'Sermon notes' }, notesChip(row, 'Sermon PDF notes')),
        editSermon ? h('td', { 'data-label': 'Actions', class: 'actions-cell' }, editSermonButton(row, editSermon)) : null);
      }))));
  }

  // ---------- Covers ----------
  function historyCovers(rows) {
    return h('div', { class: 'cards-grid history-cards-grid ch-cards' }, ...rows.map((row, order) => {
      const { sermon } = row;
      const refs = sermon.scripture_references || [];
      const open = opened.open.has(sermon.id);
      return h('article', { class: 'sermon-card', 'data-sermon': sermon.id, style: { '--order': Math.min(order, 24) } },
        coverArt(sermon),
        h('div', { class: 'card-body' },
          h('h3', null, h('a', { class: 'card-link', href: href(sermon.id) }, sermon.title)),
          refs.length ? h('p', { class: 'card-scripture' }, refs.join(' · ')) : null,
          h('p', { class: 'card-meta' }, row.lastHere ? `Last preached ${formatWhenShort(row.lastHere.date, row.lastHere.precision)}` : latestText(row)),
          row.hasNotes ? h('p', { class: 'card-meta ch-card-notes' }, notesChip(row, 'Sermon PDF notes')) : null,
          sermon.archived_at ? h('p', { class: 'ch-card-flags' }, archivedPill(sermon)) : null,
          row.countHere ? h('div', { class: 'ch-card-foot' }, countToggle(row, 'card')) : null,
          open ? historyGroup(row, 'card', ' ch-card-history') : null,
          editSermon ? editSermonButton(row, editSermon) : null));
    }));
  }

  // ---------- toolbar: search, sort, Include archived, view switch; on phones the sort and archived move into a sheet ----------
  const sortSelect = h('select', {
    id: 'history-sort', class: 'select', 'aria-label': 'Sort sermons', 'data-focus-key': 'history-sort',
    onchange: event => setSort(event.target.value)
  }, ...HISTORY_SORTS.map(([value, label]) => h('option', { value, selected: value === sort }, label)));
  const archived = archivedSwitch({
    checked: state.includeArchived,
    onChange: on => { state.filterSheetFocus = 'include-archived'; ctx.setIncludeArchived?.(on); }
  });
  const viewSwitch = viewSwitcher(activeView, next => ctx.setHistoryView(next), 'Preaching history display mode');

  const sortLong = h('span', { class: 'ch-sort-long' });
  const sortShort = h('span', { class: 'ch-sort-short' });
  const archivedDot = h('span', { class: 'ch-sort-dot', hidden: !state.includeArchived }, h('span', { class: 'sr-only' }, ', archived included'));
  const sortButton = h('button', {
    type: 'button', class: 'btn filters-btn ch-sort-btn', id: 'history-sort-button', 'data-action': 'open-sort',
    'aria-haspopup': 'dialog', 'aria-controls': 'history-sort-sheet', onclick: () => openSheet()
  }, lineIcon('sort', 18), h('span', { class: 'sr-only' }, 'Sort and filter: '), h('span', { class: 'filters-label ch-sort-label' }, sortLong, sortShort), archivedDot);

  const sheetSlot = (label, forId) => {
    const slot = h('div', { class: 'sheet-slot' });
    return { slot, field: h('div', { class: 'sheet-field' }, label ? h('label', { class: 'sheet-label', for: forId }, label) : null, slot) };
  };
  const sheetFields = { sort: sheetSlot('Sort by', 'history-sort'), archived: sheetSlot(null) };
  const sheetTitle = h('h2', { id: 'history-sort-sheet-title', class: 'sheet-title', tabindex: '-1' }, 'Sort and filter');
  const sheetDone = h('button', { type: 'button', class: 'btn btn-primary sheet-done', 'data-action': 'apply-sort', onclick: () => sheet.close() }, 'Show sermons');
  const sheet = h('dialog', {
    id: 'history-sort-sheet', class: 'filter-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'history-sort-sheet-title', 'data-dialog': 'history-sort',
    onclick: event => { if (event.target === sheet) sheet.close(); }, // a click on the backdrop lands on the dialog itself
    onkeydown: event => {
      if (event.key === 'Escape') { event.preventDefault(); sheet.close(); return; }
      if (event.key !== 'Tab') return;
      const items = [...sheet.querySelectorAll(FOCUSABLE)].filter(item => !item.closest('[hidden]'));
      const target = wrapFocus(items.indexOf(document.activeElement), items.length, event.shiftKey);
      if (target !== null) { event.preventDefault(); items[target]?.focus(); }
    },
    onfocusin: event => { const id = event.target?.getAttribute?.('id'); if (id) state.filterSheetFocus = id; },
    // A widened window closes the sheet after the button has left the toolbar: focus then goes to the select that replaced it.
    onclose: () => { state.historySheetOpen = false; sheet.remove(); focusWithRing(sortButton.isConnected === false ? sortSelect : sortButton); }
  },
  h('div', { class: 'filter-sheet-panel' },
    h('div', { class: 'filter-sheet-head' },
      sheetTitle,
      h('button', { type: 'button', class: 'icon-btn sheet-close', 'aria-label': 'Close sort and filter', 'data-action': 'close-sort', onclick: () => sheet.close() }, lineIcon('close', 18))),
    h('div', { class: 'filter-sheet-body' }, sheetFields.sort.field, sheetFields.archived.field),
    h('div', { class: 'filter-sheet-foot' },
      h('button', { type: 'button', class: 'btn sheet-clear', id: 'history-sort-clear', 'data-action': 'clear-sort', onclick: clearAll }, 'Clear all'),
      sheetDone)));

  // The sheet joins the page only while it is open, so a closed page holds no second dialog.
  function openSheet(focusId) {
    if (sheet.open) return;
    state.historySheetOpen = true;
    page.append(sheet);
    sheet.showModal();
    ((focusId && sheet.querySelector(`[id="${focusId}"]`)) || sheetTitle).focus();
  }

  /** Clear all: newest first and archived sermons hidden again. */
  function clearAll() {
    setSort(DEFAULT_HISTORY_SORT);
    sortSelect.focus();
    if (state.includeArchived) { state.filterSheetFocus = 'history-sort'; ctx.setIncludeArchived?.(false); }
  }

  function setSort(next, focus) {
    if (!HISTORY_SORT_KEYS.includes(next)) return;
    sort = next;
    ctx.setHistorySort?.(next);
    refresh({ focus, quiet: true });
    ctx.announce?.(`Sorted by ${sortEntry(next)[1].toLowerCase()}`);
  }

  const media = globalThis.matchMedia?.(COMPACT_QUERY);
  const narrow = globalThis.matchMedia?.('(max-width: 960px)');
  const isCompact = () => Boolean(media?.matches);
  const headRight = h('div', { class: 'ch-head-right' });
  const filterLeft = h('div', { class: 'filter-left' });
  const filterRight = h('div', { class: 'filter-right' });
  const selects = h('div', { class: 'filter-selects' });
  let arranged = null;
  /** One set of controls and ids at any width: they move between the toolbar, the heading row and the sheet. */
  function arrange() {
    search.setAttribute('placeholder', narrow?.matches ? 'Search sermons…' : 'Search sermons preached here…');
    const compact = isCompact();
    if (compact === arranged) return;
    arranged = compact;
    if (compact) {
      filterLeft.replaceChildren(searchWrap, sortButton);
      sheetFields.sort.slot.replaceChildren(sortSelect);
      sheetFields.archived.slot.replaceChildren(archived);
      filterRight.replaceChildren();
      headRight.replaceChildren(viewSwitch);
    } else {
      if (sheet.open) sheet.close();
      filterLeft.replaceChildren(searchWrap);
      selects.replaceChildren(sortSelect);
      filterRight.replaceChildren(selects, archived, viewSwitch);
      headRight.replaceChildren();
    }
  }

  // ---------- results ----------
  function refresh({ focus = null, quiet = false } = {}) {
    const q = state.historyQueries?.[loc.id] || '';
    const shown = sortHistoryRows(allRows.filter(row => matchesQuery(row.sermon, q)), sort);
    sortSelect.value = sort;
    const [, , long, short] = sortEntry(sort);
    sortLong.textContent = long;
    sortShort.textContent = short;
    if (q.trim()) count.removeAttribute('data-idle'); else count.setAttribute('data-idle', '');
    count.textContent = q.trim() ? `${shown.length} of ${plural(allRows.length, 'sermon')}` : plural(allRows.length, 'sermon');
    sheetDone.textContent = `Show ${plural(shown.length, 'sermon')}`;
    if (!quiet) ctx.announce?.(`Showing ${plural(shown.length, 'sermon')}` + (q.trim() ? ` matching “${q.trim()}”` : ''));
    if (!shown.length) {
      results.replaceChildren(allRows.length === 0
        ? emptyState({
          title: 'No sermons preached here yet',
          body: editor ? 'Add the first preaching for this location.' : 'Nothing has been logged at this location yet.',
          actions: editor ? [h('button', { type: 'button', class: 'btn btn-primary', onclick: () => ctx.addPreaching(loc.id) }, 'Add preaching')] : []
        })
        : emptyState({
          title: 'No matching sermons',
          body: 'Try a different title, Scripture reference, or tag.',
          actions: [h('button', {
            type: 'button', class: 'btn',
            onclick: () => { state.historyQueries[loc.id] = ''; search.value = ''; refresh(); search.focus(); }
          }, 'Clear search')]
        }));
    } else if (activeView === 'covers') results.replaceChildren(historyCovers(shown));
    else if (activeView === 'rows') results.replaceChildren(quickRows(shown));
    else results.replaceChildren(historyTable(shown));
    if (focus) results.querySelector(focus)?.focus();
  }

  const stat = (value, label) => h('div', { class: 'stat-item' }, h('strong', { class: 'tabular' }, String(value)), h('span', null, label));

  const page = h('div', { class: `location-history history-${activeView} browse-page`, 'data-view': 'location-history', 'data-place-page': '', 'data-location-id': loc.id },
    isThemed(state?.layout) ? null : h('div', { class: 'back-bar' },
      h('a', { class: 'back-link', href: libraryHref(state.locationFilters) }, lineIcon('arrowLeft', 16), 'Library')),
    h('header', { class: 'location-hero' },
      locationMiniArt(loc, client, { size: 'lg' }),
      h('div', { class: 'location-hero-info' },
        h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, loc.display_name),
        subtitle ? h('p', { class: 'page-summary' }, subtitle) : null),
      h('div', { class: 'page-head-actions' },
        editor && !loc.isFallback
          ? h('button', {
            type: 'button', class: 'btn', 'data-action': 'edit-location', 'data-location-id': loc.id, 'aria-label': 'Edit location', title: 'Edit location',
            onclick: () => ctx.editLocation(loc)
          }, lineIcon('edit', 16), h('span', { class: 'btn-label' }, 'Edit location'))
          : null,
        editor
          ? h('button', {
            type: 'button', class: 'btn btn-primary', 'data-action': 'add-preaching', 'aria-label': 'Add preaching', title: 'Add preaching',
            onclick: () => ctx.addPreaching(loc.id)
          }, lineIcon('plus', 16), h('span', { class: 'btn-label' }, 'Add preaching'))
          : h('span', { class: 'pill' }, 'View-only access'))),
    h('div', { class: 'stats-strip' },
      stat(allRows.length, 'Unique sermons'),
      stat(allRows.reduce((sum, row) => sum + row.countHere, 0), 'Preachings'),
      // Left out, not shown as a dash, when nothing here has a usable date.
      loc.last_preached_on ? stat(formatWhenShort(loc.last_preached_on, loc.last_date_precision), 'Last preached') : null),
    h('div', { class: 'ch-head' },
      h('div', { class: 'ch-head-left' }, h('h2', { class: 'section-heading' }, 'Preaching history'), count),
      headRight),
    h('div', { class: 'filter-bar' }, filterLeft, filterRight),
    results);

  arrange();
  const onWidthChange = () => {
    if (page.isConnected === false) { stopWatchingWidth?.(); stopWatchingWidth = null; return; }
    arrange();
  };
  // One place page is live at a time: the page this one replaces stops listening, so redraws do not pile up listeners.
  stopWatchingWidth?.();
  stopWatchingWidth = null;
  if (media?.addEventListener) {
    media.addEventListener('change', onWidthChange);
    narrow?.addEventListener?.('change', onWidthChange);
    stopWatchingWidth = () => { media.removeEventListener('change', onWidthChange); narrow?.removeEventListener?.('change', onWidthChange); };
  }
  refresh();
  // A redraw while the sheet was open (Include archived reloads the counts) puts it back where the person was.
  if (state.historySheetOpen && isCompact()) {
    queueMicrotask(() => { if (page.isConnected !== false) openSheet(state.filterSheetFocus); });
  } else state.historySheetOpen = false;
  return page;
}
