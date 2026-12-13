// Library page (#/library): the location directory. Covers by default, plus Quick rows and Table.
// No Calendar option anywhere. The toolbar is built once and only the results region updates while
// typing, so the search input keeps focus.
import { FOCUSABLE, focusWithRing, h, wrapFocus } from '../dom.js';
import { VIEWS, VIEW_LABELS, cleanQuery, hrefFor, locationHref } from '../router.js';
import {
  DEFAULT_LOCATION_SORT, FILTER_LEVELS, LOCATION_SORTS, NO_FILTERS, directoryLocations, directoryTotals,
  filterAndSortLocations, hasLocationFilters, locationCountText, locationFilterOptions, locationsToComplete, placeSubtitle, visibleLibrary
} from '../locations-model.js';
import { formatWhenShort, plural } from '../format.js';
import { canEdit } from '../permissions.js';
import { lineIcon, locationCoverArt, locationMiniArt } from './covers.js';
import { emptyState } from './states.js';
import { completeLink } from './locations-complete.js';
import { wireLocationPeek } from './location-peek.js';

function lastPreachedLine(loc) {
  return loc.last_preached_on
    ? `Last preached ${formatWhenShort(loc.last_preached_on, loc.last_date_precision)}`
    : 'No preachings yet';
}

/** The No location entry belongs to the workspace, not to the user: say so wherever it is listed. */
function systemEntryBadge(loc) {
  return loc.isFallback ? h('span', { class: 'pill pill-neutral system-entry', 'data-system-entry': '' }, 'System entry') : null;
}

// The title link only covers the title (its cover is a positioned stacking layer), so the card
// forwards clicks on any non-interactive area to that link. Keyboard users still tab to the link.
function openCardLink(event) {
  if (event.defaultPrevented || event.target.closest('a, button')) return;
  const link = event.currentTarget.querySelector('a.card-link');
  if (!link) return;
  link.dispatchEvent(new MouseEvent('click', {
    bubbles: true, cancelable: true, button: event.button,
    ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey
  }));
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

function locationCard(loc, order, { client, editor, editLocation, priority = false, state }) {
  const subtitle = placeSubtitle(loc);
  // A real location shows "City, Country" inside its cover; the No location card's longer line stays under its name.
  const placeNode = subtitle && !loc.isFallback ? h('p', { class: 'location-cover-place' }, subtitle) : null;
  return wireLocationPeek(h('article', {
    class: 'sermon-card location-card',
    'data-location-card': '',
    'data-location-id': loc.id,
    style: { '--order': Math.min(order, 24) },
    onclick: openCardLink
  },
  locationCoverArt(loc, client, placeNode, { priority }),
  h('div', { class: 'card-body' },
    h('h2', { class: 'location-card-title' }, h('a', { class: 'card-link', href: locationHref(loc.id) }, loc.display_name)),
    loc.isFallback ? h('p', { class: 'card-place-sub' }, systemEntryBadge(loc), subtitle ? [' ', subtitle] : null) : null,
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
    : null), loc, state);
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
        h('strong', null, loc.display_name, loc.isFallback ? [' ', systemEntryBadge(loc)] : null),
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
          loc.isFallback ? [' ', systemEntryBadge(loc)] : null,
          subtitle ? h('p', { class: 'table-sub muted' }, subtitle) : null),
        h('td', { 'data-label': 'Unique sermons', class: 'num tabular' }, String(loc.sermon_count)),
        h('td', { 'data-label': 'Preachings', class: 'num tabular' }, String(loc.event_count)),
        h('td', { 'data-label': 'First preached', class: 'tabular' }, loc.first_preached_on ? formatWhenShort(loc.first_preached_on, loc.first_date_precision) : '—'),
        h('td', { 'data-label': 'Last preached', class: 'tabular' }, loc.last_preached_on ? formatWhenShort(loc.last_preached_on, loc.last_date_precision) : '—'));
      }))));
}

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
const SEARCH_LABEL = 'Search locations';

export function libraryPage(ctx) {
  const { state, client, view } = ctx;
  const activeView = VIEWS.includes(view) ? view : 'covers';
  const editor = canEdit(state.role);
  const allLocations = directoryLocations(state.places, state.fallback);
  const visible = visibleLibrary(state.items, state.events, state.includeArchived);
  const totals = directoryTotals(state.places, visible.items, visible.events);

  const results = h('div', { class: 'results', id: 'results' });
  const count = h('p', { class: 'result-count', id: 'result-count' });
  const searchActions = h('span', { class: 'results-search-actions' });

  const search = h('input', {
    id: 'location-search',
    class: 'input',
    type: 'search',
    placeholder: SEARCH_LABEL,
    value: state.locationQuery || '',
    autocomplete: 'off',
    'aria-controls': 'results',
    oninput: event => { state.locationQuery = event.target.value; refresh(); }
  });
  function clearSearch() {
    state.locationQuery = '';
    search.value = '';
    refresh();
    search.focus();
  }

  // Locations mode (the default) filters the locations on this page. Everything mode is the Search page: choosing it
  // opens #/search with what is typed, so the Library never lists sermons itself.
  // Beside the box on a wide screen; on a phone it moves inside the box, icon-only, so the search row stays one line.
  const openEverything = () => ctx.setHash(hrefFor({ name: 'search', q: cleanQuery(state.locationQuery || ''), archived: state.includeArchived }));
  const modeButton = (mode, label, icon, onclick) => h('button', {
    type: 'button', 'data-search-mode': mode, 'aria-pressed': String(mode === 'locations'), 'aria-label': label, title: label, onclick
  }, lineIcon(icon, 16), h('span', { class: 'mode-label' }, label));
  const searchMode = h('div', { class: 'segmented search-mode', role: 'group', 'aria-label': 'Search in' },
    modeButton('locations', 'Locations', 'pin', () => {}),
    modeButton('everything', 'Everything', 'book', openEverything));
  const searchWrap = h('div', { class: 'search-input-wrap filter-search' },
    h('label', { class: 'sr-only', for: 'location-search' }, SEARCH_LABEL),
    lineIcon('search', 16),
    search);
  const filterLeft = h('div', { class: 'filter-left' }, searchWrap);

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
  // New location sits beside the count on wide screens. Rico 12-07 removed it from the phone title row: on a phone, New location stays in Add preaching and in the Library toolbar.
  const newLocation = editor
    ? h('button', {
      type: 'button', class: 'btn btn-quiet btn-sm', 'data-action': 'new-location', 'aria-label': 'New location', title: 'New location',
      onclick: () => ctx.newLocation()
    }, lineIcon('plus', 15), h('span', { class: 'btn-label' }, 'New location'))
    : null;
  const headActions = h('div', { class: 'page-head-actions' });
  const resultsActions = h('div', { class: 'results-actions' });
  const selectsHost = h('div', { class: 'filter-selects' });
  const rightHost = h('div', { class: 'filter-right' });
  const placesHost = h('div', { class: 'filter-places', role: 'group', 'aria-label': 'Filter by location' });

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
      searchWrap.append(searchMode);
      filterLeft.replaceChildren(searchWrap, filtersButton);
      sheetFields.sort.slot.replaceChildren(sortSelect);
      sheetFields.archived.slot.replaceChildren(archived);
      for (const level of FILTER_LEVELS) sheetFields[level].slot.replaceChildren(filterSelects[level]);
      selectsHost.replaceChildren();
      rightHost.replaceChildren();
      placesHost.replaceChildren();
      headActions.replaceChildren(...[addAction, viewSwitch].filter(Boolean));
      resultsActions.replaceChildren(searchActions);
    } else {
      filterLeft.replaceChildren(searchWrap, searchMode, filtersButton);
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
      ...shown.map((loc, order) => locationCard(loc, order, { client, editor, editLocation: ctx.editLocation, priority: order < firstRow, state })));
  }

  function refresh() {
    const filterLabels = syncFilters();
    const query = state.locationQuery || '';
    const sort = state.locationSort || DEFAULT_LOCATION_SORT;
    const shown = filterAndSortLocations(allLocations, { query, sort, filters });
    const active = activeFilterCount();
    filtersCount.textContent = String(active);
    if (active) filtersCount.removeAttribute('hidden'); else filtersCount.setAttribute('hidden', '');
    filtersButton.setAttribute('aria-label', active ? `Filters, ${active} active` : 'Filters');
    sheetDone.textContent = `Show ${plural(shown.length, 'location')}`;

    // With nothing typed or filtered the count only repeats the page summary: a phone shows it to screen readers alone.
    if (query || filterLabels.length) count.removeAttribute('data-idle'); else count.setAttribute('data-idle', '');
    count.textContent = `Showing ${locationCountText(shown)}` + (query ? ` matching “${query}”` : '') +
      (filterLabels.length ? ` in ${filterLabels.join(' / ')}` : '');
    searchActions.replaceChildren(...(query ? [h('button', {
      type: 'button', class: 'btn btn-quiet btn-sm', 'data-action': 'clear-search', onclick: clearSearch
    }, 'Clear search')] : []));
    ctx.announce?.(count.textContent);

    if (!shown.length) {
      if (allLocations.length === 0) {
        const blank = emptyState({
          title: 'No locations yet',
          body: editor
            ? 'Add a location or a sermon to start your preaching history.'
            : 'Nothing has been added to this workspace yet. Editors and owners can add locations and sermons.',
          // Left to right: Add location, then Add sermon. The DOM order is the visual order.
          actions: editor ? [
            h('button', { type: 'button', class: 'btn btn-primary btn-touch', 'data-empty-action': 'add-location', onclick: () => ctx.newLocation() }, lineIcon('plus', 16), 'Add location'),
            h('button', { type: 'button', class: 'btn btn-touch', 'data-empty-action': 'add-sermon', onclick: () => ctx.newSermon() }, lineIcon('plus', 16), 'Add sermon')
          ] : []
        });
        if (editor) blank.append(h('a', { href: '#/welcome?step=places', class: 'muted first-run-setup', 'data-action': 'first-run-setup' }, 'Set up your workspace'));
        results.replaceChildren(blank);
      } else {
        results.replaceChildren(emptyState({
          title: filterLabels.length ? 'No locations match your filters' : 'No locations match your search',
          body: 'Try other filters, or another location name, city, or alias.',
          actions: [
            // No location answers the query (filters aside, a filtered-out match is not a miss): offer the wider search, which also covers sermons and notes.
            cleanQuery(query) && !filterAndSortLocations(allLocations, { query, sort, filters: NO_FILTERS }).length ? h('button', {
              type: 'button', class: 'btn btn-primary btn-touch', 'data-action': 'search-everything', onclick: openEverything
            }, lineIcon('book', 16), `Search everything for '${cleanQuery(query)}'`) : null,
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
    results.replaceChildren(locationsView(shown));
  }

  const page = h('div', { class: `library library-${activeView} browse-page`, 'data-view': 'locations' },
    h('header', { class: 'page-head' },
      h('div', { class: 'page-head-left' },
        h('span', { class: 'heading-icon', 'aria-hidden': 'true' }, lineIcon('library', 24)),
        h('div', { class: 'page-head-copy' },
          h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, 'Library'),
          h('p', { class: 'page-summary' },
            `${locationCountText(allLocations)} · ${plural(totals.sermons, 'unique sermon')} · ${plural(totals.preachings, 'preaching')}`))),
      headActions),
    h('div', { class: 'filter-bar' },
      filterLeft,
      rightHost),
    placesHost,
    // Editors can always reach the list of locations with no country; the badge counts them and is hidden at 0.
    editor ? h('div', { class: 'complete-row' }, completeLink(locationsToComplete(state.places).length)) : null,
    h('div', { class: 'results-meta' },
      count,
      resultsActions),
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

  refresh();
  return page;
}
