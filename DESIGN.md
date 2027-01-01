---
name: Sermon Bank
description: Private sermon library for Favor Church pastors. Calm green paper, plain words, side rail navigation.
colors:
  background: "#f8f9f5"
  paper: "#ffffff"
  panel: "#f1f5ed"
  ink: "#26392c"
  muted: "#526456"
  muted-original: "#5a6b5e"
  accent: "#476b51"
  accent-strong: "#335a3e"
  accent-soft: "#e9f1e7"
  line: "#dce5db"
  control-edge: "#7a8d7c"
  rail: "#f7f9f6"
  hover: "#e7efe4"
  accent-border: "#c5d9c5"
  good: "#25552f"
  good-bg: "#e3f1e3"
  warn: "#7a5410"
  warn-bg: "#faf4e7"
  danger: "#9b2c2c"
  danger-hover: "#7f2121"
  danger-bg: "#fbeeee"
  neutral-bg: "#eef1ec"
  search-mark: "#f6e3a1"
  skeleton: "#cbd8c7"
  shadow: "#24382a18"
  book-moss: "#42664f"
  book-night: "#2a4740"
  book-pine: "#587a63"
  book-sage: "#b5c9ae"
  book-clay: "#c9b7a0"
  book-linen: "#e6dac2"
  book-ribbon: "#c8a45c"
typography:
  page-title:
    fontFamily: "'Plus Jakarta Sans', Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.025em"
  settings-section-title:
    fontFamily: "'Plus Jakarta Sans', Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    letterSpacing: "-.02em"
  dialog-title:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
  section-heading:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.55
  small:
    fontSize: "13px"
  serif-original:
    fontFamily: "Georgia, 'Times New Roman', serif"
    fontWeight: 500
rounded:
  control: "6px"
  control-original: "9px"
  nav-item: "8px"
  card: "10px"
  card-original: "14px"
  dialog: "10px"
  dialog-original: "18px"
  menu: "12px"
  pill: "999px"
spacing:
  rail-collapsed: "64px"
  rail-expanded: "220px"
  page-max-side-rail: "1120px"
  page-max-top-bar: "1200px"
  top-bar-min-height: "58px"
  dialog-width: "520px"
  dialog-pad: "24px"
  dialog-pad-mobile: "18px"
  touch-target: "44px"
  dense-control: "42px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.accent-strong}"
  button-default:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    borderColor: "{colors.control-edge}"
    rounded: "{rounded.control}"
  button-default-hover:
    backgroundColor: "{colors.panel}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
  button-danger-hover:
    backgroundColor: "{colors.danger-hover}"
  input:
    backgroundColor: "{colors.paper}"
    borderColor: "{colors.control-edge}"
    rounded: "{rounded.control}"
    height: "44px"
  card:
    backgroundColor: "{colors.paper}"
    borderColor: "{colors.line}"
    rounded: "{rounded.card}"
  pill:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-strong}"
    rounded: "{rounded.pill}"
  dialog:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.dialog}"
    width: "{spacing.dialog-width}"
---

# Design System: Sermon Bank

This file describes the look that is live. It is not a redesign. Read it before you design or change a screen, and update it in the same pull request as any change to the look. Checked against the code on 2027-01-02 at main `01a5686`. Production was last deployed on 2026-12-20, minutes after that commit.

The tokens above describe the default side rail layout (layout A) and the top bar layout (layout C), which share one theme. The Original layout differs and is described in its own section.

| Token group | Source file |
|---|---|
| Base colors, Original layout values, book cover palette, tags, Recent sermons float, place page history | [public/assets/app.css](public/assets/app.css) |
| Layout A and C colors, fonts, rail, top bar, workspace bar, layout chooser | [public/assets/themes/layout.css](public/assets/themes/layout.css) |
| Page width, type scale, buttons, cards, view switch for Library, place page, sermon page | [public/assets/themes/browse.css](public/assets/themes/browse.css) |
| Forms, status pills, dialogs, Search, Settings, join and first-run pages | [public/assets/themes/other.css](public/assets/themes/other.css) |
| Sign-in card | `REDESIGN_SIGN_IN_CSS` in [src/auth/app.ts](src/auth/app.ts) |
| Layout names and default | [public/assets/js/layout.js](public/assets/js/layout.js) |

If a rule here conflicts with a newer instruction from Rico, his newer words win and this file is updated in the same pull request with the date and his words.

## Overview

A private library for pastors, used on phones and laptops. The app is a tool, not a landing page: dense where people scan, calm where they read, and plain everywhere. Navigation is Library, All Sermons, Search, Settings. Three layouts exist: "Default (side rail)" (A), "Top bar" (C) and "Original". A is the default for everyone without a saved choice. The choice is made only in account settings.

## Colors

Green-tinted neutrals with one green accent. Use the tokens, never new hex values.

- Ground is `background`, cards and dialogs are `paper`, quiet fills and default-button hover are `panel`, the selected or active fill is `accent-soft`.
- Text is `ink`. Secondary text is `muted`.
- `control-edge` is the border color for form controls and default buttons (3:1 contrast on paper, panel and background). `line` is for card edges and dividers.
- Status pills: good (`good` on `good-bg`), warning (`warn` on `warn-bg`), bad (`danger` on `danger-bg`), neutral (`muted` on `neutral-bg`). `warn` and `danger` are for real problems, not for gaps in the data (rule 3).
- Search matches in note snippets are marked with `search-mark`.
- The `book-*` colors are only for cover art, book spines and the logo mark.
- The layout theme repeats the base colors under other variable names (`--theme-*`, `--browse-*`, `--o-*`). Inside a layout rule use the layout's variable, not a hex value.

## Typography

Layouts A and C: Plus Jakarta Sans (weights 600 to 700) for page titles, Settings section titles and figures in tiles. Inter (400 to 700) for everything else. Both are self-hosted in `public/assets/fonts`. Body text is 15 px with line height 1.55. Long reading text is 16 px with a 68ch limit. Theme text is never smaller than 13 px. Titles wrap with `overflow-wrap: anywhere`. Use `tabular-nums` for counts and dates.

## Layout and breakpoints

- Layout A, 721 px and wider: a fixed left rail, 64 px wide with icons only, 220 px when expanded with icon and label. The expand button sits below the nav items. The page sits in one centred column of at most 1120 px.
- Layout A, 720 px and narrower: the rail becomes an icon top bar that never expands. If the icons do not fit they scroll inside the bar.
- Layout C: a sticky icon top bar, at least 58 px high. The page column is at most 1200 px.
- Above the page: the workspace bar with the workspace name as the first, linked crumb, the breadcrumbs, and the role pill on the same row (rule 9).
- 640 px and narrower is the phone layout for pages: cards run edge to edge, filters share one row, dialogs take the screen width less 16 px with 18 px padding. The place page also uses its phone header on any screen 520 px tall or less (rule 40).
- From 641 px up, history rows give the date and "PDF notes" their own columns (rule 36).
- On desktop the Library leaves room on the right for the Recent sermons float (rule 33).
- Touch targets are 44 px. 42 px is the floor only for dense inline controls such as search and sort inputs.

## Shape and depth

- Controls 6 px, nav items 8 px, cards and dialogs 10 px, menus 12 px, pills 999 px.
- Cards are flat: paper with a 1 px `line` border and no resting shadow. On hover or focus a card rises 2 px and gets the shadow `0 8px 24px` in `shadow`.
- Menus use `0 14px 40px` in `shadow`. Dialogs use a deeper two-layer shadow over a dark green backdrop with no blur.
- Floating UI (Recent sermons, hover tooltips, menus) uses `position: fixed` or `absolute` above the page and never reflows content (rule 18).

## Components

Use the shared pieces. Do not build a second version of a chooser, uploader, breadcrumb or filter row. The view code is in [public/assets/js/views](public/assets/js/views).

| Component | Look | States |
|---|---|---|
| Button, primary | `accent` fill, white text, 6 px, 44 px high, Inter 14 px weight 600 | Hover `accent-strong`. Disabled 55% opacity. No lift on hover. |
| Button, default | Paper, `ink` text, `control-edge` border | Hover `panel` fill and darker border. Pressed `hover` fill. |
| Button, quiet | No border or fill | Hover as default. |
| Button, danger | `danger` fill, white text | Hover `danger-hover`. |
| Icon button | 44 x 44 px, transparent border, with an aria-label | Hover `panel` fill. |
| Text field, select, textarea | Paper, `control-edge` border, 6 px, 44 px high, 15 px text. Label above, 14 px weight 600. Hint 13 px `muted`. | Invalid: `danger` border with a 1 px ring, and the error directly under the field. |
| Card | Paper, `line` border, 10 px. The whole card is one click target (rule 13). | Hover and focus as in Shape and depth. |
| Pill | `accent-soft` fill, `accent-strong` text, 999 px, 13 px weight 600 | Good, warning, bad and neutral variants. |
| Tag on a sermon | Solid pill whose name links to `#/all-sermons?tag=<name>`. A separate 44 px × button only where the person may remove it. | A Viewer gets the links only. |
| Suggested tag | Outlined pill with a + and a separate "Hide" word button (rule 25) | Applies only on + Add. |
| View switch | Icons for Covers, Quick rows and Table, each with an aria-label (rule 16) | The pressed one has the `accent-soft` fill and an `accent` underline. |
| Nav item | 42 x 42 px icon, 8 px, `muted` | Hover and current: `accent-soft` fill. Current also has a 3 px `accent` bar, on the left in A and at the bottom in C. |
| Dialog | Paper, 520 px wide, 24 px padding, 10 px, title Inter 20 px weight 600, 44 px close button. On phones the action row stays on one line and a long form gets a sticky footer. | Opens with a short rise (see Motion). |
| Toast | `ink` fill, white text, 10 px, centred 20 px above the bottom edge | Links and buttons inside are 44 px high. |
| Recent sermons float | Fixed panel on desktop, bottom sheet on phones (rules 17 to 20, 33, 34) | Open by default on desktop, closed on phones. The state is saved. |
| History row | Compact rows in one paper card (rules 36 to 39) | The count pill opens the dates in place. |
| Layout chooser | Cards in account settings | Only the chosen card is tinted. It has a heavier border and a "Selected" mark. Hover changes the border only, and only where a pointer can hover. |
| Loading | Skeleton bars in `skeleton` with a pulse. The first load shows the logo with a slow pulse. | Still when reduced motion is on. |
| Sign-in card | Paper card up to 408 px wide, 10 px, a `panel` band with the logo and a row of books, the title "Sermon Bank" at 28 px, one 48 px "Continue with Google" button in `accent` | Hover `accent-strong`. |

Lists of records in Settings (pending invitations, Trash) are cards on the paper token with 44 px actions and an error directly under the button that caused it. An email-status pill is neutral when mail was not sent by setting (off, suppressed) and red only when sending failed. Delete is not a page button: it sits in a collapsed group at the foot of the Edit sermon window, behind a confirmation whose safe button has focus (the same pattern as rule 35's tools). Docs & Privacy opens as a modal from the sermon page, not as a Settings section. Tag links were added on 2026-12-13 from a review finding, not from a Rico correction.

Logo: the book-shelf mark in `public/assets/icon.svg`. It keeps its own proportions and is never stretched or cropped. Rico 2026-12-26: "This is forbidden for our logo".

## Motion

Short and functional. Color and border changes take .15s. The rail width takes .18s. Cards move over .2s. A dialog rises 14 px and fades in. Under `prefers-reduced-motion: reduce` every animation and transition is off (`app.css`).

## Dark mode

There is none. The app declares `color-scheme: light` in `app.css` and `public/index.html`.

## The Original layout

Opt-in from account settings. Only `app.css` applies, because every rule in `themes/` is scoped to layouts A and C. It differs in these ways: system sans font with Georgia for the brand name, dialog titles and cover text. Controls 9 px, cards 14 px, dialogs 18 px and 600 px wide. Buttons are 42 px high and rise 1 px on hover. Cards have a soft resting shadow and rise 5 px on hover. Secondary text is `muted-original`. The header is a sticky bar with a blurred white background. New work is designed in layout A first and must still work in Original.

## Words and labels

Plain and literal. The rules are 1 to 4 below. Words the app uses: "workspace" (never "archive" for the container), "Library", "All Sermons", "Search", "Settings", "Add preaching", "Edit location", "Recent sermons", "Preaching history", "Last preached", "PDF notes", "Covers", "Quick rows", "Table", "Show more", "+ Add" and "Hide" for suggested tags. Roles are Owner, Admin, Editor and Viewer.

## Do's and Don'ts

### UX rules (from Rico's corrections)

Each rule has its date, and Rico's words where they were recorded. The numbers are stable: code comments and docs refer to them.

**Copy**
1. Plain, literal wording. No taglines or poetic lines. Rico 2026-11-22: "More straightforward language in sermon bank please: remove the 'Every message, kept and found' for example."
2. Say "workspace", never "archive", in every label and message. Rico 2026-11-22: "Change word 'archive' to 'workspace'".
3. Neutral wording for gaps. Use "Recent sermons" and "Last preached 12 days ago", never "Last weekend missing" or other negative notes. Rico 2026-12-07.
4. Never truncate a sermon title in a list, card, tooltip or float. Wrap it. Decorative cover art text (book spines, cover series label) may clamp. In the Recent sermons list each row also shows the church and location. Rico 2026-12-07.

**Navigation and layout**
5. Left side rail is the default for everyone without a saved choice. Rico 2026-11-23: "Make sure side rail is default setting for all."
6. The rail expands and collapses with the standard panel-left icon, and the toggle sits below the nav items, not in the header. Rico 2026-12-03: "also keep the expand / collapse button below the left nav, not on top."
7. A top bar never expands. It scrolls horizontally or uses a mobile-friendly form. Rico 2026-12-03.
8. No top-bar layout switch icon in the nav. The layout choice lives only in account settings. Rico 2026-12-07.
9. Breadcrumbs sit on the same row as the workspace title. The workspace title replaces "Library" as the first, linked crumb, and the role stays visible on that row. Rico 2026-12-07.
10. Library is the locations view, so there is no separate "Locations" menu item. The navigation is Library, All Sermons, Search, Settings (Rico 2026-12-07, docs/specs/sermon-bank-pilot.md section 1). The All Sermons item opens the All Sermons page: a sortable list and a timeline, with tag chips to filter (built from the prototype in decision #56, docs/specs/sermon-bank-pilot.md section 4). Rico 2026-12-07.
11. Editing a sermon happens inside the Library, never by jumping to Settings. Rico 2026-12-03.
12. In a blank workspace the left button adds a location and the right button adds a sermon. Rico 2026-12-03.
13. A whole card is one click target for its primary action. Inner buttons and links stay usable above it. Rico 2026-12-07.

**Mobile**
14. Tight spacing: cards edge to edge with normal card padding, no extra gutters. Rico 2026-12-07.
15. Filters stay compact: continent, country and city share one line or one popover, never one full-width select per line. Sort and "Include archived" fold into the same control. Cards must not fall below the fold on a 390 px phone. Rico 2026-12-05, repeated 2026-12-07.
16. View switches (Covers, Quick rows, Table) are icons, not text tabs. Give each an aria-label (accessibility requirement, not Rico's words). Rico 2026-12-05: "make sure covers, quick rows, tables are icons."
17. A floating panel is closed by default on mobile and open by default on desktop. Open state saves to localStorage. Rico 2026-12-07.

**Floating UI**
18. Expanding a floating card overlays the page. It never pushes or reflows layout. Rico 2026-12-07.
19. A floating list shows a small first batch with a "Show more" control and lazy loading, not a fixed cap. Rico 2026-12-07.
20. Hovering a location card shows its three latest sermons in a tooltip and mutes the other entries in the floating list. It also works on keyboard focus and tap. Rico 2026-12-07.

**Forms and choosers**
21. Location and sermon choosers are search-as-you-type pickers with a row per item showing icon and name. Keep "No location" and "Add a new location…" in the location picker. A native select is not acceptable for these. Rico 2026-12-07. Extending this to other long lists is a recommendation, not a stated correction.
22. A sermon chooser shows full title plus where and when it was last preached and the preaching count, so same-titled sermons can be told apart. Closest and recent matches come first. Rico 2026-12-07.
23. Every file uploader is a styled drop zone or button with a filename chip and replace/remove. Never the raw browser "Choose File / No file chosen". Rico 2026-12-07.
24. Make adding easy: prefill what is known (last-used location, most recent Sunday), hide the rest under "More details", remove fields the server can detect. A typed title that matches an existing sermon links to it with a visible "Adding to" line and an undo. Rico 2026-12-07: "I want it to be as easy as possible to add new preachings."
25. Generated tags are suggestions. They show as outlined pills and apply only when an Owner, Admin or Editor clicks + Add, and they can be hidden. Scripture is detected from notes and the owner can correct it on the sermon page. Rico 2026-12-07; suggestions opt-in per Rico 2026-12-11 ("Keep Add click").
26. Archived items are excluded by default with a switch to include them. Rico 2026-12-03.

**Behavior**
27. Save every view choice (theme, layout, view mode) to the account and to localStorage. Rico 2026-11-23: "can you make sure that the user's choice of view be saved to their settings persistently both in local browser?"
28. Search returns locations and sermons together, grouped, and a separate toggle switches between locations-only and everything. Rico 2026-12-05 and 2026-12-07. Since Phase B the Search page has four scope chips (Places, Sermons, Note text, Everything) and the quick filter on Library and All Sermons keeps the jump to "search everything" (docs/specs/sermon-bank-pilot.md section 4).
29. Covers load fast: eager for the first row, lazy below the fold, sized thumbnails. Rico 2026-12-05.
30. Anything that needs a person to fill gaps (low-confidence locations) shows in an action list, not a silent default. Rico 2026-12-05.
31. Every button in the phone title row is the same 44 px height, and the phone title row has no icon whose meaning is unclear (New location left it; it stays in Add preaching and in the Library header). Why: "equalize height of all buttons please, especially map icon button (why is it there)?" Rico 2026-12-07.
32. Nav icons depict the thing: Library is books on a shelf, Search is a list with a magnifier. No generic grid of boxes. Why: "ca it not be four boxes and search? come up with better icons" Rico 2026-12-07.
33. On desktop the Recent sermons float never covers the page: the Library leaves room on its right for the float (open or minimized), and the toolbar wraps to a second row rather than squeezing. Why: it covered the toolbar and Add preaching at 1655px. Rico 2026-12-07.
34. On a phone only one "Recent sermons" bar exists: while its sheet is open the collapsed bar under it is hidden and the sheet sits on the screen edge. Why: a second bar showed under the open sheet. Rico 2026-12-07.
35. The Library place page keeps its production layout (header card with thumbnail, name, city, Edit location and Add preaching, the stats row, Preaching history) and carries no place tools itself. All place tools live in the Edit location modal as collapsible disclosure sections (a heading button with aria-expanded, keyboard operable): details (name, thumbnail) open at first, aliases (list, add, remove) and "Merge into another place" (pick the place, the existing impact preview, confirm) closed at first. Only Owner, Admin and Editor see Edit location, so a Viewer sees the page without it. There is no separate Locations admin screen. Add location stays in the Library header and the blank-workspace empty state. Old #/locations addresses are replaced (never pushed), and a merged place's address opens the survivor. Why: "the Library place page keeps today's prod layout unchanged ... No place tools appear on the page itself. All place tools live in the existing Edit location modal" and "collapsible disclosure sections ... details starts open, aliases and merge start closed" Rico 2026-12-09, replacing 2026-12-07 ("place management (edit name, thumbnail, aliases and merge) moves onto each place page in the Library, with no separate admin screen").
36. History lists use compact rows: one paper card, rows divided by a hairline with no gaps, no chevron column and no dash or "No version" placeholders. A row is a 36 x 38 cover, the title (wraps, never truncated) and one detail line with the latest date here, the Scripture (a reference never breaks inside itself) and "PDF notes"; from 641 px up the date and "PDF notes" get their own columns. The whole row opens the sermon. Why: a location's history showed no full row on a 390 px phone and 0 to 1 rows per screen; the compact pattern shows 6 at the top and 11 to 12 while scrolling (Gold Stamp r1, docs/prototypes/compact-history, Rico 2026-12-13).
37. The count pill ("3×", "3× here" from 641 px up and on Covers) is the way into a sermon's dates at a place (R2). It is a separate button beside the row link, 44 px or more to touch, with aria-expanded and a name that does not change when it opens; it opens the dates in place, newest first, six at a time behind "Show N more dates", and ends with the PDF caveat when a PDF is stored. Every preached row has it, "1×" included (plain, not tinted). Why: the figure and the control are the same idea, and one way in for every row keeps the dates and versions one press away (R2 of the Gold Stamp, Rico 2026-12-13).
38. A place page's sort is saved like its view (R4): one choice (`historySort`) shared by Covers, Quick rows and Table, kept across places, a visit to a sermon and a reload, written to the account and to localStorage like rule 27, and back to newest first on Clear all or Reset views. It is not the Library's `sort`. Why: a sort that resets on every visit is set again on every visit (R4 of the Gold Stamp, Rico 2026-12-13).
39. In Table the Sermon, Latest date and Times here headings are sort buttons with aria-sort, in step with the sort select; pressing the active heading reverses it (R3). Why: a table reader sorts from the column they are looking at, and the select stays the one place that names all six orders (R3 of the Gold Stamp, Rico 2026-12-13).
40. On a phone (640 px and narrower, or any screen 520 px tall or less) the place page header gives its height to the list (R1): the location card on one line with 44 px icon buttons for Edit location and Add preaching (names and tooltips kept), the three totals on one line ("Last preached" left out when nothing here is dated), the view switch beside the "Preaching history" heading, and one row with search and a sort button that opens the "Sort and filter" sheet. Why: the header pushed the first row to y = 703 of an 844 px screen; compacted, the list starts at y = 372 (R1 of the Gold Stamp, Rico 2026-12-13).

### Don'ts

- No marketing-site patterns (hero per screen, taglines, decorative captions under visuals).
- No new colors, radii or shadows outside the tokens above.
- No motion that ignores `prefers-reduced-motion`.
- No icon-only control without an aria-label and a visible focus ring in `--focus` (`accent-strong`).
- No stretched, cropped or recolored logo.

## Known differences

Where the live app shows two looks for the same thing. The rule is what new work follows. These are recorded, not fixed here.

| Where | What it shows | The rule |
|---|---|---|
| Original layout | 9, 14 and 18 px corners, Georgia titles, 42 px buttons, cards that rise 5 px | Layouts A and C, as in the tokens. A is the default (rule 5). |
| Place page count line (`.ch-count`) and the sign-in card | Secondary text in `muted-original` `#5a6b5e` | `muted` `#526456` in layouts A and C. |
| Focus ring | 3 px in `app.css`, 2.5 px on Search, Settings and dialogs (`other.css`), 2 px on the rail and the Recent sermons float. The sign-in card uses blue `#1d5fa8`. | 3 px in `--focus`, as in Don'ts. |
| Rail and top bar | Nav items are 42 x 42 px. The avatar, the workspace switcher and Sign out are 36 px high. | 44 px touch targets. |
| Recent sermons float on desktop | Header buttons are 28 x 28 px, and the heading is Georgia in every layout. They are 44 px on phones. | 44 px touch targets, and Inter in layouts A and C. |
| All Sermons tag chips in rows and timeline entries | 32 px tall with a 44 px touch area. The chips in the tag bar are 44 px. | 44 px touch targets. The touch area meets it. |
| All Sermons List and Timeline switch | An icon with a visible word | Rule 16: view switches are icons. Rico has not said which wins here. |
| All Sermons on a phone | Sort and "Include archived" stay visible on one row | Rule 15: they fold into one control. Rico has not said which wins here. |
| Place page search field on a phone | 14 px text, which can make iOS zoom on focus. Held for the next design round on 2026-12-13. | 16 px for phone inputs, as in the sort sheet. |
| Search field clear control | The browser's own control, drawn in blue (from the Phase B search QA note, not checked again) | Token colors only. |
| `src/auth/app.ts` | An older sign-in style (`SIGN_IN_CSS`, Georgia) is still in the file beside the live one. | The live card described under Components. |

## Not verified

- The signed-in screens were not opened in a browser for this check: the test browser had no session on production or staging. Values for them come from the code. The sign-in card was read live on production on 2027-01-02.
- That production runs exactly main `01a5686` is taken from the deploy time (2026-12-20, minutes after the commit), not from a byte comparison of the served files.
- Colors inside the cover art and icons (SVG fills in the view code) were not listed or checked.
- The exact values of the Recent sermons float, tooltips and the Docs & Privacy modal are not in the tokens. Read them in `app.css` and `themes/other.css` before changing those parts.
- Which focus ring width Rico prefers was never stated. The 3 px rule comes from this file's earlier version.
