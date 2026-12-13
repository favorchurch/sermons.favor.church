/**
 * Notes on a preaching: several per preaching, five kinds (pdf, docx, text, google_doc, drive).
 *
 * Notes are only ever appended or deleted. There is no route that replaces or edits a note, and an upload
 * never overwrites an object: files are stored once per content hash. Files and text live in the private
 * bucket and responses never carry storage keys. Audit details hold ids, kinds and counts only.
 * Google kinds are stored as links (no OAuth, no Drive calls here) and only when the workspace's Google notes
 * feature is switched on; otherwise the request is refused with 409 before anything is stored.
 */
import { reply, readBinding } from '../auth/security.ts';
import { Conflict, Invalid, auditStatement, changes, isUniqueViolation, line, notFound, optionalLine, readBody, type Ctx } from '../api/http.ts';
import { googleDocumentId, sourceUrl } from '../api/sermons.ts';
import { MAX_NOTE_CHARS } from '../search/index.ts';
import { DOCX_MIME, MAX_DOCX_BYTES, extractDocxText, hasZipMagic } from './docx.ts';
import { enqueueNoteJob } from './note-jobs.ts';
import { NOTE_COLUMNS, noteDto, type NoteKind, type NoteRow } from './note-rows.ts';
import { MAX_PDF_BYTES, attachmentHeaders, hasPdfMagic, pdfKey, readCapped, sha256Hex } from './pdf.ts';

export const MAX_NOTES_PER_EVENT = 25;
/** UTF-8 can take four bytes per character, so this bounds the body before the character limit is checked. */
const MAX_TEXT_BYTES = MAX_NOTE_CHARS * 4;

/**
 * Whether Google Docs links and Drive files may be attached. Plain on/off flags set in the Worker's vars
 * (GOOGLE_DOCS_NOTES, GOOGLE_DRIVE_NOTES = "true"). Both are absent by default. They are not OAuth settings:
 * this module never calls Google.
 */
export function googleNotesFeatures(env: unknown): { googleDocs: boolean; googleDrive: boolean } {
  return { googleDocs: readBinding(env, 'GOOGLE_DOCS_NOTES') === 'true', googleDrive: readBinding(env, 'GOOGLE_DRIVE_NOTES') === 'true' };
}

const docxKey = (workspaceId: string, sha256Hex: string): string => `workspaces/${workspaceId}/docx/${sha256Hex}.docx`;
/** Where a note's extracted or pasted text is held. Derived from the note id, so it needs no column. */
export const noteTextKey = (workspaceId: string, noteId: string): string => `workspaces/${workspaceId}/note-text/${noteId}.txt`;

/** The preaching's id, only when it and its sermon are live in this workspace. */
async function requireEvent(c: Ctx): Promise<string | null> {
  const found = await c.env.DB.prepare(`SELECT e.id FROM preaching_events e
    JOIN sermons s ON s.workspace_id = e.workspace_id AND s.id = e.sermon_id AND s.deleted_at IS NULL
    WHERE e.workspace_id = ? AND e.id = ?`).bind(c.workspaceId, c.params.eventId).first<{ id: string }>();
  return found?.id ?? null;
}

/** GET /events/:eventId/notes (any member) */
export async function listNotes(c: Ctx): Promise<Response> {
  const eventId = await requireEvent(c);
  if (!eventId) return notFound();
  const rows = await c.env.DB.prepare(`SELECT ${NOTE_COLUMNS} FROM preaching_notes n
    WHERE n.workspace_id = ? AND n.event_id = ? ORDER BY n.created_at, n.rowid LIMIT 200`)
    .bind(c.workspaceId, eventId).all<NoteRow>();
  return reply(200, { notes: (rows.results || []).map(noteDto) });
}

const DEFAULT_LABEL: Record<NoteKind, string> = {
  pdf: 'PDF notes', docx: 'Word notes', text: 'Pasted notes', google_doc: 'Google Doc', drive: 'Google Drive file'
};

type NewNote = {
  /** Content hash (files, text) that, with kind, label and link, identifies what a request meant to add. */
  content?: string;
  kind: NoteKind; label: string; contentType: string | null; sizeBytes: number | null; chars: number | null;
  objectKey: string | null; documentId: string | null; url: string | null;
};

const mediaType = (request: Request): string => (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();

/** Parse a Google Docs link or bare id into the document id and its canonical link. */
function googleDocLink(body: Record<string, unknown>): { documentId: string; url: string } {
  let id = googleDocumentId(body.google_document_id);
  if ('url' in body && body.url !== null && body.url !== undefined) {
    const link = sourceUrl(body.url);
    const match = link ? /^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,128})(?:[/?#]|$)/.exec(link) : null;
    if (!match || (id && id !== match[1])) throw new Invalid('url');
    id = match[1];
  }
  if (!id) throw new Invalid('google_document_id');
  return { documentId: id, url: `https://docs.google.com/document/d/${id}/edit` };
}

/** Delete an object once nothing refers to it: no other note and no version. Files are shared by content hash. */
async function releaseObject(c: Ctx, key: string | null): Promise<void> {
  if (!key) return;
  const used = await c.env.DB.prepare(`SELECT 1 AS used FROM preaching_notes WHERE workspace_id = ? AND r2_object_key = ?
    UNION ALL SELECT 1 FROM sermon_versions WHERE workspace_id = ? AND r2_object_key = ? LIMIT 1`)
    .bind(c.workspaceId, key, c.workspaceId, key).first();
  if (!used) await c.env.PRIVATE_PDFS.delete(key);
}

/** Store the file once per content hash. An existing object already holds these bytes and is left alone. */
async function storeFile(c: Ctx, key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  if (!(await c.env.PRIVATE_PDFS.head(key))) {
    await c.env.PRIVATE_PDFS.put(key, bytes, { httpMetadata: { contentType }, onlyIf: { etagDoesNotMatch: '*' } });
  }
}

/**
 * POST /events/:eventId/notes  (Editor and above). The body decides the kind:
 *   application/pdf, or the .docx media type  a file (optional ?label=)
 *   text/plain                                  pasted text (optional ?label=)
 *   application/json                            {kind: 'google_doc' | 'drive', label?, url?, google_document_id?, source_url?}
 * Always appends one note. Nothing is stored when the request is refused.
 *
 * Retry safety: a client may send an `Idempotency-Key` header (8-128 of A-Z a-z 0-9 _ -), one fresh value per note it
 * means to add, kept across retries of that note. If a note with that key already exists on this preaching, the request
 * writes nothing (no file, row, audit entry or job) and answers 201 with the original note and `idempotent-replayed: true`.
 * Reusing a key for a different note is refused with 409 `idempotency_key_reused`. A key lives as long as its note.
 */
export async function createNote(c: Ctx): Promise<Response> {
  const eventId = await requireEvent(c);
  if (!eventId) return notFound();
  const type = mediaType(c.request);
  const key = idempotencyKey(c.request);
  const id = crypto.randomUUID(), workspaceId = c.workspaceId;
  // A retry of a note that was already stored needs no room: it adds nothing.
  const prior = key ? await findByKey(c, eventId, key) : null;
  const requireRoomUnlessReplay = () => (prior ? Promise.resolve() : requireRoom(c, eventId));
  const held: { text: string | null; file: Uint8Array | null } = { text: null, file: null };
  let note: NewNote;

  if (type === 'application/json') {
    const body = await readBody(c.request, ['kind', 'label', 'url', 'google_document_id', 'source_url']);
    const kind = body.kind;
    if (kind !== 'google_doc' && kind !== 'drive') throw new Invalid('kind');
    const features = googleNotesFeatures(c.env);
    if (!(kind === 'google_doc' ? features.googleDocs : features.googleDrive)) {
      return reply(409, { error: 'google_notes_not_set_up', message: 'Google notes are not set up' });
    }
    const label = optionalLine(body.label, 'label', 120) ?? DEFAULT_LABEL[kind];
    if (kind === 'google_doc') {
      if ('source_url' in body) throw new Invalid('source_url', 'unknown_field');
      const link = googleDocLink(body);
      note = { kind, label, contentType: null, sizeBytes: null, chars: null, objectKey: null, documentId: link.documentId, url: link.url };
    } else {
      if ('url' in body) throw new Invalid('url', 'unknown_field');
      const documentId = googleDocumentId(body.google_document_id);
      if (!documentId) throw new Invalid('google_document_id');
      const url = sourceUrl(body.source_url);
      if (url && !['drive.google.com', 'docs.google.com'].includes(new URL(url).hostname)) throw new Invalid('source_url');
      note = { kind, label, contentType: null, sizeBytes: null, chars: null, objectKey: null, documentId, url };
    }
  } else if (type === 'application/pdf' || type === DOCX_MIME) {
    const kind: NoteKind = type === 'application/pdf' ? 'pdf' : 'docx';
    const label = optionalLine(c.url.searchParams.get('label'), 'label', 120) ?? DEFAULT_LABEL[kind];
    await requireRoomUnlessReplay();
    const max = kind === 'pdf' ? MAX_PDF_BYTES : MAX_DOCX_BYTES;
    const bytes = await readCapped(c.request, max);
    if (!bytes) return reply(413, { error: 'too_large', max_bytes: max });
    if (bytes.byteLength === 0) throw new Invalid('body', 'empty_file');
    if (kind === 'pdf' ? !hasPdfMagic(bytes) : !hasZipMagic(bytes)) return reply(415, { error: kind === 'pdf' ? 'not_a_pdf' : 'not_a_docx' });
    let chars: number | null = null;
    if (kind === 'docx') {
      const extracted = await extractDocxText(bytes);
      if ('failure' in extracted) return reply(extracted.failure === 'not_a_docx' ? 415 : 422, { error: extracted.failure });
      held.text = extracted.text;
      chars = extracted.text.length;
    }
    const hash = await sha256Hex(bytes);
    held.file = bytes;
    note = { kind, label, contentType: type, sizeBytes: bytes.byteLength, chars, objectKey: kind === 'pdf' ? pdfKey(workspaceId, hash) : docxKey(workspaceId, hash), documentId: null, url: null, content: hash };
  } else if (type === 'text/plain') {
    const label = optionalLine(c.url.searchParams.get('label'), 'label', 120) ?? DEFAULT_LABEL.text;
    await requireRoomUnlessReplay();
    const bytes = await readCapped(c.request, MAX_TEXT_BYTES);
    if (!bytes) return reply(413, { error: 'too_large', max_chars: MAX_NOTE_CHARS });
    let raw: string;
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Invalid('body', 'invalid_text'); }
    const text = raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
    if (!text) throw new Invalid('body', 'empty_text');
    if (text.length > MAX_NOTE_CHARS) return reply(413, { error: 'too_large', max_chars: MAX_NOTE_CHARS });
    held.text = text;
    note = { kind: 'text', label, contentType: 'text/plain', sizeBytes: bytes.byteLength, chars: text.length, objectKey: null, documentId: null, url: null, content: await sha256Hex(new TextEncoder().encode(text)) };
  } else {
    return reply(415, { error: 'unsupported_media_type' });
  }

  const fingerprint = key ? JSON.stringify([note.kind, note.label, note.content ?? note.documentId, note.url]) : null;
  if (prior) return replay(prior, fingerprint);

  const textKey = noteTextKey(workspaceId, id);
  const undo = async () => {
    await c.env.PRIVATE_PDFS.delete(textKey).catch(() => undefined);
    await releaseObject(c, note.objectKey).catch(() => undefined);
  };
  try {
    if (held.file) await storeFile(c, note.objectKey!, held.file, note.contentType!);
    if (held.text !== null) await c.env.PRIVATE_PDFS.put(textKey, held.text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
    // The room check is repeated inside the insert so concurrent requests cannot exceed the cap.
    const results = await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO preaching_notes(id, workspace_id, event_id, kind, label, r2_object_key, content_type, size_bytes,
          char_count, google_document_id, source_url, created_by_account_id, idempotency_key, request_fingerprint)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM preaching_notes WHERE workspace_id = ? AND event_id = ?) < ?`)
        .bind(id, workspaceId, eventId, note.kind, note.label, note.objectKey, note.contentType, note.sizeBytes, note.chars,
          note.documentId, note.url, c.actorId, key, fingerprint, workspaceId, eventId, MAX_NOTES_PER_EVENT),
      auditStatement(c, 'note.create', 'preaching_note', id,
        { event_id: eventId, kind: note.kind, ...(note.sizeBytes !== null ? { bytes: note.sizeBytes } : {}), ...(note.chars !== null ? { characters: note.chars } : {}) }, true)
    ]);
    if (changes(results[0]) !== 1) throw new Conflict('too_many_notes');
  } catch (error) {
    await undo();
    // Two requests with one key raced and the other's insert won: answer as a retry of it.
    const winner = key && isUniqueViolation(error) ? await findByKey(c, eventId, key) : null;
    if (winner) return replay(winner, fingerprint);
    throw error;
  }
  // A concurrent delete of an identical file may have removed the shared object between the store and the insert.
  if (note.objectKey && held.file) await storeFile(c, note.objectKey, held.file, note.contentType!);
  await enqueueNoteJob(c.env, { action: 'created', workspaceId, eventId, noteId: id, kind: note.kind });
  const row = await c.env.DB.prepare(`SELECT ${NOTE_COLUMNS} FROM preaching_notes n WHERE n.workspace_id = ? AND n.id = ?`)
    .bind(workspaceId, id).first<NoteRow>();
  return reply(201, noteDto(row!));
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,128}$/;

function idempotencyKey(request: Request): string | null {
  const value = request.headers.get('idempotency-key');
  if (value === null) return null;
  if (!IDEMPOTENCY_KEY.test(value)) throw new Invalid('idempotency-key');
  return value;
}

type PriorNote = NoteRow & { request_fingerprint: string | null };

async function findByKey(c: Ctx, eventId: string, key: string): Promise<PriorNote | null> {
  return c.env.DB.prepare(`SELECT ${NOTE_COLUMNS}, n.request_fingerprint FROM preaching_notes n
    WHERE n.workspace_id = ? AND n.event_id = ? AND n.idempotency_key = ?`).bind(c.workspaceId, eventId, key).first<PriorNote>();
}

/** The original result for a retried request, or a conflict when the key was used for something else. */
function replay(prior: PriorNote, fingerprint: string | null): Response {
  if (prior.request_fingerprint !== fingerprint) throw new Conflict('idempotency_key_reused');
  const { request_fingerprint: _omit, ...note } = prior;
  const response = reply(201, noteDto(note));
  response.headers.set('idempotent-replayed', 'true');
  return response;
}

/** Refuse early, before a body is read, when the preaching already holds the most notes it may. */
async function requireRoom(c: Ctx, eventId: string): Promise<void> {
  const held = await c.env.DB.prepare(`SELECT COUNT(*) AS total FROM preaching_notes WHERE workspace_id = ? AND event_id = ?`)
    .bind(c.workspaceId, eventId).first<{ total: number }>();
  if ((held?.total ?? 0) >= MAX_NOTES_PER_EVENT) throw new Conflict('too_many_notes');
}

type StoredNote = NoteRow & { r2_object_key: string | null; version_state: string | null };

async function loadNote(c: Ctx): Promise<StoredNote | null> {
  return c.env.DB.prepare(`SELECT ${NOTE_COLUMNS}, n.r2_object_key, v.indexing_state AS version_state FROM preaching_notes n
    JOIN preaching_events e ON e.workspace_id = n.workspace_id AND e.id = n.event_id
    JOIN sermons s ON s.workspace_id = e.workspace_id AND s.id = e.sermon_id AND s.deleted_at IS NULL
    LEFT JOIN sermon_versions v ON v.workspace_id = n.workspace_id AND v.id = n.source_version_id
    WHERE n.workspace_id = ? AND n.event_id = ? AND n.id = ?`)
    .bind(c.workspaceId, c.params.eventId, c.params.noteId).first<StoredNote>();
}

/**
 * DELETE /events/:eventId/notes/:noteId  (Editor and above). The only way a note goes away. Removes the row, its
 * held text and, when nothing else refers to it, its file.
 */
export async function deleteNote(c: Ctx): Promise<Response> {
  const note = await loadNote(c);
  if (!note) return notFound();
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM preaching_notes WHERE workspace_id = ? AND event_id = ? AND id = ?`).bind(c.workspaceId, note.event_id, note.id),
    auditStatement(c, 'note.delete', 'preaching_note', note.id, { event_id: note.event_id, kind: note.kind }, true)
  ]);
  if (changes(results[0]) !== 1) return notFound();
  // The row is gone, so a storage error must not turn this into a failure the caller would retry into a 404.
  const filesRemoved = await c.env.PRIVATE_PDFS.delete(noteTextKey(c.workspaceId, note.id)).then(() => releaseObject(c, note.r2_object_key)).then(() => true, () => false);
  await enqueueNoteJob(c.env, { action: 'deleted', workspaceId: c.workspaceId, eventId: note.event_id, noteId: note.id, kind: note.kind });
  return reply(200, { deleted: true, id: note.id, files_removed: filesRemoved });
}

/** GET /events/:eventId/notes/:noteId/file  (any member). Streams a stored file or pasted text as an attachment. */
export async function downloadNote(c: Ctx): Promise<Response> {
  const note = await loadNote(c);
  if (!note || !note.has_file) return notFound();
  // A note copied from a version whose indexing was revoked stops being served, like the version's own download.
  if (note.version_state === 'revoked') return reply(410, { error: 'revoked' });
  const key = note.kind === 'text' ? noteTextKey(c.workspaceId, note.id) : note.r2_object_key!;
  const object = await c.env.PRIVATE_PDFS.get(key);
  if (!object) return notFound();
  const extension = { pdf: 'pdf', docx: 'docx', text: 'txt' }[note.kind as 'pdf' | 'docx' | 'text'];
  const contentType = note.kind === 'text' ? 'text/plain; charset=utf-8' : note.kind === 'pdf' ? 'application/pdf' : DOCX_MIME;
  return new Response(object.body, { status: 200, headers: attachmentHeaders(contentType, object.size, `preaching-note-${note.id}.${extension}`) });
}
