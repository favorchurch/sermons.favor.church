-- Preaching notes: several notes per preaching, five source kinds (pdf, docx, text, google_doc, drive).
-- Additive only: sermon_versions.r2_object_key and every other existing column stay as they are, so a
-- rollback of the app code loses nothing. A note belongs to one preaching event and is workspace-scoped
-- through a composite foreign key; deleting the event (or its sermon, or the workspace) deletes its notes.
-- Notes are only ever appended or deleted. There is no update path: a changed file is a new note.
-- r2_object_key points at the uploaded file in the private bucket (pdf and docx only). It is never returned to
-- clients. It is content-addressed, so two notes may share one object. Extracted or pasted text lives in the
-- same bucket under a per-note key derived from the note id, so it needs no column.
-- source_version_id is set only on rows copied from an existing preaching's PDF version (the backfill below);
-- the partial unique index keeps that copy from ever producing a second row for the same pair.
-- idempotency_key is the client's per-note retry key (Idempotency-Key header). request_fingerprint describes what the
-- request meant to add, so a replay returns the original note and a reused key for a different note is refused.
-- Both are set together or not at all, and a key is unique per preaching while its note exists.
PRAGMA foreign_keys = ON;

CREATE TABLE preaching_notes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('pdf', 'docx', 'text', 'google_doc', 'drive')),
  label TEXT NOT NULL CHECK(length(trim(label)) > 0),
  r2_object_key TEXT,
  content_type TEXT,
  size_bytes INTEGER CHECK(size_bytes IS NULL OR size_bytes >= 0),
  char_count INTEGER CHECK(char_count IS NULL OR char_count >= 0),
  google_document_id TEXT,
  source_url TEXT,
  source_version_id TEXT,
  idempotency_key TEXT CHECK(idempotency_key IS NULL OR length(idempotency_key) BETWEEN 8 AND 128),
  request_fingerprint TEXT,
  created_by_account_id TEXT REFERENCES user_accounts(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(workspace_id, id),
  FOREIGN KEY(workspace_id, event_id) REFERENCES preaching_events(workspace_id, id) ON DELETE CASCADE,
  CHECK((idempotency_key IS NULL) = (request_fingerprint IS NULL)),
  -- Each kind carries exactly the fields it needs.
  CHECK(
    (kind IN ('pdf', 'docx') AND r2_object_key IS NOT NULL AND google_document_id IS NULL) OR
    (kind = 'text' AND r2_object_key IS NULL AND google_document_id IS NULL) OR
    (kind IN ('google_doc', 'drive') AND r2_object_key IS NULL AND google_document_id IS NOT NULL)
  )
);
CREATE INDEX idx_preaching_notes_event ON preaching_notes(workspace_id, event_id, created_at);
CREATE UNIQUE INDEX idx_preaching_notes_legacy ON preaching_notes(workspace_id, event_id, source_version_id)
  WHERE source_version_id IS NOT NULL;
CREATE UNIQUE INDEX idx_preaching_notes_idempotency ON preaching_notes(workspace_id, event_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_preaching_notes_object ON preaching_notes(workspace_id, r2_object_key) WHERE r2_object_key IS NOT NULL;

-- Copy each existing preaching's PDF reference (event -> version with a stored PDF) into a note.
INSERT INTO preaching_notes(id, workspace_id, event_id, kind, label, r2_object_key, content_type, source_version_id, created_at)
SELECT
  lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' ||
    substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  e.workspace_id, e.id, 'pdf', v.label, v.r2_object_key, 'application/pdf', v.id, v.created_at
FROM preaching_events e
JOIN sermon_versions v ON v.workspace_id = e.workspace_id AND v.id = e.version_id AND v.sermon_id = e.sermon_id
WHERE v.source_type = 'pdf' AND v.r2_object_key IS NOT NULL;
