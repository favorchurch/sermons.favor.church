// A Library place page (#/library/places/<id>, and #/library/places/none for No location): the place's preaching history.
// Owner, Admin and Editor get Edit location, whose modal holds the place tools (name, thumbnail, aliases, merge).
// Opens in Table by default and persists historyView independently of Library's locationView.
import { h } from '../dom.js';
import { VIEWS, libraryHref, sermonHref } from '../router.js';
import { matchesQuery } from '../library-model.js';
import { placeSubtitle, sermonsForLocation, visibleLibrary } from '../locations-model.js';
import { formatWhen, formatWhenShort, plural } from '../format.js';
import { canEdit } from '../permissions.js';
import { coverArt, isThemed, lineIcon, locationMiniArt, sermonMiniArt } from './covers.js';
import { archivedSwitch, viewSwitcher } from './library.js';
import { emptyState } from './states.js';

/** Whether the sermon has stored PDF notes at all. It is about the sermon, not the version a given date used. */
function notesIndicator(row) {
  if (!row.hasNotes) return h('span', { class: 'muted' }, '—');
  return h('span', { class: 'notes-badge', title: 'A PDF of this sermon\'s notes is stored. It is not necessarily the version used on each date.' },
    lineIcon('file', 14), 'Sermon PDF notes');
}

/**
 * One line per occasion: its date and the version used that day. The pair shares a grid row, so a version name that wraps
 * stays beside its own date and never reads as the next date's version.
 */
function occasionsList(row) {
  if (!row.events.length) return h('span', { class: 'muted' }, 'No preaching date yet');
  return h('div', { class: 'dates-stack occasions' },
    ...row.events.map(event => h('div', { class: 'occasion' },
      h('span', { class: 'date-entry' },
        formatWhen(event.preached_on, event.date_precision),
        event.date_precision === 'needs_review' ? [' ', h('span', { class: 'pill pill-warn' }, 'Needs review')] : null),
      h('span', { class: 'version-entry', 'data-version-used': '' },
        event.version_label || h('span', { class: 'muted' }, 'No version')))));
}

/** One line for rows and cards: the distinct versions used here, or nothing when no occasion names one. */
function versionSummary(row) {
  const labels = [...new Set(row.events.map(event => event.version_label).filter(Boolean))];
  return labels.length ? `Version: ${labels.join(', ')}` : '';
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

function historyTable(rows, locId, { navigate, editSermon }) {
  const head = ['Sermon', 'Scripture', 'Dates and version used', 'Times here', 'Sermon notes', ...(editSermon ? ['Actions'] : [])];
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'sermon-table history-table' },
      h('caption', { class: 'sr-only' }, 'Preaching history'),
      h('thead', null, h('tr', null, ...head.map(label => h('th', { scope: 'col' }, label)))),
      h('tbody', null, ...rows.map(row => {
        const href = sermonHref(row.sermon.id, { loc: locId });
        return h('tr', {
          class: 'clickable-row',
          onclick: event => {
            if (event.target?.closest?.('a, button, input, select')) return;
            navigate(href);
          }
        },
        h('th', { scope: 'row', 'data-label': 'Sermon' },
          h('a', { class: 'row-title-link', href }, row.sermon.title),
          row.sermon.archived_at ? [' ', h('span', { class: 'pill pill-warn' }, 'Archived')] : null),
        h('td', { 'data-label': 'Scripture' }, row.sermon.scripture_references?.join('; ') || '—'),
        h('td', { 'data-label': 'Dates and version used' }, occasionsList(row)),
        h('td', { 'data-label': 'Times here', class: 'num tabular' }, String(row.countHere)),
        h('td', { 'data-label': 'Sermon notes' }, notesIndicator(row)),
        editSermon ? h('td', { 'data-label': 'Actions', class: 'actions-cell' }, editSermonButton(row, editSermon)) : null);
      }))));
}

function historyQuickRows(rows, locId) {
  return h('ul', { class: 'quick-rows history-quick-rows' },
    ...rows.map(row => {
      const href = sermonHref(row.sermon.id, { loc: locId });
      const dateText = row.events.length
        ? row.events.map(e => formatWhenShort(e.preached_on, e.date_precision)).join(' · ')
        : 'No preaching date yet';
      const sub = [row.sermon.scripture_references?.join('; '), dateText, versionSummary(row)].filter(Boolean).join(' · ');
      return h('li', null,
        h('a', { class: 'quick-row history-quick-row', href },
          sermonMiniArt(row.sermon),
          h('span', { class: 'row-main' },
            h('strong', null, row.sermon.title),
            h('span', { class: 'row-sub' }, sub)),
          h('span', { class: 'row-metric' }, h('strong', null, String(row.countHere)), ' here'),
          notesIndicator(row),
          h('span', { class: 'row-chevron', 'aria-hidden': 'true' }, lineIcon('chevronRight', 16))));
    }));
}

function historyCovers(rows, locId, { editSermon } = {}) {
  return h('div', { class: 'cards-grid history-cards-grid' },
    ...rows.map((row, order) => {
      const { sermon } = row;
      const href = sermonHref(sermon.id, { loc: locId });
      const lastText = row.lastHere
        ? `Last preached ${formatWhenShort(row.lastHere.date, row.lastHere.precision)}`
        : 'No preaching date yet';
      return h('article', { class: 'sermon-card', style: { '--order': Math.min(order, 24) } },
        coverArt(sermon),
        h('div', { class: 'card-body' },
          h('h3', null, h('a', { class: 'card-link', href }, sermon.title)),
          sermon.scripture_references?.length ? h('p', { class: 'card-scripture' }, sermon.scripture_references.join(' · ')) : null,
          h('p', { class: 'card-meta' }, lastText),
          h('p', { class: 'card-meta' }, `${plural(row.countHere, 'preaching')} here`, row.hasNotes ? ' · Sermon PDF notes' : ''),
          versionSummary(row) ? h('p', { class: 'card-meta' }, versionSummary(row)) : null,
          sermon.archived_at ? h('span', { class: 'pill pill-warn' }, 'Archived') : null,
          editSermon ? editSermonButton(row, editSermon) : null));
    }));
}

function statTile(value, label) {
  return h('div', { class: 'stat-item' },
    h('strong', { class: 'tabular' }, String(value)),
    h('span', null, label));
}

export function locationHistoryPage(ctx) {
  const { location: loc, state, client, view } = ctx;
  const activeView = VIEWS.includes(view) ? view : 'table';
  const editor = canEdit(state.role);
  const visible = visibleLibrary(state.items, state.events, state.includeArchived);
  const allRows = sermonsForLocation(loc.id, visible.items, visible.events);
  const subtitle = placeSubtitle(loc);

  const results = h('div', { class: 'results', id: 'history-results' });
  const count = h('p', { class: 'result-count', id: 'history-result-count' });

  const initialQuery = state.historyQueries?.[loc.id] || '';
  const search = h('input', {
    id: 'history-search',
    class: 'input',
    type: 'search',
    placeholder: 'Search sermons preached here…',
    value: initialQuery,
    autocomplete: 'off',
    'aria-controls': 'history-results',
    oninput: event => {
      state.historyQueries[loc.id] = event.target.value;
      refresh();
    }
  });

  function refresh() {
    const q = state.historyQueries?.[loc.id] || '';
    const shown = allRows.filter(row => matchesQuery(row.sermon, q));
    count.textContent = `Showing ${plural(shown.length, 'sermon')}` + (q ? ` matching “${q}”` : '');
    ctx.announce?.(count.textContent);
    if (!shown.length) {
      results.replaceChildren(allRows.length === 0
        ? emptyState({
          title: 'No sermons preached here yet',
          body: editor
            ? 'Add the first preaching for this location.'
            : 'Nothing has been logged at this location yet.',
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
      return;
    }
    const editSermon = editor && ctx.editSermon ? ctx.editSermon : null;
    if (activeView === 'covers') results.replaceChildren(historyCovers(shown, loc.id, { editSermon }));
    else if (activeView === 'rows') results.replaceChildren(historyQuickRows(shown, loc.id));
    else results.replaceChildren(historyTable(shown, loc.id, { navigate: href => ctx.setHash(href), editSermon }));
  }

  const lastLabel = loc.last_preached_on
    ? formatWhenShort(loc.last_preached_on, loc.last_date_precision)
    : '—';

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
          ? h('button', { type: 'button', class: 'btn', 'data-action': 'edit-location', 'data-location-id': loc.id, onclick: () => ctx.editLocation(loc) }, lineIcon('edit', 16), 'Edit location')
          : null,
        editor
          ? h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'add-preaching', onclick: () => ctx.addPreaching(loc.id) }, lineIcon('plus', 16), 'Add preaching')
          : h('span', { class: 'pill' }, 'View-only access'))),
    h('div', { class: 'stats-strip' },
      statTile(allRows.length, 'Unique sermons'),
      statTile(allRows.reduce((sum, r) => sum + r.countHere, 0), 'Preachings'),
      statTile(lastLabel, 'Last preached')),
    h('h2', { class: 'section-heading' }, 'Preaching history'),
    h('div', { class: 'filter-bar' },
      h('div', { class: 'filter-left' },
        h('div', { class: 'search-input-wrap filter-search' },
          h('label', { class: 'sr-only', for: 'history-search' }, 'Search sermons preached here'),
          lineIcon('search', 16),
          search)),
      h('div', { class: 'filter-right' },
        archivedSwitch({ checked: state.includeArchived, onChange: ctx.setIncludeArchived }),
        viewSwitcher(activeView, next => ctx.setHistoryView(next), 'Preaching history display mode'))),
    h('div', { class: 'results-meta' }, count, h('span', { class: 'muted' }, 'Newest first')),
    results);

  refresh();
  return page;
}
