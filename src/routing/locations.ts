/** Permanent (308) redirects from legacy /locations paths to the hash-routed app shell. */
import { isUuid, noStoreHeaders } from '../auth/security.ts';

function permanentRedirect(location: string): Response {
  const headers = noStoreHeaders();
  headers.delete('content-type');
  headers.set('location', location);
  return new Response(null, { status: 308, headers });
}

/**
 * Redirects GET/HEAD /locations and /locations/* to /#/locations... with 308.
 * Merged place ids resolve to their target only when signed in as an active member of that workspace,
 * so signed-out callers never learn whether an id was merged or what it merged into.
 */
export async function legacyLocationsRedirect(
  request: Request,
  env: Env,
  pathname: string,
  getActorId: () => Promise<string | null>
): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (pathname !== '/locations' && !pathname.startsWith('/locations/')) return null;

  const parts = pathname.split('/').filter(Boolean);
  if (parts.length !== 2) return permanentRedirect('/#/locations');

  const tail = parts[1];
  if (tail === 'none') return permanentRedirect('/#/locations/none');
  if (!isUuid(tail)) return permanentRedirect('/#/locations');

  let targetId = tail.toLowerCase();
  const actorId = await getActorId();
  if (actorId) {
    const merged = await env.DB.prepare(`SELECT pm.target_place_id
      FROM place_merges pm
      JOIN workspace_memberships wm ON wm.workspace_id = pm.workspace_id
      JOIN workspaces w ON w.id = pm.workspace_id
      WHERE pm.source_place_id = ? AND wm.account_id = ?
        AND wm.accepted_at IS NOT NULL AND wm.revoked_at IS NULL AND w.deleted_at IS NULL
      LIMIT 1`).bind(targetId, actorId).first<{ target_place_id: string }>();
    if (merged) targetId = merged.target_place_id.toLowerCase();
  }
  return permanentRedirect(`/#/locations/${targetId}`);
}
