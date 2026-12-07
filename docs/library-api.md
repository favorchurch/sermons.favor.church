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
| POST | `/sermons` | `title`, `scripture_references[]`, `series_name`, `description`, `tags[]` |
| GET | `/sermons/:id` | sermon (with `has_pdf`) plus `versions[]` and `preaching_events[]` |
| PATCH | `/sermons/:id` | any of the create fields; `scripture_references` replaces the list |
| POST | `/sermons/:id/archive`, `/restore` | `409` if already in that state |
| GET/POST | `/sermons/:id/versions` | `label`, `source_type` (`google_doc`\|`pdf`\|`external`), `source_url` (https), `google_document_id` |
| PATCH | `/sermons/:id/versions/:vid` | `label`; source fields only while `indexing_state` is `not_indexed` (else `409 source_locked`) |
| GET/POST | `/sermons/:id/events` | GET returns the sermon's complete history, oldest first, with no cap (`/sermons/:id` embeds the same list). `preached_on`, `date_precision`, `raw_date`, `occasion`, `version_id`, `place_id` (a place of this workspace, or `null` for no location). POST refuses an exact repeat of an existing occasion (same sermon, `place_id` or null, `preached_on`, `raw_date` and `date_precision`) with `409 duplicate_occasion`; `version_id` and `occasion` are not part of that identity |
| GET | `/events` | calendar and filters: `year`, `month` (needs `year`), `sermon_id`, `place_id` (`none` lists events with no location), `include_archived` (`true`/`false`; with a `place_id` filter, archived sermons' events are listed only when `true`), `limit`, `offset` |
| GET/PATCH/DELETE | `/events/:eid` | |
| GET | `/places` | places in name order (ignoring case, then id), empty ones included, plus `fallback` (see Locations) and `next_cursor`. At most 500 per page: `limit` (1 to 500, default 500) sets the page size and `cursor` continues from a previous `next_cursor`. `next_cursor` is a string while more places remain and `null` on the last page, so a caller that needs every place must follow it until it is `null`. A malformed `limit` or `cursor` is `400`. The cursor is opaque and stays valid when places are added or renamed between pages. `include_archived=true` counts archived sermons too |
| POST | `/places` | `display_name` (required, 120), optional `city` (120), `country` (120), `cover` (integer 0-5, a preset colour theme). A blank `city` or `country` is stored as null |
| GET | `/places/:id` | one place, same shape as a list entry; takes `include_archived` like the list |
| PATCH | `/places/:id` | any of `display_name`, `city`, `country`, `cover` (`null` clears the last three); `400 empty_update` for an empty body. Changes metadata in place: the place id, its aliases and its events are untouched. A name that matches another place's name or alias (any case) is `409 name_in_use`. A name-only edit audits as `place.rename`, anything else as `place.update` |
| POST | `/places/:id/thumbnail` | raw image body, Editor and above. See Place thumbnails |
| | | The web app's Locations to complete list uses no endpoint of its own. It lists places whose `country` is empty (null or blank) from `GET /places` and fills them with `PATCH /places/:id` `{country, city}`, which a Viewer cannot call (`403`) and which cannot reach a place of another workspace (`404`) |
| GET | `/places/:id/thumbnail` | any member; streams the image. `404` when the place has none |
| DELETE | `/places/:id/thumbnail` | Editor and above; `404` when the place has none |
| GET | `/places/:id/merge-preview?target=:id` | events and aliases that would move; changes nothing |
| POST | `/places/:id/merge` | body `{"target_place_id"}`; source is deleted, its name becomes an alias, history goes to `place_merges` |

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
