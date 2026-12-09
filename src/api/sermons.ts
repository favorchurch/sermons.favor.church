/** Sermon masters and version metadata. No source document bytes or storage keys pass through here. */
import { reply } from '../auth/security.ts';
import {
  Conflict, Invalid, auditStatement, changes, intParam, line, lineList, multiline, notFound,
  optionalLine, readBody, type Ctx
} from './http.ts';
import { eventsForSermon } from './events.ts';
import { notesForSermon } from '../sources/note-rows.ts';
import { tagList } from '../tags/names.ts';
import { replaceTagStatements } from '../tags/store.ts';

type SermonRow = {
  id: string; title: string; series_name: string | null; description?: string | null;
  tags_json: string; refs_json: string; has_pdf: number; version_count?: number; created_at: string; updated_at: string | null; archived_at: string | null;
};

const LIST_COLUMNS = `s.id, s.title, s.series_name, s.tags_json, s.created_at, s.updated_at, s.archived_at,
  (SELECT json_group_array(reference_text) FROM (SELECT r.reference_text FROM sermon_scripture_refs r
    WHERE r.workspace_id = s.workspace_id AND r.sermon_id = s.id ORDER BY r.position)) AS refs_json,
  (SELECT COUNT(*) FROM sermon_versions v WHERE v.workspace_id = s.workspace_id AND v.sermon_id = s.id) AS version_count,
  EXISTS (SELECT 1 FROM sermon_versions v WHERE v.workspace_id = s.workspace_id AND v.sermon_id = s.id
    AND v.source_type = 'pdf' AND v.r2_object_key IS NOT NULL AND v.indexing_state <> 'revoked') AS has_pdf`;
const DETAIL_COLUMNS = LIST_COLUMNS + ', s.description';

/** Only dates that were recorded count as "last preached": unknown dates never do. Ranks break a tie on the same day. */
const CHOICE_COLUMNS = `${LIST_COLUMNS},
  (SELECT COUNT(*) FROM preaching_events e WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id) AS preach_count,
  (SELECT json_object('date', x.preached_on, 'precision', x.date_precision, 'place_id', x.place_id) FROM (
    SELECT e.preached_on, e.date_precision, e.place_id FROM preaching_events e
    WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id AND e.preached_on IS NOT NULL AND e.date_precision <> 'unknown'
    ORDER BY e.preached_on DESC, CASE e.date_precision WHEN 'exact' THEN 3 WHEN 'needs_review' THEN 3 WHEN 'month' THEN 2 ELSE 1 END DESC, e.id
    LIMIT 1) x) AS last_json`;

type ChoiceRow = SermonRow & { preach_count: number; last_json: string | null };

function sermonDto(row: SermonRow) {
  const { refs_json, tags_json, ...rest } = row;
  return { ...rest, has_pdf: Boolean(rest.has_pdf), scripture_references: JSON.parse(refs_json) as string[], tags: JSON.parse(tags_json) as string[] };
}

async function loadSermon(c: Ctx, id: string): Promise<SermonRow | null> {
  return c.env.DB.prepare(`SELECT ${DETAIL_COLUMNS} FROM sermons s
    WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NULL`)
    .bind(c.workspaceId, id).first<SermonRow>();
}

const SERMON_FIELDS = ['title', 'scripture_references', 'series_name', 'description', 'tags'] as const;

export async function listSermons(c: Ctx): Promise<Response> {
  const archived = c.url.searchParams.get('archived') ?? 'exclude';
  if (!['exclude', 'include', 'only'].includes(archived)) throw new Invalid('archived');
  const limit = intParam(c.url, 'limit', 50, 1, 100), offset = intParam(c.url, 'offset', 0, 0, 100000);
  const filter = archived === 'exclude' ? ' AND s.archived_at IS NULL' : archived === 'only' ? ' AND s.archived_at IS NOT NULL' : '';
  const rows = await c.env.DB.prepare(`SELECT ${LIST_COLUMNS} FROM sermons s
    WHERE s.workspace_id = ? AND s.deleted_at IS NULL${filter}
    ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`)
    .bind(c.workspaceId, limit, offset).all<SermonRow>();
  return reply(200, { sermons: (rows.results || []).map(sermonDto), limit, offset });
}

/**
 * GET /sermon-choices (any member). The one list every sermon chooser reads: Add preaching, Merge into and Docs & Privacy.
 * Lean rows (no description, no versions) with what a chooser shows: Scripture, series, preaching count and the latest
 * dated preaching. `archived` is exclude, include (default) or only; page with limit (max 500) and offset like /sermons.
 */
export async function listSermonChoices(c: Ctx): Promise<Response> {
  const archived = c.url.searchParams.get('archived') ?? 'include';
  if (!['exclude', 'include', 'only'].includes(archived)) throw new Invalid('archived');
  const limit = intParam(c.url, 'limit', 500, 1, 500), offset = intParam(c.url, 'offset', 0, 0, 100000);
  const filter = archived === 'exclude' ? ' AND s.archived_at IS NULL' : archived === 'only' ? ' AND s.archived_at IS NOT NULL' : '';
  const rows = await c.env.DB.prepare(`SELECT ${CHOICE_COLUMNS} FROM sermons s
    WHERE s.workspace_id = ? AND s.deleted_at IS NULL${filter}
    ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`)
    .bind(c.workspaceId, limit, offset).all<ChoiceRow>();
  const sermons = (rows.results || []).map(row => ({
    id: row.id, title: row.title, series_name: row.series_name, tags: JSON.parse(row.tags_json) as string[],
    scripture_references: JSON.parse(row.refs_json) as string[], archived_at: row.archived_at, created_at: row.created_at,
    version_count: row.version_count ?? 0, preach_count: row.preach_count,
    last: row.last_json ? JSON.parse(row.last_json) as { date: string; precision: string; place_id: string | null } : null
  }));
  return reply(200, { sermons, limit, offset });
}

/** The sermon as the API returns it, or null when it is missing or hidden (deleted or merged away). */
export async function loadSermonDto(c: Ctx, id: string) {
  const row = await loadSermon(c, id);
  return row ? sermonDto(row) : null;
}

type EventDto = Awaited<ReturnType<typeof eventsForSermon>>[number];

/**
 * The sermon's preachings grouped by location: one entry per place (place_id and name null for events with no
 * location, listed last), newest preaching first within it. Groups are ordered by their newest dated preaching.
 * Every event appears exactly once, so a sermon merged from duplicates shows each location once.
 */
function locationGroups(events: EventDto[]) {
  const groups = new Map<string | null, { place_id: string | null; name: string | null; dates: ReturnType<typeof dateEntry>[] }>();
  for (const e of events) {
    const group = groups.get(e.place_id) ?? { place_id: e.place_id, name: e.place_id ? e.place_name : null, dates: [] };
    group.dates.push(dateEntry(e));
    groups.set(e.place_id, group);
  }
  const newest = (g: { dates: { preached_on: string | null }[] }) => g.dates.find(d => d.preached_on)?.preached_on ?? '';
  const byDate = (a: { preached_on: string | null }, b: { preached_on: string | null }) =>
    a.preached_on === b.preached_on ? 0 : a.preached_on === null ? 1 : b.preached_on === null ? -1 : a.preached_on < b.preached_on ? 1 : -1;
  return [...groups.values()].map(g => ({ ...g, dates: g.dates.sort(byDate) })).sort((a, b) =>
    Number(a.place_id === null) - Number(b.place_id === null) ||
    (newest(b) < newest(a) ? -1 : newest(b) > newest(a) ? 1 : 0) ||
    (a.name ?? '').localeCompare(b.name ?? '') || String(a.place_id).localeCompare(String(b.place_id)));
}

function dateEntry(e: EventDto) {
  return {
    event_id: e.id, preached_on: e.preached_on, date_precision: e.date_precision, raw_date: e.raw_date, occasion: e.occasion,
    version_id: e.version_id, version_label: e.version_label
  };
}

export async function getSermon(c: Ctx): Promise<Response> {
  const row = await loadSermon(c, c.params.sermonId);
  if (!row) return notFound();
  // Sermons merged into this one: their old ids still resolve here (see docs/library-api.md, Merging sermons).
  const merged = await c.env.DB.prepare(`SELECT m.source_sermon_id AS id, m.id AS merge_id, s.title, m.created_at AS merged_at
    FROM sermon_merges m JOIN sermons s ON s.workspace_id = m.workspace_id AND s.id = m.source_sermon_id
    WHERE m.workspace_id = ? AND m.target_sermon_id = ? AND m.unmerged_at IS NULL ORDER BY m.created_at, m.id LIMIT 200`)
    .bind(c.workspaceId, row.id).all();
  const versions = await c.env.DB.prepare(`SELECT ${VERSION_COLUMNS} FROM sermon_versions v
    WHERE v.workspace_id = ? AND v.sermon_id = ? ORDER BY v.created_at, v.id LIMIT 200`)
    .bind(c.workspaceId, row.id).all<VersionRow>();
  const events = await eventsForSermon(c, row.id);
  return reply(200, {
    ...sermonDto(row), versions: versions.results || [], preaching_events: events, locations: locationGroups(events),
    notes: await notesForSermon(c, row.id), merged_sermons: merged.results || []
  });
}

function refStatements(c: Ctx, sermonId: string, refs: string[]): D1PreparedStatement[] {
  return refs.map((text, position) => c.env.DB.prepare(`INSERT INTO sermon_scripture_refs
    (workspace_id, sermon_id, position, reference_text) VALUES (?, ?, ?, ?)`)
    .bind(c.workspaceId, sermonId, position, text));
}

export async function createSermon(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, SERMON_FIELDS);
  const title = line(body.title, 'title', 200);
  const refs = lineList(body.scripture_references, 'scripture_references', 20, 120);
  const tags = tagList(body.tags);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO sermons(id, workspace_id, title, scripture_passage, series_name, description)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(id, c.workspaceId, title, refs.join('; ') || null, optionalLine(body.series_name, 'series_name', 200),
        multiline(body.description, 'description', 4000)),
    ...refStatements(c, id, refs),
    ...replaceTagStatements(c, id, tags),
    auditStatement(c, 'sermon.create', 'sermon', id)
  ]);
  return reply(201, sermonDto((await loadSermon(c, id))!));
}

export async function updateSermon(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, SERMON_FIELDS);
  const sets: string[] = [], args: unknown[] = [];
  let refs: string[] | null = null, tags: string[] | null = null;
  if ('title' in body) { sets.push('title = ?'); args.push(line(body.title, 'title', 200)); }
  if ('series_name' in body) { sets.push('series_name = ?'); args.push(optionalLine(body.series_name, 'series_name', 200)); }
  if ('description' in body) { sets.push('description = ?'); args.push(multiline(body.description, 'description', 4000)); }
  if ('tags' in body) tags = tagList(body.tags);
  if ('scripture_references' in body) {
    refs = lineList(body.scripture_references, 'scripture_references', 20, 120);
    sets.push('scripture_passage = ?'); args.push(refs.join('; ') || null);
  }
  if (!sets.length && !tags) throw new Invalid('body', 'empty_update');
  const id = c.params.sermonId;
  if (!(await loadSermon(c, id))) return notFound();
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermons SET ${[...sets, 'updated_at = CURRENT_TIMESTAMP'].join(', ')}
      WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`).bind(...args, c.workspaceId, id),
    auditStatement(c, 'sermon.update', 'sermon', id, { fields: Object.keys(body) }, true),
    ...(refs ? [
      c.env.DB.prepare(`DELETE FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ?`).bind(c.workspaceId, id),
      ...refStatements(c, id, refs)
    ] : []),
    ...(tags ? replaceTagStatements(c, id, tags) : [])
  ]);
  if (changes(results[0]) !== 1) return notFound();
  return reply(200, sermonDto((await loadSermon(c, id))!));
}

async function setArchived(c: Ctx, archive: boolean): Promise<Response> {
  const id = c.params.sermonId;
  if (!(await loadSermon(c, id))) return notFound();
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermons SET archived_at = ${archive ? 'CURRENT_TIMESTAMP' : 'NULL'}, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND archived_at IS ${archive ? 'NULL' : 'NOT NULL'}`)
      .bind(c.workspaceId, id),
    auditStatement(c, archive ? 'sermon.archive' : 'sermon.restore', 'sermon', id, {}, true)
  ]);
  if (changes(results[0]) !== 1) throw new Conflict(archive ? 'already_archived' : 'not_archived');
  return reply(200, sermonDto((await loadSermon(c, id))!));
}

export const archiveSermon = (c: Ctx) => setArchived(c, true);
export const restoreSermon = (c: Ctx) => setArchived(c, false);

// ---- Versions: metadata only. Storage keys and consent identities are never exposed. ----

type VersionRow = {
  id: string; sermon_id: string; label: string; source_type: 'google_doc' | 'pdf' | 'external';
  source_url: string | null; google_document_id: string | null; indexing_state: string;
  created_at: string; updated_at: string | null;
};
const VERSION_COLUMNS = `v.id, v.sermon_id, v.label, v.source_type, v.source_url, v.google_document_id,
  v.indexing_state, v.created_at, v.updated_at`;
const GOOGLE_DOCUMENT_ID = /^[A-Za-z0-9_-]{10,128}$/;

export function sourceUrl(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > 2048) throw new Invalid('source_url');
  let url: URL;
  try { url = new URL(value); } catch { throw new Invalid('source_url'); }
  if (url.protocol !== 'https:' || url.username || url.password || /[\u0000- \u007f]/.test(value)) throw new Invalid('source_url');
  return url.href;
}

export function googleDocumentId(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !GOOGLE_DOCUMENT_ID.test(value)) throw new Invalid('google_document_id');
  return value;
}

/** Source fields must match the version's source type. PDF bytes arrive by a separate upload flow. */
function checkSource(type: VersionRow['source_type'], url: string | null, documentId: string | null): void {
  if (type === 'google_doc' && !documentId) throw new Invalid('google_document_id');
  if (type !== 'google_doc' && documentId) throw new Invalid('google_document_id');
  if (type === 'external' && !url) throw new Invalid('source_url');
  if (type === 'pdf' && url) throw new Invalid('source_url');
}

async function requireSermon(c: Ctx): Promise<string | null> {
  const found = await c.env.DB.prepare(`SELECT id FROM sermons WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`)
    .bind(c.workspaceId, c.params.sermonId).first<{ id: string }>();
  return found?.id ?? null;
}

export async function listVersions(c: Ctx): Promise<Response> {
  const sermonId = await requireSermon(c);
  if (!sermonId) return notFound();
  const rows = await c.env.DB.prepare(`SELECT ${VERSION_COLUMNS} FROM sermon_versions v
    WHERE v.workspace_id = ? AND v.sermon_id = ? ORDER BY v.created_at, v.id LIMIT 200`)
    .bind(c.workspaceId, sermonId).all<VersionRow>();
  return reply(200, { versions: rows.results || [] });
}

async function loadVersion(c: Ctx, sermonId: string, id: string): Promise<VersionRow | null> {
  return c.env.DB.prepare(`SELECT ${VERSION_COLUMNS} FROM sermon_versions v
    WHERE v.workspace_id = ? AND v.sermon_id = ? AND v.id = ?`).bind(c.workspaceId, sermonId, id).first<VersionRow>();
}

export async function createVersion(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['label', 'source_type', 'source_url', 'google_document_id']);
  const label = line(body.label, 'label', 120);
  const type = body.source_type;
  if (type !== 'google_doc' && type !== 'pdf' && type !== 'external') throw new Invalid('source_type');
  const url = sourceUrl(body.source_url), documentId = googleDocumentId(body.google_document_id);
  checkSource(type, url, documentId);
  const sermonId = await requireSermon(c);
  if (!sermonId) return notFound();
  const taken = await c.env.DB.prepare(`SELECT 1 AS found FROM sermon_versions
    WHERE workspace_id = ? AND sermon_id = ? AND label = ? COLLATE NOCASE`).bind(c.workspaceId, sermonId, label).first();
  if (taken) throw new Conflict('label_in_use');
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO sermon_versions(id, workspace_id, sermon_id, label, source_type, source_url, google_document_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(id, c.workspaceId, sermonId, label, type, url, documentId),
    auditStatement(c, 'version.create', 'sermon_version', id, { sermon_id: sermonId, source_type: type })
  ]);
  return reply(201, (await loadVersion(c, sermonId, id))!);
}

export async function updateVersion(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['label', 'source_url', 'google_document_id']);
  const sermonId = await requireSermon(c);
  const existing = sermonId ? await loadVersion(c, sermonId, c.params.versionId) : null;
  if (!sermonId || !existing) return notFound();
  const sets: string[] = [], args: unknown[] = [];
  if ('label' in body) {
    const label = line(body.label, 'label', 120);
    const taken = await c.env.DB.prepare(`SELECT 1 AS found FROM sermon_versions
      WHERE workspace_id = ? AND sermon_id = ? AND label = ? COLLATE NOCASE AND id <> ?`)
      .bind(c.workspaceId, sermonId, label, existing.id).first();
    if (taken) throw new Conflict('label_in_use');
    sets.push('label = ?'); args.push(label);
  }
  if ('source_url' in body || 'google_document_id' in body) {
    // Consent and indexed text belong to a specific source; repointing it needs the
    // later revoke flow, not a metadata edit.
    if (existing.indexing_state !== 'not_indexed') throw new Conflict('source_locked');
    const url = 'source_url' in body ? sourceUrl(body.source_url) : existing.source_url;
    const documentId = 'google_document_id' in body ? googleDocumentId(body.google_document_id) : existing.google_document_id;
    checkSource(existing.source_type, url, documentId);
    sets.push('source_url = ?', 'google_document_id = ?'); args.push(url, documentId);
  }
  if (!sets.length) throw new Invalid('body', 'empty_update');
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermon_versions SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND sermon_id = ? AND id = ?`).bind(...args, c.workspaceId, sermonId, existing.id),
    auditStatement(c, 'version.update', 'sermon_version', existing.id, { sermon_id: sermonId, fields: Object.keys(body) }, true)
  ]);
  if (changes(results[0]) !== 1) return notFound();
  return reply(200, (await loadVersion(c, sermonId, existing.id))!);
}
