# Compact location history: Phase B baseline

Task T1, Office run 6806736d. Records the imported design reference, the start gate result, and the shipped files the design is built on. Mission reference: `docs/prototypes/compact-history-implementation-mission.md`, sections 2 and 6.

Result: the start gate passed. No shipped behavior the design depends on changed since a7d3fb7, so no slice is stopped.

## 1. Reference import

| Item | Value |
|---|---|
| Reference commit | `22d30c99cb933debed3534deea3d5f01d5504c2e` (short `22d30c9`) |
| Commit contents | `docs/prototypes/compact-history/` (40 files, README.md included) and `docs/prototypes/compact-history-implementation-mission.md`, both unchanged |
| Source | `~/Git/sermons.favor.church`, main at `a7d3fb7`, untracked folder |
| Content hash | `b067ad12c13b66cb807cf1cfc2e3307f41224117d42e613df86c73bc827706fb` |
| Checks | The mission section 2 pipeline gives the hash above in the source folder and in the copy. `diff -r` of the folder and `cmp` of the mission file against the source show no differences. |

Pipeline, run inside the folder:

```
find . -type f ! -name README.md ! -name .DS_Store | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256
```

Only `README.md` may change in the folder. Any other change needs a new Gold Stamp (mission section 2).

## 2. Start gate

Passed.

| Check | Evidence |
|---|---|
| Phase B merged | PR #110 (`office/ca03a333/T9`, Phase B final review) merged into `main` at 2026-12-13T10:43:23Z. Merge commit `a271cd5f8cb94b1c6ca01363b83634c992bd9a71`. |
| Branch descends from main | `a271cd5` is `origin/main` and the branch start commit. `a7d3fb7` is an ancestor of it. |
| Phase B integration present | `520e0cf` (Merge main into Phase B, run ca03a333) is an ancestor of `a271cd5`. |
| Local `main` | Stale at `a7d3fb7`, 149 commits behind `origin/main`. Not used as the base. |

Commands:

```
gh pr view 110 --json number,state,mergedAt,baseRefName,mergeCommit
git merge-base --is-ancestor 520e0cf origin/main
git rev-list --count a7d3fb7..origin/main
```

## 3. Four shipped files, a7d3fb7 against the branch base

Compared at `a271cd5f8cb94b1c6ca01363b83634c992bd9a71`, the branch base before the import. The import commit changes none of these files, so the same content is at `22d30c9`.

| File | Blob at a7d3fb7 | Blob at a271cd5 | sha256 at a7d3fb7 | sha256 at a271cd5 | Commits | Change |
|---|---|---|---|---|---|---|
| `public/assets/js/views/location-history.js` | `9ff5f778a03c6da9428d59c7583c641f553340d0` | `493c57cc5252565cb43158808220e164cb907efa` | `a89386bdc448c0f94595038cc82987e1d7d53b9a1e4f3f73553a7730d6bbf3b4` | `ef5a0ecefb78254afc4261f2bfe3ad479803b3afc7af78b5a26ad81877d59606` | 1 | 4 insertions(+), 3 deletions(-) |
| `public/assets/js/locations-model.js` | `c2738dcf0e9a2f0b6e302600d354a42f5b8e4318` | `c2738dcf0e9a2f0b6e302600d354a42f5b8e4318` | `0de426c6374669386d8b3333c8cd00beda40963cf3d290b7289216b3dae741e5` | `0de426c6374669386d8b3333c8cd00beda40963cf3d290b7289216b3dae741e5` | 0 | identical |
| `public/assets/js/prefs.js` | `60b66714db825c3dd6c43a018fa541aacd4ec737` | `b5ebbc8b4b08f49a160db0791e9a754f59207898` | `3485af384be82a7703c7fca9ff22399a5c97e4288f1b7fd77ca63981f93201ab` | `b6675ec546cfe5121df2137be0f022314371014e30878fc4c4ac5f5459c4203f` | 2 | 8 insertions(+), 3 deletions(-) |
| `public/assets/app.css` | `97c2718128cefdabf66bacf9c2d2c5ff5cf492c5` | `6f432090e0b564483a815975fe973a9bc345b379` | `6973b4657b19d32c57e1a9baef3821754d519e03d73579eca39adce3b00797c4` | `246f519f122d1f2aadd836a1a8f02ca0c057bb5f54050f1b030753874755f4b0` | 27 | 313 insertions(+), 4 deletions(-) |

Commands, per file `<f>`:

```
git rev-parse a7d3fb7:<f>                      # blob SHA
git show a7d3fb7:<f> | shasum -a 256          # content hash
git diff --stat a7d3fb7 a271cd5 -- <f>
git log --oneline a7d3fb7..a271cd5 -- <f>
```

The prototype's `shipped/app.css` matches `git show a7d3fb7:public/assets/app.css` byte for byte (`cmp`).

What changed in each file:

- `location-history.js` (commit `28bf81d`): the header comment now describes a Library place page. The page root (line 185) gets `data-place-page`, and the Edit location button (line 195) gets `data-location-id`. Rendering, imports and the markup of the header, totals, views and rows are unchanged.
- `locations-model.js`: no change.
- `prefs.js` (commits `02d85e3`, `afce66c`): adds the prefs keys `allSermonsView`, `allSermonsSort` and `allSermonsGrouping`. `searchScope` accepts two legacy names and reads back the canonical name. `locationView` and `historyView` are unchanged, and `historyView` still defaults to `table`.
- `app.css` (27 commits): 313 lines added, 4 removed. The removed lines are the `main:focus` selector list (two tag selectors added to it), `.occurrence-item`, `.excerpt`, and `.review-controls select`. None of them is a selector of the location history page.

## 4. Behavior the design depends on

| ID | Dependency | Change since a7d3fb7 | Verdict |
|---|---|---|---|
| B1 | Page structure: header card, Edit location and Add preaching, totals, view switch, archived switch, Quick rows, Covers, Table | Attributes and comments only (section 3) | Unchanged |
| B2 | Location page address | `#/locations/<uuid>` and `#/locations/none` now resolve to `#/library/places/<uuid>` and `#/library/places/none` (`router.js`, outside the four files). Old addresses redirect. The design does not specify URLs. | Not a stop. Return-context checks must use the new address. |
| B3 | Sermon link with `?loc=`, and the way back | `sermonHref(id, { loc })` calls are unchanged (`location-history.js` lines 59, 81, 102). `hrefFor` still sets `loc` on sermon routes (`router.js` lines 213 to 219). | Unchanged |
| B4 | Place data: `sermonsForLocation`, counts, dates | `locations-model.js` is identical | Unchanged |
| B5 | Saved history view | `historyView` and `locationView` are unchanged | Unchanged. The sort choice needs its own prefs key, since `sort` is the Library key. |
| B6 | Shared helpers the page imports: `archivedSwitch` and `viewSwitcher` (`library.js`), `coverArt` and `lineIcon` (`covers.js`), `emptyState` (`states.js`), `canEdit` (`permissions.js`) | `library.js` changes sit inside `libraryPage` (lines 264, 275, 404, 414). `covers.js` only adds lines. `states.js` adds a `splash` option to `loadingState`. `permissions.js` adds `canUseTrash` and changes the `ROLE_ABILITIES` wording. `canEdit` is unchanged. | Unchanged for the page |
| B7 | Shipped CSS the design overrides | No shipped rule for `.location-history`, `.history-*`, quick rows, the pill, the hero or the page-head actions was edited. Added rules on `.btn`, `.input`, `.sermon-table` and `.result-count` are scoped to Phase B screens. | Unchanged |
| B8 | DESIGN.md rule 27: view choices saved to the account and to localStorage | Rule 27 is unchanged | Unchanged. Mission C5 relies on it. |
| B9 | Location management | DESIGN.md rule 35 (Phase B) keeps the place page layout with no place tools on the page. The place tools (details, aliases, merge) now sit in the Edit location modal. The design does not draw the modal. | Out of scope (mission section 1). Not a stop. See O3. |

## 5. Checks at the baseline

Run in the worktree after `pnpm install --frozen-lockfile`. The install changed no lockfile.

| Check | Command | Result |
|---|---|---|
| Unit tests | `pnpm run test:unit` | 1199 tests, 1199 pass, 0 fail, 0 skipped, at `22d30c9`. The first run, before the install, failed with missing packages. |
| Schema checks | `pnpm run test:schema` | Exit 0 |
| Typecheck | `pnpm run types`, then `pnpm run typecheck` | Passes after `types`. Without `types`, `tsc` exits 2 with 128 errors. Most are `TS2304` for Worker globals (`Env`, `D1Database`, `D1PreparedStatement`, and others), and the `TS7006` implicit-any errors follow from them. `worker-configuration.d.ts` is generated and git-ignored. |

`package.json` has no lint or build script, so neither ran.

## 6. Open items

| ID | Item | Owner |
|---|---|---|
| O1 | Use the `#/library/places/<id>` address for the location page and its return-context checks (B2) | Implementation slices |
| O2 | Give the sort choice its own prefs key with a `oneOf` validator, following `historyView` (B5) | Implementation slice that touches prefs |
| O3 | Confirm which base defines "today" for the Edit location modal (B9). The design keeps the page button, but the modal at this base holds place tools. | Orchestrator |
| O4 | Local `main` is stale at `a7d3fb7`. The mission's "main at a7d3fb7" refers to it. | Orchestrator |
