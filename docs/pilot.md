# Pilot review guide (staging)

For the person reviewing Sermon Bank at **https://sermons-preview.favor.church**. Current source permits Google sign-in and explicit workspace creation by any verified Google account; workspace content remains private to its members. Staging holds synthetic data only. Do not import real sermon, member or PDF data into it.

## Before you start (operator)

The review needs a staging Worker that matches this code, a migrated staging database, the Google sign-in secrets and some demo data. In order:

1. Check what staging has: `pnpm exec wrangler d1 migrations list DB --env staging --remote`. Compare it with every file in the checked-out `migrations/` directory. Current source has ten migrations (`0001` to `0010`); `0007` enables multiple workspaces per owner, `0008` adds account layout, `0009` adds view preferences and `0010` adds the location data model. Review the target Worker version and missing migrations before applying them; an older QA script's table check does not establish current schema readiness.
2. Apply any that are missing: `pnpm exec wrangler d1 migrations apply DB --env staging --remote`.
3. Deploy: `pnpm exec wrangler deploy --env staging`. Check `https://sermons-preview.favor.church/health`.
4. Confirm the two Google sign-in secrets exist (`pnpm exec wrangler secret list --env staging`): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. The former pilot allowlist is not used by current source. A reviewer can sign in with a verified Google account and create a workspace; joining an existing workspace requires its invitation. If sign-in answers `503 identity_provider_not_configured`, check both secrets and the exact `PUBLIC_ORIGIN`/request origin; the response is not evidence that the reviewer needs an allowlist entry.
5. Run the automated checks: `pnpm qa:staging`. It adds and removes its own `*.test` rows and never touches real rows. `SKIP` lines for Google are expected until the secrets are set. A `WARN NEW-3` line about X-Frame-Options is also expected on live staging: the edge strips that header, and framing is still blocked by the CSP `frame-ancestors 'none'`.
6. Add the demo data to the reviewer's workspace: `pnpm seed:staging --workspace "<workspace name or id>"` (add `--dry-run` first to see what it would do). It is idempotent. See [Demo data](#demo-data).

## Sign in

1. Open the staging address and choose **Continue with Google**. Use the reviewer's Google account with a verified email. If reviewing an invitation, use the account whose email matches it.
2. You land in the Living Library for your workspace. If you have no workspace yet, the screen offers to create one. If you were invited, redeem the invitation code on the "no workspace yet" screen instead. To add another workspace later, open the switcher in the header and choose **New workspace**.
3. Choose **Sign out** in the header. Reloading afterwards shows the sign-in page again.

## What to try

Work through these in a real browser, on a laptop and then on a phone. Expected results are in brackets.

1. **Library (location directory).** Open Library. Switch between Covers, Quick rows and Table, sort by unique sermons (the default), recent, name and preaching count, and type a location name or alias in the filter. Use the **Continent**, **Country** and **City** filters above the list: pick a continent, then a country, then a city, and check **Clear filters** resets all three. [All locations show by default, largest unique sermon count first. Each filter lists only values present in the workspace, a continent narrows the countries and a country narrows the cities, and a location with no country or city sits under **Unknown**. The choice is kept in the address, so opening a location and pressing Back (or the Library link on its page) returns to the same filtered list. Each location shows its name, city and country when known, unique sermon count, total preaching count and last preached date. The table becomes stacked rows on a phone without sideways scrolling and covers stay two columns. A *No location* entry appears when a preaching has no place. There is no Calendar item anywhere, and an old `#/library/calendar` address opens the Library.]
2. **Location history.** Open a location. [It opens in Table even if the Library is in Covers. A sermon preached there more than once is one row listing every date, with its precision, and the count there. Change the history view and the Library view separately, then use Settings, Layout, **Reset views**: Library returns to Covers and history to Table.]
3. **Sermon detail.** Open a sermon from a history row. Check the breadcrumb back to that location. Edit it, archive it and restore it. Then, from a location history, press **Edit** on a row. [The editor opens over the history (the address stays on the location, never Settings) with the full description filled in, and closing it puts focus back on that row's Edit button. The detail lists every date at every location. Archive and restore ask for confirmation. Every change shows after a reload, and going back keeps the history view and filter.]
3a. **Add preaching.** Use **Add preaching** from the Library, from a location history and from a sermon. [The location or sermon is preselected. Choose an existing sermon or create one, pick a location or No location, set a date with precision and optionally attach a PDF. The button is disabled while saving. Saving the same sermon, location and date twice shows a message on the form and adds nothing. Editing one occasion changes only that occasion.]
3b. **Include archived.** Archive a sermon that was preached at a location. [It disappears from that location's counts, the Library totals and the history rows, and from Search.] Turn on **Include archived** in the Library header. [The counts rise, and the sermon is back in the history flagged Archived. The switch is off again on the next visit, and it can be turned on and off from the keyboard.]
4. **Search a Bible reference.** Search `John 3:16`. [Results are grouped by location. Each sermon is one card per location: *For God So Loved* shows **Sermon passage** (its notes are not indexed) and *Mercy at the Well* shows **Found in notes** with the reference highlighted, and a sermon that matched both ways shows both on the same card. The count beside a location is its sermons. Each sermon lists every location and date, and its links open the detail for that location.]
5. **Search a phrase.** Search `grace is sufficient`, then `sufficient grace`. [The first finds the notes, the second does not: a phrase must match whole words in order. No prefix or fuzzy matching.]
6. **Find in notes.** Open a result. [The sermon opens on Find in notes with the query filled in. Each version says *Found in notes*, *Not in notes* or *Not searchable* (waiting for consent, revoked or not indexed), and a version that is not searchable never shows text.]
7. **Locations.** Open Locations. Create an empty location, then edit its name, city and country, choose an illustrated cover and upload then remove a small PNG thumbnail. Rename one. Preview a merge of *Riverbend* into *Riverbend Chapel*, then merge. [The empty location is listed with zero counts, and *No location* is shown with no edit or merge action. The preview lists events and aliases that move and changes nothing. Merge stays disabled until the chosen target has been previewed. After the merge the old name is an alias. A Viewer sees the list with no write controls.] In a new, blank workspace, check the Library empty state. [Add location is on the left and Add sermon on the right. Add sermon asks for a title and lands on the new record.]
8. **Invitations and roles.** Settings, People & Access (Owner and Admin). Invite a second Google account as Viewer. [The code is shown once with a Copy button and nothing is emailed: send it yourself.] Sign in as that account, redeem the code, and check that write controls are hidden. Then change the role and revoke the access. [Access ends on the next request.]
9. **Private PDF.** Settings, Docs & Privacy. On a PDF version, upload a short text PDF with fictional content (not a scan, under 10 MB). As Owner, give consent, search for a phrase from it, then revoke. [After upload the version waits for consent and is not searchable. After consent it is searchable. After revoke it disappears from search and download, and revoke is final.]
10. **Import review (Owner).** Settings, Import Review. Upload `tests/fixtures/anonymous-history.csv` from this repository. Attest and approve one row and roll it back. [Upload only stages rows. Approval needs a separate attestation. Nothing appears in the library until a row is approved.]
11. **Access boundaries.** Open a sermon address from one workspace while signed in as an account with no access to it. Open the app address signed out. [Signed out shows the sign-in page. A workspace you do not belong to shows an access-denied message with no title or count.]
12. **Keyboard and screen reader.** Tab through the icon navigation (Library, Search, Locations, Settings), then the panel-left toggle at the foot of the side rail, the library, a dialog and the search box. Expand the rail, reload, and collapse it again. [The toggle says Expand or Collapse navigation and reports `aria-expanded`, the labels appear beside the icons while expanded, the choice survives the reload, and the top-bar layout switch is gone while the rail is expanded. On a phone the bar never expands. Each icon has a name and tooltip, visible focus and a selected state. There is a skip link, and dialogs trap focus and return it on close.]

## Layouts

Settings > Layout: Side rail (default), Top bar, Original. The choice is saved to your account.

## Demo data

`pnpm seed:staging` adds ten fictional sermons, thirteen versions, fourteen preaching events, four places and seven indexed notes to one named staging workspace. Every demo sermon has the tag `demo-data`. It never creates accounts or workspaces, refuses any environment other than staging, and re-running it only adds what is missing. It does not recreate a place you merged away or re-index a version whose consent you revoked.

It writes no PDF files, so PDF versions (for example *Printed handout*) start empty for you to upload to. The indexed notes are loaded directly into the index, attributed to the workspace's Owner, to show what an indexed version looks like. Real Google Doc ingest does not exist yet.

To remove the demo sermons (and their versions, events and notes), an operator can run, after checking the select returns only demo rows:

```sh
pnpm exec wrangler d1 execute DB --env staging --remote --command "SELECT id, title FROM sermons WHERE workspace_id = '<workspace id>' AND tags_json LIKE '%\"demo-data\"%'"
pnpm exec wrangler d1 execute DB --env staging --remote --command "DELETE FROM sermons WHERE workspace_id = '<workspace id>' AND tags_json LIKE '%\"demo-data\"%'"
```

Demo places remain and can be renamed or merged in Settings.

## Known limits

- **PDF with no retry.** A PDF version whose Worker died between storing the PDF and extracting its text, or whose extraction failed, has no retry route. The workaround is to create a new version and upload again.
- **Failed is final per version.** A PDF is stored once per version. Scanned PDFs have no text layer (no OCR), text over 400,000 characters is refused, and either leaves the version `failed`. The stored file stays downloadable.
- **Only PDFs can be indexed.** Google Doc versions are links with no text read: Google Doc ingest, Picker and the read-only authorization are not built, so a Google Doc version is never searchable.
- **No email.** Invitation codes are shown once to the person who creates them and must be passed on outside the app. Pending invitations cannot be listed, codes expire after 7 days, and a workspace is limited to 20 invitations in 24 hours.
- **Workspace creation.** Any signed-in Google account can create workspaces, as many as it needs.
- **Search is plain.** One phrase of whole words in order, up to 12 words and 200 characters, no prefix or fuzzy matching. Bible references use the 66 Protestant books.
- **Revoke keeps the file.** Revoke deletes extracted text and index entries and blocks download, but the stored PDF object stays in the private bucket. Deleting it is manual.
- **Gaps in the interface.** No version editing, no deleting a preaching, no creating Google Doc versions, no renaming a workspace, no session list.
- **Served browser acceptance.** Offline UI and browser checks do not establish authenticated staging behavior. Verify the served source version, phone/desktop layout and focus behavior in this review. For #26, Rico reviews staging screenshots and the before/after copy table before production.
- **Local tooling.** `pnpm run check` and `pnpm run dev` need macOS 13.5 or newer (workerd). Foundation CI runs `pnpm run check` on Ubuntu and is the source of truth for the checks.
- **Sign-in protection.** Rate limiting for `/auth/*` is a Cloudflare setting that this repository does not configure. Confirm it before widening access.
- **Production.** https://sermons.favor.church has its own Worker, D1 and R2. Verify its deployed version separately; staging acceptance does not prove production parity. Seed and QA scripts refuse production; check it by hand, read-only.

## Deferred

- Budget alerts and a quota and latency review for production.
- Google Docs: read-only Picker and authorization, Owner consent for Doc text, indexing and source-revoke deletion.
- Email delivery of invitations and email magic-link sign-in. Google sign-in and explicit workspace creation are already available in current source.
- Importing the real history workbook (needs a freshness check, ownership review and sign-off).
- Export and deletion of a workspace, backup and recovery drills, and an accessibility pass with assistive technology.

## What was verified

- Unit and integration tests (`pnpm test`) run the real request handler against an in-memory database. Foundation CI runs them with Wrangler type generation and the TypeScript check on Ubuntu.
- `pnpm qa:staging` exercises the deployed staging Worker: unauthenticated access gets 401 (or 404 for app files) on every route, a member of another workspace gets 404 on every route, a Viewer gets 403 on every mutation with nothing changed, search never returns another workspace's titles or text or revoked text, and all rows it created are removed. The real Google round trip and everything in "What to try" is checked by hand.

## Feedback

Note what you tried, what you expected and what happened, with the time and the page address. Do not paste invitation codes, session cookies or real names.
