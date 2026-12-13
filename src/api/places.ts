/** Places, case-insensitive aliases, and merges with an impact preview and durable history. */
import { reply, isUuid } from '../auth/security.ts';
import { deleteThumbnailObject } from './place-thumbnails.ts';

/** Highest preset cover theme index (0 to 5 inclusive). Matches the CHECK in migration 0010. */
const MAX_COVER = 5;
import {
  Conflict, Invalid, auditStatement, boolParam, changes, intParam, line, notFound, optionalLine, readBody, uuidParam, type Ctx
} from './http.ts';

type PlaceRow = {
  id: string; display_name: string; city: string | null; country: string | null; cover: number | null;
  created_at: string; updated_at: string | null; thumbnail_content_type: string | null; thumbnail_version: number;
  thumbnail_key: string | null; alias_json: string; total_event_count: number;
  event_count: number; sermon_count: number; first_json: string | null; last_json: string | null;
};

/** Sermons that count toward a place: never deleted ones, and archived ones only with include_archived=true. */
const countedSermon = (includeArchived: boolean) => `s.deleted_at IS NULL${includeArchived ? '' : ' AND s.archived_at IS NULL'}`;
/** Events that count toward a place: those of counted sermons. */
const liveEvents = (includeArchived: boolean) =>
  `FROM preaching_events e JOIN sermons s ON s.workspace_id = e.workspace_id AND s.id = e.sermon_id AND ${countedSermon(includeArchived)}`;
/** Only dates that were actually recorded: unknown and needs_review never become first or last. */
const DATED = `e.preached_on IS NOT NULL AND e.date_precision IN ('exact', 'month', 'year')`;
const PRECISION_RANK = `CASE e.date_precision WHEN 'exact' THEN 0 WHEN 'month' THEN 1 ELSE 2 END`;
/** The earliest or latest qualifying date among the events picked by `scope`, as JSON {date, precision} or NULL. */
const dateEdge = (scope: string, direction: 'ASC' | 'DESC', includeArchived: boolean) => `(SELECT json_object('date', x.preached_on, 'precision', x.date_precision) FROM (
      SELECT e.preached_on, e.date_precision ${liveEvents(includeArchived)}
      WHERE ${scope} AND ${DATED}
      ORDER BY e.preached_on ${direction}, ${PRECISION_RANK}, e.id LIMIT 1) x)`;
const IN_PLACE = 'e.workspace_id = p.workspace_id AND e.place_id = p.id';
const NO_PLACE = 'e.workspace_id = ?1 AND e.place_id IS NULL';

const placeSelect = (includeArchived: boolean) => `SELECT p.id, p.display_name, p.city, p.country, p.cover, p.created_at, p.updated_at,
    p.thumbnail_content_type, p.thumbnail_version, p.thumbnail_key,
    (SELECT json_group_array(alias) FROM (SELECT a.alias FROM place_aliases a
      WHERE a.workspace_id = p.workspace_id AND a.place_id = p.id ORDER BY a.alias COLLATE NOCASE)) AS alias_json,
    (SELECT COUNT(*) FROM preaching_events e WHERE e.workspace_id = p.workspace_id AND e.place_id = p.id) AS total_event_count,
    (SELECT COUNT(*) ${liveEvents(includeArchived)} WHERE e.workspace_id = p.workspace_id AND e.place_id = p.id) AS event_count,
    (SELECT COUNT(DISTINCT e.sermon_id) ${liveEvents(includeArchived)} WHERE e.workspace_id = p.workspace_id AND e.place_id = p.id) AS sermon_count,
    ${dateEdge(IN_PLACE, 'ASC', includeArchived)} AS first_json, ${dateEdge(IN_PLACE, 'DESC', includeArchived)} AS last_json
  FROM places p`;

type DateEdge = { date: string; precision: string } | null;
const edge = (json: string | null): DateEdge => (json ? JSON.parse(json) : null);

/** The four first/last fields shared by a place and the fallback summary. */
function dateFields(firstJson: string | null, lastJson: string | null) {
  const first = edge(firstJson), last = edge(lastJson);
  return {
    first_preached_on: first?.date ?? null, first_date_precision: first?.precision ?? null,
    last_preached_on: last?.date ?? null, last_date_precision: last?.precision ?? null
  };
}

/** Client view of a place. Never carries the storage key; `has_thumbnail` says whether the thumbnail route has bytes and `thumbnail_version` (null without one) changes on every upload. */
function placeDto(row: PlaceRow) {
  const { alias_json, first_json, last_json, thumbnail_key, thumbnail_content_type, thumbnail_version, total_event_count, ...rest } = row;
  const has_thumbnail = thumbnail_key !== null;
  return {
    ...rest, aliases: JSON.parse(alias_json) as string[], has_thumbnail,
    thumbnail_version: has_thumbnail ? thumbnail_version : null, ...dateFields(first_json, last_json)
  };
}

/** Counts and dates exclude archived sermons unless `includeArchived`. */
export async function loadPlace(c: Ctx, id: string, includeArchived = false): Promise<PlaceRow | null> {
  return c.env.DB.prepare(`${placeSelect(includeArchived)} WHERE p.workspace_id = ? AND p.id = ?`).bind(c.workspaceId, id).first<PlaceRow>();
}

/**
 * Preaching with no location: events whose place is NULL plus sermons that have no event at all.
 * Computed on read. No row is ever created for it. Archived sermons count only with `includeArchived`.
 */
async function fallbackSummary(c: Ctx, includeArchived: boolean) {
  const counted = countedSermon(includeArchived);
  const row = await c.env.DB.prepare(`SELECT
      (SELECT COUNT(*) ${liveEvents(includeArchived)} WHERE e.workspace_id = ?1 AND e.place_id IS NULL) AS event_count,
      (SELECT COUNT(*) FROM sermons s WHERE s.workspace_id = ?1 AND ${counted} AND NOT EXISTS (
        SELECT 1 FROM preaching_events e WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id)) AS eventless_sermon_count,
      (SELECT COUNT(*) FROM sermons s WHERE s.workspace_id = ?1 AND ${counted} AND (
        NOT EXISTS (SELECT 1 FROM preaching_events e WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id) OR
        EXISTS (SELECT 1 FROM preaching_events e WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id AND e.place_id IS NULL))) AS sermon_count,
      ${dateEdge(NO_PLACE, 'ASC', includeArchived)} AS first_json, ${dateEdge(NO_PLACE, 'DESC', includeArchived)} AS last_json`)
    .bind(c.workspaceId).first<{ event_count: number; eventless_sermon_count: number; sermon_count: number; first_json: string | null; last_json: string | null }>();
  const { event_count, sermon_count, eventless_sermon_count, first_json, last_json } = row!;
  return { event_count, sermon_count, eventless_sermon_count, ...dateFields(first_json, last_json) };
}

/** Largest page, and the page size when `limit` is absent. */
const PLACES_PAGE_MAX = 500;

/** Opaque keyset cursor: the last row's name and id. Ordering is (name ignoring case, id), which is total and stable under inserts. */
function encodeCursor(row: { display_name: string; id: string }): string {
  const bytes = new TextEncoder().encode(JSON.stringify([row.display_name, row.id]));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeCursor(raw: string | null): { name: string; id: string } | null {
  if (raw === null) return null;
  try {
    const bytes = Uint8Array.from(atob(raw.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && isUuid(parsed[1])) return { name: parsed[0], id: parsed[1] };
  } catch { /* fall through */ }
  throw new Invalid('cursor');
}

/**
 * GET /places/last-used (any member). The location this person last logged a preaching at in this workspace, as
 * { place_id } or { place_id: null }. Read from their own audit trail of event.create, so it needs no stored setting,
 * follows a merge to the surviving place and skips preachings with no location or whose place is gone.
 */
export async function lastUsedPlace(c: Ctx): Promise<Response> {
  const row = await c.env.DB.prepare(`SELECT e.place_id FROM audit_events a
    JOIN preaching_events e ON e.workspace_id = a.workspace_id AND e.id = a.target_id
    JOIN places p ON p.workspace_id = e.workspace_id AND p.id = e.place_id
    WHERE a.workspace_id = ? AND a.actor_account_id = ? AND a.action = 'event.create' AND a.target_type = 'preaching_event'
    ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1`).bind(c.workspaceId, c.actorId).first<{ place_id: string }>();
  return reply(200, { place_id: row?.place_id ?? null });
}

/**
 * GET /places. One page of the directory in (name, id) order, up to `limit` (default and maximum 500).
 * `next_cursor` is null on the last page; otherwise pass it back as `cursor` for the next one.
 * Callers that need every place must follow it until it is null.
 */
export async function listPlaces(c: Ctx): Promise<Response> {
  const includeArchived = boolParam(c.url, 'include_archived');
  const limit = intParam(c.url, 'limit', PLACES_PAGE_MAX, 1, PLACES_PAGE_MAX);
  const after = decodeCursor(c.url.searchParams.get('cursor'));
  const rows = await c.env.DB.prepare(`${placeSelect(includeArchived)} WHERE p.workspace_id = ?${after ? ` AND (p.display_name COLLATE NOCASE > ? OR
      (p.display_name COLLATE NOCASE = ? AND p.id > ?))` : ''} ORDER BY p.display_name COLLATE NOCASE, p.id LIMIT ?`)
    .bind(...(after ? [c.workspaceId, after.name, after.name, after.id, limit + 1] : [c.workspaceId, limit + 1])).all<PlaceRow>();
  const page = rows.results || [];
  const more = page.length > limit;
  if (more) page.length = limit;
  return reply(200, {
    places: page.map(placeDto), next_cursor: more ? encodeCursor(page[limit - 1]) : null, fallback: await fallbackSummary(c, includeArchived)
  });
}

/** Longest merge chain followed. place_merges re-points older merges on every merge, so real chains are one hop. */
const MAX_PLACE_CHAIN = 50;

/**
 * The live place a merged-away place id resolves to (A merged into B, B into C resolves A to C), or null when the
 * id was never merged away in this workspace or the end of its chain is gone. Scoped to the workspace, so an id
 * merged in another workspace resolves to nothing.
 */
export async function resolveMergedPlace(env: Env, workspaceId: string, placeId: string): Promise<string | null> {
  const row = await env.DB.prepare(`WITH RECURSIVE chain(id, depth) AS (
      SELECT ?2, 0
      UNION ALL
      SELECT m.target_place_id, chain.depth + 1 FROM chain
        JOIN place_merges m ON m.workspace_id = ?1 AND m.source_place_id = chain.id
      WHERE chain.depth < ${MAX_PLACE_CHAIN})
    SELECT chain.id FROM chain JOIN places p ON p.workspace_id = ?1 AND p.id = chain.id
    WHERE chain.depth > 0 ORDER BY chain.depth DESC LIMIT 1`).bind(workspaceId, placeId).first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * GET /places/:id. A place that was merged away answers 200 {merged_into: survivor id} with no-store (no place DTO,
 * no redirect), so a client can tell it from a live place by the missing `id` and send the user to the survivor.
 */
export async function getPlace(c: Ctx): Promise<Response> {
  const row = await loadPlace(c, c.params.placeId, boolParam(c.url, 'include_archived'));
  if (row) return reply(200, placeDto(row));
  const survivor = await resolveMergedPlace(c.env, c.workspaceId, c.params.placeId);
  return survivor ? reply(200, { merged_into: survivor }) : notFound();
}

/** A name must not collide with another place's name or alias (ignoring case). */
async function assertNameFree(c: Ctx, name: string, exceptPlaceId: string | null): Promise<void> {
  const taken = await c.env.DB.prepare(`SELECT 1 AS found FROM places
      WHERE workspace_id = ? AND display_name = ? COLLATE NOCASE AND id <> ?
    UNION ALL SELECT 1 FROM place_aliases
      WHERE workspace_id = ? AND alias = ? COLLATE NOCASE AND place_id <> ?`)
    .bind(c.workspaceId, name, exceptPlaceId ?? '', c.workspaceId, name, exceptPlaceId ?? '').first();
  if (taken) throw new Conflict('name_in_use');
}

const PLACE_FIELDS = ['display_name', 'city', 'country', 'cover'] as const;

function cover(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_COVER) throw new Invalid('cover');
  return value as number;
}

export async function createPlace(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, PLACE_FIELDS);
  const name = line(body.display_name, 'display_name', 120);
  const city = optionalLine(body.city, 'city', 120), country = optionalLine(body.country, 'country', 120), theme = cover(body.cover);
  await assertNameFree(c, name, null);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO places(id, workspace_id, display_name, city, country, cover) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(id, c.workspaceId, name, city, country, theme),
    auditStatement(c, 'place.create', 'place', id)
  ]);
  return reply(201, placeDto((await loadPlace(c, id))!));
}

/** Edits name and metadata in place. The id, aliases and events are never touched. */
export async function updatePlace(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, PLACE_FIELDS);
  const id = c.params.placeId;
  const sets: string[] = [], args: unknown[] = [];
  if ('display_name' in body) {
    sets.push('display_name = ?'); args.push(line(body.display_name, 'display_name', 120));
  }
  if ('city' in body) { sets.push('city = ?'); args.push(optionalLine(body.city, 'city', 120)); }
  if ('country' in body) { sets.push('country = ?'); args.push(optionalLine(body.country, 'country', 120)); }
  if ('cover' in body) { sets.push('cover = ?'); args.push(cover(body.cover)); }
  if (!sets.length) throw new Invalid('body', 'empty_update');
  if (!(await loadPlace(c, id))) return notFound();
  if ('display_name' in body) await assertNameFree(c, args[0] as string, id);
  const fields = Object.keys(body);
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE places SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND id = ?`)
      .bind(...args, c.workspaceId, id),
    auditStatement(c, fields.length === 1 && fields[0] === 'display_name' ? 'place.rename' : 'place.update', 'place', id,
      fields.length === 1 && fields[0] === 'display_name' ? {} : { fields }, true)
  ]);
  if (changes(results[0]) !== 1) return notFound();
  return reply(200, placeDto((await loadPlace(c, id))!));
}

/**
 * POST /places/:placeId/aliases, body {alias}. Adds a case-insensitive alias that import matching reads like the
 * aliases a merge leaves behind. An alias equal to any place's name or any alias, this place's own included, is
 * 409 name_in_use. Returns 201 with the place.
 */
export async function addPlaceAlias(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['alias']);
  const alias = line(body.alias, 'alias', 120);
  const id = c.params.placeId;
  if (!(await loadPlace(c, id))) return notFound();
  await assertNameFree(c, alias, null);
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO place_aliases(workspace_id, place_id, alias)
      SELECT workspace_id, id, ? FROM places WHERE workspace_id = ? AND id = ?`).bind(alias, c.workspaceId, id),
    auditStatement(c, 'place.alias_add', 'place', id, {}, true)
  ]);
  if (changes(results[0]) !== 1) return notFound();
  return reply(201, placeDto((await loadPlace(c, id))!));
}

/**
 * POST /places/:placeId/aliases/remove, body {alias}. Removes that alias of this place, matched ignoring case. A name
 * the place does not have as an alias (its display name, another place's alias) is 404 and nothing changes.
 */
export async function removePlaceAlias(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['alias']);
  const alias = line(body.alias, 'alias', 120);
  const id = c.params.placeId;
  if (!(await loadPlace(c, id))) return notFound();
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM place_aliases WHERE workspace_id = ? AND place_id = ? AND alias = ? COLLATE NOCASE`)
      .bind(c.workspaceId, id, alias),
    auditStatement(c, 'place.alias_remove', 'place', id, {}, true)
  ]);
  if (changes(results[0]) !== 1) return notFound();
  return reply(200, placeDto((await loadPlace(c, id))!));
}

/** Validates the target id shape, then loads it. Null (a bare 404) for a missing or foreign place. */
async function loadMergeTarget(c: Ctx, targetId: unknown): Promise<PlaceRow | null> {
  if (!isUuid(targetId)) throw new Invalid('target_place_id');
  if (targetId === c.params.placeId) throw new Invalid('target_place_id', 'same_place');
  return loadPlace(c, targetId);
}

function impact(source: PlaceRow, target: PlaceRow) {
  const aliases = placeDto(source).aliases;
  return {
    source: { id: source.id, display_name: source.display_name },
    target: { id: target.id, display_name: target.display_name },
    events_to_move: source.total_event_count,
    aliases_to_move: aliases,
    new_alias: source.display_name,
    resulting_event_count: target.total_event_count + source.total_event_count
  };
}

export async function previewPlaceMerge(c: Ctx): Promise<Response> {
  const source = await loadPlace(c, c.params.placeId);
  if (!source) return notFound();
  const targetId = uuidParam(c.url, 'target');
  const target = await loadMergeTarget(c, targetId);
  return target ? reply(200, impact(source, target)) : notFound();
}

export async function mergePlace(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['target_place_id']);
  const source = await loadPlace(c, c.params.placeId);
  if (!source) return notFound();
  const target = await loadMergeTarget(c, body.target_place_id);
  if (!target) return notFound();
  const ws = c.workspaceId, from = source.id, to = target.id;
  // One transaction. A second merge of the same source violates UNIQUE(workspace_id,
  // source_place_id) and rolls everything back; a vanished target fails the event foreign key.
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO place_merges(id, workspace_id, source_place_id, source_display_name, target_place_id,
        merged_by_account_id, moved_event_count, moved_aliases_json)
      SELECT ?, p.workspace_id, p.id, p.display_name, ?, ?,
        (SELECT COUNT(*) FROM preaching_events e WHERE e.workspace_id = p.workspace_id AND e.place_id = p.id),
        (SELECT json_group_array(a.alias) FROM place_aliases a WHERE a.workspace_id = p.workspace_id AND a.place_id = p.id)
      FROM places p WHERE p.workspace_id = ? AND p.id = ?`).bind(crypto.randomUUID(), to, c.actorId, ws, from),
    auditStatement(c, 'place.merge', 'place', to, { source_place_id: from, moved_events: source.total_event_count }, true),
    c.env.DB.prepare(`UPDATE preaching_events SET place_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND place_id = ?`).bind(to, ws, from),
    c.env.DB.prepare(`UPDATE place_aliases SET place_id = ? WHERE workspace_id = ? AND place_id = ?`).bind(to, ws, from),
    c.env.DB.prepare(`INSERT OR IGNORE INTO place_aliases(workspace_id, place_id, alias)
      SELECT workspace_id, target_place_id, source_display_name FROM place_merges
      WHERE workspace_id = ? AND source_place_id = ?`).bind(ws, from),
    c.env.DB.prepare(`UPDATE place_merges SET target_place_id = ? WHERE workspace_id = ? AND target_place_id = ?`).bind(to, ws, from),
    c.env.DB.prepare(`DELETE FROM places WHERE workspace_id = ? AND id = ?`).bind(ws, from)
  ]);
  if (changes(results[0]) !== 1) throw new Conflict('place_changed');
  // The merged-away place is gone, so its private thumbnail object would otherwise be orphaned.
  await deleteThumbnailObject(c, source.thumbnail_key);
  return reply(200, { merged: true, place: placeDto((await loadPlace(c, to))!) });
}
