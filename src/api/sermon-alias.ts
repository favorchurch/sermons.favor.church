/**
 * Alias resolution for merged sermons. A sermon that was merged away keeps its id as an alias of the
 * surviving sermon (an active row in sermon_merges). Kept free of other API imports so routes, events and
 * the merge handlers can all use it without an import cycle.
 */

/** Longest chain followed. A merged-away sermon cannot be merged again, so real chains are short and never loop. */
const MAX_CHAIN = 50;

/**
 * The live sermon an id resolves to: the id itself when it is not an active alias, otherwise the end of its
 * merge chain (A merged into B, B merged into C resolves A to C). Scoped to the workspace, so an id from
 * another workspace resolves to itself and the caller's own lookup gives the usual bare 404.
 */
export async function resolveSermonAlias(env: Env, workspaceId: string, sermonId: string): Promise<string> {
  const row = await env.DB.prepare(`WITH RECURSIVE chain(id, depth) AS (
      SELECT ?2, 0
      UNION ALL
      SELECT m.target_sermon_id, chain.depth + 1 FROM chain
        JOIN sermon_merges m ON m.workspace_id = ?1 AND m.source_sermon_id = chain.id AND m.unmerged_at IS NULL
      WHERE chain.depth < ${MAX_CHAIN})
    SELECT id FROM chain ORDER BY depth DESC LIMIT 1`).bind(workspaceId, sermonId).first<{ id: string }>();
  return row?.id ?? sermonId;
}
