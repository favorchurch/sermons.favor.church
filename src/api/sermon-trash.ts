/**
 * Trash for soft-deleted sermons. The list shows what DELETE /sermons/:id hid, and undelete brings it back by
 * clearing deleted_at. Nothing else is touched: tags_json and sermon_tags rows are never written here, so a
 * sermon returns with its tags. Merged-away sermons are also hidden through deleted_at but belong to an active
 * merge (undo it with unmerge), so they are neither listed nor undeletable.
 */
import { can, reply } from '../auth/security.ts';
import { auditStatement, changes, Conflict, intParam, notFound, type Ctx } from './http.ts';

/** The sermon is the source of a merge that has not been undone. */
const MERGED_AWAY = `EXISTS (SELECT 1 FROM sermon_merges m
  WHERE m.workspace_id = s.workspace_id AND m.source_sermon_id = s.id AND m.unmerged_at IS NULL)`;

type TrashRow = {
  sermon_id: string; title: string; refs_json: string; deleted_at: string; preaching_count: number; place_names_json: string;
  deleted_by_account_id: string | null; deleted_by_name: string | null;
};

/**
 * GET /trash: Owner, Admin and Editor (a Viewer gets 403; the route layer only guards writes). Soft-deleted
 * sermons, most recently deleted first, `limit` 1-100 (default 50) and `offset`. `total` counts every listed sermon.
 * `deleted_by` is the actor of the sermon's latest sermon.delete audit row, null when there is none or its actor is gone.
 */
export async function listTrash(c: Ctx): Promise<Response> {
  if (!can(c.role, 'edit')) return reply(403, { error: 'forbidden' });
  const limit = intParam(c.url, 'limit', 50, 1, 100), offset = intParam(c.url, 'offset', 0, 0, 100000);
  const where = `s.workspace_id = ? AND s.deleted_at IS NOT NULL AND NOT ${MERGED_AWAY}`;
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(`SELECT s.id AS sermon_id, s.title, s.deleted_at, a.id AS deleted_by_account_id, a.display_name AS deleted_by_name,
        (SELECT json_group_array(reference_text) FROM (SELECT r.reference_text FROM sermon_scripture_refs r
          WHERE r.workspace_id = s.workspace_id AND r.sermon_id = s.id ORDER BY r.position)) AS refs_json,
        (SELECT COUNT(*) FROM preaching_events e WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id) AS preaching_count,
        (SELECT json_group_array(name) FROM (SELECT DISTINCT p.display_name AS name FROM preaching_events e
          JOIN places p ON p.workspace_id = e.workspace_id AND p.id = e.place_id
          WHERE e.workspace_id = s.workspace_id AND e.sermon_id = s.id ORDER BY p.display_name COLLATE NOCASE, p.display_name)) AS place_names_json
      FROM sermons s
      LEFT JOIN user_accounts a ON a.id = (SELECT x.actor_account_id FROM audit_events x
        WHERE x.workspace_id = s.workspace_id AND x.action = 'sermon.delete' AND x.target_type = 'sermon' AND x.target_id = s.id
        ORDER BY x.created_at DESC, x.rowid DESC LIMIT 1)
      WHERE ${where} ORDER BY s.deleted_at DESC, s.id DESC LIMIT ? OFFSET ?`)
      .bind(c.workspaceId, limit, offset).all<TrashRow>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM sermons s WHERE ${where}`).bind(c.workspaceId).first<{ n: number }>()
  ]);
  const sermons = (rows.results || []).map(r => ({
    sermon_id: r.sermon_id, title: r.title, scripture_references: JSON.parse(r.refs_json) as string[], deleted_at: r.deleted_at,
    deleted_by: r.deleted_by_account_id ? { account_id: r.deleted_by_account_id, display_name: r.deleted_by_name } : null,
    preaching_count: r.preaching_count, place_names: JSON.parse(r.place_names_json) as string[]
  }));
  return reply(200, { sermons, total: total?.n ?? 0, limit, offset });
}

/**
 * POST /sermons/:sermonId/undelete: Owner, Admin and Editor (route level). A sermon that is not deleted is
 * 409 not_deleted. A merged-away id never reaches this handler (the route layer answers 409 sermon_merged).
 */
export async function undeleteSermon(c: Ctx): Promise<Response> {
  const id = c.params.sermonId;
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermons AS s SET deleted_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NOT NULL AND NOT ${MERGED_AWAY}`).bind(c.workspaceId, id),
    auditStatement(c, 'sermon.undelete', 'sermon', id, {}, true)
  ]);
  if (changes(results[0]) === 1) return reply(200, { sermon_id: id, deleted: false });
  const row = await c.env.DB.prepare('SELECT deleted_at FROM sermons WHERE workspace_id = ? AND id = ?')
    .bind(c.workspaceId, id).first<{ deleted_at: string | null }>();
  if (!row) return notFound();
  // Still deleted but not undeletable: it was merged away after the route layer looked.
  throw new Conflict(row.deleted_at === null ? 'not_deleted' : 'sermon_merged');
}
