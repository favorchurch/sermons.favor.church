-- Bulk import matching and the import template. A review row that matches an existing live sermon at an existing
-- place attaches one new preaching to that sermon instead of creating a duplicate sermon; a row that also matches a
-- preaching already saved on that date adds nothing. Additive only.
-- approval_kind records how an approved row landed so a rollback knows what the import owns:
-- 'created' = the import made the sermon (and maybe the place), 'attached' = the sermon pre-existed and only
-- the preaching belongs to the import, 'duplicate' = the preaching already existed and the import added nothing.
-- NULL on rows approved before this migration, which were all created.
ALTER TABLE import_review_rows ADD COLUMN approval_kind TEXT CHECK(approval_kind IS NULL OR approval_kind IN ('created','attached','duplicate'));
-- Values the import template carries beyond title, date and place (city, country, scripture, series, link) plus the
-- date as written. Private staging data: never returned by the rows endpoint. NULL for legacy All History rows.
ALTER TABLE import_review_rows ADD COLUMN proposed_details_json TEXT CHECK(proposed_details_json IS NULL OR json_valid(proposed_details_json));
