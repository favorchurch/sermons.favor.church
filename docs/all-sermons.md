# All Sermons

Two read-only endpoints for the All Sermons view: a list with one row per sermon and a timeline with one entry per preaching. Code: `src/catalog/`. Paths are relative to `/api/workspaces/:workspaceId`, like the rest of the [library API](library-api.md). They live under `/all-sermons` and not `/sermons/<word>`, because `/sermons/:sermonId` answers `404` to any segment that is not a UUID.

Any member may read, Viewers included. A non-member gets the bare `404`.

## What is counted

- A deleted sermon and a sermon merged away never appear, and neither do their preachings, in rows, entries or totals.
- Archived sermons and their preachings appear and count only with `archived=include`. The default is `archived=exclude`.
- A sermon's tags are its active ones only (`manual` and `accepted`). A hidden or removed tag never shows on a row and never satisfies a tag filter. See [tags.md](tags.md).
- Everything is scoped to the workspace. A tag id from another workspace matches nothing.

## Total and default grouping

Both responses carry `total_preachings`: the preachings of live sermons in the request's archived scope. A tag filter does not change it, so the grouping stays the same while filtering. `default_grouping` is derived from it:

| Total preachings | `default_grouping` |
|---|---|
| fewer than 40 (0 to 39) | `year` |
| 40 to 200 | `month` |
| 201 or more | `week` |

## GET /all-sermons

Query: `sort`, `dir`, `archived`, `tag_id`.

| Parameter | Values |
|---|---|
| `sort` | `last_preached` (default), `title`, `scripture`, `times_preached`, `created` |
| `dir` | `asc` or `desc`. Default `asc` for `title` and `scripture`, `desc` for the rest |
| `archived` | `exclude` (default) or `include` |
| `tag_id` | A tag id. Repeat it or comma separate several: a sermon must have **all** of them (AND). At most 20 distinct ids. A tag that does not exist matches nothing, so the list is empty |

An unknown `sort`, `dir` or `archived` value, a malformed or too long `tag_id`, is `400 {"error":"invalid_request","field":"<name>"}`.

Title sorts ignore case. `scripture` sorts by the first scripture reference as text (not in Bible book order). Sermons with no value (no preachings or no dated one for `last_preached`, no reference for `scripture`) always come last, in either direction. Ties break by title (ignoring case), then id.

```json
{
  "sermons": [{
    "id": "…", "title": "Grace Abounds", "series_name": null,
    "scripture_references": ["Romans 5:20"],
    "times_preached": 5,
    "last_preached_on": "2025-06-08", "last_date_precision": "exact",
    "locations": [{ "place_id": "…", "name": "Zion Hall" }],
    "tags": [{ "id": "…", "name": "Hope", "status": "manual" }],
    "archived": false, "archived_at": null, "created_at": "2026-01-01 00:00:00"
  }],
  "sort": "last_preached", "dir": "desc",
  "total_preachings": 120, "default_grouping": "month",
  "limit": 5000, "truncated": false
}
```

- `times_preached` counts every preaching of the sermon, dated or not. It is 0 for a sermon with none.
- `last_preached_on` is the latest dated preaching (`null` when none is dated) and `last_date_precision` its precision. A year-only or month-only date is stored as the first day of the period, as everywhere else.
- `locations` lists each place the sermon was preached at once, by name (ignoring case). Preachings with no location add nothing.
- `tags` are in the sermon's own order.

## GET /all-sermons/timeline

Query: `dir` (default `desc`, newest first), `archived`, `tag_id` (all as above), `grouping` (`year`, `month`, `week` or `default`) and `sort` (only `preached_on`, accepted so a stray value is still a `400`).

```json
{
  "entries": [{
    "event_id": "…", "sermon_id": "…", "title": "Grace Abounds", "sermon_archived": false,
    "preached_on": "2025-06-01", "date_precision": "exact", "raw_date": "June 1st", "occasion": null,
    "place_id": "…", "place_name": "Zion Hall", "version_id": null, "version_label": null,
    "number": 2, "times_preached": 4, "group": "2025-06"
  }],
  "dir": "desc", "grouping": "month", "default_grouping": "month",
  "total_preachings": 120, "limit": 5000, "truncated": false
}
```

- One entry per preaching of a sermon that passes the filters. Ordered by date in `dir`, undated preachings last in either direction. Same-day ties: sermon title, then `number`.
- `number` is the re-preach number: 1 for the sermon's first preaching, 2 for the next. It counts all of the sermon's preachings in date order (same day: creation order), so a filter never renumbers. Undated preachings are numbered after the dated ones. `times_preached` is the sermon's total, so a client can show "2 of 4".
- `grouping` is the one applied: `default_grouping` unless `grouping` asks for another. `group` is the entry's bucket under it: `2025`, `2025-06` or the ISO week `2025-W23` (the week belongs to the year of its Thursday, so `2024-12-30` is `2025-W01`). It is `null` when the date is not known that finely: undated, a year-only date under `month` or `week`, a month-only date under `week`.

## Limits

- Each response holds at most **5000** rows (`limit`). When more matched, the first 5000 in the requested order are returned and `truncated` is `true`. There is no paging. Narrow with `tag_id` or `archived`. `total_preachings` is always the true total.
- A request runs a fixed number of statements (the total, then the rows with locations, tags, counts and numbers computed in the same query), however many sermons the workspace has.
