// Pure matching, ranking, and row-formatting helpers for the shared sermon picker.
import { formatWhenShort, plural } from './format.js';
import { foldText } from './text.js';

/** Normalize a title or search query: folded accents, lowercase, apostrophes stripped, punctuation to spaces. */
export function normalizeTitle(value) {
  return foldText(value)
    .replace(/['\u2018\u2019]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Optimal string alignment (Damerau-Levenshtein) distance with unit transposition cost. */
export function editDistance(a, b) {
  const s = String(a ?? '');
  const t = String(b ?? '');
  const n = s.length;
  const m = t.length;
  if (!n) return m;
  if (!m) return n;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[n][m];
}

/** True when two titles are equal after normalization or differ only by a small typo (never matching different numbers). */
export function isNearExactMatch(typedTitle, sermonTitle) {
  const a = normalizeTitle(typedTitle);
  const b = normalizeTitle(sermonTitle);
  if (!a || !b) return false;
  const digitsA = a.replace(/\D+/g, ' ').trim();
  const digitsB = b.replace(/\D+/g, ' ').trim();
  if ((digitsA || digitsB) && digitsA !== digitsB) return false;
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  if (minLen < 4) return false;
  const dist = editDistance(a, b);
  if (maxLen <= 7) return dist <= 1;
  return dist <= 2 && dist / maxLen <= 0.2;
}

/** Sort sermons by most recently preached first, then recently created, then title A-Z. */
export function compareRecent(a, b) {
  const aDate = a.last?.date || '';
  const bDate = b.last?.date || '';
  if (aDate && bDate) {
    if (aDate !== bDate) return bDate.localeCompare(aDate);
  } else if (aDate || bDate) {
    return aDate ? -1 : 1;
  }
  const byAdded = (b.created_at || '').localeCompare(a.created_at || '');
  if (byAdded) return byAdded;
  return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }) ||
    String(a.id || '').localeCompare(String(b.id || ''));
}

/** Resolve a location ID to its display name, or 'No location' when null. */
export function placeNameFor(placeId, places = []) {
  if (!placeId) return 'No location';
  if (places instanceof Map) return places.get(placeId) || 'Unknown location';
  const found = places.find(p => p.id === placeId);
  return found ? found.display_name : 'Unknown location';
}

/** Group sermon IDs by normalized title once, so sermonRowMeta need not rescan every sermon for each row. */
export function buildTitleGroups(sermons = []) {
  const groups = new Map();
  for (const s of sermons || []) {
    const norm = normalizeTitle(s?.title);
    if (!norm) continue;
    if (!groups.has(norm)) groups.set(norm, []);
    groups.get(norm).push(String(s.id ?? ''));
  }
  return groups;
}

/** Build display metadata for one sermon picker row, distinguishing same-titled sermons. */
export function sermonRowMeta(sermon, places = [], allSermons = []) {
  const norm = normalizeTitle(sermon.title);
  const group = !norm ? [] : allSermons instanceof Map ? (allSermons.get(norm) || []) : buildTitleGroups(allSermons).get(norm) || [];
  const sameTitle = group.length > 1;
  const count = sermon.preachCount ?? sermon.preaching_events?.length ?? 0;
  const countText = plural(count, 'preaching');
  let lastPreached;
  if (sermon.last?.date) {
    const when = formatWhenShort(sermon.last.date, sermon.last.precision);
    const where = placeNameFor(sermon.last.place_id ?? null, places);
    lastPreached = `Last preached ${when} at ${where}`;
  } else if (count > 0) {
    lastPreached = 'Last preached date unknown';
  } else {
    lastPreached = 'Not preached yet';
  }
  return {
    title: sermon.title || '',
    lastPreached,
    countText,
    sameTitle,
    distinguisher: sameTitle ? sameTitleDetail(sermon, group) : '',
    archived: Boolean(sermon.archived_at)
  };
}

const cleanRef = id => String(id ?? '').replace(/[^0-9a-z]/gi, '');

/** Shortest ID suffix length (at least 6) that tells every ID in the group apart, falling back to the whole ID. */
function refLength(groupIds) {
  const refs = groupIds.map(cleanRef);
  const longest = Math.max(...refs.map(ref => ref.length));
  for (let n = 6; n < longest; n++) {
    if (new Set(refs.map(ref => ref.slice(-n))).size === new Set(refs).size) return n;
  }
  return longest;
}

/**
 * Detail line for a sermon whose title is shared: Scripture (or series), when it was added, and a short reference.
 * The reference is the tail of the sermon ID, extended until it is unique among the same-titled sermons, so two rows
 * never read the same even when their Scripture, series, dates and preachings match or are all missing.
 */
function sameTitleDetail(sermon, groupIds) {
  const parts = [sermon.scripture_references?.join('; ') || sermon.series_name || 'No Scripture'];
  const added = String(sermon.created_at || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(added)) parts.push(`Added ${formatWhenShort(added, 'exact')}`);
  const ref = cleanRef(sermon.id).slice(-refLength(groupIds));
  if (ref) parts.push(`Ref\u00a0${ref}`);
  return parts.join(' · ');
}

function matchRank(sermon, query, rawTokens, tokens) {
  const titleNorm = normalizeTitle(sermon.title);
  if (titleNorm === query) return { tier: 5, dist: 0 };
  if (titleNorm.startsWith(query)) return { tier: 4, dist: 0 };
  if (tokens.length && tokens.every(t => titleNorm.includes(t))) {
    return { tier: 3, dist: Math.max(0, titleNorm.indexOf(tokens[0])) };
  }
  if (isNearExactMatch(query, sermon.title)) {
    return { tier: 2, dist: editDistance(query, titleNorm) };
  }
  const titleWords = titleNorm.split(' ').filter(Boolean);
  if (tokens.length && tokens.every(t => titleNorm.includes(t) || (t.length >= 4 && titleWords.some(w => editDistance(t, w) <= 1)))) {
    return { tier: 2, dist: editDistance(query, titleNorm) };
  }
  const metaFolded = foldText([sermon.title, sermon.series_name, ...(sermon.scripture_references || []), ...(sermon.tags || [])].join(' '));
  if (rawTokens.length && rawTokens.every(t => metaFolded.includes(t))) {
    return { tier: 1, dist: 0 };
  }
  return null;
}

/** Rank sermons by closest match to `query`, breaking ties by most recently preached. */
export function rankSermons(sermons, query = '', { excludeIds = null, includeArchived = true } = {}) {
  const excluded = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
  const eligible = (sermons || []).filter(s => !excluded.has(s.id) && (includeArchived || !s.archived_at));
  const q = normalizeTitle(query);
  if (!q) return [...eligible].sort(compareRecent);
  const rawTokens = foldText(query).split(/\s+/).filter(Boolean);
  const tokens = q.split(' ').filter(Boolean);
  const scored = [];
  for (const sermon of eligible) {
    const rank = matchRank(sermon, q, rawTokens, tokens);
    if (rank) scored.push({ sermon, ...rank });
  }
  scored.sort((a, b) => (b.tier - a.tier) || (a.dist - b.dist) || compareRecent(a.sermon, b.sermon));
  return scored.map(entry => entry.sermon);
}
