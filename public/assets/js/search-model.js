// Pure helpers for search results: highlight ranges, scope filtering, location grouping, and plain-language reasons.
import { NO_LOCATION_ID, sortEventsNewest } from './locations-model.js';

/**
 * Split `text` into plain and marked pieces. `highlights` are `{start, end}` offsets (UTF-16 code
 * units, so plain string indexes) inside `text`. Bad, empty or overlapping ranges are dropped or
 * merged, so a malformed response can never throw or repeat text.
 */
export function highlightParts(text, highlights) {
  const value = typeof text === 'string' ? text : '';
  const ranges = (Array.isArray(highlights) ? highlights : [])
    .filter(r => r && Number.isInteger(r.start) && Number.isInteger(r.end) && r.start >= 0 && r.end > r.start && r.start < value.length)
    .map(r => ({ start: r.start, end: Math.min(r.end, value.length) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  const parts = [];
  let at = 0;
  for (const { start, end } of merged) {
    if (start > at) parts.push({ text: value.slice(at, start), mark: false });
    parts.push({ text: value.slice(start, end), mark: true });
    at = end;
  }
  if (at < value.length) parts.push({ text: value.slice(at), mark: false });
  return parts;
}

/**
 * Which requests a scope needs. Everything asks for the quick pass (sermons and locations as soon as they are found) and the
 * deep pass (notes) together. Places, Sermons and Note text each need only one request, GET /search with that scope.
 */
export const stagesFor = scope => ({ quick: scope === 'everything', deep: true });

/** The line shown while the deep request of each scope is out. */
export const DEEP_PENDING = {
  places: 'Searching locations…', sermons: 'Searching sermons…', note_text: 'Searching notes…', everything: 'Searching notes…'
};
/** What a scope found nothing in, for the no-match line. */
export const NO_MATCH = {
  places: 'No matching locations.',
  sermons: 'No matching sermons.',
  note_text: 'No matching indexed notes. Notes only appear once an Owner has allowed them to be searched.',
  everything: 'No matching locations, sermons, or indexed notes.'
};

const ready = stage => stage?.phase === 'ready';
const waiting = stage => !stage || stage.phase === 'loading';
const items = (stage, key) => (ready(stage) && Array.isArray(stage.data?.[key]) ? stage.data[key] : []);

export const MATCH_FIELDS = { title: 'title', series: 'series', scripture: 'Scripture', tags: 'tags', passage: 'passage' };

/** "Matched in title and tags": the fields a quick result matched on, in plain words. */
export function matchedOn(fields) {
  const names = (Array.isArray(fields) ? fields : []).map(field => MATCH_FIELDS[field]).filter(Boolean);
  if (!names.length) return '';
  return 'Matched in ' + (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]);
}

/**
 * Group a sermon's occasions by location (newest date first inside each location).
 * Returns [{ placeId, placeName, occasions }].
 */
export function groupOccasionsByPlace(occasions) {
  const byPlace = new Map();
  for (const occ of Array.isArray(occasions) ? occasions : []) {
    const placeId = occ.place_id || NO_LOCATION_ID;
    let group = byPlace.get(placeId);
    if (!group) {
      group = { placeId, placeName: occ.place_id ? (occ.place_name || 'Unknown location') : 'No location', occasions: [] };
      byPlace.set(placeId, group);
    }
    group.occasions.push(occ);
  }
  return [...byPlace.values()].map(group => ({
    ...group,
    occasions: sortEventsNewest(group.occasions)
  }));
}

/**
 * One entry per sermon in a location group: its metadata hit (or null) and every notes hit, so a sermon that matched
 * both ways is one card and the group counts sermons, not cards. Metadata matches come first, then notes-only sermons.
 */
function resultsFor({ sermons, notes }) {
  const bySermon = new Map();
  const entry = hit => {
    let found = bySermon.get(hit.sermon_id);
    if (!found) bySermon.set(hit.sermon_id, found = { sermonId: hit.sermon_id, title: hit.sermon_title, sermon: null, notes: [] });
    return found;
  };
  for (const hit of sermons) entry(hit).sermon = hit;
  for (const hit of notes) entry(hit).notes.push(hit);
  return [...bySermon.values()];
}

/**
 * Organize search matches into location groups while preserving the passage-metadata vs found-in-notes
 * distinction. Every sermon appears under each location where it was preached (or under No location
 * when it has no dated/placed occasion), and direct location matches appear even with no sermon hits.
 */
export function groupSearchByLocation({ locations = [], sermons = [], notes = [] }) {
  const groups = new Map();
  const ensure = (placeId, meta = {}) => {
    const id = placeId || NO_LOCATION_ID;
    let group = groups.get(id);
    if (!group) {
      group = {
        placeId: id,
        placeName: id === NO_LOCATION_ID ? 'No location' : (meta.display_name || meta.place_name || 'Unknown location'),
        city: meta.city ?? null,
        country: meta.country ?? null,
        matchedLocation: Boolean(meta.matchedLocation),
        matchedOn: meta.matched_on ?? null,
        matchedAlias: meta.matched_alias ?? null,
        eventCount: meta.event_count ?? null,
        sermonCount: meta.sermon_count ?? null,
        sermons: [],
        notes: [],
        _sermonIds: new Set(),
        _noteKeys: new Set()
      };
      groups.set(id, group);
    } else if (meta.matchedLocation) {
      group.matchedLocation = true;
      group.placeName = meta.display_name || group.placeName;
      group.city = meta.city ?? group.city;
      group.country = meta.country ?? group.country;
      group.matchedOn = meta.matched_on ?? group.matchedOn;
      group.matchedAlias = meta.matched_alias ?? group.matchedAlias;
      group.eventCount = meta.event_count ?? group.eventCount;
      group.sermonCount = meta.sermon_count ?? group.sermonCount;
    }
    return group;
  };

  for (const loc of locations) {
    ensure(loc.place_id, { ...loc, matchedLocation: true });
  }

  const placeIdsFor = occasions => {
    const list = Array.isArray(occasions) ? occasions : [];
    if (!list.length) return [[NO_LOCATION_ID, 'No location']];
    const seen = new Map();
    for (const occ of list) {
      const id = occ.place_id || NO_LOCATION_ID;
      if (!seen.has(id)) seen.set(id, occ.place_id ? (occ.place_name || 'Unknown location') : 'No location');
    }
    return [...seen.entries()];
  };

  for (const hit of sermons) {
    for (const [placeId, placeName] of placeIdsFor(hit.occasions)) {
      const group = ensure(placeId, { place_name: placeName });
      if (!group._sermonIds.has(hit.sermon_id)) {
        group._sermonIds.add(hit.sermon_id);
        group.sermons.push(hit);
      }
    }
  }

  for (const hit of notes) {
    const noteKey = `${hit.sermon_id}:${hit.version_id}`;
    for (const [placeId, placeName] of placeIdsFor(hit.occasions)) {
      const group = ensure(placeId, { place_name: placeName });
      if (!group._noteKeys.has(noteKey)) {
        group._noteKeys.add(noteKey);
        group.notes.push(hit);
      }
    }
  }

  return [...groups.values()]
    .map(({ _sermonIds, _noteKeys, ...group }) => ({ ...group, results: resultsFor(group) }))
    .sort((a, b) => {
      if (a.placeId === NO_LOCATION_ID && b.placeId !== NO_LOCATION_ID) return 1;
      if (a.placeId !== NO_LOCATION_ID && b.placeId === NO_LOCATION_ID) return -1;
      if (a.matchedLocation !== b.matchedLocation) return a.matchedLocation ? -1 : 1;
      const aTotal = a.results.length;
      const bTotal = b.results.length;
      if (aTotal !== bTotal) return bTotal - aTotal;
      return a.placeName.localeCompare(b.placeName, undefined, { sensitivity: 'base' });
    });
}

/**
 * What the page shows for a scope, given each stage's state ({phase, data?, error?} or null when it was
 * not asked for). A stage that is loading or failed contributes nothing but never hides the other one.
 * Everything reads sermons and locations from the quick stage and notes from the deep one. Every other scope
 * reads its one part from the deep stage, which is the scope's own GET /search answer.
 */
export function shapeSearch({ scope, quick, deep, q = '' }) {
  const everything = scope === 'everything';
  const listing = everything ? quick : deep;
  const showSermons = everything || scope === 'sermons';
  const showNotes = everything || scope === 'note_text';
  const showPlaces = everything || scope === 'places';
  const query = (ready(listing) ? listing : ready(deep) ? deep : null)?.data?.query;
  const reference = query?.kind === 'reference';
  const sermons = showSermons ? items(listing, 'sermonMatches') : [];
  const notes = showNotes ? items(deep, 'notesMatches') : [];
  const rawLocations = !showPlaces ? [] : everything
    ? (ready(quick) ? items(quick, 'locations') : ready(deep) ? items(deep, 'locations') : [])
    : items(deep, 'locations');
  const locationGroups = groupSearchByLocation({ locations: rawLocations, sermons, notes });
  const usesQuick = stagesFor(scope).quick;
  const pending = (usesQuick && waiting(quick)) || waiting(deep);
  const label = reference ? `Bible reference ${query.label}` : `“${q}”`;
  const total = sermons.length + notes.length + (sermons.length === 0 && notes.length === 0 ? rawLocations.length : 0);
  const summary = `${countPhrase(sermons, notes, locationGroups)}${pending ? ' so far' : ''} for ${label}`;
  return { reference, usesQuick, showSermons, showNotes, showPlaces, sermons, notes, locations: rawLocations, locationGroups, pending, label, total, summary };
}

/**
 * The count line, worded to match the cards: one sermon listed under several locations is still one
 * sermon ("1 sermon in 3 locations"). Groups that only matched by location name are counted after.
 */
function countPhrase(sermons, notes, groups) {
  if (!groups.length) return '0 results';
  const sermonCount = new Set([...sermons, ...notes].map(hit => hit.sermon_id)).size;
  // "No location" is where a sermon has no place, not a location: it is counted on its own.
  const named = groups.filter(g => g.placeId !== NO_LOCATION_ID);
  const unplaced = groups.find(g => g.placeId === NO_LOCATION_ID);
  const unplacedSermons = new Set((unplaced?.results || []).map(result => result.sermonId)).size;
  const withHits = named.filter(g => g.results.length > 0).length;
  // The "in N locations" part counts the sermons that are in a location; the unplaced ones are added after it.
  const placedSermons = new Set(named.flatMap(g => g.results.map(result => result.sermonId))).size;
  const locationOnly = named.length - withHits;
  const places = (n, what = 'location') => `${n} ${n === 1 ? what : what + 's'}`;
  if (sermonCount === 0) return places(named.length, 'matching location');
  const sermonsPhrase = n => `${n} ${n === 1 ? 'sermon' : 'sermons'}`;
  let head = withHits > 0 ? `${sermonsPhrase(placedSermons)} in ${places(withHits)}` : `${sermonsPhrase(sermonCount)} with no location`;
  if (withHits > 0 && unplacedSermons > 0) head += ` and ${unplacedSermons} with no location`;
  return locationOnly ? `${head}, plus ${places(locationOnly, 'matching location')}` : head;
}

export const NOTE_REASONS = {
  pending: 'Waiting for an Owner to consent before this version can be searched.',
  revoked: 'Access was revoked, so its text has been removed from search.',
  unindexed: 'No searchable text yet. The text has not been indexed.'
};
export const noteReason = reason => NOTE_REASONS[reason] || 'This version cannot be searched.';

export const VERSION_STATUS = {
  matched: ['Found in notes', 'good'],
  not_in_notes: ['Not in notes', 'neutral'],
  not_searchable: ['Not searchable', 'warn']
};

/** True when a stage hit the server's cap, so there may be more than is shown. */
export function truncated(stage, key) {
  const limit = Number.isInteger(stage?.data?.limit) ? stage.data.limit : Infinity;
  return items(stage, key).length >= limit;
}
