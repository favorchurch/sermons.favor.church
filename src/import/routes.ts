import { reply, isUuid, can, noStoreHeaders } from '../auth/security.ts';
import { Invalid, Conflict, notFound, auditStatement, changes, type Ctx } from '../api/http.ts';
import { inspectHistory, titleKey, TEMPLATE_HEADERS } from './normalizer.mjs';

type Row = { approval_kind: string | null; id: string; status: string; parse_outcome: string; proposed_title: string | null; proposed_date: string | null; proposed_place: string | null; proposed_details_json: string | null; review_flags_json: string; attested_at: string | null; source_row: number; source_sheet: string; source_hash: string; sermon_id: string | null; event_id: string | null; place_id: string | null };
const IMPORTED_LINK_LABEL = 'Imported link';
type Details = { raw_date?: string; city?: string; country?: string; scripture?: string[]; series?: string; link?: string };
// Owner, Admin and Editor may import (the "edit" operation); Viewers and non-members may not.
const importer = (c: Ctx): Response | null => can(c.role, 'edit') ? null : reply(403, { error: 'forbidden' });

/** The downloadable template: title, date and place are required, the rest are optional. Dates are YYYY-MM-DD or M/D/YYYY. */
export const TEMPLATE_CSV = TEMPLATE_HEADERS.join(',') + '\r\n';
export const TEMPLATE_FILENAME = 'sermon-bank-template.csv';
export type MatchStatus = 'new' | 'matched' | 'duplicate' | 'error';

type MatchInput = { proposed_title: string | null; proposed_date: string | null; proposed_place: string | null; parse_outcome: string; review_flags_json?: string };
/** Flags that make a row an error: it is staged as invalid and can never be approved. */
const REJECTING_FLAGS = ['invalid_date', 'duplicate_in_file'];
const errorReason = (r: MatchInput) => !r.proposed_title ? 'missing_title' : !r.proposed_place ? 'missing_place' : REJECTING_FLAGS.find(f => r.review_flags_json?.includes(JSON.stringify(f))) ?? 'invalid_row';
/**
 * Resolve rows against the library. A row matches when its title (titleKey) and its place both match records that
 * already exist: the place by display name or alias, the sermon by having a preaching at that place. A title alone never
 * matches. A matched row whose sermon already has a preaching at that place on the row's date is a duplicate. With several
 * candidates one that has the date wins, otherwise the oldest sermon, so the answer is stable.
 */
type Resolution = { placeId: string | null; sermonId: string | null; duplicate: boolean };
const NONE: Resolution = { placeId: null, sermonId: null, duplicate: false };
async function findMatches(c: Ctx, items: MatchInput[]): Promise<Resolution[]> {
  const wanted = items.filter(i => i.parse_outcome === 'parsed' && i.proposed_title && i.proposed_place);
  if (!wanted.length) return items.map(() => NONE);
  const w = c.workspaceId;
  const [places, aliases] = await Promise.all([
    c.env.DB.prepare('SELECT id, display_name AS name FROM places WHERE workspace_id = ?').bind(w).all<{id:string;name:string}>(),
    c.env.DB.prepare('SELECT place_id AS id, alias AS name FROM place_aliases WHERE workspace_id = ?').bind(w).all<{id:string;name:string}>()
  ]);
  const placeByName = new Map<string, string>();
  for (const p of [...aliases.results, ...places.results]) placeByName.set(placeKey(p.name), p.id);
  const placeIds = [...new Set(wanted.map(i => placeByName.get(placeKey(i.proposed_place!))).filter((x): x is string => !!x))];
  if (!placeIds.length) return items.map(() => NONE);
  const candidates = await c.env.DB.prepare(`SELECT e.place_id, s.id, s.title, e.preached_on FROM sermons s JOIN preaching_events e ON e.workspace_id = s.workspace_id AND e.sermon_id = s.id WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND e.place_id IN (SELECT value FROM json_each(?)) ORDER BY s.created_at, s.id`).bind(w, JSON.stringify(placeIds)).all<{place_id:string;id:string;title:string;preached_on:string|null}>();
  // place + title -> sermons (oldest first) -> the dates they were preached there
  const index = new Map<string, Map<string, Set<string>>>();
  for (const cand of candidates.results) {
    const key = JSON.stringify([cand.place_id, titleKey(cand.title)]);
    const sermons = index.get(key) ?? index.set(key, new Map()).get(key)!;
    const dates = sermons.get(cand.id) ?? sermons.set(cand.id, new Set()).get(cand.id)!;
    if (cand.preached_on) dates.add(cand.preached_on);
  }
  return items.map(i => {
    if (i.parse_outcome !== 'parsed' || !i.proposed_title || !i.proposed_place) return NONE;
    const placeId = placeByName.get(placeKey(i.proposed_place)) ?? null;
    const sermons = placeId ? index.get(JSON.stringify([placeId, titleKey(i.proposed_title)])) : undefined;
    if (!placeId || !sermons) return { placeId, sermonId: null, duplicate: false };
    const dated = i.proposed_date ? [...sermons].find(([, dates]) => dates.has(i.proposed_date!)) : undefined;
    return { placeId, sermonId: (dated ?? [...sermons][0])[0], duplicate: !!dated };
  });
}
const placeKey = (name: string) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

type Classified = { match: MatchStatus; reason: string; sermonId: string | null; placeId: string | null };
/** Approved rows report how they landed; every other row is matched against the library as it stands now. */
function classify(r: MatchInput & { status: string; approval_kind: string | null; sermon_id: string | null; place_id: string | null }, found: Resolution): Classified {
  if (r.parse_outcome !== 'parsed' || !r.proposed_title || !r.proposed_place) return { match: 'error', reason: errorReason(r), sermonId: null, placeId: null };
  if (r.status === 'approved') {
    if (r.approval_kind === 'attached') return { match: 'matched', reason: 'title_and_place', sermonId: r.sermon_id, placeId: r.place_id };
    if (r.approval_kind === 'duplicate') return { match: 'duplicate', reason: 'title_place_date', sermonId: r.sermon_id, placeId: r.place_id };
    return { match: 'new', reason: 'created_by_import', sermonId: null, placeId: r.place_id };
  }
  if (found.sermonId) return { match: found.duplicate ? 'duplicate' : 'matched', reason: found.duplicate ? 'title_place_date' : 'title_and_place', sermonId: found.sermonId, placeId: found.placeId };
  return { match: 'new', reason: found.placeId ? 'no_sermon_at_place' : 'unknown_place', sermonId: null, placeId: found.placeId };
}

export async function template(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  const headers = noStoreHeaders();
  headers.set('content-type', 'text/csv; charset=utf-8');
  headers.set('content-disposition', `attachment; filename="${TEMPLATE_FILENAME}"`);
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
    if (item.proposed_title && item.proposed_date && place && signatures.has(signature) && !flags.includes('duplicate_in_file')) flags.push('duplicate_in_file');
    if (item.proposed_title && item.proposed_date && place) {
      const candidates = await c.env.DB.prepare(`SELECT s.title FROM preaching_events e JOIN sermons s ON s.workspace_id=e.workspace_id AND s.id=e.sermon_id JOIN places p ON p.workspace_id=e.workspace_id AND p.id=e.place_id WHERE e.workspace_id=? AND e.preached_on=? AND (p.display_name=? COLLATE NOCASE OR EXISTS (SELECT 1 FROM place_aliases a WHERE a.workspace_id=p.workspace_id AND a.place_id=p.id AND a.alias=? COLLATE NOCASE))`).bind(c.workspaceId,item.proposed_date,place,place).all<{title:string}>();
      const duplicate = candidates.results.some(e => titleKey(e.title) === titleKey(item.proposed_title));
      if (signatures.has(signature) || duplicate) flags.push('suspected_duplicate_event');
      signatures.add(signature);
    }
    statements.push(c.env.DB.prepare(`INSERT INTO import_review_rows(id,workspace_id,batch_id,source_sheet,source_row,source_hash,original_values_json,proposed_title,proposed_date,proposed_place,parse_outcome,review_flags_json,proposed_details_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),c.workspaceId,id,item.source_tab,item.source_row,item.id,JSON.stringify(item.raw),item.proposed_title,item.proposed_date,item.proposed_place,item.proposed_title && item.proposed_place && !flags.some(f => REJECTING_FLAGS.includes(f)) ? 'parsed' : 'invalid',JSON.stringify(flags),item.details ? JSON.stringify(item.details) : null));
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
  const list = await c.env.DB.prepare('SELECT proposed_title,proposed_date,proposed_place,parse_outcome,review_flags_json,status,approval_kind,sermon_id,place_id FROM import_review_rows WHERE workspace_id=? AND batch_id=?').bind(c.workspaceId,c.params.batchId).all<Row>();
  const matches = await findMatches(c, list.results);
  const tally = { new: 0, matched: 0, duplicate: 0, error: 0 };
  list.results.forEach((r, i) => { tally[classify(r, matches[i]).match]++; });
  return reply(200, { ...base, ...tally });
}

export async function rows(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  if (!await batch(c)) return notFound();
  const result = await c.env.DB.prepare(`SELECT id,source_sheet,source_row,source_hash,proposed_title,proposed_date,proposed_place,parse_outcome,review_flags_json,status,attested_at,approval_kind,sermon_id,place_id FROM import_review_rows WHERE workspace_id=? AND batch_id=? ORDER BY source_row`).bind(c.workspaceId,c.params.batchId).all<Row>();
  const matches = await findMatches(c, result.results);
  return reply(200,{rows: result.results.map((r, i) => {
    const { match, reason, sermonId, placeId } = classify(r, matches[i]);
    return {
      id: r.id, source_sheet: r.source_sheet, source_row: r.source_row, source_hash: r.source_hash,
      proposed_title: r.proposed_title, proposed_date: r.proposed_date, proposed_place: r.proposed_place,
      parse_outcome: r.parse_outcome, status: r.status, attested_at: r.attested_at, flags: JSON.parse(r.review_flags_json),
      match, match_reason: reason, matched_place_id: placeId,
      matched_sermon_id: match === 'matched' || match === 'duplicate' ? sermonId : null
    };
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

const RAW_DATE = "COALESCE(json_extract(proposed_details_json,'$.raw_date'),json_extract(original_values_json,'$[0]'))";
const precision = (date: string | null) => date ? (date.endsWith('-01') ? 'needs_review' : 'exact') : 'unknown';
function detailsOf(r: Row): Details {
  try { return r.proposed_details_json ? JSON.parse(r.proposed_details_json) as Details : {}; } catch { return {}; }
}

export async function approve(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  const r = await row(c); if (!r) return notFound();
  if (r.status === 'approved') return reply(200,{approved:true,created:false});
  // A row without a title or a place is an error row: it can never be approved, whatever its stored outcome.
  if (r.status !== 'attested' || r.parse_outcome !== 'parsed' || !r.proposed_title || !r.proposed_place || REJECTING_FLAGS.some(f => r.review_flags_json.includes(JSON.stringify(f)))) throw new Conflict('invalid_row_state');
  const sermon = crypto.randomUUID(), event = crypto.randomUUID(), place = crypto.randomUUID();
  const w = c.workspaceId;
  const [found] = await findMatches(c, [r]);
  if (found.sermonId && found.placeId) return found.duplicate ? approveDuplicate(c, r, found.sermonId, found.placeId) : approveMatched(c, r, { sermonId: found.sermonId, placeId: found.placeId }, event);
  const details = detailsOf(r);
  const refs = details.scripture ?? [];
  const stmts = [c.env.DB.prepare("UPDATE import_review_rows SET status='approved',approval_kind='created',sermon_id=?,event_id=? WHERE workspace_id=? AND id=? AND status='attested'").bind(sermon,event,w,r.id)];
  const claimed = "EXISTS (SELECT 1 FROM import_review_rows WHERE workspace_id=? AND id=? AND status='approved' AND sermon_id=?)";
  stmts.push(c.env.DB.prepare(`INSERT INTO places(id,workspace_id,display_name,city,country,source_import_row_id) SELECT ?,?,?,?,?,? WHERE ${claimed} AND NOT EXISTS (SELECT 1 FROM places WHERE workspace_id=? AND display_name=? COLLATE NOCASE) AND NOT EXISTS (SELECT 1 FROM place_aliases WHERE workspace_id=? AND alias=? COLLATE NOCASE)`).bind(place,w,r.proposed_place,details.city ?? null,details.country ?? null,r.id,w,r.id,sermon,w,r.proposed_place,w,r.proposed_place));
  stmts.push(c.env.DB.prepare(`INSERT INTO sermons(id,workspace_id,title,scripture_passage,series_name,source_import_row_id) SELECT ?,?,?,?,?,? WHERE ${claimed}`).bind(sermon,w,r.proposed_title,refs.join('; ') || null,details.series ?? null,r.id,w,r.id,sermon));
  refs.forEach((text, position) => stmts.push(c.env.DB.prepare(`INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM sermons WHERE workspace_id=? AND id=? AND source_import_row_id=?)`).bind(w,sermon,position,text,w,sermon,r.id)));
  if (details.link) stmts.push(c.env.DB.prepare(`INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,source_url) SELECT ?,?,?,?,'external',? WHERE EXISTS (SELECT 1 FROM sermons WHERE workspace_id=? AND id=? AND source_import_row_id=?)`).bind(crypto.randomUUID(),w,sermon,IMPORTED_LINK_LABEL,details.link,w,sermon,r.id));
  stmts.push(c.env.DB.prepare(`UPDATE import_review_rows SET place_id=COALESCE((SELECT id FROM places WHERE workspace_id=? AND display_name=? COLLATE NOCASE),(SELECT place_id FROM place_aliases WHERE workspace_id=? AND alias=? COLLATE NOCASE)) WHERE workspace_id=? AND id=? AND sermon_id=?`).bind(w,r.proposed_place,w,r.proposed_place,w,r.id,sermon));
  stmts.push(c.env.DB.prepare(`INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,raw_date,date_precision,source_import_row_id) SELECT ?,?,?,place_id,?,${RAW_DATE},?,? FROM import_review_rows WHERE workspace_id=? AND id=? AND status='approved' AND sermon_id=?`).bind(event,w,sermon,r.proposed_date,precision(r.proposed_date),r.id,w,r.id,sermon));
  stmts.push(auditStatement(c,'import.approve','import_row',r.id,{},true));
  const result = await c.env.DB.batch(stmts);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  return reply(200,{approved:true,created:true});
}

/** The sermon and place already exist: the row only adds one preaching to that sermon. Nothing else is created. */
async function approveMatched(c: Ctx, r: Row, { sermonId, placeId }: { sermonId: string; placeId: string }, event: string): Promise<Response> {
  const w = c.workspaceId;
  const result = await c.env.DB.batch([
    // Also refuses if a preaching on this date appeared since the review was read, so the row never adds a duplicate.
    c.env.DB.prepare("UPDATE import_review_rows SET status='approved',approval_kind='attached',sermon_id=?,event_id=?,place_id=? WHERE workspace_id=? AND id=? AND status='attested' AND EXISTS (SELECT 1 FROM sermons WHERE workspace_id=? AND id=? AND deleted_at IS NULL) AND EXISTS (SELECT 1 FROM places WHERE workspace_id=? AND id=?) AND (proposed_date IS NULL OR NOT EXISTS (SELECT 1 FROM preaching_events WHERE workspace_id=? AND sermon_id=? AND place_id=? AND preached_on=proposed_date))").bind(sermonId,event,placeId,w,r.id,w,sermonId,w,placeId,w,sermonId,placeId),
    c.env.DB.prepare(`INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,raw_date,date_precision,source_import_row_id) SELECT ?,?,?,place_id,?,${RAW_DATE},?,id FROM import_review_rows WHERE workspace_id=? AND id=? AND status='approved' AND event_id=?`).bind(event,w,sermonId,r.proposed_date,precision(r.proposed_date),w,r.id,event),
    auditStatement(c,'import.approve','import_row',r.id,{matched_sermon_id:sermonId},true)
  ]);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  return reply(200,{approved:true,created:true,matched:true,sermon_id:sermonId});
}

/** The preaching is already saved (same sermon, place and date): the row is approved and skipped, and adds nothing. */
async function approveDuplicate(c: Ctx, r: Row, sermonId: string, placeId: string): Promise<Response> {
  const w = c.workspaceId;
  const result = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE import_review_rows SET status='approved',approval_kind='duplicate',sermon_id=?,event_id=NULL,place_id=? WHERE workspace_id=? AND id=? AND status='attested' AND EXISTS (SELECT 1 FROM sermons WHERE workspace_id=? AND id=? AND deleted_at IS NULL) AND EXISTS (SELECT 1 FROM preaching_events WHERE workspace_id=? AND sermon_id=? AND place_id=? AND preached_on=proposed_date)").bind(sermonId,placeId,w,r.id,w,sermonId,w,sermonId,placeId),
    auditStatement(c,'import.approve','import_row',r.id,{matched_sermon_id:sermonId,duplicate:true},true)
  ]);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  return reply(200,{approved:true,created:false,matched:true,duplicate:true,sermon_id:sermonId});
}

export async function rollback(c: Ctx): Promise<Response> {
  const denied = importer(c); if (denied) return denied;
  const r = await row(c); if (!r) return notFound();
  if (r.status === 'rolled_back') return reply(200,{rolled_back:true});
  if (!['approved','rollback_conflict'].includes(r.status)) throw new Conflict('invalid_row_state');
  const w = c.workspaceId;
  if (r.approval_kind === 'duplicate') {
    // The row added nothing, so there is nothing to remove.
    const out = await c.env.DB.batch([
      c.env.DB.prepare("UPDATE import_review_rows SET status='rolled_back' WHERE workspace_id=? AND id=? AND status IN ('approved','rollback_conflict')").bind(w,r.id),
      auditStatement(c,'import.rollback','import_row',r.id,{},true)
    ]);
    if (!changes(out[0])) throw new Conflict('invalid_row_state');
    return reply(200,{rolled_back:true, conflict:false});
  }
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
  // What the import itself wrote onto the sermon (scripture references, an imported link) does not block the rollback.
  const imported = detailsOf(r);
  const safe = `EXISTS (SELECT 1 FROM sermons s WHERE s.workspace_id=? AND s.id=? AND s.source_import_row_id=? AND s.updated_at IS NULL AND s.archived_at IS NULL AND s.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM sermon_versions v WHERE v.workspace_id=s.workspace_id AND v.sermon_id=s.id AND NOT (?=1 AND v.source_type='external' AND v.label='${IMPORTED_LINK_LABEL}' AND v.updated_at IS NULL)) AND NOT EXISTS (SELECT 1 FROM sermon_scripture_refs x WHERE x.workspace_id=s.workspace_id AND x.sermon_id=s.id AND x.reference_text NOT IN (SELECT value FROM json_each(?))) AND NOT EXISTS (SELECT 1 FROM preaching_events x WHERE x.workspace_id=s.workspace_id AND x.sermon_id=s.id AND x.id<>?)) AND EXISTS (SELECT 1 FROM preaching_events e WHERE e.workspace_id=? AND e.id=? AND e.source_import_row_id=? AND e.updated_at IS NULL) AND NOT EXISTS (SELECT 1 FROM places p WHERE p.workspace_id=? AND p.id=? AND p.source_import_row_id=? AND (p.updated_at IS NOT NULL OR EXISTS (SELECT 1 FROM place_aliases a WHERE a.workspace_id=p.workspace_id AND a.place_id=p.id) OR EXISTS (SELECT 1 FROM preaching_events e WHERE e.workspace_id=p.workspace_id AND e.place_id=p.id AND e.id<>?)))`;
  const result = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE import_review_rows SET status=CASE WHEN ${safe} THEN 'rolled_back' ELSE 'rollback_conflict' END WHERE workspace_id=? AND id=? AND status IN ('approved','rollback_conflict')`).bind(w,r.sermon_id,r.id,imported.link ? 1 : 0,JSON.stringify(imported.scripture ?? []),r.event_id,w,r.event_id,r.id,w,r.place_id,r.id,r.event_id,w,r.id),
    c.env.DB.prepare("DELETE FROM preaching_events WHERE workspace_id=? AND id=? AND EXISTS (SELECT 1 FROM import_review_rows WHERE id=? AND workspace_id=? AND status='rolled_back')").bind(w,r.event_id,r.id,w),
    c.env.DB.prepare("DELETE FROM sermons WHERE workspace_id=? AND id=? AND EXISTS (SELECT 1 FROM import_review_rows WHERE id=? AND workspace_id=? AND status='rolled_back')").bind(w,r.sermon_id,r.id,w),
    c.env.DB.prepare("DELETE FROM places WHERE workspace_id=? AND id=? AND source_import_row_id=? AND EXISTS (SELECT 1 FROM import_review_rows WHERE id=? AND workspace_id=? AND status='rolled_back')").bind(w,r.place_id,r.id,r.id,w),
    auditStatement(c,'import.rollback','import_row',r.id)
  ]);
  if (!changes(result[0])) throw new Conflict('invalid_row_state');
  const updated = await row(c);
  return reply(200,{rolled_back:updated?.status === 'rolled_back', conflict:updated?.status === 'rollback_conflict'});
}
