# Sermon Bank pilot spec

Status: locked for the pilot build (2026-12-07). Map: [#54](https://github.com/favorchurch/sermons.favor.church/issues/54).
Audience: the invite-only private pilot of 5 pastors on https://sermons.favor.church.
Baseline: [PRD.md](../PRD.md), [ui.md](../ui.md), [library-api.md](../library-api.md), [search.md](../search.md), [pilot.md](../pilot.md). Where this spec and the PRD disagree, this spec wins for the pilot.

Each section states the decision, links the ticket that settled it, and says what the build owes. Rico's words are quoted where he chose.

## What is shipped and what is not

"Prod" means https://sermons.favor.church. Prod is hand-deployed with Wrangler, so check the served version before relying on this table. The audit [#58](https://github.com/favorchurch/sermons.favor.church/issues/58) covered main and preview, not prod, so the "On prod" cells for invites, PDF and import are inferred from main and still need a check against the served version.

| Area | On prod | Merged on main, not yet confirmed on prod | In flight (Office run f24f7905) | Not built |
|---|---|---|---|---|
| Places-first Library (directory of places, place history, Add preaching) | Yes | | | |
| One sermon, many locations; sermon merge with alias redirect and unmerge (P2, PR #53, migration 0011) | Yes | | | |
| Place create, edit, thumbnail, merge into another place | Yes (on the Locations page) | | | Where it lives after /locations redirects is open (see Open questions) |
| Whole location card opens the place | | Yes (#62) | | |
| Locations search toggle (locations vs everything), uploader restyle, location autocomplete with church icon in Add preaching, layout icon out of the nav, "Locations" nav item replaced by "All Sermons" | | | Yes | |
| All Sermons list and timeline | | | Nav item only | List, timeline, grouping switch |
| Tags (suggested + manual) | | | | Yes |
| One Search page with scope chips | | | | Yes (today: Everything, Bible verses, Inside notes) |
| Assistant invites | Code invite, roles, revoke | | | Email, pending list, resend, assistant delete |
| Google Docs | Stored link only | | | Picker, text read, refresh, access-lost state |
| PDF upload + full-text search | Yes (text PDFs, Owner consent, revoke) | | | Retry for a failed extraction, OCR |
| Bulk import | Owner-only review of one fixed CSV shape | | | Template, matching, assistant import, guidance, AI prompt |
| First run | | | | Yes |
| Old /locations redirects | | | | Yes |

Facts for the four pilot features come from the audit [#58](https://github.com/favorchurch/sermons.favor.church/issues/58) ([write-up](https://github.com/favorchurch/sermons.favor.church/blob/research/pilot-audit/research/pilot-audit.md)).

## 1. Places-first Library

Decision (Rico 2026-12-07, recorded on [#54](https://github.com/favorchurch/sermons.favor.church/issues/54)): **places first**. The Library is the churches and venues a pastor preaches at, then what was preached there. Selecting a preaching shows that sermon's history timeline. Rico: "The current Library is perfect already on that aspect."

The build owes:
- Keep the current Library (Covers, Quick rows, Table; continent, country, city filters; unique sermon count first).
- Add location stays in the Library header and empty state.
- Build note, not a ticket decision: #64 redirects `/locations/<id>` "to the matching place in the Library", so the Library needs a place page at that address. Whether that page also takes over place management (edit, thumbnail, aliases, merge) is an open question for Rico (see Open questions).
- Navigation becomes **Library, All Sermons, Search, Settings**. Layout choice stays in Settings.

## 2. All Sermons: list and timeline

Decision [#56](https://github.com/favorchurch/sermons.favor.church/issues/56), prototype on branch [`prototype/all-sermons`](https://github.com/favorchurch/sermons.favor.church/tree/prototype/all-sermons/docs/prototypes/all-sermons):
- **List:** one row per sermon. Columns: title, scripture, times preached ("3x"), every location preached, curated tags, last preached. Sortable.
- **Timeline:** one entry per preaching, re-preaches marked "preached again #N". A year / month / week switch. Default by total preachings in the workspace: under 40 year, 40 to 200 month, over 200 week. The user's choice overrides the default and is saved with the other view choices (account + localStorage, #36).
- **Switch:** List / Timeline toggle at the top of the tab. #56 saves only the grouping choice. Saving the List / Timeline choice the same way is a build note.
- **Mobile:** edge-to-edge stacked cards with tags under each sermon, on both views (timeline cards on a left rail).
- Selecting a sermon opens its detail with its history across all places.

## 3. Tags

Decision [#55](https://github.com/favorchurch/sermons.favor.church/issues/55):
- **Both sources, the owner has the final say.** The app suggests keywords from the sermon's notes text, title and scripture. The owner or an assistant accepts, hides or adds tags. Only accepted and manual tags show on rows.
- Suggestions are short reusable theme words and prefer tags the workspace already uses (normalized, deduplicated). Rico: "Use some NLP to programatically get this or suggest this." Method is a build choice, cheapest first (keyphrase/TF-IDF before an LLM pass).
- Clicking a tag filters All Sermons. Several tags combine. Active tags show as chips at the top.
- Editors: owner and assistants.

## 4. Search scopes

Decision [#57](https://github.com/favorchurch/sermons.favor.church/issues/57):
- **One Search page** with scope chips: **Places, Sermons, Note text, Everything**. Note-text results show a snippet. Highlighting the match is a build note.
- The search box on Library and All Sermons is a quick filter for that tab. Its "search everything" toggle jumps to the Search page with the query kept.
- Build note: today's scopes are Everything, Bible verses, Inside notes. Bible reference matching keeps working inside Sermons, Note text and Everything. Old `#/search?scope=bible` and `scope=notes` addresses map to Sermons and Note text.

## 5. Assistant invites

Decision [#60](https://github.com/favorchurch/sermons.favor.church/issues/60):
- **Email the invite.** The pastor types an email, picks a role, and the app sends the invite link. The invitee signs in with the matching Google account (Google-only sign-in stays).
- **Pending invites list** in Settings, People & Access, with Resend and Revoke per invite.
- **Assistants may delete sermons** (Rico chose this).

The build owes:
- Email sending (provider is a build choice) and the accept link that replaces the one-time code. Build note: keep the code path as a fallback until email delivery is verified.
- An assistant is an Editor or Admin member. Authorization matrix change from [PRD.md](../PRD.md#authorization-matrix-server-enforced): "Delete sermon" is allowed for Owner, Admin and Editor. Build note: there is no sermon delete route today (`src/api/sermons.ts` has archive and restore). The `deleted_at` column exists (`0001_initial.sql`) but only merges set it. Delete adds a route that sets it, with a confirm. Permanent erase and workspace deletion stay Owner-only.
- Existing limits stay: 7-day expiry, 20 invites per workspace per 24 hours. Build note: Resend counts against the limit.

## 6. Google Docs

Decision [#61](https://github.com/favorchurch/sermons.favor.church/issues/61):
- Attach a Doc with the **Google Picker**. Build note: request the narrowest Drive access (read-only, per-file `drive.file`).
- The app reads the Doc's text **on attach**, re-reads it **in the background when the sermon is searched or opened**, and on a manual **Refresh**. Background re-reads are throttled so repeated searches do not hammer Drive.
- When access is lost, the Doc shows **"access lost"** and keeps its last indexed text, marked stale.

The build owes: Picker and file-scoped OAuth, text fetch and indexing into the existing notes index, throttle, Refresh action, access-lost state.

## 7. PDF upload and search

Pilot-required (map [#54](https://github.com/favorchurch/sermons.favor.church/issues/54)). Already works end to end per [#58](https://github.com/favorchurch/sermons.favor.church/issues/58): upload (10 MiB, text PDFs), Owner consent, full-text search, revoke.

The build owes: the restyled uploader (in flight in f24f7905). The audit lists a gap, no retry for a failed or interrupted extraction (today a pastor must create a new version). No ticket decided to build it, so it is an open question for Rico (see Open questions). OCR for scanned PDFs stays deferred per [PRD.md](../PRD.md).

## 8. Bulk import

Decision [#59](https://github.com/favorchurch/sermons.favor.church/issues/59):
- A row whose **sermon title and place** match existing records attaches a new preaching instead of creating a duplicate.
- A **review screen** shows new / matched / error rows before anything saves.
- **Assistants may import**, as well as the owner.
- Owed from the map: a downloadable **CSV template**, **guidance on which titles to add**, and a **copy-paste prompt** a pastor gives their AI assistant to turn raw notes or spreadsheets into the template CSV.

## 9. First run

Decision [#63](https://github.com/favorchurch/sermons.favor.church/issues/63), Rico: **"Pick places, then add"**.
1. A short welcome.
2. The preacher picks or creates the churches they preach at. This builds the Library.
3. The app offers the next step: **add one sermon**, **import a CSV**, or **connect Google Docs**.

The build owes the screens and copy for these three steps. Build note: the empty Library state leads back into step 2 for anyone who skipped it.

## 10. Redirects for old /locations links

Decision [#64](https://github.com/favorchurch/sermons.favor.church/issues/64), Rico: **"Redirect to the library"**. `/locations` and `/locations/<id>` permanently (308) redirect to the matching place in the Library, so no bookmark breaks.

The build owes both forms, because the browser never sends the part after `#` to the server:
- **Path form** (`/locations`, `/locations/<id>`): Worker answers 308 to the Library address.
- **Hash form** (`#/locations`, `#/locations/<id>`, `#/locations/none`, legacy `#/settings/places`): the client router redirects with `location.replace` (no history entry). `#/locations` goes to the Library, `#/locations/<id>` to that place in the Library.
- Build note: a place id that no longer exists because it was merged resolves to the surviving place.

## 11. Notes on a preaching

Build note for the easy Add preaching flow (migration 0012, `src/sources/notes.ts`). A preaching holds several notes, each one of five kinds: `pdf`, `docx`, `text` (pasted), `google_doc` (link) and `drive` (file id).
- **Append only.** `POST /events/:eventId/notes` always adds a note. No route replaces or edits one. `DELETE /events/:eventId/notes/:noteId` removes a single note and is for Editors and above. Viewers read (`GET .../notes`, `GET .../notes/:noteId/file`). A non-member gets 404, like every other workspace route. A preaching holds at most 25 notes.
- **Body picks the kind.** `application/pdf` or the .docx media type is a file (10 MiB cap, media type and magic bytes checked, optional `?label=`). `text/plain` is pasted text (400,000 characters). `application/json` carries `{kind: "google_doc" | "drive", label?, url?, google_document_id?, source_url?}`.
- **Storage.** Files go to the existing private bucket, once per content hash, and a delete removes the file only when no other note or version refers to it. A .docx is read in the Worker (zip + XML, no new dependency) and its text is held in the bucket next to the note. Pasted text is held there too. Responses never carry storage keys.
- **Google kinds are links only.** They are accepted only when the vars `GOOGLE_DOCS_NOTES` / `GOOGLE_DRIVE_NOTES` are `"true"`. Both are unset by default, so the API answers 409 `google_notes_not_set_up` ("Google notes are not set up") and stores nothing. No OAuth client, scope or secret is involved. The Picker and text reads in section 6 are separate work.
- **Retry safety.** A client sends one `Idempotency-Key` header (8-128 of `A-Za-z0-9_-`) per pending note and keeps it across retries. If that note was already stored on the preaching, the retry writes, audits and enqueues nothing and answers 201 with the original note and `idempotent-replayed: true`, even when the preaching is full. Reusing a key for a different note is 409 `idempotency_key_reused`. A key ends with its note (delete frees it). The Add preaching client must generate the key when a note is queued and resend it on Retry (`public/assets/js/data.js`, `views/dialogs.js`, outside this task's scope).
- **Migration 0012** copies each existing preaching's PDF reference (its version's stored PDF) into a note and leaves `sermon_versions.r2_object_key` in place.
- **Hand-off.** Every note create and delete calls `enqueueNoteJob` (`src/sources/note-jobs.ts`), a no-op until the indexing queue exists. Notes are not indexed or searchable yet.

## Out of scope for the pilot

- Dashboard analytics (sermons per year, most re-preached, places visited). Rico: "After the pilot."
- OCR for scanned PDFs (deferred in [PRD.md](../PRD.md)).
- A non-Google sign-in method. PRD FR-01 proposed an email magic link. #60 was decided on the premise that sign-in stays Google-only, so this spec leaves it out of the pilot. Rico can reverse that.

## Open questions for Rico

These are not decided by any ticket. The build does not start them until Rico answers.
- **Q1. Place management in the Library.** Move place edit, thumbnail, aliases and merge from the Locations page into the Library place page, so `/locations` can redirect with nothing lost?
- **Q2. PDF extraction retry.** Build a Retry for a failed or interrupted PDF extraction in the pilot, or keep "upload a new version"?

## Build choices left open by the tickets

The build decides these and records them in the PR. They do not need Rico.
- CSV template columns and required fields, how row errors show on the review screen, and the exact copy-paste AI prompt (#59 asked for them and the resolution did not settle them).
- Whether the template adds Scripture, series and link columns (the audit notes the import brings in none of them).
- How suggested tags look apart from accepted ones in the tag editor. Only accepted and manual tags appear on rows (#55).

## Ticket index

- [#54](https://github.com/favorchurch/sermons.favor.church/issues/54) Map
- [#55](https://github.com/favorchurch/sermons.favor.church/issues/55) Tags
- [#56](https://github.com/favorchurch/sermons.favor.church/issues/56) All Sermons list and timeline
- [#57](https://github.com/favorchurch/sermons.favor.church/issues/57) Search scopes
- [#58](https://github.com/favorchurch/sermons.favor.church/issues/58) Pilot feature audit
- [#59](https://github.com/favorchurch/sermons.favor.church/issues/59) Bulk import
- [#60](https://github.com/favorchurch/sermons.favor.church/issues/60) Assistant invites
- [#61](https://github.com/favorchurch/sermons.favor.church/issues/61) Google Docs
- [#63](https://github.com/favorchurch/sermons.favor.church/issues/63) First run
- [#64](https://github.com/favorchurch/sermons.favor.church/issues/64) Old /locations redirects
