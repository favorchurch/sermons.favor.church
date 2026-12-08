/**
 * The background note job. For one note it extracts the text, stores it with the note, detects Scripture, derives
 * keywords and suggested tags (deterministic, no model call) and applies them to the sermon.
 *
 * Jobs live in note_jobs. Creating a note queues a pending job; the cron sweep runs pending jobs and retries failed
 * ones up to MAX_JOB_ATTEMPTS. A running job holds a lease, so a crashed run is picked up again once it expires.
 * Every step is idempotent: running a job twice stores the same text, keywords, references and tags. Job rows hold
 * short codes only, never text from a note, and nothing here logs.
 */
import { analyzeNoteText, replaceNoteKeywords } from '../search/keywords.ts';
import { extractNoteText, type GoogleTextFetcher, type NoteSource } from '../sources/extract.ts';
import { noteTextKey } from '../sources/notes.ts';
import type { NoteJob } from '../sources/note-jobs.ts';
import { applyGeneratedMetadata, detectReferences } from './sermon-metadata.ts';

export const MAX_JOB_ATTEMPTS = 3;
const LEASE_SECONDS = 300;
export const SWEEP_BATCH = 10;
/** Scripture references added to a sermon per note, most cited first. */
const MAX_REFERENCES_PER_NOTE = 8;

export type JobRef = { workspaceId: string; noteId: string };
export type JobDeps = { googleText?: GoogleTextFetcher };
export type JobOutcome = 'done' | 'failed' | 'skipped' | 'gone' | 'busy';

type Processed = { status: 'done' } | { status: 'skipped' | 'failed'; code: string; retryable: boolean } | { status: 'gone' };

type NoteRecord = NoteSource & { sermon_id: string; sermon_deleted_at: string | null; version_state: string | null };

/** Queue (or requeue) the job for a new note. Deletes need no job: the note's rows go with it. */
export async function queueNoteJob(env: Env, job: NoteJob): Promise<void> {
  if (job.action !== 'created') return;
  await env.DB.prepare(`INSERT INTO note_jobs(workspace_id, note_id)
    SELECT workspace_id, id FROM preaching_notes WHERE workspace_id = ? AND id = ?
    ON CONFLICT(workspace_id, note_id) DO UPDATE SET status = 'pending', attempts = 0, error_code = NULL, lease_until = NULL, updated_at = CURRENT_TIMESTAMP`)
    .bind(job.workspaceId, job.noteId).run();
}

async function processInner(env: Env, ref: JobRef, deps: JobDeps): Promise<Processed> {
  const db = env.DB;
  const note = await db.prepare(`SELECT n.id, n.workspace_id, n.kind, n.r2_object_key, n.google_document_id, e.sermon_id,
      s.deleted_at AS sermon_deleted_at, v.indexing_state AS version_state
    FROM preaching_notes n
    JOIN preaching_events e ON e.workspace_id = n.workspace_id AND e.id = n.event_id
    JOIN sermons s ON s.workspace_id = e.workspace_id AND s.id = e.sermon_id
    LEFT JOIN sermon_versions v ON v.workspace_id = n.workspace_id AND v.id = n.source_version_id
    WHERE n.workspace_id = ? AND n.id = ?`).bind(ref.workspaceId, ref.noteId).first<NoteRecord>();
  if (!note) return { status: 'gone' };
  if (note.sermon_deleted_at) return { status: 'skipped', code: 'sermon_deleted', retryable: false };
  if (note.version_state === 'revoked') {
    // A note copied from a version whose indexing was revoked keeps nothing derived from its text.
    await replaceNoteKeywords(db, ref.workspaceId, ref.noteId, []);
    return { status: 'skipped', code: 'revoked', retryable: false };
  }

  const extracted = await extractNoteText(env, note, deps);
  if (!extracted.ok) {
    return extracted.skip ? { status: 'skipped', code: extracted.code, retryable: false }
      : { status: 'failed', code: extracted.code, retryable: extracted.retryable };
  }
  const text = extracted.text;
  if (!extracted.stored) await env.PRIVATE_PDFS.put(noteTextKey(ref.workspaceId, ref.noteId), text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
  const stored = await db.prepare(`UPDATE preaching_notes SET char_count = ? WHERE workspace_id = ? AND id = ?`)
    .bind(text.length, ref.workspaceId, ref.noteId).run();
  if (!stored.meta?.changes) {
    // The note was deleted while this ran: remove the text just written.
    await env.PRIVATE_PDFS.delete(noteTextKey(ref.workspaceId, ref.noteId)).catch(() => undefined);
    return { status: 'gone' };
  }

  const analysis = analyzeNoteText(text);
  await replaceNoteKeywords(db, ref.workspaceId, ref.noteId, analysis.keywords);
  await applyGeneratedMetadata(db, {
    workspaceId: ref.workspaceId, sermonId: note.sermon_id, noteId: ref.noteId,
    tags: analysis.tags, references: detectReferences(text, MAX_REFERENCES_PER_NOTE)
  });
  return { status: 'done' };
}

/** The work of a job with no job-row bookkeeping. Safe to run any number of times for the same note. */
export async function processNote(env: Env, ref: JobRef, deps: JobDeps = {}): Promise<Processed> {
  try {
    return await processInner(env, ref, deps);
  } catch {
    return { status: 'failed', code: 'internal_error', retryable: true };
  }
}

/**
 * Run the job for one note: claim it, process it, record the outcome. 'busy' means another run holds it, it is
 * finished, or it is out of attempts. The claim is one UPDATE, so two sweeps never run the same job at once.
 */
export async function runNoteJob(env: Env, ref: JobRef, deps: JobDeps = {}): Promise<JobOutcome> {
  const claim = await env.DB.prepare(`UPDATE note_jobs SET status = 'running', attempts = attempts + 1,
      lease_until = datetime('now', '+' || ? || ' seconds'), updated_at = CURRENT_TIMESTAMP
    WHERE workspace_id = ? AND note_id = ? AND attempts < ?
      AND (status IN ('pending', 'failed') OR (status = 'running' AND lease_until < datetime('now')))`)
    .bind(LEASE_SECONDS, ref.workspaceId, ref.noteId, MAX_JOB_ATTEMPTS).run();
  if (!claim.meta?.changes) return 'busy';

  const result = await processNote(env, ref, deps);
  if (result.status === 'gone') return 'gone';
  // A failure that retrying cannot fix uses up the attempts at once.
  const exhausted = result.status === 'failed' && !result.retryable;
  await env.DB.prepare(`UPDATE note_jobs SET status = ?, error_code = ?, lease_until = NULL, updated_at = CURRENT_TIMESTAMP,
      attempts = CASE WHEN ? THEN ? ELSE attempts END
    WHERE workspace_id = ? AND note_id = ?`)
    .bind(result.status, 'code' in result ? result.code : null, exhausted ? 1 : 0, MAX_JOB_ATTEMPTS, ref.workspaceId, ref.noteId).run();
  return result.status;
}

/** One cron pass: run waiting jobs, oldest first. Failures are recorded on the job, never thrown. */
export async function sweepNoteJobs(env: Env, deps: JobDeps = {}, limit = SWEEP_BATCH): Promise<Record<JobOutcome, number>> {
  const counts: Record<JobOutcome, number> = { done: 0, failed: 0, skipped: 0, gone: 0, busy: 0 };
  // A run that died on its last attempt left the lease behind: close it as failed so it is not stuck as running.
  await env.DB.prepare(`UPDATE note_jobs SET status = 'failed', error_code = 'lease_expired', lease_until = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE status = 'running' AND lease_until < datetime('now') AND attempts >= ?`).bind(MAX_JOB_ATTEMPTS).run();
  const due = await env.DB.prepare(`SELECT workspace_id, note_id FROM note_jobs
    WHERE attempts < ? AND (status IN ('pending', 'failed') OR (status = 'running' AND lease_until < datetime('now')))
    ORDER BY updated_at, rowid LIMIT ?`).bind(MAX_JOB_ATTEMPTS, limit).all<{ workspace_id: string; note_id: string }>();
  for (const job of due.results || []) {
    counts[await runNoteJob(env, { workspaceId: job.workspace_id, noteId: job.note_id }, deps)]++;
  }
  return counts;
}
