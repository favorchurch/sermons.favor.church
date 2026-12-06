// Pure helpers for location-first views: directory listing, sorting, filtering,
// per-location sermon history grouping, cross-location grouping, and thumbnail validation.
import { hash } from './covers.js';
import { parseDay, plural } from './format.js';

export const NO_LOCATION_ID = 'none';
export const LOCATION_VIEWS = ['covers', 'rows', 'table'];
export const LOCATION_SORTS = [
  ['recent', 'Recently preached'],
  ['name', 'Location A–Z'],
  ['count', 'Most preachings']
];

// Six preset cover palettes matching migration 0010 cover 0..5. All meet WCAG AA contrast.
export const COVER_PALETTES = ['linen', 'moss', 'sage', 'clay', 'night', 'paper'];
export const COVER_MOTIFS = ['rings', 'hills', 'waves'];

export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
export const THUMBNAIL_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const PRECISION_RANK = { exact: 3, needs_review: 3, month: 2, year: 1 };
const fold = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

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
 * Filter and sort locations. Most preachings is strictly by count, the No location fallback included;
 * the recent and name sorts keep the fallback at the end.
 */
export function filterAndSortLocations(list, { query = '', sort = 'recent' } = {}) {
  const shown = (list || []).filter(place => matchesLocationQuery(place, query));
  const byName = (a, b) => a.display_name.localeCompare(b.display_name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
  const fallbackLast = (a, b) => Number(Boolean(a.isFallback)) - Number(Boolean(b.isFallback));
  return shown.sort((a, b) => {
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
