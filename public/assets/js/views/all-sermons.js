// All Sermons (#/all-sermons): every sermon as a List (one row each) or a Timeline (one entry per preaching), with tag
// chips that filter both. The page is drawn from what the app controller holds: the choices (state.allSermons), the
// answer so far ({ phase, data, error }) and the callbacks that change a choice. Reading only: no control here writes
// sermon data, so a Viewer sees the same page as an Owner (an editor's empty state also offers Add sermon).
import { h } from '../dom.js';
import { cleanQuery, sermonHref } from '../router.js';
import { describeError } from '../api.js';
import { formatWhenShort, plural } from '../format.js';
import { canEdit } from '../permissions.js';
import {
  GROUPINGS, LIST_SORTS, filterEntries, filterRows, filterSummary, groupingNote, lastPreachedText, listSummary, nextSort, preachedAgainText, tagNames,
  timelineSections, timelineSummary, timesPreachedText
} from '../all-sermons-model.js';
import { lineIcon } from './covers.js';
import { archivedSwitch } from './library.js';
import { emptyState, errorState, loadingState } from './states.js';

const SORT_LABELS = Object.fromEntries(LIST_SORTS);
const VIEWS = [['list', 'List', 'rows'], ['timeline', 'Timeline', 'timeline']];
const FILTER_LABEL = 'Filter sermons';

/** A tag as a button: choosing it adds it to the filter, choosing it again takes it off. */
function tagChip(tag, active, toggleTag) {
  const on = active.has(tag.id);
  return h('button', {
    type: 'button', class: `tag-chip${on ? ' is-active' : ''}`, 'data-tag-chip': tag.name, 'data-tag-id': tag.id,
    'aria-pressed': String(on), onclick: () => toggleTag(tag)
  }, tag.name);
}

function tagList(tags, active, toggleTag) {
  return tags.length ? h('div', { class: 'tag-list', role: 'group', 'aria-label': 'Tags' }, ...tags.map(tag => tagChip(tag, active, toggleTag))) : null;
}

/** The whole row or card opens the sermon; its links and buttons keep their own action. */
const openOnClick = (href, navigate) => event => {
  if (event.target?.closest?.('a, button, input, select')) return;
  navigate(href);
};

const archivedPill = () => h('span', { class: 'pill pill-warn' }, 'Archived');

function sortHeader(label, key, ctx) {
  const current = ctx.state.sort;
  const on = current === key;
  return h('th', { scope: 'col', 'aria-sort': on ? (ctx.state.dir === 'asc' ? 'ascending' : 'descending') : null },
    h('button', {
      type: 'button', class: 'th-sort', 'data-sort': key, 'data-focus-key': 'sort-' + key, onclick: () => ctx.setSort(nextSort({ sort: current, dir: ctx.state.dir }, key))
    }, label, on ? h('span', { class: 'sort-mark', 'aria-hidden': 'true' }, ctx.state.dir === 'asc' ? ' \u2191' : ' \u2193') : null));
}

function sermonTable(rows, ctx, active) {
  const head = h('tr', null,
    sortHeader('Title', 'title', ctx),
    sortHeader('Scripture', 'scripture', ctx),
    sortHeader('Times preached', 'times_preached', ctx),
    h('th', { scope: 'col' }, 'Locations'),
    h('th', { scope: 'col' }, 'Tags'),
    sortHeader('Last preached', 'last_preached', ctx));
  return h('div', { class: 'table-wrap all-sermons-wrap' },
    h('table', { class: 'sermon-table all-sermons-table' },
      h('caption', { class: 'sr-only' }, 'All sermons'),
      h('thead', null, head),
      h('tbody', null, ...rows.map(row => {
        const href = sermonHref(row.id);
        return h('tr', { class: 'clickable-row', 'data-sermon-row': row.id, onclick: openOnClick(href, ctx.navigate) },
          h('th', { scope: 'row', class: 'cell-title' },
            h('a', { class: 'row-title-link', href }, row.title),
            row.archived ? [' ', archivedPill()] : null),
          h('td', { class: 'cell-scripture', 'data-label': 'Scripture' }, row.scripture_references.join('; ')),
          h('td', { class: 'cell-count num tabular', 'data-label': 'Preached' },
            h('span', { 'aria-hidden': 'true' }, timesPreachedText(row)), h('span', { class: 'sr-only' }, plural(row.times_preached, 'time'))),
          h('td', { class: 'cell-locations', 'data-label': 'Locations' },
            ...row.locations.map(place => h('span', { class: 'location-line' }, place.name))),
          h('td', { class: 'cell-tags', 'data-label': 'Tags' }, tagList(row.tags, active, ctx.toggleTag)),
          h('td', { class: 'cell-last tabular', 'data-label': 'Last preached' }, lastPreachedText(row)));
      }))));
}

function timelineView(data, ctx, active, scriptureOf) {
  return h('div', { class: 'timeline' },
    ...timelineSections(data.entries, data.grouping).map(section => h('section', { class: 'timeline-group', 'data-group': section.key },
      h('h2', { class: 'timeline-heading' }, section.label),
      h('ol', { class: 'timeline-entries' }, ...section.entries.map(entry => {
        const href = sermonHref(entry.sermon_id);
        const again = preachedAgainText(entry);
        const scripture = scriptureOf(entry.sermon_id);
        const where = [entry.date_precision === 'unknown' ? 'Date unknown' : formatWhenShort(entry.preached_on, entry.date_precision), entry.place_name, entry.occasion].filter(Boolean);
        return h('li', { class: 'timeline-entry', 'data-event-id': entry.event_id, onclick: openOnClick(href, ctx.navigate) },
          h('p', { class: 'timeline-when tabular' }, where.join(' \u00b7 ')),
          h('h3', { class: 'timeline-title' }, h('a', { class: 'row-title-link', href }, entry.title), entry.sermon_archived ? [' ', archivedPill()] : null),
          scripture || again || entry.version_label ? h('p', { class: 'timeline-meta' },
            scripture,
            scripture && (again || entry.version_label) ? ' \u00b7 ' : null,
            again ? h('span', { class: 'preached-again' }, again) : null,
            again && entry.version_label ? ' \u00b7 ' : null,
            entry.version_label) : null,
          tagList(entry.tags, active, ctx.toggleTag));
      })))));
}

/** The controls above the results: List and Timeline, the list's sort or the timeline's grouping, and Include archived. */
function toolbar(ctx, data, filterBar) {
  const { state } = ctx;
  const viewSwitch = h('div', { class: 'segmented all-view-switch', role: 'group', 'aria-label': 'All Sermons view' },
    ...VIEWS.map(([view, label, icon]) => h('button', {
      type: 'button', 'data-all-view': view, 'aria-pressed': String(state.view === view), 'aria-label': label, title: label,
      onclick: () => ctx.setView(view)
    }, lineIcon(icon, 20))));

  let order;
  if (state.view === 'list') {
    const sortSelect = h('select', {
      id: 'all-sermons-sort', class: 'select', 'aria-label': 'Sort sermons', 'data-focus-key': 'all-sermons-sort',
      onchange: event => ctx.setSort(nextSort({ sort: '', dir: '' }, event.target.value))
    }, ...LIST_SORTS.map(([value, label]) => h('option', { value, selected: state.sort === value }, label)));
    sortSelect.value = state.sort;
    const descending = state.dir === 'desc';
    order = h('div', { class: 'sort-controls' }, sortSelect,
      h('button', {
        type: 'button', class: 'btn icon-toggle', id: 'all-sermons-dir', 'data-action': 'sort-direction', 'data-focus-key': 'all-sermons-dir',
        'aria-label': `Sorted ${SORT_LABELS[state.sort].toLowerCase()}, ${descending ? 'descending' : 'ascending'}. Reverse the order`,
        title: descending ? 'Descending: choose to reverse' : 'Ascending: choose to reverse',
        onclick: () => ctx.setSort({ sort: state.sort, dir: descending ? 'asc' : 'desc' })
      }, lineIcon(descending ? 'arrowDown' : 'arrowUp', 18)));
  } else {
    const applied = data?.grouping ?? (state.grouping === 'default' ? null : state.grouping);
    order = h('div', { class: 'segmented grouping-switch', role: 'group', 'aria-label': 'Group preachings by' },
      ...GROUPINGS.map(([grouping, label]) => h('button', {
        type: 'button', 'data-grouping': grouping, 'aria-pressed': String(applied === grouping), onclick: () => ctx.setGrouping(grouping)
      }, label)));
  }
  // The phone popover is rebuilt with the page on every choice, so its open state is kept in the All Sermons state and
  // each control carries a focus key ("sort-" keys are put back by the loader when focus falls to the page).
  const compactSort = state.view === 'list'
    ? h('div', { class: 'compact-sort-options', role: 'group', 'aria-label': 'Sort sermons' },
      ...LIST_SORTS.map(([value, label]) => h('button', {
        type: 'button', class: 'btn', 'data-compact-sort': value, 'data-focus-key': `sort-compact-${value}`, 'aria-label': `Sort by ${label}`, 'aria-pressed': String(state.sort === value),
        onclick: () => ctx.setSort(nextSort({ sort: state.sort, dir: state.dir }, value))
      }, label)))
    : h('div', { class: 'compact-sort-options', role: 'group', 'aria-label': 'Group preachings by' },
      ...GROUPINGS.map(([value, label]) => h('button', {
        type: 'button', class: 'btn', 'data-compact-grouping': value, 'data-focus-key': `sort-compact-grouping-${value}`,
        'aria-pressed': String((data?.grouping ?? state.grouping) === value), onclick: () => ctx.setGrouping(value)
      }, label)));
  const reverse = state.view === 'list'
    ? h('button', {
      type: 'button', class: 'btn', 'data-compact-direction': '', 'data-focus-key': 'sort-compact-direction',
      'aria-label': `Sorted ${SORT_LABELS[state.sort].toLowerCase()}, ${state.dir === 'desc' ? 'descending' : 'ascending'}. Reverse the order`,
      onclick: () => ctx.setSort({ sort: state.sort, dir: state.dir === 'desc' ? 'asc' : 'desc' })
    }, 'Reverse order')
    : null;
  const summary = h('summary', { class: 'btn', 'data-action': 'sort-filter' }, 'Sort and filter');
  const compact = h('details', {
    class: 'all-compact-filter', open: state.compactOpen ? '' : null,
    ontoggle: event => { state.compactOpen = event.target.hasAttribute('open'); },
    onkeydown: event => {
      if (event.key !== 'Escape' || !compact.hasAttribute('open')) return;
      compact.removeAttribute('open');
      state.compactOpen = false;
      summary.focus();
    }
  },
  summary,
  h('div', { class: 'all-compact-panel' }, compactSort, reverse,
    archivedSwitch({ id: 'all-compact-archived', checked: ctx.includeArchived, onChange: on => ctx.setIncludeArchived(on) })));
  return h('div', { class: 'all-toolbar' }, filterBar, viewSwitch,
    h('div', { class: 'all-desktop-controls' }, order, archivedSwitch({ checked: ctx.includeArchived, onChange: on => ctx.setIncludeArchived(on) })), compact);
}

/** The tags being filtered on, each with a way to take it off. With none, a line that says how to start. */
function tagBar(ctx) {
  const { tags } = ctx.state;
  if (!tags.length) return h('p', { class: 'tag-hint', id: 'all-sermons-tags', tabindex: '-1' }, 'Choose a tag to filter.');
  return h('div', { class: 'tag-bar', id: 'all-sermons-tags', tabindex: '-1', role: 'group', 'aria-label': 'Tag filters' },
    h('span', { class: 'tag-bar-label' }, 'Tags:'),
    ...tags.map(tag => h('button', {
      type: 'button', class: 'tag-chip is-active tag-remove', 'data-active-tag': tag.name, 'data-tag-id': tag.id, 'data-focus-key': `active-tag-${tag.id}`,
      'aria-label': `Remove tag ${tag.name}`, onclick: () => ctx.toggleTag(tag)
    }, tag.name, h('span', { class: 'tag-x', 'aria-hidden': 'true' }, '\u00d7'))),
    h('button', { type: 'button', class: 'btn btn-quiet btn-sm btn-touch', 'data-action': 'clear-tags', onclick: () => ctx.clearTags() }, 'Clear tags'));
}

/** The filtered rows (or entries) and the list's or timeline's answer narrowed to them. */
function narrowed(ctx, data, query) {
  if (ctx.state.view === 'list') { const rows = filterRows(data.sermons, query); return { total: data.sermons.length, shown: rows.length, data: { ...data, sermons: rows } }; }
  const entries = filterEntries(data.entries, query, ctx.scriptureOf);
  return { total: data.entries.length, shown: entries.length, data: { ...data, entries } };
}

function results(ctx, active, query, narrow) {
  const { phase, error } = ctx.answer;
  const { state } = ctx;
  if (phase === 'loading') return loadingState('Loading sermons\u2026');
  if (phase === 'failed') {
    return errorState({
      title: 'The sermons could not be loaded', body: describeError(error),
      actions: [h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'retry', onclick: () => ctx.retry() }, 'Try again')]
    });
  }
  const { data } = narrow;
  const empty = narrow.total === 0;
  if (empty && state.tags.length) {
    return emptyState({
      title: state.tags.length === 1 ? 'No sermons have this tag' : 'No sermons have all of these tags',
      body: `Nothing is tagged ${tagNames(state.tags)}. Take a tag off to see more.`,
      actions: [h('button', { type: 'button', class: 'btn btn-primary btn-touch', 'data-action': 'clear-tags', onclick: () => ctx.clearTags() }, 'Clear tags')]
    });
  }
  if (empty) {
    const editor = canEdit(ctx.role);
    return emptyState({
      title: state.view === 'list' ? 'No sermons yet' : 'No preachings yet',
      body: ctx.includeArchived ? 'Nothing has been added to this workspace yet.' : 'Nothing has been added to this workspace yet. Archived sermons are left out until Include archived is on.',
      actions: editor ? [h('button', { type: 'button', class: 'btn btn-primary btn-touch', 'data-empty-action': 'add-sermon', onclick: () => ctx.newSermon() }, lineIcon('plus', 16), 'Add sermon')] : []
    });
  }
  if (narrow.shown === 0) {
    const noun = state.view === 'list' ? 'sermons' : 'preachings';
    return emptyState({
      title: `No ${noun} match your filter`,
      body: `Nothing in this list matches “${query}”. Try other words, or search everything, which also reads notes and locations.`,
      actions: [
        h('button', { type: 'button', class: 'btn btn-primary btn-touch', 'data-action': 'search-everything', onclick: () => ctx.searchEverything(query) }, lineIcon('book', 16), `Search everything for '${query}'`),
        h('button', { type: 'button', class: 'btn btn-touch', 'data-action': 'clear-filter', onclick: () => ctx.clearFilter() }, 'Clear filter')
      ]
    });
  }
  const cut = data.truncated
    ? h('p', { class: 'notice', role: 'status', 'data-truncated': '' }, `Showing the first ${data.limit.toLocaleString('en-US')} ${state.view === 'list' ? 'sermons' : 'preachings'}. Choose a tag to narrow the list.`)
    : null;
  return h('div', { class: 'all-sermons-results' }, cut,
    state.view === 'list' ? sermonTable(data.sermons, ctx, active) : timelineView(data, ctx, active, ctx.scriptureOf));
}

/** The box that filters this page, and the toggle that sends the same words to the Search page. */
function quickFilter(ctx, refresh) {
  const input = h('input', {
    id: 'all-sermons-search', class: 'input', type: 'search', placeholder: FILTER_LABEL, value: ctx.state.q || '', autocomplete: 'off',
    'aria-controls': 'all-sermons-results', 'data-focus-key': 'all-sermons-search',
    oninput: event => { ctx.setQuery(event.target.value); refresh(true); }
  });
  const modeButton = (mode, label, icon, onclick) => h('button', {
    type: 'button', 'data-search-mode': mode, 'aria-pressed': String(mode === 'sermons'), 'aria-label': label, title: label, onclick
  }, lineIcon(icon, 16), h('span', { class: 'mode-label' }, label));
  const mode = h('div', { class: 'segmented search-mode', role: 'group', 'aria-label': 'Search in' },
    modeButton('sermons', 'Sermons', 'allSermons', () => {}),
    modeButton('everything', 'Everything', 'book', () => ctx.searchEverything(input.value)));
  return {
    input,
    bar: h('div', { class: 'filter-left' },
      h('div', { class: 'search-input-wrap filter-search' }, h('label', { class: 'sr-only', for: 'all-sermons-search' }, FILTER_LABEL), lineIcon('search', 16), input), mode)
  };
}

/**
 * ctx: { state: { view, sort, dir, grouping, tags, q }, role, includeArchived, answer: { phase, data?, error? }, scriptureOf(id),
 * navigate, setView, setSort({ sort, dir }), setGrouping, toggleTag({ id, name }), clearTags, setIncludeArchived, retry, newSermon,
 * setQuery(text) (remembers the filter without redrawing), searchEverything(text) (opens the Search page with it), clearFilter, announce }
 */
export function allSermonsPage(ctx) {
  const { state } = ctx;
  const data = ctx.answer.phase === 'ready' ? ctx.answer.data : null;
  const active = new Set(state.tags.map(tag => tag.id));
  const summary = data ? (state.view === 'list' ? listSummary(data, state.tags) : timelineSummary(data, state.tags)) : 'Loading\u2026';
  const note = data && state.view === 'timeline'
    ? h('p', { class: 'grouping-note', 'data-grouping-note': '', 'data-default': state.grouping === 'default' ? '' : null }, groupingNote(data),
      state.grouping !== 'default' ? [' ', h('button', { type: 'button', class: 'btn btn-quiet btn-sm btn-touch', 'data-action': 'use-default-grouping', onclick: () => ctx.setGrouping('default') }, 'Use default')] : null)
    : null;

  // Typing redraws only what is below the box, so the box keeps its focus and caret.
  const body = h('div', { id: 'all-sermons-results' });
  const summaryLine = h('p', { class: 'page-summary', id: 'all-sermons-summary' }, summary);
  const filter = quickFilter(ctx, refresh);
  // With a filter on, the page summary says what is left of what loaded. With nothing left the empty state says it, so the summary stays.
  function refresh(typing = false) {
    const query = cleanQuery(filter.input.value);
    const narrow = data ? narrowed(ctx, data, query) : null;
    const filtered = data && query && narrow.shown > 0;
    summaryLine.textContent = filtered ? filterSummary(narrow.shown, narrow.total, query, state.view) : summary;
    body.replaceChildren(results(ctx, active, query, narrow));
    if (typing && filtered) ctx.announce?.(summaryLine.textContent); // not on a redraw: a tag or sort change is announced by its own control
  }
  refresh();
  return h('div', { class: `browse-page all-sermons all-sermons-${state.view}`, 'data-view': 'all-sermons', 'data-mode': state.view },
    h('header', { class: 'page-head' },
      h('div', { class: 'page-head-left' },
        h('span', { class: 'heading-icon', 'aria-hidden': 'true' }, lineIcon('allSermons', 24)),
        h('div', { class: 'page-head-copy' },
          h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, 'All Sermons'),
          summaryLine))),
    toolbar(ctx, data, filter.bar),
    tagBar(ctx),
    note,
    body);
}
