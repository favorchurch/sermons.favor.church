import type { Role } from './security.ts';
import { isUuid } from './security.ts';

export type Membership = { role: Role };

/** The actor's active, accepted role in one live workspace, or null. */
export async function membership(env: Env, workspaceId: string, actorId: string): Promise<Membership | null> {
  if (!isUuid(workspaceId)) return null;
  return env.DB.prepare(`SELECT wm.role FROM workspace_memberships wm
    JOIN workspaces w ON w.id = wm.workspace_id
    WHERE wm.workspace_id = ? AND wm.account_id = ? AND wm.accepted_at IS NOT NULL
      AND wm.revoked_at IS NULL AND w.deleted_at IS NULL`)
    .bind(workspaceId, actorId).first<Membership>();
}
