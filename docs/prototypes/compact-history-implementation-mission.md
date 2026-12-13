# Implementation mission: compact location history (Sermon Bank)

Status: IMPLEMENTATION READY. Written by the designer (Claude Fable 5.2) on 2026-12-13 after the Gold Stamp. This file is the whole handoff. It grants no merge, deploy or production permission.

## 1. Intent

Original intent, unchanged: `~/Git/rico-mode/state/briefs/sermons-compact-location-history-design.md` (sha256 `feab30a39fcbd77246a5c71020fb7ad834d7ae2fcb4b9fa13772a5a5aba2616e`, pasted by Rico 2026-12-13). Read it first. In one sentence: make the location-specific preaching history in Sermon Bank much more compact, scannable and sortable, mainly on phones, without changing anything else.

Approved scope: the location history page only (`public/assets/js/views/location-history.js` and its styles), in its three views (Covers, Quick rows, Table), all three layouts (side rail, top bar, Original). Navigation, sermon detail, Add preaching, Edit sermon and location management are out of scope and must look and behave as they do today.

## 2. Gold Stamp receipt

| Field | Value |
|---|---|
| Approved target | revision r1 of `docs/prototypes/compact-history/` |
| Content hash | `b067ad12c13b66cb807cf1cfc2e3307f41224117d42e613df86c73bc827706fb` |
| Scope | the whole artifact, including decisions R1 (phone header and totals compaction), R2 (count pill as count and expand control, including "1×"), R3 (Table heading sort), R4 (sort saved like the view choice) |
| Approver | Rico |
| Date | 2026-12-13 18:25 (as recorded by rico-mode) |
| Evidence | Relayed, not seen first-hand by the designer. rico-mode main reported Rico's stamp of r1 (hash b067ad12, Fable). The deputy relayed it in this session on 2026-12-13 and answered the stamp question "Stamp r1 as is" on that basis. rico-mode record: `~/Git/rico-mode/state/followups.md` line 122 ("Design stamp: sha256 b067ad12, Fable"). Rico's own words are not quoted in any record the designer could read. |
| Known limitations at stamp time | Safari and iOS not rendered. No screen reader pass. Synthetic data only. The ui-ux-pro-max named checklist was not run (the designer's pass against DESIGN.md rules by number and an independent finish review stand in). |

Verify the target before starting:

```
cd docs/prototypes/compact-history && find . -type f ! -name README.md ! -name .DS_Store | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256
```

The output must be the hash above. The folder is untracked on `main` at `a7d3fb7`. First step of the build: commit the folder unchanged on the feature branch, so the target has a commit SHA. Do not edit any file in it except `README.md`. A change to any other file changes the target and needs a new Gold Stamp from Rico.

## 3. The canonical design and how to open it

```
python3 -m http.server 4392 --bind 127.0.0.1 --directory docs/prototypes/compact-history
```

Open http://127.0.0.1:4392/index.html. URL parameters set any state directly: `view=rows|table|covers`, `sort=date-desc|date-asc|count-desc|count-asc|title-asc|title-desc`, `q=`, `archived=1`, `open=s0001,s0003`, `more=s0003`, `sheet=1`, `loc=riverbend|lakeside|harborview|longname|none`, `role=owner|editor|viewer`, `layout=a|c|original`, `chrome=0`.

| File | Role |
|---|---|
| `compact-history.css` | The design. Every new or changed rule, scoped to the location history page. Exact dimensions, type, colour and breakpoints are here and are the source of truth for values this document does not repeat. |
| `prototype.js` | Mock behaviour and DOM. Use it to read the intended structure, labels, accessible names and sort rules. It is not production code and its architecture is not a requirement. |
| `mock-data.js`, `shells.js`, `prototype-chrome.css`, `shipped/` | Fixtures, captured shipped shell, the yellow prototype-only controls, and an unchanged copy of shipped CSS at `a7d3fb7`. None of these ship. |
| `screens/01` to `22` | Reference renders. `00-shipped-*` are the before pictures. |
| `README.md` | Full written spec, coverage map, checks run, review outcome. Read it in full. |

Fixture content (sermon titles, the 213 count, location names) is not required UI. The structure, sizes, labels and behaviour are.

## 4. Acceptance criteria

Match the prototype pixel for pixel at the same viewport, data and state. The items below are the observable checks. Where a number is not listed, take it from `compact-history.css`.

### A. Quick rows

- A1. One paper card for the list, rows divided by a hairline, no gaps between rows, no chevron column, no dash or "No version" placeholders.
- A2. Row content: cover art 36 x 38 px, title 14.5 px weight 650 that wraps and is never truncated, then one 12.5 px line with the latest date at this location, the Scripture references (each reference never breaks inside itself) and "PDF notes" with the file icon when a PDF is stored.
- A3. Row min-height 58 px. At 390 x 844 a one-line-title row measures 59 px and a two-line row 73 to 75 px. Screen 01 shows 6 full rows on the first screen with the list starting at y = 372. Screen 02 shows 11 to 12 rows while scrolling.
- A4. The whole row is one link to the sermon detail with `?loc=` as today. The count pill is a separate button and does not trigger the link.
- A5. From 641 px up the latest date and "PDF notes" sit in their own columns (124 px and 96 px), the pill column has a fixed minimum width so the date column lines up on every row, and rows with and without PDF notes have the same height for the same title length.
- A6. Hover tints the row. Keyboard focus is the 3 px ring, inset on the row and around the pill. An open row keeps the tint.

### B. Count pill and history

- B1. Label "3×" at 640 px and narrower, "3× here" from 641 px up and on Covers at every width. Tinted when the count is 2 or more, plain for "1×". A sermon never preached at the location has no pill and reads "No preaching date yet".
- B2. The pill is a button with a chevron, a touch area of at least 44 x 44 px, `aria-expanded`, and a name that does not change between open and closed ("Preached 3 times here. Show dates and versions for <title>").
- B3. Pressing it opens the dates in place under the title, newest first, one line per occasion: full date, its precision wording ("month only", "year only", "Date unknown", "Needs review") and the version used. No version means blank. Focus stays on the pill.
- B4. More than 6 occasions: show the newest 6 and a "Show N more dates" button.
- B5. When the sermon has a stored PDF the open history ends with: "A PDF of this sermon's notes is stored. It is not necessarily the version used on each date."
- B6. Open rows stay open across a sort change, a view change and the return from sermon detail.

### C. Sorting

- C1. Six orders, applied to the whole filtered list before any rendering, shared by all three views: Date newest first (default), Date oldest first, Times preached most first, Times preached least first, Title A–Z, Title Z–A.
- C2. "Date" is the latest dated preaching at the selected location. "Times preached" counts occasions at the selected location only.
- C3. Ties: date orders then title A–Z. Count orders then newest date, then title A–Z. Title orders, same title: newest date first.
- C4. No usable date: at the end in both date orders, unknown-date sermons before never-preached ones.
- C5. The choice is saved the way the history view choice is saved (DESIGN.md rule 27) and holds across the three views, across locations, after opening a sermon and returning, and after a reload. "Clear all" returns it to newest first.
- C6. Desktop and tablet: a select in the toolbar. Phone: one toolbar button with the two-arrow sort icon and the current order in short form ("Newest", "Oldest", "Most preached", "Least preached", "Title A–Z", "Title Z–A", and at 360 px and narrower "Most", "Least", "A–Z", "Z–A"). The button's accessible name contains its visible text. A small dot on it means archived sermons are included. No number badge.
- C7. The phone button opens the Library's existing bottom sheet pattern, titled "Sort and filter": Sort by, Include archived, Clear all, "Show N sermons". Escape closes it and focus returns to the button.

### D. Toolbar and header

- D1. The "Showing N sermons / Newest first" row is removed. The count sits beside the "Preaching history" heading: "213 sermons", or "11 of 213 sermons" while searching. On phones the idle count is visually hidden and still read by screen readers. It is visible while searching.
- D2. Desktop: search, sort select, Include archived, view switch on one row. Hero and totals unchanged from shipped.
- D3. Tablet, 641 to 960 px: the same controls on one row, the search box flexes.
- D4. Phone, 640 px and narrower: heading row with the view switch at its right, then one row with search and the sort button. Location header on one line with two 44 px icon buttons (Edit location, Add preaching) that keep names and tooltips. The three totals on one line. "Last preached" is omitted when the location has no dated preaching.
- D5. A viewport 520 px tall or less gets the same one-line header and totals.
- D6. Viewer role with a long location name: the "View-only access" pill wraps to its own line and does not squeeze the title (screen 09).
- D7. No sideways scroll at 320 px.

### E. Table

- E1. The dates column is headed "Latest date and version": the latest occasion, then a "+N earlier" button that opens the rest inside the cell, with the same 6-date cap.
- E2. The Sermon, Latest date and Times here headings are sort buttons with `aria-sort`, in step with the select. Pressing the active one reverses it.
- E3. Empty cells are blank. Columns, Edit button and the stacked phone layout are otherwise as shipped.

### F. Covers

- F1. Card body order: title, Scripture, "Last preached …", "Sermon PDF notes", the pill reading "N× here", the opened dates when open, Edit last (editors only). The "Version: …" line is gone from the card body and appears in the opened dates.

### G. Kept as shipped

The three views and the separate saved history view. Search scoped to the location and its counts. Include archived off by default with the Archived pill on rows. Detail link and return context (query, sort, view, open rows and scroll position restored). Edit buttons for editors, none for viewers. Empty states and their wording. Workspace isolation and every permission check. Tokens: no new colour, radius or shadow.

## 5. Engineering scope and constraints

- You choose the architecture, components, data flow, storage of the sort preference, tests and performance approach, within the existing rules of the repo. The prototype's code structure is not a requirement.
- Likely touch points, for orientation only: `public/assets/js/views/location-history.js`, `public/assets/js/locations-model.js` (`sermonsForLocation`), `public/assets/js/app.js` and `public/assets/js/prefs.js` (where `historyView` is saved), the Library's phone filter sheet in `views/library.js`, `public/assets/app.css` and `public/assets/themes/*.css`, tests `tests/ui-locations.test.mjs`, `tests/prefs.test.mjs`, `tests/ui-themes-browse.test.mjs`, docs `docs/ui.md` and `docs/qa/visual-states.md`.
- The prototype CSS is scoped with `html:root .location-history` to win over shipped rules without editing them. In production, change the shipped rules properly. Do not ship the override file as is.
- Sorting must cover the whole filtered collection, not only the rows already rendered.
- No new API or schema is expected. If the existing data cannot supply date precision, version or per-location counts for a sort, stop that slice and report it.
- Follow `AGENTS.md`: read `DESIGN.md`, use `pnpm`, run lint and typecheck while iterating and `pnpm build` (or the repo's `pnpm check`) once before calling it done, scratch files in `.scratch/<run-id>/`.
- In the same PR add to `DESIGN.md` as numbered rules, each with one line of why dated 2026-12-13: the compact row pattern for history lists, the count pill as the way into dates (R2), the sort saved like the view choice (R4), and the phone header compaction on location history (R1).
- Authorized: a feature branch, commits, a draft PR. Not authorized by this mission: merging, deploying, production data writes. Those follow the repo's own gates.

## 6. No reinterpretation

Reproduce the approved target. Do not adjust spacing, type, colour, labels, icons or behaviour to taste. If something cannot be built as designed, or an accessibility or technical conflict appears, stop that slice, write down the evidence (viewport, state, screenshot, what conflicts), and send it back to the designer through rico-mode. A corrected design needs a new Gold Stamp from Rico before the target changes. Carry on with the slices that are not affected. Do not fill design gaps yourself.

## 7. Verification and final acceptance

- V1. Independent review by a session that did not write the code: correctness, permissions, tests.
- V2. Independent visual review: render the implementation with fixtures equivalent to the prototype's (`scripts/theme-preview.mjs` with matching mock data is the existing route) at 320, 390, 768, 844 x 390 and 1440 px, and compare side by side with `screens/01` to `22`. Exercise each journey in section 4. Record viewports, commands, the implementation commit, differences found and checks skipped.
- V3. Checks the design stage could not do and the build must: Safari and iOS rendering of the select and the sheet, one screen reader pass over the pill and the sort controls, real data with long histories.
- V4. Send Rico desktop and 390 px phone screenshots of the real implementation beside the reference, through rico-mode. Only Rico gives final design acceptance, tied to the reviewed commit. A reviewer or deputy cannot give it. A material change after acceptance needs it again.
- V5. Merge and production deploy are separate authorizations.
