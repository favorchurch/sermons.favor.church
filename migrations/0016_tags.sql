-- Tags: a workspace vocabulary (tags) and each sermon's relationship to it (sermon_tags).
-- sermon_tags.status: 'manual' (typed by a person), 'accepted' (a suggestion that was accepted), 'hidden' (a
-- suggestion dismissed for this sermon) or 'removed' (a tag taken off). Only manual and accepted count toward the
-- 20-tag limit and appear in sermons.tags_json, which the API keeps as a cache of the active tags in position order.
-- hidden and removed rows are kept so the suggester never offers that name for that sermon again.
-- merge_id marks a row copied onto a surviving sermon by a sermon merge, so an unmerge removes only those rows.
-- It is a plain id, not a foreign key: merge records and tags must never cascade into each other.
-- name_key is the name with case and whitespace folded. SQLite lower() folds ASCII only, so a legacy name with a
-- non-ASCII capital keeps that capital in its key; the API looks a name up under both foldings.
PRAGMA foreign_keys = ON;

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
  name_key TEXT NOT NULL CHECK(length(name_key) > 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(workspace_id, id),
  UNIQUE(workspace_id, name_key)
);

CREATE TABLE sermon_tags (
  workspace_id TEXT NOT NULL,
  sermon_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('manual','accepted','hidden','removed')),
  position INTEGER NOT NULL CHECK(position >= 0),
  merge_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT,
  PRIMARY KEY(workspace_id, sermon_id, tag_id),
  FOREIGN KEY(workspace_id, sermon_id) REFERENCES sermons(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id, tag_id) REFERENCES tags(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_sermon_tags_tag ON sermon_tags(workspace_id, tag_id, status);
CREATE INDEX idx_sermon_tags_merge ON sermon_tags(workspace_id, merge_id) WHERE merge_id IS NOT NULL;

-- Backfill from sermons.tags_json. Each text entry is trimmed with its whitespace runs collapsed, cut to 40
-- characters, and the first entry per (workspace, case-folded name) wins. At most 20 entries per sermon keep
-- the current limit. Entries that are not text or are blank are skipped.
CREATE TABLE legacy_tags_tmp AS
WITH RECURSIVE raw(workspace_id, sermon_id, position, name) AS (
  SELECT s.workspace_id, s.id, CAST(j.key AS INTEGER),
    trim(replace(replace(replace(j.value, char(9), ' '), char(10), ' '), char(13), ' '))
  FROM sermons s, json_each(s.tags_json) j
  WHERE json_valid(s.tags_json) AND json_type(s.tags_json) = 'array' AND j.type = 'text'
), collapsed(workspace_id, sermon_id, position, name) AS (
  SELECT workspace_id, sermon_id, position, name FROM raw
  UNION ALL
  SELECT workspace_id, sermon_id, position, replace(name, '  ', ' ') FROM collapsed WHERE instr(name, '  ') > 0
), cleaned AS (
  SELECT workspace_id, sermon_id, position, substr(trim(name), 1, 40) AS name
  FROM collapsed WHERE instr(name, '  ') = 0 AND length(trim(name)) > 0
), keyed AS (
  SELECT workspace_id, sermon_id, position, name, lower(name) AS name_key,
    ROW_NUMBER() OVER (PARTITION BY workspace_id, sermon_id, lower(name) ORDER BY position) AS dup
  FROM cleaned
), ranked AS (
  SELECT workspace_id, sermon_id, position, name, name_key,
    ROW_NUMBER() OVER (PARTITION BY workspace_id, sermon_id ORDER BY position) - 1 AS slot
  FROM keyed WHERE dup = 1
)
SELECT workspace_id, sermon_id, name, name_key, slot FROM ranked WHERE slot < 20;

INSERT INTO tags(id, workspace_id, name, name_key)
SELECT lower(hex(randomblob(16))), workspace_id, name, name_key FROM (
  SELECT workspace_id, name, name_key,
    ROW_NUMBER() OVER (PARTITION BY workspace_id, name_key ORDER BY sermon_id, slot) AS first_use
  FROM legacy_tags_tmp
) WHERE first_use = 1;

INSERT INTO sermon_tags(workspace_id, sermon_id, tag_id, status, position)
SELECT l.workspace_id, l.sermon_id, t.id, 'manual', l.slot
FROM legacy_tags_tmp l JOIN tags t ON t.workspace_id = l.workspace_id AND t.name_key = l.name_key;

-- Make the cache match the model for every sermon that had tags.
UPDATE sermons SET tags_json = (
  SELECT COALESCE(json_group_array(name), '[]') FROM (
    SELECT t.name FROM sermon_tags st JOIN tags t ON t.workspace_id = st.workspace_id AND t.id = st.tag_id
    WHERE st.workspace_id = sermons.workspace_id AND st.sermon_id = sermons.id AND st.status IN ('manual','accepted')
    ORDER BY st.position))
WHERE tags_json <> '[]';

DROP TABLE legacy_tags_tmp;
