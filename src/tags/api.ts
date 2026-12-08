/**
 * Tag routes (see docs/tags.md). Reads: any member. Writes: Owner, Admin and Editor (the route table refuses Viewers
 * before a handler runs). Every id is workspace-scoped; a missing, foreign, deleted or merged-away sermon is a 404
 * (a merged-away id is answered by the alias layer before it gets here).
 */
import { reply } from '../auth/security.ts';
import { Conflict, Invalid, changes, notFound, readBody, type Ctx } from '../api/http.ts';
import { MAX_TAGS, tagKeys, tagName } from './names.ts';
import { ACTIVE, addTagStatements, hideTagStatements, removeTagStatements, type TagStatus } from './store.ts';
import { TEXT_LIMITS, suggestTags } from './suggest.ts';

type SermonTagRow = { id: string; name: string; status: TagStatus };

async function liveSermon(c: Ctx) {
  return c.env.DB.prepare(`SELECT id, title, series_name, description FROM sermons WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`)
    .bind(c.workspaceId, c.params.sermonId).first<{ id: string; title: string; series_name: string | null; description: string | null }>();
}

/** Every tag row of the sermon, in any state. */
async function sermonRows(c: Ctx): Promise<(SermonTagRow & { position: number })[]> {
  const rows = await c.env.DB.prepare(`SELECT t.id, t.name, st.status, st.position FROM sermon_tags st
    JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
    WHERE st.workspace_id = ? AND st.sermon_id = ? ORDER BY st.position, st.rowid`)
    .bind(c.workspaceId, c.params.sermonId).all<SermonTagRow & { position: number }>();
  return rows.results || [];
}

const isActive = (status: TagStatus) => status === 'manual' || status === 'accepted';
const activeDto = (rows: SermonTagRow[]) => rows.filter(r => isActive(r.status)).map(({ id, name, status }) => ({ id, name, status }));

/** GET /sermons/:sermonId/tags: the active tags (manual and accepted). */
export async function listSermonTags(c: Ctx): Promise<Response> {
  if (!(await liveSermon(c))) return notFound();
  return reply(200, { tags: activeDto(await sermonRows(c)), limit: MAX_TAGS });
}

/** GET /workspaces/:id/tags: the workspace vocabulary, most used first. Names no live sermon uses are not listed. */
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

/** GET /sermons/:sermonId/tag-suggestions: up to 8 phrases from the sermon's own text. Writes nothing. */
export async function suggestForSermon(c: Ctx): Promise<Response> {
  const sermon = await liveSermon(c);
  if (!sermon) return notFound();
  const [rows, notes, vocab] = await Promise.all([
    sermonRows(c),
    c.env.DB.prepare(`SELECT substr(body, 1, ${TEXT_LIMITS.notes}) AS body FROM note_texts WHERE workspace_id = ? AND sermon_id = ?
      ORDER BY version_id LIMIT 5`).bind(c.workspaceId, sermon.id).all<{ body: string }>(),
    vocabulary(c, 2000)
  ]);
  const exclude = new Set<string>();
  for (const row of rows) { const { key, ascii } = tagKeys(row.name); exclude.add(key); exclude.add(ascii); }
  const suggestions = suggestTags(
    { title: sermon.title, series: sermon.series_name, description: sermon.description, notes: (notes.results || []).map(n => n.body) },
    vocab, exclude);
  return reply(200, { suggestions });
}

/** The row of this sermon that has the given name (matched by folded key, either folding), if any. */
function rowNamed(rows: SermonTagRow[], name: string): SermonTagRow | undefined {
  const wanted = tagKeys(name);
  return rows.find(r => { const k = tagKeys(r.name); return k.key === wanted.key || k.ascii === wanted.ascii || k.key === wanted.ascii || k.ascii === wanted.key; });
}

const tagDto = ({ id, name, status }: SermonTagRow) => ({ id, name, status });

async function activate(c: Ctx, status: 'manual' | 'accepted'): Promise<Response> {
  const body = await readBody(c.request, ['name']);
  const name = tagName(body.name);
  if (!(await liveSermon(c))) return notFound();
  const rows = await sermonRows(c);
  const found = rowNamed(rows, name);
  if (found && isActive(found.status)) return reply(200, { created: false, tag: tagDto(found), tags: activeDto(rows) });
  if (rows.filter(r => isActive(r.status)).length >= MAX_TAGS) throw new Invalid('tags', 'tag_limit');
  const results = await c.env.DB.batch(addTagStatements(c, c.params.sermonId, name, status));
  const created = changes(results[1]) === 1;
  const after = await sermonRows(c);
  const now = rowNamed(after, name);
  if (now && isActive(now.status)) return reply(created ? 201 : 200, { created, tag: tagDto(now), tags: activeDto(after) });
  // Nothing was written: the sermon went away or another request filled it to the limit.
  if (!(await liveSermon(c))) return notFound();
  throw new Invalid('tags', 'tag_limit');
}

/** POST /sermons/:sermonId/tags {name}: add a tag by hand. */
export const addSermonTag = (c: Ctx) => activate(c, 'manual');

/** POST /sermons/:sermonId/tag-suggestions/accept {name}: accept a suggestion. */
export const acceptSuggestion = (c: Ctx) => activate(c, 'accepted');

/** POST /sermons/:sermonId/tag-suggestions/hide {name}: never suggest this name for this sermon again. */
export async function hideSuggestion(c: Ctx): Promise<Response> {
  const body = await readBody(c.request, ['name']);
  const name = tagName(body.name);
  if (!(await liveSermon(c))) return notFound();
  const found = rowNamed(await sermonRows(c), name);
  if (found && isActive(found.status)) throw new Conflict('already_tagged');
  if (found) return reply(200, { hidden: true, changed: false });
  const results = await c.env.DB.batch(hideTagStatements(c, c.params.sermonId, name));
  if (changes(results[1]) !== 1 && !(await liveSermon(c))) return notFound();
  return reply(200, { hidden: true, changed: changes(results[1]) === 1 });
}

/** DELETE /sermons/:sermonId/tags/:tagId: take a tag off. The name is not suggested again for this sermon. */
export async function removeSermonTag(c: Ctx): Promise<Response> {
  if (!(await liveSermon(c))) return notFound();
  const row = (await sermonRows(c)).find(r => r.id === c.params.tagId && isActive(r.status));
  if (!row) return notFound();
  const results = await c.env.DB.batch(removeTagStatements(c, c.params.sermonId, row.id));
  if (changes(results[0]) !== 1) return notFound();
  return reply(200, { removed: true, tags: activeDto(await sermonRows(c)) });
}
