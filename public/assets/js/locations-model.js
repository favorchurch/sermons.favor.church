// Pure helpers for location-first views: directory listing, sorting, filtering,
// per-location sermon history grouping, cross-location grouping, and thumbnail validation.
import { hash } from './covers.js';
import { parseDay, plural } from './format.js';
import { countryInfo } from './countries.js';
import { foldText } from './text.js';

export const NO_LOCATION_ID = 'none';
export const LOCATION_VIEWS = ['covers', 'rows', 'table'];
export const LOCATION_SORTS = [
  ['sermons', 'Most unique sermons'],
  ['recent', 'Recently preached'],
  ['name', 'Location A–Z'],
  ['count', 'Most preachings']
];
export const DEFAULT_LOCATION_SORT = 'sermons';

// Six preset cover palettes matching migration 0010 cover 0..5. All meet WCAG AA contrast.
export const COVER_PALETTES = ['linen', 'moss', 'sage', 'clay', 'night', 'paper'];
export const COVER_MOTIFS = ['rings', 'hills', 'waves'];

export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
export const THUMBNAIL_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const PRECISION_RANK = { exact: 3, needs_review: 3, month: 2, year: 1 };
const fold = foldText;

export function emptyFallback() {
  return {
    event_count: 0, sermon_count: 0, eventless_sermon_count: 0,
    first_preached_on: null, first_date_precision: null,
    last_preached_on: null, last_date_precision: null
  };
}

export function fallbackHasItems(fallback) {
  return Boolean(fallback && ((fallback.sermon_count || 0) > 0 || (fallback.event_count || 0) > 0));
}

export function fallbackLocation(fallback) {
  const stats = fallback || emptyFallback();
  return {
    id: NO_LOCATION_ID,
    display_name: 'No location',
    city: null,
    country: null,
    cover: 5,
    has_thumbnail: false,
    thumbnail_updated_at: null,
    aliases: [],
    event_count: stats.event_count || 0,
    sermon_count: stats.sermon_count || 0,
    eventless_sermon_count: stats.eventless_sermon_count || 0,
    first_preached_on: stats.first_preached_on ?? null,
    first_date_precision: stats.first_date_precision ?? null,
    last_preached_on: stats.last_preached_on ?? null,
    last_date_precision: stats.last_date_precision ?? null,
    isFallback: true
  };
}

/**
 * City and country line, or the fallback description when unassigned. The fallback's sermon count includes sermons with
 * no preaching at all, so its subtitle says how many of them there are and the sermon and preaching counts add up.
 */
export function placeSubtitle(place) {
  if (!place) return '';
  if (place.isFallback || place.id === NO_LOCATION_ID) {
    const unpreached = place.eventless_sermon_count || 0;
    return unpreached > 0 ? `Unassigned preaching history · ${plural(unpreached, 'sermon')} not preached yet` : 'Unassigned preaching history';
  }
  return [place.city, place.country].filter(Boolean).join(', ');
}

/** Deterministic palette and motif for a location cover (honours saved cover 0..5). */
export function locationCover(place) {
  let index;
  if (place?.isFallback || place?.id === NO_LOCATION_ID) index = 5;
  else if (Number.isInteger(place?.cover) && place.cover >= 0 && place.cover < COVER_PALETTES.length) index = place.cover;
  else index = hash(String(place?.id ?? place?.display_name ?? '')) % COVER_PALETTES.length;
  return { index, palette: COVER_PALETTES[index], motif: COVER_MOTIFS[index % COVER_MOTIFS.length] };
}

/** Build the list of directory entries, appending the No location fallback when appropriate. */
export function directoryLocations(places, fallback, { includeEmptyFallback = false } = {}) {
  const list = (Array.isArray(places) ? places : []).map(place => ({
    ...place,
    aliases: Array.isArray(place.aliases) ? place.aliases : [],
    event_count: place.event_count || 0,
    sermon_count: place.sermon_count || 0,
    isFallback: false
  }));
  if (includeEmptyFallback || fallbackHasItems(fallback)) list.push(fallbackLocation(fallback));
  return list;
}

export function matchesLocationQuery(place, query) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = fold([
    place.display_name,
    place.city,
    place.country,
    placeSubtitle(place),
    ...(place.aliases || [])
  ].filter(Boolean).join(' \n '));
  return terms.every(term => haystack.includes(term));
}

// Continent, Country and City filters. A location's continent comes from its country, so a location with
// no country or an unrecognised one is Unknown at every level, as is a location with no city. Values are
// the folded text (case, accents and spacing ignored) so one place spelled two ways is one option.
export const FILTER_LEVELS = ['continent', 'country', 'city'];
export const UNKNOWN_FILTER = 'unknown';
export const NO_FILTERS = Object.freeze({ continent: '', country: '', city: '' });

const UNKNOWN_FACET = { value: UNKNOWN_FILTER, label: 'Unknown' };
const facet = label => (label ? { value: foldText(label), label } : UNKNOWN_FACET);

/** The continent, country and city options a location sits under, each { value, label }. */
export function locationFacets(place) {
  const { name, continent } = countryInfo(place?.country);
  const city = String(place?.city ?? '').replace(/\s+/g, ' ').trim();
  return { continent: facet(continent), country: facet(name), city: facet(city) };
}

export function hasLocationFilters(filters) {
  return FILTER_LEVELS.some(level => Boolean(filters?.[level]));
}

export function matchesLocationFilters(place, filters) {
  if (!hasLocationFilters(filters)) return true;
  const facets = locationFacets(place);
  return FILTER_LEVELS.every(level => !filters[level] || facets[level].value === filters[level]);
}

function levelOptions(list, level) {
  const found = new Map();
  for (const place of list) {
    const { value, label } = locationFacets(place)[level];
    const option = found.get(value);
    if (option) option.count += 1;
    else found.set(value, { value, label, count: 1 });
  }
  const byLabel = (a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.value.localeCompare(b.value);
  const unknown = found.get(UNKNOWN_FILTER);
  found.delete(UNKNOWN_FILTER);
  return [...found.values()].sort(byLabel).concat(unknown ? [unknown] : []);
}

/**
 * The options each filter offers: every continent present, then only the countries inside the chosen
 * continent, then only the cities inside the chosen continent and country. Unknown is listed last.
 * Selections that no longer fit (a country outside the chosen continent, a stale address) are dropped
 * from `filters`, so the returned selection is always valid.
 */
export function locationFilterOptions(list, filters) {
  const places = list || [];
  const continent = levelOptions(places, 'continent');
  const picked = { continent: '', country: '', city: '' };
  picked.continent = continent.some(option => option.value === filters?.continent) ? filters.continent : '';
  const country = levelOptions(places.filter(place => matchesLocationFilters(place, picked)), 'country');
  picked.country = country.some(option => option.value === filters?.country) ? filters.country : '';
  const inCountry = places.filter(place => matchesLocationFilters(place, picked));
  const city = levelOptions(inCountry, 'city');
  picked.city = city.some(option => option.value === filters?.city) ? filters.city : '';
  return { options: { continent, country, city }, filters: picked };
}

/**
 * A location needs attention when it has no country. The No location entry is not a place to fill in, and an archived
 * location is out of the way (places carry no archive flag today, so this only guards a future one).
 */
export function needsCountry(place) {
  if (!place || place.isFallback || place.id === NO_LOCATION_ID || place.archived_at) return false;
  return !String(place.country ?? '').trim();
}

/** The locations that need a country, those with the most sermons first, then A to Z. */
export function locationsToComplete(places) {
  return (Array.isArray(places) ? places : []).filter(needsCountry).sort((a, b) =>
    (b.sermon_count || 0) - (a.sermon_count || 0) ||
    a.display_name.localeCompare(b.display_name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

function compareDatedDesc(aDate, aPrec, bDate, bPrec) {
  const aValid = Boolean(parseDay(aDate) && aPrec !== 'unknown');
  const bValid = Boolean(parseDay(bDate) && bPrec !== 'unknown');
  if (aValid && bValid) {
    return bDate.localeCompare(aDate) || (PRECISION_RANK[bPrec] || 0) - (PRECISION_RANK[aPrec] || 0);
  }
  if (aValid) return -1;
  if (bValid) return 1;
  return 0;
}

/**
 * Filter and sort locations. The count sorts (Most unique sermons, the default, and Most preachings) are
 * strictly by count, the No location fallback included; the recent and name sorts keep the fallback at the end.
 */
export function filterAndSortLocations(list, { query = '', sort = DEFAULT_LOCATION_SORT, filters } = {}) {
  const shown = (list || []).filter(place => matchesLocationQuery(place, query) && matchesLocationFilters(place, filters));
  const byName = (a, b) => a.display_name.localeCompare(b.display_name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
  const fallbackLast = (a, b) => Number(Boolean(a.isFallback)) - Number(Boolean(b.isFallback));
  return shown.sort((a, b) => {
    if (sort === 'sermons') {
      return (b.sermon_count - a.sermon_count) || (b.event_count - a.event_count) ||
        compareDatedDesc(a.last_preached_on, a.last_date_precision, b.last_preached_on, b.last_date_precision) ||
        fallbackLast(a, b) || byName(a, b);
    }
    if (sort === 'count') {
      return (b.event_count - a.event_count) || (b.sermon_count - a.sermon_count) ||
        compareDatedDesc(a.last_preached_on, a.last_date_precision, b.last_preached_on, b.last_date_precision) ||
        fallbackLast(a, b) || byName(a, b);
    }
    const last = fallbackLast(a, b);
    if (last) return last;
    if (sort === 'name') return byName(a, b);
    return compareDatedDesc(a.last_preached_on, a.last_date_precision, b.last_preached_on, b.last_date_precision) || byName(a, b);
  });
}

/** Sermons and events with archived sermons left out unless includeArchived (the "Include archived" switch). */
export function visibleLibrary(items, events, includeArchived) {
  if (includeArchived) return { items: items || [], events: events || [] };
  const archived = new Set((items || []).filter(item => item.archived_at).map(item => item.id));
  return {
    items: (items || []).filter(item => !item.archived_at),
    events: (events || []).filter(event => !archived.has(event.sermon_id))
  };
}

export function directoryTotals(places, sermons, events) {
  return {
    locations: (places || []).length,
    sermons: (sermons || []).length,
    preachings: (events || []).length
  };
}

/** Sort preaching events newest first, with undated events after dated ones. */
export function sortEventsNewest(events) {
  return [...(events || [])].sort((a, b) =>
    compareDatedDesc(a.preached_on, a.date_precision, b.preached_on, b.date_precision) ||
    (b.created_at || '').localeCompare(a.created_at || '') ||
    String(a.id || '').localeCompare(String(b.id || ''))
  );
}

/**
 * Sermons preached at one location, grouped so repeated occasions of one sermon form one row,
 * ordered by most recent occurrence. For NO_LOCATION_ID ('none'), includes NULL-place events
 * plus sermons that have no preaching event anywhere.
 */
export function sermonsForLocation(locationId, sermons, events) {
  const sermonById = new Map((sermons || []).map(sermon => [sermon.id, sermon]));
  const eventsBySermonAll = new Set((events || []).map(event => event.sermon_id));
  const grouped = new Map();

  for (const event of events || []) {
    const matches = locationId === NO_LOCATION_ID ? event.place_id === null : event.place_id === locationId;
    if (!matches) continue;
    const sermon = sermonById.get(event.sermon_id);
    if (!sermon) continue;
    let entry = grouped.get(sermon.id);
    if (!entry) { entry = { sermon, events: [] }; grouped.set(sermon.id, entry); }
    entry.events.push(event);
  }

  if (locationId === NO_LOCATION_ID) {
    for (const sermon of sermons || []) {
      if (!eventsBySermonAll.has(sermon.id) && !grouped.has(sermon.id)) {
        grouped.set(sermon.id, { sermon, events: [] });
      }
    }
  }

  const rows = [...grouped.values()].map(({ sermon, events: own }) => {
    const sorted = sortEventsNewest(own);
    const firstDated = sorted.find(e => parseDay(e.preached_on) && e.date_precision !== 'unknown') || null;
    return {
      sermon,
      events: sorted,
      countHere: sorted.length,
      lastHere: firstDated ? { date: firstDated.preached_on, precision: firstDated.date_precision } : null,
      // Only a stored, accessible PDF counts. The API reports it as has_pdf; Google Doc, external and pending versions do not.
      hasNotes: sermon.has_pdf === true
    };
  });

  const byTitle = (a, b) => a.sermon.title.localeCompare(b.sermon.title, undefined, { sensitivity: 'base' }) || a.sermon.id.localeCompare(b.sermon.id);
  return rows.sort((a, b) => {
    const dateCmp = compareDatedDesc(a.lastHere?.date, a.lastHere?.precision, b.lastHere?.date, b.lastHere?.precision);
    if (dateCmp !== 0) return dateCmp;
    if (a.countHere > 0 && b.countHere === 0) return -1;
    if (a.countHere === 0 && b.countHere > 0) return 1;
    return (b.sermon.created_at || '').localeCompare(a.sermon.created_at || '') || byTitle(a, b);
  });
}

/**
 * Group a sermon's full cross-location preaching history by location.
 * Current context location (if provided) appears first, then newest activity first, No location last.
 */
export function groupSermonOccasions(events, currentLocId = null) {
  const byPlace = new Map();
  for (const event of events || []) {
    const placeId = event.place_id || NO_LOCATION_ID;
    let group = byPlace.get(placeId);
    if (!group) {
      group = {
        placeId,
        placeName: event.place_id ? (event.place_name || 'Unknown location') : 'No location',
        isFallback: !event.place_id,
        isCurrent: Boolean(currentLocId && placeId === currentLocId),
        events: []
      };
      byPlace.set(placeId, group);
    }
    group.events.push(event);
  }
  const groups = [...byPlace.values()].map(group => {
    const sorted = sortEventsNewest(group.events);
    const latest = sorted.find(e => parseDay(e.preached_on) && e.date_precision !== 'unknown') || null;
    return { ...group, events: sorted, latest };
  });
  return groups.sort((a, b) => {
    if (a.isCurrent && !b.isCurrent) return -1;
    if (!a.isCurrent && b.isCurrent) return 1;
    if (a.isFallback && !b.isFallback) return 1;
    if (!a.isFallback && b.isFallback) return -1;
    return compareDatedDesc(a.latest?.preached_on, a.latest?.date_precision, b.latest?.preached_on, b.latest?.date_precision) ||
      a.placeName.localeCompare(b.placeName, undefined, { sensitivity: 'base' });
  });
}

/** Client-side check for location thumbnail uploads. The server re-verifies bytes and size. */
export function validateThumbnailFile(file) {
  if (!file) return '';
  if (!THUMBNAIL_TYPES.includes(file.type)) return 'Choose a PNG, JPEG or WebP image.';
  if (file.size > MAX_THUMBNAIL_BYTES) return 'Image must be 2 MB or smaller.';
  return '';
}
