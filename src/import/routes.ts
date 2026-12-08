import { reply, isUuid, can, noStoreHeaders } from '../auth/security.ts';
import { Invalid, Conflict, notFound, auditStatement, changes, type Ctx } from '../api/http.ts';
import { inspectHistory, titleKey } from './normalizer.mjs';

type Row = { approval_kind: string | null; id: string; status: string; parse_outcome: string; proposed_title: string | null; proposed_date: string | null; proposed_place: string | null; review_flags_json: string; source_row: number; source_sheet: string; source_hash: string; sermon_id: string | null; event_id: string | null; place_id: string | null };
// Owner, Admin and Editor may import (the "edit" operation); Viewers and non-members may not.
const importer = (c: Ctx): Response | null => can(c.role, 'edit') ? null : reply(403, { error: 'forbidden' });

/** Canonical "All History" header. A template filled in and uploaded takes the same path as the legacy export. */
export const TEMPLATE_CSV = 'Date Preached,Sermon Title,Category,Tags,Stories Shared,Location\r\n';
export type MatchStatus = 'new' | 'matched' | 'error';

type MatchInput = { proposed_title: string | null; proposed_place: string | null; parse_outcome: string };
/**
 * Match rows to existing live sermons. A row matches when its title (titleKey) and its place both match records
 * that already exist: the place by display name or alias, the sermon by having a preaching at that place. A title
 * alone never matches. With several candidates the oldest sermon wins so the answer is stable.
 */
async function findMatches(c: Ctx, items: MatchInput[]): Promise<(string | null)[]> {
  const wanted = items.filter(i => i.parse_outcome === 'parsed' && i.proposed_title && i.proposed_place);
  if (!wanted.length) return items.map(() => null);
  const w = c.workspaceId;
  const [places, aliases] = await Promise.all([
    c.env.DB.prepare('SELECT id, display_name AS name FROM places WHERE workspace_id = ?').bind(w).all<{id:string;name:string}>(),
    c.env.DB.prepare('SELECT place_id AS id, alias AS name FROM place_aliases WHERE workspace_id = ?').bind(w).all<{id:string;name:string}>()
  ]);
  const placeByName = new Map<string, string>();
  for (const p of [...aliases.results, ...places.results]) placeByName.set(placeKey(p.name), p.id);
  const placeIds = [...new Set(wanted.map(i => placeByName.get(placeKey(i.proposed_place!))).filter((x): x is string => !!x))];
  if (!placeIds.length) return items.map(() => null);
  const candidates = await c.env.DB.prepare(`SELECT DISTINCT e.place_id, s.id, s.title, s.created_at FROM sermons s JOIN preaching_events e ON e.workspace_id = s.workspace_id AND e.sermon_id = s.id WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND e.place_id IN (SELECT value FROM json_each(?)) ORDER BY s.created_at, s.id`).bind(w, JSON.stringify(placeIds)).all<{place_id:string;id:string;title:string}>();
  const index = new Map<string, string>();
  for (const cand of candidates.results) {
    const key = JSON.stringify([cand.place_id, titleKey(cand.title)]);
    if (!index.has(key)) index.set(key, cand.id);
  }
  return items.map(i => {
    if (i.parse_outcome !== 'parsed' || !i.proposed_title || !i.proposed_place) return null;
    const place = placeByName.get(placeKey(i.proposed_place));
    return place ? index.get(JSON.stringify([place, titleKey(i.proposed_title)])) ?? null : null;
  });
}
const placeKey = (name: string) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

/** Approved rows report how they landed; every other row is matched against the library as it stands now. */
function matchStatus(r: MatchInput & { status: string; approval_kind: string | null }, matched: string | null): MatchStatus {
  if (r.parse_outcome !== 'parsed' || !r.proposed_title) return 'error';
  if (r.status === 'approved') return r.approval_kind === 'attached' ? 'matched' : 'new';
  return matched ? 'matched' : 'new';
}

export async function template(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  const headers = noStoreHeaders();
  headers.set('content-type', 'text/csv; charset=utf-8');
  headers.set('content-disposition', 'attachment; filename="sermon-bank-import-template.csv"');
  return new Response(TEMPLATE_CSV, { status: 200, headers });
}
const batch = (c: Ctx) => c.env.DB.prepare('SELECT id FROM import_review_batches WHERE workspace_id = ? AND id = ?').bind(c.workspaceId, c.params.batchId).first();
const row = (c: Ctx) => c.env.DB.prepare('SELECT * FROM import_review_rows WHERE workspace_id = ? AND batch_id = ? AND id = ?').bind(c.workspaceId, c.params.batchId, c.params.rowId).first<Row>();

export async function upload(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  if (!c.request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new Invalid('body');
  const length = Number(c.request.headers.get('content-length') || 0);
  if (length > 10 * 1024 * 1024) throw new Invalid('body');
  const text = await c.request.text();
  if (text.length > 10 * 1024 * 1024) throw new Invalid('body');
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new Invalid('body', 'invalid_json'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Invalid('body');
  const data = body as Record<string, unknown>;
  if (Object.keys(data).some(k => !['csv', 'source_sheet'].includes(k)) || typeof data.csv !== 'string' || (data.source_sheet !== undefined && data.source_sheet !== 'All History')) throw new Invalid('body');
  let parsed: ReturnType<typeof inspectHistory>;
  try { parsed = inspectHistory(data.csv); } catch { throw new Invalid('csv'); }
  const existing = await c.env.DB.prepare('SELECT id FROM import_review_batches WHERE workspace_id = ? AND source_sheet = ? AND source_fingerprint = ?').bind(c.workspaceId, 'All History', parsed.summary.source_sha256).first<{id: string}>();
  if (existing) return reply(200, { id: existing.id, reused: true });
  const id = crypto.randomUUID();
  const statements = [c.env.DB.prepare('INSERT INTO import_review_batches(id,workspace_id,source_sheet,source_fingerprint,created_by) VALUES(?,?,?,?,?)').bind(id,c.workspaceId,'All History',parsed.summary.source_sha256,c.actorId)];
  const signatures = new Set<string>();
  for (const item of parsed.rows) {
    const flags = [...item.flags];
    if (!item.proposed_date) flags.push('undated');
    flags.push('unknown_owner');
    const place = item.proposed_place;
    let placeKey = place?.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
    if (place) {
      const alias = await c.env.DB.prepare('SELECT place_id FROM place_aliases WHERE workspace_id = ? AND alias = ? COLLATE NOCASE').bind(c.workspaceId, place).first<{place_id:string}>();
      if (alias) { flags.push('venue_alias'); placeKey = alias.place_id; }
      else {
        const named = await c.env.DB.prepare('SELECT id FROM places WHERE workspace_id = ? AND display_name = ? COLLATE NOCASE').bind(c.workspaceId, place).first<{id:string}>();
        if (named) placeKey = named.id;
      }
    }
    const signature = JSON.stringify([titleKey(item.proposed_title), item.proposed_date, placeKey]);
    if (item.proposed_title && item.proposed_date && place) {
      const candidates = await c.env.DB.prepare(`SELECT s.title FROM preaching_events e JOIN sermons s ON s.workspace_id=e.workspace_id AND s.id=e.sermon_id JOIN places p ON p.workspace_id=e.workspace_id AND p.id=e.place_id WHERE e.workspace_id=? AND e.preached_on=? AND (p.display_name=? COLLATE NOCASE OR EXISTS (SELECT 1 FROM place_aliases a WHERE a.workspace_id=p.workspace_id AND a.place_id=p.id AND a.alias=? COLLATE NOCASE))`).bind(c.workspaceId,item.proposed_date,place,place).all<{title:string}>();
      const duplicate = candidates.results.some(e => titleKey(e.title) === titleKey(item.proposed_title));
      if (signatures.has(signature) || duplicate) flags.push('suspected_duplicate_event');
      signatures.add(signature);
    }
    statements.push(c.env.DB.prepare(`INSERT INTO import_review_rows(id,workspace_id,batch_id,source_sheet,source_row,source_hash,original_values_json,proposed_title,proposed_date,proposed_place,parse_outcome,review_flags_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),c.workspaceId,id,item.source_tab,item.source_row,item.id,JSON.stringify(item.raw),item.proposed_title,item.proposed_date,item.proposed_place,item.proposed_title ? 'parsed' : 'invalid',JSON.stringify(flags)));
  }
  statements.push(auditStatement(c,'import.upload','import_batch',id,{rows: parsed.rows.length}));
  try { await c.env.DB.batch(statements); } catch (error) {
    const raced = await c.env.DB.prepare('SELECT id FROM import_review_batches WHERE workspace_id=? AND source_sheet=? AND source_fingerprint=?').bind(c.workspaceId,'All History',parsed.summary.source_sha256).first<{id:string}>();
    if (raced) return reply(200,{id:raced.id,reused:true});
    throw error;
  }
  return reply(201,{id,reused:false});
}

export async function summary(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  if (!await batch(c)) return notFound();
  const counts = await c.env.DB.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(parse_outcome='parsed'),0) AS parsed, COALESCE(SUM(parse_outcome='invalid'),0) AS invalid, COALESCE(SUM(json_array_length(review_flags_json)>0),0) AS flagged, COALESCE(SUM(attested_at IS NOT NULL),0) AS attested, COALESCE(SUM(status='approved'),0) AS approved FROM import_review_rows WHERE workspace_id=? AND batch_id=?`).bind(c.workspaceId,c.params.batchId).first();
  const base = counts ?? { total: 0, parsed: 0, invalid: 0, flagged: 0, attested: 0, approved: 0 };
  const list = await c.env.DB.prepare('SELECT proposed_title,proposed_place,parse_outcome,status,approval_kind FROM import_review_rows WHERE workspace_id=? AND batch_id=?').bind(c.workspaceId,c.params.batchId).all<Row>();
  const matches = await findMatches(c, list.results);
  const tally = { new: 0, matched: 0, error: 0 };
  list.results.forEach((r, i) => { tally[matchStatus(r, matches[i])]++; });
  return reply(200, { ...base, ...tally });
}

export async function rows(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  if (!await batch(c)) return notFound();
  const result = await c.env.DB.prepare(`SELECT id,source_sheet,source_row,source_hash,proposed_title,proposed_date,proposed_place,parse_outcome,review_flags_json,status,attested_at,approval_kind,sermon_id FROM import_review_rows WHERE workspace_id=? AND batch_id=? ORDER BY source_row`).bind(c.workspaceId,c.params.batchId).all<Row>();
  const matches = await findMatches(c, result.results);
  return reply(200,{rows: result.results.map((r, i) => {
    const match = matchStatus(r, matches[i]);
    const matchedSermon = r.status === 'approved' ? (match === 'matched' ? r.sermon_id : null) : matches[i];
    return {...r, flags: JSON.parse(r.review_flags_json), review_flags_json: undefined, approval_kind: undefined, sermon_id: undefined, match, matched_sermon_id: match === 'matched' ? matchedSermon : null};
  })});
}

export async function attest(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  if (!c.request.headers.get('content-type')?.toLowerCase().startsWith('application/json') || Number(c.request.headers.get('content-length') || 0) > 32768) throw new Invalid('body');
  const text = await c.request.text();
  if (text.length > 32768) throw new Invalid('body');
  let body: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    body = value as Record<string, unknown>;
  } catch { throw new Invalid('body', 'invalid_json'); }
  if (Object.keys(body).some(key => key !== 'row_ids')) throw new Invalid('body', 'unknown_field');
  if (!Array.isArray(body.row_ids) || !body.row_ids.length || body.row_ids.length > 500 || !body.row_ids.every(isUuid) || new Set(body.row_ids).size !== body.row_ids.length) throw new Invalid('row_ids');
  if (!await batch(c)) return notFound();
  const ids = body.row_ids as string[];
  const encoded = JSON.stringify(ids);
  const eligible = "status IN ('unreviewed','attested','ignored','rolled_back')";
  const result = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE import_review_rows SET status='attested',attested_by=?,attested_at=CURRENT_TIMESTAMP,sermon_id=NULL,event_id=NULL,place_id=NULL,approval_kind=NULL WHERE workspace_id=? AND batch_id=? AND id IN (SELECT value FROM json_each(?)) AND ${eligible} AND (SELECT COUNT(*) FROM import_review_rows WHERE workspace_id=? AND batch_id=? AND id IN (SELECT value FROM json_each(?)) AND ${eligible})=?`).bind(c.actorId,c.workspaceId,c.params.batchId,encoded,c.workspaceId,c.params.batchId,encoded,ids.length),
    c.env.DB.prepare(`INSERT INTO audit_events(id,workspace_id,actor_account_id,action,target_type,target_id,details_json) SELECT ?,?,?,?,?,?,? WHERE changes()=?`).bind(crypto.randomUUID(),c.workspaceId,c.actorId,'import.attest','import_batch',c.params.batchId,JSON.stringify({count:ids.length}),ids.length)
  ]);
  if (changes(result[0]) !== ids.length) throw new Conflict('invalid_row_state');
  return reply(200,{attested: changes(result[0])});
}

export async function ignore(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  const r = await row(c); if (!r) return notFound();
  if (r.status === 'ignored') return reply(200,{ignored:true});
  if (!['unreviewed','attested'].includes(r.status)) throw new Conflict('invalid_row_state');
  const result = await c.env.DB.batch([c.env.DB.prepare("UPDATE import_review_rows SET status='ignored' WHERE workspace_id=? AND id=? AND status IN ('unreviewed','attested')").bind(c.workspaceId,r.id),auditStatement(c,'import.ignore','import_row',r.id,{},true)]);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  return reply(200,{ignored:true});
}

export async function approve(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  const r = await row(c); if (!r) return notFound();
  if (r.status === 'approved') return reply(200,{approved:true,created:false});
  if (r.status !== 'attested' || r.parse_outcome !== 'parsed' || !r.proposed_title) throw new Conflict('invalid_row_state');
  const sermon = crypto.randomUUID(), event = crypto.randomUUID(), place = crypto.randomUUID();
  const w = c.workspaceId;
  const [matchedSermon] = await findMatches(c, [r]);
  if (matchedSermon) return approveMatched(c, r, matchedSermon, event);
  const stmts = [c.env.DB.prepare("UPDATE import_review_rows SET status='approved',approval_kind='created',sermon_id=?,event_id=? WHERE workspace_id=? AND id=? AND status='attested'").bind(sermon,event,w,r.id)];
  const claimed = "EXISTS (SELECT 1 FROM import_review_rows WHERE workspace_id=? AND id=? AND status='approved' AND sermon_id=?)";
  if (r.proposed_place) stmts.push(c.env.DB.prepare(`INSERT INTO places(id,workspace_id,display_name,source_import_row_id) SELECT ?,?,?,? WHERE ${claimed} AND NOT EXISTS (SELECT 1 FROM places WHERE workspace_id=? AND display_name=? COLLATE NOCASE) AND NOT EXISTS (SELECT 1 FROM place_aliases WHERE workspace_id=? AND alias=? COLLATE NOCASE)`).bind(place,w,r.proposed_place,r.id,w,r.id,sermon,w,r.proposed_place,w,r.proposed_place));
  stmts.push(c.env.DB.prepare(`INSERT INTO sermons(id,workspace_id,title,source_import_row_id) SELECT ?,?,?,? WHERE ${claimed}`).bind(sermon,w,r.proposed_title,r.id,w,r.id,sermon));
  stmts.push(c.env.DB.prepare(`UPDATE import_review_rows SET place_id=COALESCE((SELECT id FROM places WHERE workspace_id=? AND display_name=? COLLATE NOCASE),(SELECT place_id FROM place_aliases WHERE workspace_id=? AND alias=? COLLATE NOCASE)) WHERE workspace_id=? AND id=? AND sermon_id=?`).bind(w,r.proposed_place,w,r.proposed_place,w,r.id,sermon));
  stmts.push(c.env.DB.prepare(`INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,raw_date,date_precision,source_import_row_id) SELECT ?,?,?,place_id,?,json_extract(original_values_json,'$[0]'),?,? FROM import_review_rows WHERE workspace_id=? AND id=? AND status='approved' AND sermon_id=?`).bind(event,w,sermon,r.proposed_date,r.proposed_date ? (r.proposed_date.endsWith('-01') ? 'needs_review' : 'exact') : 'unknown',r.id,w,r.id,sermon));
  stmts.push(auditStatement(c,'import.approve','import_row',r.id,{},true));
  const result = await c.env.DB.batch(stmts);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  return reply(200,{approved:true,created:true});
}

/** The sermon and place already exist: the row only adds one preaching to that sermon. Nothing else is created. */
async function approveMatched(c: Ctx, r: Row, sermonId: string, event: string): Promise<Response> {
  const w = c.workspaceId;
  const placeOf = "COALESCE((SELECT id FROM places WHERE workspace_id=? AND display_name=? COLLATE NOCASE),(SELECT place_id FROM place_aliases WHERE workspace_id=? AND alias=? COLLATE NOCASE))";
  const result = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE import_review_rows SET status='approved',approval_kind='attached',sermon_id=?,event_id=?,place_id=${placeOf} WHERE workspace_id=? AND id=? AND status='attested' AND EXISTS (SELECT 1 FROM sermons WHERE workspace_id=? AND id=? AND deleted_at IS NULL) AND ${placeOf} IS NOT NULL`).bind(sermonId,event,w,r.proposed_place,w,r.proposed_place,w,r.id,w,sermonId,w,r.proposed_place,w,r.proposed_place),
    c.env.DB.prepare(`INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,raw_date,date_precision,source_import_row_id) SELECT ?,?,?,place_id,?,json_extract(original_values_json,'$[0]'),?,id FROM import_review_rows WHERE workspace_id=? AND id=? AND status='approved' AND event_id=?`).bind(event,w,sermonId,r.proposed_date,r.proposed_date ? (r.proposed_date.endsWith('-01') ? 'needs_review' : 'exact') : 'unknown',w,r.id,event),
    auditStatement(c,'import.approve','import_row',r.id,{matched_sermon_id:sermonId},true)
  ]);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  return reply(200,{approved:true,created:true,matched:true,sermon_id:sermonId});
}

export async function rollback(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  const r = await row(c); if (!r) return notFound();
  if (r.status === 'rolled_back') return reply(200,{rolled_back:true});
  if (!['approved','rollback_conflict'].includes(r.status)) throw new Conflict('invalid_row_state');
  const w = c.workspaceId;
  if (r.approval_kind === 'attached') {
    // The sermon and place pre-existed, so only the preaching this row added can be removed, and only while unedited.
    const rolled = "EXISTS (SELECT 1 FROM import_review_rows WHERE id=? AND workspace_id=? AND status='rolled_back')";
    const out = await c.env.DB.batch([
      c.env.DB.prepare("UPDATE import_review_rows SET status=CASE WHEN EXISTS (SELECT 1 FROM preaching_events e WHERE e.workspace_id=? AND e.id=? AND e.source_import_row_id=? AND e.updated_at IS NULL) THEN 'rolled_back' ELSE 'rollback_conflict' END WHERE workspace_id=? AND id=? AND status IN ('approved','rollback_conflict')").bind(w,r.event_id,r.id,w,r.id),
      c.env.DB.prepare(`DELETE FROM preaching_events WHERE workspace_id=? AND id=? AND source_import_row_id=? AND ${rolled}`).bind(w,r.event_id,r.id,r.id,w),
      auditStatement(c,'import.rollback','import_row',r.id)
    ]);
    if (!changes(out[0])) throw new Conflict('invalid_row_state');
    const after = await row(c);
    return reply(200,{rolled_back:after?.status === 'rolled_back', conflict:after?.status === 'rollback_conflict'});
  }
  const safe = `EXISTS (SELECT 1 FROM sermons s WHERE s.workspace_id=? AND s.id=? AND s.source_import_row_id=? AND s.updated_at IS NULL AND s.archived_at IS NULL AND s.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM sermon_versions v WHERE v.workspace_id=s.workspace_id AND v.sermon_id=s.id) AND NOT EXISTS (SELECT 1 FROM sermon_scripture_refs x WHERE x.workspace_id=s.workspace_id AND x.sermon_id=s.id) AND NOT EXISTS (SELECT 1 FROM preaching_events x WHERE x.workspace_id=s.workspace_id AND x.sermon_id=s.id AND x.id<>?)) AND EXISTS (SELECT 1 FROM preaching_events e WHERE e.workspace_id=? AND e.id=? AND e.source_import_row_id=? AND e.updated_at IS NULL) AND NOT EXISTS (SELECT 1 FROM places p WHERE p.workspace_id=? AND p.id=? AND p.source_import_row_id=? AND (p.updated_at IS NOT NULL OR EXISTS (SELECT 1 FROM place_aliases a WHERE a.workspace_id=p.workspace_id AND a.place_id=p.id) OR EXISTS (SELECT 1 FROM preaching_events e WHERE e.workspace_id=p.workspace_id AND e.place_id=p.id AND e.id<>?)))`;
  const result = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE import_review_rows SET status=CASE WHEN ${safe} THEN 'rolled_back' ELSE 'rollback_conflict' END WHERE workspace_id=? AND id=? AND status IN ('approved','rollback_conflict')`).bind(w,r.sermon_id,r.id,r.event_id,w,r.event_id,r.id,w,r.place_id,r.id,r.event_id,w,r.id),
    c.env.DB.prepare("DELETE FROM preaching_events WHERE workspace_id=? AND id=? AND EXISTS (SELECT 1 FROM import_review_rows WHERE id=? AND workspace_id=? AND status='rolled_back')").bind(w,r.event_id,r.id,w),
    c.env.DB.prepare("DELETE FROM sermons WHERE workspace_id=? AND id=? AND EXISTS (SELECT 1 FROM import_review_rows WHERE id=? AND workspace_id=? AND status='rolled_back')").bind(w,r.sermon_id,r.id,w),
    c.env.DB.prepare("DELETE FROM places WHERE workspace_id=? AND id=? AND source_import_row_id=? AND EXISTS (SELECT 1 FROM import_review_rows WHERE id=? AND workspace_id=? AND status='rolled_back')").bind(w,r.place_id,r.id,r.id,w),
    auditStatement(c,'import.rollback','import_row',r.id)
  ]);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  const updated = await row(c);
  return reply(200,{rolled_back:updated?.status === 'rolled_back', conflict:updated?.status === 'rollback_conflict'});
}
