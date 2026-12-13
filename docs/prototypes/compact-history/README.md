# Compact location history: design prototype

Status: GOLD STAMPED, IMPLEMENTATION READY (2026-12-13). Design only. No production code, real data, API or deploy is involved.

- Mission: `~/Git/rico-mode/state/briefs/sermons-compact-location-history-design.md` (pasted by Rico 2026-12-13). Decision D1 (latest date plus expandable history) was already approved there.
- Designer: Claude Fable 5.2 (the stamp model Rico chose on 2026-12-13).
- Base: the shipped app at commit `a7d3fb7`. `shipped/` is an unchanged copy of `public/assets` CSS and fonts at that commit (only font paths were made relative).
- The design is `compact-history.css`. Everything new or changed is in that one file and is scoped to the location history page.
- Revision: see "Revision and hash" at the end.

## Open it

```
python3 -m http.server 4392 --bind 127.0.0.1 --directory docs/prototypes/compact-history
```

Then open http://127.0.0.1:4392/index.html. It also opens straight from the file system. The yellow dashed "Prototype controls" box (bottom left) switches location, role and layout. It is not part of the design.

URL parameters set a state directly: `view=rows|table|covers`, `sort=date-desc|date-asc|count-desc|count-asc|title-asc|title-desc`, `q=`, `archived=1`, `open=s0001,s0003` (histories open), `more=s0003` (all dates shown), `sheet=1` (phone sort sheet open), `loc=riverbend|lakeside|harborview|longname|none`, `role=owner|editor|viewer`, `layout=a|c|original`, `chrome=0` (hide the controls box).

## What changed, measured

390 x 844 phone, Quick rows, side rail layout:

| | Shipped | This design |
|---|---|---|
| First sermon row starts at | y = 703 | y = 372 |
| Height of a typical row | 116 to 340 px, plus 8 px gaps | 59 px (one-line title), 73 to 75 px (two lines) |
| Full rows on screen at the top of the page | 0 | 6 |
| Full rows on screen while scrolling | not measured (the shipped fixture has 3 sermons, 116 to 340 px each) | 11 to 12 |

## The design

### Quick rows

- One paper card for the whole list, rows divided by a hairline. No gaps between rows, no chevron column, no dash placeholders.
- A row is: cover art 36 x 38 px, the title (14.5 px, weight 650, wraps, never truncated), then one line of 12.5 px detail: the latest date here (ink, weight 500), the Scripture references, and "PDF notes" with the file icon when the sermon has a stored PDF.
- The whole row opens the sermon. The count pill at the right is a separate control.
- **Count pill ("3×" on phones, "3× here" from 641 px up)**: how many times the sermon was preached at this location. It is a button with a chevron. Pressing it opens the dates in place, under the title: one line per occasion with the full date, its precision ("month only", "year only", "Date unknown", "Needs review") and the version used (blank when none). When the sermon has a stored PDF, the opened history ends with the line that today exists only as a hover tooltip: "A PDF of this sermon's notes is stored. It is not necessarily the version used on each date." The pill is tinted when the count is 2 or more, so repeated sermons stand out down the column. A sermon preached once has a plain "1×" that still opens its one date and version. A sermon never preached has no pill and reads "No preaching date yet".
- A long history shows its newest 6 dates and a "Show 8 more dates" button.
- Wider than 640 px the latest date and "PDF notes" move into their own columns (124 px and 96 px) and the Scripture sits under the title.
- States: hover tints the row; keyboard focus is the 3 px ring, inset on the row and around the pill; an open row keeps the tint.

### Sorting

Six orders, one choice shared by Covers, Quick rows and Table, applied to the whole filtered list:

| Order | Tie rule |
|---|---|
| Date: newest first (default) | then title A–Z |
| Date: oldest first | then title A–Z |
| Times preached: most first | then newest date, then title A–Z |
| Times preached: least first | then newest date, then title A–Z |
| Title: A–Z | same title: newest date first |
| Title: Z–A | same title: newest date first |

- "Date" is the latest dated preaching at this location. "Times preached" counts occasions at this location only.
- A sermon with no usable date sits at the end of both date orders: first those preached on an unknown date, then those never preached.
- The choice is kept while browsing: across the three views, across locations, after opening a sermon and coming back, and after a reload. It is saved the same way the view choice is saved (DESIGN.md rule 27). "Clear all" returns it to newest first.
- Desktop and tablet: a select in the toolbar. In Table the Sermon, Latest date and Times here headings are also sort buttons (press again to reverse), in step with the select.
- Phone: one button in the toolbar, with a two-arrow sort icon, shows the current order in short form ("Newest", "Oldest", "Most preached", "Least preached", "Title A–Z", "Title Z–A"; at 360 px and narrower "Most", "Least", "A–Z", "Z–A"). It opens the same bottom sheet the Library uses, titled "Sort and filter": Sort by, Include archived, Clear all, "Show 213 sermons". A small dot on the button means archived sermons are included. It has no number badge, because a number beside "Most preached" reads as a value.

### Toolbar and page header

- The separate "Showing 3 sermons / Newest first" row is gone. The count sits beside the "Preaching history" heading: "213 sermons", or "11 of 213 sermons" while searching. On phones the idle count is left to the totals above it and to screen readers; it appears while searching.
- Desktop: search, sort select, Include archived, view switch on one row. Hero and totals are unchanged.
- Tablet (641 to 960 px): the same controls stay on one row and the search box flexes.
- Phone (640 px and narrower): heading row with the view switch at its right, then one row with search and the sort button. The location header keeps its card and art on one line with two 44 px icon buttons (Edit location, Add preaching). The three totals stay, on one line. "Last preached" is left out when the location has no dated preaching, instead of showing a dash.
- A short screen (520 px tall or less, such as a phone on its side) gets the same one-line header and totals.

### Table

- "Dates and version used" becomes "Latest date and version": the latest occasion, then a "+2 earlier" button that opens the rest in the cell. Same 6-date cap.
- Empty cells are blank instead of a dash or "No version". Columns, Edit button and the stacked phone layout are otherwise as shipped.

### Covers

- Card body: title, Scripture, "Last preached …", "Sermon PDF notes", the count pill reading "3× here", and Edit last (editors only). The pill opens the dates inside the card. The "Version: …" line moved into the opened dates.

### Kept as shipped

Covers, Quick rows and Table. The separate saved view for location history. Search scoped to the location. Scripture, versions, PDF notes indicator. Include archived (off by default, Archived pill on rows). Sermon detail link with `?loc=` and the way back. Edit buttons on Table rows and Covers for editors, none for viewers ("View-only access" pill). Empty states and their wording. Sage, paper and moss tokens; no new colour, radius or shadow. Navigation, sermon detail and location management are untouched.

## Coverage map

| Area | Covered | Where |
|---|---|---|
| Phone 390 Quick rows, top and scrolled | yes | screens 01, 02 |
| History open, 3 dates and 14 dates | yes | 03, 04, 18 |
| Phone sort sheet, badge, archived on | yes | 05 |
| Search with results, no matches | yes | 06, 07 |
| Empty location | yes | 08 |
| Viewer role, long location name | yes | 09 |
| No location entry, never-preached sermons, Title A–Z | yes | 10 |
| Archived rows, month-only and unknown dates, undated last | yes | 11 |
| Table phone and desktop, sortable headings, "+N earlier" | yes | 12, 19 |
| Covers phone and desktop | yes | 13, 20 |
| 320 px phone, phone on its side, 768 tablet | yes | 14, 15, 16 |
| Desktop 1440 Quick rows | yes | 17, 18 |
| Top bar layout, Original theme | yes | 21, 22 |
| All six sort orders | yes | interactive; checked by script |
| Long titles, same-title sermons, no Scripture, year-only date, "Needs review" | yes | fixture rows near the top of Riverbend Chapel |
| Keyboard: Tab from row to pill, Enter opens, Escape closes the sheet and returns focus | yes | checked by script |
| Return from sermon detail keeps search, sort, view, open rows, scroll | yes | checked by script (stand-in detail page) |
| Page loading and load-error states | out of scope | They belong to the app shell and do not change |
| Sermon detail, Add preaching, Edit sermon, Edit location | out of scope | Unchanged. The prototype shows a note instead of opening them |

## What was inspected

- Rendered in a Chromium browser at 320, 390, 768, 844 x 390 and 1440 px; every screen in `screens/` was looked at, and compared with the shipped page captured from `scripts/theme-preview.mjs` at the same sizes (`screens/00-shipped-*`).
- 17 scripted checks passed on the final revision: open a history with focus kept on the pill, PDF caveat shown in the open history, touch targets of 44 px or more on phone controls, the sort button's name contains its visible text, sheet sort, Include archived and its dot, Clear all, Escape and focus return, count shown while searching, return context after sermon detail (query, count, scroll), Table heading sort and reverse, sort kept across views, undated last in the oldest-first order, Tab order from row to pill, Enter on the pill, no sideways scroll at 320 px.
- Contrast (WCAG ratio, computed from the token values): detail text #526456 on paper 6.33:1 and on the open-row tint 5.98:1; pill text #335a3e on #e9f1e7 6.81:1; date and title #26392c on paper 12.32:1; "PDF notes" #335a3e on paper 7.86:1; Archived pill #7a5410 on #faf4e7 6.17:1; control border #7a8d7c on paper 3.54:1.
- An independent finish review against DESIGN.md rules by number was run and its findings applied (see "Review" below).

## Not verified

- Safari and iOS rendering (the native select and the sheet were only seen in Chromium).
- A screen reader pass. Names and states are set (the pill reads "Preached 3 times here. Show dates and versions for <title>" with aria-expanded), but no screen reader was run.
- Real data. The fixture has 213 synthetic sermons at one location (216 with archived included).

## Decisions for Rico

- **R1. Phone header.** On phones the location header and totals are compacted (one line each, icon-only Edit and Add). This changes shipped UI above the list and is what moves the first row from y=703 to y=372. Without it the list would start about 170 px lower.
- **R2. "3×" as the way into the dates.** The count pill is both the times-preached figure and the expand control. Every row with at least one preaching has it, including "1×".
- **R3. Table heading sort.** Three Table headings are sort buttons as well as the select. The brief asked for a sorter, not specifically this.
- **R4. Sort is saved** like the view choice, across locations and reloads.

## Review

An independent finish review (a separate agent session that did not write the design) read the brief, DESIGN.md and all screens on 2026-12-13. It did not load the ui-ux-pro-max skill, so that named checklist was not run; the designer's own pass against DESIGN.md rules 3, 4, 13 to 16, 26, 27 and 31 stands in for it.

Adopted:
- M1. Rows with PDF notes were about 20 px taller from 641 px up (a stray text node became a grid item). Fixed and re-rendered.
- M2 (part). The pill reads "3× here" wherever there is room (641 px and up, and on Covers).
- M3. The number badge on the phone sort button was replaced by the archived dot, and the sliders icon by a sort icon.
- M4. Shortest sort labels at 360 px and narrower.
- M6. The sort button's accessible name now contains its visible text; the pill's name no longer flips between Show and Hide (aria-expanded carries the state); the PDF caveat is visible text in the open history.
- M7. "No version" and the "—" under Last preached were removed.
- P4. The duplicate "213 sermons" on phones was removed.

Kept as designed, with the reason:
- M2 (rest). Table keeps a plain number under its "Times here" heading and a "+N earlier" button beside the date. The heading already names the figure, and the button sits next to the thing it opens.
- M5. "1×" rows keep the pill and chevron so every row works the same way and a single occasion's version stays reachable. The tinted pill keeps its soft border: its text is 6.8:1 and the chevron marks it as a control.
- P1. The phone header's Edit and Add are icon buttons with names and tooltips, the same as the Library's phone title row.
- P2, P3, P5. Phone-on-its-side, the wide gap between title and date at 1440 px, and uneven Edit positions when a card is opened are left as they are.

## Revision and hash

- Revision: r1, 2026-12-13.
- Artifact hash (sha256 over the sha256 list of every file in this folder except this README, sorted by path): `b067ad12c13b66cb807cf1cfc2e3307f41224117d42e613df86c73bc827706fb`
- `compact-history.css` sha256: `0e8607da27814a491d52c4c4db23e9552e8f44b169865423f93dc4c4f508a01d`
- Reproduce: `cd docs/prototypes/compact-history && find . -type f ! -name README.md ! -name .DS_Store | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256`
- Not committed. The folder is untracked on the working tree of `main` at `a7d3fb7`.

## Gold Stamp

- Approved: revision r1, the hash above, whole artifact including R1 to R4.
- Approver: Rico, 2026-12-13 18:25 as recorded by rico-mode.
- Evidence: relayed, not first-hand. rico-mode main reported the stamp of r1 (hash b067ad12, Fable) and the deputy relayed it to the design session on 2026-12-13. Record: `~/Git/rico-mode/state/followups.md` line 122. Rico's own words are not quoted in a record the designer could read.
- Handoff: `docs/prototypes/compact-history-implementation-mission.md`.
- Any change to a file in this folder other than this README needs a new Gold Stamp.
