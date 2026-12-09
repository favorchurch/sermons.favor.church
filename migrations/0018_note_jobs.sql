-- Background note job: text extraction, Scripture detection, keywords and suggested tags for preaching notes.
-- Additive only: nothing in migrations 0001-0017 changes, so rolling the app code back loses nothing. Every row is
-- workspace-scoped through a composite foreign key and goes away with its note, sermon or workspace.
PRAGMA foreign_keys = ON;

-- One job per note. status: pending (waiting for the cron sweep), running (leased until lease_until), done, failed
-- (retried by the sweep while attempts < the limit set in code) or skipped (nothing to extract: Google not set up,
-- revoked source, deleted sermon). error_code is a short code, never text from the note.
CREATE TABLE note_jobs (
  workspace_id TEXT NOT NULL,
  note_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'running', 'done', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  error_code TEXT,
  lease_until TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(workspace_id, note_id),
  FOREIGN KEY(workspace_id, note_id) REFERENCES preaching_notes(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_note_jobs_status ON note_jobs(status, updated_at);

-- Search keywords of a note, folded (lowercase, no diacritics): single words and two-word phrases.
CREATE TABLE note_keywords (
  workspace_id TEXT NOT NULL,
  note_id TEXT NOT NULL,
  keyword TEXT NOT NULL CHECK(length(keyword) BETWEEN 1 AND 100),
  score REAL NOT NULL,
  PRIMARY KEY(workspace_id, note_id, keyword),
  FOREIGN KEY(workspace_id, note_id) REFERENCES preaching_notes(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_note_keywords_lookup ON note_keywords(workspace_id, keyword);

-- The generated marker. A tag or Scripture reference the job added (or found already on the sermon) is recorded as
-- 'applied'. When an owner later removes it, the next job records 'removed' and never adds that value again.
-- Sermon tags live in the tag model (0016, sermon_tags) and references stay plain values, so owner edits through the
-- sermon page are untouched. A generated tag is an 'accepted' sermon_tags row plus a marker here.
CREATE TABLE sermon_generated_metadata (
  workspace_id TEXT NOT NULL,
  sermon_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('tag', 'reference')),
  value TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(value)) > 0),
  state TEXT NOT NULL DEFAULT 'applied' CHECK(state IN ('applied', 'removed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(workspace_id, sermon_id, kind, value),
  FOREIGN KEY(workspace_id, sermon_id) REFERENCES sermons(workspace_id, id) ON DELETE CASCADE
);

-- Notes that already exist (including the PDFs copied by 0017) are picked up by the next sweep.
INSERT INTO note_jobs(workspace_id, note_id) SELECT workspace_id, id FROM preaching_notes;
