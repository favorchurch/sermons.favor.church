# Sermon Bank

An open-source, private-by-default sermon archive for pastors and their teams.

**Status:** Production at https://sermons.favor.church; staging at https://sermons-preview.favor.church. Current source supports Google sign-in and explicit workspace creation by any verified Google account, with private workspace membership and roles, the location-first Living Library app (icon navigation, the Library as a location directory, per-location preaching history, sermon detail, one Add preaching flow (title and notes with the title auto-linking to an existing sermon, several notes per preaching: PDF, Word .docx, pasted text, Google Docs link and Drive picker), a background note job that extracts text, adds detected Scripture and search keywords, and offers tags as suggestions (applied only on + Add), one shared searchable sermon picker, Locations management, search grouped by location with Find in notes, people and access, import review, private PDFs with Owner consent and revoke), and a seed and QA script for staging. Production and staging also run the Phase B UI (Office run ca03a333, PRs #98 to #110, in production since 2026-12-13): Library, All Sermons, Search, Settings navigation; place tools on each Library place page; All Sermons list and timeline with tag filters that detail-page tags link to; scoped Search with note snippets; invites with Resend and Revoke; sermon delete with Trash and Restore; PDF Retry; CSV import guidance; first-run setup. Production and staging also run the compact location history on each place page (#115, PRs #117 to #119, deployed 2026-12-14 from main fd2fdcc as production Worker version 4ba30210 and staging 37817c53): compact Quick rows, the count pill that opens dates and versions, six saved sort orders shared by all three views, and the compacted phone header. Production also opens Docs & Privacy as a modal from sermon detail instead of a Settings section (#99, Office run 7a3b4d9a, PRs #120 and #121, deployed 2026-12-14 from main 07a380b as production Worker version 086784f1; not on staging yet). Verify each environment's deployed version separately. Not built: email delivery. Google Docs and Drive notes are off until `GOOGLE_DOCS_NOTES` / `GOOGLE_DRIVE_NOTES` are set to `"true"` and the Google OAuth and Picker setup exists. Moving a preaching to another sermon is tracked in #96. To review it, start at the [pilot guide](docs/pilot.md). Contracts: [auth handoff](docs/auth-handoff.md), [library API](docs/library-api.md), [search](docs/search.md), [PDF sources](docs/sources.md), [UI](docs/ui.md), [import review](docs/import-review.md).

- Product decisions: [PRD v1.0](docs/PRD.md)
- Selected UX: [Living Library + Chronicle draft #4](https://github.com/favorchurch/sermons.favor.church/pull/4)
- Engineering work: [issue #5](https://github.com/favorchurch/sermons.favor.church/issues/5)

## Local foundation

Requires Node.js 22.6+, Python 3.12+, and pnpm (version pinned in `packageManager`). Run:

```sh
pnpm install
pnpm run check
pnpm run migrate:local
pnpm run dev
```

The top level of `wrangler.jsonc` deliberately contains a **non-deployable D1 database ID** and a non-provisioned private R2 bucket name, for local development only. Deploy only with `--env staging` or `--env production`; see [docs/auth-handoff.md](docs/auth-handoff.md).

A private staging environment (`env.staging` in `wrangler.jsonc`, synthetic data only) exists for the pilot. Setup, secrets handling and deploy are in [docs/auth-handoff.md](docs/auth-handoff.md). Two scripts run against it (both need a logged-in `wrangler`, both refuse anything but staging):

```sh
pnpm seed:staging --workspace "<workspace name or id>" [--dry-run] # fictional demo sermons, events, places and indexed notes
pnpm qa:staging                                                    # end-to-end auth, access and search-isolation checks
```

Production (`env.production`: Worker `sermon-bank`, D1 `sermon-bank`, R2 `sermon-bank-private-pdfs`) holds real data. Neither script runs against it. `pnpm run check` and `pnpm run dev` need macOS 13.5 or newer (workerd); CI runs the checks on Ubuntu.

## Private historic import

Use a **private export** of the canonical history tab to dry-run the importer, **outside this public repository**:

```sh
node scripts/dry-run-import.mjs --input /private/path/history.csv --tab 'All History'
```

The default result prints *aggregate counts only*. For an authorized private local review file, optionally add `--private-output /private/path/migration-review.json` **outside** the repository. That file contains raw source rows and must never be committed, shared through public CI artifacts, or placed in a public storage bucket. The command never calls an online API or modifies the source spreadsheet. It never assigns ownership to a pastor.

The workbook also contains historical subtabs, which should be used for reconciliation and not blindly reimported. The source workbook URL and raw values must not be embedded in this public repository.

## Safe architecture boundary

- Separate private pastor workspaces; Owner, Admin, Editor, Viewer.
- One sermon master with named versions and many preaching occasions.
- Google Docs remain read-only originals; uploaded PDFs are private immutable objects.
- Owner consent before exposing extracted Google Doc text to workspace members.
- No unauthenticated title/count/snippet/download API; indexes must honor workspace and source grants.
- Staging records require human-verified ownership before assignment.

The D1 migration is a schema baseline, **not** evidence of working application authorization. The implementation gates that followed it are done and their plan (`docs/greenfield.md`) is archived, listed in `docs/history.jsonl`.

## Auth and tenancy implementation

See [docs/auth-handoff.md](docs/auth-handoff.md) for the API contract, local tests, Google OAuth and Cloudflare prerequisites. This code will reject requests unless the exact HTTPS `PUBLIC_ORIGIN` and private sign-in credentials are configured. Email-link login and Google Doc indexing are **not** built. Note text is indexed only from uploaded PDFs after an Owner consents.

## Reviewing the pilot

[docs/pilot.md](docs/pilot.md) is the review path: operator checklist, sign in, what to try, known limits and what is deferred.
