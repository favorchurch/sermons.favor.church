/**
 * Tag routes (see docs/tags.md). Reads: any member. Writes: Owner, Admin and Editor (the route table refuses Viewers
 * before a handler runs). Every id is workspace-scoped; a missing, foreign, deleted or merged-away sermon is a 404
 * (a merged-away id is answered by the alias layer before it gets here).
 */
import { reply } from '../auth/security.ts';
import { Conflict, Invalid, changes, notFound, readBody, type Ctx } from '../api/http.ts';
import { MAX_TAGS, tagKey, tagName } from './names.ts';
import {
  ACTIVE, addTagStatements, hideTagStatements, removeTagStatements, storeSuggestionStatements, type TagRef, type TagStatus
} from './store.ts';
import { TEXT_LIMITS, suggestTags, type Suggestion } from './suggest.ts';

type SermonTagRow = { id: string; name: string; status: TagStatus };

async function liveSermon(c: Ctx) {
  return c.env.DB.prepare(`SELECT id, title, series_name, description FROM sermons WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`)
    .bind(c.workspaceId, c.params.sermonId).first<{ id: string; title: string; series_name: string | null; description: string | null }>();
}

/** Every tag row of the sermon, in any state. */
async function sermonRows(c: Ctx): Promise<SermonTagRow[]> {
  const rows = await c.env.DB.prepare(`SELECT t.id, t.name, st.status FROM sermon_tags st
    JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
    WHERE st.workspace_id = ? AND st.sermon_id = ? ORDER BY st.position, st.rowid`)
    .bind(c.workspaceId, c.params.sermonId).all<SermonTagRow>();
  return rows.results || [];
}

const isActive = (status: TagStatus) => status === 'manual' || status === 'accepted';
const tagDto = ({ id, name, status }: SermonTagRow) => ({ id, name, status });
const activeDto = (rows: SermonTagRow[]) => rows.filter(r => isActive(r.status)).map(tagDto);

/** The row of this sermon for a reference (a name, matched by key, or a tag id), if any. */
const rowFor = (rows: SermonTagRow[], ref: TagRef): SermonTagRow | undefined =>
  rows.find(r => (ref.by === 'id' ? r.id === ref.id : tagKey(r.name) === tagKey(ref.name)));

/**
 * GET /sermons/:sermonId/tags: the active tags (manual and accepted), the tags hidden for this sermon, and the
 * suggestions for the sermon's text as it is now. Suggestions are computed on every read, so they are never stale
 * after a title, series, description or note change, and the read writes nothing. `id` is the workspace tag a
 * suggestion already has (an existing tag or a stored suggestion), null for a new word; accept and hide take it, or
 * the name through /tag-suggestions/accept and /hide. Stored suggestions (the note job's, DESIGN.md rule 25) that the
 * live computation does not return are listed after the computed ones, so each can still be added or hidden.
 */
export async function listSermonTags(c: Ctx): Promise<Response> {
  const sermon = await liveSermon(c);
  if (!sermon) return notFound();
  const rows = await sermonRows(c);
  const { suggestions, vocab } = await computeSuggestions(c, sermon, rows);
  return reply(200, {
    tags: activeDto(rows),
    suggested: withIds(withStored(suggestions, rows, vocab), [...rows, ...vocab]).map(({ tag_id, ...s }) => ({ id: tag_id, ...s })),
    hidden: rows.filter(r => r.status === 'hidden').map(({ id, name }) => ({ id, name })),
    limit: MAX_TAGS
  });
}

/** GET /tags: the workspace vocabulary, most used first. Names no live sermon uses are not listed. */
export async function listWorkspaceTags(c: Ctx): Promise<Response> {
  return reply(200, { tags: await vocabulary(c, 500) });
}

async function vocabulary(c: Ctx, limit: number) {
  const rows = await c.env.DB.prepare(`SELECT t.id, t.name, COUNT(*) AS uses FROM tags t
    JOIN sermon_tags st ON st.workspace_id = t.workspace_id AND st.tag_id = t.id AND st.status IN (${ACTIVE})
    JOIN sermons s ON s.workspace_id = st.workspace_id AND s.id = st.sermon_id AND s.deleted_at IS NULL
    WHERE t.workspace_id = ? GROUP BY t.id ORDER BY uses DESC, t.name_key, t.id LIMIT ?`)
    .bind(c.workspaceId, limit).all<{ id: string; name: string; uses: number }>();
  return rows.results || [];
}

/** The suggestions for the sermon, and the workspace vocabulary they were ranked against. */
async function computeSuggestions(c: Ctx, sermon: { id: string; title: string; series_name: string | null; description: string | null }, rows: SermonTagRow[]) {
  const [notes, vocab, scripture, places] = await Promise.all([
    c.env.DB.prepare(`SELECT substr(body, 1, ${TEXT_LIMITS.notes}) AS body FROM note_texts WHERE workspace_id = ? AND sermon_id = ?
      ORDER BY version_id LIMIT 5`).bind(c.workspaceId, sermon.id).all<{ body: string }>(),
    vocabulary(c, 2000),
    c.env.DB.prepare(`SELECT reference_text FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ? ORDER BY position LIMIT 20`)
      .bind(c.workspaceId, sermon.id).all<{ reference_text: string }>(),
    c.env.DB.prepare(`SELECT display_name AS name FROM places WHERE workspace_id = ?
      UNION SELECT alias FROM place_aliases WHERE workspace_id = ? LIMIT 2000`).bind(c.workspaceId, c.workspaceId).all<{ name: string }>()
  ]);
  // Stored suggestions are not decisions: only active, hidden and removed names are left out.
  const exclude = new Set(rows.filter(r => r.status !== 'suggested').map(r => tagKey(r.name)));
  const suggestions = suggestTags(
    { title: sermon.title, series: sermon.series_name, description: sermon.description, notes: (notes.results || []).map(n => n.body),
      scripture: (scripture.results || []).map(r => r.reference_text), places: (places.results || []).map(p => p.name) },
    vocab, exclude);
  return { suggestions, vocab };
}

/** The computed suggestions, then any stored 'suggested' row they do not already name (the note job stores these). */
function withStored(suggestions: Suggestion[], rows: SermonTagRow[], vocab: { name: string; uses: number }[]): Suggestion[] {
  const named = new Set(suggestions.map(s => tagKey(s.name)));
  const uses = new Map(vocab.map(t => [tagKey(t.name), t.uses]));
  const stored = rows.filter(r => r.status === 'suggested' && !named.has(tagKey(r.name)))
    .map(r => ({ name: r.name, existing: true, uses: uses.get(tagKey(r.name)) ?? 0 }));
  return [...suggestions, ...stored];
}

function withIds(suggestions: Suggestion[], known: { id: string; name: string }[]) {
  const ids = new Map(known.map(t => [tagKey(t.name), t.id]));
  return suggestions.map(s => ({ ...s, tag_id: ids.get(tagKey(s.name)) ?? null }));
}

/** GET /sermons/:sermonId/tag-suggestions: up to 8 phrases from the sermon's own text. Writes nothing. */
export async function suggestForSermon(c: Ctx): Promise<Response> {
  const sermon = await liveSermon(c);
  if (!sermon) return notFound();
  const rows = await sermonRows(c);
  const { suggestions, vocab } = await computeSuggestions(c, sermon, rows);
  return reply(200, { suggestions: withIds(withStored(suggestions, rows, vocab), [...rows, ...vocab]) });
}

/**
 * POST /sermons/:sermonId/tag-suggestions: compute the suggestions and store them as 'suggested' tag rows of this
 * sermon, so each has a tag id that accept and hide take. Previous undecided suggestions are replaced.
 */
export async function refreshSuggestions(c: Ctx): Promise<Response> {
  const sermon = await liveSermon(c);
  if (!sermon) return notFound();
  const { suggestions } = await computeSuggestions(c, sermon, await sermonRows(c));
  await c.env.DB.batch(storeSuggestionStatements(c, sermon.id, suggestions.map(s => s.name)));
  const after = await sermonRows(c);
  return reply(200, { suggestions: withIds(suggestions, after.filter(r => r.status === 'suggested')) });
}

/** The reference of a tag write: a name in the body, or (by id routes) a workspace tag id from the path. */
async function readRef(c: Ctx, byId: boolean): Promise<TagRef | Response> {
  if (!byId) return { by: 'name', name: tagName((await readBody(c.request, ['name'])).name) };
  const found = await c.env.DB.prepare('SELECT id FROM tags WHERE workspace_id = ? AND id = ?').bind(c.workspaceId, c.params.tagId).first<{ id: string }>();
  return found ? { by: 'id', id: found.id } : notFound();
}

async function activate(c: Ctx, status: 'manual' | 'accepted', byId: boolean): Promise<Response> {
  const ref = await readRef(c, byId);
  if (ref instanceof Response) return ref;
  if (!(await liveSermon(c))) return notFound();
  const rows = await sermonRows(c);
  const found = rowFor(rows, ref);
  if (found && isActive(found.status)) return reply(200, { created: false, tag: tagDto(found), tags: activeDto(rows) });
  if (rows.filter(r => isActive(r.status)).length >= MAX_TAGS) throw new Invalid('tags', 'tag_limit');
  const { statements, write } = addTagStatements(c, c.params.sermonId, ref, status);
  const created = changes((await c.env.DB.batch(statements))[write]) === 1;
  const after = await sermonRows(c);
  const now = rowFor(after, ref);
  if (now && isActive(now.status)) return reply(created ? 201 : 200, { created, tag: tagDto(now), tags: activeDto(after) });
  // Nothing was written: the sermon went away or another request filled it to the limit.
  if (!(await liveSermon(c))) return notFound();
  throw new Invalid('tags', 'tag_limit');
}

async function hide(c: Ctx, byId: boolean): Promise<Response> {
  const ref = await readRef(c, byId);
  if (ref instanceof Response) return ref;
  if (!(await liveSermon(c))) return notFound();
  const found = rowFor(await sermonRows(c), ref);
  if (found && isActive(found.status)) throw new Conflict('already_tagged');
  if (found && found.status !== 'suggested') return reply(200, { hidden: true, changed: false });
  const { statements, write } = hideTagStatements(c, c.params.sermonId, ref);
  const changed = changes((await c.env.DB.batch(statements))[write]) === 1;
  if (!changed && !(await liveSermon(c))) return notFound();
  return reply(200, { hidden: true, changed });
}

/** POST /sermons/:sermonId/tags {name}: add a tag by hand. */
export const addSermonTag = (c: Ctx) => activate(c, 'manual', false);

/** POST /sermons/:sermonId/tags/:tagId/accept: accept a suggestion (or any workspace tag) by its tag id. */
export const acceptTag = (c: Ctx) => activate(c, 'accepted', true);

/** POST /sermons/:sermonId/tags/:tagId/hide: never suggest this tag for this sermon again. */
export const hideTag = (c: Ctx) => hide(c, true);

/** POST /sermons/:sermonId/tag-suggestions/accept {name}: the same as accept, for a suggestion that has no tag id yet. */
export const acceptSuggestion = (c: Ctx) => activate(c, 'accepted', false);

/** POST /sermons/:sermonId/tag-suggestions/hide {name}: the same as hide, by name. */
export const hideSuggestion = (c: Ctx) => hide(c, false);

/** DELETE /sermons/:sermonId/tags/:tagId: take a tag off. The name is not suggested again for this sermon. */
export async function removeSermonTag(c: Ctx): Promise<Response> {
  if (!(await liveSermon(c))) return notFound();
  const row = (await sermonRows(c)).find(r => r.id === c.params.tagId && isActive(r.status));
  if (!row) return notFound();
  const results = await c.env.DB.batch(removeTagStatements(c, c.params.sermonId, row.id));
  if (changes(results[0]) !== 1) return notFound();
  return reply(200, { removed: true, tags: activeDto(await sermonRows(c)) });
}
