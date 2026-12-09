# Phase B visual evidence

The complete capture index and one-line descriptions are in [captions.md](captions.md). Feature images are from the fictional theme preview at composed commit `7aa970b497516979912c792e722bf2152307f6e9`; staging sign-in could not be automated because a synthetic staging account and session were not supplied and the seed script does not create them. The staging boot splash is captured directly, and the before splash comes from the theme preview at main `852e122`. No Favor Church pilot workspace was opened or changed. The deployment and health check are in [staging.md](staging.md).

## Pre-capture impeccable finish review

An independent read-only reviewer inspected the required representative Phase B screens at 1280×800 and 390×844 against DESIGN.md before these captures: navigation, place page and tools, list and filtered timeline, tag editor, four Search scopes and highlighted snippet, invitations and copy-link fallback, delete, Trash, PDF retry, import template and review, first-run steps and the loading logo. Fonts and dialog animations were settled. This was a rendered visual pass, not an exhaustive interaction, role, keyboard or browser test.

- **F1 — open, T7 owner:** At 1280 px, Import Review compresses the Row, Sermon and Actions columns so titles and button labels wrap letter by letter. See [import-review-owner-1280.png](import-review-owner-1280.png). This violates the readable title and control layout in DESIGN.md. Send to T7 for repair before sign-off; source is outside T9 scope.

These screenshots are held for Rico's own sign-off. They are not approval to merge or deploy to production.

## Loading splash captures

- [logo-splash-before-1280.png](logo-splash-before-1280.png): 1280px local theme preview of main `852e122` — the production-era text loading splash before Phase B.
- [logo-splash-after-1280.png](logo-splash-after-1280.png): 1280px staging boot HTML — Phase B replaces the text splash with the centered logo, shown mid-animation.
- [logo-splash-after-reduced-1280.png](logo-splash-after-reduced-1280.png): 1280px staging boot HTML with reduced motion — the Phase B logo remains static instead of pulsing.
- [logo-splash-before-390.png](logo-splash-before-390.png): 390px local theme preview of main `852e122` — the production-era text loading splash before Phase B.
- [logo-splash-after-390.png](logo-splash-after-390.png): 390px staging boot HTML — Phase B replaces the text splash with the centered logo, shown mid-animation.
- [logo-splash-after-reduced-390.png](logo-splash-after-reduced-390.png): 390px staging boot HTML with reduced motion — the Phase B logo remains static instead of pulsing.
