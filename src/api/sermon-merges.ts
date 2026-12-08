/**
 * Sermon merges: fold a duplicate sermon (source) into a surviving one (target) so one sermon carries every
 * preaching at every location. Nothing is deleted: the source row is hidden (sermons.deleted_at) and its id
 * becomes an alias that the router redirects to the survivor. The merge record holds exactly what moved, so an
 * unmerge can put it back. Every write below is one D1 batch (one transaction), guarded so a lost race or a
 * changed sermon moves nothing.
 */
import { isUuid, reply } from '../auth/security.ts';
import { Conflict, Invalid, auditStatement, changes, notFound, readBody, type Ctx } from './http.ts';
import { loadSermonDto } from './sermons.ts';
import { mergeTagStatements, unmergeTagStatements } from '../tags/store.ts';

const MAX_LABEL = 120;
const MAX_PLACE_IN_LABEL = 60;

type LiveSermon = { id: string; archived_at: string | null };
type MovedEvent = { id: string; place_id: string | null; preached_on: string | null; date_precision: string; version_id: string | null };
type MovedVersion = { id: string; label: string; new_label: string };
type MovedRef = { text: string; from_position: number; to_position: number };
/** The plan stored on the merge record: everything an unmerge needs. */
type StoredPlan = { versions: MovedVersion[]; events: string[]; references: MovedRef[] };

/** The rows the plan was computed from. The write only runs while the database still holds exactly these. */
type Basis = {
  source_versions: { id: string; label: string }[]; target_versions: { id: string; label: string }[];
  events: MovedEvent[]; source_refs: { position: number; text: string }[]; target_refs: { position: number; text: string }[];
};

type MergePlan = {
  versions: MovedVersion[]; events: MovedEvent[]; moved_refs: MovedRef[]; kept_refs: string[];
  note_text_count: number; basis: Basis;
};

type MergeRow = {
  id: string; source_sermon_id: string; target_sermon_id: string; plan_json: string;
  moved_version_count: number; moved_event_count: number; moved_reference_count: number;
  created_at: string; unmerged_at: string | null;
};

async function loadLive(c: Ctx, id: string): Promise<LiveSermon | null> {
  return c.env.DB.prepare(`SELECT id, archived_at FROM sermons WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`)
    .bind(c.workspaceId, id).first<LiveSermon>();
}

function dryRunFlag(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new Invalid('dry_run');
  return value;
}

/**
 * A label that does not collide (ignoring case) with anything in `taken`, built from the old label and the
 * location its version was preached at: "Original (Harbor Chapel)", then "... 2", "... 3". Deterministic for a
 * given order of versions, never overwrites, always within the 120 character label limit.
 */
function uniqueLabel(label: string, place: string | null, taken: Set<string>): string {
  const suffix = ' (' + (place ? place.slice(0, MAX_PLACE_IN_LABEL) : 'merged') + ')';
  const make = (extra: string) => {
    const tail = suffix + extra;
    return label.slice(0, Math.max(1, MAX_LABEL - tail.length)).trimEnd() + tail;
  };
  let candidate = make('');
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = make(' ' + n);
  taken.add(candidate.toLowerCase());
  return candidate;
}

async function buildMergePlan(c: Ctx, sourceId: string, targetId: string): Promise<MergePlan> {
  const db = c.env.DB, ws = c.workspaceId;
  const refs = (id: string) => db.prepare(`SELECT position, reference_text FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ? ORDER BY position`)
    .bind(ws, id).all<{ position: number; reference_text: string }>();
  const [versions, targetLabels, events, sourceRefs, targetRefs, notes] = await Promise.all([
    db.prepare(`SELECT v.id, v.label, (SELECT p.display_name FROM preaching_events e
        JOIN places p ON p.workspace_id = e.workspace_id AND p.id = e.place_id
        WHERE e.workspace_id = v.workspace_id AND e.version_id = v.id
        ORDER BY e.preached_on IS NULL, e.preached_on, e.id LIMIT 1) AS place_name
      FROM sermon_versions v WHERE v.workspace_id = ? AND v.sermon_id = ? ORDER BY v.created_at, v.id`)
      .bind(ws, sourceId).all<{ id: string; label: string; place_name: string | null }>(),
    db.prepare(`SELECT id, label FROM sermon_versions WHERE workspace_id = ? AND sermon_id = ?`).bind(ws, targetId).all<{ id: string; label: string }>(),
    db.prepare(`SELECT id, place_id, preached_on, date_precision, version_id FROM preaching_events
      WHERE workspace_id = ? AND sermon_id = ? ORDER BY preached_on IS NULL, preached_on, created_at, id`)
      .bind(ws, sourceId).all<MovedEvent>(),
    refs(sourceId), refs(targetId),
    db.prepare(`SELECT COUNT(*) AS n FROM note_texts WHERE workspace_id = ? AND sermon_id = ?`).bind(ws, sourceId).first<{ n: number }>()
  ]);
  const sourceVersions = versions.results || [];
  // Every label in play is reserved up front, so a new label can collide with neither the target's nor a sibling's.
  const taken = new Set<string>([...(targetLabels.results || []).map(r => r.label), ...sourceVersions.map(v => v.label)].map(l => l.toLowerCase()));
  const targetKeys = new Set((targetRefs.results || []).map(r => r.reference_text.toLowerCase()));
  const clash = new Set((targetLabels.results || []).map(r => r.label.toLowerCase()));
  const movedVersions = sourceVersions.map(v => ({
    id: v.id, label: v.label, new_label: clash.has(v.label.toLowerCase()) ? uniqueLabel(v.label, v.place_name, taken) : v.label
  }));
  let next = (targetRefs.results || []).reduce((top, r) => Math.max(top, r.position + 1), 0);
  const movedRefs: MovedRef[] = [], keptRefs: string[] = [];
  for (const ref of sourceRefs.results || []) {
    const key = ref.reference_text.toLowerCase();
    if (targetKeys.has(key)) { keptRefs.push(ref.reference_text); continue; }
    targetKeys.add(key);
    movedRefs.push({ text: ref.reference_text, from_position: ref.position, to_position: next++ });
  }
  return {
    versions: movedVersions, events: events.results || [], moved_refs: movedRefs, kept_refs: keptRefs,
    note_text_count: notes?.n ?? 0,
    basis: {
      source_versions: sourceVersions.map(v => ({ id: v.id, label: v.label })), target_versions: targetLabels.results || [],
      events: events.results || [],
      source_refs: (sourceRefs.results || []).map(r => ({ position: r.position, text: r.reference_text })),
      target_refs: (targetRefs.results || []).map(r => ({ position: r.position, text: r.reference_text }))
    }
  };
}

function mergePlanDto(sourceId: string, targetId: string, plan: MergePlan) {
  return {
    source_sermon_id: sourceId, target_sermon_id: targetId,
    versions_to_move: plan.versions.map(v => ({ id: v.id, label: v.label, new_label: v.new_label, renamed: v.new_label !== v.label })),
    events_to_move: plan.events,
    references_to_move: plan.moved_refs.map(r => ({ text: r.text, position: r.to_position })),
    references_kept_on_source: plan.kept_refs,
    note_texts_to_move: plan.note_text_count
  };
}

/**
 * Re-derives the target's scripture_passage (the references joined in order, as the sermon API writes it) after
 * references moved in or out, and stamps updated_at. Numbered parameters: 1 moved count, 2 workspace, 3 sermon, 4 merge.
 * `undo` selects the merge row's state the statement requires: still active (merge) or unmerged (unmerge).
 */
const passageUpdate = (c: Ctx, moved: number, sermonId: string, mergeId: string, undo: boolean) => c.env.DB.prepare(`UPDATE sermons SET updated_at = CURRENT_TIMESTAMP,
    scripture_passage = CASE WHEN ?1 = 0 THEN scripture_passage ELSE (SELECT group_concat(reference_text, '; ') FROM (
      SELECT reference_text FROM sermon_scripture_refs WHERE workspace_id = ?2 AND sermon_id = ?3 ORDER BY position)) END
  WHERE workspace_id = ?2 AND id = ?3 AND EXISTS (SELECT 1 FROM sermon_merges m WHERE m.workspace_id = ?2 AND m.id = ?4
    AND m.unmerged_at IS ${undo ? 'NOT NULL' : 'NULL'})`).bind(moved, c.workspaceId, sermonId, mergeId);

/**
 * SQL that holds only while a sermon's rows are exactly the rows the plan was read from: the same number, and
 * every one equal by value to an entry of the stored basis (?10, JSON). Row counts alone would pass after a row
 * was replaced or edited, so ids and the fields the plan depends on are compared as well.
 */
const rowsUnchanged = (table: string, sermonParam: string, path: string, columns: Record<string, string>) => {
  const same = Object.entries(columns).map(([col, key]) => `r.${col} IS json_extract(j.value, '$.${key}')`).join(' AND ');
  const planned = `json_array_length(?10, '$.${path}')`;
  return `(SELECT COUNT(*) FROM ${table} r WHERE r.workspace_id = ?2 AND r.sermon_id = ${sermonParam}) = ${planned}
    AND (SELECT COUNT(*) FROM ${table} r JOIN json_each(?10, '$.${path}') j ON ${same}
      WHERE r.workspace_id = ?2 AND r.sermon_id = ${sermonParam}) = ${planned}`;
};

/** POST /sermons/:sermonId/merge {target_sermon_id, dry_run?}: Editor and above (route level). */
export async function mergeSermon(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['target_sermon_id', 'dry_run']);
  const dryRun = dryRunFlag(body.dry_run);
  if (!isUuid(body.target_sermon_id)) throw new Invalid('target_sermon_id');
  const targetId = body.target_sermon_id as string, sourceId = c.params.sermonId;
  if (targetId === sourceId) throw new Invalid('target_sermon_id', 'same_sermon');
  // Missing, foreign and already-merged-away ids all give the bare 404.
  const source = await loadLive(c, sourceId), target = await loadLive(c, targetId);
  if (!source || !target) return notFound();
  if (target.archived_at) throw new Conflict('target_archived');
  const plan = await buildMergePlan(c, sourceId, targetId);
  const dto = mergePlanDto(sourceId, targetId, plan);
  if (dryRun) return reply(200, { dry_run: true, ...dto });

  const db = c.env.DB, ws = c.workspaceId, mergeId = crypto.randomUUID();
  const stored: StoredPlan = { versions: plan.versions, events: plan.events.map(e => e.id), references: plan.moved_refs };
  // Every statement after the insert only acts while the merge row exists, so the guard in the insert leaves
  // everything untouched when the source or target rows differ from the ones the plan was read from.
  const merged = `EXISTS (SELECT 1 FROM sermon_merges m WHERE m.workspace_id = ? AND m.id = ?)`;
  const guard = [ws, mergeId] as const;
  const results = await db.batch([
    db.prepare('PRAGMA defer_foreign_keys = ON').bind(),
    db.prepare(`INSERT INTO sermon_merges(id, workspace_id, source_sermon_id, target_sermon_id, merged_by_account_id, plan_json,
        moved_version_count, moved_event_count, moved_reference_count)
      SELECT ?1, ?2, s.id, t.id, ?3, ?4, ?5, ?6, ?7
      FROM sermons s JOIN sermons t ON t.workspace_id = s.workspace_id AND t.id = ?8 AND t.deleted_at IS NULL AND t.archived_at IS NULL
      WHERE s.workspace_id = ?2 AND s.id = ?9 AND s.deleted_at IS NULL
        AND ${rowsUnchanged('sermon_versions', '?9', 'source_versions', { id: 'id', label: 'label' })}
        AND ${rowsUnchanged('sermon_versions', '?8', 'target_versions', { id: 'id', label: 'label' })}
        AND ${rowsUnchanged('preaching_events', '?9', 'events', {
          id: 'id', place_id: 'place_id', preached_on: 'preached_on', date_precision: 'date_precision', version_id: 'version_id'
        })}
        AND ${rowsUnchanged('sermon_scripture_refs', '?9', 'source_refs', { position: 'position', reference_text: 'text' })}
        AND ${rowsUnchanged('sermon_scripture_refs', '?8', 'target_refs', { position: 'position', reference_text: 'text' })}`)
      .bind(mergeId, ws, c.actorId, JSON.stringify(stored), plan.versions.length, plan.events.length, plan.moved_refs.length,
        targetId, sourceId, JSON.stringify(plan.basis)),
    auditStatement(c, 'sermon.merge', 'sermon', targetId, {
      merge_id: mergeId, source_sermon_id: sourceId, moved_versions: plan.versions.length,
      moved_events: plan.events.length, moved_references: plan.moved_refs.length
    }, true),
    db.prepare(`UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND ${merged}`).bind(ws, sourceId, ...guard),
    // A colliding label is renamed while the version is still on the source, where it is unique.
    ...plan.versions.filter(v => v.new_label !== v.label).map(v =>
      db.prepare(`UPDATE sermon_versions SET label = ? WHERE workspace_id = ? AND id = ? AND sermon_id = ? AND ${merged}`)
        .bind(v.new_label, ws, v.id, sourceId, ...guard)),
    db.prepare(`UPDATE sermon_versions SET sermon_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND sermon_id = ? AND ${merged}`).bind(targetId, ws, sourceId, ...guard),
    db.prepare(`UPDATE note_texts SET sermon_id = ? WHERE workspace_id = ? AND sermon_id = ? AND ${merged}`).bind(targetId, ws, sourceId, ...guard),
    db.prepare(`UPDATE preaching_events SET sermon_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND sermon_id = ? AND ${merged}`).bind(targetId, ws, sourceId, ...guard),
    ...plan.moved_refs.map(r =>
      db.prepare(`UPDATE sermon_scripture_refs SET sermon_id = ?, position = ?
        WHERE workspace_id = ? AND sermon_id = ? AND position = ? AND ${merged}`)
        .bind(targetId, r.to_position, ws, sourceId, r.from_position, ...guard)),
    passageUpdate(c, plan.moved_refs.length, targetId, mergeId, false),
    // Active tags are copied (not moved) so the source keeps its own; see docs/tags.md.
    ...mergeTagStatements(c, sourceId, targetId, mergeId)
  ]);
  if (changes(results[1]) !== 1) throw new Conflict('sermon_changed');
  return reply(200, { merged: true, merge_id: mergeId, ...dto, target: await loadSermonDto(c, targetId) });
}

async function loadMerge(c: Ctx, id: string): Promise<MergeRow | null> {
  return c.env.DB.prepare(`SELECT id, source_sermon_id, target_sermon_id, plan_json, moved_version_count, moved_event_count,
      moved_reference_count, created_at, unmerged_at FROM sermon_merges WHERE workspace_id = ? AND id = ?`)
    .bind(c.workspaceId, id).first<MergeRow>();
}

/** GET /sermon-merges/:mergeId: the record of one merge (any member). */
export async function getSermonMerge(c: Ctx): Promise<Response> {
  const merge = await loadMerge(c, c.params.mergeId);
  if (!merge) return notFound();
  const plan = JSON.parse(merge.plan_json) as StoredPlan;
  return reply(200, {
    id: merge.id, source_sermon_id: merge.source_sermon_id, target_sermon_id: merge.target_sermon_id,
    created_at: merge.created_at, unmerged_at: merge.unmerged_at, active: merge.unmerged_at === null,
    moved_version_count: merge.moved_version_count, moved_event_count: merge.moved_event_count,
    moved_reference_count: merge.moved_reference_count,
    renamed_versions: plan.versions.filter(v => v.new_label !== v.label).map(v => ({ version_id: v.id, from: v.label, to: v.new_label }))
  });
}

/** What an unmerge can put back. Rows edited since the merge are left where they are rather than forced. */
async function buildUnmergePlan(c: Ctx, merge: MergeRow) {
  const db = c.env.DB, ws = c.workspaceId, sourceId = merge.source_sermon_id, targetId = merge.target_sermon_id;
  const stored = JSON.parse(merge.plan_json) as StoredPlan;
  const [versions, events, referencing, targetRefs, sourceRefs] = await Promise.all([
    db.prepare(`SELECT id, label FROM sermon_versions WHERE workspace_id = ? AND sermon_id = ? AND id IN (SELECT value FROM json_each(?))`)
      .bind(ws, targetId, JSON.stringify(stored.versions.map(v => v.id))).all<{ id: string; label: string }>(),
    db.prepare(`SELECT id, version_id FROM preaching_events WHERE workspace_id = ? AND sermon_id = ? AND id IN (SELECT value FROM json_each(?))`)
      .bind(ws, targetId, JSON.stringify(stored.events)).all<{ id: string; version_id: string | null }>(),
    db.prepare(`SELECT id, version_id FROM preaching_events WHERE workspace_id = ? AND sermon_id = ? AND version_id IN (SELECT value FROM json_each(?))`)
      .bind(ws, targetId, JSON.stringify(stored.versions.map(v => v.id))).all<{ id: string; version_id: string }>(),
    db.prepare(`SELECT position, reference_text FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ?`)
      .bind(ws, targetId).all<{ position: number; reference_text: string }>(),
    db.prepare(`SELECT position FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ?`)
      .bind(ws, sourceId).all<{ position: number }>()
  ]);
  const labelNow = new Map((versions.results || []).map(v => [v.id, v.label]));
  const movable = events.results || [];
  // A version goes back only when every event that points at it goes back with it, and an event goes back only
  // when its version does (or it has none). Anything else stays on the survivor, which keeps every reference valid.
  const versionBack = new Set(labelNow.keys());
  let eventBack = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    eventBack = new Set(movable.filter(e => !e.version_id || versionBack.has(e.version_id)).map(e => e.id));
    for (const e of referencing.results || []) {
      if (!eventBack.has(e.id) && versionBack.delete(e.version_id)) changed = true;
    }
  }
  const sourcePositions = new Set((sourceRefs.results || []).map(r => r.position));
  const targetHas = new Set((targetRefs.results || []).map(r => r.position + '\u0000' + r.reference_text));
  return {
    versions: stored.versions.filter(v => versionBack.has(v.id)).map(v => ({
      id: v.id, label: labelNow.get(v.id)!, new_label: v.new_label, restored_label: labelNow.get(v.id) === v.new_label ? v.label : labelNow.get(v.id)!
    })),
    versions_left: stored.versions.filter(v => !versionBack.has(v.id)).map(v => v.id),
    events: [...eventBack], events_left: movable.filter(e => !eventBack.has(e.id)).map(e => e.id),
    references: stored.references.filter(r => targetHas.has(r.to_position + '\u0000' + r.text) && !sourcePositions.has(r.from_position))
  };
}

/** POST /sermon-merges/:mergeId/unmerge {dry_run?}: Editor and above (route level). */
export async function unmergeSermon(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['dry_run']);
  const dryRun = dryRunFlag(body.dry_run);
  const merge = await loadMerge(c, c.params.mergeId);
  if (!merge) return notFound();
  if (merge.unmerged_at) throw new Conflict('already_unmerged');
  // The survivor must still be live: if it was merged away or deleted since, refuse before any write.
  if (!(await loadLive(c, merge.target_sermon_id))) {
    const mergedTarget = await c.env.DB.prepare(
      `SELECT 1 AS found FROM sermon_merges WHERE workspace_id = ? AND source_sermon_id = ? AND unmerged_at IS NULL`
    ).bind(c.workspaceId, merge.target_sermon_id).first();
    throw new Conflict(mergedTarget ? 'target_merged' : 'sermon_deleted');
  }
  const sourceDeleted = await c.env.DB.prepare(
    `SELECT 1 AS found FROM sermons s WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NOT NULL AND (
       datetime(s.deleted_at) > datetime(?, '+5 seconds') OR EXISTS (
         SELECT 1 FROM audit_events a WHERE a.workspace_id = s.workspace_id AND a.target_type = 'sermon'
           AND a.target_id = s.id AND a.action = 'sermon.delete' AND a.created_at >= ?
       )
     )`
  ).bind(c.workspaceId, merge.source_sermon_id, merge.created_at, merge.created_at).first();
  if (sourceDeleted) throw new Conflict('sermon_deleted');
  const plan = await buildUnmergePlan(c, merge);
  const dto = {
    merge_id: merge.id, source_sermon_id: merge.source_sermon_id, target_sermon_id: merge.target_sermon_id,
    versions_to_restore: plan.versions.map(v => ({ id: v.id, label: v.label, restored_label: v.restored_label })),
    versions_left_on_target: plan.versions_left, events_to_restore: plan.events, events_left_on_target: plan.events_left,
    references_to_restore: plan.references.map(r => ({ text: r.text, position: r.from_position }))
  };
  if (dryRun) return reply(200, { dry_run: true, ...dto });

  const db = c.env.DB, ws = c.workspaceId, sourceId = merge.source_sermon_id, targetId = merge.target_sermon_id;
  const undone = `EXISTS (SELECT 1 FROM sermon_merges m WHERE m.workspace_id = ? AND m.id = ? AND m.unmerged_at IS NOT NULL)`;
  const guard = [ws, merge.id] as const;
  const versionIds = JSON.stringify(plan.versions.map(v => v.id));
  const results = await db.batch([
    db.prepare('PRAGMA defer_foreign_keys = ON').bind(),
    db.prepare(`UPDATE sermon_merges SET unmerged_at = CURRENT_TIMESTAMP, unmerged_by_account_id = ?
      WHERE workspace_id = ? AND id = ? AND unmerged_at IS NULL
        AND EXISTS (SELECT 1 FROM sermons t WHERE t.workspace_id = ? AND t.id = ? AND t.deleted_at IS NULL)`)
      .bind(c.actorId, ws, merge.id, ws, targetId),
    auditStatement(c, 'sermon.unmerge', 'sermon', targetId, {
      merge_id: merge.id, source_sermon_id: sourceId, restored_versions: plan.versions.length,
      restored_events: plan.events.length, restored_references: plan.references.length
    }, true),
    db.prepare(`UPDATE sermons SET deleted_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND id = ? AND deleted_at IS NOT NULL AND ${undone}`).bind(ws, sourceId, ...guard),
    ...plan.versions.map(v =>
      db.prepare(`UPDATE sermon_versions SET sermon_id = ?, label = CASE WHEN label = ? THEN ? ELSE label END, updated_at = CURRENT_TIMESTAMP
        WHERE workspace_id = ? AND id = ? AND sermon_id = ? AND ${undone}`)
        .bind(sourceId, v.new_label, v.restored_label, ws, v.id, targetId, ...guard)),
    db.prepare(`UPDATE note_texts SET sermon_id = ? WHERE workspace_id = ? AND sermon_id = ?
      AND version_id IN (SELECT value FROM json_each(?)) AND ${undone}`).bind(sourceId, ws, targetId, versionIds, ...guard),
    db.prepare(`UPDATE preaching_events SET sermon_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND sermon_id = ? AND id IN (SELECT value FROM json_each(?)) AND ${undone}`)
      .bind(sourceId, ws, targetId, JSON.stringify(plan.events), ...guard),
    ...plan.references.map(r =>
      db.prepare(`UPDATE sermon_scripture_refs SET sermon_id = ?, position = ?
        WHERE workspace_id = ? AND sermon_id = ? AND position = ? AND reference_text = ? AND ${undone}`)
        .bind(sourceId, r.from_position, ws, targetId, r.to_position, r.text, ...guard)),
    passageUpdate(c, plan.references.length, targetId, merge.id, true),
    ...unmergeTagStatements(c, sourceId, targetId, merge.id)
  ]);
  if (changes(results[1]) !== 1) throw new Conflict('already_unmerged');
  return reply(200, { unmerged: true, ...dto, source: await loadSermonDto(c, sourceId), target: await loadSermonDto(c, targetId) });
}
