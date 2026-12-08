-- Bulk import matching. A review row that matches an existing live sermon at an existing place attaches one
-- new preaching to that sermon instead of creating a duplicate sermon. Additive only.
-- approval_kind records how an approved row landed so a rollback knows whether it owns the sermon:
-- 'created' = the import made the sermon (and maybe the place), 'attached' = the sermon pre-existed and only
-- the preaching belongs to the import. NULL on rows approved before this migration, which were all created.
ALTER TABLE import_review_rows ADD COLUMN approval_kind TEXT CHECK(approval_kind IS NULL OR approval_kind IN ('created','attached'));
