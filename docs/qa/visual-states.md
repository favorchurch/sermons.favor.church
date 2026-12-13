# Visual states: location-first UI

Every state the visual review needs for the location-first UI, in Office state-step syntax. Each state loads its own URL, so no state depends on the one before it. The last step of a state is its `-> expect` selector, which must be visible (or focused, for `:focus`) before the capture.

`name = navigate <path-or-hash> ;; click <selector> ;; type <selector> <text> ;; select <selector> label:<option text> ;; wait <selector> -> expect <selector>`. Steps inside one state are separated by ` ;; ` and states by `; ` (a single `;` between steps would split the state in two). `wait` takes a selector, not a number of milliseconds: it waits for that element to become visible. Office pauses 400 ms after every step and checks `expect` right after the last one, so a state that depends on an asynchronous result needs a `wait <selector>` step before the `expect`.

## How these were verified

401 states, run against the theme preview at 1280x800 and 390x844 as described below. They include the 34 added by T5 under Search page scopes, snippets and quick-filter jump, and the T6 People & Access invitations, Trash and sermon delete states (the sermon merge, merged-address and location-history states were also captured at 1440x900):

```sh
node --experimental-strip-types --experimental-sqlite scripts/theme-preview.mjs --port <free port>
```

The Library states that use the sort, Include archived or place controls (`library-sort-*`, `library-filters-*`, `library-include-archived`) were changed for the Filters sheet and re-run alone at 390x844 and 1280x800 with the same Playwright calls (a throwaway driver, not Office's own parser): every one passed at both widths, with no sideways scroll. They use `&preview=fresh` where they relied on clicking Covers first (a click is blocked by the open sheet), `&preview_filters=` (see Conventions) and, for `library-filters-no-match`, the filter in the address. The thirteen `locations-complete-*` states (Locations to complete) were each run at 390x844 and 1280x800 with the same kind of throwaway Playwright-style driver: every step and `expect` selector matched, and none scrolled sideways. The fourteen `library-search-*` states (Locations/Everything toggle, the Locations-mode no-match action, and the grouped, location-only, sermon-only, no-match, archived-off and include-archived results in Everything mode) were each run at 1440x900 and 390x844 with a throwaway Chrome driver (not Office's own parser) against the theme preview: the seven Everything-mode states ended on their expected element at both widths with no sideways scroll. The Library box lists locations only, so none of them expects sermon results from it: the states that reach them either click `[data-search-mode=everything]` after typing, or start on the search route (`#/search?q=<q>&scope=everything`), and wait for `[data-search-location]` (or `[data-state=no-match]`) before the capture. The Search page in this base has no `[data-search-group]` or `data-search-phase` marker, so those are the waits used. `tests/library-search.test.mjs` covers the behavior. Every `click`, `type` and `select` selector matched exactly one element, every `wait` and `expect` selector became visible, and no state made the page scroll sideways, at those widths. Each state waits for its first control (or, with no control, its expected element) before acting, so a slow first render on a loaded machine does not fail it; all 310 captures passed at a load average above 400. The check parses the states with Office's own `office.visual.states` and runs each step with the same Playwright calls Office uses: it opens the first `navigate` address, ignores any later `navigate` step (so a state never depends on a second navigation), and waits 400 ms after each step. The merge, Editor, Viewer, merged-address and history-table states were also captured as images at both widths and read: the old address `#/sermons/b1000000-0000-4000-8000-000000000002` (Walking on Water) opened directly, as an Owner and as a Viewer, ends on Grace Enough for Today (`b1000000-0000-4000-8000-000000000001`) with the "That address belonged…" toast visible; the merge states open Grace Enough for Today (draft) (`b1000000-0000-4000-8000-000000000900`), choose Grace Enough for Today, show the dry run, then confirm (toast and survivor) or fail (message, dialog open); and the Location history Table puts each occasion's date and version in one row. The rail toggle is not offered on a phone, so its click behavior (expand, collapse, persistence across reload) is covered by the unit test in tests/ui-shell.test.mjs and not by a captured state.

The 27 `all-sermons-*` states (All Sermons list, timeline and tag chips; the four `all-sermons-link-*` states and four `detail-tag-link*` states for tag links and deep links were added later, see the next paragraph) were each run at 1280x800 and 390x844 (54 runs) with a throwaway Chrome DevTools-protocol driver (not Office's own parser) against the theme preview on 2026-12-09: every `wait` and `expect` selector became visible, every click and select matched one element, and no run scrolled sideways. They were also captured as images and read, in layouts A, C and Original and for Owner, Editor and Viewer. The states that change a saved sort, view or grouping use `preview=fresh` or `preview=editor`, which reset on every load, so no state leaves a choice behind for the next one.

The eight tag-link and deep-link states (`all-sermons-link-tag`, `all-sermons-link-two-tags`, `all-sermons-link-timeline`, `all-sermons-link-sort`, `detail-tag-link`, `detail-tag-link-layout-c`, `detail-tag-link-original`, `detail-tag-link-viewer`) were each run at 1280x800 and 390x844 (16 runs) on 2026-12-13 with the same kind of throwaway driver: every `wait`, `click` and `expect` matched, each click matched one element, and no run scrolled sideways. Their screenshots were read for the Owner and Viewer fixtures in layouts A, C and Original.

The 16 `tag-editor-*` states (Tags on the sermon detail) were each run at 1280x800 and 390x844 (32 runs) with a throwaway Chrome DevTools-protocol driver (not Office's own parser, with focus emulation so `:focus` expects match) against the theme preview on 2026-12-09: every `wait` and `expect` selector became visible or focused, every click and type matched one element, and no run scrolled sideways. They were also captured as images and read, in layouts A, C and Original and for Owner, Editor and Viewer. The states that write use `fresh`, `editor`, `tags-full` or `save-error`, so none leaves a tag behind.

The Locations to complete link (an editor-only link added by a later task) folds under the page title at 640px and narrower, so the first location card still starts at 199px of a 390x844 screen with the link present (checked on the stacked tree, default fixture). The two `library-filters-*-mobile` states above were run at 390x844 with a throwaway Chrome driver (not Office's own parser): both pass, the badge reads `2`, and after Clear search the query is empty with both cards back.

The seven T7 `pdf-retry-*` and `import-*` states were run at 1280x800 and 390x844 against the theme preview. All 14 expected selectors appeared, page scroll width equalled viewport width, and Viewer had no Retry button. Captures are in `.scratch/T7/shots`.

## Conventions

- **Fixtures and layouts** come from the query string, so each `navigate` carries `?preview=<fixture>&preview_layout=<a|c|original>`. Fixtures: `default`, `empty` (locations, no sermons), `blank` (no locations and no sermons), `error`, `loading`, `denied` (workspace access refused), `no-workspace`, `viewer` (the preview user is a Viewer), `editor` (the preview user is an Editor; it starts from the seeded data on every page load, like `slow` and `fresh`, so a merge can be captured at each width), `slow` (every write waits 3.5 s, so the pending state can be captured), `fresh` (writes at once on data that starts over on every page load, for completed saves that take several writes), `save-error` (every API write except saving the layout choice fails with a server error before it reaches the database; the dry-run preview of a sermon merge is only a read, so it still works and the confirm is what fails) `tags-full` (Grace Enough for Today has 20 tags, the most a sermon can have; it starts from the seeded data on each page load, like `fresh`), `invite-limit` (20 invitation sends in the last day, so the next invitation or Resend is refused with the 429 message; it writes nothing, so it keeps its data) and `many` (Riverbend Church has 604 locations: 600 empty ones named Mission Site 001 to Mission Site 600 sit between Lakeside Hall and Riverbend Chapel in name order, so Riverbend Chapel is the 605th and Mission Site 550 the 554th, both past the old 500-location limit; `GET /places` answers in pages of up to 500 with a top-level `next_cursor`). `viewer`, `editor`, `blank`, `slow`, `fresh`, `save-error`, `tags-full`, `invite-limit` and `many` use their own database, so writes there never change the other fixtures; `slow`, `fresh`, `editor` and `tags-full` start from the seeded data on each page load, so a save captured on desktop can be captured again on a phone. View choices (Library and history views) are saved to the account, so a state that needs one view clicks it first or uses `fresh`.
- **Session:** the preview owner's session never expires (`PREVIEW_SESSION_EXPIRES_AT`, 9999-12-31), so a capture of every state at two widths, which can run for over an hour, never lands on the sign-in screen part-way through.
- **`&state=<name>`** is ignored by the app. It makes the address unique, so the browser loads a fresh document and a dialog left open by an earlier state cannot carry over. Keep it.
- **`&preview_rail=<collapsed|expanded>`** sets the stored side rail choice before the app starts, so a navigation state does not depend on the state before it.
- **`&preview_focus=<target>`** puts keyboard-style focus on one control (see below). Unknown targets are refused.
- **`&preview_motion=reduce`** emulates `prefers-reduced-motion: reduce` for the page. A state cannot set the browser's preference, so each stylesheet the page links is served with its reduce query matching and its no-preference query never matching, and the real reduced-motion rules apply. Any other value is refused. Use it only in a state that needs reduced motion.
- **`&preview_filters=<open|archived>`** works the Library's Filters sheet once the page has rendered. On a phone the sort, Include archived and place controls sit in that sheet, behind a button the steps cannot count on at every width, so a state that needs them carries this flag: `open` opens the sheet (the controls are then visible at 390px, and already on the page at 1280px), `archived` turns Include archived on and closes the sheet again. Both finish by setting `data-preview-filters="done"` on `<html>`: a state that types afterwards starts with `wait html[data-preview-filters=done]`, because a modal sheet leaves its inputs behind it unable to take typing. A place filter needs no sheet when it is set from the address (`#/library?continent=oceania`). Unknown values are refused.
- **`&preview_file=<kind>`** chooses a synthetic file for the next thumbnail or PDF notes field that opens in a dialog and fires its change event, so the app's own checks run (a thumbnail or PDF is checked at once, a thumbnail is previewed at once, and Save stays off while the file is refused). It fills the first matching field of the page load only: `thumb-bad-type` (a GIF), `thumb-too-large` (a PNG over 2 MB), `thumb-valid` (a 16x16 PNG), `pdf-bad-type` (a Word file), `pdf-too-large` (a PDF over 10 MB) and `pdf-valid` (a one-page PDF). Unknown kinds are refused.
- **`navigate`** takes a path with query and hash (`/?preview=...#/library`). A bare hash (`#/library`) works only when the fixture and layout are already right.
- **`select`** picks a `<select>` option by its visible label: `select #location-sort label:Location A–Z` (also `[name=date_precision]` and `[name=target_place_id]`). `type` fills only a text or date input (dates as `YYYY-MM-DD`) and fails on a `<select>`.
- **Not expressible in these steps:** pressing a key and using a file picker. Files come from `&preview_file=<kind>` (above). Keyboard focus comes from `&preview_focus=<nav-library|nav-all-sermons|nav-search|nav-settings|rail-toggle|library-location|history-row|layout-card|layout-card-selected>`, which focuses that control by script once the app has rendered and keeps it focused for 3 s after it first appears; with no click before it, that focus matches `:focus-visible` exactly as Tab would. A dialog closed by a click returns focus to its opener with a `data-focus-return` ring, so the focus-return states show the same ring a keyboard close does.
- **Seeded data** (`scripts/theme-preview-data.mjs`): Riverbend Chapel has Grace Enough for Today preached three times (Oct 18, Sep 20 and Jan 11, 2026), the same sermon also at Lakeside Hall (Guest edition) and Hilltop Community Center (PDF notes), so it has three locations and four versions. The Sep 20 preaching and its version "Original manuscript (Riverbend Chapel)" came from Walking on Water, a duplicate already merged into it: Walking on Water is hidden, counts nowhere, holds no preaching, version or Scripture of its own (the survivor lists Matthew 14:22-33) and its old address `#/sermons/b1000000-0000-4000-8000-000000000002` redirects to Grace Enough for Today. A live duplicate, "Grace Enough for Today (draft)" (`b1000000-0000-4000-8000-000000000900`, one preaching at Hilltop Community Center on Sep 27, 2026, Scripture 2 Corinthians 12:9), is what the Merge into… states start from. Riverbend Chapel therefore has 3 unique sermons and 5 preachings. Riverbend Church has six pending invitations (fictional addresses on example.test; the preview runs with `INVITE_EMAIL_MODE` off, so no mail is ever sent and a new invitation comes back "disabled" with its link): Ana Reyes (Editor, email sent), Ben Cruz (Viewer, sent twice, email not sent), Carla Dizon (Viewer, suppressed), Dan Ocampo (Editor, failed), Ella Torres (Admin, sent) and Felix Ramos (Viewer, expired). The `fresh`, `editor` and `save-error` fixtures also hold three deleted sermons for Trash (A Light in the Harbor, Sunday Evening Reflection, and the archived The Old Well, Second Draft); the default fixture has none, so its Trash is empty. Harborview Hall is empty, one event has no place and one sermon has no event. Three locations have no country, so the Locations to complete list has items: Mountain View Fellowship (Baguio, hosts Hope in the Waiting and Mercy at the Well), Greenfield Gym (hosts Seeds and Soil) and Seaside Retreat House (La Union, no preaching). In the Library place filters they are Unknown. Grace Enough for Today also has stored PDF notes, so its history rows show the PDF notes indicator. The archived sermon The Old Well, Retired was preached once at Riverbend Chapel (Nov 23, 2025). It is left out of every count and list until the Include archived switch is on.
- **Hooks:** `data-view` on each page root (`locations`, `location-history`, `locations-complete`, `search`, `sermon-detail`, `settings`), `.dialog-footer` around each dialog's form message and buttons, `data-location-card`, `data-view-option` (an icon-only button with an `aria-label`), `data-action` (also `open-filters` on the phone Filters button, and `close-filters`, `apply-filters` and `clear-all-filters` inside its sheet), `data-dialog="library-filters"` on the Filters sheet, `data-dialog` on each dialog (`add-preaching`, `edit-preaching`, `edit-sermon`, `new-sermon`, `new-location`, `edit-location`, `archive-sermon`, `confirm`), `data-place-page` on a Library place page and `data-place-tools` on the Edit location modal when it carries the place tools (Owner, Admin and Editor; its groups carry `data-tool` `details`, `aliases` or `merge`, each toggled by a `data-tool-toggle` button with `aria-expanded`, and each alias row carries `data-alias` with a `data-action="remove-alias"` button; the merge group's confirm button is `data-action="merge-location"`), `#place-alias-input`, `#place-alias-error` and `data-action="add-alias"` on the alias form, `data-impact` on the merge preview, `data-empty-action` on the blank-workspace actions, `data-state="no-match"` on the search no-match message, `data-action="locations-to-complete"` and `data-complete-count` on the Library link and its badge, `data-complete-item` (the location id), `data-complete-country`, `data-complete-city`, `data-complete-continent` and `data-complete-error` on the Locations to complete list, `data-include-archived` on the Include archived switch (`#include-archived` on Library and history, `#search-archived` on search), `data-action="toggle-rail"` on the rail toggle and `html[data-rail]` for the rail choice, and, on the sermon detail's Tags section, `data-tag-editor` (`edit` or `view`), `data-tag-name` and `data-tag-id` on each tag pill, `data-action` `remove-tag`, `accept-tag`, `hide-tag`, `add-tag` and `retry-tags`, `data-suggestion` (the name) on each suggestion, `#tag-add-input`, `data-tag-form`, `data-tag-error` (an alert, visible only when there is a message), `data-tag-count`, `data-tags-empty` and `data-focus-key` on the controls that get focus back after a write.

The eleven T8 first-run states were checked at 1280x800 and 390x844 against the theme preview: all 22 expected selectors appeared with no page-level sideways scroll, and Viewer had no first-run actions. The first-run-places fixture uses fictional Hill Chapel and Lake Church. The orchestrator reviewed three UX gate rounds; the first-run captures were updated after the round-three fixes.

Dialog capture states wait until `data-animation-pending` clears after the opening animations finish.

## States

```text
# First run
first-run-welcome = navigate /?preview=blank&preview_layout=a&state=first-run-welcome#/welcome ;; wait [data-first-run=welcome] -> expect [data-first-run=welcome]
first-run-places = navigate /?preview=first-run-places&preview_layout=a&state=first-run-places#/welcome?step=places ;; wait [data-first-run=places] -> expect [data-first-run=places]
first-run-next = navigate /?preview=blank&preview_layout=a&state=first-run-next#/welcome?step=next ;; wait [data-first-run=next] -> expect [data-first-run=next]
first-run-editor = navigate /?preview=blank-editor&preview_layout=a&state=first-run-editor#/welcome ;; wait [data-first-run=welcome] -> expect [data-first-run=welcome]
first-run-viewer = navigate /?preview=blank-viewer&preview_layout=a&state=first-run-viewer#/welcome ;; wait [data-view=locations] -> expect [data-view=locations]
first-run-places-empty = navigate /?preview=blank&preview_layout=a&state=first-run-places-empty#/welcome?step=places ;; wait [data-first-run=places] -> expect [data-first-run=places]
first-run-places-dialog = navigate /?preview=first-run-places&preview_layout=a&state=first-run-places-dialog#/welcome?step=places ;; wait [data-first-run-action=add-location] ;; click [data-first-run-action=add-location] ;; wait [data-dialog=new-location]:not([data-animation-pending]) -> expect [data-dialog=new-location]
library-blank = navigate /?preview=blank&preview_layout=a&state=library-blank#/library ;; wait [data-action=first-run-setup] -> expect [data-action=first-run-setup]
first-run-welcome-original = navigate /?preview=blank&preview_layout=original&state=first-run-welcome-original#/welcome ;; wait [data-first-run=welcome] -> expect [data-first-run=welcome]
first-run-next-c = navigate /?preview=blank&preview_layout=c&state=first-run-next-c#/welcome?step=next ;; wait [data-first-run=next] -> expect [data-first-run=next]
first-run-new-sermon = navigate /?preview=blank&preview_layout=a&state=first-run-new-sermon#/welcome?step=next ;; wait [data-first-run-action=sermon] ;; click [data-first-run-action=sermon] ;; wait [data-dialog=new-sermon]:not([data-animation-pending]) -> expect [data-dialog=new-sermon]
# Library: the location directory
library-covers = navigate /?preview=default&preview_layout=a&state=library-covers#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] -> expect .library-covers
library-quick-rows = navigate /?preview=default&preview_layout=a&state=library-quick-rows#/library ;; wait [data-view-option=rows] ;; click [data-view-option=rows] -> expect .library-rows
library-table = navigate /?preview=default&preview_layout=a&state=library-table#/library ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .library-table
library-sort-name = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-sort-name#/library ;; wait #location-sort ;; select #location-sort label:Location A–Z -> expect [data-location-card]
library-sort-count = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-sort-count#/library ;; wait #location-sort ;; select #location-sort label:Most preachings -> expect [data-location-card]
library-sort-recent = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-sort-recent#/library ;; wait #location-sort ;; select #location-sort label:Recently preached -> expect [data-location-card]
library-filter-alias = navigate /?preview=default&preview_layout=a&state=library-filter-alias#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #location-search Riverbend Main -> expect [data-location-card]
library-filter-no-match = navigate /?preview=default&preview_layout=a&state=library-filter-no-match#/library ;; wait #location-search ;; type #location-search zzzz -> expect .state-empty
library-filters-closed = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-filters-closed#/library ;; wait #location-filter-continent -> expect #location-filter-continent
library-filters-continent = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-filters-continent#/library ;; wait #location-filter-continent ;; select #location-filter-continent label:Asia -> expect [data-location-card]
library-filters-all-three = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-filters-all-three#/library ;; wait #location-filter-continent ;; select #location-filter-continent label:Asia ;; select #location-filter-country label:Philippines ;; select #location-filter-city label:Manila -> expect [data-location-card]
library-filters-no-match = navigate /?preview=default&preview_layout=a&state=library-filters-no-match#/library?continent=oceania ;; wait #location-search ;; type #location-search Riverbend -> expect .state-empty
library-filters-mobile = navigate /?preview=default&preview_layout=a&preview_filters=open&state=library-filters-mobile#/library/rows ;; wait #location-filter-continent ;; select #location-filter-continent label:Asia ;; select #location-filter-country label:Philippines -> expect .location-quick-row
library-filters-applied-mobile = navigate /?preview=default&preview_layout=a&state=library-filters-applied-mobile#/library?continent=asia&country=philippines ;; wait #library-filters-count -> expect [data-location-card]
library-filters-after-search-clear-mobile = navigate /?preview=default&preview_layout=a&state=library-filters-after-search-clear-mobile#/library?continent=asia&country=philippines ;; wait #location-search ;; type #location-search manila ;; wait [data-action=clear-search] ;; click [data-action=clear-search] -> expect #library-filters-count
library-include-archived = navigate /?preview=default&preview_layout=a&preview_filters=open&state=library-include-archived#/library ;; wait #include-archived ;; click #include-archived -> expect #include-archived:checked
library-search-locations = navigate /?preview=default&preview_layout=a&state=library-search-locations#/library ;; wait #location-search ;; type #location-search riverbend -> expect [data-search-mode=locations][aria-pressed=true]
library-search-no-match = navigate /?preview=default&preview_layout=a&state=library-search-no-match#/library ;; wait #location-search ;; type #location-search zzzz ;; wait [data-action=search-everything] -> expect [data-action=search-everything]
library-search-no-match-everything = navigate /?preview=default&preview_layout=a&state=library-search-no-match-everything#/library ;; wait #location-search ;; type #location-search zzzz ;; wait [data-action=search-everything] ;; click [data-action=search-everything] ;; wait #search-q -> expect [data-view=search]
library-search-rows-mobile = navigate /?preview=default&preview_layout=a&state=library-search-rows-mobile#/library/rows ;; wait #location-search ;; type #location-search riverbend -> expect [data-search-mode=locations][aria-pressed=true]
library-search-original = navigate /?preview=default&preview_layout=original&state=library-search-original#/library ;; wait #location-search ;; type #location-search riverbend -> expect [data-search-mode=locations][aria-pressed=true]
library-search-layout-c = navigate /?preview=default&preview_layout=c&state=library-search-layout-c#/library ;; wait #location-search ;; type #location-search riverbend -> expect [data-search-mode=locations][aria-pressed=true]
library-search-everything = navigate /?preview=default&preview_layout=a&state=library-search-everything#/library ;; wait #location-search ;; type #location-search riverbend ;; click [data-search-mode=everything] ;; wait #search-q -> expect [data-view=search]
library-search-both = navigate /?preview=default&preview_layout=a&state=library-search-both#/library ;; wait #location-search ;; type #location-search riverbend ;; wait [data-search-mode=everything] ;; click [data-search-mode=everything] ;; wait [data-search-location] -> expect [data-search-location]
library-search-location-only = navigate /?preview=default&preview_layout=a&state=library-search-location-only#/search?q=lakeside&scope=everything ;; wait [data-search-location] -> expect [data-search-location]
library-search-sermon-only = navigate /?preview=default&preview_layout=a&state=library-search-sermon-only#/search?q=shepherd&scope=everything ;; wait [data-search-location] -> expect [data-search-location]
library-search-everything-no-match = navigate /?preview=default&preview_layout=a&state=library-search-everything-no-match#/search?q=zzzz&scope=everything ;; wait [data-state=no-match] -> expect [data-state=no-match]
library-search-archived-off = navigate /?preview=default&preview_layout=a&state=library-search-archived-off#/search?q=retired&scope=everything ;; wait [data-state=no-match] -> expect [data-state=no-match]
library-search-include-archived = navigate /?preview=default&preview_layout=a&preview_filters=archived&state=library-search-include-archived#/library ;; wait html[data-preview-filters=done] ;; wait #location-search ;; type #location-search retired ;; wait [data-search-mode=everything] ;; click [data-search-mode=everything] ;; wait [data-search-location] -> expect [data-search-location]
library-search-include-archived-page = navigate /?preview=default&preview_layout=a&state=library-search-include-archived-page#/search?q=retired&scope=everything ;; wait #search-archived ;; click #search-archived ;; wait [data-search-location] -> expect [data-search-location]
# Location history
history-table-repeated = navigate /?preview=default&preview_layout=a&state=history-table-repeated#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table
history-pdf-notes = navigate /?preview=default&preview_layout=a&state=history-pdf-notes#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table .notes-badge
history-covers = navigate /?preview=default&preview_layout=a&state=history-covers#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] -> expect .history-covers
history-quick-rows = navigate /?preview=default&preview_layout=a&state=history-quick-rows#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=rows] ;; click [data-view-option=rows] -> expect .history-rows
history-sermon-at-two-locations = navigate /?preview=default&preview_layout=a&state=history-sermon-at-two-locations#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table
history-no-location = navigate /?preview=default&preview_layout=a&state=history-no-location#/library/places/none ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect [data-view=location-history]
history-empty-location = navigate /?preview=default&preview_layout=a&state=history-empty-location#/library/places/d1000000-0000-4000-8000-000000000006 ;; wait .state-empty -> expect .state-empty
history-include-archived = navigate /?preview=default&preview_layout=a&state=history-include-archived#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait #include-archived ;; click #include-archived -> expect [data-view=location-history] .pill-warn

# Sermon detail
detail-from-history = navigate /?preview=default&preview_layout=a&state=detail-from-history#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
detail-notes-tab = navigate /?preview=default&preview_layout=a&state=detail-notes-tab#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001&tab=notes ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
detail-event-less = navigate /?preview=default&preview_layout=a&state=detail-event-less#/sermons/b1000000-0000-4000-8000-000000000010?loc=none ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
detail-edit-sermon = navigate /?preview=default&preview_layout=a&state=detail-edit-sermon#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] -> expect [data-dialog=edit-sermon]
detail-edit-occasion = navigate /?preview=default&preview_layout=a&state=detail-edit-occasion#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] ;; click [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] -> expect [data-dialog=edit-preaching]
detail-archive-confirm = navigate /?preview=default&preview_layout=a&state=detail-archive-confirm#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=archive] ;; click [data-action=archive] -> expect [data-dialog=archive-sermon]
edit-sermon-from-history = navigate /?preview=default&preview_layout=a&state=edit-sermon-from-history#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] -> expect [data-dialog=edit-sermon]
edit-sermon-from-history-closed = navigate /?preview=default&preview_layout=a&state=edit-sermon-from-history-closed#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=cancel] -> expect #edit-sermon-b1000000-0000-4000-8000-000000000001[data-focus-return]:focus
edit-sermon-from-history-covers = navigate /?preview=default&preview_layout=a&state=edit-sermon-from-history-covers#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] -> expect [data-dialog=edit-sermon]

# Add preaching
add-preaching-from-library = navigate /?preview=default&preview_layout=a&state=add-preaching-from-library#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] -> expect [data-dialog=add-preaching] .dialog-footer [data-action=submit]
add-preaching-from-history = navigate /?preview=default&preview_layout=a&state=add-preaching-from-history#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] -> expect [data-dialog=add-preaching]
add-preaching-from-detail = navigate /?preview=default&preview_layout=a&state=add-preaching-from-detail#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] -> expect [data-dialog=add-preaching]
add-preaching-new-sermon-month = navigate /?preview=default&preview_layout=a&state=add-preaching-new-sermon-month#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; type [name=title] Capture sermon ;; select [name=date_precision] label:Month only -> expect [name=preached_on_month]
add-preaching-validation = navigate /?preview=default&preview_layout=a&state=add-preaching-validation#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; click [data-action=submit] -> expect [data-dialog=add-preaching] .field-error:not([hidden])
add-preaching-duplicate = navigate /?preview=default&preview_layout=a&state=add-preaching-duplicate#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-10-18 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .form-error:not([hidden]) -> expect [data-dialog=add-preaching] .form-error:not([hidden])
add-preaching-pending = navigate /?preview=slow&preview_layout=a&state=add-preaching-pending#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait [data-form-status]:not(:empty) -> expect [data-action=submit][disabled]
add-preaching-cancel-focus-return = navigate /?preview=default&preview_layout=a&state=add-preaching-cancel-focus-return#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; click [data-action=cancel] -> expect [data-action=add-preaching][data-focus-return]:focus

# Add and edit locations: Library header and place tools
location-new = navigate /?preview=blank&preview_layout=a&state=location-new#/library ;; wait [data-empty-action=add-location] ;; click [data-empty-action=add-location] -> expect [data-dialog=new-location]
location-new-validation = navigate /?preview=blank&preview_layout=a&state=location-new-validation#/library ;; wait [data-empty-action=add-location] ;; click [data-empty-action=add-location] ;; click [data-action=submit] -> expect [data-dialog=new-location] .field-error:not([hidden])
location-new-cover-pick = navigate /?preview=blank&preview_layout=a&state=location-new-cover-pick#/library ;; wait [data-empty-action=add-location] ;; click [data-empty-action=add-location] ;; click [data-cover-swatch="3"] -> expect [data-cover-swatch="3"][aria-pressed=true]
location-edit = navigate /?preview=default&preview_layout=a&state=location-edit#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] -> expect [data-dialog=edit-location]
location-edit-thumbnail = navigate /?preview=default&preview_layout=a&state=location-edit-thumbnail#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] -> expect [data-action=remove-thumbnail]:not([hidden])
location-merge-preview = navigate /?preview=default&preview_layout=a&state=location-merge-preview#/library/places/d1000000-0000-4000-8000-000000000006 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; wait [data-tool-toggle=merge] ;; click [data-tool-toggle=merge] ;; select [name=target_place_id] label:Riverbend Chapel ;; click [data-action=preview] ;; wait [data-impact] -> expect [data-impact]
location-new-pending-and-saved = navigate /?preview=slow&preview_layout=a&state=location-new-pending-and-saved#/library ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; type [name=display_name] Capture Hall ;; click [data-action=submit] ;; wait [data-form-status]:not(:empty) -> expect [data-action=submit][disabled]
location-saved = navigate /?preview=slow&preview_layout=a&state=location-saved#/library ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; type [name=display_name] Saved Hall ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)

# Library place page and place tools
place-page-owner = navigate /?preview=default&preview_layout=a&state=place-page-owner#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-place-page] [data-action=edit-location] -> expect [data-place-page] [data-action=edit-location]
place-page-editor = navigate /?preview=editor&preview_layout=a&state=place-page-editor#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-place-page] [data-action=edit-location] -> expect [data-place-page] [data-action=edit-location]
place-page-top-bar = navigate /?preview=default&preview_layout=c&state=place-page-top-bar#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-place-page] [data-action=edit-location] -> expect [data-place-page] [data-action=edit-location]
place-page-original = navigate /?preview=default&preview_layout=original&state=place-page-original#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-place-page] [data-action=edit-location] -> expect [data-place-page] [data-action=edit-location]
place-page-viewer = navigate /?preview=viewer&preview_layout=a&state=place-page-viewer#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-place-page] -> expect [data-place-page]
place-page-no-location-no-edit = navigate /?preview=default&preview_layout=a&state=place-page-no-location-no-edit#/library/places/none ;; wait [data-place-page] -> expect [data-place-page]
place-tools-modal = navigate /?preview=default&preview_layout=a&state=place-tools-modal#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] -> expect [data-dialog=edit-location][data-place-tools] [data-tool-toggle=details][aria-expanded=true]
place-tools-merge-expanded = navigate /?preview=default&preview_layout=a&state=place-tools-merge-expanded#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-tool-toggle=merge] ;; click [data-tool-toggle=merge] -> expect [data-place-tools] [data-tool-toggle=merge][aria-expanded=true]
place-tools-aliases-expanded = navigate /?preview=default&preview_layout=a&state=place-tools-aliases-expanded#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-tool-toggle=aliases] ;; click [data-tool-toggle=aliases] -> expect [data-place-tools] [data-alias="Riverbend Annex"]
place-tools-no-aliases = navigate /?preview=default&preview_layout=a&state=place-tools-no-aliases#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; wait [data-tool-toggle=aliases] ;; click [data-tool-toggle=aliases] -> expect [data-place-tools] [data-alias-empty]
place-tools-alias-add = navigate /?preview=fresh&preview_layout=a&state=place-tools-alias-add#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-tool-toggle=aliases] ;; click [data-tool-toggle=aliases] ;; wait #place-alias-input ;; type #place-alias-input Riverbend Hall ;; click [data-action=add-alias] ;; wait #toast:not(:empty) -> expect [data-alias="Riverbend Hall"]
place-tools-alias-validation = navigate /?preview=default&preview_layout=a&state=place-tools-alias-validation#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-tool-toggle=aliases] ;; click [data-tool-toggle=aliases] ;; wait [data-action=add-alias] ;; click [data-action=add-alias] -> expect #place-alias-error:not([hidden])
place-tools-alias-conflict = navigate /?preview=fresh&preview_layout=a&state=place-tools-alias-conflict#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-tool-toggle=aliases] ;; click [data-tool-toggle=aliases] ;; wait #place-alias-input ;; type #place-alias-input Lakeside Hall ;; click [data-action=add-alias] ;; wait #place-alias-error:not([hidden]) -> expect #place-alias-error:not([hidden])
place-tools-alias-remove = navigate /?preview=fresh&preview_layout=a&state=place-tools-alias-remove#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-tool-toggle=aliases] ;; click [data-tool-toggle=aliases] ;; wait [data-action=remove-alias][data-alias="Riverbend Annex"] ;; click [data-action=remove-alias][data-alias="Riverbend Annex"] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)

# Old addresses and merged places
redirect-locations-hash = navigate /?preview=default&preview_layout=a&state=redirect-locations-hash#/locations ;; wait [data-view=locations] -> expect [data-view=locations]
redirect-locations-none = navigate /?preview=default&preview_layout=a&state=redirect-locations-none#/locations/none ;; wait [data-view=locations] -> expect [data-view=locations]
redirect-locations-id = navigate /?preview=default&preview_layout=a&state=redirect-locations-id#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-place-page] -> expect [data-place-page][data-location-id=d1000000-0000-4000-8000-000000000001]
redirect-merged-place = navigate /?preview=default&preview_layout=a&state=redirect-merged-place#/library/places/d1000000-0000-4000-8000-000000000010 ;; wait [data-place-page] -> expect [data-place-page][data-location-id=d1000000-0000-4000-8000-000000000001]
redirect-merged-place-old-address = navigate /?preview=default&preview_layout=a&state=redirect-merged-place-old-address#/locations/d1000000-0000-4000-8000-000000000010 ;; wait [data-place-page] -> expect [data-place-page][data-location-id=d1000000-0000-4000-8000-000000000001]
nav-all-sermons-selected = navigate /?preview=default&preview_layout=a&state=nav-all-sermons-selected#/library ;; wait [data-nav=all-sermons] ;; click [data-nav=all-sermons] -> expect [data-nav=all-sermons][aria-current=page]
many-place-page-501 = navigate /?preview=many&preview_layout=a&state=many-place-page-501#/library/places/d1000000-0000-4000-8000-000000001550 ;; wait [data-place-page] [data-action=edit-location] -> expect [data-place-page] [data-action=edit-location]

# Viewer (read-only)
viewer-library = navigate /?preview=viewer&preview_layout=a&state=viewer-library#/library ;; wait [data-view=locations] -> expect [data-view=locations]
viewer-history = navigate /?preview=viewer&preview_layout=a&state=viewer-history#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view=location-history] -> expect [data-view=location-history]
viewer-detail = navigate /?preview=viewer&preview_layout=a&state=viewer-detail#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]

# Search
search-grouped = navigate /?preview=default&preview_layout=a&state=search-grouped#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-search-location]
search-no-match = navigate /?preview=default&preview_layout=a&state=search-no-match#/search?q=zzzzqqq&scope=everything ;; wait [data-state=no-match] -> expect [data-state=no-match]
search-merged-sermon-absent = navigate /?preview=default&preview_layout=a&state=search-merged-sermon-absent#/search?q=Walking%20on%20Water&scope=everything ;; wait [data-state=no-match] -> expect [data-state=no-match]
search-live-duplicate-listed = navigate /?preview=default&preview_layout=a&state=search-live-duplicate-listed#/search?q=draft&scope=everything ;; wait [data-has-metadata] -> expect [data-has-metadata]
search-merged-reference-survivor = navigate /?preview=default&preview_layout=a&state=search-merged-reference-survivor#/search?q=Matthew%2014%3A22-33&scope=everything ;; wait [data-has-metadata] -> expect [data-has-metadata]
search-typed = navigate /?preview=default&preview_layout=a&state=search-typed#/search ;; wait #search-q ;; type #search-q grace ;; click button[type=submit] ;; wait [data-search-location] -> expect [data-search-location]
search-include-archived = navigate /?preview=default&preview_layout=a&state=search-include-archived#/search?q=Old%20Well&scope=everything ;; wait #search-archived ;; click #search-archived ;; wait [data-search-location] -> expect [data-search-location]
search-passage-metadata = navigate /?preview=default&preview_layout=a&state=search-passage-metadata#/search?q=John%204&scope=everything ;; wait [data-has-metadata] -> expect [data-has-metadata]
search-to-detail = navigate /?preview=default&preview_layout=a&state=search-to-detail#/search?q=grace&scope=everything ;; wait [data-search-location] ;; click [data-search-location="d1000000-0000-4000-8000-000000000001"] [data-result-kind=sermon] .result-title ;; wait [data-view=sermon-detail] -> expect .breadcrumb a[href^="#/search"]
search-detail-return = navigate /?preview=default&preview_layout=a&state=search-detail-return#/search?q=grace&scope=everything ;; wait [data-search-location] ;; click [data-search-location="d1000000-0000-4000-8000-000000000001"] [data-result-kind=sermon] .result-title ;; wait [data-view=sermon-detail] ;; click .breadcrumb a[href^="#/search"] ;; wait [data-search-location] -> expect #search-q[value=grace]

# Navigation and layouts
nav-side-rail = navigate /?preview=default&preview_layout=a&state=nav-side-rail#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
nav-top-bar = navigate /?preview=default&preview_layout=c&state=nav-top-bar#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
nav-original = navigate /?preview=default&preview_layout=original&state=nav-original#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
focus-on-typed-filter = navigate /?preview=default&preview_layout=a&state=focus-on-typed-filter#/library ;; wait #location-search ;; type #location-search river -> expect #location-search:focus

# Feedback states
state-loading = navigate /?preview=loading&preview_layout=a&state=state-loading#/library ;; wait .state-loading -> expect .state-loading
state-empty-workspace = navigate /?preview=empty&preview_layout=a&state=state-empty-workspace#/library ;; wait [data-view=locations] -> expect [data-view=locations]
state-error = navigate /?preview=error&preview_layout=a&state=state-error#/library ;; wait .state-error -> expect .state-error
state-permission-denied = navigate /?preview=denied&preview_layout=a&state=state-permission-denied#/library ;; wait .state-denied -> expect .state-denied
state-no-workspace = navigate /?preview=no-workspace&preview_layout=a&state=state-no-workspace#/library ;; wait form.state-form -> expect form.state-form
blank-workspace = navigate /?preview=blank&preview_layout=a&state=blank-workspace#/library ;; wait [data-empty-action=add-sermon] -> expect [data-empty-action=add-sermon]
blank-workspace-top-bar = navigate /?preview=blank&preview_layout=c&state=blank-workspace-top-bar#/library ;; wait [data-empty-action=add-sermon] -> expect [data-empty-action=add-sermon]
blank-workspace-original = navigate /?preview=blank&preview_layout=original&state=blank-workspace-original#/library ;; wait [data-empty-action=add-sermon] -> expect [data-empty-action=add-sermon]
blank-workspace-add-sermon = navigate /?preview=blank&preview_layout=a&state=blank-workspace-add-sermon#/library ;; wait [data-empty-action=add-sermon] ;; click [data-empty-action=add-sermon] -> expect [data-dialog=new-sermon]
blank-workspace-add-location = navigate /?preview=blank&preview_layout=a&state=blank-workspace-add-location#/library ;; wait [data-empty-action=add-location] ;; click [data-empty-action=add-location] -> expect [data-dialog=new-location]

# Navigation: expandable side rail and top bar
rail-collapsed = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=rail-collapsed#/library ;; wait html[data-rail=collapsed] [data-nav=library] -> expect html[data-rail=collapsed] [data-nav=library]
rail-expanded = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=rail-expanded#/library ;; wait html[data-rail=expanded] [data-nav=library] -> expect html[data-rail=expanded] [data-nav=library]
rail-expanded-sermon-detail = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=rail-expanded-sermon-detail#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait html[data-rail=expanded] [data-history-place] -> expect html[data-rail=expanded] [data-history-place]
top-bar-no-expand = navigate /?preview=default&preview_layout=c&state=top-bar-no-expand#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
top-bar-search = navigate /?preview=default&preview_layout=c&state=top-bar-search#/search ;; wait [data-nav=search][aria-current=page] -> expect [data-nav=search][aria-current=page]

# Layout polish: one centred column, phone dialog footer, search count, thumbnails, full-height rail
layout-search-column = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=layout-search-column#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-view=search] .result-count
layout-search-column-top-bar = navigate /?preview=default&preview_layout=c&state=layout-search-column-top-bar#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-view=search] .result-count
layout-settings-column = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=layout-settings-column#/settings ;; wait [data-view=settings] -> expect [data-view=settings]
layout-rail-long-page = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=layout-rail-long-page#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect .theme-rail
layout-dialog-footer-duplicate = navigate /?preview=default&preview_layout=a&state=layout-dialog-footer-duplicate#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-10-18 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .dialog-footer .form-error:not([hidden]) -> expect [data-dialog=add-preaching] .dialog-footer [data-action=submit]
layout-dialog-footer-validation = navigate /?preview=blank&preview_layout=a&state=layout-dialog-footer-validation#/library ;; wait [data-empty-action=add-location] ;; click [data-empty-action=add-location] ;; click [data-action=submit] -> expect [data-dialog=new-location] .dialog-footer [data-action=submit]
layout-quick-row-thumbnail = navigate /?preview=default&preview_layout=a&state=layout-quick-row-thumbnail#/library ;; wait [data-view-option=rows] ;; click [data-view-option=rows] -> expect .location-quick-row .location-mini.has-photo .location-cover-scrim

# Add preaching: completed saves, PDF checks and save errors
add-preaching-saved-history = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-history#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; type [name=title] Capture Sermon ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-detail = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-detail#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-existing-sermon = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-existing-sermon#/library/places/d1000000-0000-4000-8000-000000000006 ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; select [name=sermon_id] label:Grace Enough for Today ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-no-location = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-no-location#/library/places/none ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; type [name=title] Unplaced Sermon ;; select [name=place_id] label:No location ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-with-pdf = navigate /?preview=fresh&preview_layout=a&preview_file=pdf-valid&state=add-preaching-saved-with-pdf#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-22 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-pdf-chosen = navigate /?preview=default&preview_layout=a&preview_file=pdf-valid&state=add-preaching-pdf-chosen#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; wait [data-dialog=add-preaching] input[name=pdf][data-preview-file] -> expect [data-dialog=add-preaching] input[name=pdf][data-preview-file]
add-preaching-create-new-footer = navigate /?preview=default&preview_layout=a&state=add-preaching-create-new-footer#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; wait dialog[open] [role=combobox] ;; click dialog[open] [role=combobox] ;; wait dialog[open] [role=option][data-value=__new__] ;; click dialog[open] [role=option][data-value=__new__] ;; wait [data-dialog=add-preaching] [name=display_name] -> expect [data-dialog=add-preaching] [data-action=submit]
add-preaching-pdf-bad-type = navigate /?preview=default&preview_layout=a&preview_file=pdf-bad-type&state=add-preaching-pdf-bad-type#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-29 ;; wait [data-dialog=add-preaching] .field-error:not([hidden]) -> expect [data-dialog=add-preaching] [data-action=submit][disabled]
add-preaching-pdf-too-large = navigate /?preview=default&preview_layout=a&preview_file=pdf-too-large&state=add-preaching-pdf-too-large#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-29 ;; wait [data-dialog=add-preaching] .field-error:not([hidden]) -> expect [data-dialog=add-preaching] [data-action=submit][disabled]
add-preaching-save-error = navigate /?preview=save-error&preview_layout=a&state=add-preaching-save-error#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-29 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .form-error:not([hidden]) -> expect [data-dialog=add-preaching] .form-error:not([hidden])

# Location thumbnail upload
location-edit-thumbnail-preview = navigate /?preview=default&preview_layout=a&state=location-edit-thumbnail-preview#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] -> expect [data-dialog=edit-location] [data-thumb-preview] .location-cover-scrim
location-thumbnail-bad-type = navigate /?preview=default&preview_layout=a&preview_file=thumb-bad-type&state=location-thumbnail-bad-type#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-dialog=edit-location] .field-error:not([hidden]) -> expect [data-dialog=edit-location] .field-error:not([hidden])
location-thumbnail-too-large = navigate /?preview=default&preview_layout=a&preview_file=thumb-too-large&state=location-thumbnail-too-large#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-dialog=edit-location] .field-error:not([hidden]) -> expect [data-dialog=edit-location] .field-error:not([hidden])
location-thumbnail-valid-preview = navigate /?preview=default&preview_layout=a&preview_file=thumb-valid&state=location-thumbnail-valid-preview#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-thumb-preview].has-photo .thumb-preview-img -> expect [data-action=remove-thumbnail]:not([hidden])
location-new-thumbnail-valid-preview = navigate /?preview=blank&preview_layout=a&preview_file=thumb-valid&state=location-new-thumbnail-valid-preview#/library ;; wait [data-empty-action=add-location] ;; click [data-empty-action=add-location] ;; wait [data-thumb-preview].has-photo .thumb-preview-img -> expect [data-thumb-preview].has-photo .thumb-preview-img
location-thumbnail-removed = navigate /?preview=default&preview_layout=a&state=location-thumbnail-removed#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=remove-thumbnail] -> expect [data-dialog=edit-location] [data-thumb-preview]:not(.has-photo)
location-thumbnail-saved = navigate /?preview=fresh&preview_layout=a&preview_file=thumb-valid&state=location-thumbnail-saved#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-thumb-preview].has-photo .thumb-preview-img ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)

# Navigation: focus and hover tooltip for every icon in every layout
nav-focus-rail-collapsed-library = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-library&state=nav-focus-rail-collapsed-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-rail-collapsed-library = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-collapsed-all-sermons = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-all-sermons&state=nav-focus-rail-collapsed-all-sermons#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=all-sermons]:focus
nav-hover-rail-collapsed-all-sermons = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-all-sermons#/library ;; wait [data-nav=all-sermons] ;; hover [data-nav=all-sermons] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-collapsed-search = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-search&state=nav-focus-rail-collapsed-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-rail-collapsed-search = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-collapsed-settings = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-settings&state=nav-focus-rail-collapsed-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-rail-collapsed-settings = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-library = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-library&state=nav-focus-rail-expanded-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-rail-expanded-library = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-all-sermons = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-all-sermons&state=nav-focus-rail-expanded-all-sermons#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=all-sermons]:focus
nav-hover-rail-expanded-all-sermons = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-all-sermons#/library ;; wait [data-nav=all-sermons] ;; hover [data-nav=all-sermons] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-search = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-search&state=nav-focus-rail-expanded-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-rail-expanded-search = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-settings = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-settings&state=nav-focus-rail-expanded-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-rail-expanded-settings = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-library = navigate /?preview=default&preview_layout=c&preview_focus=nav-library&state=nav-focus-top-bar-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-top-bar-library = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-all-sermons = navigate /?preview=default&preview_layout=c&preview_focus=nav-all-sermons&state=nav-focus-top-bar-all-sermons#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=all-sermons]:focus
nav-hover-top-bar-all-sermons = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-all-sermons#/library ;; wait [data-nav=all-sermons] ;; hover [data-nav=all-sermons] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-search = navigate /?preview=default&preview_layout=c&preview_focus=nav-search&state=nav-focus-top-bar-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-top-bar-search = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-settings = navigate /?preview=default&preview_layout=c&preview_focus=nav-settings&state=nav-focus-top-bar-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-top-bar-settings = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-library = navigate /?preview=default&preview_layout=original&preview_focus=nav-library&state=nav-focus-original-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-original-library = navigate /?preview=default&preview_layout=original&state=nav-hover-original-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-all-sermons = navigate /?preview=default&preview_layout=original&preview_focus=nav-all-sermons&state=nav-focus-original-all-sermons#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=all-sermons]:focus
nav-hover-original-all-sermons = navigate /?preview=default&preview_layout=original&state=nav-hover-original-all-sermons#/library ;; wait [data-nav=all-sermons] ;; hover [data-nav=all-sermons] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-search = navigate /?preview=default&preview_layout=original&preview_focus=nav-search&state=nav-focus-original-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-original-search = navigate /?preview=default&preview_layout=original&state=nav-hover-original-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-settings = navigate /?preview=default&preview_layout=original&preview_focus=nav-settings&state=nav-focus-original-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-original-settings = navigate /?preview=default&preview_layout=original&state=nav-hover-original-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])

# Location history filter
history-filter-match = navigate /?preview=default&preview_layout=a&state=history-filter-match#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=table] ;; click [data-view-option=table] ;; type #history-search grace -> expect .history-table
history-filter-no-match = navigate /?preview=default&preview_layout=a&state=history-filter-no-match#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait #history-search ;; type #history-search zzzz -> expect .state-empty
history-filter-no-match-covers = navigate /?preview=default&preview_layout=a&state=history-filter-no-match-covers#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #history-search zzzz -> expect .state-empty

# Legacy addresses
legacy-library-calendar = navigate /?preview=default&preview_layout=a&state=legacy-library-calendar#/library/calendar?y=2026&m=1 ;; wait [data-view=locations] -> expect [data-view=locations]
legacy-library-rows = navigate /?preview=default&preview_layout=a&state=legacy-library-rows#/library/rows ;; wait [data-view=locations].library-rows -> expect [data-view=locations].library-rows
legacy-library-table = navigate /?preview=default&preview_layout=a&state=legacy-library-table#/library/table ;; wait [data-view=locations].library-table -> expect [data-view=locations].library-table
legacy-settings-places = navigate /?preview=default&preview_layout=a&state=legacy-settings-places#/settings/places ;; wait [data-view=locations] -> expect [data-view=locations]
legacy-library-calendar-top-bar = navigate /?preview=default&preview_layout=c&state=legacy-library-calendar-top-bar#/library/calendar?y=2025&m=3 ;; wait [data-view=locations] -> expect [data-view=locations]

# Completed saves, save errors, return paths, hover and focus, feedback on other pages
detail-edit-sermon-saved = navigate /?preview=fresh&preview_layout=a&state=detail-edit-sermon-saved#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; type [name=title] Grace Enough for Every Day ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
detail-edit-occasion-saved = navigate /?preview=fresh&preview_layout=a&state=detail-edit-occasion-saved#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] ;; click [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] ;; type [name=occasion] Harvest Sunday ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
edit-sermon-from-history-saved = navigate /?preview=fresh&preview_layout=a&state=edit-sermon-from-history-saved#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; type [name=title] Grace Enough for Every Day ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
edit-sermon-save-error = navigate /?preview=save-error&preview_layout=a&state=edit-sermon-save-error#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; type [name=title] Grace Enough for Every Day ;; click [data-action=submit] ;; wait [data-dialog=edit-sermon] .form-error:not([hidden]) -> expect [data-dialog=edit-sermon] .form-error:not([hidden])
detail-archived = navigate /?preview=fresh&preview_layout=a&state=detail-archived#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=archive] ;; click [data-action=archive] ;; click [data-dialog=archive-sermon] [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
location-edit-saved = navigate /?preview=fresh&preview_layout=a&state=location-edit-saved#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; type [name=city] Riverbend Falls ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
location-merged = navigate /?preview=fresh&preview_layout=a&state=location-merged#/library/places/d1000000-0000-4000-8000-000000000006 ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; wait [data-tool-toggle=merge] ;; click [data-tool-toggle=merge] ;; select [name=target_place_id] label:Riverbend Chapel ;; click [data-action=preview] ;; wait [data-impact] ;; click [data-action=merge-location] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
location-save-error = navigate /?preview=save-error&preview_layout=a&state=location-save-error#/library ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; type [name=display_name] Error Hall ;; click [data-action=submit] ;; wait [data-dialog=new-location] .form-error:not([hidden]) -> expect [data-dialog=new-location] .form-error:not([hidden])
history-detail-return = navigate /?preview=default&preview_layout=a&state=history-detail-return#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #history-search grace ;; click a[href="#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001"] ;; wait [data-view=sermon-detail] ;; click .breadcrumb a[href^="#/library/places/"] ;; wait [data-view=location-history] -> expect #history-search[value=grace]
library-history-return = navigate /?preview=default&preview_layout=a&state=library-history-return#/library ;; wait [data-view-option=rows] ;; click [data-view-option=rows] ;; type #location-search river ;; click a[href="#/library/places/d1000000-0000-4000-8000-000000000001"] ;; wait [data-view=location-history] ;; click [data-nav=library] ;; wait [data-view=locations] -> expect .library-rows
library-card-hover = navigate /?preview=default&preview_layout=a&state=library-card-hover#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; hover a.card-link[href="#/library/places/d1000000-0000-4000-8000-000000000001"] -> expect [data-location-card]:hover
library-location-focus = navigate /?preview=fresh&preview_layout=a&preview_focus=library-location&state=library-location-focus#/library ;; wait [data-location-card] .card-link:focus -> expect [data-location-card]:focus-within
history-row-focus = navigate /?preview=fresh&preview_layout=a&preview_focus=history-row&state=history-row-focus#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait .history-table .row-title-link:focus -> expect .history-table .row-title-link:focus
button-hover = navigate /?preview=default&preview_layout=a&state=button-hover#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=add-preaching] ;; hover [data-action=add-preaching] -> expect [data-action=add-preaching]:hover
state-loading-history = navigate /?preview=loading&preview_layout=a&state=state-loading-history#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait .state-loading -> expect .state-loading
state-error-history = navigate /?preview=error&preview_layout=a&state=state-error-history#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait .state-error -> expect .state-error
state-permission-denied-history = navigate /?preview=denied&preview_layout=a&state=state-permission-denied-history#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait .state-denied -> expect .state-denied
state-error-search = navigate /?preview=error&preview_layout=a&state=state-error-search#/search?q=grace&scope=everything ;; wait .state-error -> expect .state-error
viewer-search = navigate /?preview=viewer&preview_layout=a&state=viewer-search#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-view=search]
# Sermon locations, version per occasion and merging
detail-locations = navigate /?preview=default&preview_layout=a&state=detail-locations#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place] -> expect [data-history-place]
history-version-column-riverbend = navigate /?preview=default&preview_layout=a&state=history-version-column-riverbend#/library/places/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table [data-version-used]
history-version-column-lakeside = navigate /?preview=default&preview_layout=a&state=history-version-column-lakeside#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table [data-version-used]
history-version-rows = navigate /?preview=default&preview_layout=a&state=history-version-rows#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-view-option=rows] ;; click [data-view-option=rows] -> expect .history-quick-rows
history-version-covers = navigate /?preview=default&preview_layout=a&state=history-version-covers#/library/places/d1000000-0000-4000-8000-000000000002 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] -> expect .history-cards-grid
merge-sermon-dialog = navigate /?preview=default&preview_layout=a&state=merge-sermon-dialog#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-action=merge-sermon] ;; click [data-action=merge-sermon] -> expect [data-dialog=merge-sermon]
merge-sermon-preview = navigate /?preview=default&preview_layout=a&state=merge-sermon-preview#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-action=merge-sermon] ;; click [data-action=merge-sermon] ;; select [name=target_sermon_id] label:Grace Enough for Today ;; click [data-action=preview] ;; wait [data-impact] -> expect [data-impact]
merge-sermon-confirmed = navigate /?preview=fresh&preview_layout=a&state=merge-sermon-confirmed#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-action=merge-sermon] ;; click [data-action=merge-sermon] ;; select [name=target_sermon_id] label:Grace Enough for Today ;; click [data-action=preview] ;; wait [data-impact] ;; click [data-dialog=merge-sermon] [data-action=submit] ;; wait #toast:not(:empty) ;; wait #sermon-title:text-is("Grace Enough for Today") -> expect #toast:not(:empty)
merge-sermon-error = navigate /?preview=save-error&preview_layout=a&state=merge-sermon-error#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-action=merge-sermon] ;; click [data-action=merge-sermon] ;; select [name=target_sermon_id] label:Grace Enough for Today ;; click [data-action=preview] ;; wait [data-impact] ;; click [data-dialog=merge-sermon] [data-action=submit] ;; wait [data-dialog=merge-sermon] .form-error:not([hidden]) ;; wait [data-dialog=merge-sermon] [data-action=submit]:not([disabled]) -> expect [data-dialog=merge-sermon] .form-error:not([hidden])
viewer-detail-no-merge = navigate /?preview=viewer&preview_layout=a&state=viewer-detail-no-merge#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
merged-address-opens-survivor = navigate /?preview=default&preview_layout=a&state=merged-address-opens-survivor#/sermons/b1000000-0000-4000-8000-000000000002 ;; wait #toast:has-text("That address belonged") ;; wait #sermon-title:text-is("Grace Enough for Today") -> expect #toast:has-text("That address belonged")
viewer-merged-address-opens-survivor = navigate /?preview=viewer&preview_layout=a&state=viewer-merged-address-opens-survivor#/sermons/b1000000-0000-4000-8000-000000000002 ;; wait #toast:has-text("That address belonged") ;; wait #sermon-title:text-is("Grace Enough for Today") -> expect #toast:has-text("That address belonged")
merged-address-opens-survivor-notes = navigate /?preview=default&preview_layout=a&state=merged-address-opens-survivor-notes#/sermons/b1000000-0000-4000-8000-000000000002?tab=notes&q=grace ;; wait #toast:has-text("That address belonged") -> expect [data-view=sermon-detail]
editor-detail-merge-action = navigate /?preview=editor&preview_layout=a&state=editor-detail-merge-action#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-action=merge-sermon] -> expect [data-action=merge-sermon]
editor-merge-sermon-preview = navigate /?preview=editor&preview_layout=a&state=editor-merge-sermon-preview#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-action=merge-sermon] ;; click [data-action=merge-sermon] ;; select [name=target_sermon_id] label:Grace Enough for Today ;; click [data-action=preview] ;; wait [data-impact] -> expect [data-impact]
editor-merge-sermon-confirmed = navigate /?preview=editor&preview_layout=a&state=editor-merge-sermon-confirmed#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-action=merge-sermon] ;; click [data-action=merge-sermon] ;; select [name=target_sermon_id] label:Grace Enough for Today ;; click [data-action=preview] ;; wait [data-impact] ;; click [data-dialog=merge-sermon] [data-action=submit] ;; wait #toast:not(:empty) ;; wait #sermon-title:text-is("Grace Enough for Today") -> expect #toast:not(:empty)
detail-location-link-riverbend = navigate /?preview=default&preview_layout=a&state=detail-location-link-riverbend#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place=d1000000-0000-4000-8000-000000000001] .history-place-link ;; click [data-history-place=d1000000-0000-4000-8000-000000000001] .history-place-link ;; click [data-view-option=table] -> expect [data-view=location-history] .history-table
detail-location-link-lakeside = navigate /?preview=default&preview_layout=a&state=detail-location-link-lakeside#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place=d1000000-0000-4000-8000-000000000002] .history-place-link ;; click [data-history-place=d1000000-0000-4000-8000-000000000002] .history-place-link ;; click [data-view-option=table] -> expect [data-view=location-history] .history-table
detail-location-link-hilltop = navigate /?preview=default&preview_layout=a&state=detail-location-link-hilltop#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place=d1000000-0000-4000-8000-000000000003] .history-place-link ;; click [data-history-place=d1000000-0000-4000-8000-000000000003] .history-place-link ;; click [data-view-option=table] -> expect [data-view=location-history] .history-table
viewer-detail-location-link = navigate /?preview=viewer&preview_layout=a&state=viewer-detail-location-link#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place=d1000000-0000-4000-8000-000000000002] .history-place-link ;; click [data-history-place=d1000000-0000-4000-8000-000000000002] .history-place-link ;; click [data-view-option=table] -> expect [data-view=location-history] .history-table
detail-location-hover-riverbend = navigate /?preview=default&preview_layout=a&state=detail-location-hover-riverbend#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place=d1000000-0000-4000-8000-000000000001] .history-place-link ;; hover [data-history-place=d1000000-0000-4000-8000-000000000001] .history-place-link -> expect [data-history-place=d1000000-0000-4000-8000-000000000001] .history-place-link:hover
detail-location-hover-lakeside = navigate /?preview=default&preview_layout=a&state=detail-location-hover-lakeside#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place=d1000000-0000-4000-8000-000000000002] .history-place-link ;; hover [data-history-place=d1000000-0000-4000-8000-000000000002] .history-place-link -> expect [data-history-place=d1000000-0000-4000-8000-000000000002] .history-place-link:hover
detail-location-hover-hilltop = navigate /?preview=default&preview_layout=a&state=detail-location-hover-hilltop#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-history-place=d1000000-0000-4000-8000-000000000003] .history-place-link ;; hover [data-history-place=d1000000-0000-4000-8000-000000000003] .history-place-link -> expect [data-history-place=d1000000-0000-4000-8000-000000000003] .history-place-link:hover

# Locations beyond the first page (more than 500 locations)
many-library-last-location = navigate /?preview=many&preview_layout=a&state=many-library-last-location#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #location-search Riverbend Chapel -> expect [data-location-card]
many-library-count-table = navigate /?preview=many&preview_layout=a&state=many-library-count-table#/library ;; wait [data-view-option=table] ;; click [data-view-option=table] ;; type #location-search Mission Site 6 -> expect .library-table
many-add-preaching-picker-501 = navigate /?preview=many&preview_layout=a&state=many-add-preaching-picker-501#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #location-search Riverbend Chapel ;; click [data-action=add-preaching] ;; select [name=place_id] label:Mission Site 550 -> expect [data-dialog=add-preaching] [name=place_id]
many-add-preaching-picker-last = navigate /?preview=many&preview_layout=a&state=many-add-preaching-picker-last#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #location-search Riverbend Chapel ;; click [data-action=add-preaching] ;; select [name=place_id] label:Riverbend Chapel -> expect [data-dialog=add-preaching] [name=place_id]
many-search-501-opens-detail = navigate /?preview=many&preview_layout=a&state=many-search-501-opens-detail#/search?q=Mission%20Site%20550&scope=everything ;; wait [data-search-location=d1000000-0000-4000-8000-000000001550] ;; click [data-search-location=d1000000-0000-4000-8000-000000001550] a -> expect [data-view=location-history]

# Settings > Layout cards and the three layouts
settings-layout-side-rail = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=settings-layout-side-rail#/settings/layout -> expect [data-layout-option=a][aria-pressed=true]
settings-layout-top-bar = navigate /?preview=default&preview_layout=c&state=settings-layout-top-bar#/settings/layout -> expect [data-layout-option=c][aria-pressed=true]
settings-layout-original = navigate /?preview=default&preview_layout=original&state=settings-layout-original#/settings/layout -> expect [data-layout-option=original][aria-pressed=true]
settings-layout-focus-other = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=layout-card&state=settings-layout-focus-other#/settings/layout -> expect [data-layout-option][aria-pressed=false]:focus
settings-layout-focus-selected = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=layout-card-selected&state=settings-layout-focus-selected#/settings/layout -> expect [data-layout-option][aria-pressed=true]:focus
settings-layout-focus-top-bar = navigate /?preview=default&preview_layout=c&preview_focus=layout-card&state=settings-layout-focus-top-bar#/settings/layout -> expect [data-layout-option][aria-pressed=false]:focus

# Loading, top padding and Original header
loading-side-rail-library = navigate /?preview=loading&preview_layout=a&preview_rail=collapsed&state=loading-side-rail-library#/library -> expect .splash-logo
loading-top-bar-library = navigate /?preview=loading&preview_layout=c&state=loading-top-bar-library#/library -> expect .splash-logo
loading-original-library = navigate /?preview=loading&preview_layout=original&state=loading-original-library#/library -> expect .splash-logo
splash-library-side-rail = navigate /?preview=loading&preview_layout=a&state=splash-library-side-rail#/library ;; wait .state-splash .splash-logo -> expect .state-splash .splash-logo
splash-library-top-bar = navigate /?preview=loading&preview_layout=c&state=splash-library-top-bar#/library ;; wait .state-splash .splash-logo -> expect .state-splash .splash-logo
splash-library-original = navigate /?preview=loading&preview_layout=original&state=splash-library-original#/library ;; wait .state-splash .splash-logo -> expect .state-splash .splash-logo
splash-library-reduced-motion = navigate /?preview=loading&preview_layout=a&preview_motion=reduce&state=splash-library-reduced-motion#/library ;; wait .state-splash .splash-logo -> expect .state-splash .splash-logo
original-header-one-line = navigate /?preview=default&preview_layout=original&state=original-header-one-line#/library -> expect [data-view=locations]
original-scroll-reset-on-navigation = navigate /?preview=many&preview_layout=original&state=original-scroll-reset-on-navigation#/library ;; wait [data-view-option=table] ;; click [data-view-option=table] ;; type #location-search Mission Site 0 ;; scroll 1500 ;; click [data-nav=search] -> expect [data-view=search]
top-bar-library-top-padding = navigate /?preview=default&preview_layout=c&state=top-bar-library-top-padding#/library -> expect [data-view=locations]

# No location counts
no-location-counts = navigate /?preview=default&preview_layout=a&state=no-location-counts#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #location-search No location -> expect [data-location-card]
add-preaching-combobox = navigate /?preview=default&preview_layout=a&state=add-preaching-combobox#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; wait dialog[open] [role=combobox] ;; click dialog[open] [role=combobox] -> expect dialog[open] [role=listbox]:not([hidden])
add-preaching-uploader = navigate /?preview=default&preview_layout=a&state=add-preaching-uploader#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; wait dialog[open] [data-file-drop] -> expect dialog[open] [data-file-drop]

# Locations to complete
locations-complete-list = navigate /?preview=default&preview_layout=a&state=locations-complete-list#/locations/complete ;; wait [data-view=locations-complete] -> expect [data-complete-item]
locations-complete-library-link = navigate /?preview=default&preview_layout=a&state=locations-complete-library-link#/library ;; wait [data-action=locations-to-complete] -> expect [data-complete-count]
locations-complete-filled = navigate /?preview=fresh&preview_layout=a&state=locations-complete-filled#/locations/complete ;; wait [data-complete-item] ;; select #complete-country-d1000000-0000-4000-8000-000000000007 label:Philippines ;; type #complete-city-d1000000-0000-4000-8000-000000000007 Baguio City -> expect [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-complete-continent]
locations-complete-validation = navigate /?preview=fresh&preview_layout=a&state=locations-complete-validation#/locations/complete ;; wait [data-complete-item] ;; click [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-action=save-location-details] -> expect [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-complete-error]:not([hidden])
locations-complete-saved = navigate /?preview=fresh&preview_layout=a&state=locations-complete-saved#/locations/complete ;; wait [data-complete-item] ;; select #complete-country-d1000000-0000-4000-8000-000000000007 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-action=save-location-details] ;; wait [data-complete-item=d1000000-0000-4000-8000-000000000008] -> expect #complete-summary
locations-complete-slow = navigate /?preview=slow&preview_layout=a&state=locations-complete-slow#/locations/complete ;; wait [data-complete-item] ;; select #complete-country-d1000000-0000-4000-8000-000000000007 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-action=save-location-details] -> expect [data-complete-item=d1000000-0000-4000-8000-000000000007] form[aria-busy=true]
locations-complete-save-error = navigate /?preview=save-error&preview_layout=a&state=locations-complete-save-error#/locations/complete ;; wait [data-complete-item] ;; select #complete-country-d1000000-0000-4000-8000-000000000007 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-action=save-location-details] -> expect [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-complete-error]:not([hidden])
locations-complete-empty = navigate /?preview=blank&preview_layout=a&state=locations-complete-empty#/locations/complete ;; wait [data-view=locations-complete] -> expect .state-empty
locations-complete-all-done = navigate /?preview=fresh&preview_layout=a&state=locations-complete-all-done#/locations/complete ;; wait [data-complete-item] ;; select #complete-country-d1000000-0000-4000-8000-000000000007 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-action=save-location-details] ;; wait [data-complete-item=d1000000-0000-4000-8000-000000000008] ;; select #complete-country-d1000000-0000-4000-8000-000000000008 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000008] [data-action=save-location-details] ;; wait [data-complete-item=d1000000-0000-4000-8000-000000000009] ;; select #complete-country-d1000000-0000-4000-8000-000000000009 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000009] [data-action=save-location-details] ;; wait .state-empty -> expect .state-empty
locations-complete-library-zero = navigate /?preview=fresh&preview_layout=a&state=locations-complete-library-zero#/locations/complete ;; wait [data-complete-item] ;; select #complete-country-d1000000-0000-4000-8000-000000000007 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000007] [data-action=save-location-details] ;; wait [data-complete-item=d1000000-0000-4000-8000-000000000008] ;; select #complete-country-d1000000-0000-4000-8000-000000000008 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000008] [data-action=save-location-details] ;; wait [data-complete-item=d1000000-0000-4000-8000-000000000009] ;; select #complete-country-d1000000-0000-4000-8000-000000000009 label:Philippines ;; click [data-complete-item=d1000000-0000-4000-8000-000000000009] [data-action=save-location-details] ;; wait .state-empty ;; click .state-empty a ;; wait [data-action=locations-to-complete] -> expect [data-action=locations-to-complete]
locations-complete-viewer = navigate /?preview=viewer&preview_layout=a&state=locations-complete-viewer#/locations/complete ;; wait .state-denied -> expect .state-denied
locations-complete-layout-c = navigate /?preview=default&preview_layout=c&state=locations-complete-layout-c#/locations/complete ;; wait [data-view=locations-complete] -> expect [data-complete-item]
locations-complete-original = navigate /?preview=default&preview_layout=original&state=locations-complete-original#/locations/complete ;; wait [data-view=locations-complete] -> expect [data-complete-item]

# All Sermons: list, timeline and tag chips
all-sermons-list = navigate /?preview=default&preview_layout=a&state=all-sermons-list#/all-sermons ;; wait [data-sermon-row] -> expect .all-sermons-table
all-sermons-list-layout-c = navigate /?preview=default&preview_layout=c&state=all-sermons-list-layout-c#/all-sermons ;; wait [data-sermon-row] -> expect .all-sermons-table
all-sermons-list-original = navigate /?preview=default&preview_layout=original&state=all-sermons-list-original#/all-sermons ;; wait [data-sermon-row] -> expect .all-sermons-table
all-sermons-list-editor = navigate /?preview=editor&preview_layout=a&state=all-sermons-list-editor#/all-sermons ;; wait [data-sermon-row] -> expect .all-sermons-table
all-sermons-list-viewer = navigate /?preview=viewer&preview_layout=a&state=all-sermons-list-viewer#/all-sermons ;; wait [data-sermon-row] -> expect .all-sermons-table
all-sermons-sort-title = navigate /?preview=fresh&preview_layout=a&state=all-sermons-sort-title#/all-sermons ;; wait #all-sermons-sort ;; select #all-sermons-sort label:Title -> expect tbody tr:first-child[data-sermon-row=b1000000-0000-4000-8000-000000000007]
all-sermons-sort-reversed = navigate /?preview=fresh&preview_layout=a&state=all-sermons-sort-reversed#/all-sermons ;; wait #all-sermons-sort ;; select #all-sermons-sort label:Title ;; wait tbody tr:first-child[data-sermon-row=b1000000-0000-4000-8000-000000000007] ;; click [data-action=sort-direction] -> expect tbody tr:first-child[data-sermon-row=b1000000-0000-4000-8000-000000000010]
all-sermons-sort-scripture = navigate /?preview=fresh&preview_layout=a&state=all-sermons-sort-scripture#/all-sermons ;; wait #all-sermons-sort ;; select #all-sermons-sort label:Scripture -> expect tbody tr:first-child[data-sermon-row=b1000000-0000-4000-8000-000000000004]
all-sermons-sort-times = navigate /?preview=fresh&preview_layout=a&state=all-sermons-sort-times#/all-sermons ;; wait #all-sermons-sort ;; select #all-sermons-sort label:Times preached -> expect tbody tr:first-child[data-sermon-row=b1000000-0000-4000-8000-000000000001]
all-sermons-tag-one = navigate /?preview=default&preview_layout=a&state=all-sermons-tag-one#/all-sermons ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000001] [data-tag-chip=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000001] [data-tag-chip=grace] -> expect [data-active-tag=grace]
all-sermons-tag-two = navigate /?preview=default&preview_layout=a&state=all-sermons-tag-two#/all-sermons ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000005] [data-tag-chip=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000005] [data-tag-chip=grace] ;; wait [data-active-tag=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000005] [data-tag-chip=mercy] ;; wait [data-active-tag=mercy] -> expect [data-active-tag=mercy]
all-sermons-tag-removed = navigate /?preview=default&preview_layout=a&state=all-sermons-tag-removed#/all-sermons ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000005] [data-tag-chip=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000005] [data-tag-chip=grace] ;; wait [data-active-tag=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000005] [data-tag-chip=mercy] ;; wait [data-active-tag=mercy] ;; click [data-active-tag=mercy] ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000004] -> expect [data-active-tag=grace]
all-sermons-tag-clear = navigate /?preview=default&preview_layout=a&state=all-sermons-tag-clear#/all-sermons ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000001] [data-tag-chip=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000001] [data-tag-chip=grace] ;; wait [data-active-tag=grace] ;; click [data-action=clear-tags] ;; wait .tag-hint -> expect [data-sermon-row]
all-sermons-tag-none-left = navigate /?preview=default&preview_layout=a&state=all-sermons-tag-none-left#/all-sermons ;; wait #include-archived ;; click #include-archived ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000013] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000013] [data-tag-chip=retired] ;; wait [data-active-tag=retired] ;; click #include-archived -> expect .state-empty
all-sermons-include-archived = navigate /?preview=default&preview_layout=a&state=all-sermons-include-archived#/all-sermons ;; wait #include-archived ;; click #include-archived ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000013] -> expect .pill-warn
all-sermons-archived-tag = navigate /?preview=default&preview_layout=a&state=all-sermons-archived-tag#/all-sermons ;; wait #include-archived ;; click #include-archived ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000013] [data-tag-chip=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000013] [data-tag-chip=grace] ;; wait [data-active-tag=grace] -> expect [data-sermon-row=b1000000-0000-4000-8000-000000000013] .pill-warn
all-sermons-timeline-year = navigate /?preview=fresh&preview_layout=a&state=all-sermons-timeline-year#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry -> expect [data-grouping=year][aria-pressed=true]
all-sermons-timeline-month = navigate /?preview=fresh&preview_layout=a&state=all-sermons-timeline-month#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry ;; click [data-grouping=month] ;; wait [data-grouping=month][aria-pressed=true] -> expect .timeline-entry
all-sermons-timeline-week = navigate /?preview=fresh&preview_layout=a&state=all-sermons-timeline-week#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry ;; click [data-grouping=week] ;; wait [data-grouping=week][aria-pressed=true] -> expect .timeline-entry
all-sermons-timeline-repeat = navigate /?preview=fresh&preview_layout=a&state=all-sermons-timeline-repeat#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry -> expect .preached-again
all-sermons-timeline-use-default = navigate /?preview=fresh&preview_layout=a&state=all-sermons-timeline-use-default#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry ;; click [data-grouping=week] ;; wait [data-action=use-default-grouping] ;; click [data-action=use-default-grouping] -> expect [data-grouping=year][aria-pressed=true]
all-sermons-timeline-tag = navigate /?preview=fresh&preview_layout=a&state=all-sermons-timeline-tag#/all-sermons ;; wait [data-sermon-row=b1000000-0000-4000-8000-000000000001] [data-tag-chip=grace] ;; click [data-sermon-row=b1000000-0000-4000-8000-000000000001] [data-tag-chip=grace] ;; wait [data-active-tag=grace] ;; click [data-all-view=timeline] ;; wait .timeline-entry -> expect [data-active-tag=grace]
all-sermons-timeline-layout-c = navigate /?preview=fresh&preview_layout=c&state=all-sermons-timeline-layout-c#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry -> expect .timeline-entry
all-sermons-timeline-original = navigate /?preview=fresh&preview_layout=original&state=all-sermons-timeline-original#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry -> expect .timeline-entry
all-sermons-timeline-editor = navigate /?preview=editor&preview_layout=a&state=all-sermons-timeline-editor#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; wait .timeline-entry -> expect .timeline-entry
all-sermons-empty = navigate /?preview=empty&preview_layout=a&state=all-sermons-empty#/all-sermons ;; wait .state-empty -> expect [data-empty-action=add-sermon]
all-sermons-loading = navigate /?preview=loading&preview_layout=a&state=all-sermons-loading#/all-sermons ;; wait .state-loading -> expect .state-loading
# Tags on the sermon detail
tag-editor-default = navigate /?preview=default&preview_layout=a&state=tag-editor-default#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] -> expect [data-tag-editor=edit] [data-suggestion=Enough]
tag-editor-layout-c = navigate /?preview=default&preview_layout=c&state=tag-editor-layout-c#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] -> expect [data-tag-editor=edit] [data-suggestion=Enough]
tag-editor-original = navigate /?preview=default&preview_layout=original&state=tag-editor-original#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] -> expect [data-tag-editor=edit] [data-suggestion=Enough]
tag-editor-accept = navigate /?preview=fresh&preview_layout=a&state=tag-editor-accept#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; click [data-suggestion=Enough] [data-action=accept-tag] -> expect [data-tag-editor=edit] [data-tag-name=Enough]
tag-editor-hide = navigate /?preview=fresh&preview_layout=a&state=tag-editor-hide#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; click [data-suggestion=faith] [data-action=hide-tag] -> expect [data-tag-editor=edit] [data-focus-key=suggest-accept-1]:focus
tag-editor-add = navigate /?preview=fresh&preview_layout=a&state=tag-editor-add#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; type #tag-add-input Prayer ;; click [data-action=add-tag] -> expect [data-tag-editor=edit] [data-tag-name=Prayer]
tag-editor-remove = navigate /?preview=fresh&preview_layout=a&state=tag-editor-remove#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; click [data-tag-name=grace] [data-action=remove-tag] -> expect [data-tag-editor=edit] [data-focus-key=tag-remove-a2000000-0000-4000-8000-000000000002]:focus
tag-editor-empty-name = navigate /?preview=fresh&preview_layout=a&state=tag-editor-empty-name#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; click [data-action=add-tag] -> expect [data-tag-editor=edit] [data-tag-error]
tag-editor-duplicate = navigate /?preview=fresh&preview_layout=a&state=tag-editor-duplicate#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; type #tag-add-input grace ;; click [data-action=add-tag] -> expect [data-tag-editor=edit] [data-tag-error]
tag-editor-limit-add = navigate /?preview=tags-full&preview_layout=a&state=tag-editor-limit-add#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; type #tag-add-input Prayerful ;; click [data-action=add-tag] -> expect [data-tag-editor=edit] [data-tag-error]
tag-editor-limit-accept = navigate /?preview=tags-full&preview_layout=a&state=tag-editor-limit-accept#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; click [data-suggestion=Enough] [data-action=accept-tag] -> expect [data-tag-editor=edit] [data-tag-error]
tag-editor-save-error = navigate /?preview=save-error&preview_layout=a&state=tag-editor-save-error#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; type #tag-add-input Prayer ;; click [data-action=add-tag] -> expect [data-tag-editor=edit] [data-tag-error]
tag-editor-no-tags = navigate /?preview=default&preview_layout=a&state=tag-editor-no-tags#/sermons/b1000000-0000-4000-8000-000000000900 ;; wait [data-tag-editor=edit] [data-tag-form] -> expect [data-tag-editor=edit] [data-tags-empty]
tag-editor-viewer = navigate /?preview=viewer&preview_layout=a&state=tag-editor-viewer#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=view] -> expect [data-tag-editor=view] [data-tag-name=grace]
tag-editor-viewer-original = navigate /?preview=viewer&preview_layout=original&state=tag-editor-viewer-original#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=view] -> expect [data-tag-editor=view] [data-tag-name=grace]
tag-editor-editor = navigate /?preview=editor&preview_layout=a&state=tag-editor-editor#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor=edit] [data-tag-form] ;; click [data-suggestion=Enough] [data-action=accept-tag] -> expect [data-tag-editor=edit] [data-tag-name=Enough]

# Search page scopes, snippets and quick-filter jump (T5)
search-scope-chips = navigate /?preview=default&preview_layout=a&state=search-scope-chips#/search?scope=everything ;; wait [data-scope=everything] -> expect [data-scope=everything][aria-pressed=true]
search-scope-chips-layout-c = navigate /?preview=default&preview_layout=c&state=search-scope-chips-layout-c#/search?scope=everything ;; wait [data-scope=everything] -> expect [data-scope=everything][aria-pressed=true]
search-scope-chips-original = navigate /?preview=default&preview_layout=original&state=search-scope-chips-original#/search?scope=everything ;; wait [data-scope=everything] -> expect [data-scope=everything][aria-pressed=true]
search-scope-click-places = navigate /?preview=fresh&preview_layout=a&state=search-scope-click-places#/search?q=riverbend&scope=everything ;; wait [data-search-location] ;; click [data-scope=places] ;; wait [data-scope=places][aria-pressed=true] -> expect [data-search-location]
search-scope-click-sermons = navigate /?preview=fresh&preview_layout=a&state=search-scope-click-sermons#/search?q=grace&scope=everything ;; wait [data-search-location] ;; click [data-scope=sermons] ;; wait [data-scope=sermons][aria-pressed=true] -> expect [data-result-kind=sermon]
search-scope-click-note-text = navigate /?preview=fresh&preview_layout=a&state=search-scope-click-note-text#/search?q=grace&scope=everything ;; wait [data-search-location] ;; click [data-scope=note_text] ;; wait [data-scope=note_text][aria-pressed=true] -> expect [data-has-notes]
search-scope-places = navigate /?preview=default&preview_layout=a&state=search-scope-places#/search?q=riverbend&scope=places ;; wait [data-search-location] -> expect [data-scope=places][aria-pressed=true]
search-scope-places-no-match = navigate /?preview=default&preview_layout=a&state=search-scope-places-no-match#/search?q=zzzz&scope=places ;; wait [data-state=no-match] -> expect [data-state=no-match]
search-scope-sermons = navigate /?preview=default&preview_layout=a&state=search-scope-sermons#/search?q=grace&scope=sermons ;; wait [data-result-kind=sermon] -> expect [data-scope=sermons][aria-pressed=true]
search-scope-sermons-reference = navigate /?preview=default&preview_layout=a&state=search-scope-sermons-reference#/search?q=John%204&scope=sermons ;; wait [data-has-metadata] -> expect [data-has-metadata]
search-scope-note-text = navigate /?preview=default&preview_layout=a&state=search-scope-note-text#/search?q=grace&scope=note_text ;; wait [data-has-notes] -> expect [data-scope=note_text][aria-pressed=true]
search-scope-note-text-no-match = navigate /?preview=default&preview_layout=a&state=search-scope-note-text-no-match#/search?q=zzzz&scope=note_text ;; wait [data-state=no-match] -> expect [data-state=no-match]
search-scope-everything = navigate /?preview=default&preview_layout=a&state=search-scope-everything#/search?q=grace&scope=everything ;; wait [data-has-notes] -> expect [data-scope=everything][aria-pressed=true]
search-scope-legacy-bible = navigate /?preview=default&preview_layout=a&state=search-scope-legacy-bible#/search?q=John%203%3A16&scope=bible ;; wait [data-result-kind=sermon] -> expect [data-scope=sermons][aria-pressed=true]
search-scope-legacy-notes = navigate /?preview=default&preview_layout=a&state=search-scope-legacy-notes#/search?q=grace&scope=notes ;; wait [data-has-notes] -> expect [data-scope=note_text][aria-pressed=true]
search-snippet-start = navigate /?preview=default&preview_layout=a&state=search-snippet-start#/search?q=grace%20is%20sufficient&scope=note_text ;; wait mark -> expect .excerpt mark
search-snippet-middle = navigate /?preview=default&preview_layout=a&state=search-snippet-middle#/search?q=grace%20is%20enough&scope=note_text ;; wait mark -> expect .excerpt mark
search-snippet-end = navigate /?preview=default&preview_layout=a&state=search-snippet-end#/search?q=enough%20for%20today&scope=note_text ;; wait mark -> expect .excerpt mark
search-snippet-markup = navigate /?preview=default&preview_layout=a&state=search-snippet-markup#/search?q=grace%20is%20enough&scope=note_text ;; wait mark -> expect [data-has-notes]
search-snippet-layout-c = navigate /?preview=default&preview_layout=c&state=search-snippet-layout-c#/search?q=grace%20is%20enough&scope=note_text ;; wait mark -> expect .excerpt mark
search-snippet-original = navigate /?preview=default&preview_layout=original&state=search-snippet-original#/search?q=grace%20is%20enough&scope=note_text ;; wait mark -> expect .excerpt mark
search-scope-viewer = navigate /?preview=viewer&preview_layout=a&state=search-scope-viewer#/search?q=grace%20is%20enough&scope=note_text ;; wait mark -> expect [data-scope=note_text][aria-pressed=true]
search-scope-editor = navigate /?preview=editor&preview_layout=a&state=search-scope-editor#/search?q=grace&scope=places ;; wait [data-view=search] -> expect [data-scope=places][aria-pressed=true]
quick-filter-all-sermons = navigate /?preview=default&preview_layout=a&state=quick-filter-all-sermons#/all-sermons ;; wait #all-sermons-search -> expect [data-search-mode=sermons][aria-pressed=true]
quick-filter-all-sermons-typed = navigate /?preview=default&preview_layout=a&state=quick-filter-all-sermons-typed#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search grace -> expect #all-sermons-summary
quick-filter-all-sermons-timeline = navigate /?preview=default&preview_layout=a&state=quick-filter-all-sermons-timeline#/all-sermons ;; wait [data-all-view=timeline] ;; click [data-all-view=timeline] ;; type #all-sermons-search lakeside -> expect #all-sermons-summary
quick-filter-all-sermons-no-match = navigate /?preview=default&preview_layout=a&state=quick-filter-all-sermons-no-match#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search zzzz -> expect [data-action=search-everything]
quick-filter-all-sermons-jump = navigate /?preview=default&preview_layout=a&state=quick-filter-all-sermons-jump#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search grace ;; click [data-search-mode=everything] ;; wait [data-view=search] -> expect [data-scope=everything][aria-pressed=true]
quick-filter-all-sermons-no-match-jump = navigate /?preview=default&preview_layout=a&state=quick-filter-all-sermons-no-match-jump#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search zzzz ;; click [data-action=search-everything] ;; wait [data-view=search] -> expect [data-state=no-match]
quick-filter-all-sermons-layout-c = navigate /?preview=default&preview_layout=c&state=quick-filter-all-sermons-layout-c#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search grace -> expect #all-sermons-summary
quick-filter-all-sermons-original = navigate /?preview=default&preview_layout=original&state=quick-filter-all-sermons-original#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search grace -> expect #all-sermons-summary
quick-filter-library-jump = navigate /?preview=default&preview_layout=a&state=quick-filter-library-jump#/library ;; wait #location-search ;; type #location-search riverbend ;; click [data-search-mode=everything] ;; wait [data-view=search] -> expect [data-scope=everything][aria-pressed=true]
quick-filter-all-sermons-viewer = navigate /?preview=viewer&preview_layout=a&state=quick-filter-all-sermons-viewer#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search grace -> expect #all-sermons-summary
quick-filter-all-sermons-editor = navigate /?preview=editor&preview_layout=a&state=quick-filter-all-sermons-editor#/all-sermons ;; wait #all-sermons-search ;; type #all-sermons-search zzzz -> expect [data-action=search-everything]

all-sermons-link-tag = navigate /?preview=default&preview_layout=a&state=all-sermons-link-tag#/all-sermons?tag=grace ;; wait [data-active-tag=grace] -> expect [data-sermon-row]
all-sermons-link-two-tags = navigate /?preview=default&preview_layout=a&state=all-sermons-link-two-tags#/all-sermons?tag=grace&tag=mercy ;; wait [data-active-tag=mercy] -> expect [data-active-tag=grace]
all-sermons-link-timeline = navigate /?preview=default&preview_layout=a&state=all-sermons-link-timeline#/all-sermons?view=timeline&group=month&tag=grace ;; wait .timeline-entry -> expect [data-grouping=month][aria-pressed=true]
all-sermons-link-sort = navigate /?preview=default&preview_layout=a&state=all-sermons-link-sort#/all-sermons?sort=title&dir=asc -> expect [data-sermon-row]
detail-tag-link = navigate /?preview=default&preview_layout=a&state=detail-tag-link#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor] [data-tag-link=grace] ;; click [data-tag-editor] [data-tag-link=grace] ;; wait [data-active-tag=grace] -> expect [data-sermon-row]
detail-tag-link-layout-c = navigate /?preview=default&preview_layout=c&state=detail-tag-link-layout-c#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor] [data-tag-link=grace] ;; click [data-tag-editor] [data-tag-link=grace] ;; wait [data-active-tag=grace] -> expect [data-sermon-row]
detail-tag-link-original = navigate /?preview=default&preview_layout=original&state=detail-tag-link-original#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor] [data-tag-link=grace] ;; click [data-tag-editor] [data-tag-link=grace] ;; wait [data-active-tag=grace] -> expect [data-sermon-row]
detail-tag-link-viewer = navigate /?preview=viewer&preview_layout=a&state=detail-tag-link-viewer#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-tag-editor] [data-tag-link=grace] -> expect [data-tag-editor=view] [data-tag-link=sufficiency]

# People & Access invitations, Trash and sermon delete (T6)
people-pending-list = navigate /?preview=default&preview_layout=a&state=people-pending-list#/settings/people ;; wait [data-invite-id] -> expect [data-invite-email="ana.reyes@example.test"]
people-pending-list-layout-c = navigate /?preview=default&preview_layout=c&state=people-pending-list-layout-c#/settings/people ;; wait [data-invite-id] -> expect [data-invite-email="ana.reyes@example.test"]
people-pending-list-original = navigate /?preview=default&preview_layout=original&state=people-pending-list-original#/settings/people ;; wait [data-invite-id] -> expect [data-invite-email="ana.reyes@example.test"]
people-email-statuses = navigate /?preview=default&preview_layout=a&state=people-email-statuses#/settings/people ;; wait [data-invite-id] -> expect [data-invite-status=failed]
people-expired-invitation = navigate /?preview=default&preview_layout=a&state=people-expired-invitation#/settings/people ;; wait [data-invite-id] -> expect [data-invite-expired=true]
people-invite-dialog = navigate /?preview=fresh&preview_layout=a&state=people-invite-dialog#/settings/people ;; wait [data-action=invite] ;; click [data-action=invite] -> expect [data-dialog=invite]
people-invite-bad-email = navigate /?preview=fresh&preview_layout=a&state=people-invite-bad-email#/settings/people ;; wait [data-action=invite] ;; click [data-action=invite] ;; wait [data-dialog=invite] [name=email] ;; type input[name=email] nonsense ;; click [data-dialog=invite] [data-action=submit] -> expect [data-dialog=invite] .field-error:not([hidden])
people-invite-copy-link = navigate /?preview=fresh&preview_layout=a&state=people-invite-copy-link#/settings/people ;; wait [data-action=invite] ;; click [data-action=invite] ;; wait [data-dialog=invite] [name=email] ;; type input[name=email] new.person@example.test ;; click [data-dialog=invite] [data-action=submit] ;; wait [data-invite-email="new.person@example.test"] [data-invite-link] -> expect [data-invite-email="new.person@example.test"] [data-invite-link]
people-invite-copy-link-layout-c = navigate /?preview=fresh&preview_layout=c&state=people-invite-copy-link-layout-c#/settings/people ;; wait [data-action=invite] ;; click [data-action=invite] ;; wait [data-dialog=invite] [name=email] ;; type input[name=email] new.person@example.test ;; click [data-dialog=invite] [data-action=submit] ;; wait [data-invite-email="new.person@example.test"] [data-invite-link] -> expect [data-invite-email="new.person@example.test"] [data-invite-link]
people-invite-copy-link-original = navigate /?preview=fresh&preview_layout=original&state=people-invite-copy-link-original#/settings/people ;; wait [data-action=invite] ;; click [data-action=invite] ;; wait [data-dialog=invite] [name=email] ;; type input[name=email] new.person@example.test ;; click [data-dialog=invite] [data-action=submit] ;; wait [data-invite-email="new.person@example.test"] [data-invite-link] -> expect [data-invite-email="new.person@example.test"] [data-invite-link]
people-invite-limit = navigate /?preview=invite-limit&preview_layout=a&state=people-invite-limit#/settings/people ;; wait [data-action=invite] ;; click [data-action=invite] ;; wait [data-dialog=invite] [name=email] ;; type input[name=email] new.person@example.test ;; click [data-dialog=invite] [data-action=submit] -> expect [data-dialog=invite] .form-error:not([hidden])
people-invite-save-error = navigate /?preview=save-error&preview_layout=a&state=people-invite-save-error#/settings/people ;; wait [data-action=invite] ;; click [data-action=invite] ;; wait [data-dialog=invite] [name=email] ;; type input[name=email] new.person@example.test ;; click [data-dialog=invite] [data-action=submit] -> expect [data-dialog=invite] .form-error:not([hidden])
people-resend-link = navigate /?preview=fresh&preview_layout=a&state=people-resend-link#/settings/people ;; wait [data-invite-email="ben.cruz@example.test"] [data-action=resend] ;; click [data-invite-email="ben.cruz@example.test"] [data-action=resend] ;; wait [data-invite-email="ben.cruz@example.test"] [data-invite-link] -> expect [data-invite-email="ben.cruz@example.test"] [data-invite-link]
people-resend-pending = navigate /?preview=slow&preview_layout=a&state=people-resend-pending#/settings/people ;; wait [data-invite-email="ben.cruz@example.test"] [data-action=resend] ;; click [data-invite-email="ben.cruz@example.test"] [data-action=resend] -> expect [data-invite-email="ben.cruz@example.test"] .form-status:not(:empty)
people-resend-limit = navigate /?preview=invite-limit&preview_layout=a&state=people-resend-limit#/settings/people ;; wait [data-invite-email="ben.cruz@example.test"] [data-action=resend] ;; click [data-invite-email="ben.cruz@example.test"] [data-action=resend] -> expect [data-invite-email="ben.cruz@example.test"] [data-invite-error]:not([hidden])
people-revoke-confirm = navigate /?preview=fresh&preview_layout=a&state=people-revoke-confirm#/settings/people ;; wait [data-invite-email="ben.cruz@example.test"] [data-action=revoke-invite] ;; click [data-invite-email="ben.cruz@example.test"] [data-action=revoke-invite] -> expect [data-dialog=confirm]
people-revoke-done = navigate /?preview=fresh&preview_layout=a&state=people-revoke-done#/settings/people ;; wait [data-invite-email="ben.cruz@example.test"] [data-action=revoke-invite] ;; click [data-invite-email="ben.cruz@example.test"] [data-action=revoke-invite] ;; wait [data-dialog=confirm] [data-action=submit] ;; click [data-dialog=confirm] [data-action=submit] ;; wait #toast:not(:empty) -> expect [data-invite-email="ana.reyes@example.test"]
people-editor = navigate /?preview=editor&preview_layout=a&state=people-editor#/settings/people ;; wait .settings .notice -> expect .settings .notice
people-viewer = navigate /?preview=viewer&preview_layout=a&state=people-viewer#/settings/people ;; wait .settings .notice -> expect .settings .notice
trash-list = navigate /?preview=fresh&preview_layout=a&state=trash-list#/settings/trash ;; wait [data-trash-item] -> expect [data-trash-item="b1000000-0000-4000-8000-000000000800"]
trash-list-layout-c = navigate /?preview=fresh&preview_layout=c&state=trash-list-layout-c#/settings/trash ;; wait [data-trash-item] -> expect [data-trash-item="b1000000-0000-4000-8000-000000000800"]
trash-list-original = navigate /?preview=fresh&preview_layout=original&state=trash-list-original#/settings/trash ;; wait [data-trash-item] -> expect [data-trash-item="b1000000-0000-4000-8000-000000000800"]
trash-empty = navigate /?preview=default&preview_layout=a&state=trash-empty#/settings/trash ;; wait [data-trash-empty] -> expect [data-trash-empty]
trash-editor = navigate /?preview=editor&preview_layout=a&state=trash-editor#/settings/trash ;; wait [data-trash-item] -> expect [data-trash-item="b1000000-0000-4000-8000-000000000800"]
trash-viewer = navigate /?preview=viewer&preview_layout=a&state=trash-viewer#/settings/trash ;; wait .settings .notice -> expect .settings .notice
trash-restore-done = navigate /?preview=fresh&preview_layout=a&state=trash-restore-done#/settings/trash ;; wait [data-trash-item="b1000000-0000-4000-8000-000000000800"] [data-action=restore] ;; click [data-trash-item="b1000000-0000-4000-8000-000000000800"] [data-action=restore] ;; wait #toast:not(:empty) -> expect .trash-list
trash-restore-error = navigate /?preview=save-error&preview_layout=a&state=trash-restore-error#/settings/trash ;; wait [data-trash-item="b1000000-0000-4000-8000-000000000800"] [data-action=restore] ;; click [data-trash-item="b1000000-0000-4000-8000-000000000800"] [data-action=restore] -> expect [data-trash-error]:not([hidden])
delete-group-closed = navigate /?preview=editor&preview_layout=a&state=delete-group-closed#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] -> expect [data-dialog=edit-sermon] [data-tool-toggle=delete]
delete-group-open = navigate /?preview=editor&preview_layout=a&state=delete-group-open#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] -> expect [data-dialog=edit-sermon] [data-action=delete-sermon]
delete-confirm = navigate /?preview=editor&preview_layout=a&state=delete-confirm#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] -> expect [data-delete-confirm]
delete-confirm-layout-c = navigate /?preview=editor&preview_layout=c&state=delete-confirm-layout-c#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] -> expect [data-delete-confirm]
delete-confirm-original = navigate /?preview=editor&preview_layout=original&state=delete-confirm-original#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] -> expect [data-delete-confirm]
delete-confirm-owner = navigate /?preview=fresh&preview_layout=a&state=delete-confirm-owner#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] -> expect [data-delete-confirm]
delete-keep = navigate /?preview=editor&preview_layout=a&state=delete-keep#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] ;; click [data-dialog=edit-sermon] [data-action=cancel-delete] -> expect [data-dialog=edit-sermon] [data-action=delete-sermon]
delete-done = navigate /?preview=editor&preview_layout=a&state=delete-done#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] ;; click [data-dialog=edit-sermon] [data-action=confirm-delete] ;; wait [data-view=locations] -> expect [data-view=locations]
delete-return-all-sermons = navigate /?preview=fresh&preview_layout=a&state=delete-return-all-sermons#/all-sermons ;; wait [data-sermon-row="b1000000-0000-4000-8000-000000000001"] .row-title-link ;; click [data-sermon-row="b1000000-0000-4000-8000-000000000001"] .row-title-link ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-tool-toggle=delete] ;; click [data-tool-toggle=delete] ;; click [data-action=delete-sermon] ;; click [data-action=confirm-delete] ;; wait #toast a[href="#/settings/trash"] -> expect #toast a[href="#/settings/trash"]
delete-pending = navigate /?preview=slow&preview_layout=a&state=delete-pending#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] ;; click [data-dialog=edit-sermon] [data-action=confirm-delete] -> expect [data-delete-confirm] .form-status:not(:empty)
delete-error = navigate /?preview=save-error&preview_layout=a&state=delete-error#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; wait [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; click [data-dialog=edit-sermon] [data-tool-toggle=delete] ;; wait [data-dialog=edit-sermon] [data-action=delete-sermon] ;; click [data-dialog=edit-sermon] [data-action=delete-sermon] ;; wait [data-delete-confirm] ;; click [data-dialog=edit-sermon] [data-action=confirm-delete] -> expect [data-delete-error]:not([hidden])
delete-viewer = navigate /?preview=viewer&preview_layout=a&state=delete-viewer#/sermons/b1000000-0000-4000-8000-000000000001 ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]

# PDF retry and import (T7)
pdf-retry-owner = navigate /?preview=default&preview_layout=a&state=pdf-retry-owner#/sermons/b1000000-0000-4000-8000-000000000003 ;; wait [data-action=retry-extraction] -> expect [data-action=retry-extraction]
pdf-retry-editor = navigate /?preview=editor&preview_layout=a&state=pdf-retry-editor#/sermons/b1000000-0000-4000-8000-000000000003 ;; wait [data-action=retry-extraction] -> expect [data-action=retry-extraction]
pdf-retry-viewer = navigate /?preview=viewer&preview_layout=a&state=pdf-retry-viewer#/sermons/b1000000-0000-4000-8000-000000000003 ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
import-start-owner = navigate /?preview=default&preview_layout=a&state=import-start-owner#/settings/import ;; wait #import-title -> expect #import-title
import-review-owner = navigate /?preview=default&preview_layout=a&state=import-review-owner#/settings/import?batch=f2000000-0000-4000-8000-000000000001 ;; wait [data-match=duplicate] -> expect [data-match=duplicate]
import-review-editor = navigate /?preview=editor&preview_layout=a&state=import-review-editor#/settings/import?batch=f2000000-0000-4000-8000-000000000001 ;; wait [data-match=matched] -> expect [data-match=matched]
import-viewer = navigate /?preview=viewer&preview_layout=a&state=import-viewer#/settings/import ;; wait [data-view=settings] -> expect [data-view=settings]
```

## What each state shows

### Library: the location directory

| State | What it shows |
| --- | --- |
| `library-covers` | Covers (default), sorted Recently preached: Hilltop Community Center, Mountain View Fellowship, Riverbend Chapel, Lakeside Hall, Greenfield Gym, then No location (last preached Feb 15, 2026), and the undated Harborview Hall and Seaside Retreat House (no preaching, no date) last. Each card's headline is the location name under the cover, with City, Country muted inside the cover. Lakeside Hall has a thumbnail. The header reads "7 locations plus the No location system entry · 10 unique sermons · 16 preachings" and the line above the cards reads "Showing 7 locations plus the No location system entry": one count rule for both, so neither reads 7 above eight cards. The named locations are counted and No location is named beside the count, never added to it. The No location card carries a "System entry" badge beside "Unassigned preaching history". |
| `library-quick-rows` | Quick rows: compact thumbnail, name, city, counts, recent activity, in the same order and with the same count line as the covers. The No location row has the "System entry" badge beside its name. |
| `library-table` | Table: unique sermons, total preachings, first and last dates; stacked labelled rows on a phone. Same order and count line as the covers; the No location row has the "System entry" badge beside its name, and Harborview Hall (no dates) is the last row. |
| `library-sort-name` | Sort by name (the select also offers Most preachings). On a phone the select sits in the Filters sheet, which `preview_filters=open` opens. |
| `library-sort-count` | Sort by preaching count, strictly by count: No location (1 preaching) sorts ahead of the empty Harborview Hall (0). Name keeps No location last. Recently preached orders by last preached date, so No location (Feb 15, 2026) comes before the undated Harborview Hall. |
| `library-sort-recent` | Recently preached chosen explicitly (it is also the default): dated locations newest first, then the undated ones. Harborview Hall, with no preaching and no date, comes after No location and does not rank above it. On a phone the select sits in the Filters sheet, which `preview_filters=open` opens. |
| `library-filter-alias` | Filter matches an alias (Riverbend Main finds Riverbend Chapel). |
| `library-filter-no-match` | No-match state for the location filter. |
| `library-filters-applied-mobile` | **Phone only** (the Filters button, and so its count badge, is hidden above 640px). Two place filters in the address (Asia, Philippines): the Filters button shows the count badge `2` (aria-label "Filters, 2 active") and the list is Riverbend Chapel and Mountain View Fellowship. |
| `library-filters-after-search-clear-mobile` | **Phone only.** The same two filters, a search for `manila`, then **Clear search**: the full filtered list returns and the badge still reads `2`. |
| `library-include-archived` | The Include archived switch turned on in the Library header (in the Filters sheet on a phone, opened by `preview_filters=open`; the sheet reopens after the page redraws, with the Filters button showing 1). It is off by default, labelled, a native checkbox with `role="switch"`, and the place counts are fetched again with `include_archived=true`. |
| `library-search-locations` | Typing `riverbend` in the Library search box: the page lists only the matching locations (Riverbend Chapel, in the chosen view). The **Locations** | **Everything** toggle sits beside the box (inside it, icon-only, at 390px, 44px targets) with Locations selected. No sermons are listed on this page. |
| `library-search-no-match` | Nothing matches: the empty state ("No locations match your search") with **Search everything for 'zzzz'** (`data-action=search-everything`) and Clear search. |
| `library-search-no-match-everything` | Clicking **Search everything for 'zzzz'** opens the Search page in Everything mode (`#/search?q=zzzz&scope=everything`) with `zzzz` in the box, whose placeholder reads "Search sermons or locations". |
| `library-search-rows-mobile` | The same search in Quick rows at 390px, the toggle inside the box so the search row stays one line with Filters. No sideways scroll. |
| `library-search-original`, `library-search-layout-c` | The same search and toggle in the Original header layout and in layout C. |
| `library-search-everything` | Choosing **Everything** after typing `riverbend` opens the Search page (`#/search`) with `riverbend` in its box. |
| `library-search-both` | Typing `riverbend` in the Library box, then **Everything** (`[data-search-mode=everything]`), opens the Search page in Everything mode: Riverbend Chapel's group with the sermon Seeds and Soil (found by its Riverbend tag) and where it was preached. Waits for the grouped results before the capture. |
| `library-search-location-only` | The Search page in Everything mode for `lakeside`: only Lakeside Hall matches (no sermon title, series, Scripture or tag contains it), so one location group with no sermon rows. |
| `library-search-sermon-only` | The Search page in Everything mode for `shepherd`: a sermon title matches and no location does, so only sermon results show. |
| `library-search-everything-no-match` | The Search page in Everything mode for `zzzz`: "No matching locations, sermons, or indexed notes." |
| `library-search-archived-off` | The Search page in Everything mode for `retired` with Include archived off (the default): the only match is archived, so the no-match message shows. |
| `library-search-include-archived` | Include archived turned on through the Library's own control (in the Filters sheet at 390px: `preview_filters=archived` opens the sheet, toggles `#include-archived` and closes it, and waits for `html[data-preview-filters=done]`), then `retired` typed and **Everything** chosen: the Search page opens with `archived=1` and lists the archived sermon The Old Well, Retired, flagged Archived, under Riverbend Chapel. Compare with `library-search-archived-off`. |
| `library-search-include-archived-page` | The Search page's own Include archived switch (`#search-archived`) turned on after the empty `retired` result: the same archived sermon appears. |
| `add-preaching-combobox` | Add preaching with the Location combobox open: a search box showing No location, and a list of No location (pin), each location with a church icon, name and city, country, ending with Add a new location…. |
| `add-preaching-uploader` | The PDF notes field in Add preaching: a dashed drop zone ("Choose a PDF", "or drop it here") with the helper text under it, and no browser "Choose File / No file chosen". |

### Location history

| State | What it shows |
| --- | --- |
| `history-table-repeated` | Table (the default for a history). Riverbend Chapel: Grace Enough for Today is one row with three dates (Oct 18, Sep 20 and Jan 11, 2026), the count there and whether the sermon has PDF notes. Walking on Water, merged into it, has no row of its own, and the location reads 3 unique sermons and 5 preachings. |
| `history-pdf-notes` | Riverbend Chapel in Table: Grace Enough for Today has stored PDF notes, so its "Sermon notes" cell shows the "Sermon PDF notes" chip (its tooltip says the PDF is not necessarily the version used on each date); the other rows show a dash. The chip sits in its own column, apart from "Version used", so it is not read as the version of that date. On a phone it is the "Sermon notes" line of the stacked row, and Quick rows and Covers say "Sermon PDF notes" too. |
| `history-covers` | Covers in a history. |
| `history-quick-rows` | Quick rows in a history. |
| `history-sermon-at-two-locations` | Lakeside Hall: Grace Enough for Today also appears here (a sermon at two locations). |
| `history-no-location` | No location fallback: the NULL-place event and the event-less sermon. |
| `history-empty-location` | A location with no preachings: empty state with an Add preaching action. |
| `history-include-archived` | Riverbend Chapel's history with the switch on: the archived sermon The Old Well, Retired appears as a row flagged Archived. With the switch off (every other history state) it is absent. |

### Sermon detail

| State | What it shows |
| --- | --- |
| `detail-from-history` | Location breadcrumb back to Riverbend Chapel, complete cross-location history (Riverbend three times, Lakeside once, Hilltop once), metadata, Edit, Add preaching and Archive actions. |
| `detail-notes-tab` | The notes tab of the same sermon. |
| `detail-event-less` | A sermon with no preaching yet, reached from No location. |
| `detail-edit-sermon` | Edit sermon: metadata shared by every occasion. |
| `detail-edit-occasion` | Edit one occasion: changes only that occasion. |
| `detail-archive-confirm` | Archive confirmation with focus on Cancel. |
| `edit-sermon-from-history` | Edit sermon opened from a location history row: the editor sits over the history (the address stays #/library/places/<id>, never Settings), loaded with the whole sermon. |
| `edit-sermon-from-history-closed` | Cancel closes the editor and focus returns to the row’s Edit button in the same history view, with a visible focus ring (`data-focus-return`). The ring shows whichever way the dialog closed (Escape, Cancel or Close); Office steps cannot press keys, so the state closes it with Cancel. |
| `edit-sermon-from-history-covers` | The same editor from a history card. |

### Add preaching

| State | What it shows |
| --- | --- |
| `add-preaching-from-library` | No context: new sermon, location chosen in the form, exact date, optional PDF. At 1440x900 the dialog is taller than the window and scrolls inside itself: the message line and **Cancel** and **Save preaching** stay pinned to its bottom edge, on screen, while the fields scroll behind them (the same on a phone). |
| `add-preaching-from-history` | Location preselected from the history. |
| `add-preaching-from-detail` | Sermon and location both preselected from the detail. |
| `add-preaching-new-sermon-month` | New sermon with a month-only date. |
| `add-preaching-validation` | Validation messages for missing title and date (inline field errors). |
| `add-preaching-duplicate` | A 409 duplicate_occasion shown as a validation message on the form (“This sermon is already logged for that location and date.”); the dialog stays open and can retry. |
| `add-preaching-pending` | Submit disabled and "Saving…" shown beside the buttons in a `role="status"` region while the write is pending (the slow fixture holds writes for 3.5 s). |
| `add-preaching-cancel-focus-return` | Cancel closes Add preaching and focus returns to the Add preaching button with a visible focus ring. |

### Add and edit locations: Library header and place tools

New location is in the Library header from 641px up. Rico 2026-12-07 removed it from the phone Library (it stays in Add preaching and in a blank workspace's empty state), so the states that create a location use the `blank` fixture and its Add location button, which exists at every width. Three states need the slow or save-error fixture, which has locations (so no empty-state button): `location-new-pending-and-saved`, `location-saved` and `location-save-error` click the Library header button and are captured at 1280x800 only.

| State | What it shows |
| --- | --- |
| `location-new` | Create a location with no sermons: name, city, country, cover swatches, thumbnail upload. Opened from the blank workspace's Add location, the one place New location shows at every width. |
| `location-new-validation` | Name required. |
| `location-new-cover-pick` | Choosing an illustrated cover. |
| `location-edit` | Edit name, city, country, cover, opened from Edit location on the Riverbend Chapel place page; no thumbnail yet. |
| `location-edit-thumbnail` | Lakeside Hall has a stored thumbnail: preview and Remove thumbnail. |
| `location-edit-thumbnail-preview` | The same dialog: the preview shows the stored thumbnail under the same dark scrim as the Lakeside Hall row and card, so it matches the saved cover instead of the raw image. |
| `location-merge-preview` | Merge with the impact preview shown before the merge button is enabled. Opened from the Merge into another location group of Edit location on the Harborview Hall place page. Counts match the place page and name archived preachings separately: Harborview Hall (0) into Riverbend Chapel reads "move 0 preachings … (5 in total afterwards, plus 1 archived)", and the Riverbend Chapel page shows 5. |
| `location-new-pending-and-saved` | Pending save in the slow fixture: Create location disabled and "Saving…" shown (the next state shows the saved result). |
| `location-saved` | The completed save: the dialog has closed, Saved Hall is listed, the toast "Location “Saved Hall” created." is shown (`#toast`, `role="status"`, announced politely) and focus is back on New location with its ring. The slow fixture starts fresh on each page load, so the desktop and phone captures each create Saved Hall once. |

### Library place page and place tools

A place page is `#/library/places/<id>`. It carries `data-place-page` and keeps the layout it has in production: the header card (thumbnail, name, city, **Edit location** and **Add preaching**), the stats row and the Preaching history. No tool sits on the page. The place tools live in the **Edit location** modal (`data-place-tools` on the modal, `data-dialog="edit-location"`), as three collapsible groups (`data-tool` is `details`, `aliases` or `merge`; each heading is a button, `data-tool-toggle`, with `aria-expanded`). Details start open. Aliases and merge start closed. Only Owner, Admin and Editor get Edit location. A Viewer and the No location page do not.

| State | What it shows |
| --- | --- |
| `place-page-owner` | Riverbend Chapel as the Owner, as in production: header card with Edit location and Add preaching, the stats row and the Preaching history. No tools on the page. |
| `place-page-editor` | The same page as an Editor. |
| `place-page-top-bar` | The same page in the top-bar layout. |
| `place-page-original` | The same page in the Original layout. |
| `place-page-viewer` | The same page as a Viewer: "View-only access", the history, and no Edit location or Add preaching. |
| `place-page-no-location-no-edit` | The No location page has no Edit location, even for the Owner, and keeps Add preaching. |
| `place-tools-modal` | Edit location open on the place page: Name and thumbnail open, Also known as and Merge into another location closed. |
| `place-tools-merge-expanded` | Edit location open with the Merge into another location group expanded: the place picker, Show what will change and the disabled Merge locations. |
| `place-tools-aliases-expanded` | Edit location with Also known as expanded: Riverbend Annex and Riverbend Main, each with a Remove button, and the Add alias box. |
| `place-tools-no-aliases` | Lakeside Hall has no other names: "No other names yet." above the alias box. |
| `place-tools-alias-add` | Fresh fixture: "Riverbend Hall" typed and added in the modal. The toast "Alias “Riverbend Hall” added." shows, the name is in the list and the box is empty with focus on it. |
| `place-tools-alias-validation` | Add alias with the box empty: the message "Enter another name for this place." under the box, the box marked invalid, nothing sent. |
| `place-tools-alias-conflict` | Fresh fixture: "Lakeside Hall" is another place's name, so the server refuses it. The message shows under the box and the list is unchanged. |
| `place-tools-alias-remove` | Fresh fixture: Remove on "Riverbend Annex". The toast "Alias “Riverbend Annex” removed." shows and Riverbend Main remains. |

### Old addresses and merged places

Old hash addresses are replaced with `location.replace`, so Back never returns to them. An address for a place that was merged away is replaced by the survivor's page with the toast "That place was merged. Showing “Riverbend Chapel”."

| State | What it shows |
| --- | --- |
| `redirect-locations-hash` | #/locations opens the Library. |
| `redirect-locations-none` | #/locations/none opens the Library. |
| `redirect-locations-id` | #/locations/<Riverbend Chapel id> opens the Riverbend Chapel place page. |
| `redirect-merged-place` | #/library/places/<Riverbend Annex id>, a place merged into Riverbend Chapel, opens the Riverbend Chapel place page. |
| `redirect-merged-place-old-address` | The same through the old #/locations/<id> address. |
| `nav-all-sermons-selected` | aria-current moves to All Sermons. |

### All Sermons: list, timeline and tag chips

Every state runs at 1280x800 and 390x844 with no sideways scroll. States that change a saved choice (sort, grouping, view) use the `fresh` fixture, which resets on each load, so they never leave a choice behind for the next state. The default fixture has tags on sermons 1, 4, 5 and 9 ("grace") and on the archived sermon.

| State | What it shows |
| --- | --- |
| `all-sermons-list` | Layout A (side rail), Owner: heading and "N sermons · N preachings", List selected, the Sort and filter button (one popover at every width, no native select), and a table of sermons with Title, Scripture, Preached ("5×"), Locations, Tags (chips) and Last preached. At 390px each row is a card. |
| `all-sermons-list-layout-c` | The same list in the top-bar layout. |
| `all-sermons-list-original` | The same list in the Original layout. |
| `all-sermons-list-editor` | An Editor sees the same list. There is no write control on the list itself. |
| `all-sermons-list-viewer` | A Viewer sees the same list and no write control. |
| `all-sermons-sort-title` | Sort changed to Title: the first row is the alphabetically first title. |
| `all-sermons-sort-reversed` | The direction button pressed: Title Z to A and its arrow turns. |
| `all-sermons-sort-scripture` | Sorted by Scripture in Bible order. |
| `all-sermons-sort-times` | Sorted by Times preached, most first. |
| `all-sermons-tag-one` | "grace" chosen on a row: an active grace chip with a remove × in the Tags bar, the heading reads "N sermons with the tag grace", and only sermons with grace are listed. |
| `all-sermons-tag-two` | "grace" and "mercy" chosen: two active chips, and only sermons with both are listed. |
| `all-sermons-tag-removed` | The mercy chip removed with its ×: grace alone is active again and the list widens. |
| `all-sermons-tag-clear` | Clear tags: the bar is back to its hint and the whole list returns. |
| `all-sermons-tag-none-left` | With Include archived on, "retired" (only on an archived sermon) chosen, then Include archived turned off: "No sermons have this tag" with Clear tags. |
| `all-sermons-include-archived` | Include archived on: the archived sermon is listed with an Archived badge. |
| `all-sermons-archived-tag` | Include archived on and "grace" chosen: the archived sermon that has grace is listed with its badge. |
| `all-sermons-timeline-year` | Timeline, grouped by year (the default for this workspace): year headings on a left rail, one entry per preaching, the Year button selected and the note "Grouped by year." |
| `all-sermons-timeline-month` | Month grouping selected: month headings. |
| `all-sermons-timeline-week` | Week grouping selected: week headings. |
| `all-sermons-timeline-repeat` | An entry for a repeat preaching shows its ordinal, such as "5th time preached". |
| `all-sermons-timeline-use-default` | After choosing Week, "Use default" appears and puts grouping back to Year. |
| `all-sermons-timeline-tag` | A tag chosen in the list, then Timeline: the active chip stays and only entries of tagged sermons show, numbered as in the whole history. |
| `all-sermons-timeline-layout-c` | The timeline in the top-bar layout. |
| `all-sermons-timeline-original` | The timeline in the Original layout. |
| `all-sermons-timeline-editor` | An Editor sees the same timeline. |
| `all-sermons-empty` | A workspace with no sermons: "No sermons yet" and an Add sermon button (Owner). |
| `all-sermons-loading` | While the list loads: the heading stays and a loading state fills the column. |
| `all-sermons-link-tag` | A link to `#/all-sermons?tag=grace` (the form the detail page's tag pills use): the page opens already filtered, with the active grace chip in the Tags bar and "N sermons with the tag grace". |
| `all-sermons-link-two-tags` | `?tag=grace&tag=mercy`: two active chips and only sermons with both tags. |
| `all-sermons-link-timeline` | `?view=timeline&group=month&tag=grace`: the Timeline opens grouped by month, with Month pressed and the grace chip active. The address does not change the saved view or grouping. |
| `all-sermons-link-sort` | `?sort=title&dir=asc`: the List opens sorted by Title, A to Z. |
| `detail-tag-link` | The sermon page's tag pills, in the header and in the Tags section (grace, sufficiency), are links. The state clicks the one in the Tags section. Clicking grace opens All Sermons filtered on grace, with the active chip. |
| `detail-tag-link-layout-c`, `detail-tag-link-original` | The same click-through in the top-bar and Original layouts. |
| `detail-tag-link-viewer` | A Viewer sees the tag pills as links too (they only read). |

### Tags on the sermon detail

Sermon 1 (Grace Enough for Today) opens at `#/sermons/b1000000-0000-4000-8000-000000000001`. It has the tags grace (typed) and sufficiency (accepted), "weakness" hidden for it, and two stored suggestions ("peace" and "sufficient"), plus the suggestions the page computes from its text (Enough, faith, Grace Enough, Disqualification, Learns, Paul, Sufficient). The default and viewer fixtures carry the same data, so the Viewer states prove the suggestions are not shown to a Viewer. States that write use `fresh`, `editor`, `tags-full` or `save-error`, which reset or never write, so no state leaves a tag behind.

| State | What it shows |
| --- | --- |
| `tag-editor-default` | Layout A (side rail), Owner: the Tags section after About this sermon, with "Tags (2)", grace and sufficiency as solid pills with a remove ×, the "Add a tag" box with Add tag, and Suggested tags as outlined pills with a + (Add) and a separate "Hide" word button. The "N of 20 tags" line is not shown until 18 tags. |
| `tag-editor-layout-c`, `tag-editor-original` | The same section in the top bar layout and in the Original layout. |
| `tag-editor-accept` | "Enough" accepted: it is a solid pill at once, the heading reads Tags (3), the header chips under the title show it too, and the suggestion is gone. Nothing reloads. |
| `tag-editor-hide` | "faith" hidden: it leaves the suggestions, no tag is added, and focus moves to the next suggestion's Add button. |
| `tag-editor-add` | "Prayer" typed and added: a new pill, an empty box and the box focused. |
| `tag-editor-remove` | grace removed: it leaves the pills and the header, and focus moves to the remove × of the next tag. |
| `tag-editor-empty-name` | Add tag pressed on an empty box: "Type a tag to add." in a red message under the box, with the box outlined in red and no request sent. |
| `tag-editor-duplicate` | "grace" typed: "“grace” is already a tag on this sermon." and nothing sent. |
| `tag-editor-limit-add` | The sermon has 20 tags (`tags-full`), so "20 of 20 tags" shows under the box. Adding "Prayerful" shows the server's refusal inline: "A sermon can have up to 20 tags. Remove one to add another." The text stays in the box and the list is unchanged. |
| `tag-editor-limit-accept` | The same message after Add on a suggestion, which stays offered. |
| `tag-editor-save-error` | A write the server fails (`save-error`): the plain "Something went wrong on our side" message under the box, the typed text kept. |
| `tag-editor-no-tags` | A sermon with no tags (the draft duplicate): "No tags yet.", the box, and suggestions. |
| `tag-editor-viewer`, `tag-editor-viewer-original` | A Viewer sees "Tags (2)" with grace and sufficiency as plain pills and no box, button or suggestion, and each name is a link to All Sermons filtered on it, in layout A and Original. |
| `tag-editor-editor` | An Editor accepts "Enough" and sees it added, the same as an Owner (the `editor` fixture starts from the seeded data on each load). |

### Viewer (read-only)

| State | What it shows |
| --- | --- |
| `viewer-library` | No Add preaching, New location or Edit controls. |
| `viewer-history` | No write controls on a history. |
| `viewer-detail` | Detail without Edit, Add preaching, Archive. |

### Search

| State | What it shows |
| --- | --- |
| `search-grouped` | Results grouped by location; a sermon shows every location and date. A sermon that matched by metadata and in its notes is one card with both parts, and each location's count is the number of sermon cards. |
| `search-no-match` | No-match search state. |
| `search-merged-sermon-absent` | Search for "Walking on Water", the title of the sermon merged into Grace Enough for Today: the no-match message. A merged-away sermon is hidden from search, so it is never listed as a live sermon. |
| `search-live-duplicate-listed` | Search for "draft": Grace Enough for Today (draft), the unmerged duplicate, is listed as a live sermon under Hilltop Community Center. It is correct that it is listed: it has not been merged, so its address (`…0900`) opens as its own page for every role. Compare `search-merged-sermon-absent`: Walking on Water, the sermon that was merged, is not listed, and its address redirects (`merged-address-opens-survivor`). |
| `search-merged-reference-survivor` | Search for Matthew 14:22-33, the Scripture that moved with the merge: Grace Enough for Today is listed (Sermon passage, under Riverbend Chapel), and Walking on Water is not. |
| `search-typed` | Typing into the search box. |
| `search-include-archived` | Search for "Old Well" with the Include archived switch turned on: the archived sermon is found and flagged. Without the switch the same query finds nothing. |
| `search-passage-metadata` | Search for "John 4": Mercy at the Well is one card with the "Sermon passage" pill and "Its notes were not read for this result"; a sermon that also matched in its notes shows its Found in notes part on the same card. |
| `search-to-detail` | A Riverbend Chapel result opened from search: sermon detail with the breadcrumb Search > Riverbend Chapel > Sermon details. |
| `search-detail-return` | Search, open a result, then the Search breadcrumb: back on the search page with the query "grace", the Everything scope and the grouped results kept. |

### Search page scopes, snippets and quick-filter jump (T5)

Run on 2026-12-09 at 1280x800 and 390x844 (68 runs) with a throwaway Chrome DevTools-protocol driver (not Office's own parser) against the theme preview: every `wait` and `expect` selector became visible, every click and type matched one element, and no run scrolled sideways. The chips and the All Sermons filter were also run at 800x900, and the captures were read as images in layouts A, C and Original and for Owner, Editor and Viewer. The states that click a chip use `preview=fresh` (a click saves the scope to the account), and the idle chip states carry `scope=everything` in the address, so no state depends on a scope an earlier state saved. The Guest edition of Grace Enough for Today now has indexed notes (`PREVIEW_GUEST_NOTES` in `scripts/theme-preview-data.mjs`): "grace is enough" is found in the middle of a long text, once inside `<em>` tags with an `&` after it, so the snippet states show the characters as text.

| State | What it shows |
| --- | --- |
| `search-scope-chips`, `-layout-c`, `-original` | The idle Search page: four 44px chips, Locations, Sermons, Note text and Everything (pressed), in layouts A, C and Original. At 390px the four fit on one row (Original wraps at 320px). |
| `search-scope-click-places`, `-sermons`, `-note-text` | Searching "riverbend" or "grace" in Everything, then pressing a chip: the page searches again for that scope, the chip is pressed and only that scope's part is listed. |
| `search-scope-places`, `-no-match` | Locations for "riverbend": Riverbend Chapel with city, country, "3 sermons · 5 preachings" and Open location, no sermon cards and no "(0)". "zzzz": "No matching locations." |
| `search-scope-sermons`, `-reference` | Sermons for "grace": sermon cards under each location with what each matched on. "John 4": Mercy at the Well by its passage (Sermon passage, "Its notes were not read"). |
| `search-scope-note-text`, `-no-match` | Note text for "grace": Found in notes cards with snippets and highlighted matches, no sermon-metadata part. "zzzz": the no-match line about indexed notes. |
| `search-scope-everything` | Everything for "grace": locations, sermons and notes together. |
| `search-scope-legacy-bible`, `-legacy-notes` | The old addresses `scope=bible` and `scope=notes` open on the Sermons and Note text chips (the address is replaced). |
| `search-snippet-start`, `-middle`, `-end` | A highlighted match at the start of a snippet ("Grace is sufficient…"), in the middle of one (a long note, with "…" before it) and at the end ("enough for today"). |
| `search-snippet-markup`, `-layout-c`, `-original` | The Guest edition snippet: `<em>`, `</em>` and `&` appear as typed text, only "grace is enough" is highlighted. Same in layouts C and Original. |
| `search-scope-viewer`, `-editor` | The Viewer's and the Editor's Search page: the same chips and results, and no write control. |
| `quick-filter-all-sermons`, `-typed`, `-timeline` | The All Sermons box and its Sermons / Everything toggle (icon-only inside the box at 390px). Typing "grace" narrows the list and the page summary reads "Showing 5 of 10 sermons matching “grace”". "lakeside" in the Timeline narrows the preachings. |
| `quick-filter-all-sermons-no-match` | "zzzz": "No sermons match your filter" with **Search everything for 'zzzz'** and **Clear filter**. |
| `quick-filter-all-sermons-jump`, `-no-match-jump` | **Everything** after typing "grace", and the Search everything button after "zzzz", open the Search page in Everything with the words in its box. |
| `quick-filter-library-jump` | The Library's own toggle after typing "riverbend" opens the Search page in Everything with the words kept. |
| `quick-filter-all-sermons-layout-c`, `-original`, `-viewer`, `-editor` | The quick filter in layouts C and Original, and for a Viewer and an Editor (the no-match view has no Add sermon for anyone). |

### Navigation and layouts

| State | What it shows |
| --- | --- |
| `nav-side-rail` | Side rail: icon-only Library, Search, Locations, Settings; Library selected. |
| `nav-top-bar` | Top bar layout. |
| `nav-original` | Original layout. |
| `focus-on-typed-filter` | The filter keeps keyboard focus while the results update (visible focus ring). |

### Feedback states

| State | What it shows |
| --- | --- |
| `state-loading` | Loading skeleton with the accessible label. |
| `state-empty-workspace` | A workspace with locations but no sermons yet (see blank-workspace for no locations at all). |
| `state-error` | Error with Try again. |
| `state-permission-denied` | Permission denied: no access to this workspace. |
| `state-no-workspace` | Signed in with no workspace. |
| `blank-workspace` | Blank workspace (no locations, no sermons): Add location on the left, Add sermon on the right, on desktop and mobile. |
| `blank-workspace-top-bar` | The same empty state in the top-bar layout. |
| `blank-workspace-original` | The same empty state in the Original layout. |
| `blank-workspace-add-sermon` | Add sermon opens a title-only form; saving lands on the new record under No location. |
| `blank-workspace-add-location` | Add location opens the location form. |

### Navigation: expandable side rail and top bar

| State | What it shows |
| --- | --- |
| `rail-collapsed` | Side rail collapsed (the default): icons only. On desktop the panel-left Expand navigation toggle is pinned to the foot of the rail, below the nav items. On a phone the same bar is the compact icon top bar, which never expands. |
| `rail-expanded` | Side rail expanded: each item shows icon and label and the canvas shifts with the rail (desktop). The Collapse navigation toggle stays at the foot, below the items,. On a phone the stored choice changes nothing: the compact icon bar, no sideways scroll. |
| `rail-expanded-sermon-detail` | The side rail expanded on a sermon detail (Grace Enough for Today), desktop. The rail is applied at start-up with no slide, so it is already 220px wide, labelled (Library, Search, Locations, Settings, Collapse) and on its own paper panel, and the detail begins to its right with the locations list (Hilltop, Riverbend, Lakeside) fully visible. The rail only animates when a person presses Expand or Collapse. On a phone the stored choice changes nothing. |
| `top-bar-no-expand` | Top-bar layout: no expand control at any width. On a phone its icons scroll horizontally inside the bar, and the page itself never scrolls sideways. |
| `top-bar-search` | Top bar on another page: Search selected. |

### Layout polish: one centred column, phone dialog footer, search count, thumbnails, full-height rail

| State | What it shows |
| --- | --- |
| `layout-search-column` | Search sits in the same centred max-width column as Library, history, detail and Locations: equal left and right edges on desktop (at 1280 the column is 112–1232 inside the 64–1280 canvas). The count above the groups words what the cards show: "2 sermons in 3 locations for “grace”", because one sermon listed under several locations is still one sermon. |
| `layout-search-column-top-bar` | The same column and count in the top-bar layout (40–1240 at 1280). |
| `layout-settings-column` | Settings in the same centred column. |
| `layout-rail-long-page` | A page taller than the screen with the rail expanded: the rail is full viewport height and its white panel and edge run down the whole page in a full-page capture. On a phone the rail is the compact top bar. |
| `layout-dialog-footer-duplicate` | The duplicate-preaching message and the Cancel and Save preaching buttons stick to the bottom of the dialog together, above the fold, while the fields scroll behind them, on a phone and on desktop. |
| `layout-dialog-footer-validation` | Phone: a field error on Create location, with the action row still on screen. |
| `layout-quick-row-thumbnail` | Quick rows: Lakeside Hall's thumbnail is its photo under the same dark scrim as its card cover, not a flat square. |

### Add preaching: completed saves, PDF checks and save errors

| State | What it shows |
| --- | --- |
| `add-preaching-saved-history` | Fresh fixture: Add preaching from Riverbend Chapel with a new sermon "Capture Sermon" on Nov 15, 2026. The dialog closes, the toast "Preaching saved." is announced and the new sermon's detail opens with its one Riverbend Chapel date and the breadcrumb back to that history. |
| `add-preaching-saved-detail` | Fresh fixture: Add preaching from the Grace Enough for Today detail. After the save the toast shows and the detail's Riverbend Chapel history lists four dates, Nov 15, 2026 first. |
| `add-preaching-saved-existing-sermon` | Fresh fixture: from the empty Harborview Hall history, choose the existing sermon Grace Enough for Today. After the save the toast shows and the sermon detail opens with Harborview Hall as the current location in the breadcrumb and its new Nov 15, 2026 date listed first, above Riverbend Chapel and Lakeside Hall. |
| `add-preaching-saved-no-location` | Fresh fixture: a new sermon saved under No location (the location select set to No location). The toast shows and the new sermon's detail lists it under No location. |
| `add-preaching-saved-with-pdf` | Fresh fixture: a preaching saved with a chosen PDF (`preview_file=pdf-valid`). The toast reads "Preaching saved." and the new date shows "Version: grace-notes", a new version beside the existing notes, which are not replaced. |
| `add-preaching-pdf-chosen` | A valid PDF chosen in the PDF notes field before saving: the field shows the file name. |
| `add-preaching-create-new-footer` | Add preaching with Add a new location and Create a new sermon chosen, the tallest form. The Save preaching and Cancel row stays in view at the bottom of the dialog at 1440x900 and 390x844, the form scrolls under it, and on a phone the two buttons sit side by side. |
| `add-preaching-pdf-bad-type` | A Word file chosen as PDF notes: the field shows "That file is not a PDF." at once and Save preaching is greyed out until the file is replaced or cleared. On a phone the field scrolls to the centre so the message shows above the sticky action row. |
| `add-preaching-pdf-too-large` | A PDF over 10 MB: "PDF files must be 10 MB or smaller." and Save preaching is greyed out. |
| `add-preaching-save-error` | Save-error fixture: the server refuses the write. The form keeps its values and shows "Something went wrong on our side. Try again in a moment." beside the buttons, and the dialog stays open to retry. |

### Location thumbnail upload

| State | What it shows |
| --- | --- |
| `location-thumbnail-bad-type` | Edit Riverbend Chapel with a GIF chosen (`preview_file=thumb-bad-type`): "Choose a PNG, JPEG or WebP image." under the upload field. The cover preview is unchanged and Save location is greyed out until the file is replaced, a cover style is chosen or the field is cleared. |
| `location-thumbnail-too-large` | The same with a PNG over 2 MB: "Image must be 2 MB or smaller." On a phone the field is centred so the message shows above the sticky action row. |
| `location-thumbnail-valid-preview` | A valid PNG chosen: the cover preview shows the new image and Remove thumbnail appears. Nothing is saved until Save location. |
| `location-new-thumbnail-valid-preview` | The same preview in New location. |
| `location-thumbnail-removed` | Lakeside Hall's stored thumbnail removed in the dialog: the preview falls back to the selected illustrated cover (saved on Save location). |
| `location-thumbnail-saved` | Fresh fixture: a valid upload saved. The dialog closes, the toast "Location saved." shows and Riverbend Chapel's row has the new thumbnail. |

### Navigation: focus and hover tooltip for every icon in every layout

| State | What it shows |
| --- | --- |
| `nav-focus-rail-collapsed-library` | Library icon with keyboard focus (`preview_focus=nav-library`) in the side rail collapsed: focus ring and the tooltip "Library". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-collapsed-library` | Library icon hovered in the side rail collapsed: its tooltip "Library" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-collapsed-all-sermons` | All Sermons icon with keyboard focus (`preview_focus=nav-all-sermons`) in the side rail collapsed: focus ring and the tooltip "All Sermons". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-collapsed-all-sermons` | All Sermons icon hovered in the side rail collapsed: its tooltip "All Sermons" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-collapsed-search` | Search icon with keyboard focus (`preview_focus=nav-search`) in the side rail collapsed: focus ring and the tooltip "Search". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-collapsed-search` | Search icon hovered in the side rail collapsed: its tooltip "Search" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-collapsed-settings` | Settings icon with keyboard focus (`preview_focus=nav-settings`) in the side rail collapsed: focus ring and the tooltip "Settings". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-collapsed-settings` | Settings icon hovered in the side rail collapsed: its tooltip "Settings" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-library` | Library icon with keyboard focus (`preview_focus=nav-library`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "Library". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-library` | Library icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "Library" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-all-sermons` | All Sermons icon with keyboard focus (`preview_focus=nav-all-sermons`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "All Sermons". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-all-sermons` | All Sermons icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "All Sermons" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-search` | Search icon with keyboard focus (`preview_focus=nav-search`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "Search". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-search` | Search icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "Search" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-settings` | Settings icon with keyboard focus (`preview_focus=nav-settings`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "Settings". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-settings` | Settings icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "Settings" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-library` | Library icon with keyboard focus (`preview_focus=nav-library`) in the top-bar layout: focus ring and the tooltip "Library". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-library` | Library icon hovered in the top-bar layout: its tooltip "Library" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-all-sermons` | All Sermons icon with keyboard focus (`preview_focus=nav-all-sermons`) in the top-bar layout: focus ring and the tooltip "All Sermons". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-all-sermons` | All Sermons icon hovered in the top-bar layout: its tooltip "All Sermons" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-search` | Search icon with keyboard focus (`preview_focus=nav-search`) in the top-bar layout: focus ring and the tooltip "Search". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-search` | Search icon hovered in the top-bar layout: its tooltip "Search" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-settings` | Settings icon with keyboard focus (`preview_focus=nav-settings`) in the top-bar layout: focus ring and the tooltip "Settings". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-settings` | Settings icon hovered in the top-bar layout: its tooltip "Settings" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-original-library` | Library icon with keyboard focus (`preview_focus=nav-library`) in the Original layout: focus ring and the tooltip "Library". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-original-library` | Library icon hovered in the Original layout: its tooltip "Library" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-original-all-sermons` | All Sermons icon with keyboard focus (`preview_focus=nav-all-sermons`) in the Original layout: focus ring and the tooltip "All Sermons". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-original-all-sermons` | All Sermons icon hovered in the Original layout: its tooltip "All Sermons" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-original-search` | Search icon with keyboard focus (`preview_focus=nav-search`) in the Original layout: focus ring and the tooltip "Search". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-original-search` | Search icon hovered in the Original layout: its tooltip "Search" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-original-settings` | Settings icon with keyboard focus (`preview_focus=nav-settings`) in the Original layout: focus ring and the tooltip "Settings". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-original-settings` | Settings icon hovered in the Original layout: its tooltip "Settings" beside (rail) or below (top bar, Original, phone) the icon. |

### Location history filter

| State | What it shows |
| --- | --- |
| `history-filter-match` | Riverbend Chapel in Table filtered to "grace": only the matching rows and the count of matches. |
| `history-filter-no-match` | Riverbend Chapel filtered to "zzzz": "Showing 0 sermons matching “zzzz”" and the No matching sermons state with Clear search. The filter keeps focus. |
| `history-filter-no-match-covers` | The same no-match state in Covers. |

### Legacy addresses

| State | What it shows |
| --- | --- |
| `legacy-library-calendar` | #/library/calendar?y=2026&m=1 (an old Calendar link) opens the Library directory in the saved Library view (Covers by default). No Calendar view exists and no data changes. |
| `legacy-library-rows` | #/library/rows opens the Library directory in Quick rows (and saves that view). |
| `legacy-library-table` | #/library/table opens the Library directory in Table. |
| `legacy-settings-places` | #/settings/places is replaced by #/library and opens the Library with Library selected in the navigation. |
| `legacy-library-calendar-top-bar` | An old Calendar link in the top-bar layout: the Library directory. |

### Completed saves, save errors, return paths, hover and focus, feedback on other pages

| State | What it shows |
| --- | --- |
| `detail-edit-sermon-saved` | Fresh fixture: Edit sermon from the detail saved with a new title. The toast "Changes saved." shows and the detail heading updates. |
| `detail-edit-occasion-saved` | Fresh fixture: one occasion's Occasion set to "Harvest Sunday". The toast "Preaching updated." shows and only that date carries the new occasion. |
| `edit-sermon-from-history-saved` | Fresh fixture: Edit sermon from a history row saved with a new title. The toast "Changes saved." shows and the Riverbend Chapel history row reads "Grace Enough for Every Day", still on #/library/places/<id>. |
| `edit-sermon-save-error` | Save-error fixture: Edit sermon refused by the server. The error shows beside the buttons and the dialog stays open. |
| `detail-archived` | Fresh fixture: Archive confirmed. The toast "Sermon archived." shows, the sermon is flagged Archived and Restore replaces Archive and Add preaching. |
| `location-edit-saved` | Fresh fixture: Riverbend Chapel's city changed. The toast "Location saved." shows and the row lists the new city. |
| `location-merged` | Fresh fixture: Harborview Hall merged into Riverbend Chapel after the impact preview. The toast "Locations merged." shows, the address is replaced by the Riverbend Chapel place page (Back does not return to the merged place), and Harborview Hall is listed under Also known as with the other names of Riverbend Chapel (Harborview Hall, Riverbend Annex, Riverbend Main). |
| `location-save-error` | Save-error fixture: Create location refused by the server. The error shows beside the buttons and the typed name is kept. |
| `history-detail-return` | Riverbend Chapel in Covers filtered to "grace", a sermon opened, then the breadcrumb back: the history returns in Covers with "grace" still in the filter. |
| `library-history-return` | Library in Quick rows filtered to "river", a location opened, then Library in the navigation: Quick rows and the filter are kept. |
| `library-card-hover` | Hovering a location card: the linked-card hover lifts the card with a moss border and a soft shadow, pointer cursor. |
| `library-location-focus` | Keyboard focus on the first location card link (`preview_focus=library-location`, fresh data so Covers is the view): the card shows the focus ring. |
| `history-row-focus` | Keyboard focus on the first history row title in Table (`preview_focus=history-row`, fresh data so Table is the view): visible focus ring; Enter opens the detail. |
| `button-hover` | Hovering Add preaching on a history: the button's hover lift and colour. |
| `state-loading-history` | Loading skeleton on a location history. |
| `state-error-history` | Error with Try again on a location history. |
| `state-permission-denied-history` | Permission denied on a location history. |
| `state-error-search` | Error with Try again on Search. |
| `viewer-search` | Search as a Viewer: grouped results with no write controls. |

### Sermon locations, version per occasion and merging

| State | What it shows |
| --- | --- |
| `detail-locations` | Grace Enough for Today opened with no location context: Preaching history lists every location it was preached at (Riverbend Chapel three times, Lakeside Hall once, Hilltop Community Center once), each with its dates, its count (`1 preaching`, `3 preachings`) and the version used (`Version: Original manuscript`, `Original manuscript (Riverbend Chapel)`, `Guest edition`, `PDF notes`). The preaching moved from Walking on Water is listed here too. Each location name links to that location's history. "Locations" in the Record panel reads 3 locations. Captured at desktop and phone width. |
| `history-version-column-riverbend` | Table at Riverbend Chapel (the state clicks Table first, because a view chosen by an earlier state is saved to the account). The **Dates and version used** column lists each occasion as its own row: the date and the version used that day sit side by side in one grid row, so a version name that wraps to two lines ("Original manuscript (Riverbend Chapel)", the Sep 20 preaching that came from Walking on Water) stays beside Sep 20 and Jan 11 keeps its own "Original manuscript" row. Oct 18, Sep 20 and Jan 11, 2026 each show Original manuscript, Original manuscript (Riverbend Chapel) and Original manuscript. Hook: `[data-version-used]` is the version inside each occasion row (`.occasion`). Actions stays last for Editors. On a phone the cells stack with their labels. |
| `history-version-column-lakeside` | Table at Lakeside Hall, Table chosen first: each occasion is a row with its date and version. Grace Enough for Today shows Jan 11, 2026 beside Guest edition, other sermons show Original manuscript. |
| `history-version-rows` | Quick rows at Lakeside Hall: the versions used here are part of each row's second line (`Version: Guest edition`). |
| `history-version-covers` | Covers at Lakeside Hall: a `Version: ...` line under the preaching count on each card. |
| `merge-sermon-dialog` | Grace Enough for Today (draft) (`b1000000-0000-4000-8000-000000000900`), a live duplicate, opened as an Owner: the **Merge into…** action (`[data-action=merge-sermon]`) sits with Edit and Archive. Its dialog (`[data-dialog=merge-sermon]`) is open with the Merge into list (`[name=target_sermon_id]`, no archived sermon, no merged sermon, not the sermon itself), Show what will change, and Merge sermons **disabled on purpose**: a line under the buttons says "Merge sermons turns on after you choose a sermon and show what will change." (`[data-merge-gate]`). The merge always shows its dry run first, so the button is on only once the preview of the chosen sermon is shown. Focus is on the Merge into list. |
| `merge-sermon-preview` | Opened from Grace Enough for Today (draft) (`b1000000-0000-4000-8000-000000000900`): the state chooses Grace Enough for Today (`b1000000-0000-4000-8000-000000000001`) in Merge into (`select [name=target_sermon_id] label:Grace Enough for Today`) and clicks Show what will change (`[data-action=preview]`), then waits for `[data-impact]`. Dry-run preview: it will move 1 preaching (Hilltop Community Center), move 1 version, rename the version "Original manuscript" to "Original manuscript (Hilltop Community Center)" because the target has one with that name, add 1 Scripture reference (2 Corinthians 12:9), hide the merged sermon and keep its old address working. The summary comes first ("will hide Grace Enough for Today (draft)", its old address keeps working, nothing is deleted and the merge is recorded), so on a 390x844 phone those lines are on screen above the sticky Cancel and Merge sermons buttons without scrolling. The "What changes" list follows and scrolls under the buttons. Nothing is written. **Merge sermons is now enabled** and the disabled-button line is gone. |
| `merge-sermon-confirmed` | `fresh` fixture, the same steps as the preview plus a click on Merge sermons (`[data-dialog=merge-sermon] [data-action=submit]`). The state waits for the toast and for the survivor's title (`#sermon-title:text-is("Grace Enough for Today")`). The toast "Merged into “Grace Enough for Today”." shows, the address is Grace Enough for Today's (`b1000000-0000-4000-8000-000000000001`), and its history now also lists the moved Sep 27 preaching (Hilltop Community Center has two dates) and the renamed version. |
| `merge-sermon-error` | `save-error` fixture, the same steps as the preview plus a click on Merge sermons: the preview works (a dry run only reads), then the confirm is refused by the server. The plain-language message "Something went wrong on our side. Try again in a moment." shows beside the buttons (`[data-dialog=merge-sermon] .form-error`), the preview and the chosen sermon stay, and **Merge sermons stays enabled** so the user can try again; the dialog stays open and nothing is merged. The same box shows "changed while you were working" when the confirm is refused with `sermon_changed`. |
| `viewer-detail-no-merge` | A Viewer on the same sermon (Grace Enough for Today (draft)): "View-only access", no Merge into… (or any other write action). |
| `merged-address-opens-survivor` | The old address of the merged duplicate Walking on Water, opened directly as an Owner: `#/sermons/b1000000-0000-4000-8000-000000000002` (the only seeded merged address). Nothing else is clicked, so the capture is the redirect itself. The state waits for the toast and for the survivor's title, so the page shows Grace Enough for Today (`b1000000-0000-4000-8000-000000000001`) with the toast "That address belonged to a sermon that was merged. Showing “Grace Enough for Today”." visible (it stays 6 s). No error or not-found page, and the address bar now shows the survivor's address (Back does not return to the old one). The survivor already holds what moved: 5 preachings, Riverbend Chapel 3, 4 versions and the Matthew 14:22-33 chip. The Merge into… states do not show this: they open `b1000000-0000-4000-8000-000000000900`, the live "(draft)" duplicate, which is not a merged address until it is merged. |
| `viewer-merged-address-opens-survivor` | The same old address opened directly as a Viewer (`preview=viewer`): the same redirect, toast and survivor, with "View-only access" and no Merge into… or other write action. |
| `merged-address-opens-survivor-notes` | The same merged address opened on its Find in notes tab as an Owner: Grace Enough for Today opens on that tab with the same toast and the survivor's address (keeping `tab=notes` and the query). |
| `editor-detail-merge-action` | An Editor (the `editor` fixture) on Grace Enough for Today (draft): Edit, Archive and **Merge into…** are offered. No owner-only controls appear. |
| `editor-merge-sermon-preview` | An Editor's Merge into… dialog with the dry-run preview shown (the same preview as the Owner's): Merge sermons is enabled. Nothing is written. |
| `editor-merge-sermon-confirmed` | An Editor confirming the merge: the toast "Merged into “Grace Enough for Today”." shows on the survivor's address with the moved preaching and version listed. The `editor` fixture starts from the seeded data on each page load, so the merge is captured again at the next width. |
| `detail-location-link-riverbend` | From Grace Enough for Today's detail (opened with no location context), a click on the **Riverbend Chapel** name in Preaching history opens that location's history (Riverbend Chapel), showing Grace Enough for Today among its sermons with the Version used column. Proves each location name on the detail links to its own history. |
| `detail-location-link-lakeside` | From Grace Enough for Today's detail (opened with no location context), a click on the **Lakeside Hall** name in Preaching history opens that location's history (Lakeside Hall), showing Grace Enough for Today among its sermons with the Version used column. Proves each location name on the detail links to its own history. |
| `detail-location-link-hilltop` | From Grace Enough for Today's detail (opened with no location context), a click on the **Hilltop Community Center** name in Preaching history opens that location's history (Hilltop Community Center), showing Grace Enough for Today among its sermons with the Version used column. Proves each location name on the detail links to its own history. |
| `viewer-detail-location-link` | Same click-through as a Viewer (Lakeside Hall): the location names link for read-only users too, and the history has no write controls. |
| `detail-location-hover-riverbend` | Grace Enough for Today's detail with the pointer on the **Riverbend Chapel** name in Preaching history: the name is underlined, which marks it as a link. On a phone there is no hover, so the capture there shows no underline. The matching click-through state `detail-location-link-riverbend` proves where the link goes. |
| `detail-location-hover-lakeside` | Grace Enough for Today's detail with the pointer on the **Lakeside Hall** name in Preaching history: the name is underlined, which marks it as a link. On a phone there is no hover, so the capture there shows no underline. The matching click-through state `detail-location-link-lakeside` proves where the link goes. |
| `detail-location-hover-hilltop` | Grace Enough for Today's detail with the pointer on the **Hilltop Community Center** name in Preaching history: the name is underlined, which marks it as a link. On a phone there is no hover, so the capture there shows no underline. The matching click-through state `detail-location-link-hilltop` proves where the link goes. |

### Locations beyond the first page (the `many` fixture: 604 locations)

| State | What it shows |
| --- | --- |
| `many-library-last-location` | Library header counts 604 locations. Filtering for Riverbend Chapel, the 605th location in name order and past the old 500 limit, shows its card with its own counts (4 sermons, 5 preachings). |
| `many-library-count-table` | Table view filtered to "Mission Site 6": the one match is Mission Site 600, the last of the 600 empty locations. |
| `many-add-preaching-picker-501` | Add preaching with Mission Site 550 chosen in the Location list: the list offers locations past the 500th. |
| `many-add-preaching-picker-last` | Add preaching with Riverbend Chapel, the last location in the list, chosen. |
| `many-place-page-501` | The place page of Mission Site 550 (the 554th in name order, past the first page) with Edit location for the Owner, as on any place page. |
| `many-search-501-opens-detail` | Search for Mission Site 550, then its group link: the location history opens (name, city, counts, empty history), never Location not found. |

### Settings > Layout, loading and the layouts (#35)

| State | What it shows |
| --- | --- |
| `settings-layout-side-rail`, `settings-layout-top-bar`, `settings-layout-original` | Settings > Layout in each layout: only the chosen card is tinted light green, with a heavier green border and ring and a white "Selected" chip with a check and green outline. The other two cards are plain white with a grey border and no chip. In Original the chosen card is the solid green button with the plain "Selected" label. |
| `settings-layout-focus-other` | Side rail chosen, keyboard focus on the Top bar card: a green ring around the focused card, which stays plain white with a grey border and no chip. The chosen card keeps its tint, heavier border and "Selected" chip with no ring, so the two are told apart while focus is elsewhere. |
| `settings-layout-focus-selected` | Keyboard focus on the chosen card: the ring sits outside its heavier border, around the tinted fill, and the "Selected" chip stays visible inside the ring. On a phone the cards are stacked full width. |
| `settings-layout-focus-top-bar` | The same ring in the Top bar layout, on a card that is not chosen: plain white, no chip, while the chosen card keeps its tint and chip. |
| `loading-side-rail-library` | Side rail loading: the logo centred on the viewport, with the Library heading kept above it. |
| `loading-top-bar-library` | Top bar loading: heading kept, and the logo centred on the viewport. |
| `splash-library-side-rail`, `splash-library-top-bar`, `splash-library-original` | Library loading splash in each layout: the app logo centred on the viewport in a fixed box, the page heading kept above it, and no skeleton rows. The box is the same one the boot HTML shows, so the logo does not move when the app replaces the boot screen. |
| `splash-library-reduced-motion` | The Library loading splash with reduced motion (`preview_motion=reduce`): the same box, logo and heading, with the logo still (no pulse). |
| `loading-original-library` | Original loading: the logo centred on the viewport, with the Library heading kept above it. |
| `original-header-one-line` | Original header, Library: on a phone the mark, the Sermon Bank wordmark and the navigation icons share one row and the wordmark never wraps. The Original navigation icons show the same green keyboard focus ring as the other layouts (see `nav-focus-original-*`). |
| `original-scroll-reset-on-navigation` | Original layout, a long filtered table scrolled down, then Search chosen: Search opens. A full-page capture cannot show the scroll position, so the reset to the top is asserted by `tests/ui-shell.test.mjs` (moving to another page scrolls to the top once) and was measured at both widths (scrollY 1500 before, 0 after). |
| `top-bar-library-top-padding` | Top bar Library: the heading clears the bar with the same top spacing as the toolbar below it. |

### No location counts

| State | What it shows |
| --- | --- |
| `no-location-counts` | The No location card reads "2 sermons · 1 preaching" with the subtitle "Unassigned preaching history · 1 sermon not preached yet". The sermon count includes a sermon that has no preaching at all (When the Room Goes Quiet) and the sermon with one unplaced preaching (For God So Loved), so the two counts differ by the sermon never preached. |

### Locations to complete

The action list for locations with no country (`#/locations/complete`). The default preview has three of them in Riverbend Church: Mountain View Fellowship (Baguio, two sermons), Greenfield Gym (one sermon) and Seaside Retreat House (La Union, none). Each state's list order is most sermons first.

| State | What it shows |
| --- | --- |
| `locations-complete-list` | The list: each location's name (a link to its history), sermon count, a country select, an optional city box and Save. "3 locations need a country." At 390px the fields stack and every control is 44px tall. |
| `locations-complete-library-link` | The Library's **Locations to complete** link with its count badge (3). It is below the place filters, above the results. |
| `locations-complete-filled` | A country chosen and a city typed: the derived continent line reads "Continent: Asia" and the city field shows the green focus ring. |
| `locations-complete-validation` | Save pressed with no country: an inline alert "Choose a country from the list." and the country select marked invalid and focused. Nothing is sent. |
| `locations-complete-saved` | After Save the item has left the list and the summary reads "2 locations need a country." |
| `locations-complete-slow` | While the save is pending the form is busy and Save is disabled. |
| `locations-complete-save-error` | A failed save shows the server-error message inline, keeps the item and what was typed, and Save can be pressed again. |
| `locations-complete-empty` | A workspace where every location has a country (here, none at all): "Every location has a country" with a link back to the Library. |
| `locations-complete-all-done` | Every seeded country-less location saved through the form in one page load (Mountain View Fellowship, Greenfield Gym, Seaside Retreat House): the list gives way to "Every location has a country" and the summary says the same. |
| `locations-complete-library-zero` | The same, then Back to the library: the Locations to complete link is still there and its count badge is hidden (`hidden`, so not drawn). |
| `locations-complete-viewer` | A Viewer who opens the address sees "Only editors can complete locations", no list, and no Library link or badge. |
| `locations-complete-layout-c`, `locations-complete-original` | The same list in the top-bar and Original layouts. |

### People & Access invitations, Trash and sermon delete (T6)

The original 38 states were run on 2026-12-09 at 1280x800 and 390x844 (76 runs) with a throwaway Chrome DevTools-protocol driver (not Office's own parser) against the theme preview: every `wait` and `expect` selector became visible, every click matched one element, and no run scrolled sideways. They were also captured as images and read, in layouts A, C and Original and for Owner, Editor and Viewer. A `type` step names its field as `input[name=email]`, because a `type` selector cannot hold a space. The states that write use `fresh`, `editor`, `slow`, `save-error` or `invite-limit`, so none leaves a change behind. The added `delete-return-all-sermons` state was run at both sizes against the fresh preview on 2026-12-11; both returned to All Sermons with no sideways scroll and the link opened Trash.

| State | What it shows |
| --- | --- |
| `people-pending-list`, `-layout-c`, `-original` | Settings, People & Access: the Members table, then "Pending invitations", one card per invitation with its role and email-status pills, who invited, how many times it was sent, when, the expiry, Resend and Revoke (44px). |
| `people-email-statuses` | The four statuses side by side: Email sent, Email not sent (off and suppressed) and Email failed (red). Only a failure is red. |
| `people-expired-invitation` | The expired invitation: an Expired pill and "Resend to give them 7 more days." |
| `people-invite-dialog`, `people-invite-bad-email` | Invite someone: email and role, and the message on the email field for "nonsense". |
| `people-invite-copy-link`, `-layout-c`, `-original` | A new invitation with email off: the row shows "Email not sent", a notice, the read-only link and one-time code each with a Copy button, and focus is on Copy link. The toast says no email was sent. |
| `people-invite-limit`, `people-invite-save-error` | The 429 message ("limit of 20 invitations a day") and a server error, both inside the invite window with the buttons kept. |
| `people-resend-link`, `people-resend-pending`, `people-resend-limit` | Resend replaces the shown link and code and counts the send. While pending the buttons are off and the row says "Sending…". At the limit the row shows the 429 message and keeps the last link. |
| `people-revoke-confirm`, `people-revoke-done` | Revoke invitation? with Cancel focused, then the row gone and "Invitation revoked." |
| `people-editor`, `people-viewer` | An Editor or Viewer opening the address sees "People & Access is not available to your role", no list and no controls. |
| `trash-list`, `-layout-c`, `-original` | Settings, Trash: three deleted sermons, newest deletion first, with Scripture, preaching count, places, the deletion date, "by Preview Owner" and Restore (44px). |
| `trash-empty`, `trash-editor`, `trash-viewer` | The empty Trash, an Editor's Trash (the same list), and a Viewer who sees "Trash is not available to your role". |
| `trash-restore-done`, `trash-restore-error` | Restore: the toast and the row gone, or the plain error under the row with Restore usable again. |
| `delete-group-closed`, `delete-group-open` | The Edit sermon window with the collapsed "Delete this sermon" group at the bottom, then expanded with the red Delete sermon button. |
| `delete-confirm`, `-layout-c`, `-original`, `delete-confirm-owner` | The inline confirmation naming the sermon: "Keep sermon" has focus, Delete sermon is red. At 390px both buttons share a row. |
| `delete-keep`, `delete-done` | Keep sermon closes the confirmation and the window stays. Delete sermon closes the window and shows the Library. |
| `delete-return-all-sermons` | Deleting from All Sermons returns to the refreshed list and shows the persistent toast with View Trash and Dismiss. |
| `delete-pending`, `delete-error` | "Deleting…" with the buttons and Save changes off, and the plain error with everything usable again. |
| `delete-viewer` | A Viewer's sermon page: "View-only access", no Edit and so no Delete. |

# Locations beyond the first page, loading heading and polish (issue #35)

Screens changed by the places pager and the #35 polish pass. Check each in Original, A and C, on a laptop and a phone.

- **Library, Add preaching, a place page and a location opened from Search with more than 500 locations.** [Every location is listed, in name order, and the count matches the number of locations in the workspace. The Add preaching location list offers a location past the 500th. Opening a location found by Search shows its history, never Location not found.]
- **Places list when the server does not page.** [A workspace with a short list loads from one request and looks the same as before.]
- **Library while loading (A and C).** [The page heading stays at the top and the Library loading splash, the logo centred on the viewport, fills the page below it in every layout. Original keeps its heading too.]
- **Library toolbar on a phone and at a narrow desktop width.** [The search box shows its whole placeholder and the sort select shows its whole selected option. The sort select is full width on a phone.]
- **Dates in Quick rows and tables.** [Each date is on one line, at every width.]
- **Place tools on a phone.** [The three tools are stacked, each button is full width and 44px tall, and the alias box and its Add alias button share a row or stack with no sideways scroll.]
- **Settings, Layout on a phone.** [Only the chosen card looks selected. Tapping another card does not leave the first one looking selected or hovered. The card with keyboard focus has a green ring.]
- **Settings, Workspace on a phone.** [The role matrix stacks one ability per block, and each Yes or — sits left-aligned under its role label in every layout. The desktop table keeps its values centred.]
- **Keyboard focus in A and C.** [The focus ring is green on every page, including Library rows.]
- **Sermon detail, Details and Find in notes tabs.** [The same three actions in the same places, with Add preaching as the primary button on both.]
- **Layout C, any Library page.** [The heading clears the top bar, and state cards are as wide as the toolbar.]
- **Original layout.** [Moving to another page starts at the top of the page. On a phone, Sermon Bank stays on one line in the header.]

Left as they are: the Calendar switcher and Calendar day cells (the Calendar view is gone) and the full-height side rail (already done).

### Where each review finding is captured

Every state below runs at 1280x800 and 390x844. Re-checked on 2026-12-04 with the same Playwright calls as the check above: all of them ran at both widths with no sideways scroll. Recaptured on 2026-12-06 for U31 and U32 (`layout-settings-column` and `loading-original-library`) at 390x844 and 1280x800, with a headless Chromium screenshot of the theme preview; the Office state run has not repeated them.

| Area | States |
| --- | --- |
| Settings > Layout cards: chosen vs focused, green focus ring, chosen card tinted, others plain | `settings-layout-side-rail`, `settings-layout-top-bar` (only the chosen card is tinted), `settings-layout-original`, `settings-layout-focus-other`, `settings-layout-focus-selected`, `settings-layout-focus-top-bar` |
| Library loading splash: logo centred, header kept, reduced motion | `loading-side-rail-library`, `loading-top-bar-library`, `loading-original-library`, `splash-library-side-rail`, `splash-library-top-bar`, `splash-library-original`, `splash-library-reduced-motion` |
| Settings > Workspace role matrix on a phone: values left-aligned under their labels | `layout-settings-column` |
| C top padding, Original mobile header, Original scroll reset | `top-bar-library-top-padding`, `original-header-one-line`, `original-scroll-reset-on-navigation` (the page was at scrollY 1500 before Search was chosen and at 0 after, at both widths) |
| More than 500 locations: picker and search to detail | `many-add-preaching-picker-501`, `many-add-preaching-picker-last`, `many-search-501-opens-detail`, `many-library-last-location`, `many-library-count-table`, `many-place-page-501` |


# Compact location history (Gold Stamp r1, task T2)

The place page rebuilt from `docs/prototypes/compact-history/` (mission: `docs/prototypes/compact-history-implementation-mission.md`). Every state below uses the synthetic **compact-history** fixture and runs against the theme preview only; nothing connects to or writes to production.

## Fixture and scenarios

- **`?preview=compact-history`** (Owner) and **`?preview=compact-history-viewer`** (Viewer): one workspace, Riverbend Church, seeded by `scripts/compact-history-data.mjs`, which runs the prototype's own `mock-data.js`, so titles, dates, precisions, versions, counts (213 sermons and 320 preachings at Riverbend Chapel, 216 and 324 with archived) and edge cases are the reference's. Both fixtures reset on every page load, so a sort or view one capture saves never reaches the next.
- **Place ids** (the prototype's `loc=` values): riverbend `d1000000-0000-4000-8000-000000000001`, lakeside `…0002`, harborview `…0003` (empty), longname `…0004` (mirrors Lakeside Hall), none `none`. **Sermon ids**: the prototype's `s0001` is `b2000000-0000-4000-8000-000000000001` (Grace Enough for Today), `s0003` is `…0003` (The Shepherd Who Stays, 14×), and so on.
- **`?preview_history=<scenario>`** injects a same-origin script (`/__preview/history-<scenario>.js`) that drives the real page with its own controls (Include archived, the sort select or the phone sheet, search, count pills, "Show N more dates", scroll) and then sets `data-preview-history="done"` (or `"error"`) on `<html>`. Scenarios live in `scripts/compact-history-scenarios.mjs`, one per reference screen.
- **Gate URL** (Office visual capture, desktop and mobile): `http://127.0.0.1:4392/?preview=compact-history&preview_layout=a#/library/places/d1000000-0000-4000-8000-000000000001?view=rows` loads Riverbend Chapel in Quick rows, newest first (screens 17 and 01). The `?view=` in the address is the place route's view parameter (`router.js`).
- Start the preview: `node --experimental-strip-types --experimental-sqlite scripts/theme-preview.mjs --port 4392`.

## Stable selectors

`[data-view=location-history]` page root (`data-location-id`), `.ch-rows` / `.ch-row[data-sermon=<id>][data-open]` Quick rows, `.ch-row-link` row link, `[data-toggle=<id>]` count pill (Table: the "+N earlier" button), `[data-history=<id>]` opened dates, `[data-action=more-dates][data-sermon-id=<id>]` "Show N more dates", `.ch-notes-note` PDF caveat, `#history-sort` sort select, `[data-th-sort=title|date|count]` Table heading sort, `#history-sort-button` phone sort button (`.ch-sort-long`, `.ch-sort-short`, `.ch-sort-dot`), `#history-sort-sheet` sheet (`[data-action=apply-sort]`, `[data-action=clear-sort]`, `[data-action=close-sort]`), `#history-result-count` (`data-idle` when not searching), `#history-search`, `#include-archived`, `[data-view-option=covers|rows|table]`.

## States

ch-01-phone-quick-rows = navigate /?preview=compact-history&preview_layout=a&preview_history=01-phone-quick-rows#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .ch-rows;
ch-02-phone-quick-rows-scrolled = navigate /?preview=compact-history&preview_layout=a&preview_history=02-phone-quick-rows-scrolled#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect .ch-rows;
ch-03-phone-history-open = navigate /?preview=compact-history&preview_layout=a&preview_history=03-phone-history-open#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-history="b2000000-0000-4000-8000-000000000001"];
ch-04-phone-history-all-14-dates = navigate /?preview=compact-history&preview_layout=a&preview_history=04-phone-history-all-14-dates#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-history="b2000000-0000-4000-8000-000000000003"];
ch-05-phone-sort-sheet = navigate /?preview=compact-history&preview_layout=a&preview_history=05-phone-sort-sheet#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect dialog[open]#history-sort-sheet;
ch-06-phone-search = navigate /?preview=compact-history&preview_layout=a&preview_history=06-phone-search#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect #history-result-count:not([data-idle]);
ch-07-phone-no-matches = navigate /?preview=compact-history&preview_layout=a&preview_history=07-phone-no-matches#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .state;
ch-08-phone-empty-location = navigate /?preview=compact-history&preview_layout=a&preview_history=08-phone-empty-location#/library/places/d1000000-0000-4000-8000-000000000003?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .state;
ch-09-phone-viewer-long-name = navigate /?preview=compact-history-viewer&preview_layout=a&preview_history=09-phone-viewer-long-name#/library/places/d1000000-0000-4000-8000-000000000004?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .ch-rows;
ch-10-phone-no-location-title-az = navigate /?preview=compact-history&preview_layout=a&preview_history=10-phone-no-location-title-az#/library/places/none?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .ch-rows;
ch-11-phone-archived-oldest-end = navigate /?preview=compact-history&preview_layout=a&preview_history=11-phone-archived-oldest-end#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect .ch-rows;
ch-12-phone-table = navigate /?preview=compact-history&preview_layout=a&preview_history=12-phone-table#/library/places/d1000000-0000-4000-8000-000000000001?view=table ;; wait html[data-preview-history="done"] -> expect .history-table .ch-earlier[aria-expanded="true"];
ch-13-phone-covers = navigate /?preview=compact-history&preview_layout=a&preview_history=13-phone-covers#/library/places/d1000000-0000-4000-8000-000000000001?view=covers ;; wait html[data-preview-history="done"] -> expect .ch-cards [data-history="b2000000-0000-4000-8000-000000000001"];
ch-14-phone-320-least-preached = navigate /?preview=compact-history&preview_layout=a&preview_history=14-phone-320-least-preached#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect #history-sort-button .ch-sort-dot:not([hidden]);
ch-15-phone-landscape = navigate /?preview=compact-history&preview_layout=a&preview_history=15-phone-landscape#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .ch-rows;
ch-16-tablet-quick-rows = navigate /?preview=compact-history&preview_layout=a&preview_history=16-tablet-quick-rows#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-history="b2000000-0000-4000-8000-000000000001"];
ch-17-desktop-quick-rows = navigate /?preview=compact-history&preview_layout=a&preview_history=17-desktop-quick-rows#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .ch-rows;
ch-18-desktop-most-preached-open = navigate /?preview=compact-history&preview_layout=a&preview_history=18-desktop-most-preached-open#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-history="b2000000-0000-4000-8000-000000000003"] [data-action=more-dates];
ch-19-desktop-table-title-az = navigate /?preview=compact-history&preview_layout=a&preview_history=19-desktop-table-title-az#/library/places/d1000000-0000-4000-8000-000000000001?view=table ;; wait html[data-preview-history="done"] -> expect .history-table th[aria-sort="ascending"] [data-th-sort=title];
ch-20-desktop-covers = navigate /?preview=compact-history&preview_layout=a&preview_history=20-desktop-covers#/library/places/d1000000-0000-4000-8000-000000000001?view=covers ;; wait html[data-preview-history="done"] -> expect .ch-cards [data-history="b2000000-0000-4000-8000-000000000001"];
ch-21-desktop-top-bar = navigate /?preview=compact-history&preview_layout=c&preview_history=21-desktop-top-bar#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .ch-rows;
ch-22-phone-original = navigate /?preview=compact-history&preview_layout=original&preview_history=22-phone-original#/library/places/d1000000-0000-4000-8000-000000000001?view=rows ;; wait html[data-preview-history="done"] -> expect [data-view=location-history] .ch-rows

## What each state shows

| State | Reference | Viewport | Layout | Role | View | Sort and filter | Expansion and scroll | Expected |
|---|---|---|---|---|---|---|---|---|
| `ch-01-phone-quick-rows` | `01-phone-390-quick-rows.png` | 390 x 844 | a | Owner | rows | Date: newest first | – | Riverbend Chapel, 213 sermons newest first; the list starts at y = 372 with 6 full rows; one-line rows 59 px, two-line 73 to 75 px; the idle count is visually hidden |
| `ch-02-phone-quick-rows-scrolled` | `02-phone-390-quick-rows-scrolled.png` | 390 x 844 | a | Owner | rows | Date: newest first | scrolled | "Enough for Today" at the top edge; 11 to 12 rows on screen |
| `ch-03-phone-history-open` | `03-phone-390-history-open.png` | 390 x 844 | a | Owner | rows | Date: newest first | open s0001, s0003 | Grace Enough for Today and The Shepherd Who Stays open: tinted rows, chevrons up, dates newest first with versions; Grace ends with the PDF caveat; Shepherd shows 6 dates |
| `ch-04-phone-history-all-14-dates` | `04-phone-390-history-open-all-14-dates.png` | 390 x 844 | a | Owner | rows | Date: newest first | open s0003; all dates s0003; scrolled | The Shepherd Who Stays shows all 14 dates (Show 8 more dates pressed); two occasions have a blank version; the PDF caveat ends the list |
| `ch-05-phone-sort-sheet` | `05-phone-390-sort-sheet.png` | 390 x 844 | a | Owner | rows | Times preached: most first, archived on | sheet open | "Sort and filter" sheet open: Sort by "Times preached: most first", Include archived on, Clear all, "Show 216 sermons"; the button behind reads "Most preached" with the dot |
| `ch-06-phone-search` | `06-phone-390-search.png` | 390 x 844 | a | Owner | rows | Date: newest first, search "grace" | – | Search "grace": "11 of 213 sermons" under the heading; same-title sermons both listed |
| `ch-07-phone-no-matches` | `07-phone-390-no-matches.png` | 390 x 844 | a | Owner | rows | Date: newest first, search "zzzz" | – | "No matching sermons" with Clear search; count "0 of 213 sermons" |
| `ch-08-phone-empty-location` | `08-phone-390-empty-location.png` | 390 x 844 | a | Owner | rows | Date: newest first | – | Harborview Hall: "No sermons preached here yet" with Add preaching; totals show 0 and 0 and no Last preached |
| `ch-09-phone-viewer-long-name` | `09-phone-390-viewer-long-location-name.png` | 390 x 844 | a | Viewer | rows | Date: newest first | – | Viewer: the long name wraps, "View-only access" sits on its own line, no Edit or Add buttons; three 1× rows |
| `ch-10-phone-no-location-title-az` | `10-phone-390-no-location-title-az.png` | 390 x 844 | a | Owner | rows | Title: A–Z | – | No location, Title A–Z: never-preached sermons read "No preaching date yet" with no pill; only Add preaching in the header (shipped subtitle wording differs from the prototype fixture) |
| `ch-11-phone-archived-oldest-end` | `11-phone-390-archived-and-dates-oldest-end.png` | 390 x 844 | a | Owner | rows | Date: oldest first, archived on | scrolled to the end | Include archived on, oldest first, scrolled to the end: the Archived pill on archived rows, "When the Room Goes Quiet" (Date unknown) last |
| `ch-12-phone-table` | `12-phone-390-table.png` | 390 x 844 | a | Owner | table | Date: newest first | open s0001 | Stacked phone table: Grace Enough for Today shows its latest date, "Hide earlier" and the two earlier dates in the cell |
| `ch-13-phone-covers` | `13-phone-390-covers.png` | 390 x 844 | a | Owner | covers | Date: newest first | open s0001 | Covers, two per row: the first card shows "3× here" open with its dates under the pill |
| `ch-14-phone-320-least-preached` | `14-phone-320-least-preached.png` | 320 x 640 | a | Owner | rows | Times preached: least first, archived on | – | 320 px, least preached first with archived on: the sort button reads "Least" with the dot; totals wrap to two lines; no sideways scroll |
| `ch-15-phone-landscape` | `15-phone-landscape-844.png` | 844 x 390 | a | Owner | rows | Date: newest first | – | 844 x 390: one-line header and totals (the 520 px-tall rule), desktop toolbar on one row, "3× here" pills |
| `ch-16-tablet-quick-rows` | `16-tablet-768-quick-rows.png` | 768 x 1024 | a | Owner | rows | Date: newest first | open s0001 | 768 px: toolbar on one row with the search flexing; date and PDF notes columns; Grace open |
| `ch-17-desktop-quick-rows` | `17-desktop-1440-quick-rows.png` | 1440 x 900 | a | Owner | rows | Date: newest first | – | 1440 px: hero and totals as shipped, count "213 sermons" beside the heading, search, sort select, Include archived and view switch on one row, aligned date column |
| `ch-18-desktop-most-preached-open` | `18-desktop-1440-most-preached-history-open.png` | 1440 x 900 | a | Owner | rows | Times preached: most first | open s0003 | Most preached first; The Shepherd Who Stays open with 6 dates and "Show 8 more dates" |
| `ch-19-desktop-table-title-az` | `19-desktop-1440-table-title-az.png` | 1440 x 900 | a | Owner | table | Title: A–Z | – | Table, Title A–Z: Sermon heading active (chevron up), "Latest date and version" with "+1 earlier", blank empty cells, Edit buttons |
| `ch-20-desktop-covers` | `20-desktop-1440-covers.png` | 1440 x 900 | a | Owner | covers | Date: newest first | open s0001 | Covers: title, Scripture, Last preached, Sermon PDF notes, "N× here" pill, dates opened in the first card, Edit last |
| `ch-21-desktop-top-bar` | `21-desktop-1440-top-bar-layout.png` | 1440 x 900 | c | Owner | rows | Date: newest first | – | Top bar layout (C) with the same page |
| `ch-22-phone-original` | `22-phone-390-original-theme.png` | 390 x 844 | original | Owner | rows | Date: newest first | – | Original layout on a phone: back link to Library, the same compact header and rows |

## How these were verified

On 2026-12-13, at commit noted in the PR, with Chromium (Playwright build 1243) driven by throwaway scripts under `.scratch/T2/pw` (not Office's parser) against the preview on port 4392:

- All 22 states reached `data-preview-history="done"` with no page error, and none scrolled sideways (320 px included).
- Layout: the same states were opened in the live prototype (`python3 -m http.server … docs/prototypes/compact-history`, same URL parameters, `chrome=0`) in the same browser, and the boxes of the hero, page title, totals, heading row, toolbar, search, rows, pills, opened dates, titles, dates, notes chips, Table headings, "+N earlier", cards, sheet and empty state were compared. In the 19 unscrolled states every box is within 1 px. The one difference: state 10, where the shipped No-location subtitle ("Unassigned preaching history · 2 sermons not preached yet") is longer than the prototype's and wraps, moving the page down 14 px. The shipped wording is kept (mission section 1).
- Measured: list top y = 372 and row heights 59 / 73 to 75 px at 390 x 844 (A3); phone pills, sort button, hero icon buttons, view switch and "Show N more dates" are 44 px or more to touch; Tab moves from a row link to its pill, which shows the 3 px ring.
- Known differences from the reference PNGs that are not the design: the mini cover colours (derived from the sermon id, which is a uuid here and `s0001` in the prototype); the nav rail, which now has the All Sermons icon shipped after the stamp base (`a7d3fb7`); and a few pixels of select width in the PNGs, which were rendered by another Chromium build (the live prototype and the build measure the same 224 px).
- Not verified here (mission V3): Safari and iOS rendering of the select and the sheet, a screen reader pass, real data with long histories.

## Design passes before the captures (2026-12-13)

DESIGN.md was read first; the stamped prototype satisfies prototype-first. Both passes ran on the build before the evidence screenshots were taken.

**1. ui-ux-pro-max self-critique**, against the skill's numbered rule IDs (`references/quick-reference.md`), measured in Chromium at 320, 390 and 1440 px:

| ID | Rule | Result |
|---|---|---|
| U1 | `color-contrast` | Pass. Only shipped tokens are used. The pairs measured for the stamp hold: detail text 6.33:1, pill 6.81:1, title 12.32:1, Archived 6.17:1. |
| U2 | `focus-states`, `keyboard-nav` | Pass. Tab goes from a row link to its pill. The pill shows a 3 px ring, and the row link has an inset ring. |
| U3 | `aria-labels`, `icon-context` | Pass. The phone Edit location and Add preaching icon buttons keep their names and tooltips. Icons are aria-hidden. The sort button's name holds its visible text. |
| U4 | `voiceover-sr` (label in name, WCAG 2.5.3) | Conflict, not changed. Mission B2 fixes the pill's name as "Preached 3 times here. Show dates and versions for <title>", and that name does not contain the visible "3×". This goes back to the designer (mission section 6). |
| U5 | `heading-hierarchy` | Pass. H1 is the place and H2 is Preaching history. The sheet title is an H2 inside the dialog. |
| U6 | `reduced-motion` | Pass. The only transitions are the pill and chevron, and they run only under `prefers-reduced-motion: no-preference`. |
| U7 | `escape-routes` | Pass. Escape and the close button close the sheet, and focus returns to the sort button. |
| U8 | `touch-target-size`, `web-target-size` | Pass. On phones the pill touch area is 62 px or more wide and at least the row height. The sort button, hero buttons, view switch, search and "Show N more dates" are all 44 px. On desktop "Show N more dates" is 36 px, which is above 24 px. |
| U9 | `touch-spacing` | Accepted as stamped. The pill's touch area starts where the row link ends, with no gap. Both are 44 px or more, and the layout is the approved design. |
| U10 | `horizontal-scroll`, `orientation-support` | Pass. Nothing scrolls sideways at 320 px, and 844 x 390 keeps the one-line header. |
| U11 | `readable-font-size` (16 px inputs on mobile) | Conflict, not changed. The stamped design sets the phone search box to 14 px, so iOS Safari may zoom when the box is focused. Needs the designer, and the mission's V3 Safari check covers it. |
| U12 | `virtualize-lists` | Accepted. The design sorts and draws the whole filtered list (C1). 213 rows draw without visible delay. |
| U13 | `number-tabular`, `truncation-strategy` | Pass. Dates use tabular figures. Titles wrap and are never truncated. |
| U14 | `contextual-live-badge-updates` | Pass. The page announces "Showing N sermons", "Sorted by …" and "N dates shown for <title>" through the page's status region, and focus stays where it is. |
| U15 | `color-not-only` | Pass. The tinted pill also carries its number. The archived dot has screen-reader text. |

**2. impeccable finish-reviewer pass**, by an independent reviewer session against DESIGN.md, the mission and all 22 reference/implementation pairs (pixel diff). It confirmed the stamp hash, clean diffs and passing tests, and kept the compact rows, the pill's stable label with `aria-expanded`, the whole-list sort and the separate `historySort` key. Findings:

- F1, screen 02 recapture: resolved. The scroll step matched the whole row link instead of the title. Fixed in `scripts/compact-history-scenarios.mjs` and recaptured. The capture now opens at "Enough for Today" and shows 13 rows down to "Songs in the Next Step", the same as the reference.
- F2, docs not committed: resolved. DESIGN.md rules 36 to 40 and docs/ui.md are committed with the code.
- F3, conflict that needs the designer (mission D4 against G): see screen 10 above. The shipped No-location subtitle wraps the one-line header at 390 px. The shipped wording is kept, and the question goes back through rico-mode.
- Not defects: the nav rail icons (navigation is out of scope, DESIGN.md rule 10), and focus returning to the sort button after the sheet closes (C7). The capture scripts now blur that focus so the captures compare like for like.

## Checks for the composed build

`pnpm run check` (= `pnpm run types && pnpm run typecheck && pnpm test`) is the complete check. `package.json` has no lint or build script, so neither was run.
