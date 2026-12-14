// Hash routes, so the server only ever needs to serve "/" and the app never needs a
// route table of its own on the Worker:
//   #/library (location directory: covers | rows | table)[?continent=asia&country=philippines&city=manila]
//   #/library/places/<uuid> | #/library/places/none (a Library place page: preaching history, and place tools for editors)[?view=covers|rows|table]
//   #/locations/complete (Locations to complete: the action list for locations with no country)
//   #/all-sermons (the index of every sermon)[?view=list|timeline&sort=<key>&dir=asc|desc&group=year|month|week&tag=<name>&tag=<name>&archived=1]
//   #/sermons/<uuid>[?loc=<uuid|none>&tab=notes&q=grace&from=search&sq=...&scope=...&archived=1]
//   #/search?q=grace&scope=places|sermons|note_text|everything[&archived=1]
//   #/settings/workspace | people | import[?batch=<uuid>] | trash | layout
// Legacy addresses never dead-end. #/locations, #/locations/none and #/settings/places are redirected to #/library,
// #/settings/docs?sermon=<uuid> to #/sermons/<uuid> (and #/settings/docs without a known sermon to #/library),
// #/locations/<uuid> to #/library/places/<uuid> and #/search?scope=bible|notes to scope=sermons|note_text (see
// legacyRedirect, applied by the app with location.replace);
// #/library/calendar... opens the Library.
import { foldText } from './text.js';
import { GROUPINGS, LIST_SORTS, MAX_TAG_FILTERS, VIEW_CHOICES, tagKey } from './all-sermons-model.js';

export const VIEWS = ['covers', 'rows', 'table'];
export const VIEW_LABELS = { covers: 'Covers', rows: 'Quick rows', table: 'Table' };
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
// The Search page's scope chips, in the order they show. Each name is also the `scope` the page sends to GET /search.
export const SCOPES = [['places', 'Locations'], ['sermons', 'Sermons'], ['note_text', 'Note text'], ['everything', 'Everything']];
// Names from before the four scopes: Bible verses answers as Sermons and Inside notes as Note text.
export const LEGACY_SCOPES = { bible: 'sermons', notes: 'note_text' };
export const SETTINGS_SECTIONS = [
  ['people', 'People & Access'], ['import', 'Import Review'], ['trash', 'Trash'], ['workspace', 'Workspace'], ['layout', 'Layout']
];
export const MAX_QUERY = 200;
const LIBRARY_FILTERS = ['continent', 'country', 'city'];
export const isUuid = value => typeof value === 'string' && UUID.test(value);
/** A scope name from an address or a saved choice as one of the four: an old name maps to its new one, anything else is Everything. */
export function canonicalScope(value) {
  const name = typeof value === 'string' && Object.hasOwn(LEGACY_SCOPES, value) ? LEGACY_SCOPES[value] : value;
  return SCOPES.some(([key]) => key === name) ? name : 'everything';
}
const validScope = canonicalScope;

/** Search text from the address: single line, trimmed, bounded. */
export function cleanQuery(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
}

function splitHash(hash) {
  const text = String(hash || '').replace(/^#\/?/, '');
  // Only the first ? starts the query: a later one is part of a value (a tag named "why?").
  const at = text.indexOf('?');
  const [path, query] = at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
  return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(query) };
}

export const LIBRARY_HREF = '#/library';
export const ALL_SERMONS_HREF = '#/all-sermons';
export const COMPLETE_HREF = '#/locations/complete';
export const SEARCH_HREF = '#/search';
export const SETTINGS_HREF = '#/settings/workspace';

const TAG_NAME_MAX = 40; // the longest tag name the server accepts
const CONTROL_CHARS = /[\x00-\x1f\x7f-\x9f]/g;

/** One tag name from an address, shaped the way the server reads it: single line, no control characters, at most 40 characters ('' when it cannot be a tag). */
function cleanTagName(value) {
  const name = cleanQuery(String(value ?? '').normalize('NFKC').replace(CONTROL_CHARS, ' '));
  return [...name].length > TAG_NAME_MAX ? '' : name;
}

/**
 * What an All Sermons address asks for: only the choices it names and that are valid (view, sort, dir, group, and the
 * repeated tag, each tag once and at most 20). A choice it leaves out keeps whatever the person had.
 */
function parseAllSermons(params) {
  const route = { name: 'all-sermons' };
  const view = params.get('view');
  if (VIEW_CHOICES.includes(view)) route.view = view;
  const sort = params.get('sort');
  if (LIST_SORTS.some(([key]) => key === sort)) route.sort = sort;
  const dir = params.get('dir');
  if (dir === 'asc' || dir === 'desc') route.dir = dir;
  const group = params.get('group');
  if (GROUPINGS.some(([key]) => key === group)) route.group = group;
  if (params.get('archived') === '1') route.archived = true;
  const seen = new Set();
  const tags = [];
  for (const raw of params.getAll('tag')) {
    const name = cleanTagName(raw);
    const key = tagKey(name);
    if (name && !seen.has(key) && tags.length < MAX_TAG_FILTERS) { seen.add(key); tags.push(name); }
  }
  if (tags.length) route.tags = tags;
  return route;
}

/** True when the address itself names a current Library view (#/library/covers|rows|table). */
export function hasLibraryView(hash) {
  const { parts } = splitHash(hash);
  return parts[0] === 'library' && VIEWS.includes(parts[1]);
}

/** True when the address itself names a search scope. */
export function hasSearchScope(hash) {
  const { parts, params } = splitHash(hash);
  return parts[0] === 'search' && params.has('scope');
}

/**
 * Where an address from before the place pages (or the old search scopes) now lives, or null when it is current. The app replaces the address
 * with it (location.replace, so Back never returns to the old one). #/locations/complete is not an old address.
 */
export function legacyRedirect(hash) {
  const { parts, params } = splitHash(hash);
  if (parts[0] === 'search' && parts.length === 1 && Object.hasOwn(LEGACY_SCOPES, params.get('scope') ?? '')) {
    params.set('scope', LEGACY_SCOPES[params.get('scope')]);
    return `#/search?${params}`;
  }
  if (parts[0] === 'locations') {
    if (parts.length === 1 || (parts.length === 2 && parts[1] === 'none')) return LIBRARY_HREF;
    if (parts.length === 2 && isUuid(parts[1])) return locationHref(parts[1].toLowerCase());
    return null;
  }
  if (parts[0] === 'settings' && parts.length === 2 && parts[1] === 'places') return LIBRARY_HREF;
  if (parts[0] === 'settings' && parts.length === 2 && parts[1] === 'docs') {
    return isUuid(params.get('sermon')) ? null : LIBRARY_HREF;
  }
  return null;
}

/** The Library's continent, country and city filters from the address (folded text), or null when none is set. */
function parseLibraryFilters(params) {
  const filters = {};
  for (const level of LIBRARY_FILTERS) {
    const value = foldText(cleanQuery(params.get(level)));
    if (value) filters[level] = value;
  }
  return Object.keys(filters).length ? filters : null;
}

function parseLocParam(value) {
  if (value === 'none') return 'none';
  return isUuid(value) ? value.toLowerCase() : null;
}

export function parseRoute(hash) {
  const { parts, params } = splitHash(hash);
  if (parts[0] === 'locations') {
    if (parts.length === 1) return { name: 'locations' };
    if (parts.length === 2 && parts[1] === 'complete') return { name: 'locations-complete' };
    if (parts.length === 2 && (parts[1] === 'none' || isUuid(parts[1]))) {
      return { name: 'location', id: parts[1].toLowerCase() };
    }
    return { name: 'missing' };
  }
  if (parts[0] === 'welcome') return parts.length === 1 ? { name: 'welcome', step: ['places', 'next'].includes(params.get('step')) ? params.get('step') : 'welcome' } : { name: 'missing' };
  if (parts[0] === 'all-sermons') return parts.length === 1 ? parseAllSermons(params) : { name: 'missing' };
  if (parts[0] === 'sermons') {
    if (!isUuid(parts[1]) || parts.length !== 2) return { name: 'missing' };
    const id = parts[1].toLowerCase();
    const loc = parseLocParam(params.get('loc'));
    const fromSearch = params.get('from') === 'search';
    const route = { name: 'sermon', id };
    if (params.get('tab') === 'notes') { route.tab = 'notes'; route.q = cleanQuery(params.get('q')); }
    if (loc) route.loc = loc;
    if (fromSearch) {
      route.from = 'search';
      route.searchReturn = {
        q: cleanQuery(params.get('sq') ?? params.get('q')),
        scope: validScope(params.get('scope')),
        archived: params.get('archived') === '1'
      };
    } else if (params.get('from') === 'all-sermons') {
      route.from = 'all-sermons';
    } else if (loc) {
      route.from = 'location';
    }
    return route;
  }
  if (parts[0] === 'search') {
    if (parts.length > 1) return { name: 'missing' };
    return {
      name: 'search', q: cleanQuery(params.get('q')), scope: validScope(params.get('scope')),
      archived: params.get('archived') === '1'
    };
  }
  if (parts[0] === 'settings') {
    if (parts.length === 2 && parts[1] === 'places') return { name: 'locations', legacy: 'settings-places' };
    if (parts.length === 2 && parts[1] === 'docs') {
      const sermon = params.get('sermon');
      return { name: 'legacy-docs', sermon: isUuid(sermon) ? sermon.toLowerCase() : null };
    }
    const section = parts[1] ?? 'workspace';
    if (parts.length > 2 || !SETTINGS_SECTIONS.some(([key]) => key === section)) return { name: 'missing' };
    const route = { name: 'settings', section };
    const uuid = params.get('batch');
    if (section === 'import') route.batch = isUuid(uuid) ? uuid.toLowerCase() : null;
    return route;
  }
  if (parts.length === 0 || parts[0] === 'library') {
    const filters = parseLibraryFilters(params);
    const withFilters = route => (filters ? { ...route, filters } : route);
    if (parts.length <= 1) return withFilters({ name: 'library', view: 'covers' });
    if (parts.length === 2 && VIEWS.includes(parts[1])) return withFilters({ name: 'library', view: parts[1] });
    // Legacy calendar links (#/library/calendar...) land cleanly on the Library directory.
    if (parts.length === 2 && parts[1] === 'calendar') return { name: 'library', view: 'covers', legacy: 'calendar' };
    // A place page. The Worker sends old /locations/<id> paths here too.
    if (parts.length === 3 && parts[1] === 'places' && (parts[2] === 'none' || isUuid(parts[2]))) {
      // ?view=covers|rows|table names the history view, as #/library/rows does for the Library; anything else is ignored.
      const view = params.get('view');
      return VIEWS.includes(view) ? { name: 'location', id: parts[2].toLowerCase(), view } : { name: 'location', id: parts[2].toLowerCase() };
    }
    return { name: 'missing' };
  }
  return { name: 'missing' };
}

export function hrefFor(route) {
  if (route.name === 'locations-complete') return COMPLETE_HREF;
  if (route.name === 'location') return `#/library/places/${route.id || 'none'}${VIEWS.includes(route.view) ? `?view=${route.view}` : ''}`;
  if (route.name === 'all-sermons') {
    // encodeURIComponent, not URLSearchParams: a space in a tag is %20 in a link, not +.
    const pairs = [['view', route.view], ['sort', route.sort], ['dir', route.dir], ['group', route.group], ['archived', route.archived ? '1' : null],
      ...(route.tags || []).map(tag => ['tag', typeof tag === 'string' ? tag : tag.name])]
      .filter(([, value]) => value)
      .map(([key, value]) => key + '=' + encodeURIComponent(value));
    return pairs.length ? ALL_SERMONS_HREF + '?' + pairs.join('&') : ALL_SERMONS_HREF;
  }
  if (route.name === 'sermon') {
    const params = new URLSearchParams();
    if (route.tab === 'notes') {
      params.set('tab', 'notes');
      params.set('q', route.q ?? '');
    }
    if (route.loc) params.set('loc', route.loc);
    if (route.from === 'search' && route.searchReturn) {
      params.set('from', 'search');
      params.set('sq', route.searchReturn.q ?? '');
      params.set('scope', route.searchReturn.scope || 'everything');
      if (route.searchReturn.archived) params.set('archived', '1');
    } else if (route.from === 'all-sermons') {
      params.set('from', 'all-sermons');
    }
    const qs = params.toString();
    return `#/sermons/${route.id}${qs ? '?' + qs : ''}`;
  }
  if (route.name === 'search') {
    const params = new URLSearchParams();
    if (route.q) params.set('q', route.q);
    params.set('scope', route.scope || 'everything');
    if (route.archived) params.set('archived', '1');
    return `#/search?${params}`;
  }
  if (route.name === 'settings') {
    const extra = route.section === 'import' && route.batch ? `?batch=${route.batch}` : '';
    return `#/settings/${route.section || 'workspace'}${extra}`;
  }
  const view = VIEWS.includes(route.view) ? route.view : null;
  const params = new URLSearchParams();
  for (const level of LIBRARY_FILTERS) if (route.filters?.[level]) params.set(level, route.filters[level]);
  const qs = params.toString();
  return (view ? `#/library/${view}` : LIBRARY_HREF) + (qs ? `?${qs}` : '');
}

/** The Library address that keeps the given filters (and lets the saved view apply). */
export const libraryHref = filters => hrefFor({ name: 'library', filters });
/** The All Sermons address that filters on one tag, as the detail page's tag links do. An archived sermon's link also turns Include archived on. */
export const tagHref = (name, { archived = false } = {}) => hrefFor({ name: 'all-sermons', tags: [name], archived });
export const locationHref = id => hrefFor({ name: 'location', id: id || 'none' });
export const sermonHref = (id, context = {}) => hrefFor({ name: 'sermon', id, ...context });
export const notesHref = (id, q, context = {}) => hrefFor({ name: 'sermon', id, tab: 'notes', q, ...context });
