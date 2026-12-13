# Compact Location History — Independent Verification & Acceptance Packet (T3)

Task `T3`, Office run `6806736d-b287c304bb071771c841714f` (stacked on `T2`, PR [#118](https://github.com/favorchurch/sermons.favor.church/pull/118)).

- **Composed implementation SHA**: `d1f162097ca85f7e6530ba6940e4b859c66f647c`
- **T1 baseline / prototype import SHA**: `22d30c99cb933debed3534deea3d5f01d5504c2e`
- **Gold Stamp prototype hash** (`docs/prototypes/compact-history`, excluding `README.md` / `.DS_Store`): `b067ad12c13b66cb807cf1cfc2e3307f41224117d42e613df86c73bc827706fb`
- **Verifying session**: `T3` (`agy/gemini-4-hydrogen@high`), authored none of `T2`'s code.

## Gate Summary

| Gate | Status | Summary |
|---|---|---|
| Composed checks (`pnpm run check`) | **Pass** | `wrangler types`, `tsc --noEmit`, `1212/1212` unit tests, `9/9` schema scripts (`d1f1620`) |
| T2 Design Passes (`ui-ux-pro-max` + `impeccable`) | **Verified** | Recorded in [visual-states.md](visual-states.md#L1108-L1138); `DESIGN.md` rules 36–40 and `docs/ui.md` committed (`f59dda8`) |
| V1 (Independent non-author code/permissions/test review) | **T3 verified; Office lane review pending** | T3 audited `22d30c9..d1f1620` and ran full suite on `d1f1620`; Office convergence review runs on lane submission |
| V2 (Full 22-screen matrix & Section 4 journeys) | **Pass (with 1 known design tension F3)** | All 22 screens rendered & measured in `ego-browser` at 320, 390, 768, 844×390, 1440 px; 21/22 within <=1.0 px of live reference; 17/17 interactive journeys passed |
| V3.1 (macOS Safari 27.2) | **Defect found (pre-existing `.select`)** | Native `<select id="history-sort">` renders at 22 px tall (desktop) / 25 px tall (narrow sheet) in Safari 27.2 because `.select` lacks `appearance: none`; interactions work |
| V3.2 (iOS 27.0 Mobile Safari) | **Partial (rendered; input zoom open risk)** | iPhone 17 Simulator renders Quick rows and "Sort and filter" sheet cleanly (`44 px` select, `16 px` font in sheet); physical tap zoom on 14 px `#history-search` (U11) not interactively tapped |
| V3.3 (Screen reader pass) | **Blocked** | Missing interactive VoiceOver/NVDA session (`SCRAppleScriptEnabled` unset, VoiceOver not active in headless shell). Chromium AX tree and `#announcer` strings verified separately |
| V3.4 (Real data with long histories) | **Verified (aggregate read-only + local copy)** | Read-only production D1 aggregate shape verified (max 259 sermons/events at 1 place, `max_repeats=1`, 91 `needs_review`); local 259-sermon reproduction passed |
| V4 (Final design acceptance by Rico) | **Pending** | Desktop (1440×900) and phone (390×844) side-by-side comparison PNGs sent to `rico-mode`; awaiting Rico's response |
| V5 (Merge / production deploy) | **Unauthorized** | Remains gated on V1–V4 and explicit authorization |

---

## 1. V1: Composed Checks, Code Audit & T2 Design-Pass Verification

### Commands run on `d1f162097ca85f7e6530ba6940e4b859c66f647c`

```bash
pnpm install --frozen-lockfile
pnpm run check          # runs: pnpm run types && pnpm run typecheck && pnpm test
git diff --check
(cd docs/prototypes/compact-history && find . -type f ! -name README.md ! -name .DS_Store | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256)
```

- `pnpm run types` (`wrangler types`): exit 0
- `pnpm run typecheck` (`tsc --noEmit`): exit 0
- `pnpm run test:unit`: **1212 passed, 0 failed, 0 skipped** (`tests/*.test.mjs`, including `tests/compact-history.test.mjs`)
- `pnpm run test:schema`: **9/9 schema scripts exited 0** (Auth: 6, Import: 5, Library: 12, Locations: 5, `note_jobs`: 16, `preaching_notes`: 15, cross-workspace/guards: 6, Search: 13, Tags: 10 invalid writes blocked)
- Prototype hash check: `b067ad12c13b66cb807cf1cfc2e3307f41224117d42e613df86c73bc827706fb` (unchanged)
- Note: `package.json` defines no `lint` or `build` script (`pnpm run check` is the complete repo gate).

### Non-author code & permissions audit (`22d30c9..d1f1620`)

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

| # | Scenario | Viewport | Layout / View / Role | Full Rows On Screen (Impl/Ref) | Sideways Scroll | Box Deltas vs Live Ref | RMSE (vs Live / vs PNG) | Notes / Artifact |
|---|---|---|---|---|---|---|---|---|
| 01 | `01-phone-quick-rows` | 390×844 | a / rows / Owner | 6 / 6 | None (`390`) | `<= 1.0 px` | `3841.5 / 3862.6` | List top `y=372.0`; 1-line `59 px`, 2-line `72.8 px` (`v4-phone-390-compare.png`) |
| 02 | `02-phone-quick-rows-scrolled` | 390×844 | a / rows / Owner | 12 / 12 | None (`390`) | `<= 1.0 px` | `5008.7 / 15160.8` | Top at "Enough for Today" (`compare-02-06-07-08-11-phone-montage.png`) |
| 03 | `03-phone-history-open` | 390×844 | a / rows / Owner | 2 / 2 | None (`390`) | `<= 1.0 px` | `3449.9 / 3470.1` | `s0001` (3 dates + PDF caveat) & `s0003` (6 dates + `Show 8 more dates`) (`compare-03-phone-history-open.png`) |
| 04 | `04-phone-history-all-14-dates` | 390×844 | a / rows / Owner | 5 / 5 | None (`390`) | `<= 1.0 px` | `3668.1 / 8362.9` | All 14 dates + blank versions + PDF caveat (`compare-04-phone-all-14-dates.png`) |
| 05 | `05-phone-sort-sheet` | 390×844 | a / rows / Owner | 6 / 6 | None (`390`) | `<= 1.0 px` | `993.9 / 969.6` | "Sort and filter" open, `Show 216 sermons`, archived dot (`compare-05-phone-sort-sheet.png`) |
| 06 | `06-phone-search` | 390×844 | a / rows / Owner | 6 / 6 | None (`390`) | `<= 1.0 px` | `5025.1 / 5275.0` | Search `"grace"` -> `"11 of 213 sermons"` visible (`compare-02-06-07-08-11-phone-montage.png`) |
| 07 | `07-phone-no-matches` | 390×844 | a / rows / Owner | 0 / 0 | None (`390`) | `<= 1.0 px` | `845.6 / 844.6` | `"No matching sermons"`, `"0 of 213 sermons"` (`compare-02-06-07-08-11-phone-montage.png`) |
| 08 | `08-phone-empty-location` | 390×844 | a / rows / Owner | 0 / 0 | None (`390`) | `<= 1.0 px` | `853.5 / 853.5` | Harborview Hall empty state; "Last preached" omitted (`compare-02-06-07-08-11-phone-montage.png`) |
| 09 | `09-phone-viewer-long-name` | 390×844 | a / rows / Viewer | 3 / 3 | None (`390`) | `<= 1.0 px` | `3755.7 / 3755.8` | `"View-only access"` wraps onto own line; no Edit/Add (`compare-09-phone-viewer-long-name.png`) |
| 10 | `10-phone-no-location-title-az` | 390×844 | a / rows / Owner | 3 / 3 | None (`390`) | **`+13.9 px` hero/y** | `10333.7 / 10333.6` | **F3 tension**: shipped subtitle `"Unassigned preaching history · 2 sermons not preached yet"` wraps (`compare-10-phone-no-location.png`) |
| 11 | `11-phone-archived-oldest-end` | 390×844 | a / rows / Owner | 11 / 11 | None (`390`) | `<= 1.0 px` | `5864.4 / 5834.2` | Archived pills; `"When the Room Goes Quiet"` (`Date unknown`) last (`compare-02-06-07-08-11-phone-montage.png`) |
| 12 | `12-phone-table` | 390×844 | a / table / Owner | 1 / 1 | None (`390`) | `<= 1.0 px` | `844.9 / 874.3` | Stacked mobile table with `"Hide earlier"` expanded (`compare-12-phone-table.png`) |
| 13 | `13-phone-covers` | 390×844 | a / covers / Owner | 0 / 0 | None (`390`) | `<= 1.0 px` | `10883.3 / 10885.8` | 2-column covers; `"3× here"` expanded inside card (`compare-13-phone-covers.png`) |
| 14 | `14-phone-320-least-preached` | 320×640 | a / rows / Owner | 1 / 1 | None (`320`) | `<= 1.0 px` | `2415.0 / 2357.0` | Sort button reads `"Least"` with archived dot; no overflow (`compare-14-phone-320.png`) |
| 15 | `15-phone-landscape` | 844×390 | a / rows / Owner | 1 / 1 | None (`844`) | `<= 1.0 px` | `2070.9 / 2052.0` | `max-height: 520px` 1-line header + desktop toolbar (`compare-15-landscape-844x390.png`) |
| 16 | `16-tablet-quick-rows` | 768×1024 | a / rows / Owner | 7 / 7 | None (`768`) | `<= 1.0 px` | `2715.6 / 2715.5` | Single-row toolbar, search flexes, 124/96 px columns (`compare-16-tablet-768.png`) |
| 17 | `17-desktop-quick-rows` | 1440×900 | a / rows / Owner | 8 / 8 | None (`1440`) | `<= 1.0 px` | `2122.7 / 2122.7` | Full desktop toolbar, `"213 sermons"`, aligned dates/pills (`v4-desktop-1440-compare.png`) |
| 18 | `18-desktop-most-preached-open` | 1440×900 | a / rows / Owner | 5 / 5 | None (`1440`) | `<= 1.0 px` | `1282.3 / 1282.3` | `14× here` first, 6 dates + `"Show 8 more dates"` (`compare-18-desktop-most-preached-open.png`) |
| 19 | `19-desktop-table-title-az` | 1440×900 | a / table / Owner | 7 / 7 | None (`1440`) | `<= 1.0 px` | `393.5 / 395.5` | `Sermon` `aria-sort="ascending"`, `"+1 earlier"`, blank cells (`compare-19-desktop-table-title-az.png`) |
| 20 | `20-desktop-covers` | 1440×900 | a / covers / Owner | 3 / 3 | None (`1440`) | `<= 1.0 px` | `10685.2 / 10685.1` | Covers order, `"3× here"` expanded, `Edit` buttons (`compare-20-desktop-covers.png`) |
| 21 | `21-desktop-top-bar` | 1440×900 | c / rows / Owner | 7 / 7 | None (`1440`) | `<= 1.0 px` | `2118.5 / 2118.5` | Top bar layout (`c`) matches reference (`compare-21-desktop-top-bar.png`) |
| 22 | `22-phone-original` | 390×844 | original / rows / Owner | 5 / 5 | None (`390`) | `<= 1.0 px` | `3804.7 / 3753.2` | Original theme back bar + compact rows (`compare-22-phone-original.png`) |

### Discrepancies noted in V2

1. **Screen 10 (Known conflict F3, mission D4 vs G)**: Shipped No-location subtitle wraps onto two lines at 390 px, shifting the page down 13.9 px. Kept shipped wording per G; flagged for Rico/designer.
2. **Mission B2 vs `prototype.js` pill accessible name (U4)**: `location-history.js` sets `aria-label="Preached N times here. Show dates and versions for <title>"` (per `README.md` and `mission.md` B2), whereas `prototype.js` line 195 had `"N× here. Dates and versions for <title>, preached N times here"`. Flagged as U4 (WCAG 2.5.3 label-in-name: `"Preached 3 times..."` does not contain visible `"3×"`).
3. **Expected non-design differences**: Deterministic cover palette/motif hash uses UUID (`b2000000-...`) vs `s0001`; nav rail includes the `All Sermons` icon shipped after `a7d3fb7`; Playwright reference PNGs `02`/`04` had minor scroll-offset differences relative to live `ego-browser` scroll (`rmse_live` is `5008.7` and `3668.1` with `<=1.0 px` box parity).

### Section 4 Interactive Journeys (`ego-browser` on `127.0.0.1:4392`)

All **17/17** interactive browser assertions + visible phone pill & `y=640` scroll-restoration check passed:
- **A3/A5/A6**: 1-line phone row `59 px`, 2-line `72.8 px`; desktop 1-line rows with/without PDF notes equal height (`58 px`/`59 px`), `124 px` aligned date column; `Tab` moves from row link to count pill.
- **B1–B6**: Phone visible pill `innerText` is `"3×"` (`.ch-here` `display: none`), touch area `62 × 73 px`; desktop/Covers `"3× here"`; `1×` plain (no `data-many`); `Enter` opens 6 dates + `"Show 8 more dates"` with focus retained on pill; clicking expands 14 dates + PDF caveat; open state survives sort change and view switch (`rows -> table -> covers`).
- **C5–C7**: Phone sort button accessible text contains `"Newest"`, 0 `.filters-count` badges; sheet opens, sorts `"Most preached"`, toggles archived (`216 sermons`, `.ch-sort-dot` visible), `Escape` closes and returns focus to `#history-sort-button`; `"Clear all"` resets to `date-desc` and unchecks archived; cross-place SPA navigation (`Riverbend -> Lakeside`) keeps `title-desc`; hard browser reload (`?preview=default`) preserves `historySort=count-asc`.
- **D1/D4**: Phone idle `#history-result-count` visually hidden (`<= 1×1 px`); hero icon buttons `44 × 44 px`.
- **E1–E2/F1**: Table heading sort (`Sermon`) updates `#history-sort` (`title-asc`) and `aria-sort="ascending"`, second click reverses to `title-desc` / `aria-sort="descending"`; Covers cards show no `"Version:"` when closed.
- **G**: Clicking sermon at `y=640` preserves `?loc=` and `history.back()` restores search, sort, open 14-date expansion, and exact `window.scrollY === 640`.

---

## 3. V3: Safari, iOS, Screen Reader, and Real-Data Verification

### V3.1 macOS Safari 27.2 (`21625.2.8.18.4`, macOS `26.7.1`, `safaridriver`)

- **Desktop (1440×900)** and **Narrow (390×792)**: Rendered Quick rows (`213` rows, `overflowX: false`), interactive sort change (`count-desc` -> `"The Shepherd Who Stays"` first), count pill expansion (6 then 14 dates + PDF caveat), and `"Sort and filter"` `<dialog>` sheet (`248.1 px` tall).
- **Finding (pre-existing `.select` CSS defect)**: Because `.select` in `public/assets/themes/browse.css` and `public/assets/app.css` omits `appearance: none; -webkit-appearance: none;`, macOS Safari ignores `min-height: 44px` and draws a native Aqua pop-up button:
  - Desktop `#history-sort`: **`216 × 22 px`** (vs `44 px` in Chromium, and below 24 px WCAG 2.5.8 target size).
  - Narrow sheet `#history-sort`: **`354 × 25 px`** (vs `44 px` in Chromium).
  - Evidence: `v3-safari-27.2-desktop-1440.png`, `v3-safari-27.2-narrow-390-sheet.png`. Out of `T3` scope; reported for fix.

### V3.2 iOS 27.0 Mobile Safari (`iPhone 17` Simulator, `xcrun simctl`)

- Rendered `01-phone-quick-rows` and `05-phone-sort-sheet` in actual iOS Mobile Safari (`v3-ios-27.0-iphone17-rows.png`, `v3-ios-27.0-iphone17-sheet.png`).
- **Sheet & select**: `<dialog id="history-sort-sheet">` renders cleanly above the iOS bottom toolbar; `<select id="history-sort">` inside the sheet honors `min-height: 44px` and `font-size: 16px` cleanly.
- **Open risk (U11)**: Automated `simctl openurl` + `simctl io screenshot` did not interactively tap `#history-search` (`14 px` font in `app.css`), so iOS auto-zoom on search focus remains unverified on tap and stays flagged (U11).

### V3.3 Screen Reader Pass — **BLOCKED**

- **Missing resource**: No interactive VoiceOver/NVDA session is available from this headless terminal environment (`com.apple.VoiceOver4/default` `SCRAppleScriptEnabled` is unset; VoiceOver speech output cannot be captured or verified without enabling Accessibility/VoiceOver GUI control).
- **Automated AX & live-region check (supporting evidence only, NOT V3 closure)**: Chromium `ego-browser` snapshot and DOM checks confirmed `role="status"` `aria-live="polite"` `#announcer` updates (`"3 dates shown for Grace Enough for Today"`, `"Sorted by title: a–z"`), `aria-sort="ascending"` on Table sort headings, and stable pill `aria-label` + `aria-expanded`.

### V3.4 Real Data with Long Histories — **Verified (read-only D1 aggregates + sanitized local reproduction)**

- **Production D1 (`sermon-bank`, `c7eff5f1-a439-4b3e-9f42-1d669a4f3812`, read-only aggregate `SELECT`s only; zero writes/preference changes)**:
  - 2 workspaces, 56 places, 425 sermons (0 archived), 425 preaching events (`334 exact`, `91 needs_review`, `0` unknown/year/month, `0` fallback events, `0` versions, `0` PDFs, max title length `61` chars).
  - Longest location history in production: **259 sermons / 259 preaching events** at one place (`max_repeats_one_sermon_one_place = 1`, `pairs_over_6_dates = 0`).
- **Staging D1 (`sermon-bank-staging`, read-only aggregate `SELECT`s)**: 6 workspaces, 60 places, 437 sermons, 440 events, max 259 sermons/events at one place.
- **Local sanitized reproduction**: Seeded `DatabaseMock` with 259 sermons at one place (`55 needs_review`, `204 exact`, 61-char title, 0 versions/PDFs) against `handleRequest` + `createApp`: mounted all 259 rows in `23 ms`, verified `1× here` plain pill opening `Needs review`, and verified `title-asc` sorting.
- **Note**: Multi-occasion expansion (`>6` dates) and PDF caveat rendering are exercised only by the 213-sermon / 14-date synthetic fixture (`Riverbend Chapel`), because production currently has `max_repeats = 1` and `0` PDFs.

---

## 4. V4 & V5 Status

- **V4 (Rico final design acceptance)**: **Pending**. Desktop (`v4-desktop-1440-compare.png`) and phone (`v4-phone-390-compare.png`) comparison files and reviewed SHA `d1f162097ca85f7e6530ba6940e4b859c66f647c` sent to `rico-mode`; delivery is not acceptance.
- **V5 (Merge / production deploy)**: **Unauthorized**.
