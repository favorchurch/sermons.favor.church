# Review: Docs and privacy modal prototype

Prototype: `index.html` (one self-contained file, fictional data). Source: `f3aaf94` (prototype run 3df65799), updated where Phase B (run ca03a333, main `a271cd5`) changed the sermon detail or Settings look.

## Changes from f3aaf94

- **Side rail (DESIGN 5, 6, 10, 32):** Library, All Sermons, Search, Settings, with the app's own glyphs from `covers.js`. The expand/collapse toggle sits below the nav and works (220 px expanded, labels shown). Phone shows one icon row. Locations is gone.
- **Settings nav:** People & Access, Import Review, Trash, Workspace, and Layout in the theme A left column. Docs & Privacy is removed, as the brief asks. The old "Profile" tab was not in the app (`SETTINGS_SECTIONS` in `router.js`), so it is gone.
- **Sermon detail:** scripture chips and tag chips. A tag name links to `#/all-sermons?tag=<name>`. A Tags section shows solid pills with Remove and suggestions with Add and Hide (`tag-editor.js`, Phase B). Versions list with status pills, then the "Manage documents and privacy" link.
- **Dialog (other.css, theme A):** 520 px wide, 10 px radius, 1 px line border, the theme shadow, scrim `rgba(22, 37, 27, .52)` with no blur, dialog pills at 13 px / 600 on the active tint, title in Inter 600 at 20 px. On phones: 8 px gutters and a 14 px radius (app.css 720 px rule), with the header and close control fixed above the scrolling body.
- **Cards:** theme A panel (paper, 1 px line, 10 px radius, no shadow). The card shadow from f3aaf94 is removed because it is not a theme token.
- **Buttons:** theme A metrics (6 px radius, 0 18 px padding, 14 px / 600). Small buttons stay at 44 px, not the theme's dense 36 px, per DESIGN 44 px targets.

## Token audit

- Every hex colour in `index.html` appears in `app.css` or a theme file. No new colours.
- rgba values are the dialog shadow and the scrim, both from `other.css`.
- Radii in use: 4 px (focus ring, app.css), 6, 8 (rail links, theme A), 10 (cards, dialog, file drop), 14 (phone dialog, app.css), 999 (pills).
- Shadows: the rail's active inset bar and the theme A dialog shadow only.
- Dead CSS removed: `.sr-only`, the `--shadow` variable, and inline styles.

## ui-ux-pro-max self-critique (skill checklist)

| Check | Result |
|---|---|
| Text contrast 4.5:1 | Pass. Lowest text pair is 5.56:1 (muted on neutral pill). Muted on paper 6.33:1. Danger on paper 7.53:1. |
| Control borders 3:1 | Pass. `--control-edge` on paper 3.54:1. |
| Focus visible | Pass. Global 3 px `--focus` outline on every control. |
| Touch targets 44 px | Pass for buttons, icon buttons, tag buttons, chip links (44 px with `::after`), and phone rail links. Desktop rail links are 42 px, the theme A value (layout.css). Dismissed, see below. |
| Icon-only controls labelled | Pass. Close, remove tag, add and hide tag, rail toggle, and rail links all have `aria-label`. |
| Reduced motion | Pass. Animations and transitions are off under `prefers-reduced-motion: reduce`. |
| No emoji, SVG icons, no scale on hover | Pass. |
| Pointer cursor on clickables | Pass. |
| No horizontal scroll at 390 px | Pass, measured. The masking `overflow-x: hidden` on body is removed, so the measurement is real. |
| Phone input font size (16 px) | Low, fixed. Inputs were 15 px, which makes iOS zoom on focus. Now 16 px at 720 px and below. |

Dismissed:
- Body text is 15 px. The skill suggests 16 px on mobile, but DESIGN.md typography sets body at 15 px, so DESIGN wins.
- No focus trap. The prototype dialog is a `div` with `aria-modal`. The app opens dialogs with native `showModal()` (`public/assets/js/dom.js:91`), which traps focus and makes the page inert. Production gets this from the platform.
- Decorative chip borders (`#c5d9c5`, 1.41:1 against the page). They are the theme token and not the only signal; the chip text carries meaning.

## impeccable finish-reviewer pass

One read-only pass by the `impeccable-finish-reviewer` agent against DESIGN.md and the theme tokens, on the first build. It returned seven items. Each was checked against source before changing anything, and all seven are fixed:

1. Scrim: theme A `.dialog::backdrop` is `rgba(22, 37, 27, .52)` with no blur. Applied.
2. Dialog pills: theme A `.dialog .pill` is 3 px 10 px, 13 px / 600, active tint, `--accent-border` edge. Applied, with the state colours kept (neutral uses the neutral tint).
3. Dialog title: theme A `.dialog-head h2` is Inter 600 20 px, `-.01em`. Applied (DESIGN typography allows Plus Jakarta Sans only for page titles).
4. Library glyph: replaced with the app's books-on-shelf glyph (DESIGN 32).
5. Rail toggle (DESIGN 6): added below the nav, with `aria-expanded`, `aria-controls`, and a working expand and collapse.
6. Tag links: now `#/all-sermons?tag=trust` and `#/all-sermons?tag=storms` (DESIGN, Components).
7. Overflow: removed `overflow-x: hidden` from body and measured instead (see below).

The reviewer's pass ran on the first build. It was not re-run after the fixes.

## Scripted checks (headless Chrome 158)

- **Behaviour: 22 of 22 pass.** Done closes; open shows the modal with focus on Close; Add PDF version shows the form; Escape from the form returns to the list with focus on Add PDF version; Cancel returns to the list; Escape from the list closes and returns focus to the opener; scrim click closes; click inside keeps it open; file drop shows the chip, and Remove restores the drop zone; a double Escape closes from the form; the rail toggle sets and clears `data-rail` and `aria-expanded`; Settings nav and the rail Settings link both open Settings; the Library link is current on the detail view.
- **Overflow:** 1280 px desktop 1280/1280 in every state. 390 px phone 390/390 in detail, modal, add, and Settings.
- **Console errors:** 0 in all five states.
- The behaviour script is in `.scratch/T1/variants/` and is not committed.

## Screenshots (OFFICE_ARTIFACTS/, untracked)

- Desktop, 1280 px wide: `desk-detail.png`, `desk-modal.png`, `desk-add.png`, `desk-settings.png`, `desk-rail-expanded.png`.
- Phone, 390 px wide: `m390-detail.png` (1400 px tall), `m390-modal.png`, `m390-add.png`, `m390-settings.png` (844 px tall).
- Phone frames render a 390 px iframe inside a 500 px window, since headless Chrome cannot go below 500 px, then crop to 390 px.

## Open for review

- Fonts are not embedded. Outside the app the file falls back to Inter or the system font.
- Index, Send a reminder, Remove, Add version, Add tag and Hide are not wired. The modal is a visual mock; the rail toggle and the dialog open, close and focus behaviour are wired.
- The Docs & Privacy hint under Settings is prototype commentary, not app copy.
