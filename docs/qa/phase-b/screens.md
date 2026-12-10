# Phase B visual evidence

Captions for every image are in [captions.md](captions.md). The staging deploy and its rollback target are in [staging.md](staging.md). Preview captures use fictional data from the theme preview at the application head named in [staging.md](staging.md), except the Trash and Import Review recaptures on `040b2f6` plus the select-all repair, because staging sign-in cannot be automated (no synthetic staging account or session exists and `scripts/seed-staging.mjs` cannot create one). The splash "after" frames come from staging. No Favor Church pilot workspace was opened, seeded or changed.

These screenshots are held for Rico's own sign-off in his words (SO65). They are not approval to merge or deploy to production. The image files are not committed: they are held outside the repository in `~/.claude/skills/rico-mode/state/evidence/sermons-phaseb/`, and the file names below refer to that folder.

## Orchestrator final gates, round 1: product fixes

Every fix has a UI test (names in the test files noted) and no `src/**` file changed.

- **N1** Import Review columns: superseded by P1 in round 2 below (the table is now stacked cards up to 1500 px, so no column is ever off screen).
- **N2** Review checkboxes are the shared 24 px box with a 44 px hit area, row and header.
- **N3** "Show / All rows" is a segmented control, no native select (`aria-label="Show rows"`). See P2 for the one-row fix.
- **N4** Copy: "Confirm permission", "Permission confirmed", "Upload for review"; the setup sentence and prompt now say location (P4). The prompt box sizes to its content on desktop and is capped on a phone.
- **N5** "Location" everywhere a person reads it: Search tab "Locations", "Merge into another location", alias, merge, error and toast copy, the Library filter label, the import review "Location" column and match reasons, the roles table, docs. Left as "place" on purpose: the CSV column name `place` (the template header and the prompt that names it) and the N4 sentence the gate wrote. The orchestrator can say if those should also change. DESIGN.md has no numbered rule for "place" versus "location"; one is proposed, not added.
- **N6** Search subtitle: "Find locations, sermons by title, Scripture or tag, or words inside your notes."
- **N7** No "Open location" button on the No location group. Test: `tests/ui-pages.test.mjs`.
- **N8** The sign-off fixture note is plain prose. The markup-escaping test still runs against its own fixture and is not in any screen. **Known gap, not changed:** the snippet has no trailing "…" and can cut mid-word. That belongs to the server (T5 F1).
- **N9** Timeline note: "Grouped by year." (no "default for N", no count). Test: `tests/ui-all-sermons.test.mjs`.
- **N10** All Sermons List/Timeline is an icon switch with aria-labels, the same pattern as Library (rule 16).
- **N11** All Sermons: sort, direction, grouping and Include archived are one "Sort and filter" popover at every width, with no native select (rule 15; P3 extended it from phones to desktop). The popover stays open between choices, closes with Escape, marks the applied sort, and has no Reverse order button in Timeline. Frames: all-sermons-sort-filter and all-sermons-timeline-sort-filter at both widths. The Sermons / Everything scope keeps word labels. Also fixed a 602 px page width on a phone (the shared max-content minimum on the filter row).
- **N12** "Invited 2 times" and "Resend to give them 7 more days."
- **N13** "5th time preached" (ordinals handle 11th to 13th).
- **N14** After the T1 restack the Trash DTO has no archived field, so the "Archived" pill is gone (docs/ui.md). Both trash-list frames were recaptured again on `040b2f6` plus the select-all repair: they show the location where present and who deleted each sermon.
- **N15** The PDF fixture version is "PDF notes".

Not changed, as the gate said: the Edit sermon dialog's comma Tags field, tag suggestion generation, and the merge-target native select. They are Q1 to Q3 in captions.md.

## T8 restack: import review repair

T7's desktop minimum width crossed into T9's card breakpoint when the branches were merged. The table-only rules now apply above 1500 px; the 72rem table minimum is removed. At 390, 1280 and 1500 px the fictional preview measured zero wrapper and page overflow and all 7 row actions reachable. At 1501 px the readable 256 px sermon column uses the existing scroll wrapper (556 px overflow), with no page overflow. `tests/ui-import-t7.test.mjs` fails on the pre-repair stylesheet and passes with the repair.

UI/UX Pro Max's responsive-table check and DESIGN.md rules 4, 14 and 15 favor readable cards without sideways scrolling. The in-session impeccable finish check found no new tokens, copy or interaction changes; the detector flagged pre-existing stylesheet warnings outside this repair. After the restack, the Trash and Import Review frames were recaptured at both widths; the other existing images were not recaptured and are not evidence of this restacked head. They must not be represented as such to Rico.

## Import review select-all repair

The card-mode header now retains the existing select-all checkbox and adds a visible page-scoped label; the other headings stay available to assistive technology and the wide table keeps its prior layout. Fictional Owner and Editor captures at 1280 and 390 show all three selectable rows checked and Confirm permission enabled. Pointer selection and deselection were checked at 390, 721, 1280, 1500 and 1501 in layouts A, C and Original; keyboard Space, focus ring and the 44 px target were checked for both roles at 1280 and 390. No page overflow was observed. `tests/ui-import-t7.test.mjs` fails when the card CSS is replaced with the pre-fix version and passes with the repair.

UI/UX Pro Max focus-not-obscured critique and the in-session impeccable finish pass checked DESIGN.md rules 1, 4, 14, 15 and 31, the label, focus, target and existing card flow; no new issue was found. Detector warnings are mostly pre-existing stylesheet drift. Captures were inspected by the builder, not a new independent reviewer; the earlier independent Phase B review and its open findings remain below.

## Recaptures

- **R-a** Dialogs are captured at viewport size (1280x800, 390x844), not full page.
- **R-b** place-tools-modal has only Details open; the -lower frame shows the other two group headings. The aliases and merge frames show the group heading and all of its content (the dialog cannot scroll the heading to the very top because the content ends there).
- **R-c** people-invite-copy-link waits for the toast to clear, so the link field is visible.
- **R-d** delete-confirm shows the focus ring on Keep sermon; the -top frame shows the dialog title. The Delete group now has one "moves to Trash" sentence. The caption says Editor.
- **R-e** nav-all-sermons-selected has no hover tooltip; the caption points at the nav order and icon change.
- **R-f** Every screen touched by section A was recaptured at both widths. The capture script logs any page wider than the viewport: none.
- **R-g** Splash frames at the pulse peak (scale 1.05) and at rest (1.0), plus reduced motion; the caption states the 2.4 s period.

## Pre-capture impeccable finish review

An independent read-only reviewer inspected every Phase B image against DESIGN.md. Material findings and what was done:

- F1 "Place" in import copy: fixed except the CSV column name and the N4 sentence (see N5).
- F2 Import table Actions out of view with no cue: closed by P1 (cards up to 1500 px; the scroll shadows and the sticky-column attempt were removed).
- F3 "Open location" was 36 px: now 44 px in layouts A and C.
- F5 Import checkboxes: top-aligned in a 44 px hit area. The "4 rows" count now has padding (P8). **Open (low), unchanged:** F9 below.
- F9 Phone prompt box: capped height. **Open (low):** the CSV header line still breaks mid-word at 390 px.
- F10 Phone filter strip: one scrolling row.
- F12 Dismissed: the alias box has a screen-reader label and each Remove button has `aria-label="Remove alias <name>"`.
- **Open, owned by earlier tasks or production screens, not changed to keep working screens as they are:** F4 thumbnail swatches are about 38 px (production control), F6 Revoke looks like Resend (T6), F11 All Sermons column widths (T3), F13 the Library view switch stretches on a phone (production), F14 the Prepare your CSV panel is inset 4 px (T7).

## Orchestrator final gates, round 2

Every fix has a test (`tests/ui-gates-round2.test.mjs`, `tests/ui-import-t7.test.mjs`, `tests/ui-all-sermons.test.mjs`, `tests/ui-pages.test.mjs`) and no `src/**` file changed. The capture script logs the checks below for every run.

- **P1** Import Review Actions were unreachable at 1280. I did not chase the clipping ancestor the gate named. The table was wider than its panel at 1280 and the panel scrolled it, so I removed the scrolling table below 1500 px instead. Fix: the table layout is only for windows above 1500 px; up to 1500 px every row is a labelled card (a tablet or small laptop keeps the two buttons side by side, a phone stacks them full width). The capture script scrolls to every Confirm permission and Ignore button and checks it is inside the viewport and the topmost element at its centre: 7 of 7 at 1280 and at 390, with 0 px of sideways scroll in the table panel. `import-review-owner-1280.png`, `import-review-owner-390.png`. The scrolled frame is deleted. Test: `tests/ui-import-t7.test.mjs` (the 1501 px and 1500 px blocks, and no `import-scroll` rule).
- **P2** "Show rows" filter: the layout themes' `html[data-layout] .segmented` rule won over the phone rule (a 3-row grid), and "Rolled back or blocked" wrapped at 1280. Fix: a selector as strong as the themes' own, nowrap, and the last label is now "Blocked". Measured: one row at 1280 with no scrolling, one scrolling row at 390. Test: `tests/ui-import-t7.test.mjs`.
- **P3** All Sermons desktop sort was a native select. It is gone: the Sort and filter popover is the only control at every width. Test: `tests/ui-gates-round2.test.mjs` (no select, no desktop-controls block) and `tests/ui-all-sermons.test.mjs` (header clicks and popover choices sort through the same state). The capture script counts native selects on the page: 0 at both widths.
- **P4** "Location" in the import prose and the AI prompt; "place" stays only as the CSV column name (the header line and the sentence that names it). "Stage" wording is gone: "Upload a CSV above to start a review.", "Prepare or upload another CSV", "Uploading only adds the rows for review.", and the toasts and errors say uploaded.
- **P5** New frames: all-sermons-timeline-sort-filter at 390 and 1280, showing Year, Month, Week and Include archived.
- **P6** Suggested-tag Add and Hide buttons measure 44 px tall (54 px or wider) in the capture log; Hide is now a bordered pill so it reads as a button (it also closes the old F7). Test: `tests/ui-gates-round2.test.mjs`.
- **P7** Search cards: the location and its dates, and the version label and its details, are each one run of text with a non-breaking space before every "·", so a wrapped line can end with the separator but never starts with one (the old layout was a flex row whose wrapped items began with it). Closes the old F8. Tests: `tests/ui-gates-round2.test.mjs`, `tests/search-css.test.mjs`.
- **P8** The "4 rows" label has 12 px top and 14 px side padding inside the panel.
- **P9** The search count does not count No location as a location: "5 sermons in 4 locations and 1 with no location", "3 sermons with no location". Test: `tests/ui-pages.test.mjs` (P9).
- **P10** nav-all-sermons-selected is now a tight crop (rail and page header at 1280, top bar and workspace row at 390), and nav-library-before is the same crop one tap earlier, so the selected icon moving from Library to All Sermons is visible.

## Orchestrator final gates, round 3

Tests: `tests/ui-import-t7.test.mjs`, `tests/ui-gates-round2.test.mjs`, `tests/ui-pages.test.mjs`. No `src/**` file changed. Mutations (the S1 grid, the S1 specificity, the S3 gap, the S4 date and the S4 plural fixes each reverted) each fail a test.

- **S1** Import review cards from 721 to 1500 px are a compact grid: Row, Sermon, Date and Location share a line, Match and Status the next, then Flags (only when there are flags) and Actions each on a full line, with the checkbox in the card's top right corner. The inherited cell border and padding were won by a theme rule (`html[data-layout] .settings .sermon-table :is(th, td)` in other.css), so the card cells use a selector that beats it. The "Select" label is visually hidden and the checkbox keeps its own accessible name. An empty checkbox cell (row 5) and an empty Flags cell take no room. The cards sit inside the panel with a 10 px inset and their own border. A card is about 210 px tall at 1280 (it was 472 px) and the whole page is 1688 px tall (it was 2576 px). `import-review-owner-1280.png`, `import-review-owner-390.png` (the phone keeps one column, with the same labels and no dividers). The capture log still shows 7 of 7 action buttons reachable and 0 px of sideways overflow.
- **S2** captions.md says "without sideways scrolling". screens.md already said "sideways scroll" for that check.
- **S3** Each tag suggestion is a pair with a 2 px gap inside and a 24 px gap between pairs (12 px between lines). `tag-editor-default-1280.png`, `tag-editor-default-390.png`.
- **S4** On Search cards, "1 match", "2 matches" and every date ("Sep 20, 2026") use non-breaking spaces, so a wrapped line breaks between items and never inside one. The change is in the Search view, not in the shared `plural()`, so other screens and their tests are unchanged.
- **S5** docs/ui.md Import Review no longer says "attested".

## Loading splash captures

Before is the theme preview at main `852e122`; after is staging. Frames: before, after (peak), after-rest and after-reduced at 1280 and 390 px, copied to `~/.claude/skills/rico-mode/state/evidence/sermons-logo-splash/`. Captions are in captions.md.

## Self-review (edge cases, test strength, platform)

One round, three read-only lenses. Fixed with tests: the popover closed after every choice and lost focus; Reverse order showed in Timeline where it does nothing; its label read "Newest / descending first" for every sort; tapping the applied sort did not flip it; "undefinedth time preached" for a missing number; the popover opened off screen on the left. Tightened: toast, alias error and import-prompt fallback assertions. Not changed, low: popover does not close on an outside click (a focus-based close breaks Safari taps), the import scroll region is a tab stop at phone width, the capture script has fixed ports, staging URL and evidence paths because the brief fixes them.

## Checks

`pnpm run types` and `pnpm run typecheck` pass. `pnpm run test:unit` rerun passed 1036 tests, 0 failures; the first run failed in `tests/prefs.test.mjs` due to asynchronous activity after teardown. The focused import test passes 9/9; a separate pre-fix CSS mutation failed 2/9 as expected. No `lint` or `build` script exists in package.json.
