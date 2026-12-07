// Library page (#/library): the location directory. Covers by default, plus Quick rows and Table.
// No Calendar option anywhere. The toolbar is built once and only the results region updates while
// typing, so the search input keeps focus.
import { FOCUSABLE, focusWithRing, h, wrapFocus } from '../dom.js';
import { describeError } from '../api.js';
import { VIEWS, VIEW_LABELS, cleanQuery, locationHref, sermonHref } from '../router.js';
import {
  DEFAULT_LOCATION_SORT, FILTER_LEVELS, LOCATION_SORTS, NO_FILTERS, NO_LOCATION_ID, directoryLocations, directoryTotals,
  filterAndSortLocations, hasLocationFilters, locationFilterOptions, locationsToComplete, matchesLocationFilters, placeSubtitle, visibleLibrary
} from '../locations-model.js';
import { MAX_WORDS } from '../library-search.js';
import { groupOccasionsByPlace, matchedOn } from '../search-model.js';
import { formatWhenShort, plural } from '../format.js';
import { canEdit } from '../permissions.js';
import { lineIcon, locationCoverArt, locationMiniArt } from './covers.js';
import { emptyState } from './states.js';
import { completeLink } from './locations-complete.js';

function lastPreachedLine(loc) {
  return loc.last_preached_on
    ? `Last preached ${formatWhenShort(loc.last_preached_on, loc.last_date_precision)}`
    : 'No preachings yet';
}

/**
 * How many cards sit in the first row of the Covers grid: two up to the phone breakpoint (720px), else as many 195px
 * columns as the window holds, at most six. An estimate that errs high only loads a few more photos at once.
 */
export function firstRowCount() {
  const width = globalThis.innerWidth || 0;
  return width <= 720 ? 2 : Math.max(2, Math.min(6, Math.floor(width / 209)));
}

/** Quick rows with a photo that sit near the top of the list: the ones a phone shows without scrolling. */
const PRIORITY_QUICK_ROWS = 6;

function locationCard(loc, order, { client, editor, editLocation, priority = false }) {
  const subtitle = placeSubtitle(loc);
  const titleNode = h('h2', { class: 'location-cover-title' },
    h('a', { class: 'card-link', href: locationHref(loc.id) }, loc.display_name));
  return h('article', {
    class: 'sermon-card location-card',
    'data-location-card': '',
    'data-location-id': loc.id,
    style: { '--order': Math.min(order, 24) }
  },
  locationCoverArt(loc, client, titleNode, { priority }),
  h('div', { class: 'card-body' },
    subtitle ? h('p', { class: 'card-place-sub' }, subtitle) : null,
    h('p', { class: 'card-meta' }, `${plural(loc.sermon_count, 'sermon')} · ${plural(loc.event_count, 'preaching')}`),
    h('p', { class: 'card-meta' }, lastPreachedLine(loc))),
  editor && !loc.isFallback
    ? h('button', {
      type: 'button',
      class: 'card-edit-btn',
      'data-action': 'edit-location',
      'data-location-id': loc.id,
      'aria-label': `Edit ${loc.display_name}`,
      title: 'Edit location and thumbnail',
      onclick: () => editLocation(loc)
    }, lineIcon('edit', 16))
    : null);
}

function locationQuickRow(loc, { client, priority = false }) {
  const subtitle = placeSubtitle(loc);
  const activity = loc.last_preached_on
    ? `Last ${formatWhenShort(loc.last_preached_on, loc.last_date_precision)}`
    : 'No preachings yet';
  return h('li', null,
    h('a', { class: 'quick-row location-quick-row', href: locationHref(loc.id) },
      locationMiniArt(loc, client, { priority }),
      h('span', { class: 'row-main' },
        h('strong', null, loc.display_name),
        h('span', { class: 'row-sub' }, [subtitle, activity].filter(Boolean).join(' · '))),
      h('span', { class: 'row-metric' }, h('strong', null, String(loc.sermon_count)), ' sermons'),
      h('span', { class: 'row-metric' }, h('strong', null, String(loc.event_count)), ' preachings'),
      h('span', { class: 'row-chevron', 'aria-hidden': 'true' }, lineIcon('chevronRight', 16))));
}

function locationTable(items, { navigate }) {
  const head = ['Location', 'Unique sermons', 'Preachings', 'First preached', 'Last preached'];
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'sermon-table locations-table' },
      h('caption', { class: 'sr-only' }, 'Locations'),
      h('thead', null, h('tr', null, ...head.map(label => h('th', { scope: 'col' }, label)))),
      h('tbody', null, ...items.map(loc => {
        const href = locationHref(loc.id);
        const subtitle = placeSubtitle(loc);
        return h('tr', {
          class: 'clickable-row',
          onclick: event => {
            if (event.target?.closest?.('a, button, input, select')) return;
            navigate(href);
          }
        },
        h('th', { scope: 'row', 'data-label': 'Location' },
          h('a', { class: 'row-title-link', href }, loc.display_name),
          subtitle ? h('p', { class: 'table-sub muted' }, subtitle) : null),
        h('td', { 'data-label': 'Unique sermons', class: 'num tabular' }, String(loc.sermon_count)),
        h('td', { 'data-label': 'Preachings', class: 'num tabular' }, String(loc.event_count)),
        h('td', { 'data-label': 'First preached', class: 'tabular' }, loc.first_preached_on ? formatWhenShort(loc.first_preached_on, loc.first_date_precision) : '—'),
        h('td', { 'data-label': 'Last preached', class: 'tabular' }, loc.last_preached_on ? formatWhenShort(loc.last_preached_on, loc.last_date_precision) : '—'));
      }))));
}


/**
 * One sermon hit from the quick search. Its title opens the sermon with a location for context: a location already
 * listed above it if the sermon was preached there, else one the filters allow, else its newest. Every location it
 * was preached at is listed as its own link.
 */
function sermonHitItem(hit, { listed, allowed }) {
  const places = groupOccasionsByPlace(hit.occasions);
  if (!places.length) places.push({ placeId: NO_LOCATION_ID, placeName: 'No location', occasions: [] });
  const primary = places.find(p => listed.has(p.placeId)) || places.find(p => allowed.has(p.placeId)) || places[0];
  const details = [hit.series_name ? `Series: ${hit.series_name}` : '', ...(hit.scripture_references || []), hit.archived ? 'Archived' : '']
    .filter(Boolean).join(' · ');
  const matched = matchedOn(hit.matched_on);
  return h('li', { class: 'result-item', 'data-library-sermon': hit.sermon_id },
    h('a', { class: 'result-title', href: sermonHref(hit.sermon_id, { loc: primary.placeId }) }, hit.sermon_title),
    details ? h('p', { class: 'muted' }, details) : null,
    matched ? h('p', { class: 'result-meta' }, h('span', { class: 'muted' }, matched)) : null,
    h('ul', { class: 'occurrence-list', 'aria-label': 'Preaching locations and dates' },
      ...places.map(entry => h('li', { class: 'occurrence-item' },
        lineIcon('pin', 14),
        h('a', { class: 'occurrence-link', href: sermonHref(hit.sermon_id, { loc: entry.placeId }) }, entry.placeName),
        entry.occasions.length
          ? h('span', { class: 'muted' }, ` · ${entry.occasions.map(o => formatWhenShort(o.preached_on, o.date_precision)).join(', ')}`)
          : null))));
}

const groupSection = (kind, title, count, ...body) => h('section', {
  class: 'result-group library-search-group', 'data-search-group': kind, 'aria-labelledby': `library-group-${kind}`
}, h('h2', { id: `library-group-${kind}` }, title, count === null ? null : [' ', h('span', { class: 'count' }, `(${count})`)]), ...body);

/** The "Include archived" switch shared by Library, location history and search. Off by default. */
export function archivedSwitch({ checked, onChange, id = 'include-archived' }) {
  const input = h('input', {
    id, type: 'checkbox', role: 'switch', checked: Boolean(checked),
    'data-include-archived': '', 'data-focus-key': id,
    onchange: event => onChange(Boolean(event.target.checked))
  });
  return h('label', { class: 'check archived-switch', for: id }, input, ' Include archived');
}

/** Covers, Quick rows and Table as icon-only buttons: the name is the aria-label (and the tooltip), the active one is aria-pressed. */
export function viewSwitcher(active, onChange, ariaLabel = 'Display mode') {
  return h('div', { class: 'segmented view-switcher', role: 'group', 'aria-label': ariaLabel },
    ...VIEWS.map(view => h('button', {
      type: 'button',
      'data-view-option': view,
      'aria-label': VIEW_LABELS[view],
      title: VIEW_LABELS[view],
      'aria-pressed': String(view === active),
      onclick: () => onChange(view)
    }, lineIcon(view, 20))));
}

/** Phones (640px and narrower) keep the sort, archived and place controls in a sheet behind one Filters button. */
export const COMPACT_QUERY = '(max-width: 640px)';
let stopWatchingWidth = null;
const SEARCH_LABEL = 'Search sermons or locations';

export function libraryPage(ctx) {
  const { state, client, view } = ctx;
  const activeView = VIEWS.includes(view) ? view : 'covers';
  const editor = canEdit(state.role);
  const allLocations = directoryLocations(state.places, state.fallback);
  const visible = visibleLibrary(state.items, state.events, state.includeArchived);
  const totals = directoryTotals(state.places, visible.items, visible.events);

  // The sermon stage of the search box (see library-search.js). Absent, the box only filters locations.
  const sermons = ctx.sermonSearch;
  const results = h('div', { class: 'results', id: 'results' });
  const count = h('p', { class: 'result-count', id: 'result-count' });
  const searchActions = h('span', { class: 'results-search-actions' });
  // Persistent, so a change of its text is spoken: the sermon stage's loading, result and error messages.
  const sermonStatus = h('p', { class: 'sr-only', id: 'library-sermon-status', role: 'status', 'aria-live': 'polite' });

  const search = h('input', {
    id: 'location-search',
    class: 'input',
    type: 'search',
    placeholder: SEARCH_LABEL,
    value: state.locationQuery || '',
    autocomplete: 'off',
    'aria-controls': 'results',
    oninput: event => { state.locationQuery = event.target.value; sermons?.input(state.locationQuery, state.includeArchived); refresh(); }
  });
  function clearSearch() {
    state.locationQuery = '';
    search.value = '';
    sermons?.input('', state.includeArchived);
    refresh();
    search.focus();
  }

  // Continent, Country and City filters. They keep the address in step through ctx.setLocationFilters.
  let filters = { ...NO_FILTERS, ...state.locationFilters };
  const filterSelects = {};
  const filterNames = { continent: ['Continent', 'All continents'], country: ['Country', 'All countries'], city: ['City', 'All cities'] };
  for (const level of FILTER_LEVELS) {
    filterSelects[level] = h('select', {
      id: `location-filter-${level}`,
      class: 'select',
      'data-location-filter': level,
      'aria-label': `Filter by ${filterNames[level][0].toLowerCase()}`,
      onchange: event => { filters = { ...filters, [level]: event.target.value }; refresh(); ctx.setLocationFilters?.(filters); }
    });
  }
  const clearFilters = h('button', {
    type: 'button',
    id: 'location-filter-clear',
    class: 'btn btn-quiet btn-sm',
    'data-filter-clear': '',
    onclick: resetFilters
  }, 'Clear filters');

  function resetFilters() {
    filters = { ...NO_FILTERS };
    refresh();
    ctx.setLocationFilters?.(filters);
    // On a phone the selects sit in the closed sheet, which is not on the page: focus the search box instead.
    (isCompact() ? search : filterSelects.continent).focus();
  }

  /** Rebuild each select from the current options and drop a selection that no longer fits. Returns the option labels in use. */
  function syncFilters() {
    const { options, filters: valid } = locationFilterOptions(allLocations, filters);
    filters = valid;
    state.locationFilters = filters;
    for (const level of FILTER_LEVELS) {
      const select = filterSelects[level];
      select.replaceChildren(
        h('option', { value: '', selected: !filters[level] }, filterNames[level][1]),
        ...options[level].map(option => h('option', { value: option.value, selected: option.value === filters[level] }, option.label)));
      select.value = filters[level];
      if (options[level].length) select.removeAttribute('disabled'); else select.setAttribute('disabled', '');
    }
    if (hasLocationFilters(filters)) clearFilters.removeAttribute('disabled'); else clearFilters.setAttribute('disabled', '');
    return FILTER_LEVELS.filter(level => filters[level]).map(level => options[level].find(option => option.value === filters[level]).label);
  }

  const sortSelect = h('select', {
    id: 'location-sort',
    class: 'select',
    'aria-label': 'Sort locations',
    onchange: event => { state.locationSort = event.target.value; refresh(); }
  }, ...LOCATION_SORTS.map(([value, label]) => h('option', { value, selected: (state.locationSort || DEFAULT_LOCATION_SORT) === value }, label)));

  // Filters sheet (phones): the sort, archived and place controls move between their desktop spots and the sheet
  // as the viewport crosses COMPACT_QUERY, so there is one set of controls and one set of ids at any width.
  const media = globalThis.matchMedia?.(COMPACT_QUERY);
  const isCompact = () => Boolean(media?.matches);
  // Safari does not focus a checkbox when it is tapped, so the switch records itself as the control to return to after the redraw.
  const archived = archivedSwitch({
    checked: state.includeArchived,
    onChange: on => { state.filterSheetFocus = 'include-archived'; ctx.setIncludeArchived?.(on); }
  });
  const viewSwitch = viewSwitcher(activeView, next => ctx.setLocationView(next), 'Library display mode');
  const addAction = editor
    ? h('button', {
      type: 'button', class: 'btn btn-primary', 'data-action': 'add-preaching', 'aria-label': 'Add preaching', title: 'Add preaching',
      onclick: () => ctx.addPreaching()
    }, lineIcon('plus', 18), h('span', { class: 'btn-label' }, 'Add preaching'))
    : h('span', { class: 'pill' }, 'View-only access');
  // New location sits beside the count on wide screens and joins the title row, icon only, on a phone.
  const newLocation = editor
    ? h('button', {
      type: 'button', class: 'btn btn-quiet btn-sm', 'data-action': 'new-location', 'aria-label': 'New location', title: 'New location',
      onclick: () => ctx.newLocation()
    }, h('span', { class: 'icon-wide' }, lineIcon('plus', 15)), h('span', { class: 'icon-phone' }, lineIcon('pin', 18)), h('span', { class: 'btn-label' }, 'New location'))
    : null;
  const headActions = h('div', { class: 'page-head-actions' });
  const resultsActions = h('div', { class: 'results-actions' });
  const selectsHost = h('div', { class: 'filter-selects' });
  const rightHost = h('div', { class: 'filter-right' });
  const placesHost = h('div', { class: 'filter-places', role: 'group', 'aria-label': 'Filter by place' });

  const sheetTitleId = 'library-filter-sheet-title';
  const sheetSlot = (label, forId) => {
    const slot = h('div', { class: 'sheet-slot' });
    return { slot, field: h('div', { class: 'sheet-field' }, label ? h('label', { class: 'sheet-label', for: forId }, label) : null, slot) };
  };
  const sheetFields = {
    sort: sheetSlot('Sort by', 'location-sort'),
    archived: sheetSlot(null),
    continent: sheetSlot('Continent', 'location-filter-continent'),
    country: sheetSlot('Country', 'location-filter-country'),
    city: sheetSlot('City', 'location-filter-city')
  };
  const filtersCount = h('span', { class: 'filters-count', id: 'library-filters-count', 'aria-hidden': 'true', hidden: true }, '0');
  const filtersButton = h('button', {
    type: 'button', class: 'btn filters-btn', id: 'library-filters-button', 'data-action': 'open-filters',
    'aria-haspopup': 'dialog', 'aria-controls': 'library-filter-sheet', onclick: () => openSheet()
  }, lineIcon('sliders', 18), h('span', { class: 'filters-label' }, 'Filters'), filtersCount);
  const sheetTitle = h('h2', { id: sheetTitleId, class: 'sheet-title', tabindex: '-1' }, 'Filters');
  const sheetDone = h('button', { type: 'button', class: 'btn btn-primary sheet-done', 'data-action': 'apply-filters', onclick: () => sheet.close() }, 'Show locations');
  const sheet = h('dialog', {
    id: 'library-filter-sheet', class: 'filter-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': sheetTitleId, 'data-dialog': 'library-filters',
    onclick: event => { if (event.target === sheet) sheet.close(); }, // a click on the backdrop lands on the dialog itself
    onkeydown: event => {
      if (event.key === 'Escape') { event.preventDefault(); sheet.close(); return; }
      if (event.key !== 'Tab') return;
      const items = [...sheet.querySelectorAll(FOCUSABLE)].filter(item => !item.closest('[hidden]'));
      const target = wrapFocus(items.indexOf(document.activeElement), items.length, event.shiftKey);
      if (target !== null) { event.preventDefault(); items[target]?.focus(); }
    },
    onfocusin: event => { const id = event.target?.getAttribute?.('id'); if (id) state.filterSheetFocus = id; },
    onclose: () => { state.filterSheetOpen = false; sheet.remove(); focusWithRing(filtersButton); }
  },
  h('div', { class: 'filter-sheet-panel' },
    h('div', { class: 'filter-sheet-head' },
      sheetTitle,
      h('button', { type: 'button', class: 'icon-btn sheet-close', 'aria-label': 'Close filters', 'data-action': 'close-filters', onclick: () => sheet.close() }, lineIcon('close', 18))),
    h('div', { class: 'filter-sheet-body' }, ...Object.values(sheetFields).map(entry => entry.field)),
    h('div', { class: 'filter-sheet-foot' },
      h('button', { type: 'button', class: 'btn sheet-clear', id: 'library-filters-clear', 'data-action': 'clear-all-filters', onclick: clearAll }, 'Clear all'),
      sheetDone)));

  // The sheet joins the page only while it is open, so a closed page holds no second dialog.
  function openSheet(focusId) {
    if (sheet.open) return;
    state.filterSheetOpen = true;
    page.append(sheet);
    sheet.showModal();
    (focusId && sheet.querySelector(`[id="${focusId}"]`) || sheetTitle).focus();
  }

  /** Put every control where the current width wants it. A no-op while the width has not crossed the breakpoint. */
  let arranged = null;
  function arrange() {
    const compact = isCompact();
    if (compact === arranged) return;
    arranged = compact;
    if (compact) {
      sheetFields.sort.slot.replaceChildren(sortSelect);
      sheetFields.archived.slot.replaceChildren(archived);
      for (const level of FILTER_LEVELS) sheetFields[level].slot.replaceChildren(filterSelects[level]);
      selectsHost.replaceChildren();
      rightHost.replaceChildren();
      placesHost.replaceChildren();
      headActions.replaceChildren(...[addAction, newLocation, viewSwitch].filter(Boolean));
      resultsActions.replaceChildren(searchActions);
    } else {
      for (const entry of Object.values(sheetFields)) entry.slot.replaceChildren();
      selectsHost.replaceChildren(sortSelect);
      rightHost.replaceChildren(selectsHost, archived, viewSwitch);
      placesHost.replaceChildren(...FILTER_LEVELS.map(level => filterSelects[level]), clearFilters);
      headActions.replaceChildren(addAction);
      resultsActions.replaceChildren(...[searchActions, newLocation].filter(Boolean));
    }
  }
  /** The sheet's Clear all: place filters, sort and Include archived back to their defaults. */
  function clearAll() {
    filters = { ...NO_FILTERS };
    state.locationSort = DEFAULT_LOCATION_SORT;
    sortSelect.value = DEFAULT_LOCATION_SORT;
    state.filterSheetFocus = 'location-sort';
    refresh();
    ctx.setLocationFilters?.(filters);
    sortSelect.focus();
    // Turning archived off redraws the page (the counts change), which reopens the sheet on the sort.
    if (state.includeArchived) ctx.setIncludeArchived?.(false);
  }
  /** How many of the sheet's controls are off their default: shown on the Filters button, hidden at 0. */
  function activeFilterCount() {
    return FILTER_LEVELS.filter(level => filters[level]).length
      + ((state.locationSort || DEFAULT_LOCATION_SORT) !== DEFAULT_LOCATION_SORT ? 1 : 0)
      + (state.includeArchived ? 1 : 0);
  }

  /** The locations as Covers, Quick rows or Table, whichever view is chosen. */
  function locationsView(shown) {
    if (activeView === 'rows') return h('ul', { class: 'quick-rows location-quick-rows' }, ...shown.map((loc, order) => locationQuickRow(loc, { client, priority: order < PRIORITY_QUICK_ROWS })));
    if (activeView === 'table') return locationTable(shown, { navigate: href => ctx.setHash(href) });
    const firstRow = firstRowCount();
    return h('div', { class: 'cards-grid locations-grid' },
      ...shown.map((loc, order) => locationCard(loc, order, { client, editor, editLocation: ctx.editLocation, priority: order < firstRow })));
  }

  /** What the search box shows for sermons, as { node, hits, note }: node is null when there is nothing to list. */
  function sermonsGroup(stage, shown, query) {
    if (stage.phase === 'loading') {
      return { node: groupSection('sermons', 'Sermons', null, h('p', { class: 'muted', 'aria-busy': 'true' }, 'Searching sermons…')), hits: [], note: '' };
    }
    if (stage.phase === 'failed') {
      return {
        node: groupSection('sermons', 'Sermons', null, h('div', { class: 'inline-error', role: 'alert' },
          h('p', null, `Sermon search could not run. ${describeError(stage.error)}`),
          h('button', { type: 'button', class: 'btn', onclick: () => { sermons.retry(query, state.includeArchived); refresh(); } }, 'Try again'))),
        hits: [], note: 'sermon search failed'
      };
    }
    if (stage.phase === 'too-long') {
      return { node: h('p', { class: 'notice' }, `Sermons are searched with up to ${MAX_WORDS} words. Shorten the search to include them.`), hits: [], note: `sermons need ${MAX_WORDS} words or fewer` };
    }
    // The place filters narrow sermons the way they narrow locations: a sermon stays when it was preached at an allowed location.
    const allowed = new Set(allLocations.filter(loc => matchesLocationFilters(loc, filters)).map(loc => loc.id));
    const found = Array.isArray(stage.data?.sermonMatches) ? stage.data.sermonMatches : [];
    const hits = hasLocationFilters(filters)
      ? found.filter(hit => (hit.occasions?.length ? hit.occasions : [{ place_id: null }]).some(o => allowed.has(o.place_id || NO_LOCATION_ID)))
      : found;
    if (!hits.length) return { node: null, hits, note: '' };
    const listed = new Set(shown.map(loc => loc.id));
    return {
      node: groupSection('sermons', 'Sermons', hits.length,
        h('ul', { class: 'result-list' }, ...hits.map(hit => sermonHitItem(hit, { listed, allowed })))),
      hits, note: ''
    };
  }

  let lastStatus = '';
  function refresh() {
    const filterLabels = syncFilters();
    const query = state.locationQuery || '';
    // The sermon stage runs only with a typed search, and not in a workspace with nothing in it.
    const stage = sermons && cleanQuery(query) && allLocations.length ? sermons.status(query, state.includeArchived) : { phase: 'idle' };
    const sort = state.locationSort || DEFAULT_LOCATION_SORT;
    // Once the workspace-scoped search has answered, its `locations` are the Locations group (the page's place
    // filters and sort still apply). Until then, and when it cannot run, the page filters the loaded directory.
    const answered = stage.phase === 'ready' && Array.isArray(stage.data?.locations);
    const byId = new Map(allLocations.map(loc => [loc.id, loc]));
    const shown = answered
      ? filterAndSortLocations(stage.data.locations.map(hit => byId.get(hit.place_id)).filter(Boolean), { sort, filters })
      : filterAndSortLocations(allLocations, { query, sort, filters });
    const active = activeFilterCount();
    filtersCount.textContent = String(active);
    if (active) filtersCount.removeAttribute('hidden'); else filtersCount.setAttribute('hidden', '');
    filtersButton.setAttribute('aria-label', active ? `Filters, ${active} active` : 'Filters');
    sheetDone.textContent = `Show ${plural(shown.length, 'location')}`;
    const withSermons = stage.phase !== 'idle';
    // A hook for tests and captures: the stage the search box is in (idle, loading, ready, failed, too-long).
    results.setAttribute('data-search-phase', stage.phase);
    const sermonPart = withSermons ? sermonsGroup(stage, shown, query) : { node: null, hits: [], note: '' };

    // With nothing typed or filtered the count only repeats the page summary: a phone shows it to screen readers alone.
    if (query || filterLabels.length) count.removeAttribute('data-idle'); else count.setAttribute('data-idle', '');
    const counted = [plural(shown.length, 'location'), ...(stage.phase === 'ready' ? [plural(sermonPart.hits.length, 'sermon')] : [])];
    count.textContent = `Showing ${counted.join(' and ')}` + (query ? ` matching “${query}”` : '') +
      (filterLabels.length ? ` in ${filterLabels.join(' / ')}` : '') + (sermonPart.note ? `, ${sermonPart.note}` : '');
    searchActions.replaceChildren(...(query ? [h('button', {
      type: 'button', class: 'btn btn-quiet btn-sm', 'data-action': 'clear-search', onclick: clearSearch
    }, 'Clear search')] : []));
    if (withSermons) {
      // One spoken message per change: the loading line when the wait starts, the count or the error when it ends.
      const message = stage.phase === 'loading' ? 'Searching sermons…' : stage.phase === 'failed' ? 'Sermon search failed.' : count.textContent;
      if (message !== lastStatus) sermonStatus.textContent = message;
      lastStatus = message;
    } else {
      lastStatus = '';
      sermonStatus.textContent = '';
      ctx.announce?.(count.textContent);
    }

    if (!shown.length && !sermonPart.node) {
      if (allLocations.length === 0) {
        results.replaceChildren(emptyState({
          title: 'No locations yet',
          body: editor
            ? 'Add a location or a sermon to start your preaching history.'
            : 'Nothing has been added to this workspace yet. Editors and owners can add locations and sermons.',
          // Left to right: Add location, then Add sermon. The DOM order is the visual order.
          actions: editor ? [
            h('button', { type: 'button', class: 'btn btn-primary btn-touch', 'data-empty-action': 'add-location', onclick: () => ctx.newLocation() }, lineIcon('plus', 16), 'Add location'),
            h('button', { type: 'button', class: 'btn btn-touch', 'data-empty-action': 'add-sermon', onclick: () => ctx.newSermon() }, lineIcon('plus', 16), 'Add sermon')
          ] : []
        }));
      } else {
        results.replaceChildren(emptyState({
          title: filterLabels.length ? 'No locations match your filters'
            : withSermons ? 'No locations or sermons match your search' : 'No locations match your search',
          body: filterLabels.length ? 'Try other filters, or another location name, city, or alias.'
            : withSermons ? 'Try another location name, city, or alias, or a sermon title, series, Scripture reference, or tag.'
              : 'Try another location name, city, or alias.',
          actions: [
            query ? h('button', { type: 'button', class: 'btn', onclick: clearSearch }, 'Clear search') : null,
            filterLabels.length ? h('button', {
              type: 'button', class: 'btn',
              onclick: resetFilters
            }, 'Clear filters') : null
          ].filter(Boolean)
        }));
      }
      return;
    }
    if (!withSermons) { results.replaceChildren(locationsView(shown)); return; }
    results.replaceChildren(h('div', { class: 'search-results library-search-results' },
      shown.length ? groupSection('locations', 'Locations', shown.length, locationsView(shown)) : null,
      sermonPart.node));
  }

  const page = h('div', { class: `library library-${activeView} browse-page`, 'data-view': 'locations' },
    h('header', { class: 'page-head' },
      h('div', { class: 'page-head-left' },
        h('span', { class: 'heading-icon', 'aria-hidden': 'true' }, lineIcon('library', 24)),
        h('div', { class: 'page-head-copy' },
          h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, 'Library'),
          h('p', { class: 'page-summary' },
            `${plural(totals.locations, 'location')} · ${plural(totals.sermons, 'unique sermon')} · ${plural(totals.preachings, 'preaching')}`))),
      headActions),
    h('div', { class: 'filter-bar' },
      h('div', { class: 'filter-left' },
        h('div', { class: 'search-input-wrap filter-search' },
          h('label', { class: 'sr-only', for: 'location-search' }, SEARCH_LABEL),
          lineIcon('search', 16),
          search),
        filtersButton),
      rightHost),
    placesHost,
    // Editors can always reach the list of locations with no country; the badge counts them and is hidden at 0.
    editor ? h('div', { class: 'complete-row' }, completeLink(locationsToComplete(state.places).length)) : null,
    h('div', { class: 'results-meta' },
      count,
      resultsActions),
    sermonStatus,
    results);

  arrange();
  const onWidthChange = () => {
    if (page.isConnected === false) { stopWatchingWidth?.(); stopWatchingWidth = null; return; }
    if (!isCompact() && sheet.open) sheet.close();
    arrange();
  };
  // One Library page is live at a time: the page this one replaces stops listening, so redraws do not pile up listeners.
  stopWatchingWidth?.();
  if (media?.addEventListener) {
    media.addEventListener('change', onWidthChange);
    stopWatchingWidth = () => media.removeEventListener('change', onWidthChange);
  }
  // A redraw while the sheet was open (Include archived reloads the counts) puts it back where the person was.
  if (state.filterSheetOpen && isCompact()) {
    queueMicrotask(() => { if (page.isConnected !== false) openSheet(state.filterSheetFocus); });
  } else state.filterSheetOpen = false;

  // A page built for a search already typed (Back, a switch toggle) asks at once; typing waits for a pause.
  sermons?.ensure(state.locationQuery, state.includeArchived);
  sermons?.bind(() => { if (page.isConnected !== false) refresh(); });
  refresh();
  return page;
}
