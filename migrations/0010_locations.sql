-- Location-first library: place metadata, a private thumbnail pointer and a lookup index for per-place
-- counts. Additive only: no existing preaching_events, sermons or sermon_versions row is touched.
-- cover is a preset colour theme index (0-5) chosen in the UI; NULL lets the client pick one.
-- thumbnail_key points at a private R2 object under workspaces/<workspace>/places/<place>/; it is never
-- returned to clients, and the bytes are served only through the member-only thumbnail route.
ALTER TABLE places ADD COLUMN city TEXT;
ALTER TABLE places ADD COLUMN country TEXT;
ALTER TABLE places ADD COLUMN cover INTEGER CHECK(cover IS NULL OR (cover BETWEEN 0 AND 5));
ALTER TABLE places ADD COLUMN thumbnail_key TEXT;
ALTER TABLE places ADD COLUMN thumbnail_content_type TEXT
  CHECK(thumbnail_content_type IS NULL OR thumbnail_content_type IN ('image/png', 'image/jpeg', 'image/webp'));
ALTER TABLE places ADD COLUMN thumbnail_updated_at TEXT;
-- thumbnail_version only ever goes up (one per upload, never reset), so a client can tell a replaced image apart.
ALTER TABLE places ADD COLUMN thumbnail_version INTEGER NOT NULL DEFAULT 0 CHECK(thumbnail_version >= 0);
CREATE INDEX idx_preaching_place_sermon ON preaching_events(workspace_id, place_id, sermon_id);
CREATE INDEX idx_preaching_sermon_occasion ON preaching_events(workspace_id, sermon_id, place_id, preached_on);
