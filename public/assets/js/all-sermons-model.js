// Pure helpers for the All Sermons page (docs/all-sermons.md): sort choices, the saved view choices, grouping labels and
// the text the list and timeline show. The server owns the data and the default grouping; nothing here recomputes them.
import { MONTHS, formatWhenShort, plural } from './format.js';
import { foldText } from './text.js';

export const LIST_SORTS = [
  ['last_preached', 'Last preached'], ['title', 'Title'], ['scripture', 'Scripture'], ['times_preached', 'Times preached'], ['created', 'Date added']
];
/** The direction a sort starts in, the same defaults the endpoint applies. */
export const SORT_DEFAULT_DIR = { last_preached: 'desc', title: 'asc', scripture: 'asc', times_preached: 'desc', created: 'desc' };
export const DEFAULT_SORT = { sort: 'last_preached', dir: 'desc' };
export const SORT_CHOICES = LIST_SORTS.flatMap(([sort]) => ['asc', 'desc'].map(dir => `${sort}:${dir}`));
export const GROUPINGS = [['year', 'Year'], ['month', 'Month'], ['week', 'Week']];
export const VIEW_CHOICES = ['list', 'timeline'];
/** A saved grouping of 'default' means "follow the workspace's size", the same word the endpoint takes. */
export const GROUPING_CHOICES = ['default', ...GROUPINGS.map(([key]) => key)];
/** Most tags one filter can combine: the endpoint refuses more than 20 distinct terms. */
export const MAX_TAG_FILTERS = 20;

/** A saved sort choice ("title:asc") as { sort, dir }, or the default when it is missing or not one of the allowed. */
export function parseSortChoice(value) {
  if (!SORT_CHOICES.includes(value)) return { ...DEFAULT_SORT };
  const [sort, dir] = value.split(':');
  return { sort, dir };
}
export const sortChoice = ({ sort, dir }) => `${sort}:${dir}`;

/** What happens to the sort when a column or the Sort control picks `key`: the same key flips, a new one starts in its own direction. */
export function nextSort(current, key) {
  if (current.sort === key) return { sort: key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { sort: key, dir: SORT_DEFAULT_DIR[key] };
}

/** The key two spellings of one tag share: the server matches names ignoring case and extra spaces. */
// Each character lowercased on its own, as the server does (src/tags/names.ts), so a final sigma keys the same on both sides.
export const tagKey = name => [...String(name ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()].map(ch => ch.toLowerCase()).join('');
export const hasTag = (tags, tag) => tags.some(entry => tagKey(entry.name) === tagKey(tag.name));
/** A focus key for a tag's chip that is safe inside a quoted attribute selector. */
export const tagFocusKey = tag => 'active-tag-' + encodeURIComponent(tagKey(tag.name));

/**
 * The tags a filter names, as the repeated tag_id query parameter for a chip that came from a row (it has an id) and the
 * repeated tag parameter for one that came from an address (a name only).
 */
function addTags(params, tags) {
  for (const tag of tags) { if (tag.id) params.append('tag_id', tag.id); else params.append('tag', tag.name); }
}

export function listQuery({ sort, dir, archived, tags }) {
  const params = new URLSearchParams({ sort, dir, archived: archived ? 'include' : 'exclude' });
  addTags(params, tags);
  return params.toString();
}

export function timelineQuery({ grouping, archived, tags }) {
  const params = new URLSearchParams({ dir: 'desc', grouping: grouping || 'default', archived: archived ? 'include' : 'exclude' });
  addTags(params, tags);
  return params.toString();
}

/** A group key from the endpoint (2025, 2025-06, 2025-W23) as a heading. */
export function groupLabel(group, grouping) {
  if (typeof group !== 'string') return null;
  if (grouping === 'month') {
    const [year, month] = group.split('-');
    return MONTHS[Number(month) - 1] ? `${MONTHS[Number(month) - 1]} ${year}` : group;
  }
  if (grouping === 'week') {
    const [year, week] = group.split('-W');
    return week ? `Week ${Number(week)}, ${year}` : group;
  }
  return group;
}

/** The heading of an entry the endpoint could not place in a group: its date is not known that finely. */
function ungroupedLabel(entry) {
  if (!entry.preached_on || entry.date_precision === 'unknown') return 'Date unknown';
  return entry.date_precision === 'year' ? 'Dated to the year only' : 'Dated to the month only';
}

/**
 * The timeline as sections, in the order the endpoint sent the entries: a new section starts whenever the group changes,
 * so entries that could not be grouped stay where their date puts them instead of being pulled together.
 */
export function timelineSections(entries, grouping) {
  const sections = [];
  for (const entry of entries) {
    const key = entry.group ?? `ungrouped:${entry.preached_on && entry.date_precision !== 'unknown' ? entry.date_precision : 'unknown'}`;
    const last = sections[sections.length - 1];
    if (last && last.key === key) { last.entries.push(entry); continue; }
    sections.push({ key, label: groupLabel(entry.group, grouping) ?? ungroupedLabel(entry), entries: [entry] });
  }
  return sections;
}

// The quick filter: every word the person typed must appear, case and accents aside, in the fields a row or entry shows.
const termsOf = query => foldText(query).split(' ').filter(Boolean);
const matchesTerms = (terms, parts) => {
  const text = foldText(parts.flat().filter(Boolean).join(' \n '));
  return terms.every(term => text.includes(term));
};

/** The list rows whose title, Scripture, locations or tags contain every word of the query (all rows for a blank query). */
export function filterRows(rows, query) {
  const terms = termsOf(query);
  if (!terms.length) return rows;
  return rows.filter(row => matchesTerms(terms, [row.title, row.scripture_references, row.locations?.map(place => place.name), tagLabels(row.tags)]));
}

/** The timeline entries whose title, Scripture, place, occasion, version or tags contain every word of the query. */
export function filterEntries(entries, query, scriptureOf = () => '') {
  const terms = termsOf(query);
  if (!terms.length) return entries;
  return entries.filter(entry => matchesTerms(terms, [entry.title, scriptureOf(entry.sermon_id), entry.place_name, entry.occasion, entry.version_label, tagLabels(entry.tags)]));
}
const tagLabels = tags => (Array.isArray(tags) ? tags.map(tag => tag.name) : []);

/** "Showing 3 of 12 sermons matching “grace”": what the quick filter leaves of what the page loaded. */
export const filterSummary = (shown, total, query, view) => `Showing ${shown} of ${plural(total, view === 'list' ? 'sermon' : 'preaching')} matching “${query}”`;

/** A sermon with preachings but no usable date says so; "No preachings yet" is only for one that has none. */
export const lastPreachedText = row => (row.last_preached_on
  ? formatWhenShort(row.last_preached_on, row.last_date_precision)
  : (row.times_preached > 0 ? 'Date unknown' : 'No preachings yet'));
export const timesPreachedText = row => `${row.times_preached}\u00d7`;
export const preachedAgainText = entry => {
  const n = entry.preaching_number;
  if (!entry.repreach || !Number.isInteger(n) || n < 1) return null;
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${n}${suffix} time preached`;
};

/** "prayer" or "prayer and trust" or "prayer, trust and hope": the tags a filter names. */
export function tagNames(tags) {
  const names = tags.map(tag => tag.name);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function listSummary(data, tags) {
  const count = plural(data.total_sermons, 'sermon');
  if (tags.length) return `${count} with ${tags.length === 1 ? 'the tag' : 'all of the tags'} ${tagNames(tags)}`;
  return `${count} · ${plural(data.total_preachings, 'preaching')}`;
}

export function timelineSummary(data, tags) {
  const count = plural(data.entries.length, 'preaching');
  return tags.length ? `${count} of sermons with ${tags.length === 1 ? 'the tag' : 'all of the tags'} ${tagNames(tags)}, newest first` : `${count}, newest first`;
}

/** The timeline's one-line note. It names the grouping only: no counts, so it never disagrees with a filtered list. */
export function groupingNote(data) {
  const label = GROUPINGS.find(([key]) => key === data.grouping)?.[1].toLowerCase() ?? data.grouping;
  return `Grouped by ${label}.`;
}
