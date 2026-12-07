# Living Library UI

A private, signed-in single-page app on top of the [library API](library-api.md). Vanilla ES modules, plain CSS, no framework, no build step and no dependencies. A bundler was not needed: about 20 small modules load over HTTP/2 from the same Worker, and keeping the source as shipped makes the CSP trivial (`script-src 'self'`).

## Serving and access

- `wrangler.jsonc` declares `assets: { directory: "./public", binding: "ASSETS", run_worker_first: true }`. The Worker runs first for every request, so nothing in `public/` is reachable without passing the Worker. `env.staging` inherits it.
- Only `GET`/`HEAD` of `/` (the shell) and `/assets/*` are routed to `ASSETS` (`src/ui/assets.ts`). Anything else, including `/index.html`, is a 404 JSON `not_found` and never reaches the binding.
- Signed out: `/` returns the existing sign-in page, `/assets/*` returns 404. Signed in (valid, unrevoked session): the static shell and assets, with `cache-control: private, no-cache` (revalidated on every load so the session is re-checked), `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer` and a CSP of `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`.
- No data is embedded in the HTML. Account, workspaces, sermons and events all arrive through the authenticated API after load.
- The Google sign-in callback now redirects to `/` (the app) instead of `/welcome`. `/welcome` itself is unchanged.
- The UI hides write controls from Viewers, but that is presentation only. Every write is checked by the server (`403 forbidden` for Viewers before the body is read).

## Icon

The Sermon Bank mark is three shelf spines with a ribbon (`public/assets/icon.svg`, the source of truth). No asterisk or sparkle glyph ships in `public/`; a test enforces it.

- Generated from the SVG: `public/favicon.ico` (16, 32, 48), `assets/icon-32.png`, `icon-180.png` (apple-touch-icon), `icon-192.png`, `icon-512.png`. The 16px favicon frame comes from `assets/icon-16.svg`, a pixel-snapped variant (whole-pixel shapes) because the three spines blur together when the full mark is scaled to 16px. It keeps two upright spines of near-equal height, a third spine that leans as a stepped diagonal, a 1px brass ribbon on the middle spine, and the shelf, so it reads as books rather than a bar chart. Browsers use `icon.svg` for the tab (the 16px frame lives only in `public/favicon.ico`, which is not linked).
- The header and empty state use the SVG as a decorative `<img alt="">`. The visible "Sermon Bank" text stays the accessible name.
- Signed-out visitors cannot fetch `/assets/*`, so the sign-in page inlines its favicon (SVG) and apple-touch-icon (PNG) as `data:` URIs and its CSP allows `img-src data:` only. A test checks the inlined SVG matches `icon.svg` and that no asset is public when signed out.
- `/favicon.ico` is not routed by the Worker (only `/` and `/assets/*` are), so browsers use the `<link>` tags. The file is committed for tooling and a future route.

## Routes (hash based, so the Worker only serves `/`)

| Hash | View |
|---|---|
| `#/library` | Library: the location directory (Covers by default, or Quick rows, Table). Optional `?continent=asia&country=philippines&city=manila` holds the place filters |
| `#/locations` | Locations management (create, edit, cover or thumbnail, merge) |
| `#/locations/<uuid>` and `#/locations/none` | Location preaching history (`none` is the No location fallback) |
| `#/sermons/<uuid>[?loc=<uuid\|none>]` | Sermon detail (Details tab) with a breadcrumb back to that location's history |
| `#/sermons/<uuid>?tab=notes&q=grace` | Sermon detail, Find in notes tab with the query prefilled |
| `#/search?q=John+3%3A16&scope=everything\|bible\|notes[&archived=1]` | Global search, grouped by location |
| `#/settings/workspace` (default), `people`, `import[?batch=<uuid>]`, `docs[?sermon=<uuid>]`, `layout` | Settings sections |

Legacy addresses never dead-end. `#/library/calendar...` opens the Library, `#/library/rows` and `#/library/table` open the Library in that view, and `#/settings/places` opens Locations. Calendar data in the API is untouched.

Navigation is icon-only: Library, Search, Locations and Settings, each with an accessible name, a tooltip, a visible keyboard focus ring and `aria-current="page"` on the selected one. It sits in the side rail (Layout A), the top bar (Layout C) and the Original header, and collapses to a compact icon top bar on phones. There is no Calendar item and no view switcher option for one.

**The side rail expands.** It is icon-only by default. A toggle pinned to the foot of the rail, below the nav items, expands it so each item shows its label beside the icon, and collapses it again. The toggle is a real button with a name (*Expand navigation* or *Collapse navigation*) and `aria-expanded`, uses the standard panel-left glyph (PanelLeftOpen when collapsed, PanelLeftClose when expanded), and keeps focus when pressed. The choice is a device preference kept in `localStorage` (`sb_rail`) and shown on `<html data-rail>`, so it survives a reload. While the rail is expanded the top-bar layout switch is hidden from view and from assistive tech (focus moves to the toggle if the switch had it) and it comes back when the rail is collapsed. The width change only animates when the person allows motion. The top bar never expands: on a phone it keeps its compact icon bar and the icons scroll inside the bar when they do not fit, so the page itself never scrolls sideways.

## Views

The Library is the location directory. Each location is one card, row or table line. The page root carries `data-view="locations"`, each card `data-location-card`, the history page `data-view="location-history"`, Locations management `data-view="locations-manage"` and Search `data-view="search"`.

- **Library, Covers** (default): a grid of illustrated covers, or the location's uploaded thumbnail when it has one. Each card shows the name, city and country when known, unique sermon count, total preaching count and last preached date. Palette and motif come from the location's cover choice (or a hash of its id), so a location always looks the same. Motion is CSS only and is switched off by `prefers-reduced-motion: reduce`.
- **Library, Quick rows**: compact thumbnail, name, city, counts and recent activity. **Table**: unique sermons, total preachings, first and last dates. Both turn into stacked labelled rows at 720px so a phone never scrolls sideways. Covers stay two columns on phones where space permits.
- **Blank workspace**: with no locations and no sermons the Library shows an empty state whose actions read, left to right (and top to bottom on a narrow phone), **Add location** then **Add sermon** (DOM order is visual order). Add sermon asks for a title only and opens the new record under No location. Viewers see the explanation and no actions.
- **Sort and filter**: sort by recent, name or preaching count. Most preachings orders strictly by count, the No location fallback included. Recent and name keep No location last. The filter matches location names and aliases. The **No location** fallback is listed when any preaching has no place. Its card, row and table line count sermons that have no preaching at all, so its subtitle adds how many (for example "1 sermon not preached yet") when any exist.
- **Include archived**: a labelled switch (a native checkbox with `role="switch"`, so Space toggles it) on the Library, on every location history and on Search. It is off by default, so archived sermons are left out of the counts, the totals and the history rows. Turning it on lists them (flagged Archived) and fetches the place counts again with `include_archived=true`. Library and history share one choice for the visit and it is not saved. Search sends `include_archived=true` (or `false`) and records the choice in the address (`archived=1`).
- **Location history** (`#/locations/<id>`): opens in **Table** and never inherits the Library's view. One sermon preached several times at the location is one row: title, Scripture, every date preached there (shown with its precision), the count there and whether PDF notes exist (from the sermon row's `has_pdf`, true only for a stored PDF whose access is not revoked, so Google Doc, external and pending versions never show as PDF notes), newest occurrence first. Covers and Quick rows are also available. The Library view and the history view are saved separately (`locationView`, `historyView`) and reset to Covers and Table.
- **Edit sermon from a history row**: Editors and above get an **Edit** button on each history row and card (Quick rows are whole-row links, so they open the detail, which has Edit). The editor opens over the history, loaded with the whole sermon so the description is kept, never navigates to Settings, and returns focus to the row's Edit button when it closes. The same editor opens from the sermon detail.
- **Sermon detail**: opened from a row or title (keyboard operable), with a location breadcrumb back to the history it came from. It shows the complete cross-location history with every date, the notes and metadata, and the existing actions: Edit, Add preaching, Archive/Restore for Editors, Admins and Owners. Archive and Restore ask for confirmation, with focus on Cancel. Returning keeps the search, filter and view.
- **Add preaching**: one dialog, reachable from the Library, a location history and a sermon. It preselects the contextual location or sermon. Pick an existing sermon or create one, pick a location (or No location), set a date with its precision and optionally attach a PDF. The submit button is disabled while the request is pending, and a `409 duplicate_occasion` shows as a validation message on the form. Editing one occasion changes only that occasion. Editing sermon metadata is shared by every occasion. An existing versioned note is never replaced silently.
- **Locations management** (`#/locations`): a searchable table with thumbnail, name, city and country, unique sermons, total preachings, last preached and an Edit action for Editors and above. Empty locations are listed. The No location fallback is shown and can be neither renamed nor deleted. Create a location with no sermons, edit its name, city and country, pick an illustrated cover or upload or remove a thumbnail (PNG, JPEG or WebP, checked locally for type and 2 MB, the server decides), or merge it into another with an impact preview. An edit sends only the fields that changed. Viewers see no write controls.
- **Library filters**: above the list, three native selects (`#location-filter-continent`, `-country`, `-city`) and a **Clear filters** button, in a group labelled "Filter by place". The directory shows every location by default, sorted by **Most unique sermons** (the default; Recently preached, Location A–Z and Most preachings stay available). Each select lists only values present in the workspace's locations: a continent narrows the countries, a country narrows the cities, and a selection that no longer fits is dropped. Locations with no country or city (or a country the app does not recognise) are listed under **Unknown**. The continent is derived from the country in `public/assets/js/countries.js` (standard names, common spellings and two-letter codes), because the workspace stores only a country. The filters apply together with the name or alias search in Covers, Quick rows and Table, and stack full width at 720px. The selection lives in the address as folded lower-case values and is written with `replaceHash` (no new history entry and no redraw, so a select keeps focus); the Library link on a location page and a sermon opened from one points back at the same filtered list, while the side rail's Library link starts fresh.
- **Library search** (`#location-search`): typing filters the locations on the page at once (name, city, country or alias, together with the place filters, in the chosen view) and, after a 300 ms pause, asks `GET /search/quick`. When that answer arrives, its `locations` become the Locations group (still narrowed by the place filters and the chosen sort) and its `sermonMatches` the Sermons group (title, series, Scripture, tags, or a Bible reference's passage). With a search typed the results are two groups, each a `section.library-search-group` with `data-search-group`: **Locations (n)** and **Sermons (n)**. `#results` carries `data-search-phase` (`idle`, `loading`, `ready`, `failed`, `too-long`) so a capture can wait for the answer. A group with nothing to show is left out, so a location-only or sermon-only match shows one group. When neither has a match the empty state reads "No locations or sermons match your search", with **Clear search**. A search of more than 12 words is not sent (the server refuses it): the locations keep filtering on the page and a notice says sermons use up to 12 words. Words are counted as the server counts them (runs of letters and digits, so "don't" and "a-b" are two words each), and a search with no word in it, such as `-` or `?`, is not sent at all: no Sermons group and no error, only the page's own location filter.
  - A sermon hit (`data-library-sermon`) shows its title, series and Scripture, what it matched on, and a link for every location it was preached at with its dates (**No location** for an unplaced or unpreached sermon). The title opens `#/sermons/<id>?loc=<location>` with a location already listed above it, else one the place filters allow, else its newest, so the sermon page's breadcrumb reads Library › Location › Sermon details. The place filters apply to sermons by where they were preached.
  - **Include archived** goes to the request (`include_archived`) and archived hits are flagged Archived. Results come only from the workspace in the address, and operators (`OR`, `*`, `NEAR(`, quotes) are plain words, as on the Search page.
  - The query, the filters, the sort and the view are kept in the page state, so Back from a sermon or a location returns to the same search and results without a new request (a write drops the held answer). **Clear search** (shown beside the count, and in the empty state) restores the directory with the filters and view unchanged.
  - Loading and errors are accessible: a persistent `role="status"` `aria-live="polite"` region (`#library-sermon-status`) speaks "Searching sermons…", then the count line or "Sermon search failed."; the loading line is `aria-busy`, and a failed request shows an inline `role="alert"` message with **Try again**, while the locations stay. Only the newest search counts: an earlier answer arriving late is dropped. All of it is keyboard reachable: the box, Clear search, each link and Try again are native controls in reading order.
  - The logic lives in `public/assets/js/library-search.js` (debounce, one request in flight, stale answers dropped) and `views/library.js`; the server side is unchanged (see [search.md](search.md)).
- Library data loads once per workspace and is reloaded after each write. Sorting and filtering the directory are client-side, and so is the location half of the search.

### Search and Find in notes

- **Grouping**: results are grouped by location. A sermon preached at several locations appears under each one it matches, with every permitted location and date listed and a link to the context-specific detail. A location whose name or alias matches shows even with no sermons. Returning from a result restores the query and scope.
- **Scopes** (client-side, over one response): *Everything* shows both groups, *Bible verses* needs a Bible reference (otherwise it says so and shows nothing), *Inside notes* hides passage matches. Changing scope does not search again. "Include archived sermons" is part of the address.
- Inside each location, two visibly separate lists stay apart. **Sermon passage (metadata)** comes from a sermon's own Scripture references and says its notes were not read. **Found in notes** shows the version name, source, match count and an excerpt with `<mark>` highlights built from the response's `highlights` offsets (text nodes only, bad or overlapping ranges are dropped or merged).
- Every result links to `#/sermons/<id>?tab=notes&q=<query>`, so the sermon opens on **Find in notes** with the query already in the box and the search run.
- **Find in notes** lists every version of the sermon with one status: *Found in notes* (count and excerpts), *Not in notes* (searchable, no match) or *Not searchable* (waiting for consent, revoked, or not indexed) with no excerpt.

### Settings

Sections are shown by role. A hidden section that is opened by address says it is not available and makes no request. This is presentation only: the server still answers `403` to the same calls.

| Section | Who sees it | What it does |
|---|---|---|
| People & Access | Owner, Admin | Members from `GET /members`, invite (email and role, roles the actor may grant), change role, revoke with confirmation. The invitation token is shown once in a dialog with a Copy button and exists nowhere else. No email is sent. A person with no workspace can redeem the code on the "no workspace yet" screen. |
| Import Review | Owner only | Upload the history CSV (only stages rows), summary counts, a row table with flags, filter and 50-row pages, attest (explicit confirmation, one row or the selection), ignore, approve (single or the attested selection) and rollback with confirmation (a blocked rollback is reported as a conflict). The batch id lives in the address (`?batch=`), so a reload reopens the review. |
| Docs & Privacy | everyone (controls by role) | Pick a sermon, see each version's state. Editors and above upload a PDF (checked locally for type and 10 MB, the server decides) or add a PDF version in one step. Owners consent (confirmation) and revoke (final, deletes the text). Download shows while a file exists and access is not revoked. |
| Workspace | everyone | Workspace name, your role, counts, what each role can do, and switching workspaces. |
| Layout | everyone | Navigation layout, the default Library and history views with a **Reset views** button, and a link to Locations. Reached from the Layout link under the section list. |

Places moved out of Settings. Rename and merge (with the **impact preview**, which must be run for the chosen target before Merge is enabled) are on Locations management. The preview counts preachings the way the location rows do and names archived preachings separately ("5 in total afterwards, plus 1 archived"), because a merge also moves archived sermons' preachings.

### Saved view choices

`public/assets/js/prefs.js` remembers the layout, Library view (`locationView`), history view (`historyView`), sort, Active/Archived, series filter, search scope and workspace. It keeps them in two places:

- **localStorage** (`sb_prefs`): read synchronously at boot, so the saved layout and views apply before the first paint. Offline the saved layout still applies, but the library list itself needs the server.
- **The account** (`PATCH /api/me`, see [auth handoff](auth-handoff.md)): once `/api/me` answers, the account's choices win over localStorage, except for keys changed locally and not yet sent.

A change applies at once, is written to localStorage, and is sent to the account. If the write fails (offline), the key stays pending and is sent on the browser's `online` event or on the next load. Opening `#/library` without a view uses the saved Library view. An explicit view in the address wins for that visit and becomes the saved choice. A location history always opens in the saved history view, never the Library's. Signed out, or with localStorage unavailable or holding bad JSON, the app falls back to the defaults (layout `a`, Library Covers, history Table).

### API addition

`GET /api/workspaces/:id/members` (Owner and Admin, `403` for Editor and Viewer, `404` outside the workspace) returns `{"members":[{"account_id","display_name","email","role","accepted_at"}]}` for every accepted, unrevoked member (no row cap), Owner first. It is the read side of the existing `PATCH /members/:accountUuid`. Pending invitations are not listed.

### Places paging

`GET /places` answers one page at a time. A page carries a top-level `next_cursor` (a string, or `null` on the last page) and the client sends it back as `?cursor=`. `listAllPlaces` in `public/assets/js/data.js` loads every page, takes the No location summary from the first, and still works when the field is absent. The Library directory, Locations management, the Add preaching picker and a location opened from Search all read the list it builds, so none of them stops at the first page. A cursor that repeats, or a chain that does not end, fails the load instead of showing a short list.

## States and accessibility

- Loading (`role=status`, `aria-busy`), empty, error (`role=alert`, retry), access denied (404/403 from the workspace) and signed out (401, link back to sign-in). A signed-in account with no workspace gets a create-workspace form. Any signed-in account can create one. The name is checked like the server does (3 to 120 characters, trimmed). The header switcher lists the account's workspaces and ends with **New workspace**, which opens a dialog with the same name field. Creating one reloads the workspace list and opens the new workspace.
- Errors shown to people come from fixed text keyed on HTTP status and error code. Server text is never displayed.
- Search and Find in notes results, their loading line and the "not a Bible reference" notice are spoken through the one persistent `#announcer` live region (the page re-renders, so a region created with its text would not be reliably announced). The Library count uses it too.
- When a re-render replaces the focused control (a search run, a saved dialog) focus goes to its replacement (same id, name or label, and the same position among identical controls such as the Rename button of one row), else to the page heading, never to `<body>`. This holds for Settings sections too: a section reloads after a save, and focus follows the button that opened the dialog. A dialog whose opener was replaced while it was open does the same when it closes.
- Headings: one `<h1>` per view (a location history's is the location name), cards and group headings are `<h2>`, with no skipped level.
- Contrast: body text, chips and every cover palette are at least 4.5:1, form borders use `--control-edge` (at least 3:1). `tests/ui-shell.test.mjs` reads the colours from `app.css`.
- On a phone (720px and below) the navigation is a compact icon top bar. Quick rows and Table hide the decorative shelf and use a compact one-line hero with the stats and reachable actions; Search also tightens its form and result spacing. Forms and dialogs are full width. The desktop hero and Covers remain full-sized.
- Dialogs use native `<dialog>.showModal()` (page behind is inert, Escape closes), wrap Tab and Shift+Tab, label themselves from their title and return focus to the opener.
- Visible `:focus-visible` outline, skip link, one `<h1>` per page, labelled controls, `aria-current` for the current page.
- All API text is inserted as text nodes. The code base has no `innerHTML`, inline styles or inline scripts (a test enforces this).
- Visual direction follows the Living Library + Chronicle prototype: sage, paper and moss palette, Georgia for headings and the system sans for UI. No Favor logo or fonts.

## Tests

`tests/ui-shell.test.mjs` and `tests/ui-pages.test.mjs` run under `pnpm test` with no extra dependencies. It covers Worker gating, static-asset hygiene (no external URLs, no injection sinks, reduced-motion and focus CSS), the pure models, and the whole app under a small fake DOM against the real API handler and the in-memory D1 (roles, location directory and history, Add preaching, Locations management, legacy routes, states, focus handling). `ui-pages.test.mjs` covers search, Find in notes, the members route and every Settings section the same way, including role gating, confirmations and the one-time token.

## Not covered yet

- Screen reader, Safari and Firefox passes. The Chrome pass at 1440, 820, 390 px and 200% zoom is in [qa/issue-2-browser-a11y.md](qa/issue-2-browser-a11y.md). Follow-ups there: QA11 (invitation email error is not tied to its field) and QA12 (loading screens still use a region created with its text).
- Version editing, deleting a preaching, creating Google Doc versions, renaming a workspace and listing pending invitations. There is no API for the last two, and Google Doc ingest is not built.
