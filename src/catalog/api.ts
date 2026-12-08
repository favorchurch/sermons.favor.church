/**
 * All Sermons (see docs/all-sermons.md): a list with one row per live sermon and a timeline with one entry per
 * preaching. Both read-only, workspace-scoped, and answered in a fixed number of statements however many sermons
 * there are. Mounted under /all-sermons, because /sermons/:sermonId answers 404 to anything that is not a UUID.
 */
import { reply, isUuid } from '../auth/security.ts';
import { Invalid, type Ctx } from '../api/http.ts';
import { MAX_TAGS } from '../tags/names.ts';
import { ACTIVE } from '../tags/store.ts';
import { GROUPINGS, defaultGrouping, groupKey, type Grouping } from './grouping.ts';

/** Most rows one response carries. A response with more says `truncated: true`. */
export const RESULT_CAP = 5000;

/** A sermon the product treats as present: not deleted and not merged away (a merge also sets deleted_at). */
const LIVE = `s.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM sermon_merges m
  WHERE m.workspace_id = s.workspace_id AND m.source_sermon_id = s.id AND m.unmerged_at IS NULL)`;

type Filters = { where: string; args: unknown[] };

function oneOf<T extends string>(c: Ctx, name: string, allowed: readonly T[], fallback: T): T {
  const raw = c.url.searchParams.get(name);
  if (raw === null) return fallback;
  if (!(allowed as readonly string[]).includes(raw)) throw new Invalid(name);
  return raw as T;
}

/** tag_id given any number of times, each a comma list; at most MAX_TAGS distinct. A sermon must have all of them active. */
function tagIds(c: Ctx): string[] {
  const ids = new Set<string>();
  for (const raw of c.url.searchParams.getAll('tag_id')) {
    for (const id of raw.split(',')) {
      if (!isUuid(id)) throw new Invalid('tag_id');
      ids.add(id.toLowerCase());
    }
  }
  if (ids.size > MAX_TAGS) throw new Invalid('tag_id');
  return [...ids];
}

/** Archived handling and the tag filter, as SQL over `s` (sermons) with its arguments, workspace first. */
function filters(c: Ctx, withTags: boolean): Filters {
  const archived = oneOf(c, 'archived', ['exclude', 'include'], 'exclude');
  const ids = withTags ? tagIds(c) : [];
  let where = `s.workspace_id = ? AND ${LIVE}`;
  const args: unknown[] = [c.workspaceId];
  if (archived === 'exclude') where += ' AND s.archived_at IS NULL';
  if (ids.length) {
    where += ` AND s.id IN (SELECT st.sermon_id FROM sermon_tags st WHERE st.workspace_id = ? AND st.status IN (${ACTIVE})
      AND st.tag_id IN (SELECT value FROM json_each(?)) GROUP BY st.sermon_id HAVING COUNT(DISTINCT st.tag_id) = ?)`;
    args.push(c.workspaceId, JSON.stringify(ids), ids.length);
  }
  return { where, args };
}

/** Preachings of live sermons in the archived scope of the request, whatever the tag filter. Drives the default grouping. */
async function totalPreachings(c: Ctx): Promise<number> {
  const { where, args } = filters(c, false);
  const row = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM preaching_events e
    JOIN sermons s ON s.workspace_id = e.workspace_id AND s.id = e.sermon_id
    WHERE e.workspace_id = ? AND ${where}`).bind(c.workspaceId, ...args).first<{ n: number }>();
  return row?.n ?? 0;
}

const SORTS = ['last_preached', 'title', 'scripture', 'times_preached', 'created'] as const;
type Sort = typeof SORTS[number];
const DIRS = ['asc', 'desc'] as const;

/** Text sorts read A to Z by default, the rest newest or most first. Rows without a value always come last. */
const ORDER: Record<Sort, (dir: string) => string> = {
  title: dir => `s.title COLLATE NOCASE ${dir}, s.id`,
  scripture: dir => `scripture IS NULL, scripture COLLATE NOCASE ${dir}, s.title COLLATE NOCASE, s.id`,
  times_preached: dir => `times_preached ${dir}, s.title COLLATE NOCASE, s.id`,
  last_preached: dir => `last_preached_on IS NULL, last_preached_on ${dir}, s.title COLLATE NOCASE, s.id`,
  created: dir => `s.created_at ${dir}, s.id`
};

type ListRow = {
  id: string; title: string; series_name: string | null; created_at: string; archived_at: string | null;
  refs_json: string; locations_json: string; tags_json: string; times_preached: number;
  last_preached_on: string | null; last_date_precision: string | null;
};

/** GET /all-sermons: sort, dir, archived, tag_id. One row per live sermon. */
export async function listAllSermons(c: Ctx): Promise<Response> {
  const sort = oneOf(c, 'sort', SORTS, 'last_preached');
  const dir = oneOf(c, 'dir', DIRS, sort === 'title' || sort === 'scripture' ? 'asc' : 'desc');
  const { where, args } = filters(c, true);
  const [total, rows] = await Promise.all([
    totalPreachings(c),
    c.env.DB.prepare(`WITH ranked AS (
        SELECT e.sermon_id, e.preached_on, e.date_precision,
          ROW_NUMBER() OVER (PARTITION BY e.sermon_id ORDER BY e.preached_on IS NULL, e.preached_on DESC, e.created_at DESC, e.id DESC) AS rn,
          COUNT(*) OVER (PARTITION BY e.sermon_id) AS n
        FROM preaching_events e WHERE e.workspace_id = ?)
      SELECT s.id, s.title, s.series_name, s.created_at, s.archived_at,
        (SELECT json_group_array(reference_text) FROM (SELECT r.reference_text FROM sermon_scripture_refs r
          WHERE r.workspace_id = s.workspace_id AND r.sermon_id = s.id ORDER BY r.position)) AS refs_json,
        (SELECT r.reference_text FROM sermon_scripture_refs r
          WHERE r.workspace_id = s.workspace_id AND r.sermon_id = s.id ORDER BY r.position LIMIT 1) AS scripture,
        COALESCE(k.n, 0) AS times_preached,
        k.preached_on AS last_preached_on,
        CASE WHEN k.preached_on IS NULL THEN NULL ELSE k.date_precision END AS last_date_precision,
        (SELECT COALESCE(json_group_array(json_object('place_id', id, 'name', name)), '[]') FROM (
          SELECT p.id AS id, p.display_name AS name FROM preaching_events e
          JOIN places p ON p.workspace_id = e.workspace_id AND p.id = e.place_id
          WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id
          GROUP BY p.id ORDER BY p.display_name COLLATE NOCASE, p.id)) AS locations_json,
        (SELECT COALESCE(json_group_array(json_object('id', id, 'name', name, 'status', status)), '[]') FROM (
          SELECT t.id AS id, t.name AS name, st.status AS status FROM sermon_tags st
          JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
          WHERE st.workspace_id = s.workspace_id AND st.sermon_id = s.id AND st.status IN (${ACTIVE})
          ORDER BY st.position, st.rowid)) AS tags_json
      FROM sermons s LEFT JOIN ranked k ON k.sermon_id = s.id AND k.rn = 1
      WHERE ${where}
      ORDER BY ${ORDER[sort](dir)} LIMIT ?`).bind(c.workspaceId, ...args, RESULT_CAP + 1).all<ListRow & { scripture: string | null }>()
  ]);
  const found = rows.results || [];
  const sermons = found.slice(0, RESULT_CAP).map(r => ({
    id: r.id, title: r.title, series_name: r.series_name,
    scripture_references: JSON.parse(r.refs_json ?? '[]') as string[],
    times_preached: r.times_preached,
    last_preached_on: r.last_preached_on, last_date_precision: r.last_date_precision,
    locations: JSON.parse(r.locations_json) as { place_id: string; name: string }[],
    tags: JSON.parse(r.tags_json) as { id: string; name: string; status: string }[],
    archived: r.archived_at !== null, archived_at: r.archived_at, created_at: r.created_at
  }));
  return reply(200, {
    sermons, sort, dir, total_preachings: total, default_grouping: defaultGrouping(total),
    limit: RESULT_CAP, truncated: found.length > RESULT_CAP
  });
}

type TimelineRow = {
  id: string; sermon_id: string; title: string; sermon_archived: number; place_id: string | null; place_name: string | null;
  version_id: string | null; version_label: string | null; preached_on: string | null; date_precision: string;
  raw_date: string | null; occasion: string | null; number: number; times_preached: number;
};

/** GET /all-sermons/timeline: dir, archived, tag_id, grouping. One entry per preaching of a live sermon. */
export async function allSermonsTimeline(c: Ctx): Promise<Response> {
  oneOf(c, 'sort', ['preached_on'], 'preached_on');
  const dir = oneOf(c, 'dir', DIRS, 'desc');
  const requested = oneOf<Grouping | 'default'>(c, 'grouping', [...GROUPINGS, 'default'], 'default');
  const { where, args } = filters(c, true);
  const [total, rows] = await Promise.all([
    totalPreachings(c),
    c.env.DB.prepare(`WITH numbered AS (
        SELECT e.id, e.sermon_id, e.place_id, e.version_id, e.preached_on, e.date_precision, e.raw_date, e.occasion,
          ROW_NUMBER() OVER (PARTITION BY e.sermon_id ORDER BY e.preached_on IS NULL, e.preached_on, e.created_at, e.id) AS number,
          COUNT(*) OVER (PARTITION BY e.sermon_id) AS times_preached
        FROM preaching_events e WHERE e.workspace_id = ?)
      SELECT n.id, n.sermon_id, s.title, s.archived_at IS NOT NULL AS sermon_archived, n.place_id, p.display_name AS place_name,
        n.version_id, v.label AS version_label, n.preached_on, n.date_precision, n.raw_date, n.occasion, n.number, n.times_preached
      FROM numbered n JOIN sermons s ON s.id = n.sermon_id
      LEFT JOIN places p ON p.workspace_id = s.workspace_id AND p.id = n.place_id
      LEFT JOIN sermon_versions v ON v.workspace_id = s.workspace_id AND v.id = n.version_id
      WHERE ${where}
      ORDER BY n.preached_on IS NULL, n.preached_on ${dir}, s.title COLLATE NOCASE, n.number ${dir}, n.id LIMIT ?`)
      .bind(c.workspaceId, ...args, RESULT_CAP + 1).all<TimelineRow>()
  ]);
  const fallback = defaultGrouping(total);
  const grouping = requested === 'default' ? fallback : requested;
  const found = rows.results || [];
  const entries = found.slice(0, RESULT_CAP).map(r => ({
    event_id: r.id, sermon_id: r.sermon_id, title: r.title, sermon_archived: Boolean(r.sermon_archived),
    preached_on: r.preached_on, date_precision: r.date_precision, raw_date: r.raw_date, occasion: r.occasion,
    place_id: r.place_id, place_name: r.place_name, version_id: r.version_id, version_label: r.version_label,
    number: r.number, times_preached: r.times_preached,
    group: groupKey(grouping, r.preached_on, r.date_precision)
  }));
  return reply(200, {
    entries, dir, grouping, default_grouping: fallback, total_preachings: total, limit: RESULT_CAP, truncated: found.length > RESULT_CAP
  });
}
