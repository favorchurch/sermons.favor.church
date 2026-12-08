/**
 * Timeline grouping for All Sermons. The default depends on how many preachings the workspace has, so a small
 * archive reads by year and a large one by week. Pure functions, no database.
 */
export const GROUPINGS = ['year', 'month', 'week'] as const;
export type Grouping = typeof GROUPINGS[number];

/** Fewer preachings than this group by year. */
export const MONTH_FROM = 40;
/** More preachings than this group by week. 40 through 200 group by month. */
export const WEEK_ABOVE = 200;

export function defaultGrouping(totalPreachings: number): Grouping {
  return totalPreachings < MONTH_FROM ? 'year' : totalPreachings <= WEEK_ABOVE ? 'month' : 'week';
}

/** ISO 8601 week label ("2026-W03") of a YYYY-MM-DD date. The ISO year can differ from the calendar year near January. */
function isoWeek(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday); // the Thursday of this week decides the ISO year
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * The bucket an entry belongs to: "2026", "2026-03" or "2026-W10". An entry whose date is not known to that
 * precision has no bucket (null): an undated one, a year-only date under month or week grouping, and a
 * month-only date under week grouping.
 */
export function groupKey(grouping: Grouping, preachedOn: string | null, precision: string): string | null {
  if (!preachedOn || !/^\d{4}-\d{2}-\d{2}$/.test(preachedOn) || precision === 'unknown') return null;
  if (grouping === 'year') return preachedOn.slice(0, 4);
  if (precision === 'year') return null;
  if (grouping === 'month') return preachedOn.slice(0, 7);
  return precision === 'month' ? null : isoWeek(preachedOn);
}
