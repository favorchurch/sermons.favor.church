# Compact Location History — Independent Verification & Acceptance Packet (T3)

Task `T3`, Office run `6806736d-b287c304bb071771c841714f` (stacked on `T2`, PR [#118](https://github.com/favorchurch/sermons.favor.church/pull/118)).

- **Composed implementation SHA**: `0801df22036d9a7517bbc1fcc7c64f45c707c311` (`T2` R4 Safari `#history-sort` fix on `d1f1620`; restacked onto `T3` at `3c3759a2a0fe9433e88880dff85710ca9b7c737e`)
- **T1 baseline / prototype import SHA**: `22d30c99cb933debed3534deea3d5f01d5504c2e`
- **Gold Stamp prototype hash** (`docs/prototypes/compact-history`, excluding `README.md` / `.DS_Store`): `b067ad12c13b66cb807cf1cfc2e3307f41224117d42e613df86c73bc827706fb`
- **Verifying session**: `T3` (`agy/gemini-4-hydrogen@high`), authored none of `T2`'s code.

## Gate Summary

| Gate | Status | Summary |
|---|---|---|
| Composed checks (`pnpm run check`) | **Pass** | `wrangler types`, `tsc --noEmit`, `1214/1214` unit tests, `9/9` schema scripts, `git diff --check` (`0801df2` / `3c3759a`) |
| T2 Design Passes (`ui-ux-pro-max` + `impeccable`) | **Verified** | Recorded in [visual-states.md](visual-states.md#L1108-L1138); `DESIGN.md` rules 36–40 and `docs/ui.md` committed (`f59dda8`) |
| V1 (Independent non-author code/permissions/test review) | **T3 verified; `L-compact-history@41868ad3eb` APPROVED (`84cbf83`); renewed check pending** | Non-author `T3` audited `22d30c9..0801df2` and re-ran full suite on `0801df2`; Office convergence review (`L-compact-history@41868ad3eb`) `APPROVED` the prior `84cbf83` packet with low findings `convergence F5`/`F6` routed to `T3`; renewed check pending on this R5 packet update |
| V2 (Full 22-screen matrix & Section 4 journeys) | **Pass (`impeccable F3`; `+6 px` desktop `#history-sort` `convergence F6`)** | All 22 screens rendered & measured in `ego-browser` at 320, 390, 768, 844×390, 1440 px; 21/22 non-select boxes `0.0 px` delta vs live ref (`-6/+6 px` `#history-sort` width from `0801df2`, `convergence F6`); all Section 4 interactive journeys passed |
| V3.1 (macOS Safari 27.2) | **Pass** | `0801df2` fixes prior `22/25 px` defect: `#history-sort` measures `44 px` tall in layout A (`226×44` desktop, `354×44` narrow sheet) and `42 px` in Original (`232×42`), `overflowX: false`, sort/expansion interactions & PDF caveat check pass |
| V3.2 (iOS 27.0 Mobile Safari) | **Partial (render-only; `convergence F2 / U11` 14 px search input zoom held as known gap)** | iPhone 17 Simulator (`simctl openurl` + screenshot) rendered `01` and `05` cleanly (`44 px` select with drawn arrow, `16 px` font in sheet) without interactive tap/focus testing; per r3 amendment, `convergence F2 / U11` (`14 px` `#history-search` iOS zoom risk) is held as a known gap noted in the PR for the next design round |
| V3.3 (Screen reader pass) | **Skipped by Rico (requirements r3: no screen-reader check, no follow-up)** *(resolves `convergence F5`)* | Per requirements r3: *"V3 no longer requires a screen reader pass over the pill and sort controls; Rico skipped it with no follow-up."* Supporting automated Chromium `#announcer`, `aria-sort`, and pill `aria-label`/`aria-expanded` checks passed separately |
| V3.4 (Real data with long histories) | **Verified (read-only D1 aggregates + local copy)** | Production D1 (`sermon-bank`) read-only aggregate check (`rows_written: 0`): `425` sermons/events, max `259` events at 1 place, `max_repeats=1`; local 259-sermon reproduction passed (`8.54 ms` model grouping/sort; `28 ms` full app mount) |
| V4 (Final design acceptance by Rico) | **Approved (visual sign-off as is on PR 119)** | Rico approved the visual sign-off as is on PR 119 (relayed by `rico-mode` main, 2026-12-13) on composed SHA `0801df2`; no new comparison email is needed |
| V5 (Merge / production deploy) | **Unauthorized** | Remains gated on V1–V4 and explicit authorization |

---

## 1. V1: Composed Checks, Code Audit & T2 Design-Pass Verification

### Commands run on `0801df22036d9a7517bbc1fcc7c64f45c707c311` (`3c3759a`)

```bash
pnpm run check          # runs: pnpm run types && pnpm run typecheck && pnpm test
git diff --check
(cd docs/prototypes/compact-history && find . -type f ! -name README.md ! -name .DS_Store | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256)
```

- `pnpm run types` (`wrangler types`): exit 0
- `pnpm run typecheck` (`tsc --noEmit`): exit 0
- `pnpm run test:unit`: **1214 passed, 0 failed, 0 skipped** (`tests/*.test.mjs`, including `tests/compact-history.test.mjs` and `tests/compact-history-css.test.mjs`)
- `pnpm run test:schema`: **9/9 schema scripts exited 0** (Auth: 6, Import: 5, Library: 12, Locations: 5, `note_jobs`: 16, `preaching_notes`: 15, cross-workspace/guards: 6, Search: 13, Tags: 10 invalid writes blocked)
- `git diff --check`: exit 0
- Prototype hash check: `b067ad12c13b66cb807cf1cfc2e3307f41224117d42e613df86c73bc827706fb` (unchanged)
- Note: `package.json` defines no `lint` or `build` script (`pnpm run check` is the complete repo gate).

### Non-author code & permissions audit (`22d30c9..0801df2`)

- **Safari sort select fix (`0801df2`)** ([app.css](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/public/assets/app.css#L1174-L1176), [compact-history-css.test.mjs](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/tests/compact-history-css.test.mjs)): Scopes `appearance: none; -webkit-appearance: none; padding-right: 34px` and a `var(--muted)` gradient chevron strictly to `html body .location-history.browse-page #history-sort`, allowing Safari to honour the shared `42 px` (Original) and `44 px` (layouts A/C and sheet) `min-height` rules while keeping shared `.select` rules native on other pages.
- **Model & sorting** ([locations-model.js](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/public/assets/js/locations-model.js#L266-L349)): `sermonsForLocation` computes local `countHere`, `lastHere` (skipping `unknown`, keeping `exact`/`needs_review`/`month`/`year`), and `hasNotes` (`has_pdf === true`). `sortHistoryRows` implements all six orders over the whole filtered array with exact tie-breaking and undated ordering (`unknown` before never-preached in both `date-desc` and `date-asc`).
- **Preferences & API validation** ([prefs.js](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/public/assets/js/prefs.js#L22-L24), [src/auth/prefs.ts](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/src/auth/prefs.ts)): `historySort` is validated via `oneOf(HISTORY_SORT_KEYS)` on client and server, isolated from Library `sort`, cleared on account switch, and reset to `date-desc` on `resetViews()`.
- **Return context & workspace isolation** ([app.js](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/public/assets/js/app.js#L1148-L1210)): `historyReturn` records `{ place, sermon, y }` only when navigating from a place page to one of its sermons (`route.loc === lastRoute.id`), restores `scrollTo(y)` once on return from that sermon, and resets `historyOpen`, `historyQueries`, and `historyReturn` on workspace switch.
- **Permissions** ([location-history.js](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/public/assets/js/views/location-history.js#L366-L378)): Viewers see `"View-only access"` and no `edit-location`, `add-preaching`, or `edit-sermon` buttons, while count pills remain operable.
- **T2 Design Passes**: Verified in [visual-states.md](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/docs/qa/visual-states.md#L1108-L1138) (`ui-ux-pro-max` U1–U15, `impeccable` F1–F3) and [DESIGN.md](file:///Users/rico/.local/state/auto-office/worktrees/6806736d/T3/DESIGN.md#L167-L171) rules 36–40.

---

## 2. V2: Complete 22-Screen Matrix & Section 4 Journeys

### Servers & Browser

- Reference server: `python3 -m http.server 4393 --bind 127.0.0.1 --directory docs/prototypes/compact-history`
- Implementation server: `node --experimental-strip-types --experimental-sqlite scripts/theme-preview.mjs --port 4392`
- Browser: `ego-browser` (Ego Lite `0.6.4.33`, Chromium) with CDP `Emulation.setDeviceMetricsOverride` (`deviceScaleFactor: 1`) at exact reference dimensions.
- Pixel comparison: ImageMagick `compare -metric RMSE` against both live reference renders (`127.0.0.1:4393`) and committed PNGs in `docs/prototypes/compact-history/screens/`.

### Acceptance-to-Screen Matrix (01–22)

| # | Scenario | Viewport | Layout / View / Role | Full Rows On Screen (Impl/Ref) | Sideways Scroll | Non-Select Box Deltas vs Live Ref | RMSE (vs Live / vs PNG) | Notes / Artifact |
|---|---|---|---|---|---|---|---|---|
| 01 | `01-phone-quick-rows` | 390×844 | a / rows / Owner | 6 / 6 | None (`390`) | `0.0 px` | `3902.7 / 3851.7` | List top `y=372.0`; 1-line `59 px`, 2-line `72.8 px` (`v4-phone-390-compare.png`) |
| 02 | `02-phone-quick-rows-scrolled` | 390×844 | a / rows / Owner | 13 / 13 | None (`390`) | `0.0 px` | `5008.7 / 15160.8` | Top at "Enough for Today" (`compare-02-06-07-08-11-phone-montage.png`) |
| 03 | `03-phone-history-open` | 390×844 | a / rows / Owner | 2 / 2 | None (`390`) | `0.0 px` | `3449.9 / 3470.1` | `s0001` (3 dates + PDF caveat) & `s0003` (6 dates + `Show 8 more dates`) (`compare-03-phone-history-open.png`) |
| 04 | `04-phone-history-all-14-dates` | 390×844 | a / rows / Owner | 5 / 5 | None (`390`) | `0.0 px` | `3668.1 / 8362.9` | All 14 dates + blank versions + PDF caveat (`compare-04-phone-all-14-dates.png`) |
| 05 | `05-phone-sort-sheet` | 390×844 | a / rows / Owner | 6 / 6 | None (`390`) | `0.0 px` (`sortSelect` `0.0 px`) | `2529.2 / 2519.7` | "Sort and filter" open, `Show 216 sermons`, `354×44` select with drawn arrow (`compare-05-phone-sort-sheet.png`) |
| 06 | `06-phone-search` | 390×844 | a / rows / Owner | 7 / 7 | None (`390`) | `0.0 px` | `5025.0 / 5275.0` | Search `"grace"` -> `"11 of 213 sermons"` visible (`compare-02-06-07-08-11-phone-montage.png`) |
| 07 | `07-phone-no-matches` | 390×844 | a / rows / Owner | 0 / 0 | None (`390`) | `0.0 px` | `845.0 / 844.5` | `"No matching sermons"`, `"0 of 213 sermons"` (`compare-02-06-07-08-11-phone-montage.png`) |
| 08 | `08-phone-empty-location` | 390×844 | a / rows / Owner | 0 / 0 | None (`390`) | `0.0 px` | `854.0 / 853.5` | Harborview Hall empty state; "Last preached" omitted (`compare-02-06-07-08-11-phone-montage.png`) |
| 09 | `09-phone-viewer-long-name` | 390×844 | a / rows / Viewer | 3 / 3 | None (`390`) | `0.0 px` | `3755.7 / 3755.7` | `"View-only access"` wraps onto own line; no Edit/Add (`compare-09-phone-viewer-long-name.png`) |
| 10 | `10-phone-no-location-title-az` | 390×844 | a / rows / Owner | 3 / 3 | None (`390`) | **`+13.9 px` hero/y** | `10333.7 / 10333.6` | **`impeccable F3` tension**: shipped subtitle `"Unassigned preaching history · 2 sermons not preached yet"` wraps (`compare-10-phone-no-location.png`) |
| 11 | `11-phone-archived-oldest-end` | 390×844 | a / rows / Owner | 11 / 11 | None (`390`) | `0.0 px` | `5864.4 / 5834.2` | Archived pills; `"When the Room Goes Quiet"` (`Date unknown`) last (`compare-02-06-07-08-11-phone-montage.png`) |
| 12 | `12-phone-table` | 390×844 | a / table / Owner | 1 / 1 | None (`390`) | `0.0 px` | `844.9 / 874.3` | Stacked mobile table with `"Hide earlier"` expanded (`compare-12-phone-table.png`) |
| 13 | `13-phone-covers` | 390×844 | a / covers / Owner | 0 / 0 | None (`390`) | `0.0 px` | `10961.3 / 10963.8` | 2-column covers; `"3× here"` expanded inside card (`compare-13-phone-covers.png`) |
| 14 | `14-phone-320-least-preached` | 320×640 | a / rows / Owner | 1 / 1 | None (`320`) | `0.0 px` | `2415.0 / 2357.0` | Sort button reads `"Least"` with archived dot; no overflow (`compare-14-phone-320.png`) |
| 15 | `15-phone-landscape` | 844×390 | a / rows / Owner | 1 / 1 | None (`844`) | `0.0 px` (`sortSelect` `0.0 px`) | `2608.6 / 2594.0` | `max-height: 520px` 1-line header + desktop toolbar (`compare-15-landscape-844x390.png`) |
| 16 | `16-tablet-quick-rows` | 768×1024 | a / rows / Owner | 7 / 7 | None (`768`) | `0.0 px` (`sortSelect` `0.0 px`) | `2898.9 / 2898.9` | Single-row toolbar, search flexes, `188×44` select (`compare-16-tablet-768.png`) |
| 17 | `17-desktop-quick-rows` | 1440×900 | a / rows / Owner | 8 / 8 | None (`1440`) | `0.0 px` (`sortSelect` `+6 px` w) | `2331.2 / 2331.2` | Full desktop toolbar, `"213 sermons"`, `225.5×44` select (`+6 px` `convergence F6` difference) (`v4-desktop-1440-compare.png`) |
| 18 | `18-desktop-most-preached-open` | 1440×900 | a / rows / Owner | 5 / 5 | None (`1440`) | `0.0 px` (`sortSelect` `+6 px` w) | `1726.4 / 1726.4` | `14× here` first, 6 dates + `"Show 8 more dates"` (`+6 px` `convergence F6` difference) (`compare-18-desktop-most-preached-open.png`) |
| 19 | `19-desktop-table-title-az` | 1440×900 | a / table / Owner | 7 / 7 | None (`1440`) | `0.0 px` (`sortSelect` `+6 px` w) | `847.8 / 846.7` | `Sermon` `aria-sort="ascending"`, `"+1 earlier"`, blank cells (`+6 px` `convergence F6` difference) (`compare-19-desktop-table-title-az.png`) |
| 20 | `20-desktop-covers` | 1440×900 | a / covers / Owner | 0 / 0 | None (`1440`) | `0.0 px` (`sortSelect` `+6 px` w) | `10739.4 / 10739.3` | Covers order, `"3× here"` expanded, `Edit` buttons (`+6 px` `convergence F6` difference) (`compare-20-desktop-covers.png`) |
| 21 | `21-desktop-top-bar` | 1440×900 | c / rows / Owner | 7 / 7 | None (`1440`) | `0.0 px` (`sortSelect` `+6 px` w) | `2327.4 / 2327.4` | Top bar layout (`c`) matches reference (`+6 px` `convergence F6` difference) (`compare-21-desktop-top-bar.png`) |
| 22 | `22-phone-original` | 390×844 | original / rows / Owner | 5 / 5 | None (`390`) | `0.0 px` | `3804.7 / 3753.3` | Original theme back bar + compact rows (`compare-22-phone-original.png`) |

### Discrepancies & known gaps noted in V2

1. **Screen 10 (`impeccable F3` tension, mission D4 vs G)**: Shipped No-location subtitle wraps onto two lines at 390 px, shifting the page down 13.9 px. Kept shipped wording per G; flagged for Rico/designer.
2. **Desktop `#history-sort` width (`+6 px` from `0801df2`, `convergence F6`)**: In `0801df2`, `#history-sort` uses `appearance: none; -webkit-appearance: none; padding-right: 34px` and a drawn chevron in `public/assets/app.css` while `docs/prototypes/compact-history/compact-history.css` keeps the native Chromium select (`219.5 × 44 px`), so desktop `#history-sort` measures `225.5 × 44 px` (`dx: -6 px, dw: +6 px`) on screens 17–21. Documented and scoped strictly to `html body .location-history.browse-page #history-sort`; shared `.select` rules stay untouched. Kept visible as a known difference for Rico's V4 review.
3. **iOS `#history-search` `14 px` tap zoom (`convergence F2` / `ui-ux-pro-max U11`, held for next design round)**: Per the r3 amendment (*"F2 (iOS zoom on the 14 px search field) is held as a known gap noted in the PR, for the next design round."*), `#history-search` remains `14 px` as stamped per Mission section 6 and is held as a known gap for the next design round under a new Gold Stamp.
4. **V3.3 screen reader waiver (`convergence F5`, resolved in this packet)**: `L-compact-history@41868ad3eb` noted `V3.3` was still labeled "Blocked" even though requirements r3 skipped the screen reader pass with no follow-up. Resolved by relabeling `V3.3` as **Skipped by Rico (requirements r3: no screen-reader check, no follow-up)** in Section 3 and PR #119 while preserving the supporting automated Chromium checks.
5. **Mission B2 vs `prototype.js` pill accessible name (`ui-ux-pro-max U4`)**: `location-history.js` sets `aria-label="Preached N times here. Show dates and versions for <title>"` (per `README.md` and `mission.md` B2), whereas `prototype.js` line 195 had `"N× here. Dates and versions for <title>, preached N times here"`. Flagged as U4 (WCAG 2.5.3 label-in-name: `"Preached 3 times..."` does not contain visible `"3×"`).
6. **Expected non-design differences**: Deterministic cover palette/motif hash uses UUID (`b2000000-...`) vs `s0001`; nav rail includes the `All Sermons` icon shipped after `a7d3fb7`; Playwright reference PNGs `02`/`04` had minor scroll-offset differences relative to live `ego-browser` scroll (`rmse_live` is `5008.7` and `3668.1` with `0.0 px` box parity).

### Section 4 Interactive Journeys (`ego-browser` on `127.0.0.1:4392`)

All interactive browser checks passed on `0801df2`:
- **A3/A5/A6**: 1-line phone row `59 px`, 2-line `72.8 px`; desktop 1-line rows with/without PDF notes `58 px`/`59 px`, `x=967` aligned date column across rows; `Tab` moves from row link to count pill.
- **B1–B6**: Phone visible pill `innerText` is `"3×"` (`61.8 × 72.8 px`); `1×` plain (`data-many` absent); `Enter` opens 3 dates with focus retained on pill (`aria-expanded="true"`, `#announcer` `"3 dates shown for Grace Enough for Today"`); clicking `s0003` expands 6 dates + `"Show 8 more dates"` -> 14 dates; PDF caveat (`"A PDF of this sermon's notes is stored. It is not necessarily the version used on each date."`) verified on both `s0001` and `s0003`; open state survives sort change and view switch (`rows -> table -> covers`).
- **C5–C7**: Phone sort button text `"Sort and filter: Newest"`, `0` `.filters-count` badges; sheet opens (`#history-sort` `354 × 44 px`, `appearance: none`, `min-height: 44px`), sorts `"Most preached"` (`"The Shepherd Who Stays"` first), toggles archived (`"216 sermons"`, `.ch-sort-dot` visible with `!hidden` and `getClientRects().length > 0`); `Escape` closes and returns focus to `#history-sort-button`; `"Clear all"` resets to `date-desc` (`"213 sermons"`, dot hidden); cross-place SPA navigation (`Riverbend -> Lakeside`) keeps `count-asc`; hard reload (`?preview=default`) preserves `historySort=count-asc`.
- **D1/D4**: Phone idle `#history-result-count` visually hidden (`data-idle`, `<= 1×1 px`); hero icon buttons `44 × 44 px`.
- **E1–E2/F1**: Table heading sort (`Sermon`) from `date-desc` updates `#history-sort` to `title-asc` and `aria-sort="ascending"` (`#announcer` `"Sorted by title: a–z"`), second click reverses to `title-desc` / `aria-sort="descending"` (`#announcer` `"Sorted by title: z–a"`); Covers cards show no `"Version:"` when closed.
- **G**: Clicking sermon at `y=640` preserves `?loc=` and `history.back()` restores open `s0001` and exact `window.scrollY === 640`.

---

## 3. V3: Safari, iOS, Screen Reader, and Real-Data Verification

### V3.1 macOS Safari 27.2 (`21625.2.8.18.4`, macOS `26.7.1`, `safaridriver`) — **PASS**

- **Desktop (1440×848 viewport, layout `a`)**: `#history-sort` now renders at **`226 × 44 px`** (`appearance: none`, `-webkit-appearance: none`, `min-height: 44px`, `padding-right: 34px`, custom drawn arrow), `overflowX: false`, `listTop: 392.8`, `213` rows. Interactive `count-desc` sort (`"The Shepherd Who Stays"` first) and 6 -> 14 date expansion + PDF caveat text pass (`v3-safari-27.2-desktop-1440.png`).
- **Desktop Original (`original` layout)**: `#history-sort` renders at **`232 × 42 px`** (`min-height: 42px`), matching `DESIGN.md` / `app.css`.
- **Narrow window (`390×792` viewport, `"Sort and filter"` `<dialog>` sheet `390 × 267.1 px`)**: `#history-sort` renders at **`354 × 44 px`** (`appearance: none`, `min-height: 44px`, `font-size: 16px`), `overflowX: false` (`v3-safari-27.2-narrow-sheet.png`).

### V3.2 iOS 27.0 Mobile Safari (`iPhone 17` Simulator, `xcrun simctl`) — **Partial (render-only; `convergence F2 / U11` input zoom held as known gap)**

- **Render-only scope**: `xcrun simctl openurl` + `xcrun simctl io booted screenshot` rendered `01-phone-quick-rows` and `05-phone-sort-sheet` in actual iOS Mobile Safari (`v3-ios-27.0-iphone17-rows.png`, `v3-ios-27.0-iphone17-sheet.png`) without interactive tap/focus testing of `#history-search` or sheet controls (`Clear all`, sort selection, `Show sermons`).
- **Sheet & select**: `<dialog id="history-sort-sheet">` renders cleanly above the iOS 27 floating toolbar; `<select id="history-sort">` inside the sheet honors `min-height: 44px` and `font-size: 16px` with its custom arrow cleanly.
- **Known gap held for next design round (`convergence F2 / U11`)**: Per the r3 amendment (*"F2 (iOS zoom on the 14 px search field) is held as a known gap noted in the PR, for the next design round."*), `#history-search` stays at `14 px` as stamped per Mission section 6 (inputs below `16 px` risk iOS Safari focus auto-zoom) and is deferred to the next design round under a new Gold Stamp.

### V3.3 Screen Reader Pass — **Skipped by Rico (requirements r3: no screen-reader check, no follow-up)** *(resolves `convergence F5`)*

- **Waiver (requirements r3)**: *"V3 no longer requires a screen reader pass over the pill and sort controls; Rico skipped it with no follow-up."* (Authorized 2026-12-13; no interactive VoiceOver/NVDA session required or tracked as an open blocker.)
- **Supporting automated AX & live-region check**: Chromium `ego-browser` DOM checks confirmed `role="status"` `aria-live="polite"` `#announcer` updates (`"3 dates shown for Grace Enough for Today"`, `"Sorted by title: z–a"`), `aria-sort="ascending"`/`"descending"` on Table sort headings, and stable pill `aria-label` + `aria-expanded`.

### V3.4 Real Data with Long Histories — **Verified (read-only D1 aggregates + sanitized local reproduction)**

- **Production D1 (`sermon-bank`, `c7eff5f1-a439-4b3e-9f42-1d669a4f3812`, read-only aggregate `SELECT`, `rows_written: 0`, `changed_db: false`)**:
  - `2` workspaces, `56` places, `425` sermons, `425` preaching events, longest place history **`259` events at one place**, `max_repeats = 1` (0 sermons with `> 1` preaching at one place).
- **Local sanitized reproduction on `0801df2` / `3c3759a`**: `sermonsForLocation` + `sortHistoryRows(..., "title-asc")` over 259 sermons at one place (`55 needs_review`, `204 exact`, 61-char title) ran in `8.54 ms` (`28 ms` full `DatabaseMock` + `handleRequest` + `createApp` mount verified in prior T3 run), with `1× here` plain pill opening `Needs review` and the 61-char title sorted first.
- **Note**: Multi-occasion expansion (`>6` dates) and PDF caveat rendering are exercised by the 213-sermon / 14-date synthetic fixture (`Riverbend Chapel`), because production currently has `max_repeats = 1`.

---

## 4. V4 & V5 Status

- **V4 (Rico final design acceptance)**: **Approved**. Rico approved the visual sign-off as is on PR 119 (relayed by `rico-mode` main, 2026-12-13) against composed SHA `0801df22036d9a7517bbc1fcc7c64f45c707c311`; no new comparison email is needed.
- **V5 (Merge / production deploy)**: **Unauthorized**.
