# UI behaviour: Add preaching, sermon choosers and the sermon page

Build notes for the easy Add preaching flow once it runs on the real APIs. The visual design is in `docs/ui.md`; this file records what the client does with the server.

## Add preaching

- **Title.** The title field matches the typed text against the workspace's sermons. A near-exact match shows "Adding to: <sermon>" and saving attaches the preaching to that sermon. No match creates a sermon from the title. **Different sermon** drops the link (and keeps it dropped while typing), so saving creates a sermon or the person picks another one from the list. Saving waits for the sermon list to arrive, so a title that matches is never saved as a duplicate. If the list cannot be loaded the form says so and saving adds a new sermon.
- **Location.** The prefill is the location this person last logged a preaching at in this workspace (`GET /places/last-used`). It fills in after the form opens and never replaces a location the person has already chosen. An explicit location context (a location page, or No location) is kept and the server is not asked.
- **Date.** The prefill is the most recent Sunday in Asia/Manila: today when today is Sunday there, otherwise the Sunday before. The app clock is the Manila calendar day, not the browser's.
- **Notes.** Notes upload through `POST /events/:eventId/notes` after the preaching exists, one at a time and in the order added: files and pasted text as raw bodies, Google links as JSON. They are notes, not versions.
- **Retry safety.** Each queued note gets its own random `Idempotency-Key` the first time it is uploaded and keeps it for every retry. If the server stored a note but the answer was lost, Retry sends the same key and the server returns the note it already has, so nothing is added twice.
- **Google Drive.** The Drive control is on only when the workspace flag is on and the page has a real picker adapter (`features.pickDriveFile`). Without an adapter it stays off with a reason; the form never invents a Drive file.
- **A note that fails.** The preaching stays saved. The dialog stays open, locks the preaching's own fields, lists each note that did not upload with its reason, and Save becomes **Retry failed notes**. Retrying uploads only what is left and never logs the preaching or creates the sermon again. Removing the failed notes turns the button into **Finish**. Closing early keeps the preaching and says how many notes did not upload.

## Sermon choosers

Add preaching, Merge into and Docs & Privacy list sermons from one endpoint, `GET /sermon-choices` (any member, this workspace only, archived included unless `archived=exclude`). Each row carries the title, series, Scripture, tags, preaching count, version count and the latest dated preaching (date, precision, place). Choosers open with the library list for a first paint and swap to the endpoint's list when it arrives. These three are the only sermon choosers: there is no separate Move flow (a preaching is never moved to another sermon), so there is no move chooser to capture.

## Sermon page

- Owners see an **Edit Scripture** action for the detected Scripture, which sends only `scripture_references` to `PATCH /sermons/:id`. Everyone else sees the same chips without it. This is presentation: the API still decides who may write.
- Tags under the title are links to All Sermons filtered by that tag (Phase B). Owner, Admin and Editor remove tags in the sermon's Tags section (docs/ui.md), not on the chips under the title. An earlier Owner-only remove control on those chips was dropped when Phase B merged, so there is one place to remove a tag.

## Preview states for review captures

`scripts/theme-preview.mjs` states used to capture the flows above (`?preview_proto=<state>`): `docs-picker-open` (the sermon chooser in Docs & Privacy, open on same-title results), `easy-add-integrations-enabled` (Add preaching with the Google Docs link and Drive picker entries on), `easy-add-gdoc-added` (a Google Docs link added and shown as a note row), `easy-add-drive-picked` (the stubbed Drive picker's file shown as a note row; preview never calls Google), `sermon-owner-tags` and `sermon-owner-scripture-edit` (the owner's tag controls, and the Edit Scripture dialog open).
