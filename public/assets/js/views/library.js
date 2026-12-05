// Library page (#/library): the location directory. Covers by default, plus Quick rows and Table.
// No Calendar option anywhere. The toolbar is built once and only the results region updates while
// typing, so the search input keeps focus.
import { h } from '../dom.js';
import { VIEWS, VIEW_LABELS, locationHref } from '../router.js';
import {
  LOCATION_SORTS, directoryLocations, directoryTotals, filterAndSortLocations, locationCountText, placeSubtitle, visibleLibrary
} from '../locations-model.js';
import { formatWhenShort, plural } from '../format.js';
import { canEdit } from '../permissions.js';
import { lineIcon, locationCoverArt, locationMiniArt } from './covers.js';
import { emptyState } from './states.js';

function lastPreachedLine(loc) {
  return loc.last_preached_on
    ? `Last preached ${formatWhenShort(loc.last_preached_on, loc.last_date_precision)}`
    : 'No preachings yet';
}

/** The No location entry belongs to the workspace, not to the user: say so wherever it is listed. */
function systemEntryBadge(loc) {
  return loc.isFallback ? h('span', { class: 'pill pill-neutral system-entry', 'data-system-entry': '' }, 'System entry') : null;
}

function locationCard(loc, order, { client, editor, editLocation }) {
  const subtitle = placeSubtitle(loc);
  const titleNode = h('h2', { class: 'location-cover-title' },
    h('a', { class: 'card-link', href: locationHref(loc.id) }, loc.display_name));
  return h('article', {
    class: 'sermon-card location-card',
    'data-location-card': '',
    'data-location-id': loc.id,
    style: { '--order': Math.min(order, 24) }
  },
  locationCoverArt(loc, client, titleNode),
  h('div', { class: 'card-body' },
    loc.isFallback ? h('p', { class: 'card-place-sub' }, systemEntryBadge(loc), ' ', subtitle) : subtitle ? h('p', { class: 'card-place-sub' }, subtitle) : null,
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

function locationQuickRow(loc, { client }) {
  const subtitle = placeSubtitle(loc);
  const activity = loc.last_preached_on
    ? `Last ${formatWhenShort(loc.last_preached_on, loc.last_date_precision)}`
    : 'No preachings yet';
  return h('li', null,
    h('a', { class: 'quick-row location-quick-row', href: locationHref(loc.id) },
      locationMiniArt(loc, client),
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

export function viewSwitcher(active, onChange, ariaLabel = 'Display mode') {
  return h('div', { class: 'segmented view-switcher', role: 'group', 'aria-label': ariaLabel },
    ...VIEWS.map(view => h('button', {
      type: 'button',
      'data-view-option': view,
      'aria-pressed': String(view === active),
      onclick: () => onChange(view)
    }, lineIcon(view, 15), VIEW_LABELS[view])));
}

export function libraryPage(ctx) {
  const { state, client, view } = ctx;
  const activeView = VIEWS.includes(view) ? view : 'covers';
  const editor = canEdit(state.role);
  const allLocations = directoryLocations(state.places, state.fallback);
  const visible = visibleLibrary(state.items, state.events, state.includeArchived);
  const totals = directoryTotals(state.places, visible.items, visible.events);

  const results = h('div', { class: 'results', id: 'results' });
  const count = h('p', { class: 'result-count', id: 'result-count' });

  const search = h('input', {
    id: 'location-search',
    class: 'input',
    type: 'search',
    placeholder: 'Find a location…',
    value: state.locationQuery || '',
    autocomplete: 'off',
    'aria-controls': 'results',
    oninput: event => { state.locationQuery = event.target.value; refresh(); }
  });

  const sortSelect = h('select', {
    id: 'location-sort',
    class: 'select',
    'aria-label': 'Sort locations',
    onchange: event => { state.locationSort = event.target.value; refresh(); }
  }, ...LOCATION_SORTS.map(([value, label]) => h('option', { value, selected: (state.locationSort || 'recent') === value }, label)));

  function refresh() {
    const shown = filterAndSortLocations(allLocations, {
      query: state.locationQuery || '',
      sort: state.locationSort || 'recent'
    });
    count.textContent = `Showing ${locationCountText(shown)}` + (state.locationQuery ? ` matching “${state.locationQuery}”` : '');
    ctx.announce?.(count.textContent);
    if (!shown.length) {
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
          title: 'No locations match your search',
          body: 'Try another location name, city, or alias.',
          actions: [h('button', {
            type: 'button', class: 'btn',
            onclick: () => { state.locationQuery = ''; search.value = ''; refresh(); search.focus(); }
          }, 'Clear search')]
        }));
      }
      return;
    }
    if (activeView === 'rows') {
      results.replaceChildren(h('ul', { class: 'quick-rows location-quick-rows' }, ...shown.map(loc => locationQuickRow(loc, { client }))));
    } else if (activeView === 'table') {
      results.replaceChildren(locationTable(shown, { navigate: href => ctx.setHash(href) }));
    } else {
      results.replaceChildren(h('div', { class: 'cards-grid locations-grid' },
        ...shown.map((loc, order) => locationCard(loc, order, { client, editor, editLocation: ctx.editLocation }))));
    }
  }

  const page = h('div', { class: `library library-${activeView} browse-page`, 'data-view': 'locations' },
    h('header', { class: 'page-head' },
      h('div', { class: 'page-head-left' },
        h('span', { class: 'heading-icon', 'aria-hidden': 'true' }, lineIcon('library', 24)),
        h('div', { class: 'page-head-copy' },
          h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, 'Library'),
          h('p', { class: 'page-summary' },
            `${plural(totals.locations, 'location')} · ${plural(totals.sermons, 'unique sermon')} · ${plural(totals.preachings, 'preaching')}`))),
      h('div', { class: 'page-head-actions' },
        editor
          ? h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'add-preaching', onclick: () => ctx.addPreaching() }, lineIcon('plus', 18), 'Add preaching')
          : h('span', { class: 'pill' }, 'View-only access'))),
    h('div', { class: 'filter-bar' },
      h('div', { class: 'filter-left' },
        h('div', { class: 'search-input-wrap filter-search' },
          h('label', { class: 'sr-only', for: 'location-search' }, 'Find a location'),
          lineIcon('search', 16),
          search)),
      h('div', { class: 'filter-right' },
        h('div', { class: 'filter-selects' }, sortSelect),
        archivedSwitch({ checked: state.includeArchived, onChange: ctx.setIncludeArchived }),
        viewSwitcher(activeView, next => ctx.setLocationView(next), 'Library display mode'))),
    h('div', { class: 'results-meta' },
      count,
      editor
        ? h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'data-action': 'new-location', onclick: () => ctx.newLocation() }, lineIcon('plus', 15), 'New location')
        : null),
    results);

  refresh();
  return page;
}
