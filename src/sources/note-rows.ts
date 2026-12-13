/** Read-side shape of a preaching note, shared by the notes routes and the sermon detail response. */
import type { Ctx } from '../api/http.ts';

export type NoteKind = 'pdf' | 'docx' | 'text' | 'google_doc' | 'drive';

export type NoteRow = {
  id: string; event_id: string; kind: NoteKind; label: string; content_type: string | null; size_bytes: number | null;
  char_count: number | null; google_document_id: string | null; source_url: string | null; has_file: number; created_at: string;
};
export const NOTE_COLUMNS = `n.id, n.event_id, n.kind, n.label, n.content_type, n.size_bytes, n.char_count, n.google_document_id,
  n.source_url, (n.r2_object_key IS NOT NULL OR n.kind = 'text') AS has_file, n.created_at`;

export function noteDto(row: NoteRow) {
  return { ...row, has_file: Boolean(row.has_file) };
}

/** The notes of every preaching of a sermon, oldest first, for the sermon detail response. */
export async function notesForSermon(c: Ctx, sermonId: string) {
  const rows = await c.env.DB.prepare(`SELECT ${NOTE_COLUMNS} FROM preaching_notes n
    JOIN preaching_events e ON e.workspace_id = n.workspace_id AND e.id = n.event_id
    WHERE n.workspace_id = ? AND e.sermon_id = ? ORDER BY n.created_at, n.rowid LIMIT 500`)
    .bind(c.workspaceId, sermonId).all<NoteRow>();
  return (rows.results || []).map(noteDto);
}
