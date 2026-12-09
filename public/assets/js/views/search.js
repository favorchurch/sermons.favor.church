// Global search page (grouped by location, showing every permitted location and date for
// each sermon with context-specific links while preserving the passage-metadata vs
// found-in-notes distinction) and the per-sermon "Find in notes" panel.
import { h } from '../dom.js';
import { describeError } from '../api.js';
import { SCOPES, locationHref, notesHref, sermonHref } from '../router.js';
import {
  DEEP_PENDING, NO_MATCH, groupOccasionsByPlace, highlightParts, matchedOn, noteReason, shapeSearch, truncated, VERSION_STATUS
} from '../search-model.js';
import { SOURCE_LABELS, formatWhenShort, plural } from '../format.js';
import { NO_LOCATION_ID } from '../locations-model.js';
import { lineIcon } from './covers.js';

/** The box's placeholder: what the chosen scope looks in. */
const PLACEHOLDERS = {
  places: 'A location name or alias',
  sermons: 'A title, series, Scripture, tag or reference like John 3:16',
  note_text: 'A phrase or reference like John 3:16',
  everything: 'Search sermons or locations'
};

const themed = () => ['a', 'c'].includes(globalThis.document?.documentElement?.getAttribute?.('data-layout'));
const OPEN_BOOKS_ART = "data:image/svg+xml,%3Csvg xmlns='http%3A//www.w3.org/2000/svg' width='76' height='52' viewBox='0 0 76 52'%3E%3Cpath d='M12 14c0-2.2 1.8-4 4-4h18c2.2 0 4 1.8 4 4v26c0-1.6-1.4-3-3-3H14a2 2 0 0 1-2-2V14z' fill='%23e9f1e7' stroke='%23476b51' stroke-width='1.5'/%3E%3Cpath d='M64 14c0-2.2-1.8-4-4-4H42c-2.2 0-4 1.8-4 4v26c0-1.6 1.4-3 3-3h21a2 2 0 0 0 2-2V14z' fill='%23ffffff' stroke='%23476b51' stroke-width='1.5'/%3E%3Cpath d='M46 10h4v12l-2-1.8-2 1.8z' fill='%23c8a45c'/%3E%3Cpath d='M18 19h12M18 24h10M18 29h8' stroke='%23476b51' stroke-width='1.4' stroke-linecap='round' opacity='.55'/%3E%3Cpath d='M46 25h11M46 30h9' stroke='%235a6b5e' stroke-width='1.4' stroke-linecap='round' opacity='.45'/%3E%3Crect x='6' y='43' width='64' height='3.5' rx='1.75' fill='%23c9b7a0'/%3E%3C/svg%3E";

/** Excerpt text with matches wrapped in <mark>. Text goes in as text nodes only. */
export function excerptNode(excerpt) {
  return h('p', { class: 'excerpt', 'data-cut-start': excerpt?.text_offset > 0 ? '' : null }, ...highlightParts(excerpt?.text, excerpt?.highlights)
    .map(part => part.mark ? h('mark', null, part.text) : part.text));
}

function pendingLine(label, announce) {
  announce?.(label);
  return h('p', { class: 'muted', 'aria-busy': 'true' }, label);
}

const errorBox = (error, retry) => h('div', { class: 'inline-error', role: 'alert' },
  h('p', null, `Search could not run. ${describeError(error)}`),
  retry ? h('button', { type: 'button', class: 'btn', onclick: retry }, 'Try again') : null);

/** A count or date that must stay on one line: a wrapped line breaks between items, never inside "1 match" or "Sep 20, 2026". */
const nowrap = text => String(text).replace(/ /g, '\u00a0');

function searchReturnFor(route) {
  return { q: route.q, scope: route.scope, archived: route.archived };
}

function occurrencesList(sermonId, occasions, route, toNotes) {
  const byPlace = groupOccasionsByPlace(occasions);
  if (!byPlace.length) return null;
  const searchReturn = searchReturnFor(route);
  return h('ul', { class: 'occurrence-list', 'aria-label': 'Preaching locations and dates' },
    ...byPlace.map(entry => {
      const href = toNotes
        ? notesHref(sermonId, route.q, { loc: entry.placeId, from: 'search', searchReturn })
        : sermonHref(sermonId, { loc: entry.placeId, from: 'search', searchReturn });
      const dateStr = entry.occasions.map(o => nowrap(formatWhenShort(o.preached_on, o.date_precision))).join(', ');
      return h('li', { class: 'occurrence-item' },
        lineIcon('pin', 14),
        // Link and dates are one run of text, so a wrapped line can only end with the separator, never start with it.
        h('span', { class: 'occurrence-text' },
          h('a', { class: 'occurrence-link', href }, entry.placeName),
          h('span', { class: 'muted' }, `\u00a0· ${dateStr}`)));
    }));
}

/** One card per sermon: its metadata match (if any) and every notes match, with the locations it was preached at. */
function resultItem({ sermonId, sermon, notes }, placeId, route) {
  const searchReturn = searchReturnFor(route);
  const first = sermon || notes[0];
  const details = sermon
    ? [sermon.series_name ? `Series: ${sermon.series_name}` : '', ...(sermon.scripture_references || []), sermon.archived ? 'Archived' : '']
      .filter(Boolean).join('\u00a0· ')
    : '';
  const titleHref = sermon
    ? sermonHref(sermonId, { loc: placeId, from: 'search', searchReturn })
    : notesHref(sermonId, route.q, { loc: placeId, from: 'search', searchReturn });
  return h('li', {
    class: 'result-item', 'data-result-kind': 'sermon',
    'data-has-metadata': sermon ? '' : null, 'data-has-notes': notes.length ? '' : null
  },
    h('a', { class: 'result-title', href: titleHref }, first.sermon_title),
    details ? h('p', { class: 'muted' }, details) : null,
    sermon ? h('p', { class: 'result-meta' },
      sermon.passage ? [h('span', { class: 'pill' }, 'Sermon passage'), ' '] : null,
      h('span', { class: 'muted' },
        matchedOn(sermon.matched_on),
        sermon.passage ? ` (${sermon.passage}). Its notes were not read for this result.` : '')) : null,
    ...notes.flatMap(hit => [
      h('p', { class: 'result-meta' },
        h('span', { class: 'pill pill-good' }, 'Found in notes'), ' ',
        // One run of text beside the pill, so a wrapped line can only end with a separator, never start with one.
        h('span', { class: 'result-meta-text' },
          h('strong', null, hit.version_label),
          h('span', { class: 'muted' }, `\u00a0· ${SOURCE_LABELS[hit.source_type] || 'Source'}\u00a0· ${nowrap(plural(hit.match_count, 'match', 'matches'))}\u00a0· `),
          h('a', { href: notesHref(sermonId, route.q, { loc: placeId, from: 'search', searchReturn }), 'data-notes-link': '' }, 'Open in notes'))),
      hit.excerpt ? excerptNode(hit.excerpt) : null
    ]),
    occurrencesList(sermonId, first.occasions, route, !sermon));
}

/**
 * ctx: { route, quick, deep, search(route), includeArchived?, setIncludeArchived?(on), rememberScope?(scope), retryQuick(), retryDeep() }.
 */
export function searchPage(ctx) {
  const { route } = ctx;
  const input = h('input', { id: 'search-q', name: 'q', type: 'search', value: route.q, maxlength: 200, autocomplete: 'off', placeholder: PLACEHOLDERS[route.scope] });
  const go = scope => ctx.search({ q: input.value, scope, archived: Boolean(archived.checked) });
  const archived = h('input', {
    id: 'search-archived', type: 'checkbox', role: 'switch', checked: route.archived || (!route.q && Boolean(ctx.includeArchived)), 'data-include-archived': '', 'data-focus-key': 'search-archived',
    // With a query the search runs again (and records the choice); without one only the shared choice changes.
    onchange: event => { if (route.q) go(route.scope); else ctx.setIncludeArchived?.(Boolean(event.target.checked)); }
  });
  const scopes = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Search in' },
    ...SCOPES.map(([key, label]) => h('button', {
      type: 'button', 'aria-pressed': String(route.scope === key), 'data-scope': key, onclick: () => { ctx.rememberScope?.(key); go(key); }
    }, label)));
  const form = h('form', { class: 'search-form', role: 'search', onsubmit: event => { event.preventDefault(); go(route.scope); } },
    h('div', { class: 'search-row' },
      h('div', { class: 'field' }, h('label', { for: 'search-q' }, 'Search this workspace'), input),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Search')),
    h('div', { class: 'search-options' }, scopes,
      h('label', { class: 'check', for: 'search-archived' }, archived, ' Include archived')));

  const isThemed = themed();
  const body = route.q
    ? resultsView(shapeSearch({ scope: route.scope, quick: ctx.quick, deep: ctx.deep, q: route.q }), route, ctx)
    : idleCopy(isThemed, route.scope);
  return h('section', { class: 'search-page', 'data-view': 'search', 'data-search-key': JSON.stringify([route.q, route.scope, route.archived]), 'aria-labelledby': 'page-title' },
    h('h1', { id: 'page-title', tabindex: '-1' }, 'Search'),
    isThemed ? h('p', { class: 'search-sub' }, 'Find locations, sermons by title, Scripture or tag, or words inside your notes.') : null,
    form,
    h('div', { class: 'search-results', id: 'search-results' }, body));
}

const IDLE_COPY = {
  places: 'Searches location names and aliases. Results are the matching locations.',
  sermons: 'Searches sermon titles, series, Scripture and tags. A Bible reference like John 3:16 finds sermons on that passage. Results are grouped by location.',
  note_text: 'Searches the text of indexed notes and shows where the words appear. Notes only appear once an Owner has allowed them to be searched.',
  everything: 'Results are grouped by location. Searches location names and aliases, sermon titles, series, Scripture, tags and the text of indexed notes. Notes only appear once an Owner has allowed them to be searched.'
};

function idleCopy(isThemed, scope) {
  const copy = h('p', { class: 'muted' }, IDLE_COPY[scope]);
  return isThemed ? [h('img', { class: 'search-art', src: OPEN_BOOKS_ART, alt: '', width: 76, height: 52 }), copy] : copy;
}

const moreLine = (stage, key) => truncated(stage, key)
  ? h('p', { class: 'muted' }, `Showing the first ${stage.data.limit}. Narrow your search to see the rest.`) : null;

function locationGroupSection(group, route) {
  const subParts = [
    [group.city, group.country].filter(Boolean).join(', '),
    group.matchedOn === 'alias' && group.matchedAlias ? `Matched alias: ${group.matchedAlias}` : ''
  ].filter(Boolean);
  const hitCount = group.results.length;
  const headingId = `search-loc-${group.placeId}`;

  return h('section', { class: 'result-group location-search-group', 'data-search-location': group.placeId, 'aria-labelledby': headingId },
    h('div', { class: 'search-group-head' },
      lineIcon('pin', 18),
      h('div', { class: 'search-group-title' },
        h('h2', { id: headingId }, group.placeName, hitCount > 0 ? [' ', h('span', { class: 'count' }, `(${hitCount})`)] : null),
        subParts.length ? h('p', { class: 'muted' }, subParts.join('\u00a0· ')) : null),
      group.placeId === NO_LOCATION_ID ? null : h('a', { class: 'btn btn-sm', href: locationHref(group.placeId) }, 'Open location')),
    hitCount === 0
      ? h('p', { class: 'muted search-group-empty' },
        group.eventCount === 0 ? 'No sermons preached here yet.'
          : group.sermonCount > 0 ? `${plural(group.sermonCount, 'sermon')}\u00a0· ${plural(group.eventCount, 'preaching')}. Open to view its preaching history.`
            : 'Matching location. Open to view its preaching history.')
      : h('div', { class: 'search-group-body' },
        h('div', { class: 'search-subgroup', 'data-result-section': 'sermons' },
          h('ul', { class: 'result-list' }, ...group.results.map(result => resultItem(result, group.placeId, route))))));
}

function resultsView(shaped, route, ctx) {
  const statusBlocks = [];
  if (shaped.usesQuick) {
    const qState = !ctx.quick || ctx.quick.phase === 'loading' ? 'loading' : ctx.quick.phase;
    if (qState === 'loading') statusBlocks.push(h('p', { class: 'muted', 'aria-busy': 'true' }, 'Searching locations and sermons…'));
    else if (qState === 'failed') statusBlocks.push(errorBox(ctx.quick.error, ctx.retryQuick));
  }
  const dState = !ctx.deep || ctx.deep.phase === 'loading' ? 'loading' : ctx.deep.phase;
  if (dState === 'loading') statusBlocks.push(h('p', { class: 'muted', 'aria-busy': 'true' }, DEEP_PENDING[route.scope]));
  else if (dState === 'failed') statusBlocks.push(errorBox(ctx.deep.error, ctx.retryDeep));

  const groups = shaped.locationGroups.map(group => locationGroupSection(group, route));
  const empty = !shaped.pending && !groups.length && statusBlocks.length === 0
    ? h('p', { class: 'muted', 'data-state': 'no-match' }, NO_MATCH[route.scope])
    : null;

  return h('div', null,
    h('p', { class: 'result-count' }, shaped.summary),
    ...statusBlocks,
    ...groups,
    empty,
    // The stage and key each scope's cap shows on: Everything's sermons come from the quick pass, every other part from the deep one.
    shaped.usesQuick ? moreLine(ctx.quick, 'sermonMatches') : shaped.showSermons ? moreLine(ctx.deep, 'sermonMatches') : null,
    shaped.showPlaces && !shaped.usesQuick ? moreLine(ctx.deep, 'locations') : null,
    shaped.showNotes ? moreLine(ctx.deep, 'notesMatches') : null);
}

/** The "Find in notes" tab of a sermon. ctx: { sermon, route, result, find(q), retry() } */
export function notesPanel(ctx) {
  const { sermon, route, result } = ctx;
  const input = h('input', { id: 'notes-q', name: 'q', type: 'search', value: route.q || '', maxlength: 200, autocomplete: 'off', placeholder: 'A phrase or a reference like John 3:16' });
  const form = h('form', { class: 'search-form', role: 'search', onsubmit: event => { event.preventDefault(); ctx.find(input.value); } },
    h('div', { class: 'search-row' },
      h('div', { class: 'field' },
        h('label', { for: 'notes-q' }, 'Find in this sermon’s notes'), input,
        h('p', { class: 'hint' }, 'Words are matched as a phrase, in order. A Bible reference also works.')),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Find')));
  let body;
  if (!route.q) body = h('p', { class: 'muted' }, `Type something to see which versions of “${sermon.title}” contain it.`);
  else if (!result || result.phase === 'loading') body = pendingLine('Searching this sermon…', ctx.announce);
  else if (result.phase === 'failed') body = errorBox(result.error, ctx.retry);
  else body = versionList(result.data, ctx.announce);
  return h('section', { class: 'notes-panel', 'aria-labelledby': 'notes-title' },
    h('h2', { id: 'notes-title' }, 'Find in notes'), form, h('div', { class: 'notes-results', id: 'notes-results' }, body));
}

function versionList(data, announce) {
  const versions = Array.isArray(data?.versions) ? data.versions : [];
  if (!versions.length) return h('p', { class: 'muted' }, 'This sermon has no versions yet, so there are no notes to search.');
  const matched = versions.filter(v => v.status === 'matched').length;
  const summary = `Found in ${plural(matched, 'version')} of ${versions.length}`;
  announce(summary);
  return h('div', null,
    h('p', { class: 'result-count' }, summary),
    h('ul', { class: 'version-results' }, ...versions.map(version => {
      const [label, tone] = VERSION_STATUS[version.status] || ['Unknown', 'neutral'];
      return h('li', { class: 'version-result', 'data-status': version.status },
        h('div', { class: 'version-head' },
          h('strong', null, version.label),
          h('span', { class: `pill pill-${tone}` }, label)),
        h('p', { class: 'muted' }, SOURCE_LABELS[version.source_type] || 'Source',
          version.status === 'matched' ? `\u00a0· ${nowrap(plural(version.match_count, 'match', 'matches'))}` : ''),
        version.status === 'not_in_notes' ? h('p', null, 'This version is searchable, and the notes do not contain it.') : null,
        version.status === 'not_searchable' ? h('p', null, noteReason(version.reason)) : null,
        version.status === 'matched'
          ? h('ul', { class: 'excerpts' }, ...(version.excerpts || []).map(excerpt => h('li', null, excerptNode(excerpt))))
          : null);
    })));
}
