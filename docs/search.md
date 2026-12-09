# Notes index and search API

Search over sermon metadata and over indexed note text. Routes live under
`/api/workspaces/:workspaceId` and follow the access rules in [library-api.md](library-api.md):
session required, active membership required, any member (Viewer included) may search, and
another workspace's ids or text produce `404 {"error":"not_found"}` or empty arrays with no counts.

## Routes

| Method | Path | Notes |
|---|---|---|
| GET | `/search?q=` | search by scope: places, sermons, note text or everything (default). `scope=places\|sermons\|note_text\|everything`, `archived=exclude\|include` (default exclude) or `include_archived=true`, `limit` 1-50 (default 20). See [Scopes](#scopes) |
| GET | `/search/quick?q=` | quick pass over sermon metadata, same parameters, never reads note text |
| GET | `/sermons/:sermonId/find-in-notes?q=` | per-version status for one sermon (archived sermons allowed) |

`q` is required, at most 200 characters and 12 words, otherwise `400 {"error","field":"q"}`.

Both search routes are location-first: they return a `locations` group of matching places, and every sermon hit carries
its `occasions` so a client can group results by location. See [Locations and occasions](#locations-and-occasions).

## Query semantics

- A Bible reference (`John 3:16`, `Jn 3:16-18`, `Romans 8`) is resolved by `src/search/bible.ts` and matched by
  overlap of canonical book/chapter/verse ranges. A whole-chapter reference overlaps any verse in that chapter.
- Anything else is **one phrase** of its words. Words must appear in that order and adjacent in the indexed text.
  Matching is case-insensitive and folds diacritics, with no prefix or fuzzy matching.
- User input never reaches FTS5 as syntax. Each word is reduced to letters and digits and the whole phrase is
  double-quoted, so `OR`, `NEAR(...)`, `*`, `^`, `-`, `col:` and unbalanced quotes are plain words or punctuation
  and cannot error or widen the search. Candidates from FTS5 are re-verified against the stored text.

## `GET /search/quick`

The fast first stage. It answers from the sermon's own metadata and never reads `note_texts`, `note_fts` or
`note_reference_tokens`. Same access rules and the same `q` validation as `/search` (missing `q`, over 200
characters or over 12 words return `400 {"error","field":"q"}`). `archived` and `limit` work as for `/search`.

Matching is the library filter's (`matchesQuery` in `public/assets/js/library-model.js`): `q` is split on whitespace,
and every term must appear, case-insensitive and with diacritics folded, somewhere in the title, series, Scripture
references or tags. For a Bible reference query it also includes sermons whose own passage overlaps the reference
(the `searchPassages` result), marked `passage`. Archived sermons are left out unless `archived=include`. Deleted
sermons never appear. Results are newest first.

```json
{
  "query": {"kind": "reference", "label": "John 3:16"},
  "locations": [],
  "sermonMatches": [
    {"sermon_id": "…", "sermon_title": "…", "series_name": null, "scripture_references": ["John 3:14-17"],
     "tags": [], "archived": false, "matched_on": ["passage"], "passage": "John 3:14-17",
     "occasions": [{"event_id": "…", "place_id": "…", "place_name": "Harbor Chapel", "preached_on": "2025-03-09",
       "raw_date": null, "date_precision": "exact", "occasion": null}]}
  ],
  "limit": 20
}
```

- `matched_on` lists every field that matched, in this order: `title`, `series`, `scripture`, `tags`, `passage`.
  A field is listed when at least one term appears in it. `passage` means the sermon's passage overlaps the
  reference, and then `passage` holds that passage text. A sermon that matches both ways lists both.
- A reference query with no overlapping passage still runs as text, so `John 3:16` also finds a sermon whose
  Scripture text contains "3:16".

## Scopes

`GET /search` takes `scope`, one of `places`, `sermons`, `note_text` or `everything`. A missing `scope` is `everything`. The old
Search page names `bible` and `notes` are accepted: `bible` answers as `sermons` and `notes` as `note_text`, and the body
always echoes the canonical name in `scope`. Any other value is `400 {"error","field":"scope"}`. `q`, `archived` and `limit`
work as before in every scope, and deleted sermons never appear in any of them.

| `scope` | Keys besides `query`, `scope`, `limit` | Reads |
|---|---|---|
| `places` | `locations` | places and aliases only |
| `sermons` | `sermonMatches`, `metadataMatches` | sermon metadata and passages only, never note text |
| `note_text` | `notesMatches` | `note_texts`, `note_fts`, `note_reference_tokens` only |
| `everything` | `locations`, `sermonMatches`, `metadataMatches`, `notesMatches` | all of the above |

A scope runs only the queries it needs: `places` never touches `note_fts`, and `sermons` and `places` never read note text.
A key a scope does not return is absent, not empty. `everything` is the union of the other three, so every part equals the
same part from its own scope. It keeps every key `GET /search` returned before scopes existed (`query`, `locations`,
`metadataMatches`, `notesMatches`, `limit`) and adds `scope` and `sermonMatches`.

- **Sermons** returns `sermonMatches`, the same items and rules as [`GET /search/quick`](#get-searchquick) (every term in the
  title, series, Scripture or tags, plus passage overlap for a reference query). `metadataMatches` is the passage overlaps
  alone and exists only for reference queries (an empty array otherwise).
- **Note text** returns `notesMatches`. Each item's `excerpt` is the snippet: its `highlights` are offsets inside `excerpt.text`.
- **Bible reference matching** works in all three: by passage overlap in `sermons`, by reference tokens in `note_text`, and in
  both parts of `everything`.

## `GET /search`

```json
{
  "query": {"kind": "reference", "label": "John 3:16"},
  "locations": [],
  "metadataMatches": [
    {"sermon_id": "…", "sermon_title": "…", "source": "sermon_passage", "label": "Sermon passage", "passage": "John 3:14-17",
     "occasions": [{"event_id": "…", "place_id": "…", "place_name": "Harbor Chapel", "preached_on": "2025-03-09",
       "raw_date": null, "date_precision": "exact", "occasion": null}]}
  ],
  "notesMatches": [
    {"sermon_id": "…", "sermon_title": "…", "version_id": "…", "version_label": "Original", "source_type": "google_doc",
     "match_count": 2, "offset": 38,
     "excerpt": {"text": "…", "text_offset": 0, "highlights": [{"start": 29, "end": 38}]},
     "occasions": [{"event_id": "…", "place_id": "…", "place_name": "Harbor Chapel", "preached_on": "2025-03-09",
       "raw_date": null, "date_precision": "exact", "occasion": null}]}
  ],
  "limit": 20
}
```

- `metadataMatches` come from the sermon's own scripture references and are empty unless the query is a reference. They never
  read note text. The search page no longer reads this list: it takes sermons from `/search/quick`.
- `notesMatches` come from indexed note text, one entry per version, best match first.
- A sermon whose passage overlaps the query but whose notes do not contain it appears only in `metadataMatches`.
- `offset` is the start of the first match in the full stored text. `excerpt.text_offset` is where the excerpt starts
  in that text and `highlights` are offsets inside `excerpt.text`. All offsets are UTF-16 code units (JavaScript string indexes).

## Locations and occasions

Both `GET /search` and `GET /search/quick` add two things to the response. Neither changes how passage metadata, notes,
consent, revocation or query parsing work: `metadataMatches` and `notesMatches` stay separate, revoked text is never
returned, and operators are still plain words.

### `locations`

An array (empty when nothing matches, never absent) of the workspace's places whose **name or alias** matches `q`. It uses
the quick pass's rules: `q` is split on whitespace and every term must appear, case-insensitive and with diacritics
folded, in the display name or in **one** alias (terms may not be split across a name and an alias). City and country are
returned but not searched. Results are ordered by display name and capped by `limit`.

```json
{"place_id": "…", "display_name": "Harbor Chapel", "city": null, "country": null, "cover": null, "has_thumbnail": false,
 "aliases": ["Café Harbor"], "matched_on": "alias", "matched_alias": "Café Harbor", "event_count": 3, "sermon_count": 2}
```

- `matched_on` is `name` when the display name matches (`matched_alias` is then null), otherwise `alias` and
  `matched_alias` is the first matching alias.
- `event_count` and `sermon_count` count events of sermons that are not deleted, and the distinct sermons among them.
  Unlike `GET /places`, archived sermons are left out unless `archived=include` or `include_archived=true`, so a place whose
  sermons are all archived reports 0 and 0 by default.
- The storage key of a thumbnail is never returned. Only `has_thumbnail` is.
- A place from another workspace never appears, by name, alias or count. Reads no note text.
- The "No location" group is not a place and is not searchable here.

### `occasions`

Every sermon hit (`sermonMatches` on the quick route, `metadataMatches` and `notesMatches` on the deep route) carries
`occasions`: all of that sermon's preaching events in the workspace, most recent first by `preached_on` (undated last). Each entry is
`event_id`, `place_id`, `place_name`, `preached_on`, `raw_date` (the date as recorded, or null), `date_precision` and
`occasion`. Events of archived sermons are left out unless `archived=include` or `include_archived=true`. The list is
the sermon's full set, not only the events at a matching place, so a client can group a hit under every location it was
preached at. An event with no place has `place_id` and `place_name` null and groups under **No location**. A sermon with
no event at all gets `[]` and also groups under **No location**. Two notes hits on one sermon repeat the same list.

## Search page: two stages

The Search page (the **Everything** scope, which the header search box opens) sends `/search/quick` and `/search` at
the same time and shows each answer as it arrives:

- **Sermons** (quick pass) renders as soon as `/search/quick` resolves, even while `/search` is pending.
- **Found in notes** (deep pass) sits below it. Until `/search` resolves it shows one muted line, "Searching notes…"
  (`aria-busy`).
- Each stage fails on its own. A failed deep request shows an inline error with **Try again** in the notes group and
  keeps the sermons. A failed quick request does the same in the sermons group. Try again repeats only that stage.
- A response only counts while it is still the one the page waits for. A later search, or a retry, drops an earlier
  response that arrives late, for either stage.
- **Inside notes** shows only the notes group and does not send the quick request. **Bible verses** needs a Bible
  reference (and says so when it is not one), and otherwise shows both groups. Switching scope reuses answers already
  fetched and sends only the request the new scope still needs.
- Result items link to the sermon's notes tab as before. The count line ("5 results for “grace”") counts what is
  shown. While the deep pass is pending it reads "N results so far for …" and updates when the deep pass lands. The
  page's live region speaks once per stage that lands (and once on a scope change), not on every render.

## Library search box

The Library's search box (`#location-search`) uses `GET /search/quick` for its **Sermons** group (`sermonMatches` and their `occasions`). It
sends `limit=50` and `include_archived` from the Include archived switch, only after typing pauses, never for an empty query or one over
12 words, and drops an answer that is no longer the newest. Its **Locations** group is that response's `locations` array (mapped to the loaded directory by `place_id`, then
narrowed and sorted by the page's place filters and sort). While the answer is pending, or if the request fails or the query is over 12
words, the page filters the loaded directory instead so the box stays responsive. Isolation, operator handling and archived rules are the ones above, and
`tests/library-search.test.mjs` checks them with two workspaces. See [ui.md](ui.md) (Library search).

## `GET /sermons/:sermonId/find-in-notes`

Returns every version of the sermon with one status:

| `status` | Meaning | Extra fields |
|---|---|---|
| `matched` | Indexed and the query is in the notes | `match_count`, `excerpts[]` (up to 10) |
| `not_in_notes` | Indexed and the query is not in the notes | `match_count: 0` |
| `not_searchable` | No searchable text | `reason` only: `pending`, `revoked` or `unindexed` |

`reason`: `pending` for `awaiting_consent` and `queued`, `revoked` for `revoked`, `unindexed` for `not_indexed`,
`failed`, and `indexed` with no stored text (for example after a purge). Non-searchable versions never include an
excerpt or count. Every version of the sermon is reported; there is no cap or pagination.

## Indexing (module API, no HTTP route yet)

`src/search/index.ts` exports what the Google Doc ingest and consent flows will call:

- `indexVersion(db, {workspaceId, versionId, text, actorId?})` replaces the version's stored text, full-text entry
  and reference tokens, sets `indexing_state = 'indexed'` and writes a `version.index` audit row (counts only).
  It throws `IndexRefused` with `version_not_found`, `consent_required`, `empty_text` or `text_too_large`
  (400,000 characters). Consent means `index_consent_at` is set, `index_consent_by` is an active, accepted Owner of
  the same workspace, the state is `queued` or `indexed`, and the sermon is not deleted. The check is repeated inside the
  write, so nothing is stored if consent disappears in between.
- `purgeVersionIndex(db, workspaceId, versionId)` deletes the text, tokens and full-text entry. It does not change
  `indexing_state`: the revoke flow sets that. Search ignores any version whose state is not `indexed`, so a revoked
  version is invisible even before its purge runs.

## Tables (migration 0005)

- `note_texts`: one row per indexed version (`workspace_id`, `sermon_id`, `version_id`, `body`, `consent_at`).
- `note_fts`: FTS5 external-content index over `note_texts.body` kept in sync by triggers.
- `note_reference_tokens`: `workspace_id`, `version_id`, canonical `book`, `chapter`, `verse_start`/`verse_end`
  (both NULL for a whole chapter), `text_start`/`text_end` offsets and `consent_at`.

Composite foreign keys keep every row in its workspace, and deleting a version, sermon or workspace cascades to the
text, tokens and full-text entries. FTS5 and `json_each` are used, both available in D1.
