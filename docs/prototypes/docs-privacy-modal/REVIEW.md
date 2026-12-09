# Review: Docs and privacy modal prototype

Prototype: `index.html` (fictional data, theme A tokens copied from `public/assets/app.css` and `themes/layout.css`). Checked in Chrome at 1280 px and in a 390 px frame.

## ui-ux-pro-max self-critique (against DESIGN.md by rule number)

| Check | Result |
|---|---|
| Rule 2 (say "workspace") | Pass. Intro says "files stay in this workspace". |
| Rule 3 (neutral gaps) | Pass. Not indexed and Revoked use the neutral pill. Only Failed uses the danger style, and it is a real error. |
| Rule 4 (never truncate titles) | Pass. File names wrap with `overflow-wrap: anywhere`. |
| Rule 14 (tight phone spacing) | Pass. Cards run edge to edge, sheet padding is 18 px. |
| Rule 23 (uploader) | Pass. Styled drop zone, then a filename chip with Replace and Remove. No raw file input. |
| Rules 8, 11 (nav, edit in place) | Pass. Docs and Privacy is gone from Settings and opens from the sermon. |
| Touch targets 44 px | Found small buttons at 38 px (`btn-sm`). Fixed: `.btn` keeps `min-height: 44px` for all sizes. |
| Contrast / focus | Pills reuse the app's pill colors. Focus ring is the 3 px `--focus`. Close is icon-only with `aria-label`. |
| Reduced motion | Pass. Animations are disabled under `prefers-reduced-motion`. |

## impeccable finish-reviewer pass

- Radii: theme A values only (6 px controls, 10 px cards and dialogs). No new colors or shadows; the dialog shadow is the app's.
- Phone: at 720 px and below the dialog is a bottom sheet, full width, with the header (and its 44 px close button) sticky and the Done button pinned in the footer. No horizontal scroll at 390 px. A first capture in a 500 px window cropped content; the 390 px frame check is clean.
- Hierarchy: one primary action per view (Done, Add version). Per-version actions are default or quiet buttons.
- Fixed: Add PDF version in the list header was a primary-looking control; now a default button so Done stays the only primary.
- No marketing patterns, taglines or decorative captions. The view switch at the top of the page is prototype scaffolding, not app UI.
- Open for Rico: fonts are not embedded (the file is self-contained), so it shows the Inter/system fallback outside the app.
