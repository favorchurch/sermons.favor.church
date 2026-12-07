-- Sermon merges: fold a duplicate sermon (source) into a surviving one (target) so a sermon is one record
-- with many preachings. Additive only: no existing row is rewritten and no sermon row is ever removed.
-- A merge moves the source's versions, preaching events, indexed note text and scripture references to the
-- target in one transaction. The source row stays, soft-hidden through the existing sermons.deleted_at, so every
-- reader that already skips deleted sermons (library, calendar, locations, search) skips it with no change.
-- sermon_merges is the authority for "this id is an alias": the API redirects an active merge's source id to its
-- surviving sermon, and an unmerge restores the source from plan_json.
PRAGMA foreign_keys = ON;

CREATE TABLE sermon_merges (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_sermon_id TEXT NOT NULL,
  target_sermon_id TEXT NOT NULL,
  merged_by_account_id TEXT REFERENCES user_accounts(id),
  -- Exactly what moved: {versions:[{id,label,new_label}], events:[ids], references:[{text,from_position,to_position}]}.
  plan_json TEXT NOT NULL CHECK(json_valid(plan_json)),
  moved_version_count INTEGER NOT NULL CHECK(moved_version_count >= 0),
  moved_event_count INTEGER NOT NULL CHECK(moved_event_count >= 0),
  moved_reference_count INTEGER NOT NULL CHECK(moved_reference_count >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  unmerged_at TEXT,
  unmerged_by_account_id TEXT REFERENCES user_accounts(id),
  CHECK(source_sermon_id <> target_sermon_id),
  CHECK(unmerged_at IS NOT NULL OR unmerged_by_account_id IS NULL),
  UNIQUE(workspace_id, id),
  FOREIGN KEY(workspace_id, source_sermon_id) REFERENCES sermons(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id, target_sermon_id) REFERENCES sermons(workspace_id, id) ON DELETE CASCADE
);
-- A sermon is merged away at most once at a time. After an unmerge it may be merged again.
CREATE UNIQUE INDEX idx_sermon_merges_active_source ON sermon_merges(workspace_id, source_sermon_id) WHERE unmerged_at IS NULL;
CREATE INDEX idx_sermon_merges_target ON sermon_merges(workspace_id, target_sermon_id, unmerged_at);
