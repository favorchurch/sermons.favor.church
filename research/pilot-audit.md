# Pilot audit: which pilot-scope features already work on main and preview?

Ticket: favorchurch/sermons.favor.church#58 (map #54). Facts only, no decisions.
Audited 2026-12-07. Main = origin/main at c141020 (2026-12-06, merge of PR #52). Preview = https://sermons-preview.favor.church.
Baseline docs: docs/PRD.md, docs/pilot.md, docs/search.md, docs/library-api.md, docs/sources.md.

## How preview was checked

- Read-only. No writes, no deploys. Browser: ego-browser, using the signed-in session it already held (Owner of "Favor Church", Admin of two other workspaces). GET requests and page views only.
- Served static files were hashed and compared to origin/main. 16 of 40 JS/CSS files match. 24 differ (app.css, app.js, api.js, main.js, router.js, shell.js, library.js, search.js, sermon.js, dialogs.js, settings-layout.js, the three theme CSS files, others). `countries.js` and `text.js` return 404 on preview. So the preview UI build is older than main.
- The files behind the four pilot features (`views/settings-people.js`, `views/settings-import.js`, `views/settings-docs.js`, `views/join.js`) are byte-identical on preview and main.
- Preview API answers the routes that matter here: `/members`, `/search`, `/search/quick`, `/imports/:id/summary` (404 for an unknown batch from the Owner, 403 for an Admin). Worker version and D1 migration level cannot be read without operator access and were not checked.
- Not checked (needs sign-ins or writes not held or allowed): a second Google account redeeming an invitation, any upload, consent, revoke, import staging or approval, the Google OAuth round trip, Cloudflare/wrangler state.

## Summary

| Feature | State on main | State on preview |
|---|---|---|
| Assistant invites | Works, one-time code, no email | Same UI and API present |
| Google Docs links | Partial: stored link only, no way to create one in the UI, never indexed | Seed data shows Google Doc versions; none can be created in the UI |
| PDF upload + full-text search | Works end to end (upload, extract, Owner consent, FTS5 search, revoke) | UI and API present; no uploaded PDF exists in any workspace |
| Bulk import | Partial: Owner-only review of one fixed CSV shape; creates sermon + preaching + place only | UI and API present; no staged batch seen |

## 1. Assistant invites

Exists on main:
- Invite: `POST /api/workspaces/:id/invitations` (`src/auth/app.ts`, `inviteMember` ~line 215; route dispatch ~402). Owner or Admin only (`can(role,'invite')`, `src/auth/security.ts`). Body: email and role. Admin can invite Editor/Viewer only (`canInvite`). Returns the raw token once (`201 {invitation_id, role, email, token, expires_in_seconds, acceptance_endpoint}`). Nothing is emailed.
- Limits: token expires in 7 days; 20 invitations per workspace per 24 hours (`429 invite_limit_reached`).
- Redeem: `POST /api/invitations/accept` (`acceptInvite`, ~line 243). Requires a signed-in Google account whose normalized email equals the invitation email; one use; `404 invitation_not_available` otherwise, `409 already_a_member`.
- Members: `GET /api/workspaces/:id/members` (Owner/Admin), `PATCH /api/workspaces/:id/members/:accountId` (`manageMember`) to change role or revoke. Revocation takes effect on the next request.
- Roles: owner, admin, editor, viewer; permission matrix in `src/auth/security.ts` (`can`, `canInvite`, `canManageMember`). Viewers get 403 on every mutation (`src/api/index.ts`).
- UI: `public/assets/js/views/settings-people.js` (Settings > People & Access: Invite dialog with email and role, one-time code dialog with Copy button, role change, revoke). `public/assets/js/views/join.js` ("Join with a code" screen for a signed-in account with no workspace). Role helpers in `public/assets/js/permissions.js`.
- Audit rows written for `invitation.create` and `invitation.accept`.
- Tests: `tests/security.test.mjs`, `tests/routes.test.mjs`, `tests/google.test.mjs`; staging QA in `scripts/staging-qa.mjs`.

Partial or missing on main:
- No email delivery (PRD says "email invite"; pilot.md lists email as Deferred). The inviter must pass the code on outside the app.
- Pending invitations cannot be listed or revoked; the People page says unaccepted invitations are not listed.
- Sign-in is Google only. No email magic-link sign-in.
- The invite dialog offers roles only; there is no per-assistant scope (an assistant is a normal Editor/Admin/Viewer member).
- Any verified Google account can sign in and create workspaces (the old allowlist is not used); joining an existing workspace requires an invitation.

Preview: `settings-people.js` and `join.js` match main. People & Access page renders with the Invite button for the Owner; "Favor Church" shows one member (the Owner). Two other workspaces on preview show owner + two admins each, so role grants have been exercised there. Redeeming a code as a second account was not tested.

## 2. Google Docs links

Exists on main:
- Data model: `sermon_versions.source_type` is `google_doc | pdf | external`, with `google_document_id` and `source_url` columns (`migrations/0004_library.sql`).
- API: `POST /sermons/:sermonId/versions` accepts `source_type: "google_doc"` with a `google_document_id` (regex `^[A-Za-z0-9_-]{10,128}$`) and `PATCH .../versions/:versionId` can edit label, `source_url`, `google_document_id` (`src/api/sermons.ts` ~lines 132-219). `external` takes an https URL.
- Display: a Google Doc version links out to `https://docs.google.com/document/d/<id>/edit` in the sermon detail (`public/assets/js/views/sermon.js` `versionLink`), labelled "Google Doc" (`format.js` `SOURCE_LABELS`).

Missing or partial on main:
- No UI creates a Google Doc or external version. The only two `createVersion` calls in `public/assets` both send `source_type: 'pdf'` (`views/settings-docs.js` `addPdfForm`, `views/dialogs.js` `attachPdfAsNewVersion`). pilot.md Known limits: "no creating Google Doc versions".
- No URL-to-ID parsing exists; the API takes the bare document id.
- No Google Picker, no read-only/file-scoped OAuth, no Doc text fetch, no indexing, no Owner consent for Doc text, no re-index, no source-revoke purge. `src/auth/google.ts` is sign-in only. pilot.md: "Google Doc versions are links with no text read ... never searchable"; "Real Google Doc ingest does not exist yet".
- `POST /pdf`, `/consent` return 409 `not_pdf_version` for a Google Doc version (`src/sources/api.ts`). Only PDF text is ever indexed from the app's own routes.
- PRD FR-08 (read-only Docs linking, consent, revoke purge) is not built. pilot.md lists it under Deferred.

Preview: the Favor Church workspace has 10 Google Doc versions in the first 40 versions sampled (7 `indexed`, 2 `not_indexed`, 1 `revoked`). These come from `scripts/seed-staging.mjs`, which loads note text straight into the index attributed to the Owner (documented in pilot.md "Demo data"). They are not the result of real Doc ingest. No UI path to add another one exists on preview either.

## 3. PDF upload + full-text search

Exists on main (end to end):
- Upload: `POST /sermons/:sermonId/versions/:versionId/pdf` raw `application/pdf`, Owner/Admin/Editor, 10 MiB cap, `%PDF-` check, one file per version, stored in private R2 `PRIVATE_PDFS` keyed by SHA-256 (`src/sources/api.ts` `uploadPdf`; spec in `docs/sources.md`).
- Extraction: `unpdf` on the Worker (`src/sources/pdf.ts`), text-based PDFs only. Result is held privately, version becomes `awaiting_consent`.
- Consent: `POST .../consent` (Owner only) indexes the text (`src/search/index.ts` `indexVersion`) into `note_texts`, FTS5 table `note_fts` and `note_reference_tokens` (`migrations/0005_search.sql`). Held copy is deleted.
- Revoke: `POST .../revoke` (Owner only) deletes text and index entries, blocks download, final. Download: `GET .../pdf`.
- Search: `GET /search?q=` (deep, notes) and `GET /search/quick?q=` (metadata only) and `GET /sermons/:id/find-in-notes?q=` (`src/search/api.ts`; spec `docs/search.md`). One phrase of whole words in order, max 12 words / 200 chars, case and diacritic folded, no prefix or fuzzy. Bible references resolved by `src/search/bible.ts` (66 Protestant books). Results are grouped by location with excerpts and highlights.
- UI: `views/settings-docs.js` (Docs & Privacy: pick sermon, "Add a PDF version", upload, Allow search, Revoke, Download), `views/dialogs.js` (Add preaching can attach a PDF), `views/search.js` (results, Find in notes states "Found in notes / Not in notes / Not searchable").
- Tests: `tests/sources.test.mjs`, `tests/search.test.mjs`, `tests/bible.test.mjs`, `tests/search-locations.test.mjs`.

Limits on main (pilot.md Known limits, confirmed in code):
- No OCR; scanned PDFs end `failed` (`no_text`). Text over 400,000 characters refused (`MAX_NOTE_CHARS`).
- No retry route for an interrupted or failed upload; a new version is needed.
- Revoke leaves the stored PDF object in R2.
- Only PDFs are indexed; no DOCX or text-file extraction.
- Search is plain: no ranking beyond order, no multi-term AND search in the deep pass.

Preview: `settings-docs.js` matches main; `search.js` and `dialogs.js` are older builds than main. API `/search` and `/search/quick` respond on all three workspaces (200, expected response keys). In all three workspaces `has_pdf` is false for every sermon sampled, and the Favor Church workspace has 2 PDF versions in state `not_indexed` (no file). So no uploaded PDF exists to search on preview. The text-search path is exercised only through seeded notes. An upload, consent and search round trip was not run (write).

## 4. Bulk import

Exists on main:
- Owner-only staging and review: `POST /imports`, `GET /imports/:batchId/summary`, `GET /imports/:batchId/rows`, `POST /imports/:batchId/attest`, `POST .../rows/:rowId/ignore`, `.../approve`, `.../rollback` (`src/import/routes.ts`, registered in `src/api/routes.ts`; spec `docs/import-review.md`). Schema `migrations/0006_import_review.sql`.
- Input contract (`src/import/normalizer.mjs`): JSON body `{csv, source_sheet}` up to 10 MiB. The sheet must be "All History". Header row must start `Date Preached, Sermon Title` and, if wider, continue `Category, Tags, Stories Shared, Location`. Date must be `d/d/yyyy` with slashes (`normalizeDate`). A row reading "Please insert rows below this row" is skipped. Any other shape fails with 400 `csv`.
- Behaviour: re-uploading the same file returns the same batch. Rows get flags (undated, unknown_owner, venue_alias, suspected_duplicate_event where title + date + place all match, and others). The Owner must attest ownership (up to 500 rows per call), then approve; approval is per row and creates one sermon, one preaching event and a place (reusing a matching place or alias). Rollback removes a row's records only if unedited; otherwise `rollback_conflict`.
- UI: `views/settings-import.js` (Settings > Import Review: file upload, summary counts, filters, per-row Attest / Ignore / Approve / Rollback, bulk bar "Attest selected" and "Approve selected"). "Approve selected" loops one `approve` call per row in the browser (`approveMany`). Client model in `public/assets/js/import-model.js`.
- Fixture: `tests/fixtures/anonymous-history.csv`. Tests: `tests/import.test.mjs`, `tests/import-review.test.mjs`. Dry-run script: `scripts/dry-run-import.mjs`.

Missing or partial on main:
- Only one CSV shape (the original workbook's All History tab). No JSON, no HTML export, no other column layout (PRD P1 lists CSV/JSON/HTML wizard).
- Imports only date, title and location. Category, Tags, Stories Shared are read but not carried to sermons. No series, Scripture, versions, Google Doc or PDF links, or notes are created.
- No in-app CSV template, column guidance, title guidance or AI prompt text. A search of `settings-import.js` finds none.
- Owner only; Admins and Editors get 403 on every import route.
- No bulk approve endpoint (client loops); no dry-run preview of what will be created beyond row flags; no export (PRD FR-10 not built).
- pilot.md Deferred: importing the real history workbook needs freshness check, ownership review and sign-off.

Preview: `settings-import.js` matches main. Import Review page renders for the Owner with the upload card and "No file is open". Import routes answer (Owner 404 for an unknown batch, Admin 403). No staged batch was visible from the page, and nothing was uploaded.

## Other facts relevant to the map

- Preview lags main in UI. Open PRs #47-#51 and #53 (Office runs on library, locations, search and sermon merge, by title) are not merged. Their diffs were not inspected.
- Main `docs/pilot.md` says staging holds synthetic data only. The preview workspace "James Aiton Sermons" holds 100 or more sermons (listing capped at 100) and is owned by another account; its content was counted, not read.
- Cloudflare-side items the repo says it does not configure: rate limiting for `/auth/*`, budget alerts (pilot.md Known limits and Deferred).
