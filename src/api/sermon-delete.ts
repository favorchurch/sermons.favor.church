/** Soft delete for sermons. Merged-away ids are refused at the route layer with 409 sermon_merged. */
import { reply } from '../auth/security.ts';
import { auditStatement, changes, notFound, type Ctx } from './http.ts';

/** DELETE /sermons/:sermonId: Owner, Admin and Editor (route level). Sets deleted_at without removing rows. */
export async function deleteSermon(c: Ctx): Promise<Response> {
  const id = c.params.sermonId;
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`).bind(c.workspaceId, id),
    auditStatement(c, 'sermon.delete', 'sermon', id, {}, true)
  ]);
  if (changes(results[0]) !== 1) return notFound();
  return reply(200, { sermon_id: id, deleted: true });
}
