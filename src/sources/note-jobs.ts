/**
 * Hand-off from a note write to background processing (text extraction, indexing, refresh).
 * The queue itself lands with a later task: until then every call is a no-op. Call sites already pass
 * every note create and delete through here, so that task only replaces `noteJobs.enqueue`.
 * Payloads hold ids and the kind only, never document text.
 */
export type NoteJob = { action: 'created' | 'deleted'; workspaceId: string; eventId: string; noteId: string; kind: string };

export const noteJobs: { enqueue: (env: Env, job: NoteJob) => Promise<void> } = {
  async enqueue() { /* no-op until the queue exists */ }
};

/** The note is already committed when this runs, so a failed hand-off never turns a stored note into an error. */
export async function enqueueNoteJob(env: Env, job: NoteJob): Promise<void> {
  try {
    await noteJobs.enqueue(env, job);
  } catch {
    // Deliberately silent: no payload or error text is logged. A later sweep picks up unprocessed notes.
  }
}
