# Phase B visual evidence

Captions for every image are in [captions.md](captions.md). The staging deploy and its rollback target are in [staging.md](staging.md). Preview captures use fictional data from the theme preview at application head `c0c677e`, because staging sign-in cannot be automated (no synthetic staging account or session exists and `scripts/seed-staging.mjs` cannot create one). The splash "after" frames come from staging. No Favor Church pilot workspace was opened, seeded or changed.

These screenshots are held for Rico's own sign-off in his words (SO65). They are not approval to merge or deploy to production.

## Orchestrator final gates, round 1: product fixes

Every fix has a UI test (names in the test files noted) and no `src/**` file changed.

- **N1** Import Review columns: Sermon has a 16ch minimum, Actions a fixed 240 px with no wrapping, headers do not wrap, and the table scrolls sideways inside its panel. Also fixed a page-level overflow (the review grid children could not shrink, so the whole page was 1566 px wide). Edge shadows and a keyboard-focusable scroll region show there is more. [import-review-owner-1280.png](import-review-owner-1280.png), [-scrolled](import-review-owner-scrolled-1280.png). T7.md now agrees. Tests: `tests/ui-import-t7.test.mjs` (phone review layout).
- **N2** Review checkboxes are the shared 24 px box with a 44 px hit area, row and header.
- **N3** "Show / All rows" is a segmented control, no native select (`aria-label="Show rows"`; one scrolling row on a phone).
- **N4** Copy: "Each row needs a title and a place. Date can be blank.", "Confirm permission", "Permission confirmed", "Upload for review". The prompt box sizes to its content on desktop and is capped on a phone.
- **N5** "Location" everywhere a person reads it: Search tab "Locations", "Merge into another location", alias, merge, error and toast copy, the Library filter label, the import review "Location" column and match reasons, the roles table, docs. Left as "place" on purpose: the CSV column name `place` (the template header and the prompt that names it) and the N4 sentence the gate wrote. The orchestrator can say if those should also change. DESIGN.md has no numbered rule for "place" versus "location"; one is proposed, not added.
- **N6** Search subtitle: "Find locations, sermons by title, Scripture or tag, or words inside your notes."
- **N7** No "Open location" button on the No location group. Test: `tests/ui-pages.test.mjs`.
- **N8** The sign-off fixture note is plain prose. The markup-escaping test still runs against its own fixture and is not in any screen. **Known gap, not changed:** the snippet has no trailing "…" and can cut mid-word. That belongs to the server (T5 F1).
- **N9** Timeline note: "Grouped by year." (no "default for N", no count). Test: `tests/ui-all-sermons.test.mjs`.
- **N10** All Sermons List/Timeline is an icon switch with aria-labels, the same pattern as Library (rule 16).
- **N11** All Sermons on a phone: sort, direction and Include archived fold into one "Sort and filter" popover with no native select (rule 15). The popover stays open between choices, closes with Escape, marks the applied sort, and has no Reverse order button in Timeline. [all-sermons-sort-filter-390.png](all-sermons-sort-filter-390.png). The Sermons / Everything scope keeps word labels. Also fixed a 602 px page width on a phone (the shared max-content minimum on the filter row).
- **N12** "Invited 2 times" and "Resend to give them 7 more days."
- **N13** "5th time preached" (ordinals handle 11th to 13th).
- **N14** The Trash "Archived" pill is the neutral pill.
- **N15** The PDF fixture version is "PDF notes".

Not changed, as the gate said: the Edit sermon dialog's comma Tags field, tag suggestion generation, and the merge-target native select. They are Q1 to Q3 in captions.md.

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
- F2 Import table Actions out of view with no cue: edge shadows, a focusable scroll region and a scrolled frame added. A sticky Actions column was tried and rejected because it hid the Match, Flags and Status columns. **Open:** at 1280 the Actions column still starts off screen until the table is scrolled, as the gate allowed. The orchestrator may prefer a card layout below about 1500 px.
- F3 "Open location" was 36 px: now 44 px in layouts A and C.
- F5 Import checkboxes: top-aligned in a 44 px hit area. **Open (low):** the "4 rows" count touches the panel's left edge.
- F9 Phone prompt box: capped height. **Open (low):** the CSV header line still breaks mid-word at 390 px.
- F10 Phone filter strip: one scrolling row.
- F12 Dismissed: the alias box has a screen-reader label and each Remove button has `aria-label="Remove alias <name>"`.
- **Open, owned by earlier tasks or production screens, not changed to keep working screens as they are:** F4 thumbnail swatches are about 38 px (production control), F6 Revoke looks like Resend (T6), F7 suggested-tag "Hide" has no button shape (T4), F8 a wrapped "·" starts some phone search lines (T5), F11 All Sermons column widths (T3), F13 the Library view switch stretches on a phone (production), F14 the Prepare your CSV panel is inset 4 px (T7).

## Loading splash captures

Before is the theme preview at main `852e122`; after is staging. Frames: before, after (peak), after-rest and after-reduced at 1280 and 390 px, copied to `~/.claude/skills/rico-mode/state/evidence/sermons-logo-splash/`. Captions are in captions.md.

## Self-review (edge cases, test strength, platform)

One round, three read-only lenses. Fixed with tests: the popover closed after every choice and lost focus; Reverse order showed in Timeline where it does nothing; its label read "Newest / descending first" for every sort; tapping the applied sort did not flip it; "undefinedth time preached" for a missing number; the popover opened off screen on the left. Tightened: toast, alias error and import-prompt fallback assertions. Not changed, low: popover does not close on an outside click (a focus-based close breaks Safari taps), the import scroll region is a tab stop at phone width, the capture script has fixed ports, staging URL and evidence paths because the brief fixes them.

## Checks

`pnpm run types`, `pnpm run typecheck` and `pnpm run test:unit` (1022 tests, 0 failures). No `lint` or `build` script exists in package.json.
