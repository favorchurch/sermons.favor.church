// Pure helpers for the floating "latest sermons" panel on the Library page (prototype).
import { visibleLibrary, sortEventsNewest } from './locations-model.js';

const DAY = 86400000;
const pad = n => String(n).padStart(2, '0');
const iso = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

/** Last weekend as its Saturday and Sunday: the most recent Sunday strictly before `today` (YYYY-MM-DD), and the day before it. */
export function lastWeekend(today) {
  const [y, m, d] = today.split('-').map(Number);
  const midnight = Date.UTC(y, m - 1, d);
  const back = new Date(midnight).getUTCDay() || 7;
  const sunday = midnight - back * DAY;
  return { saturday: iso(sunday - DAY), sunday: iso(sunday) };
}

/** The newest `limit` sermons by their latest exact-dated preaching, each once, archived sermons left out. */
export function latestSermons(items, events, limit = 5) {
  const visible = visibleLibrary(items, events, false);
  const byId = new Map(visible.items.map(sermon => [sermon.id, sermon]));
  const seen = new Set();
  const out = [];
  for (const event of sortEventsNewest(visible.events)) {
    if (out.length >= limit) break;
    if (event.date_precision !== 'exact' || !event.preached_on || seen.has(event.sermon_id)) continue;
    const sermon = byId.get(event.sermon_id);
    if (!sermon) continue;
    seen.add(sermon.id);
    out.push({ sermon, event });
  }
  return out;
}

/** The preaching that covers last weekend (exact date on its Saturday or Sunday), or null when nothing is logged for it. */
export function weekendCoverage(events, weekend) {
  return (events || []).find(event => event.date_precision === 'exact' && event.preached_on >= weekend.saturday && event.preached_on <= weekend.sunday) || null;
}

/** "Sun, Dec 6" for a YYYY-MM-DD day. */
export function shortDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "Dec 5–6" (or "Nov 30 – Dec 1" across a month) for the weekend line. */
export function weekendLabel({ saturday, sunday }) {
  const [, sm, sd] = saturday.split('-').map(Number);
  const [y, um, ud] = sunday.split('-').map(Number);
  const month = n => new Date(y, n - 1, 1).toLocaleDateString('en-US', { month: 'short' });
  return sm === um ? `${month(sm)} ${sd}–${ud}` : `${month(sm)} ${sd} – ${month(um)} ${ud}`;
}

/** Today as a local YYYY-MM-DD day. */
export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const dayMs = day => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d); };

/** "today", "yesterday", "3 days ago", "3 weeks ago", "5 months ago" for a past YYYY-MM-DD day. */
export function agoLabel(day, today) {
  const days = Math.max(0, Math.round((dayMs(today) - dayMs(day)) / DAY));
  const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'} ago`;
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return unit(days, 'day');
  if (days < 60) return unit(Math.floor(days / 7), 'week');
  if (days < 730) return unit(Math.floor(days / 30), 'month');
  return unit(Math.floor(days / 365), 'year');
}

/** The newest `limit` sermons preached at one place (null for no location), each once, by exact date. */
export function latestForPlace(items, events, placeId, limit = 3) {
  const here = (events || []).filter(event => (event.place_id || null) === (placeId || null));
  return latestSermons(items, here, limit);
}
