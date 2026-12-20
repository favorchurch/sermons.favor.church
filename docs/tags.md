# Tags

A tag is a short label on a sermon. Migration 0016 adds a workspace vocabulary (`tags`) and each sermon's relationship to it (`sermon_tags`). `sermons.tags_json` stays as a cache of the active tag names, so every reader that already uses `tags` (library, search) is unchanged.

## Model

- `tags`: one row per name in a workspace, unique on `name_key`. A name is NFKC-normalized (so `①` and `1`, or fullwidth and ASCII letters, are one name) with runs of whitespace collapsed, and its key is that name with each character lowercased. The first spelling stored wins. The same rule is applied by the API (`src/tags/names.ts`) and by the migration backfill. SQLite has no Unicode normalization, so the backfill runs the NFKC algorithm over the whole name (decompose, put combining marks in canonical order, compose, compose Hangul jamo) from tables generated with JavaScript's NFKD, NFC and `toLowerCase`. Tests check the tables and run the whole backfill against `tagName` and `tagKey`.
- `sermon_tags.status`: `manual` (typed by a person), `accepted` (a suggestion that was accepted), `suggested` (a stored suggestion nobody has decided on), `hidden` (a suggestion dismissed for this sermon) or `removed` (taken off). Only `manual` and `accepted` are active: they count toward the limit and appear in `tags_json`, in `position` order.
- `hidden` and `removed` rows are kept so a name is never suggested again for that sermon. Adding the name by hand makes it active again.
- A name is 1 to 40 characters (after NFKC) with no control characters (tabs and newlines included). Runs of whitespace collapse. A sermon has at most 20 active tags. Over the limit is `400 {"error":"tag_limit","field":"tags"}`, an invalid name is `400 {"error":"invalid_request","field":"name"}`.
- Adding or accepting a name that exists in the workspace reuses its row. A new row is created only for a new `name_key`. Hiding a new word also creates the row, but a tag no live sermon uses is not listed by `GET /tags` and does not influence suggestions.
- Backfill: every entry of an existing `tags_json` became a `manual` tag (entries kept in order, at most 20 and 40 characters each, NFKC, case and whitespace duplicates collapsed, non-text and blank entries skipped), and `tags_json` was rebuilt from the result. Migrated names and keys equal what `tagName` and `tagKey` give for the same text, including names whose marks reorder or combine across characters. The one difference is that a name longer than 40 characters is cut to 40 instead of refused.

## Routes

Paths are relative to `/api/workspaces/:workspaceId`. Reads: any member. Writes: Owner, Admin, Editor (Viewer gets `403` before the body is read). A missing or foreign sermon or tag id, and a deleted sermon, is the bare `404`. A merged-away sermon id is answered by the alias layer (`307` for a read, `409 sermon_merged` for a write).

| Method | Path | Notes |
|---|---|---|
| GET | `/sermons/:id/tags` | `{tags:[{id,name,status}], suggested:[{id,name,existing,uses}], hidden:[{id,name}], limit:20}`: the active tags, the suggestions for the sermon's text as it is now, and the tags hidden for this sermon. Suggestions are computed on every read, so a title, series, description or note change shows at once, and the read writes nothing. Stored `suggested` rows that the computation does not return (the note job stores generated tags this way, DESIGN.md rule 25) follow the computed ones. `id` is the workspace tag a suggestion already has (an existing tag or a stored suggestion), `null` for a new word |
| POST | `/sermons/:id/tags` | `{name}`: add by hand. `201` when it became active, `200` when it already was. Returns `{created, tag, tags}` |
| DELETE | `/sermons/:id/tags/:tagId` | take an active tag off (`404` if it is not active on this sermon). Returns `{removed, tags}` |
| GET | `/sermons/:id/tag-suggestions` | `{suggestions:[{name, existing, uses, tag_id}]}`: up to 8 computed phrases, plus any stored `suggested` rows (the note job's) they do not already name, so the list can pass 8. `tag_id` is the workspace tag the phrase already has (an existing tag or a stored suggestion), else `null`. Writes nothing |
| POST | `/sermons/:id/tag-suggestions` | compute the suggestions and store them as `suggested` rows (creating tags for new words, replacing undecided suggestions), so every one has a `tag_id`. Same body as the GET response. Editor and above |
| POST | `/sermons/:id/tags/:tagId/accept` | no body. Makes that workspace tag an `accepted` tag of the sermon (a `suggested`, `hidden` or `removed` row is reactivated). `201` when it became active, `200` when it already was, `400 tag_limit` over the limit, `404` for a tag id of another workspace |
| POST | `/sermons/:id/tags/:tagId/hide` | no body. A `suggested` row becomes `hidden`; a tag with no row gets a `hidden` row; `200 {hidden, changed}`. `409 already_tagged` for an active tag. A `removed` row stays removed |
| POST | `/sermons/:id/tag-suggestions/accept` | `{name}`: the same as accept by id, for a phrase that has no tag id yet |
| POST | `/sermons/:id/tag-suggestions/hide` | `{name}`: the same as hide by id |
| GET | `/tags` | the workspace vocabulary, most used first: `{tags:[{id,name,uses}]}` (up to 500) |

`POST /sermons` and `PATCH /sermons/:id` still take `tags[]`. It is a full replacement through the same model: the listed names become the active tags in that order (active ones keep their status), tags left out become `removed`, and the same name rules apply. Duplicates by case collapse to the first spelling.

Every tag write records one `audit_events` row (`sermon.tag.add`, `.accept`, `.hide`, `.remove`; target type `sermon`, target id the sermon) with the tag id and status, never the name. A request that changes nothing records nothing. `PATCH` and create keep their own `sermon.update` and `sermon.create` rows.

## Suggester

Local and deterministic: no network, no model. It reads the title (300 characters), series (300), description (4000) and up to 20000 characters of indexed note text, and returns at most 8 phrases of 1 to 3 words. It also reads the sermon's scripture references (each book named is a candidate, weighted like a title word) and skips common verbs as single-word tags and any place name or alias.

- Candidates are 1 and 2 word phrases without stop-words, and 3 word phrases with only a link word (of, for, in, to, on, with) in the middle. Words shorter than 3 letters, English and common Filipino function words, handout boilerplate (sermon, series, notes and so on), numbers and Bible book names (including aliases and multi-word names) are dropped, and no phrase spans punctuation or one of those.
- Score is the weighted number of occurrences: title 3, series 2, description 1.5, notes 1 (a note word counts at most 5 times). A new word needs 2 (a phrase 3). A phrase the workspace already uses as a tag needs 1, and gets a bonus that grows with its use, so it ranks above an otherwise equal new word and keeps the workspace's spelling (`existing: true`).
- Ties sort by more words, then alphabetically. A single word that only repeats part of an already chosen phrase with at least its score is dropped.
- Never offered: a tag the sermon already has a decided row for (active, hidden or removed). Stored `suggested` rows are not decisions, so a refresh may keep or replace them.

## Correction to the 0018 comment

`migrations/0018_note_jobs.sql` says a generated tag is an `accepted` `sermon_tags` row. That is out of date: since Phase B the note job stores generated tags as `suggested` rows, and a person accepts one with + Add (DESIGN.md rule 25). 0018 is applied in prod and is not edited.

## Merge and unmerge

A merge **copies** the merged-away sermon's active (`manual` and `accepted`) tags onto the survivor in the same transaction. The source keeps its own rows.

- Union by tag: a tag the survivor has any row for (active, hidden or removed) is not copied, so the survivor's own decision stands.
- The survivor ends with at most 20 active tags. Copying stops at the cap and the overflow stays on the source only. When the source had tags, the `sermon.merge` audit row gains `tags_copied`, `tags_dropped` and `dropped_tag_ids`.
- Copied rows carry the merge id (`sermon_tags.merge_id`). A person who removes, re-adds or hides a copied tag takes it over (the marker is cleared). Editing the list with `PATCH` leaves untouched copies marked.
- Unmerge runs after the existing guards (survivor live, source not deleted since the merge) and deletes exactly the rows still marked with that merge id, then rebuilds `tags_json` for both sermons from the model, which restores the source's own tags. Tags a person added or took over since stay. The `sermon.unmerge` audit row gains `tags_removed` when any were removed.
