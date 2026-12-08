/**
 * Tag writes as D1 statements. Every write is a guarded statement list meant for one db.batch: the sermon must be
 * live, a sermon never holds more than 20 active (manual or accepted) tags, and sermons.tags_json is rebuilt from
 * the model in the same batch. Numbered parameters: ?1 workspace, ?2 sermon.
 */
import { auditStatement, type Ctx } from '../api/http.ts';
import { MAX_TAGS, tagKeys } from './names.ts';

export type TagStatus = 'manual' | 'accepted' | 'hidden' | 'removed';
export const ACTIVE = "'manual','accepted'";

/** Id of the workspace tag a name resolves to, given the parameter numbers of workspace, key and ascii key. */
const tagIdOf = (w: string, key: string, ascii: string) =>
  `(SELECT id FROM tags WHERE workspace_id = ${w} AND name_key IN (${key}, ${ascii}) ORDER BY name_key = ${key} DESC LIMIT 1)`;

/** Creates the workspace tag for a name only when no tag has that name_key. */
export function ensureTag(c: Ctx, name: string): D1PreparedStatement {
  const { key, ascii } = tagKeys(name);
  return c.env.DB.prepare(`INSERT INTO tags(id, workspace_id, name, name_key)
    SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM tags WHERE workspace_id = ?2 AND name_key IN (?4, ?5))
    ON CONFLICT(workspace_id, name_key) DO NOTHING`).bind(crypto.randomUUID(), c.workspaceId, name, key, ascii);
}

/** JSON array of the sermon's active tag names in position order. */
const activeNames = (w: string, s: string) => `(SELECT COALESCE(json_group_array(name), '[]') FROM (
    SELECT t.name AS name FROM sermon_tags st JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
    WHERE st.workspace_id = ${w} AND st.sermon_id = ${s} AND st.status IN (${ACTIVE}) ORDER BY st.position, st.rowid))`;

/** Rebuilds sermons.tags_json for one sermon. `guard` (SQL using ?3 and up) restricts when it may run. */
export function syncTagsJson(c: Ctx, sermonId: string, guard = '', guardArgs: unknown[] = []): D1PreparedStatement {
  return c.env.DB.prepare(`UPDATE sermons SET tags_json = ${activeNames('?1', '?2')}, updated_at = CURRENT_TIMESTAMP
    WHERE workspace_id = ?1 AND id = ?2 AND tags_json <> ${activeNames('?1', '?2')}${guard}`).bind(c.workspaceId, sermonId, ...guardArgs);
}

/** Audit row tied to the statement before it (changes() = 1). Ids and a status only, never the tag name. */
function tagAudit(c: Ctx, action: string, sermonId: string, name: string, status: TagStatus): D1PreparedStatement {
  const { key, ascii } = tagKeys(name);
  return c.env.DB.prepare(`INSERT INTO audit_events(id, workspace_id, actor_account_id, action, target_type, target_id, details_json)
    SELECT ?1, ?2, ?3, ?4, 'sermon', ?5, json_object('tag_id', ${tagIdOf('?2', '?6', '?7')}, 'status', ?8) WHERE changes() = 1`)
    .bind(crypto.randomUUID(), c.workspaceId, c.actorId, action, sermonId, key, ascii, status);
}

const liveSermon = "EXISTS (SELECT 1 FROM sermons WHERE workspace_id = ?1 AND id = ?2 AND deleted_at IS NULL)";

/** Insert or reactivate a tag on a sermon as manual or accepted. An already active tag is left alone (changes() = 0). */
function activate(c: Ctx, sermonId: string, name: string, status: 'manual' | 'accepted'): D1PreparedStatement {
  const { key, ascii } = tagKeys(name);
  const tag = tagIdOf('?1', '?3', '?4');
  return c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
    SELECT ?1, ?2, ${tag}, ?5, (SELECT COALESCE(MAX(position), -1) + 1 FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2)
    WHERE ${tag} IS NOT NULL AND ${liveSermon}
      AND (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND status IN (${ACTIVE}) AND tag_id <> ${tag}) < ${MAX_TAGS}
    ON CONFLICT(workspace_id, sermon_id, tag_id) DO UPDATE SET status = excluded.status, position = excluded.position,
      merge_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE sermon_tags.status IN ('hidden','removed')`)
    .bind(c.workspaceId, sermonId, key, ascii, status);
}

/** Add (manual) or accept (accepted) a tag by name. The write is statement index 1. */
export function addTagStatements(c: Ctx, sermonId: string, name: string, status: 'manual' | 'accepted'): D1PreparedStatement[] {
  return [
    ensureTag(c, name), activate(c, sermonId, name, status),
    tagAudit(c, status === 'manual' ? 'sermon.tag.add' : 'sermon.tag.accept', sermonId, name, status),
    syncTagsJson(c, sermonId)
  ];
}

/** Dismiss a suggestion for this sermon. A name the sermon already has any row for is left as it is. Write is index 1. */
export function hideTagStatements(c: Ctx, sermonId: string, name: string): D1PreparedStatement[] {
  const { key, ascii } = tagKeys(name);
  const tag = tagIdOf('?1', '?3', '?4');
  return [
    ensureTag(c, name),
    c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
      SELECT ?1, ?2, ${tag}, 'hidden', (SELECT COALESCE(MAX(position), -1) + 1 FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2)
      WHERE ${tag} IS NOT NULL AND ${liveSermon}
      ON CONFLICT(workspace_id, sermon_id, tag_id) DO NOTHING`).bind(c.workspaceId, sermonId, key, ascii),
    tagAudit(c, 'sermon.tag.hide', sermonId, name, 'hidden'),
    syncTagsJson(c, sermonId)
  ];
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
 * Make a sermon's active tags exactly `names` (already validated, deduplicated, at most 20), in that order. Tags
 * dropped from the list become 'removed'; hidden or removed ones listed again become manual; active ones keep their
 * status. Used by sermon create and PATCH, whose own audit row covers it.
 */
export function replaceTagStatements(c: Ctx, sermonId: string, names: string[]): D1PreparedStatement[] {
  const keys = names.flatMap(name => { const k = tagKeys(name); return [k.key, k.ascii]; });
  return [
    ...names.map(name => ensureTag(c, name)),
    c.env.DB.prepare(`UPDATE sermon_tags SET status = 'removed', merge_id = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ?1 AND sermon_id = ?2 AND status IN (${ACTIVE})
        AND tag_id NOT IN (SELECT id FROM tags WHERE workspace_id = ?1 AND name_key IN (SELECT value FROM json_each(?3)))`)
      .bind(c.workspaceId, sermonId, JSON.stringify(keys)),
    ...names.map((name, position) => {
      const { key, ascii } = tagKeys(name);
      const tag = tagIdOf('?1', '?3', '?4');
      return c.env.DB.prepare(`INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
        SELECT ?1, ?2, ${tag}, 'manual', ?5 WHERE ${tag} IS NOT NULL AND ${liveSermon}
          AND (SELECT COUNT(*) FROM sermon_tags WHERE workspace_id = ?1 AND sermon_id = ?2 AND status IN (${ACTIVE}) AND tag_id <> ${tag}) < ${MAX_TAGS}
        ON CONFLICT(workspace_id, sermon_id, tag_id) DO UPDATE SET position = excluded.position,
          merge_id = CASE WHEN sermon_tags.status IN ('hidden','removed') THEN NULL ELSE sermon_tags.merge_id END,
          status = CASE WHEN sermon_tags.status IN ('hidden','removed') THEN 'manual' ELSE sermon_tags.status END,
          updated_at = CURRENT_TIMESTAMP`).bind(c.workspaceId, sermonId, key, ascii, position);
    }),
    syncTagsJson(c, sermonId)
  ];
}

// ---- Sermon merge and unmerge ----

const mergeActive = "EXISTS (SELECT 1 FROM sermon_merges m WHERE m.workspace_id = ?1 AND m.id = ?4 AND m.unmerged_at IS NULL)";

/**
 * Copies the source's active tags onto the target for a merge (run after the merge row exists). Union by tag: a tag
 * the target has any row for (active, hidden or removed) is not copied, since the target's own choice stands. At
 * most 20 active tags result; the overflow stays on the source only. Copied rows carry the merge id. The merge's
 * audit row then records how many were copied and which tag ids were dropped.
 */
export function mergeTagStatements(c: Ctx, sourceId: string, targetId: string, mergeId: string): D1PreparedStatement[] {
  const db = c.env.DB, args = [c.workspaceId, sourceId, targetId, mergeId] as const;
  const missing = "NOT EXISTS (SELECT 1 FROM sermon_tags x WHERE x.workspace_id = ?1 AND x.sermon_id = ?3 AND x.tag_id = st.tag_id)";
  return [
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
