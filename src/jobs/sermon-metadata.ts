/**
 * Suggests generated tags and adds Scripture references to a sermon without ever overwriting an owner's edits.
 *
 * Tags go through the tag model (src/tags/store.ts): a generated tag is only a 'suggested' sermon_tags row, which the
 * sermon page lists under Suggested tags. It becomes a tag only when an Owner, Admin or Editor clicks + Add (DESIGN.md
 * rule 25, Rico 2026-12-11 "Keep Add click"). A name the sermon already has a row for (active, suggested, hidden or
 * removed) is left alone, so a dismissed or removed tag is never suggested back. Scripture references are still added
 * directly; their generated marker lives in sermon_generated_metadata: a value the job added is 'applied', and when
 * the owner removes it the next run records 'removed' and it is never added again. Every write is a
 * single batch whose statements re-check the current rows themselves, so an owner edit that lands between the
 * read and the write is neither lost nor re-done.
 */
import { formatReference, extractReferences } from '../search/bible.ts';
import { MAX_TAGS, tagKey, tagName } from '../tags/names.ts';
import { ACTIVE, suggestTagStatements, type TagScope, type TagStatus } from '../tags/store.ts';

export const MAX_SERMON_REFERENCES = 20;

export type DetectedReference = { book: string; chapter: number; verseStart: number | null; verseEnd: number | null; count: number; first: number };

/** Where a bare "Mark 5" ends in a citation: punctuation, a line break or the end of the text, not more prose. */
const ENDS_CITATION = /^[ \t]*(?:[.,;:!?)\]"'”’]|\r?\n|$)/;

/**
 * Distinct references in the text, most cited first, then in order of appearance. A whole-chapter match such as
 * "Job 2" is also ordinary prose ("Job 2 weeks"), so it counts only when it is cited twice or ends like a citation;
 * a reference with verses always counts.
 */
export function detectReferences(text: string, limit: number): DetectedReference[] {
  const found = new Map<string, DetectedReference>();
  const all = extractReferences(text);
  const chapterCites = new Map<string, number>();
  for (const ref of all) if (ref.verseStart === null) chapterCites.set(ref.book + ref.chapter, (chapterCites.get(ref.book + ref.chapter) ?? 0) + 1);
  all.forEach((ref, index) => {
    if (ref.verseStart === null && (chapterCites.get(ref.book + ref.chapter) ?? 0) < 2 && !ENDS_CITATION.test(text.slice(ref.end))) return;
    const key = [ref.book, ref.chapter, ref.verseStart, ref.verseEnd].join('|');
    const entry = found.get(key);
    if (entry) entry.count++;
    else found.set(key, { book: ref.book, chapter: ref.chapter, verseStart: ref.verseStart, verseEnd: ref.verseEnd, count: 1, first: index });
  });
  return [...found.values()].sort((a, b) => b.count - a.count || a.first - b.first).slice(0, limit);
}

/** True when an existing reference text already holds the candidate: same chapter and the whole chapter or the verses. */
function covers(existing: string, candidate: DetectedReference): boolean {
  return extractReferences(existing).some(ref => ref.book === candidate.book && ref.chapter === candidate.chapter &&
    (ref.verseStart === null ||
      (candidate.verseStart !== null && ref.verseStart <= candidate.verseStart &&
        (ref.verseEnd ?? ref.verseStart) >= (candidate.verseEnd ?? candidate.verseStart))));
}

const lower = (value: string): string => value.toLowerCase();

/** A generated tag name in the tag model's form, or null when it is not a valid tag name. */
function asTagName(value: string): string | null {
  try { return tagName(value); } catch { return null; }
}

export async function applyGeneratedMetadata(db: D1Database, input: {
  workspaceId: string; sermonId: string; noteId: string; tags: string[]; references: DetectedReference[];
}): Promise<{ tags: number; references: number }> {
  const { workspaceId, sermonId } = input;
  const sermon = await db.prepare(`SELECT (SELECT json_group_array(reference_text) FROM (SELECT reference_text FROM sermon_scripture_refs
        WHERE workspace_id = s.workspace_id AND sermon_id = s.id ORDER BY position)) AS refs_json
    FROM sermons s WHERE s.workspace_id = ? AND s.id = ? AND s.deleted_at IS NULL`)
    .bind(workspaceId, sermonId).first<{ refs_json: string }>();
  if (!sermon) return { tags: 0, references: 0 };
  // Tags come from the tag model: active ones are on the sermon, hidden and removed ones are decisions to keep.
  const tagRows = await db.prepare(`SELECT t.name_key, st.status FROM sermon_tags st
      JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
    WHERE st.workspace_id = ? AND st.sermon_id = ?`).bind(workspaceId, sermonId).all<{ name_key: string; status: TagStatus }>();
  // Markers of sermons merged into this one count too: their references and tags moved here with the merge.
  const generated = await db.prepare(`SELECT sermon_id, kind, value, state FROM sermon_generated_metadata WHERE workspace_id = ?1 AND (sermon_id = ?2
      OR sermon_id IN (SELECT source_sermon_id FROM sermon_merges WHERE workspace_id = ?1 AND target_sermon_id = ?2 AND unmerged_at IS NULL))`)
    .bind(workspaceId, sermonId).all<{ sermon_id: string; kind: string; value: string; state: string }>();

  const rows = tagRows.results || [];
  const activeKeys = new Set(rows.filter(row => row.status === 'manual' || row.status === 'accepted').map(row => row.name_key));
  const decidedKeys = new Set(rows.filter(row => row.status === 'hidden' || row.status === 'removed').map(row => row.name_key));
  // Already offered: suggesting it again changes nothing, so it is neither written nor audited again.
  const suggestedKeys = new Set(rows.filter(row => row.status === 'suggested').map(row => row.name_key));
  const currentRefs = JSON.parse(sermon.refs_json) as string[];
  const refSet = new Set(currentRefs.map(lower));
  // Values that must not come back: removed already, or applied earlier and no longer on the sermon (removed just now).
  const markers = generated.results || [];
  const isOnSermon = (row: { kind: string; value: string }) => row.kind === 'tag' ? activeKeys.has(tagKey(row.value)) : refSet.has(lower(row.value));
  const blocked = new Set(markers.filter(row => row.state === 'removed' || !isOnSermon(row)).map(row => row.kind + '\u0000' + (row.kind === 'tag' ? tagKey(row.value) : lower(row.value))));
  const removedTags = markers.filter(row => row.sermon_id === sermonId && row.kind === 'tag' && row.state === 'applied' && !isOnSermon(row)).map(row => row.value);

  // Candidates already on the sermon (typed by the owner) are recorded as well, so that an owner who later removes
  // one is not overridden by the next job either.
  const tags: string[] = [], knownTags: string[] = [], seenTags = new Set<string>();
  for (const candidate of input.tags) {
    const tag = asTagName(candidate);
    if (!tag) continue;
    const key = tagKey(tag);
    if (blocked.has('tag\u0000' + key) || decidedKeys.has(key) || suggestedKeys.has(key) || seenTags.has(key)) continue;
    seenTags.add(key);
    if (activeKeys.has(key)) knownTags.push(tag);
    else if (tags.length < MAX_TAGS) tags.push(tag);
  }
  const references: string[] = [], knownReferences: string[] = [];
  for (const ref of input.references) {
    const text = formatReference(ref);
    if (blocked.has('reference\u0000' + lower(text)) || [...references, ...knownReferences].some(seen => lower(seen) === lower(text))) continue;
    if (refSet.has(lower(text)) || currentRefs.some(existing => covers(existing, ref))) knownReferences.push(text);
    else if (currentRefs.length + references.length < MAX_SERMON_REFERENCES) references.push(text);
  }

  const c = { env: { DB: db }, workspaceId } as TagScope;
  const onSermon = `EXISTS (SELECT 1 FROM sermon_tags st JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
    WHERE st.workspace_id = ? AND st.sermon_id = ? AND st.status IN (${ACTIVE}) AND t.name_key = ?)`;
  const markTag = (tag: string) => db.prepare(`INSERT OR IGNORE INTO sermon_generated_metadata(workspace_id, sermon_id, kind, value)
    SELECT ?, ?, 'tag', ? WHERE ${onSermon}`).bind(workspaceId, sermonId, tag, workspaceId, sermonId, tagKey(tag));
  const statements: D1PreparedStatement[] = [
    ...removedTags.map(value => db.prepare(`UPDATE sermon_generated_metadata SET state = 'removed' WHERE workspace_id = ? AND sermon_id = ? AND kind = 'tag'
      AND value = ? AND state = 'applied' AND NOT ${onSermon}`).bind(workspaceId, sermonId, value, workspaceId, sermonId, tagKey(value))),
    db.prepare(`UPDATE sermon_generated_metadata SET state = 'removed' WHERE workspace_id = ? AND sermon_id = ? AND kind = 'reference' AND state = 'applied'
      AND NOT EXISTS (SELECT 1 FROM sermon_scripture_refs r WHERE r.workspace_id = sermon_generated_metadata.workspace_id
        AND r.sermon_id = sermon_generated_metadata.sermon_id AND lower(r.reference_text) = lower(sermon_generated_metadata.value))`).bind(workspaceId, sermonId)
  ];
  for (const tag of tags) {
    statements.push(
      ...suggestTagStatements(c, sermonId, tag, ` AND NOT EXISTS (SELECT 1 FROM sermon_generated_metadata g WHERE g.workspace_id = ?1 AND g.sermon_id = ?2
        AND g.kind = 'tag' AND g.value = ?4 AND g.state = 'removed')`, [tag])
    );
  }
  for (const text of references) {
    statements.push(
      db.prepare(`INSERT INTO sermon_scripture_refs(workspace_id, sermon_id, position, reference_text)
        SELECT ?, ?, COALESCE((SELECT MAX(position) + 1 FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ?), 0), ?
        WHERE EXISTS (SELECT 1 FROM sermons WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL)
          AND (SELECT COUNT(*) FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ?) < ?
          AND NOT EXISTS (SELECT 1 FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ? AND lower(reference_text) = lower(?))
          AND NOT EXISTS (SELECT 1 FROM sermon_generated_metadata g WHERE g.workspace_id = ? AND g.sermon_id = ? AND g.kind = 'reference' AND g.value = ? AND g.state = 'removed')`)
        .bind(workspaceId, sermonId, workspaceId, sermonId, text, workspaceId, sermonId, workspaceId, sermonId, MAX_SERMON_REFERENCES,
          workspaceId, sermonId, text, workspaceId, sermonId, text),
      db.prepare(`INSERT OR IGNORE INTO sermon_generated_metadata(workspace_id, sermon_id, kind, value)
        SELECT ?, ?, 'reference', ? WHERE EXISTS (SELECT 1 FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ? AND lower(reference_text) = lower(?))`)
        .bind(workspaceId, sermonId, text, workspaceId, sermonId, text)
    );
  }
  for (const tag of knownTags) statements.push(markTag(tag));
  for (const text of knownReferences) {
    statements.push(db.prepare(`INSERT OR IGNORE INTO sermon_generated_metadata(workspace_id, sermon_id, kind, value)
      SELECT ?, ?, 'reference', ? WHERE EXISTS (SELECT 1 FROM sermons WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL)`)
      .bind(workspaceId, sermonId, text, workspaceId, sermonId));
  }
  if (references.length) {
    // The legacy display column is the joined references, as the sermon page keeps it.
    statements.push(db.prepare(`UPDATE sermons SET scripture_passage = (SELECT group_concat(reference_text, '; ') FROM
        (SELECT reference_text FROM sermon_scripture_refs WHERE workspace_id = ? AND sermon_id = ? ORDER BY position))
      WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`).bind(workspaceId, sermonId, workspaceId, sermonId));
  }
  if (tags.length || references.length) {
    statements.push(db.prepare(`INSERT INTO audit_events(id, workspace_id, actor_account_id, action, target_type, target_id, details_json)
      VALUES (?, ?, NULL, 'sermon.generated_metadata', 'sermon', ?, ?)`)
      .bind(crypto.randomUUID(), workspaceId, sermonId, JSON.stringify({ note_id: input.noteId, suggested_tags: tags.length, references: references.length })));
  }
  await db.batch(statements);
  return { tags: tags.length, references: references.length };
}
