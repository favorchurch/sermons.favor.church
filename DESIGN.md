---
name: Sermon Bank
description: Private sermon library for Favor Church pastors. Calm green paper, plain words, side rail navigation.
colors:
  background: "#f8f9f5"
  paper: "#ffffff"
  panel: "#f1f5ed"
  ink: "#26392c"
  muted: "#526456"
  accent: "#476b51"
  accent-strong: "#335a3e"
  accent-soft: "#e9f1e7"
  line: "#dce5db"
  control-edge: "#7a8d7c"
  warn: "#7a5410"
  warn-bg: "#faf4e7"
  danger: "#9b2c2c"
  danger-bg: "#fbeeee"
  rail: "#f7f9f6"
typography:
  page-title:
    fontFamily: "'Plus Jakarta Sans', Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.025em"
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
  serif-original:
    fontFamily: "Georgia, 'Times New Roman', serif"
    fontWeight: 500
rounded:
  control: "6px"
  control-original: "9px"
  card: "10px"
  card-original: "14px"
  dialog: "10px"
  dialog-original: "18px"
  pill: "999px"
spacing:
  mobile-gap: "12px"
  card-body-mobile: "10px 12px 12px"
  dialog-pad: "24px"
  dialog-pad-mobile: "18px"
  touch-target: "44px"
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
    textColor: "{colors.accent-strong}"
    rounded: "{rounded.control}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
  input:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "44px"
  card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.card}"
  pill:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-strong}"
    rounded: "{rounded.pill}"
---

# Design System: Sermon Bank

Tokens describe the default side rail layout (theme A, shared by the top bar theme C). The Original theme differs: system sans stack plus Georgia, 9 px controls, 14 px cards, 18 px dialogs (14 px on phones). Tokens come from `public/assets/app.css`, `themes/layout.css`, `themes/browse.css` (card and control radii) and `themes/other.css` (dialog radius) as shipped on 2026-12-07. The rules below are Rico's corrections to earlier UI work. Each rule has the reason and date. If a rule here conflicts with a newer instruction from Rico, his newer words win and this file gets updated in the same PR.

## Overview

A private library for pastors, used on phones and laptops. The app is a tool, not a landing page: dense where people scan, calm where they read, and plain everywhere. Default layout is the left side rail (theme A). Themes C (top bar) and Original are opt-in from account settings.

## Colors

Green-tinted neutrals with one green accent. Use the tokens, never new hex values. `--control-edge` is the only border color for form controls (3:1 contrast). `--warn` and `--danger` are for real problems, not for gaps in the data (see Copy).

## Typography

In themes A and C: Plus Jakarta Sans for page titles, Inter for everything else, self-hosted. The Original theme uses the system sans stack with Georgia headings. Titles wrap with `overflow-wrap: anywhere`. Use `tabular-nums` for counts and dates.

## Layout

Left side rail by default. Cards run edge to edge on phones with normal card padding. Filters share one row where they fit. Interactive targets are 44 px by default; 42 px is the floor only for dense inline controls such as search and sort inputs.

## Elevation & Depth

Flat paper cards on the `--background` ground with a soft green shadow. Hover lifts a card by 5 px and deepens the shadow. Floating UI (Recent sermons, hover tooltips, menus) sits above the page with `position: fixed` and never reflows content.

## Shapes

6 px controls, 10 px cards and 10 px dialogs in themes A and C (9, 14 and 18 px in the Original theme, 14 px dialogs on phones), pills for counts and tags. One button style per role: primary, default, quiet, danger.

## Components

Use the shared pieces. Do not build a second version of a chooser, uploader, breadcrumb or filter row. A tag on a sermon is a solid pill (with a × only where the person may remove it) and a suggested tag is an outlined pill with a + and a separate "Hide" word button, so the two are never confused and Hide is never mistaken for the × that removes a tag. A tag name, in the sermon header and in the Tags section, is a link to `#/all-sermons?tag=<name>`; the × stays a separate 44 px button beside it, and a Viewer gets the links only. Added 2026-12-13 from review finding F12, not a Rico correction.

Lists of records in Settings (pending invitations, Trash) are cards on the paper token with 44 px actions and an error directly under the button that caused it. An email-status pill is neutral when mail was not sent by setting (off, suppressed) and red only when sending failed. Delete is not a page button: it sits in a collapsed group at the foot of the Edit sermon window, behind a confirmation whose safe button has focus (the same pattern as rule 35's tools).

## Do's and Don'ts

### UX rules (from Rico's corrections)

**Copy**
1. Plain, literal wording. No taglines or poetic lines ("Every message, kept and found" was removed). Rico 2026-11-22.
2. Say "workspace", never "archive", in every label and message. Rico 2026-11-22.
3. Neutral wording for gaps. Use "Recent sermons" and "Last preached 12 days ago", never "Last weekend missing" or other negative notes. Rico 2026-12-07.
4. Never truncate a sermon title in a list, card, tooltip or float. Wrap it. Decorative cover art text (book spines, cover series label) may clamp. In the Recent sermons list each row also shows the church and location. Rico 2026-12-07.

**Navigation and layout**
5. Left side rail is the default for everyone without a saved choice. Rico 2026-11-23.
6. The rail expands and collapses with the standard panel-left icon, and the toggle sits below the nav items, not in the header. Rico 2026-12-03.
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
16. View switches (Covers, Quick rows, Table) are icons, not text tabs. Give each an aria-label (accessibility requirement, not Rico's words). Rico 2026-12-05.
17. A floating panel is closed by default on mobile and open by default on desktop. Open state saves to localStorage. Rico 2026-12-07.

**Floating UI**
18. Expanding a floating card overlays the page. It never pushes or reflows layout. Rico 2026-12-07.
19. A floating list shows a small first batch with a "Show more" control and lazy loading, not a fixed cap. Rico 2026-12-07.
20. Hovering a location card shows its three latest sermons in a tooltip and mutes the other entries in the floating list. It also works on keyboard focus and tap. Rico 2026-12-07.

**Forms and choosers**
21. Location and sermon choosers are search-as-you-type pickers with a row per item showing icon and name. Keep "No location" and "Add a new location…" in the location picker. A native select is not acceptable for these. Rico 2026-12-07. Extending this to other long lists is a recommendation, not a stated correction.
22. A sermon chooser shows full title plus where and when it was last preached and the preaching count, so same-titled sermons can be told apart. Closest and recent matches come first. Rico 2026-12-07.
23. Every file uploader is a styled drop zone or button with a filename chip and replace/remove. Never the raw browser "Choose File / No file chosen". Rico 2026-12-07.
24. Make adding easy: prefill what is known (last-used location, most recent Sunday), hide the rest under "More details", remove fields the server can detect. A typed title that matches an existing sermon links to it with a visible "Adding to" line and an undo. Rico 2026-12-07.
25. Generated tags are suggestions. They show as outlined pills and apply only when an Owner, Admin or Editor clicks + Add, and they can be hidden. Scripture is detected from notes and the owner can correct it on the sermon page. Rico 2026-12-07; suggestions opt-in per Rico 2026-12-11 ("Keep Add click").
26. Archived items are excluded by default with a switch to include them. Rico 2026-12-03.

**Behavior**
27. Save every view choice (theme, layout, view mode) to the account and to localStorage. Rico 2026-11-23.
28. Search returns locations and sermons together, grouped, and a separate toggle switches between locations-only and everything. Rico 2026-12-05 and 2026-12-07.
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
- No icon-only control without an aria-label and a visible focus ring (3 px, `--focus`).
