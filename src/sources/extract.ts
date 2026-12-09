/**
 * Text of a stored note, whatever its kind. Pdf and docx notes are read from the private bucket, text notes are
 * already held there, and Google kinds are fetched only when the workspace switched them on and a fetcher is wired.
 * No D1 access here. Nothing in this file logs text, and a failure is only ever a short code.
 */
import { MAX_NOTE_CHARS } from '../search/index.ts';
import { extractDocxText } from './docx.ts';
import { noteTextKey, googleNotesFeatures } from './notes.ts';
import { extractPdfText } from './pdf.ts';
import type { NoteKind } from './note-rows.ts';

export type NoteSource = { id: string; workspace_id: string; kind: NoteKind; r2_object_key: string | null; google_document_id: string | null };

/** Fetches the plain text of a Google Doc or Drive file. Wired by whoever provides Google access; absent by default. */
export type GoogleTextFetcher = (documentId: string, kind: 'google_doc' | 'drive') => Promise<string | null>;

export type ExtractResult =
  | { ok: true; text: string; stored: boolean }
  | { ok: false; code: string; retryable: boolean; skip: boolean };

const fail = (code: string, retryable = false): ExtractResult => ({ ok: false, code, retryable, skip: false });
const skip = (code: string): ExtractResult => ({ ok: false, code, retryable: false, skip: true });

/** Same normalisation as the upload paths, so text from any source is stored the same way. */
function normalise(raw: string): string {
  return raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
}

/**
 * Extract the note's text. 'stored' is true when the text already sits at the note's text key, so the caller
 * need not write it again. Permanent failures (a file that is not a readable document, no text, too large) are
 * not retryable; a missing object or a storage error is.
 */
export async function extractNoteText(
  env: Env, note: NoteSource, deps: { googleText?: GoogleTextFetcher } = {}
): Promise<ExtractResult> {
  const bucket = env.PRIVATE_PDFS;
  const textKey = noteTextKey(note.workspace_id, note.id);
  try {
    if (note.kind === 'google_doc' || note.kind === 'drive') {
      const features = googleNotesFeatures(env);
      if (!(note.kind === 'google_doc' ? features.googleDocs : features.googleDrive) || !deps.googleText || !note.google_document_id) {
        return skip('google_not_configured');
      }
      const raw = await deps.googleText(note.google_document_id, note.kind);
      if (raw === null) return fail('google_unavailable', true);
      const text = normalise(raw);
      if (!text) return skip('no_text');
      return text.length > MAX_NOTE_CHARS ? fail('text_too_large') : { ok: true, text, stored: false };
    }

    const held = await bucket.get(textKey);
    if (held) return { ok: true, text: await held.text(), stored: true };
    if (note.kind === 'text') return fail('text_missing', true);

    const file = note.r2_object_key ? await bucket.get(note.r2_object_key) : null;
    if (!file) return fail('file_missing', true);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const extracted = note.kind === 'pdf' ? await extractPdfText(bytes) : await extractDocxText(bytes);
    return 'failure' in extracted ? fail(extracted.failure) : { ok: true, text: extracted.text, stored: false };
  } catch {
    return fail('storage_error', true);
  }
}
