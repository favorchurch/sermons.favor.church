/**
 * Tag writes as D1 statements. Every write is a guarded statement list meant for one db.batch: the sermon must be
 * live, a sermon never holds more than 20 active (manual or accepted) tags, and sermons.tags_json is rebuilt from
 * the model in the same batch. Numbered parameters: ?1 workspace, ?2 sermon.
 */
import { auditStatement, type Ctx } from '../api/http.ts';
import { MAX_TAGS, tagKey } from './names.ts';

export type TagStatus = 'manual' | 'accepted' | 'suggested' | 'hidden' | 'removed';
export const ACTIVE = "'manual','accepted'";
/** States a person's decision may replace: the name is not currently a tag of the sermon. */
const INACTIVE = "'suggested','hidden','removed'";

/** A workspace tag, named by its (folded) name or by its id. */
export type TagRef = { by: 'name'; name: string } | { by: 'id'; id: string };
const refColumn = (ref: TagRef) => (ref.by === 'name' ? 'name_key' : 'id');
const refValue = (ref: TagRef) => (ref.by === 'name' ? tagKey(ref.name) : ref.id);
/** Id of the workspace tag a reference resolves to; `w` and `v` are the parameters holding workspace and value. */
const tagIdOf = (ref: TagRef, w: string, v: string) => `(SELECT id FROM tags WHERE workspace_id = ${w} AND ${refColumn(ref)} = ${v})`;

/** What a tag write needs of a request: the database and the workspace. The note job writes tags with no request. */
export type TagScope = Pick<Ctx, 'env' | 'workspaceId'>;

/** Creates the workspace tag for a name only when no tag has that name_key. */
export function ensureTag(c: TagScope, name: string): D1PreparedStatement {
  return c.env.DB.prepare(`INSERT INTO tags(id, workspace_id, name, name_key)
    SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM tags WHERE workspace_id = ?2 AND name_key = ?4)
    ON CONFLICT(workspace_id, name_key) DO NOTHING`).bind(crypto.randomUUID(), c.workspaceId, name, tagKey(name));
}

/** A batch of statements and the index of the one whose changes() says whether the write happened. */
export type TagBatch = { statements: D1PreparedStatement[]; write: number };
const forRef = (c: Ctx, ref: TagRef, statements: D1PreparedStatement[]): TagBatch =>
  ref.by === 'name' ? { statements: [ensureTag(c, ref.name), ...statements], write: 1 } : { statements, write: 0 };

/** JSON array of the sermon's active tag names in position order. */
const activeNames = (w: string, s: string) => `(SELECT COALESCE(json_group_array(name), '[]') FROM (
    SELECT t.name AS name FROM sermon_tags st JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
    WHERE st.workspace_id = ${w} AND st.sermon_id = ${s} AND st.status IN (${ACTIVE}) ORDER BY st.position, st.rowid))`;

/** Rebuilds sermons.tags_json for one sermon. `guard` (SQL using ?3 and up) restricts when it may run. */
export function syncTagsJson(c: TagScope, sermonId: string, guard = '', guardArgs: unknown[] = []): D1PreparedStatement {
  return c.env.DB.prepare(`UPDATE sermons SET tags_json = ${activeNames('?1', '?2')}, updated_at = CURRENT_TIMESTAMP
    WHERE workspace_id = ?1 AND id = ?2 AND tags_json <> ${activeNames('?1', '?2')}${guard}`).bind(c.workspaceId, sermonId, ...guardArgs);
}

/** Audit row tied to the statement before it (changes() = 1). Ids and a status only, never the tag name. */
function tagAudit(c: Ctx, action: string, sermonId: string, ref: TagRef, status: TagStatus): D1PreparedStatement {
  return c.env.DB.prepare(`INSERT INTO audit_events(id, workspace_id, actor_account_id, action, target_type, target_id, details_json)
    SELECT ?1, ?2, ?3, ?4, 'sermon', ?5, json_object('tag_id', ${tagIdOf(ref, '?2', '?6')}, 'status', ?7) WHERE changes() = 1`)
    .bind(crypto.randomUUID(), c.workspaceId, c.actorId, action, sermonId, refValue(ref), status);
}

const liveSermon = "EXISTS (SELECT 1 FROM sermons WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL)";
const nextPosition = "(SELECT COALESCE(MAX(position), -1) + 1 FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2)";

/** Add (manual) or accept (accepted) a tag. An already active tag is left alone (changes() = 0). */
export function addTagStatements(c: Ctx, sermonId: string, ref: TagRef, status: 'manual' | 'accepted'): TagBatch {
  const tag = tagIdOf(ref, '?1', '?3');
  return forRef(c, ref, [
    c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
      SELECT ?1, ?2, ${tag}, ?4, ${nextPosition}
      WHERE ${tag} IS NOT NULL AND ${liveSermon}
        AND (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND status IN (${ACTIVE}) AND tag_id <> ${tag}) < ${MAX_TAGS}
      ON CONFLICT(workspace_id, sermon_id, tag_id) DO UPDATE SET status = excluded.status, position = excluded.position,
        merge_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE sermon_tags.status IN (${INACTIVE})`)
      .bind(c.workspaceId, sermonId, refValue(ref), status),
    tagAudit(c, status === 'manual' ? 'sermon.tag.add' : 'sermon.tag.accept', sermonId, ref, status),
    syncTagsJson(c, sermonId)
  ]);
}

/**
 * Accept a generated tag (the note job) with no person acting: the tag is created if new and becomes 'accepted' unless
 * the sermon has any other row for it (active, hidden or removed: a decided name is never re-added; a stored
 * suggestion is promoted). `guard` (SQL using ?4 and up) can veto the write, e.g. a generated-removal record.
 * No audit row and no tags_json rebuild: the caller batches those once for all its tags.
 */
export function autoAcceptTagStatements(c: TagScope, sermonId: string, name: string, guard = '', guardArgs: unknown[] = []): D1PreparedStatement[] {
  const tag = tagIdOf({ by: 'name', name }, '?1', '?3');
  return [
    ensureTag(c, name),
    c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
      SELECT ?1, ?2, ${tag}, 'accepted', ${nextPosition}
      WHERE ${tag} IS NOT NULL AND ${liveSermon}
        AND (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND status IN (${ACTIVE}) AND tag_id <> ${tag}) < ${MAX_TAGS}${guard}
      ON CONFLICT(workspace_id, sermon_id, tag_id) DO UPDATE SET status = 'accepted', position = excluded.position,
        merge_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE sermon_tags.status = 'suggested'`)
      .bind(c.workspaceId, sermonId, tagKey(name), ...guardArgs)
  ];
}

/** Dismiss a suggestion for this sermon. A tag that is active or already removed is left as it is. */
export function hideTagStatements(c: Ctx, sermonId: string, ref: TagRef): TagBatch {
  const tag = tagIdOf(ref, '?1', '?3');
  return forRef(c, ref, [
    c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
      SELECT ?1, ?2, ${tag}, 'hidden', ${nextPosition} WHERE ${tag} IS NOT NULL AND ${liveSermon}
      ON CONFLICT(workspace_id, sermon_id, tag_id) DO UPDATE SET status = 'hidden', updated_at = CURRENT_TIMESTAMP
        WHERE sermon_tags.status = 'suggested'`).bind(c.workspaceId, sermonId, refValue(ref)),
    tagAudit(c, 'sermon.tag.hide', sermonId, ref, 'hidden'),
    syncTagsJson(c, sermonId)
  ]);
}

/** Take an active tag off a sermon; the row stays as 'removed' so the name is not suggested again. Write is index 0. */
export function removeTagStatements(c: Ctx, sermonId: string, tagId: string): D1PreparedStatement[] {
  return [
    c.env.DB.prepare(`UPDATE sermon_tags SET status = 'removed', merge_id = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ?1 AND sermon_id = ?2 AND tag_id = ?3 AND status IN (${ACTIVE}) AND ${liveSermon}`).bind(c.workspaceId, sermonId, tagId),
    auditStatement(c, 'sermon.tag.remove', 'sermon', sermonId, { tag_id: tagId }, true),
    syncTagsJson(c, sermonId)
  ];
}

/**
 * Store the current suggestions (names, best first) as 'suggested' rows: tags are created for new names, suggested
 * rows no longer in the list are dropped, and decided rows (active, hidden, removed) are never touched.
 */
export function storeSuggestionStatements(c: Ctx, sermonId: string, names: string[]): D1PreparedStatement[] {
  return [
    ...names.map(name => ensureTag(c, name)),
    c.env.DB.prepare(`DELETE FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND status = 'suggested'
      AND tag_id NOT IN (SELECT id FROM tags WHERE workspace_id = ?1 AND name_key IN (SELECT value FROM json_each(?3)))`)
      .bind(c.workspaceId, sermonId, JSON.stringify(names.map(tagKey))),
    ...names.map(name => c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
      SELECT ?1, ?2, ${tagIdOf({ by: 'name', name }, '?1', '?3')}, 'suggested', ${nextPosition}
      WHERE ${tagIdOf({ by: 'name', name }, '?1', '?3')} IS NOT NULL AND ${liveSermon}
      ON CONFLICT(workspace_id, sermon_id, tag_id) DO NOTHING`).bind(c.workspaceId, sermonId, tagKey(name)))
  ];
}

/**
 * Make a sermon's active tags exactly `names` (already validated, deduplicated, at most 20), in that order. Tags
 * dropped from the list become 'removed'; suggested, hidden or removed ones listed again become manual; active ones
 * keep their status. Used by sermon create and PATCH, whose own audit row covers it.
 */
export function replaceTagStatements(c: Ctx, sermonId: string, names: string[]): D1PreparedStatement[] {
  return [
    ...names.map(name => ensureTag(c, name)),
    c.env.DB.prepare(`UPDATE sermon_tags SET status = 'removed', merge_id = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ?1 AND sermon_id = ?2 AND status IN (${ACTIVE})
        AND tag_id NOT IN (SELECT id FROM tags WHERE workspace_id = ?1 AND name_key IN (SELECT value FROM json_each(?3)))`)
      .bind(c.workspaceId, sermonId, JSON.stringify(names.map(tagKey))),
    ...names.map((name, position) => {
      const tag = tagIdOf({ by: 'name', name }, '?1', '?3');
      return c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
        SELECT ?1, ?2, ${tag}, 'manual', ?4 WHERE ${tag} IS NOT NULL AND ${liveSermon}
          AND (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND status IN (${ACTIVE}) AND tag_id <> ${tag}) < ${MAX_TAGS}
        ON CONFLICT(workspace_id, sermon_id, tag_id) DO UPDATE SET position = excluded.position,
          merge_id = CASE WHEN sermon_tags.status IN (${INACTIVE}) THEN NULL ELSE sermon_tags.merge_id END,
          status = CASE WHEN sermon_tags.status IN (${INACTIVE}) THEN 'manual' ELSE sermon_tags.status END,
          updated_at = CURRENT_TIMESTAMP`).bind(c.workspaceId, sermonId, tagKey(name), position);
    }),
    syncTagsJson(c, sermonId)
  ];
}

// ---- Sermon merge and unmerge ----

const mergeActive = "EXISTS (SELECT 1 FROM sermon_merges m WHERE m.workspace_id = ?1 AND m.id = ?4 AND m.unmerged_at IS NULL)";

/**
 * Copies the source's active tags onto the target for a merge (run after the merge row exists). Union by tag: a tag
 * the target has a decided row for (active, hidden or removed) is not copied, since the target's own choice stands. At
 * most 20 active tags result; the overflow stays on the source only. Copied rows carry the merge id. The merge's
 * audit row then records how many were copied and which tag ids were dropped.
 */
export function mergeTagStatements(c: Ctx, sourceId: string, targetId: string, mergeId: string): D1PreparedStatement[] {
  const db = c.env.DB, args = [c.workspaceId, sourceId, targetId, mergeId] as const;
  const missing = "NOT EXISTS (SELECT 1 FROM sermon_tags x WHERE x.workspace_id = ?1 AND x.sermon_id = ?3 AND x.tag_id = st.tag_id)";
  return [
    // An undecided suggestion on the survivor gives way to the source's tag; it is regenerated on the next refresh.
    db.prepare(`DELETE FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?3 AND status = 'suggested' AND ${mergeActive}
      AND tag_id IN (SELECT st.tag_id FROM sermon_tags st WHERE st.workspace_id = ?1 AND st.sermon_id = ?2 AND st.status IN (${ACTIVE}))`)
      .bind(...args),
    db.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position, merge_id)
      SELECT ?1, ?3, st.tag_id, st.status,
        (SELECT COALESCE(MAX(position), -1) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?3)
          + ROW_NUMBER() OVER (ORDER BY st.position, st.rowid), ?4
      FROM sermon_tags st
      WHERE st.workspace_id = ?1 AND st.sermon_id = ?2 AND st.status IN (${ACTIVE}) AND ${missing} AND ${mergeActive}
      ORDER BY st.position, st.rowid
      LIMIT MAX(0, ${MAX_TAGS} - (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?3 AND status IN (${ACTIVE})))`)
      .bind(...args),
    syncTagsJson(c, targetId, ' AND EXISTS (SELECT 1 FROM sermon_merges m WHERE m.workspace_id = ?1 AND m.id = ?3 AND m.unmerged_at IS NULL)', [mergeId]),
    db.prepare(`UPDATE audit_events SET details_json = json_set(details_json,
        '$.tags_copied', (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?3 AND merge_id = ?4),
        '$.tags_dropped', (SELECT COUNT(*) FROM sermon_tags st WHERE st.workspace_id = ?1 AND st.sermon_id = ?2 AND st.status IN (${ACTIVE})
          AND ${missing}),
        '$.dropped_tag_ids', json((SELECT COALESCE(json_group_array(tag_id), '[]') FROM (
          SELECT st.tag_id FROM sermon_tags st WHERE st.workspace_id = ?1 AND st.sermon_id = ?2 AND st.status IN (${ACTIVE})
            AND ${missing} ORDER BY st.position, st.rowid)))
      ) WHERE workspace_id = ?1 AND action = 'sermon.merge' AND target_id = ?3 AND json_extract(details_json, '$.merge_id') = ?4
        AND EXISTS (SELECT 1 FROM sermon_tags st WHERE st.workspace_id = ?1 AND st.sermon_id = ?2 AND st.status IN (${ACTIVE}))`)
      .bind(...args)
  ];
}

/**
 * Undoes the tag part of a merge (run once the merge row is marked unmerged): removes exactly the rows the merge
 * copied that nobody has touched since, and rebuilds both sermons' tags_json from the model. The source's own tag
 * rows were never changed by the merge, so rebuilding its cache restores them.
 */
export function unmergeTagStatements(c: Ctx, sourceId: string, targetId: string, mergeId: string): D1PreparedStatement[] {
  const db = c.env.DB;
  // ?3 is the merge id in every statement below.
  const undone = 'EXISTS (SELECT 1 FROM sermon_merges m WHERE m.workspace_id = ?1 AND m.id = ?3 AND m.unmerged_at IS NOT NULL)';
  return [
    db.prepare(`UPDATE audit_events SET details_json = json_set(details_json, '$.tags_removed',
        (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND merge_id = ?3))
      WHERE workspace_id = ?1 AND action = 'sermon.unmerge' AND target_id = ?2 AND json_extract(details_json, '$.merge_id') = ?3
        AND ${undone} AND EXISTS (SELECT 1 FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND merge_id = ?3)`).bind(c.workspaceId, targetId, mergeId),
    db.prepare(`DELETE FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND merge_id = ?3 AND ${undone}`)
      .bind(c.workspaceId, targetId, mergeId),
    syncTagsJson(c, targetId, ` AND ${undone}`, [mergeId]),
    syncTagsJson(c, sourceId, ` AND ${undone}`, [mergeId])
  ];
}