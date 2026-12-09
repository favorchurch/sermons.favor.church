# Library API

Workspace-scoped CRUD for sermons, versions (metadata only), preaching events and places.
All routes live under `/api/workspaces/:workspaceId`. Ids are UUIDs.

## Access rules

- Session cookie required (`401` otherwise). Every non-GET request must be same-origin (`403 invalid_origin`).
- A caller who is not an active member of the workspace, or who names an id from another workspace, gets `404 {"error":"not_found"}` with no titles or counts. This includes ids in query filters (`sermon_id`, `place_id`), body references (`version_id`, `place_id`) and the merge target: a missing or foreign id gets the same bare 404. A malformed id is still a 400.
- Read routes: any member. Mutations: Owner, Admin, Editor. Viewer gets `403 forbidden` before the body is read.
- Every mutation writes one `audit_events` row (ids, counts and field names only, never titles or notes).
- Bodies are strict JSON objects: unknown fields are `400 unknown_field`. Validation errors are `400 {"error","field"}`. State conflicts are `409`.

## Routes

| Method | Path | Notes |
|---|---|---|
| GET | `/sermons` | `archived=exclude\|include\|only` (default exclude), `limit` 1-100, `offset`. Each row has `has_pdf` (see below) |
| POST | `/sermons` | `title`, `scripture_references[]`, `series_name`, `description`, `tags[]` (names; stored through the tag model, see [tags.md](tags.md)) |
| GET | `/sermons/:id` | sermon (with `has_pdf`) plus `versions[]`, `preaching_events[]`, `locations[]` (the preachings grouped by location, see Merging sermons) and `merged_sermons[]` (the old ids that now resolve here, see Merging sermons) |
| PATCH | `/sermons/:id` | any of the create fields; `scripture_references` replaces the list |
| DELETE | `/sermons/:id` | soft-delete; Editor and above (`409 sermon_merged` if merged away). Returns `{sermon_id, deleted: true}` |
| POST | `/sermons/:id/archive`, `/restore` | `409` if already in that state |
| GET/POST | `/sermons/:id/versions` | `label`, `source_type` (`google_doc`\|`pdf`\|`external`), `source_url` (https), `google_document_id` |
| PATCH | `/sermons/:id/versions/:vid` | `label`; source fields only while `indexing_state` is `not_indexed` (else `409 source_locked`) |
| GET/POST | `/sermons/:id/events` | GET returns the sermon's complete history, oldest first, with no cap (`/sermons/:id` embeds the same list). `preached_on`, `date_precision`, `raw_date`, `occasion`, `version_id`, `place_id` (a place of this workspace, or `null` for no location). POST refuses an exact repeat of an existing occasion (same sermon, `place_id` or null, `preached_on`, `raw_date` and `date_precision`) with `409 duplicate_occasion`; `version_id` and `occasion` are not part of that identity |
| GET | `/events` | calendar and filters: `year`, `month` (needs `year`), `sermon_id`, `place_id` (`none` lists events with no location), `include_archived` (`true`/`false`; with a `place_id` filter, archived sermons' events are listed only when `true`), `limit`, `offset` |
| GET/PATCH/DELETE | `/events/:eid` | |
| GET | `/places` | places in name order (ignoring case, then id), empty ones included, plus `fallback` (see Locations) and `next_cursor`. At most 500 per page: `limit` (1 to 500, default 500) sets the page size and `cursor` continues from a previous `next_cursor`. `next_cursor` is a string while more places remain and `null` on the last page, so a caller that needs every place must follow it until it is `null`. A malformed `limit` or `cursor` is `400`. The cursor is opaque and stays valid when places are added or renamed between pages. `include_archived=true` counts archived sermons too |
| POST | `/places` | `display_name` (required, 120), optional `city` (120), `country` (120), `cover` (integer 0-5, a preset colour theme). A blank `city` or `country` is stored as null |
| GET | `/places/:id` | one place, same shape as a list entry; takes `include_archived` like the list. A place that was merged away answers `200 {merged_into}` (see Place aliases and merged places) |
| PATCH | `/places/:id` | any of `display_name`, `city`, `country`, `cover` (`null` clears the last three); `400 empty_update` for an empty body. Changes metadata in place: the place id, its aliases and its events are untouched. A name that matches another place's name or alias (any case) is `409 name_in_use`. A name-only edit audits as `place.rename`, anything else as `place.update` |
| POST | `/places/:id/thumbnail` | raw image body, Editor and above. See Place thumbnails |
| | | The web app's Locations to complete list uses no endpoint of its own. It lists places whose `country` is empty (null or blank) from `GET /places` and fills them with `PATCH /places/:id` `{country, city}`, which a Viewer cannot call (`403`) and which cannot reach a place of another workspace (`404`) |
| GET | `/places/:id/thumbnail` | any member; streams the image. `404` when the place has none |
| DELETE | `/places/:id/thumbnail` | Editor and above; `404` when the place has none |
| GET | `/places/:id/merge-preview?target=:id` | events and aliases that would move; changes nothing |
| POST | `/places/:id/merge` | body `{"target_place_id"}`; source is deleted, its name becomes an alias, history goes to `place_merges` |
| POST | `/places/:id/aliases` | Editor and above. Body `{"alias"}`; `201` with the place. See Place aliases and merged places |
| POST | `/places/:id/aliases/remove` | Editor and above. Body `{"alias"}`; `200` with the place, `404` when the place has no such alias |
| GET | `/trash` | Editor and above (Viewer `403`). Soft-deleted sermons, never merged-away ones. See Trash |
| POST | `/sermons/:id/undelete` | Editor and above. Brings a soft-deleted sermon back; `409 not_deleted` when it is not deleted. See Trash |
| POST | `/sermons/:id/merge` | Editor and above. Body `{"target_sermon_id", "dry_run"?}`. Folds this sermon into the target; see Merging sermons |
| GET | `/sermon-merges/:mergeId` | any member; the record of one merge |
| POST | `/sermon-merges/:mergeId/unmerge` | Editor and above. Body `{"dry_run"?}`. Puts a merge back; see Merging sermons |
| GET/POST/DELETE | `/sermons/:id/tags`, `/sermons/:id/tags/:tagId` | tags on a sermon; Editor and above to write. See [tags.md](tags.md) |
| GET/POST | `/sermons/:id/tag-suggestions` | up to 8 local suggestions; GET writes nothing, POST stores them as `suggested` tag rows. See [tags.md](tags.md) |
| POST | `/sermons/:id/tags/:tagId/accept`, `/hide` | accept or dismiss a suggestion by tag id; Editor and above. See [tags.md](tags.md) |
| POST | `/sermons/:id/tag-suggestions/accept`, `/hide` | the same by `{name}`; Editor and above. See [tags.md](tags.md) |
| GET | `/tags` | the workspace tag vocabulary with use counts |
| GET | `/all-sermons` | one row per live sermon: scripture, times preached, locations, active tags, last preached. `sort`, `dir`, `archived=exclude\|include`, `tag` (name) and `tag_id`, all AND. At most 5000 rows. See [all-sermons.md](all-sermons.md) |
| GET | `/all-sermons/timeline` | one entry per preaching with its re-preach number and group, plus `total_preachings` and `default_grouping` (under 40 year, 40 to 200 month, over 200 week). See [all-sermons.md](all-sermons.md) |

New references are capped at 120 characters each. Migration 0004 copies legacy `scripture_passage` text verbatim as one reference, so a migrated reference can be longer; it is returned in full until the list is replaced.

`has_pdf` on a sermon is `true` only when at least one of its versions is a `pdf` version with a stored file whose access has not been revoked (the same rule that lets `GET .../pdf` return the file). A Google Doc, an external link, a PDF version still waiting for its file and a revoked PDF do not count. It is derived on read and exposes no storage key.

Version responses never include storage keys or consent identities. Version create cannot set `indexing_state`.

## Locations

A place is a location. Each place in `GET /places` and `GET /places/:id` carries:

| Field | Meaning |
|---|---|
| `id`, `display_name`, `aliases[]`, `created_at`, `updated_at` | as before |
| `city`, `country` | optional text, `null` when unset |
| `cover` | preset colour theme 0-5, `null` when unset (the client chooses) |
| `has_thumbnail`, `thumbnail_version` | whether the thumbnail route has an image, and its version: a whole number that goes up by one on every upload (even of identical bytes), is never reset by a delete, and is `null` when there is no image. Use it to tell a replaced image apart. The storage key, the stored content type and the upload time are never returned |
| `event_count` | total preaching events at this place |
| `sermon_count` | unique sermons preached at this place (a sermon preached five times here counts once) |
| `first_preached_on`, `first_date_precision`, `last_preached_on`, `last_date_precision` | earliest and latest recorded date, with the precision it was recorded at. Only `exact`, `month` and `year` dates qualify: `unknown` and `needs_review` dates never become first or last. On the same day the more precise date is reported. All four are `null` when no event qualifies |

A place with no events is listed with `event_count` 0, `sermon_count` 0 and null dates. Counts cover events of sermons that are not deleted. Archived sermons are left out by default (counts, `first_*` and `last_*` dates, and the fallback below) and are included only with `include_archived=true` on `GET /places` or `GET /places/:id`. The only accepted values are `true` and `false`; anything else is `400`. Merge previews and merge counts are unaffected and still count every event. Counts are computed on read.

`GET /places` also returns `fallback`, the summary for preaching with no location. It is computed on read and creates no place row or other record:

| Field | Meaning |
|---|---|
| `event_count` | preaching events whose `place_id` is null |
| `sermon_count` | unique sermons with a null-place event or with no event at all |
| `eventless_sermon_count` | sermons that have no event at all (a subset of `sermon_count`) |
| `first_preached_on`, `first_date_precision`, `last_preached_on`, `last_date_precision` | as for a place, over the null-place events |

The fallback follows the same `include_archived` switch: archived sermons' null-place events and archived event-less sermons count only with `include_archived=true`.

List the fallback's events with `GET /events?place_id=none`. A location's history, `GET /events?place_id=:id` or `place_id=none`, also leaves out events of archived sermons unless `include_archived=true`. Without a `place_id` filter the calendar still lists archived sermons' events, each flagged with `sermon_archived`.

## Merging sermons

One sermon is one record, with every preaching at every location on it. Duplicates are folded into a surviving sermon with `POST /sermons/:id/merge` (the path id is the duplicate, the **source**; `target_sermon_id` is the survivor, the **target**). Migration 0011 adds `sermon_merges`. Nothing is ever deleted.

**What moves.** In one transaction the source's versions, preaching events, indexed note text and scripture references move to the target. Events are never merged or dropped: two events at the same location on the same date both stay (the `duplicate_occasion` rule only applies to creating an event). A reference whose text (ignoring case) the target already has is not moved and stays on the source. The target's `scripture_passage` is re-derived from its references and `updated_at` is set. Series and description are untouched. The source's active tags are copied onto the target (at most 20, see [tags.md](tags.md)) and the source keeps its own.

**Version labels.** Labels are unique per sermon ignoring case. A moved version whose label collides with one of the target's is renamed, never overwritten: `Label (Location name)` using the location of its earliest event, `Label (merged)` when it has none, then ` 2`, ` 3` while the result is taken (also by the source's own labels). The result is at most 120 characters and is deterministic for the same data. Other labels keep their name.

**The source row.** It stays in `sermons` with its title and its duplicate references, hidden through `deleted_at` (the same flag every list, calendar, location and search query already skips). It is not counted as a sermon with no events. A source must be a live sermon (archived is allowed) and the target must be live and not archived (`409 target_archived`). A sermon that was merged away is neither: `404`. A missing or foreign source or target id is the bare `404`, `target_sermon_id` equal to the path id is `400 same_sermon`, and a malformed id or an unknown or mistyped field is `400`.

**Dry run.** `"dry_run": true` returns the exact plan and writes nothing (no merge row, no audit row). It needs the same role as the merge. The plan is the same object the real merge returns:

| Field | Meaning |
|---|---|
| `source_sermon_id`, `target_sermon_id` | |
| `versions_to_move[]` | `{id, label, new_label, renamed}` |
| `events_to_move[]` | `{id, place_id, preached_on, date_precision, version_id}` |
| `references_to_move[]` | `{text, position}`, the position it takes on the target |
| `references_kept_on_source[]` | duplicate reference texts that stay on the source |
| `note_texts_to_move` | indexed note texts that follow their versions |

The real merge adds `merged: true`, `merge_id` and the updated `target` sermon. It is guarded: if any version, event or scripture reference of the source, or any version label or reference of the target, was added, removed, replaced or edited after the plan was read (compared by id and value, not by count), nothing moves and the answer is `409 sermon_changed`; a competing merge of the same source is `409 conflict`.

**Alias redirect.** The source's id keeps working as an alias of the survivor for as long as the merge is active, and follows chains (A into B, B into C resolves A to C):

- Any `GET` of a route with that sermon id in its path (`/sermons/:id`, `/sermons/:id/versions`, `/sermons/:id/events`, `.../pdf`, `find-in-notes`) answers `307` with `Location` set to the same path and query under the survivor's id, `Cache-Control: no-store` and a body `{"merged_into", "redirect"}`. It is temporary because an unmerge makes the old id live again. Clients that follow redirects (`fetch` does) need no change and can read `response.url` or `merged_into` to learn the new id.
- A write through the old id is refused with `409 {"error":"sermon_merged","merged_into"}` and changes nothing. Viewers still get `403` first.
- The `sermon_id` filter of `GET /events` resolves the old id silently.
- `GET /sermons/:id` also returns `locations[]`, the sermon's preachings grouped by location: `{place_id, name, dates[]}` with `place_id` and `name` both `null` for the group of events that have no location (always last). Each `dates[]` entry is `{event_id, preached_on, date_precision, raw_date, occasion, version_id, version_label}`, newest first, undated last. Groups are ordered by their newest dated preaching, then name. Every event is in exactly one group, so a merged sermon lists each location once, with the dates of both original sermons (two events at the same location on the same date are two entries). `preaching_events[]` still carries the flat list.
- The survivor lists its active aliases in `merged_sermons[]` (`id`, `merge_id`, `title`, `merged_at`). The alias lookup is workspace-scoped, so it reveals nothing across workspaces.

**Authorization.** Same as other writes: a non-member or another workspace's id is the bare `404`, a Viewer gets `403` before the body is read (dry runs included), Owner, Admin and Editor may merge and unmerge. Reading a merge record is open to any member. Each merge and each unmerge writes one `audit_events` row (`sermon.merge`, `sermon.unmerge`, target type `sermon`, target id the survivor) with ids and counts only.

**Merge record.** `GET /sermon-merges/:mergeId` returns `{id, source_sermon_id, target_sermon_id, created_at, unmerged_at, active, moved_version_count, moved_event_count, moved_reference_count, renamed_versions[{version_id, from, to}]}`. The row keeps exactly what moved (`plan_json`), which is what makes a merge reversible.

**Unmerge.** `POST /sermon-merges/:mergeId/unmerge` moves the recorded rows back, restores renamed labels (only a label still equal to the one the merge gave it), makes the source live again and ends the alias. The pair can be merged again afterwards. Work done since the merge is never undone or forced: events created on the survivor stay, an event the user repointed or a version that an event still uses stays on the survivor (a version and its events go back together or not at all, so no reference breaks), and references edited away are skipped. `dry_run` shows `versions_to_restore`, `versions_left_on_target`, `events_to_restore`, `events_left_on_target` and `references_to_restore`. Already unmerged is `409 already_unmerged`. If the survivor was itself merged away since, unmerge that merge first: `409 target_merged`. If the target or source sermon was soft-deleted after the merge, unmerge returns `409` without reviving a deleted sermon. A second merge on top of another one unwinds in reverse order. Unmerge also removes the tags the merge copied (not ones a person has since taken over) and rebuilds both sermons' `tags`.

## Place aliases and merged places

An alias is a second name for a place. It is matched ignoring case by bulk import (a row whose place is an alias lands on that place), exactly like the alias a place merge leaves behind, and it can never equal any place's name or any alias in the workspace.

- `POST /places/:id/aliases` with `{"alias"}` (one line, at most 120 characters, whitespace collapsed). Owner, Admin and Editor. Answers `201` with the place, aliases in name order. An alias equal (any case) to any place's display name or any alias, this place's own included, is `409 name_in_use`. A blank or non-string alias, or an unknown field, is `400`. Audit: `place.alias_add`.
- `POST /places/:id/aliases/remove` with `{"alias"}` matches the name ignoring case among this place's aliases. `200` with the place. A name the place does not have as an alias (its display name, another place's alias, one already removed) is the bare `404` and writes nothing. A missing or blank `alias`, or an unknown field, is `400`. Audit: `place.alias_remove`.
- Viewer `403` before the body is read; a non-member or another workspace's place is the bare `404`. Audit rows carry the place id only, never the alias text.

**Merged places.** A place merged into another no longer exists, but its id keeps resolving. `GET /places/:id` for such an id answers `200 {"merged_into": <survivor id>}` with `Cache-Control: no-store`: no place DTO (so no `id` field) and no redirect. A client that gets `merged_into` goes to that place (the web app uses `location.replace`). A chain (A into B, B into C) resolves A to C. An id that was merged away in another workspace, never existed, or whose survivor is gone is the bare `404`. A live place returns its normal DTO. Only `GET /places/:id` resolves merged ids.

## Trash

`DELETE /sermons/:id` soft-deletes by setting `deleted_at`. The Trash lists those sermons and undelete clears the flag. Both are for Owner, Admin and Editor (a Viewer gets `403`, the list included).

- `GET /trash?limit=&offset=` returns `{sermons[], total, limit, offset}`, most recently deleted first (`limit` 1-100, default 50). Each sermon is `{sermon_id, title, scripture_references[], deleted_at, deleted_by, preaching_count, place_names[]}`. `deleted_by` is `{account_id, display_name}` from the sermon's latest `sermon.delete` audit row, or `null` when there is none. `preaching_count` counts every preaching of the sermon and `place_names` lists the distinct place names of those preachings in name order (none for preachings without a location). The response also carries `total`, `limit` and `offset`. It never lists a live sermon, a sermon of another workspace or a merged-away sermon (a merge also hides its source through `deleted_at`; undo it with unmerge).
- `POST /sermons/:id/undelete` clears `deleted_at` and returns `{sermon_id, deleted: false}`. A sermon that is not deleted is `409 not_deleted`. A merged-away id is `409 sermon_merged` like any write through an alias, and nothing changes. A missing or other workspace's id is the bare `404`. Audit: `sermon.undelete`.
- Delete and undelete touch only `deleted_at` (and `updated_at`). `tags_json` and the `sermon_tags` rows are never written, so an undeleted sermon returns with its tags, in `/sermons`, `/all-sermons`, search, `/tags` counts and place counts. An archived sermon stays archived.

## Place thumbnails

One optional image per place, kept in the private R2 bucket (binding `PRIVATE_PDFS`) under a key that contains the workspace id and place id. The key is never sent to a client.

- Upload: `POST /places/:id/thumbnail` with the raw image as the body and a matching `Content-Type` of `image/png`, `image/jpeg` or `image/webp`. Maximum 2 MB (`413 too_large`). Viewers get `403` before the body is read; a non-member or a place of another workspace gets `404`. A type outside the three is `415 unsupported_media_type`. The bytes must start with the real PNG, JPEG or WebP signature and agree with the declared type, else `415 not_an_image`. SVG, GIF and anything else is refused. Success returns `200 {place_id, has_thumbnail, thumbnail_version, content_type, bytes}` and replaces and removes any earlier image. Every upload is stored under its own new object key and the swap only succeeds if the place still has the image this request saw. If another upload or a delete changed it first the answer is `409 thumbnail_changed`, nothing changes, and the object this request stored is removed. The previous object is removed only after the swap commits, so the object the place currently points at is never deleted.
- Read: `GET /places/:id/thumbnail` returns the bytes with the verified content type, `Cache-Control: private, max-age=31536000`, an `ETag` that changes with every upload, and `X-Content-Type-Options: nosniff`. A request with a matching `If-None-Match` gets `304` without the body. Request it as `?v=<thumbnail_version>` (the web app does) so a replaced image is a new URL and an unchanged one is never fetched again. The URL is not public: every response is member-only, and anyone who is not a member gets `404` (or `401` without a session).
- Delete: `DELETE /places/:id/thumbnail` returns `{deleted: true, place_id}` and removes the object. If an upload replaced the image after it was read, the answer is `409 thumbnail_changed` and the new image stays.
- Merging a place away deletes its thumbnail object. The target keeps its own.
- Audit actions: `place.thumbnail_set` (bytes and content type) and `place.thumbnail_delete`.

## Dates

`preached_on` is a date-only string. `YYYY` and `YYYY-MM` are stored as the first day of the period. If `date_precision` is omitted it is inferred from the shape (`exact`, `month`, `year`, or `unknown` when null). Explicit precisions must match the date. Calendar queries: a year returns every precision; a month returns `exact`, `month` and `needs_review` events only. Each event includes `date_precision`.

## Local use without Google sign-in

`node scripts/dev-session.mjs --email dev@example.test --workspace "Dev Archive"` inserts a normal hashed session row into the local wrangler D1 (`sermon-bank-local`) and prints how to call the API. It refuses `--remote`, `--env`, any other database and unknown flags, and the Worker has no bypass.

## Adding routes

Routes are registered in `src/api/routes.ts` (`ROUTES`, append below the marker). Paths are relative to the workspace, `:params` must be UUIDs, non-GET routes are refused for Viewers before the handler runs, and handlers may throw `Invalid` (400) or `Conflict` (409) from `src/api/http.ts`.

### Retry PDF extraction

`POST /sermons/:sermonId/versions/:versionId/retry-extraction` is available to Owner, Admin and Editor. It reuses the version's stored PDF without a new upload or version. A failed version, or an interrupted `not_indexed` version without held text, can be retried; other states return 409. A missing PDF returns `409 pdf_missing`. Concurrent attempts are claimed with a conditional state change; queued claims older than 15 minutes can be reclaimed; newer queued claims return `409 not_retryable`. Claim-scoped held text and claim-guarded indexing prevent a superseded worker from replacing the newer result. A successful extraction waits for Owner consent (or indexes when valid consent already exists); a failed extraction returns its reason. The 200 response is `{version_id, state, failure_reason}`. Retry attempts are audited without PDF bytes or extracted text.
