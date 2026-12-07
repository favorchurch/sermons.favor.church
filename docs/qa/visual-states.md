# Visual states: location-first UI

Every state the visual review needs for the location-first UI, in Office state-step syntax. Each state loads its own URL, so no state depends on the one before it. The last step of a state is its `-> expect` selector, which must be visible (or focused, for `:focus`) before the capture.

`name = navigate <path-or-hash> ;; click <selector> ;; type <selector> <text> ;; select <selector> label:<option text> ;; wait <selector> -> expect <selector>`. Steps inside one state are separated by ` ;; ` and states by `; ` (a single `;` between steps would split the state in two). `wait` takes a selector, not a number of milliseconds: it waits for that element to become visible. Office pauses 400 ms after every step and checks `expect` right after the last one, so a state that depends on an asynchronous result needs a `wait <selector>` step before the `expect`.

## How these were verified

212 states, run against the theme preview at 1280x800 and 390x844:

```sh
node --experimental-strip-types --experimental-sqlite scripts/theme-preview.mjs --port <free port>
```

The Library states that use the sort, Include archived or place controls (`library-sort-*`, `library-filters-*`, `library-include-archived`) were changed for the Filters sheet and re-run alone at 390x844 and 1280x800 with the same Playwright calls (a throwaway driver, not Office's own parser): every one passed at both widths, with no sideways scroll. They use `&preview=fresh` where they relied on clicking Covers first (a click is blocked by the open sheet), `&preview_filters=` (see Conventions) and, for `library-filters-no-match`, the filter in the address. The thirteen `locations-complete-*` states (Locations to complete) were each run at 390x844 and 1280x800 with the same kind of throwaway Playwright-style driver: every step and `expect` selector matched, and none scrolled sideways. The fourteen `library-search-*` states (Locations/Everything toggle, the Locations-mode no-match action, and the grouped, location-only, sermon-only, no-match, archived-off and include-archived results in Everything mode) were each run at 1440x900 and 390x844 with a throwaway Chrome driver (not Office's own parser) against the theme preview: the seven Everything-mode states ended on their expected element at both widths with no sideways scroll. The Library box lists locations only, so none of them expects sermon results from it: the states that reach them either click `[data-search-mode=everything]` after typing, or start on the search route (`#/search?q=<q>&scope=everything`), and wait for `[data-search-location]` (or `[data-state=no-match]`) before the capture. The Search page in this base has no `[data-search-group]` or `data-search-phase` marker, so those are the waits used. `tests/library-search.test.mjs` covers the behavior. Every `click`, `type` and `select` selector matched exactly one element, every `wait` and `expect` selector became visible, and no state made the page scroll sideways, at those widths. Each state waits for its first control (or, with no control, its expected element) before acting, so a slow first render on a loaded machine does not fail it; all 310 captures passed at a load average above 400. The check parses the states with Office's own `office.visual.states` and runs each step with the same Playwright calls Office uses. The rail toggle is not offered on a phone, so its click behavior (expand, collapse, persistence across reload) is covered by the unit test in tests/ui-shell.test.mjs and not by a captured state.

The Locations to complete link (an editor-only link added by a later task) folds under the page title at 640px and narrower, so the first location card still starts at 199px of a 390x844 screen with the link present (checked on the stacked tree, default fixture). The two `library-filters-*-mobile` states above were run at 390x844 with a throwaway Chrome driver (not Office's own parser): both pass, the badge reads `2`, and after Clear search the query is empty with both cards back.

## Conventions

- **Fixtures and layouts** come from the query string, so each `navigate` carries `?preview=<fixture>&preview_layout=<a|c|original>`. Fixtures: `default`, `empty` (locations, no sermons), `blank` (no locations and no sermons), `error`, `loading`, `denied` (workspace access refused), `no-workspace`, `viewer` (the preview user is a Viewer), `slow` (every write waits 3.5 s, so the pending state can be captured), `fresh` (writes at once on data that starts over on every page load, for completed saves that take several writes) and `save-error` (every API write except saving the layout choice fails with a server error before it reaches the database) and `many` (Riverbend Church has 604 locations: 600 empty ones named Mission Site 001 to Mission Site 600 sit between Lakeside Hall and Riverbend Chapel in name order, so Riverbend Chapel is the 605th and Mission Site 550 the 554th, both past the old 500-location limit; `GET /places` answers in pages of up to 500 with a top-level `next_cursor`). `viewer`, `blank`, `slow`, `fresh`, `save-error` and `many` use their own database, so writes there never change the other fixtures; `slow` and `fresh` start from the seeded data on each page load, so a save captured on desktop can be captured again on a phone. View choices (Library and history views) are saved to the account, so a state that needs one view clicks it first or uses `fresh`.
- **Session:** the preview owner's session never expires (`PREVIEW_SESSION_EXPIRES_AT`, 9999-12-31), so a capture of every state at two widths, which can run for over an hour, never lands on the sign-in screen part-way through.
- **`&state=<name>`** is ignored by the app. It makes the address unique, so the browser loads a fresh document and a dialog left open by an earlier state cannot carry over. Keep it.
- **`&preview_rail=<collapsed|expanded>`** sets the stored side rail choice before the app starts, so a navigation state does not depend on the state before it.
- **`&preview_focus=<target>`** puts keyboard-style focus on one control (see below). Unknown targets are refused.
- **`&preview_filters=<open|archived>`** works the Library's Filters sheet once the page has rendered. On a phone the sort, Include archived and place controls sit in that sheet, behind a button the steps cannot count on at every width, so a state that needs them carries this flag: `open` opens the sheet (the controls are then visible at 390px, and already on the page at 1280px), `archived` turns Include archived on and closes the sheet again. Both finish by setting `data-preview-filters="done"` on `<html>`: a state that types afterwards starts with `wait html[data-preview-filters=done]`, because a modal sheet leaves its inputs behind it unable to take typing. A place filter needs no sheet when it is set from the address (`#/library?continent=oceania`). Unknown values are refused.
- **`&preview_file=<kind>`** chooses a synthetic file for the next thumbnail or PDF notes field that opens in a dialog and fires its change event, so the app's own checks run (a thumbnail is checked and previewed at once, PDF notes are checked on Save). It fills the first matching field of the page load only: `thumb-bad-type` (a GIF), `thumb-too-large` (a PNG over 2 MB), `thumb-valid` (a 16x16 PNG), `pdf-bad-type` (a Word file), `pdf-too-large` (a PDF over 10 MB) and `pdf-valid` (a one-page PDF). Unknown kinds are refused.
- **`navigate`** takes a path with query and hash (`/?preview=...#/library`). A bare hash (`#/library`) works only when the fixture and layout are already right.
- **`select`** picks a `<select>` option by its visible label: `select #location-sort label:Location A–Z` (also `[name=date_precision]` and `[name=target_place_id]`). `type` fills only a text or date input (dates as `YYYY-MM-DD`) and fails on a `<select>`.
- **Not expressible in these steps:** pressing a key and using a file picker. Files come from `&preview_file=<kind>` (above). Keyboard focus comes from `&preview_focus=<nav-library|nav-search|nav-locations|nav-settings|rail-toggle|library-location|history-row|layout-card|layout-card-selected>`, which focuses that control by script once the app has rendered and keeps it focused for 3 s after it first appears; with no click before it, that focus matches `:focus-visible` exactly as Tab would. A dialog closed by a click returns focus to its opener with a `data-focus-return` ring, so the focus-return states show the same ring a keyboard close does.
- **Seeded data** (`scripts/theme-preview-data.mjs`): Riverbend Chapel has Grace Enough for Today preached twice (Oct 18 and Jan 11, 2026), the same sermon also at Lakeside Hall, Harborview Hall is empty, one event has no place and one sermon has no event. Three locations have no country, so the Locations to complete list has items: Mountain View Fellowship (Baguio, hosts Walking on Water and Mercy at the Well), Greenfield Gym (hosts Seeds and Soil) and Seaside Retreat House (La Union, no preaching). In the Library place filters they are Unknown. Grace Enough for Today also has stored PDF notes, so its history rows show the PDF notes indicator. The archived sermon The Old Well, Retired was preached once at Riverbend Chapel (Nov 23, 2025). It is left out of every count and list until the Include archived switch is on.
- **Hooks:** `data-view` on each page root (`locations`, `location-history`, `locations-manage`, `locations-complete`, `search`, `sermon-detail`, `settings`), `.dialog-footer` around each dialog's form message and buttons, `data-location-card`, `data-view-option` (an icon-only button with an `aria-label`), `data-action` (also `open-filters` on the phone Filters button, and `close-filters`, `apply-filters` and `clear-all-filters` inside its sheet), `data-dialog="library-filters"` on the Filters sheet, `data-dialog` on each dialog (`add-preaching`, `edit-preaching`, `edit-sermon`, `new-sermon`, `new-location`, `edit-location`, `merge-location`, `archive-sermon`, `confirm`), `data-impact` on the merge preview, `data-empty-action` on the blank-workspace actions, `data-state="no-match"` on the search no-match message, `data-action="locations-to-complete"` and `data-complete-count` on the Library link and its badge, `data-complete-item` (the location id), `data-complete-country`, `data-complete-city`, `data-complete-continent` and `data-complete-error` on the Locations to complete list, `data-include-archived` on the Include archived switch (`#include-archived` on Library and history, `#search-archived` on search), `data-action="toggle-rail"` on the rail toggle and `html[data-rail]` for the rail choice.

## States

```text
# Library: the location directory
library-covers = navigate /?preview=default&preview_layout=a&state=library-covers#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] -> expect .library-covers
library-quick-rows = navigate /?preview=default&preview_layout=a&state=library-quick-rows#/library ;; wait [data-view-option=rows] ;; click [data-view-option=rows] -> expect .library-rows
library-table = navigate /?preview=default&preview_layout=a&state=library-table#/library ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .library-table
library-sort-name = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-sort-name#/library ;; wait #location-sort ;; select #location-sort label:Location A–Z -> expect [data-location-card]
library-sort-count = navigate /?preview=fresh&preview_layout=a&preview_filters=open&state=library-sort-count#/library ;; wait #location-sort ;; select #location-sort label:Most preachings -> expect [data-location-card]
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
history-table-repeated = navigate /?preview=default&preview_layout=a&state=history-table-repeated#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table
history-pdf-notes = navigate /?preview=default&preview_layout=a&state=history-pdf-notes#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table .notes-badge
history-covers = navigate /?preview=default&preview_layout=a&state=history-covers#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] -> expect .history-covers
history-quick-rows = navigate /?preview=default&preview_layout=a&state=history-quick-rows#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=rows] ;; click [data-view-option=rows] -> expect .history-rows
history-sermon-at-two-locations = navigate /?preview=default&preview_layout=a&state=history-sermon-at-two-locations#/locations/d1000000-0000-4000-8000-000000000002 ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect .history-table
history-no-location = navigate /?preview=default&preview_layout=a&state=history-no-location#/locations/none ;; wait [data-view-option=table] ;; click [data-view-option=table] -> expect [data-view=location-history]
history-empty-location = navigate /?preview=default&preview_layout=a&state=history-empty-location#/locations/d1000000-0000-4000-8000-000000000006 ;; wait .state-empty -> expect .state-empty
history-include-archived = navigate /?preview=default&preview_layout=a&state=history-include-archived#/locations/d1000000-0000-4000-8000-000000000001 ;; wait #include-archived ;; click #include-archived -> expect [data-view=location-history] .pill-warn

# Sermon detail
detail-from-history = navigate /?preview=default&preview_layout=a&state=detail-from-history#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
detail-notes-tab = navigate /?preview=default&preview_layout=a&state=detail-notes-tab#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001&tab=notes ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
detail-event-less = navigate /?preview=default&preview_layout=a&state=detail-event-less#/sermons/b1000000-0000-4000-8000-000000000010?loc=none ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
detail-edit-sermon = navigate /?preview=default&preview_layout=a&state=detail-edit-sermon#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] -> expect [data-dialog=edit-sermon]
detail-edit-occasion = navigate /?preview=default&preview_layout=a&state=detail-edit-occasion#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] ;; click [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] -> expect [data-dialog=edit-preaching]
detail-archive-confirm = navigate /?preview=default&preview_layout=a&state=detail-archive-confirm#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=archive] ;; click [data-action=archive] -> expect [data-dialog=archive-sermon]
edit-sermon-from-history = navigate /?preview=default&preview_layout=a&state=edit-sermon-from-history#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] -> expect [data-dialog=edit-sermon]
edit-sermon-from-history-closed = navigate /?preview=default&preview_layout=a&state=edit-sermon-from-history-closed#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=cancel] -> expect #edit-sermon-b1000000-0000-4000-8000-000000000001[data-focus-return]:focus
edit-sermon-from-history-covers = navigate /?preview=default&preview_layout=a&state=edit-sermon-from-history-covers#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] -> expect [data-dialog=edit-sermon]

# Add preaching
add-preaching-from-library = navigate /?preview=default&preview_layout=a&state=add-preaching-from-library#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] -> expect [data-dialog=add-preaching]
add-preaching-from-history = navigate /?preview=default&preview_layout=a&state=add-preaching-from-history#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] -> expect [data-dialog=add-preaching]
add-preaching-from-detail = navigate /?preview=default&preview_layout=a&state=add-preaching-from-detail#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] -> expect [data-dialog=add-preaching]
add-preaching-new-sermon-month = navigate /?preview=default&preview_layout=a&state=add-preaching-new-sermon-month#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; type [name=title] Capture sermon ;; select [name=date_precision] label:Month only -> expect [name=preached_on_month]
add-preaching-validation = navigate /?preview=default&preview_layout=a&state=add-preaching-validation#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; click [data-action=submit] -> expect [data-dialog=add-preaching] .field-error:not([hidden])
add-preaching-duplicate = navigate /?preview=default&preview_layout=a&state=add-preaching-duplicate#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-10-18 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .form-error:not([hidden]) -> expect [data-dialog=add-preaching] .form-error:not([hidden])
add-preaching-pending = navigate /?preview=slow&preview_layout=a&state=add-preaching-pending#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait [data-form-status]:not(:empty) -> expect [data-action=submit][disabled]
add-preaching-cancel-focus-return = navigate /?preview=default&preview_layout=a&state=add-preaching-cancel-focus-return#/library ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; click [data-action=cancel] -> expect [data-action=add-preaching][data-focus-return]:focus

# Locations management
locations-manage = navigate /?preview=default&preview_layout=a&state=locations-manage#/locations ;; wait [data-view=locations-manage] -> expect [data-view=locations-manage]
locations-manage-no-match = navigate /?preview=default&preview_layout=a&state=locations-manage-no-match#/locations ;; wait #manage-location-search ;; type #manage-location-search zzzz -> expect .state-empty
location-new = navigate /?preview=default&preview_layout=a&state=location-new#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] -> expect [data-dialog=new-location]
location-new-validation = navigate /?preview=default&preview_layout=a&state=location-new-validation#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; click [data-action=submit] -> expect [data-dialog=new-location] .field-error:not([hidden])
location-new-cover-pick = navigate /?preview=default&preview_layout=a&state=location-new-cover-pick#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; click [data-cover-swatch="3"] -> expect [data-cover-swatch="3"][aria-pressed=true]
location-edit = navigate /?preview=default&preview_layout=a&state=location-edit#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] -> expect [data-dialog=edit-location]
location-edit-thumbnail = navigate /?preview=default&preview_layout=a&state=location-edit-thumbnail#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] -> expect [data-action=remove-thumbnail]:not([hidden])
location-merge-preview = navigate /?preview=default&preview_layout=a&state=location-merge-preview#/locations ;; wait [data-action=merge-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; click [data-action=merge-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; select [name=target_place_id] label:Riverbend Chapel ;; click [data-action=preview] ;; wait [data-impact] -> expect [data-impact]
location-new-pending-and-saved = navigate /?preview=slow&preview_layout=a&state=location-new-pending-and-saved#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; type [name=display_name] Capture Hall ;; click [data-action=submit] ;; wait [data-form-status]:not(:empty) -> expect [data-action=submit][disabled]
location-saved = navigate /?preview=slow&preview_layout=a&state=location-saved#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; type [name=display_name] Saved Hall ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)

# Viewer (read-only)
viewer-library = navigate /?preview=viewer&preview_layout=a&state=viewer-library#/library ;; wait [data-view=locations] -> expect [data-view=locations]
viewer-history = navigate /?preview=viewer&preview_layout=a&state=viewer-history#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view=location-history] -> expect [data-view=location-history]
viewer-detail = navigate /?preview=viewer&preview_layout=a&state=viewer-detail#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-view=sermon-detail] -> expect [data-view=sermon-detail]
viewer-locations = navigate /?preview=viewer&preview_layout=a&state=viewer-locations#/locations ;; wait [data-view=locations-manage] -> expect [data-view=locations-manage]

# Search
search-grouped = navigate /?preview=default&preview_layout=a&state=search-grouped#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-search-location]
search-no-match = navigate /?preview=default&preview_layout=a&state=search-no-match#/search?q=zzzzqqq&scope=everything ;; wait [data-state=no-match] -> expect [data-state=no-match]
search-typed = navigate /?preview=default&preview_layout=a&state=search-typed#/search ;; wait #search-q ;; type #search-q grace ;; click button[type=submit] ;; wait [data-search-location] -> expect [data-search-location]
search-include-archived = navigate /?preview=default&preview_layout=a&state=search-include-archived#/search?q=Old%20Well&scope=everything ;; wait #search-archived ;; click #search-archived ;; wait [data-search-location] -> expect [data-search-location]
search-passage-metadata = navigate /?preview=default&preview_layout=a&state=search-passage-metadata#/search?q=John%204&scope=everything ;; wait [data-result-kind=metadata] -> expect [data-result-kind=metadata]
search-to-detail = navigate /?preview=default&preview_layout=a&state=search-to-detail#/search?q=grace&scope=everything ;; wait [data-search-location] ;; click [data-search-location="d1000000-0000-4000-8000-000000000001"] [data-result-kind=metadata] .result-title ;; wait [data-view=sermon-detail] -> expect .breadcrumb a[href^="#/search"]
search-detail-return = navigate /?preview=default&preview_layout=a&state=search-detail-return#/search?q=grace&scope=everything ;; wait [data-search-location] ;; click [data-search-location="d1000000-0000-4000-8000-000000000001"] [data-result-kind=metadata] .result-title ;; wait [data-view=sermon-detail] ;; click .breadcrumb a[href^="#/search"] ;; wait [data-search-location] -> expect #search-q[value=grace]

# Navigation and layouts
nav-side-rail = navigate /?preview=default&preview_layout=a&state=nav-side-rail#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
nav-top-bar = navigate /?preview=default&preview_layout=c&state=nav-top-bar#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
nav-original = navigate /?preview=default&preview_layout=original&state=nav-original#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
nav-locations-selected = navigate /?preview=default&preview_layout=a&state=nav-locations-selected#/locations ;; wait [data-nav=locations] ;; click [data-nav=locations] -> expect [data-nav=locations][aria-current=page]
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
top-bar-no-expand = navigate /?preview=default&preview_layout=c&state=top-bar-no-expand#/library ;; wait [data-nav=library][aria-current=page] -> expect [data-nav=library][aria-current=page]
top-bar-search = navigate /?preview=default&preview_layout=c&state=top-bar-search#/search ;; wait [data-nav=search][aria-current=page] -> expect [data-nav=search][aria-current=page]

# Layout polish: one centred column, phone dialog footer, search count, thumbnails, full-height rail
layout-search-column = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=layout-search-column#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-view=search] .result-count
layout-search-column-top-bar = navigate /?preview=default&preview_layout=c&state=layout-search-column-top-bar#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-view=search] .result-count
layout-settings-column = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=layout-settings-column#/settings ;; wait [data-view=settings] -> expect [data-view=settings]
layout-rail-long-page = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=layout-rail-long-page#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect .theme-rail
layout-dialog-footer-duplicate = navigate /?preview=default&preview_layout=a&state=layout-dialog-footer-duplicate#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-10-18 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .dialog-footer .form-error:not([hidden]) -> expect [data-dialog=add-preaching] .dialog-footer [data-action=submit]
layout-dialog-footer-validation = navigate /?preview=default&preview_layout=a&state=layout-dialog-footer-validation#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; click [data-action=submit] -> expect [data-dialog=new-location] .dialog-footer [data-action=submit]
layout-quick-row-thumbnail = navigate /?preview=default&preview_layout=a&state=layout-quick-row-thumbnail#/library ;; wait [data-view-option=rows] ;; click [data-view-option=rows] -> expect .location-quick-row .location-mini.has-photo .location-cover-scrim

# Add preaching: completed saves, PDF checks and save errors
add-preaching-saved-history = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-history#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; type [name=title] Capture Sermon ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-detail = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-detail#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-existing-sermon = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-existing-sermon#/locations/d1000000-0000-4000-8000-000000000006 ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; select [name=sermon_id] label:Grace Enough for Today ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-no-location = navigate /?preview=fresh&preview_layout=a&state=add-preaching-saved-no-location#/locations/none ;; wait [data-action=add-preaching] ;; click [data-action=add-preaching] ;; type [name=title] Unplaced Sermon ;; select [name=place_id] label:No location ;; type [name=preached_on] 2026-11-15 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-saved-with-pdf = navigate /?preview=fresh&preview_layout=a&preview_file=pdf-valid&state=add-preaching-saved-with-pdf#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-22 ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
add-preaching-pdf-chosen = navigate /?preview=default&preview_layout=a&preview_file=pdf-valid&state=add-preaching-pdf-chosen#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; wait [data-dialog=add-preaching] input[name=pdf][data-preview-file] -> expect [data-dialog=add-preaching] input[name=pdf][data-preview-file]
add-preaching-pdf-bad-type = navigate /?preview=default&preview_layout=a&preview_file=pdf-bad-type&state=add-preaching-pdf-bad-type#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-29 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .field-error:not([hidden]) -> expect [data-dialog=add-preaching] .field-error:not([hidden])
add-preaching-pdf-too-large = navigate /?preview=default&preview_layout=a&preview_file=pdf-too-large&state=add-preaching-pdf-too-large#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-29 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .field-error:not([hidden]) -> expect [data-dialog=add-preaching] .field-error:not([hidden])
add-preaching-save-error = navigate /?preview=save-error&preview_layout=a&state=add-preaching-save-error#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=log] ;; click [data-action=log] ;; type [name=preached_on] 2026-11-29 ;; click [data-action=submit] ;; wait [data-dialog=add-preaching] .form-error:not([hidden]) -> expect [data-dialog=add-preaching] .form-error:not([hidden])

# Location thumbnail upload
location-thumbnail-bad-type = navigate /?preview=default&preview_layout=a&preview_file=thumb-bad-type&state=location-thumbnail-bad-type#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-dialog=edit-location] .field-error:not([hidden]) -> expect [data-dialog=edit-location] .field-error:not([hidden])
location-thumbnail-too-large = navigate /?preview=default&preview_layout=a&preview_file=thumb-too-large&state=location-thumbnail-too-large#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-dialog=edit-location] .field-error:not([hidden]) -> expect [data-dialog=edit-location] .field-error:not([hidden])
location-thumbnail-valid-preview = navigate /?preview=default&preview_layout=a&preview_file=thumb-valid&state=location-thumbnail-valid-preview#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-thumb-preview].has-photo .thumb-preview-img -> expect [data-action=remove-thumbnail]:not([hidden])
location-new-thumbnail-valid-preview = navigate /?preview=default&preview_layout=a&preview_file=thumb-valid&state=location-new-thumbnail-valid-preview#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; wait [data-thumb-preview].has-photo .thumb-preview-img -> expect [data-thumb-preview].has-photo .thumb-preview-img
location-thumbnail-removed = navigate /?preview=default&preview_layout=a&state=location-thumbnail-removed#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000002] ;; click [data-action=remove-thumbnail] -> expect [data-dialog=edit-location] [data-thumb-preview]:not(.has-photo)
location-thumbnail-saved = navigate /?preview=fresh&preview_layout=a&preview_file=thumb-valid&state=location-thumbnail-saved#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; wait [data-thumb-preview].has-photo .thumb-preview-img ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)

# Navigation: focus and hover tooltip for every icon in every layout
nav-focus-rail-collapsed-library = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-library&state=nav-focus-rail-collapsed-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-rail-collapsed-library = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-collapsed-locations = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-locations&state=nav-focus-rail-collapsed-locations#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=locations]:focus
nav-hover-rail-collapsed-locations = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-locations#/library ;; wait [data-nav=locations] ;; hover [data-nav=locations] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-collapsed-search = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-search&state=nav-focus-rail-collapsed-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-rail-collapsed-search = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-collapsed-settings = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&preview_focus=nav-settings&state=nav-focus-rail-collapsed-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-rail-collapsed-settings = navigate /?preview=default&preview_layout=a&preview_rail=collapsed&state=nav-hover-rail-collapsed-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-library = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-library&state=nav-focus-rail-expanded-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-rail-expanded-library = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-locations = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-locations&state=nav-focus-rail-expanded-locations#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=locations]:focus
nav-hover-rail-expanded-locations = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-locations#/library ;; wait [data-nav=locations] ;; hover [data-nav=locations] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-search = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-search&state=nav-focus-rail-expanded-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-rail-expanded-search = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-rail-expanded-settings = navigate /?preview=default&preview_layout=a&preview_rail=expanded&preview_focus=nav-settings&state=nav-focus-rail-expanded-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-rail-expanded-settings = navigate /?preview=default&preview_layout=a&preview_rail=expanded&state=nav-hover-rail-expanded-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-library = navigate /?preview=default&preview_layout=c&preview_focus=nav-library&state=nav-focus-top-bar-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-top-bar-library = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-locations = navigate /?preview=default&preview_layout=c&preview_focus=nav-locations&state=nav-focus-top-bar-locations#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=locations]:focus
nav-hover-top-bar-locations = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-locations#/library ;; wait [data-nav=locations] ;; hover [data-nav=locations] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-search = navigate /?preview=default&preview_layout=c&preview_focus=nav-search&state=nav-focus-top-bar-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-top-bar-search = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-top-bar-settings = navigate /?preview=default&preview_layout=c&preview_focus=nav-settings&state=nav-focus-top-bar-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-top-bar-settings = navigate /?preview=default&preview_layout=c&state=nav-hover-top-bar-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-library = navigate /?preview=default&preview_layout=original&preview_focus=nav-library&state=nav-focus-original-library#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=library]:focus
nav-hover-original-library = navigate /?preview=default&preview_layout=original&state=nav-hover-original-library#/library ;; wait [data-nav=library] ;; hover [data-nav=library] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-locations = navigate /?preview=default&preview_layout=original&preview_focus=nav-locations&state=nav-focus-original-locations#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=locations]:focus
nav-hover-original-locations = navigate /?preview=default&preview_layout=original&state=nav-hover-original-locations#/library ;; wait [data-nav=locations] ;; hover [data-nav=locations] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-search = navigate /?preview=default&preview_layout=original&preview_focus=nav-search&state=nav-focus-original-search#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=search]:focus
nav-hover-original-search = navigate /?preview=default&preview_layout=original&state=nav-hover-original-search#/library ;; wait [data-nav=search] ;; hover [data-nav=search] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])
nav-focus-original-settings = navigate /?preview=default&preview_layout=original&preview_focus=nav-settings&state=nav-focus-original-settings#/library ;; wait .nav-tooltip:not([hidden]) -> expect [data-nav=settings]:focus
nav-hover-original-settings = navigate /?preview=default&preview_layout=original&state=nav-hover-original-settings#/library ;; wait [data-nav=settings] ;; hover [data-nav=settings] ;; wait .nav-tooltip:not([hidden]) -> expect .nav-tooltip:not([hidden])

# Location history filter
history-filter-match = navigate /?preview=default&preview_layout=a&state=history-filter-match#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=table] ;; click [data-view-option=table] ;; type #history-search grace -> expect .history-table
history-filter-no-match = navigate /?preview=default&preview_layout=a&state=history-filter-no-match#/locations/d1000000-0000-4000-8000-000000000001 ;; wait #history-search ;; type #history-search zzzz -> expect .state-empty
history-filter-no-match-covers = navigate /?preview=default&preview_layout=a&state=history-filter-no-match-covers#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #history-search zzzz -> expect .state-empty

# Legacy addresses
legacy-library-calendar = navigate /?preview=default&preview_layout=a&state=legacy-library-calendar#/library/calendar?y=2026&m=1 ;; wait [data-view=locations] -> expect [data-view=locations]
legacy-library-rows = navigate /?preview=default&preview_layout=a&state=legacy-library-rows#/library/rows ;; wait [data-view=locations].library-rows -> expect [data-view=locations].library-rows
legacy-library-table = navigate /?preview=default&preview_layout=a&state=legacy-library-table#/library/table ;; wait [data-view=locations].library-table -> expect [data-view=locations].library-table
legacy-settings-places = navigate /?preview=default&preview_layout=a&state=legacy-settings-places#/settings/places ;; wait [data-view=locations-manage] -> expect [data-view=locations-manage]
legacy-library-calendar-top-bar = navigate /?preview=default&preview_layout=c&state=legacy-library-calendar-top-bar#/library/calendar?y=2025&m=3 ;; wait [data-view=locations] -> expect [data-view=locations]

# Completed saves, save errors, return paths, hover and focus, feedback on other pages
detail-edit-sermon-saved = navigate /?preview=fresh&preview_layout=a&state=detail-edit-sermon-saved#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; type [name=title] Grace Enough for Every Day ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
detail-edit-occasion-saved = navigate /?preview=fresh&preview_layout=a&state=detail-edit-occasion-saved#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] ;; click [data-action=edit-event][data-event-id=b1000000-0000-4000-8000-000000000101] ;; type [name=occasion] Harvest Sunday ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
edit-sermon-from-history-saved = navigate /?preview=fresh&preview_layout=a&state=edit-sermon-from-history-saved#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-sermon][data-sermon-id=b1000000-0000-4000-8000-000000000001] ;; type [name=title] Grace Enough for Every Day ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
edit-sermon-save-error = navigate /?preview=save-error&preview_layout=a&state=edit-sermon-save-error#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=edit] ;; click [data-action=edit] ;; type [name=title] Grace Enough for Every Day ;; click [data-action=submit] ;; wait [data-dialog=edit-sermon] .form-error:not([hidden]) -> expect [data-dialog=edit-sermon] .form-error:not([hidden])
detail-archived = navigate /?preview=fresh&preview_layout=a&state=detail-archived#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001 ;; wait [data-action=archive] ;; click [data-action=archive] ;; click [data-dialog=archive-sermon] [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
location-edit-saved = navigate /?preview=fresh&preview_layout=a&state=location-edit-saved#/locations ;; wait [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; click [data-action=edit-location][data-location-id=d1000000-0000-4000-8000-000000000001] ;; type [name=city] Riverbend Falls ;; click [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
location-merged = navigate /?preview=fresh&preview_layout=a&state=location-merged#/locations ;; wait [data-action=merge-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; click [data-action=merge-location][data-location-id=d1000000-0000-4000-8000-000000000006] ;; select [name=target_place_id] label:Riverbend Chapel ;; click [data-action=preview] ;; wait [data-impact] ;; click [data-dialog=merge-location] [data-action=submit] ;; wait #toast:not(:empty) -> expect #toast:not(:empty)
location-save-error = navigate /?preview=save-error&preview_layout=a&state=location-save-error#/locations ;; wait [data-action=new-location] ;; click [data-action=new-location] ;; type [name=display_name] Error Hall ;; click [data-action=submit] ;; wait [data-dialog=new-location] .form-error:not([hidden]) -> expect [data-dialog=new-location] .form-error:not([hidden])
history-detail-return = navigate /?preview=default&preview_layout=a&state=history-detail-return#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #history-search grace ;; click a[href="#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001"] ;; wait [data-view=sermon-detail] ;; click .breadcrumb a[href^="#/locations/"] ;; wait [data-view=location-history] -> expect #history-search[value=grace]
library-history-return = navigate /?preview=default&preview_layout=a&state=library-history-return#/library ;; wait [data-view-option=rows] ;; click [data-view-option=rows] ;; type #location-search river ;; click a[href="#/locations/d1000000-0000-4000-8000-000000000001"] ;; wait [data-view=location-history] ;; click [data-nav=library] ;; wait [data-view=locations] -> expect .library-rows
library-card-hover = navigate /?preview=default&preview_layout=a&state=library-card-hover#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; hover a.card-link[href="#/locations/d1000000-0000-4000-8000-000000000001"] -> expect [data-location-card]:hover
library-location-focus = navigate /?preview=fresh&preview_layout=a&preview_focus=library-location&state=library-location-focus#/library ;; wait [data-location-card] .card-link:focus -> expect [data-location-card]:focus-within
history-row-focus = navigate /?preview=fresh&preview_layout=a&preview_focus=history-row&state=history-row-focus#/locations/d1000000-0000-4000-8000-000000000001 ;; wait .history-table .row-title-link:focus -> expect .history-table .row-title-link:focus
button-hover = navigate /?preview=default&preview_layout=a&state=button-hover#/locations/d1000000-0000-4000-8000-000000000001 ;; wait [data-action=add-preaching] ;; hover [data-action=add-preaching] -> expect [data-action=add-preaching]:hover
state-loading-history = navigate /?preview=loading&preview_layout=a&state=state-loading-history#/locations/d1000000-0000-4000-8000-000000000001 ;; wait .state-loading -> expect .state-loading
state-error-history = navigate /?preview=error&preview_layout=a&state=state-error-history#/locations/d1000000-0000-4000-8000-000000000001 ;; wait .state-error -> expect .state-error
state-permission-denied-history = navigate /?preview=denied&preview_layout=a&state=state-permission-denied-history#/locations/d1000000-0000-4000-8000-000000000001 ;; wait .state-denied -> expect .state-denied
state-error-search = navigate /?preview=error&preview_layout=a&state=state-error-search#/search?q=grace&scope=everything ;; wait .state-error -> expect .state-error
state-error-locations = navigate /?preview=error&preview_layout=a&state=state-error-locations#/locations ;; wait .state-error -> expect .state-error
viewer-search = navigate /?preview=viewer&preview_layout=a&state=viewer-search#/search?q=grace&scope=everything ;; wait [data-search-location] -> expect [data-view=search]

# Locations beyond the first page (more than 500 locations)
many-library-last-location = navigate /?preview=many&preview_layout=a&state=many-library-last-location#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #location-search Riverbend Chapel -> expect [data-location-card]
many-library-count-table = navigate /?preview=many&preview_layout=a&state=many-library-count-table#/library ;; wait [data-view-option=table] ;; click [data-view-option=table] ;; type #location-search Mission Site 6 -> expect .library-table
many-locations-manage-501 = navigate /?preview=many&preview_layout=a&state=many-locations-manage-501#/locations ;; wait #manage-location-search ;; type #manage-location-search Mission Site 550 -> expect [data-location-row=d1000000-0000-4000-8000-000000001550]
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
loading-side-rail-library = navigate /?preview=loading&preview_layout=a&preview_rail=collapsed&state=loading-side-rail-library#/library -> expect .loading-page .page-title
loading-side-rail-locations = navigate /?preview=loading&preview_layout=a&preview_rail=collapsed&state=loading-side-rail-locations#/locations -> expect .loading-page .skeleton-row
loading-top-bar-library = navigate /?preview=loading&preview_layout=c&state=loading-top-bar-library#/library -> expect .loading-page .skeleton-row
loading-original-library = navigate /?preview=loading&preview_layout=original&state=loading-original-library#/library -> expect .state-loading
original-header-one-line = navigate /?preview=default&preview_layout=original&state=original-header-one-line#/library -> expect [data-view=locations]
original-scroll-reset-on-navigation = navigate /?preview=many&preview_layout=original&state=original-scroll-reset-on-navigation#/library ;; wait [data-view-option=table] ;; click [data-view-option=table] ;; type #location-search Mission Site 0 ;; scroll 1500 ;; click [data-nav=search] -> expect [data-view=search]
top-bar-library-top-padding = navigate /?preview=default&preview_layout=c&state=top-bar-library-top-padding#/library -> expect [data-view=locations]

# No location counts
no-location-counts = navigate /?preview=default&preview_layout=a&state=no-location-counts#/library ;; wait [data-view-option=covers] ;; click [data-view-option=covers] ;; type #location-search No location -> expect [data-location-card]
no-location-counts-manage = navigate /?preview=default&preview_layout=a&state=no-location-counts-manage#/locations ;; wait #manage-location-search ;; type #manage-location-search No location -> expect [data-view=locations-manage]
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
```

## What each state shows

### Library: the location directory

| State | What it shows |
| --- | --- |
| `library-covers` | Covers (default): cards with name, thumbnail or cover, city/country, counts, last preached. Lakeside Hall has a thumbnail; Harborview Hall is empty; No location is last. |
| `library-quick-rows` | Quick rows: compact thumbnail, name, city, counts, recent activity. |
| `library-table` | Table: unique sermons, total preachings, first and last dates; stacked labelled rows on a phone. |
| `library-sort-name` | Sort by name (the select also offers Most preachings). On a phone the select sits in the Filters sheet, which `preview_filters=open` opens. |
| `library-sort-count` | Sort by preaching count, strictly by count: No location (1 preaching) sorts ahead of the empty Harborview Hall (0). Recent and name sorts keep No location last. |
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
| `history-table-repeated` | Table (the default for a history). Riverbend Chapel: Grace Enough for Today is one row with two dates (Oct 18 and Jan 11, 2026), the count there and PDF notes availability. |
| `history-pdf-notes` | Riverbend Chapel in Table: Grace Enough for Today has stored PDF notes, so its Notes cell shows the "PDF notes" indicator; the other rows show a dash. On a phone it is the Notes line of the stacked row. |
| `history-covers` | Covers in a history. |
| `history-quick-rows` | Quick rows in a history. |
| `history-sermon-at-two-locations` | Lakeside Hall: Grace Enough for Today also appears here (a sermon at two locations). |
| `history-no-location` | No location fallback: the NULL-place event and the event-less sermon. |
| `history-empty-location` | A location with no preachings: empty state with an Add preaching action. |
| `history-include-archived` | Riverbend Chapel's history with the switch on: the archived sermon The Old Well, Retired appears as a row flagged Archived. With the switch off (every other history state) it is absent. |

### Sermon detail

| State | What it shows |
| --- | --- |
| `detail-from-history` | Location breadcrumb back to Riverbend Chapel, complete cross-location history (Riverbend twice, Lakeside once), metadata, Edit, Add preaching and Archive actions. |
| `detail-notes-tab` | The notes tab of the same sermon. |
| `detail-event-less` | A sermon with no preaching yet, reached from No location. |
| `detail-edit-sermon` | Edit sermon: metadata shared by every occasion. |
| `detail-edit-occasion` | Edit one occasion: changes only that occasion. |
| `detail-archive-confirm` | Archive confirmation with focus on Cancel. |
| `edit-sermon-from-history` | Edit sermon opened from a location history row: the editor sits over the history (the address stays #/locations/<id>, never Settings), loaded with the whole sermon. |
| `edit-sermon-from-history-closed` | Cancel closes the editor and focus returns to the row’s Edit button in the same history view, with a visible focus ring (`data-focus-return`). The ring shows whichever way the dialog closed (Escape, Cancel or Close); Office steps cannot press keys, so the state closes it with Cancel. |
| `edit-sermon-from-history-covers` | The same editor from a history card. |

### Add preaching

| State | What it shows |
| --- | --- |
| `add-preaching-from-library` | No context: new sermon, location chosen in the form, exact date, optional PDF. |
| `add-preaching-from-history` | Location preselected from the history. |
| `add-preaching-from-detail` | Sermon and location both preselected from the detail. |
| `add-preaching-new-sermon-month` | New sermon with a month-only date. |
| `add-preaching-validation` | Validation messages for missing title and date (inline field errors). |
| `add-preaching-duplicate` | A 409 duplicate_occasion shown as a validation message on the form (“This sermon is already logged for that location and date.”); the dialog stays open and can retry. |
| `add-preaching-pending` | Submit disabled and "Saving…" shown beside the buttons in a `role="status"` region while the write is pending (the slow fixture holds writes for 3.5 s). |
| `add-preaching-cancel-focus-return` | Cancel closes Add preaching and focus returns to the Add preaching button with a visible focus ring. |

### Locations management

| State | What it shows |
| --- | --- |
| `locations-manage` | Searchable table with thumbnail, name, city/country, counts, last preached, Edit and Merge; the empty location and the No location fallback (System fallback, no actions). |
| `locations-manage-no-match` | No-match state of the management search. |
| `location-new` | Create a location with no sermons: name, city, country, cover swatches, thumbnail upload. |
| `location-new-validation` | Name required. |
| `location-new-cover-pick` | Choosing an illustrated cover. |
| `location-edit` | Edit name, city, country, cover; no thumbnail yet. |
| `location-edit-thumbnail` | Lakeside Hall has a stored thumbnail: preview and Remove thumbnail. |
| `location-merge-preview` | Merge with the impact preview shown before the merge button is enabled. Counts match the location rows and name archived preachings separately: Harborview Hall (0) into Riverbend Chapel reads "move 0 preachings … (5 in total afterwards, plus 1 archived)", and the Riverbend row shows 5. |
| `location-new-pending-and-saved` | Pending save in the slow fixture: Create location disabled and "Saving…" shown (the next state shows the saved result). |
| `location-saved` | The completed save: the dialog has closed, Saved Hall is listed, the toast "Location “Saved Hall” created." is shown (`#toast`, `role="status"`, announced politely) and focus is back on New location with its ring. The slow fixture starts fresh on each page load, so the desktop and phone captures each create Saved Hall once. |

### Viewer (read-only)

| State | What it shows |
| --- | --- |
| `viewer-library` | No Add preaching, New location or Edit controls. |
| `viewer-history` | No write controls on a history. |
| `viewer-detail` | Detail without Edit, Add preaching, Archive. |
| `viewer-locations` | Management list with no Edit, Merge or New location. |

### Search

| State | What it shows |
| --- | --- |
| `search-grouped` | Results grouped by location; a sermon shows every location and date. |
| `search-no-match` | No-match search state. |
| `search-typed` | Typing into the search box. |
| `search-include-archived` | Search for "Old Well" with the Include archived switch turned on: the archived sermon is found and flagged. Without the switch the same query finds nothing. |
| `search-passage-metadata` | Search for "John 4": Mercy at the Well is a Sermon metadata result with the "Sermon passage" pill and "Its notes were not read for this result", kept apart from Found in notes results. |
| `search-to-detail` | A Riverbend Chapel result opened from search: sermon detail with the breadcrumb Search > Riverbend Chapel > Sermon details. |
| `search-detail-return` | Search, open a result, then the Search breadcrumb: back on the search page with the query "grace", the Everything scope and the grouped results kept. |

### Navigation and layouts

| State | What it shows |
| --- | --- |
| `nav-side-rail` | Side rail: icon-only Library, Search, Locations, Settings; Library selected. |
| `nav-top-bar` | Top bar layout. |
| `nav-original` | Original layout. |
| `nav-locations-selected` | aria-current moves to Locations. |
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
| `top-bar-no-expand` | Top-bar layout: no expand control at any width. On a phone its icons scroll horizontally inside the bar, and the page itself never scrolls sideways. |
| `top-bar-search` | Top bar on another page: Search selected. |

### Layout polish: one centred column, phone dialog footer, search count, thumbnails, full-height rail

| State | What it shows |
| --- | --- |
| `layout-search-column` | Search sits in the same centred max-width column as Library, history, detail and Locations: equal left and right edges on desktop (at 1280 the column is 112–1232 inside the 64–1280 canvas). The count above the groups words what the cards show: "2 sermons in 3 locations for “grace”", because one sermon listed under several locations is still one sermon. |
| `layout-search-column-top-bar` | The same column and count in the top-bar layout (40–1240 at 1280). |
| `layout-settings-column` | Settings in the same centred column. |
| `layout-rail-long-page` | A page taller than the screen with the rail expanded: the rail is full viewport height and its white panel and edge run down the whole page in a full-page capture. On a phone the rail is the compact top bar. |
| `layout-dialog-footer-duplicate` | Phone: the duplicate-preaching message and the Cancel and Save preaching buttons stick to the bottom of the dialog together, above the fold, while the fields scroll behind them. Desktop is unchanged. |
| `layout-dialog-footer-validation` | Phone: a field error on Create location, with the action row still on screen. |
| `layout-quick-row-thumbnail` | Quick rows: Lakeside Hall's thumbnail is its photo under the same dark scrim as its card cover, not a flat square. |

### Add preaching: completed saves, PDF checks and save errors

| State | What it shows |
| --- | --- |
| `add-preaching-saved-history` | Fresh fixture: Add preaching from Riverbend Chapel with a new sermon "Capture Sermon" on Nov 15, 2026. The dialog closes, the toast "Preaching saved." is announced and the new sermon's detail opens with its one Riverbend Chapel date and the breadcrumb back to that history. |
| `add-preaching-saved-detail` | Fresh fixture: Add preaching from the Grace Enough for Today detail. After the save the toast shows and the detail's Riverbend Chapel history lists three dates, Nov 15, 2026 first. |
| `add-preaching-saved-existing-sermon` | Fresh fixture: from the empty Harborview Hall history, choose the existing sermon Grace Enough for Today. After the save the toast shows and the sermon detail opens with Harborview Hall as the current location in the breadcrumb and its new Nov 15, 2026 date listed first, above Riverbend Chapel and Lakeside Hall. |
| `add-preaching-saved-no-location` | Fresh fixture: a new sermon saved under No location (the location select set to No location). The toast shows and the new sermon's detail lists it under No location. |
| `add-preaching-saved-with-pdf` | Fresh fixture: a preaching saved with a chosen PDF (`preview_file=pdf-valid`). The toast reads "Preaching saved." and the new date shows "Version: grace-notes", a new version beside the existing notes, which are not replaced. |
| `add-preaching-pdf-chosen` | A valid PDF chosen in the PDF notes field before saving: the field shows the file name. |
| `add-preaching-pdf-bad-type` | A Word file chosen as PDF notes: on Save the field shows "That file is not a PDF." and nothing is written. On a phone the field scrolls to the centre so the message shows above the sticky action row. |
| `add-preaching-pdf-too-large` | A PDF over 10 MB: "PDF files must be 10 MB or smaller." and nothing is written. |
| `add-preaching-save-error` | Save-error fixture: the server refuses the write. The form keeps its values and shows "Something went wrong on our side. Try again in a moment." beside the buttons, and the dialog stays open to retry. |

### Location thumbnail upload

| State | What it shows |
| --- | --- |
| `location-thumbnail-bad-type` | Edit Riverbend Chapel with a GIF chosen (`preview_file=thumb-bad-type`): "Choose a PNG, JPEG or WebP image." under the upload field. The cover preview is unchanged. |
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
| `nav-focus-rail-collapsed-locations` | Locations icon with keyboard focus (`preview_focus=nav-locations`) in the side rail collapsed: focus ring and the tooltip "Locations". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-collapsed-locations` | Locations icon hovered in the side rail collapsed: its tooltip "Locations" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-collapsed-search` | Search icon with keyboard focus (`preview_focus=nav-search`) in the side rail collapsed: focus ring and the tooltip "Search". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-collapsed-search` | Search icon hovered in the side rail collapsed: its tooltip "Search" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-collapsed-settings` | Settings icon with keyboard focus (`preview_focus=nav-settings`) in the side rail collapsed: focus ring and the tooltip "Settings". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-collapsed-settings` | Settings icon hovered in the side rail collapsed: its tooltip "Settings" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-library` | Library icon with keyboard focus (`preview_focus=nav-library`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "Library". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-library` | Library icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "Library" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-locations` | Locations icon with keyboard focus (`preview_focus=nav-locations`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "Locations". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-locations` | Locations icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "Locations" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-search` | Search icon with keyboard focus (`preview_focus=nav-search`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "Search". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-search` | Search icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "Search" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-rail-expanded-settings` | Settings icon with keyboard focus (`preview_focus=nav-settings`) in the side rail expanded (labels beside the icons on desktop): focus ring and the tooltip "Settings". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-rail-expanded-settings` | Settings icon hovered in the side rail expanded (labels beside the icons on desktop): its tooltip "Settings" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-library` | Library icon with keyboard focus (`preview_focus=nav-library`) in the top-bar layout: focus ring and the tooltip "Library". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-library` | Library icon hovered in the top-bar layout: its tooltip "Library" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-locations` | Locations icon with keyboard focus (`preview_focus=nav-locations`) in the top-bar layout: focus ring and the tooltip "Locations". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-locations` | Locations icon hovered in the top-bar layout: its tooltip "Locations" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-search` | Search icon with keyboard focus (`preview_focus=nav-search`) in the top-bar layout: focus ring and the tooltip "Search". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-search` | Search icon hovered in the top-bar layout: its tooltip "Search" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-top-bar-settings` | Settings icon with keyboard focus (`preview_focus=nav-settings`) in the top-bar layout: focus ring and the tooltip "Settings". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-top-bar-settings` | Settings icon hovered in the top-bar layout: its tooltip "Settings" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-original-library` | Library icon with keyboard focus (`preview_focus=nav-library`) in the Original layout: focus ring and the tooltip "Library". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-original-library` | Library icon hovered in the Original layout: its tooltip "Library" beside (rail) or below (top bar, Original, phone) the icon. |
| `nav-focus-original-locations` | Locations icon with keyboard focus (`preview_focus=nav-locations`) in the Original layout: focus ring and the tooltip "Locations". On a phone the same icon in the compact icon top bar, tooltip below it. |
| `nav-hover-original-locations` | Locations icon hovered in the Original layout: its tooltip "Locations" beside (rail) or below (top bar, Original, phone) the icon. |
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
| `legacy-settings-places` | #/settings/places opens Locations management with Locations selected in the navigation. |
| `legacy-library-calendar-top-bar` | An old Calendar link in the top-bar layout: the Library directory. |

### Completed saves, save errors, return paths, hover and focus, feedback on other pages

| State | What it shows |
| --- | --- |
| `detail-edit-sermon-saved` | Fresh fixture: Edit sermon from the detail saved with a new title. The toast "Changes saved." shows and the detail heading updates. |
| `detail-edit-occasion-saved` | Fresh fixture: one occasion's Occasion set to "Harvest Sunday". The toast "Preaching updated." shows and only that date carries the new occasion. |
| `edit-sermon-from-history-saved` | Fresh fixture: Edit sermon from a history row saved with a new title. The toast "Changes saved." shows and the Riverbend Chapel history row reads "Grace Enough for Every Day", still on #/locations/<id>. |
| `edit-sermon-save-error` | Save-error fixture: Edit sermon refused by the server. The error shows beside the buttons and the dialog stays open. |
| `detail-archived` | Fresh fixture: Archive confirmed. The toast "Sermon archived." shows, the sermon is flagged Archived and Restore replaces Archive and Add preaching. |
| `location-edit-saved` | Fresh fixture: Riverbend Chapel's city changed. The toast "Location saved." shows and the row lists the new city. |
| `location-merged` | Fresh fixture: Harborview Hall merged into Riverbend Chapel after the impact preview. The toast "Locations merged." shows, Harborview Hall is gone from the list and appears as an alias of Riverbend Chapel ("Also known as: Harborview Hall, Riverbend Main"). |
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
| `state-error-locations` | Error with Try again on Locations management. |
| `viewer-search` | Search as a Viewer: grouped results with no write controls. |

### Locations beyond the first page (the `many` fixture: 604 locations)

| State | What it shows |
| --- | --- |
| `many-library-last-location` | Library header counts 604 locations. Filtering for Riverbend Chapel, the 605th location in name order and past the old 500 limit, shows its card with its own counts (4 sermons, 5 preachings). |
| `many-library-count-table` | Table view filtered to "Mission Site 6": the one match is Mission Site 600, the last of the 600 empty locations. |
| `many-locations-manage-501` | Locations management lists Mission Site 550 (the 554th in name order) with Edit and Merge. |
| `many-add-preaching-picker-501` | Add preaching with Mission Site 550 chosen in the Location list: the list offers locations past the 500th. |
| `many-add-preaching-picker-last` | Add preaching with Riverbend Chapel, the last location in the list, chosen. |
| `many-search-501-opens-detail` | Search for Mission Site 550, then its group link: the location history opens (name, city, counts, empty history), never Location not found. |

### Settings > Layout, loading and the layouts (#35)

| State | What it shows |
| --- | --- |
| `settings-layout-side-rail`, `settings-layout-top-bar`, `settings-layout-original` | Settings > Layout in each layout: only the chosen card has the tinted fill and green border. The other two cards are plain white with a grey border. |
| `settings-layout-focus-other` | Side rail chosen, keyboard focus on the Top bar card: a green ring around the focused card, which keeps its plain white fill. The chosen card keeps its tint with no ring. |
| `settings-layout-focus-selected` | Keyboard focus on the chosen card: the ring sits outside its tinted fill and border. On a phone the cards are stacked full width. |
| `settings-layout-focus-top-bar` | The same ring in the Top bar layout, on a card that is not chosen. |
| `loading-side-rail-library`, `loading-side-rail-locations` | Side rail loading: the Library and Locations heading stays at the top and six skeleton rows fill the full width of the same column. The bars are visible on the white rows. |
| `loading-top-bar-library` | Top bar loading: heading kept, rows as wide as the page column. |
| `loading-original-library` | Original loading keeps its own loading skeleton under the original header. |
| `original-header-one-line` | Original header, Library: on a phone the mark and navigation icons sit on one line and the Sermon Bank wordmark never wraps. |
| `original-scroll-reset-on-navigation` | Original layout, a long filtered table scrolled down, then Search chosen: Search opens. A full-page capture cannot show the scroll position, so the reset to the top is asserted by `tests/ui-shell.test.mjs` (moving to another page scrolls to the top once) and was measured at both widths (scrollY 1500 before, 0 after). |
| `top-bar-library-top-padding` | Top bar Library: the heading clears the bar with the same top spacing as the toolbar below it. |

### No location counts

| State | What it shows |
| --- | --- |
| `no-location-counts` | The No location card reads "2 sermons · 1 preaching" with the subtitle "Unassigned preaching history · 1 sermon not preached yet". The sermon count includes a sermon that has no preaching at all (When the Room Goes Quiet) and the sermon with one unplaced preaching (For God So Loved), so the two counts differ by the sermon never preached. |
| `no-location-counts-manage` | The same row in Locations management: 2 unique sermons, 1 preaching, the same subtitle. |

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

# Locations beyond the first page, loading heading and polish (issue #35)

Screens changed by the places pager and the #35 polish pass. Check each in Original, A and C, on a laptop and a phone.

- **Library, Locations, Add preaching and a location opened from Search with more than 500 locations.** [Every location is listed, in name order, and the count matches the number of locations in the workspace. The Add preaching location list offers a location past the 500th. Opening a location found by Search shows its history, never Location not found.]
- **Places list when the server does not page.** [A workspace with a short list loads from one request and looks the same as before.]
- **Library or Locations while loading (A and C).** [The page heading stays at the top and the loading rows fill the same column below it. The bars are clearly visible on the white rows. Original keeps its own loading screen.]
- **Library toolbar on a phone and at a narrow desktop width.** [The search box shows its whole placeholder and the sort select shows its whole selected option. The sort select is full width on a phone.]
- **Dates in Quick rows and tables.** [Each date is on one line, at every width.]
- **Locations table on a phone.** [Each value sits left-aligned under its label, and Edit and Merge are always stacked, one per line, on every row.]
- **Settings, Layout on a phone.** [Only the chosen card looks selected. Tapping another card does not leave the first one looking selected or hovered. The card with keyboard focus has a green ring.]
- **Keyboard focus in A and C.** [The focus ring is green on every page, including Library rows.]
- **Sermon detail, Details and Find in notes tabs.** [The same three actions in the same places, with Add preaching as the primary button on both.]
- **Layout C, any Library page.** [The heading clears the top bar, and state cards are as wide as the toolbar.]
- **Original layout.** [Moving to another page starts at the top of the page. On a phone, Sermon Bank stays on one line in the header.]

Left as they are: the Calendar switcher and Calendar day cells (the Calendar view is gone) and the full-height side rail (already done).
