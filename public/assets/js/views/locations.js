// Locations management page (#/locations): searchable table of every location (including empty
// locations and the No location fallback), create/edit/thumbnail/merge for Editors and above,
// view-only for Viewers.
import { h } from '../dom.js';
import { locationHref } from '../router.js';
import {
  directoryLocations, filterAndSortLocations, placeSubtitle
} from '../locations-model.js';
import { formatWhenShort, plural } from '../format.js';
import { canEdit } from '../permissions.js';
import { lineIcon, locationMiniArt } from './covers.js';
import { emptyState } from './states.js';

export function locationsManagePage(ctx) {
  const { state, client } = ctx;
  const editor = canEdit(state.role);
  const allLocations = directoryLocations(state.places, state.fallback, { includeEmptyFallback: true });
  const realLocations = allLocations.filter(loc => !loc.isFallback);

  const results = h('div', { class: 'results', id: 'manage-locations-results' });
  const count = h('p', { class: 'result-count', id: 'manage-locations-count' });

  const search = h('input', {
    id: 'manage-location-search',
    class: 'input',
    type: 'search',
    placeholder: 'Search locations…',
    value: state.manageLocationQuery || '',
    autocomplete: 'off',
    'aria-controls': 'manage-locations-results',
    oninput: event => { state.manageLocationQuery = event.target.value; refresh(); }
  });

  function refresh() {
    const q = state.manageLocationQuery || '';
    const shown = filterAndSortLocations(allLocations, { query: q, sort: 'name' });
    count.textContent = `Showing ${plural(shown.length, 'location')}` + (q ? ` matching “${q}”` : '');
    ctx.announce?.(count.textContent);
    if (!shown.length) {
      results.replaceChildren(emptyState({
        title: 'No locations match your search',
        body: 'Try another location name, city, or alias.',
        actions: [h('button', {
          type: 'button', class: 'btn',
          onclick: () => { state.manageLocationQuery = ''; search.value = ''; refresh(); search.focus(); }
        }, 'Clear search')]
      }));
      return;
    }

    const heads = editor
      ? ['Location', 'Unique sermons', 'Preachings', 'Last preached', 'Actions']
      : ['Location', 'Unique sermons', 'Preachings', 'Last preached'];

    results.replaceChildren(h('div', { class: 'table-wrap' },
      h('table', { class: 'sermon-table locations-manage-table' },
        h('caption', { class: 'sr-only' }, 'Locations'),
        h('thead', null, h('tr', null, ...heads.map(label => h('th', { scope: 'col' }, label)))),
        h('tbody', null, ...shown.map(loc => {
          const subtitle = placeSubtitle(loc);
          const others = realLocations.filter(p => p.id !== loc.id);
          const actionsCell = editor
            ? h('td', { 'data-label': 'Actions', class: 'actions-cell' },
              loc.isFallback
                ? h('span', { class: 'muted' }, 'System fallback')
                : h('div', { class: 'row-actions' },
                  h('button', {
                    type: 'button', class: 'btn btn-sm', 'data-action': 'edit-location', 'data-location-id': loc.id,
                    onclick: () => ctx.editLocation(loc)
                  }, lineIcon('edit', 14), 'Edit'),
                  others.length
                    ? h('button', {
                      type: 'button', class: 'btn btn-sm', 'data-action': 'merge-location', 'data-location-id': loc.id,
                      onclick: () => ctx.mergeLocation(loc, others)
                    }, 'Merge…')
                    : null))
            : null;
          return h('tr', { 'data-location-row': loc.id },
            h('th', { scope: 'row', 'data-label': 'Location' },
              h('div', { class: 'location-cell' },
                locationMiniArt(loc, client),
                h('div', { class: 'location-cell-copy' },
                  h('a', { class: 'row-title-link', href: locationHref(loc.id) }, loc.display_name),
                  subtitle ? h('p', { class: 'table-sub muted' }, subtitle) : null,
                  loc.aliases?.length ? h('p', { class: 'table-sub muted' }, `Also known as: ${loc.aliases.join(', ')}`) : null))),
            h('td', { 'data-label': 'Unique sermons', class: 'num tabular' }, String(loc.sermon_count)),
            h('td', { 'data-label': 'Preachings', class: 'num tabular' }, String(loc.event_count)),
            h('td', { 'data-label': 'Last preached', class: 'tabular' }, loc.last_preached_on ? formatWhenShort(loc.last_preached_on, loc.last_date_precision) : '—'),
            actionsCell);
        })))));
  }

  const page = h('div', { class: 'locations-manage browse-page', 'data-view': 'locations-manage' },
    h('header', { class: 'page-head' },
      h('div', { class: 'page-head-left' },
        h('span', { class: 'heading-icon', 'aria-hidden': 'true' }, lineIcon('pin', 24)),
        h('div', { class: 'page-head-copy' },
          h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, 'Locations'),
          h('p', { class: 'page-summary' }, editor
            ? 'Manage locations, cover thumbnails, and merges.'
            : 'Locations where sermons were preached. You have view-only access.'))),
      h('div', { class: 'page-head-actions' },
        editor
          ? h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'new-location', onclick: () => ctx.newLocation() }, lineIcon('plus', 18), 'New location')
          : h('span', { class: 'pill' }, 'View-only access'))),
    h('div', { class: 'filter-bar' },
      h('div', { class: 'filter-left' },
        h('div', { class: 'search-input-wrap filter-search' },
          h('label', { class: 'sr-only', for: 'manage-location-search' }, 'Search locations'),
          lineIcon('search', 16),
          search))),
    h('div', { class: 'results-meta' }, count),
    results,
    h('p', { class: 'muted manage-footnote' },
      'Locations can exist without sermons. Every preaching is assigned a location, including No location when the actual location is unknown.'));

  refresh();
  return page;
}
