# Agent instructions: Sermon Bank

## UX rules

Rico has corrected sermons UI by hand many times. These steps stop that. They apply to every change that touches what a user sees, including copy, spacing and icons.

1. Read [DESIGN.md](DESIGN.md) before designing. Every UI change follows its tokens and its numbered UX rules. If a rule conflicts with what Rico just told you, follow Rico and update DESIGN.md in the same PR with the date and his words.
2. Prototype first for anything new or redesigned. Mock data is fine.
3. Run a ui-ux-pro-max self-critique on the prototype or build. Check it against the DESIGN.md rules by number, and fix what it finds.
4. Run an impeccable finish-reviewer pass against DESIGN.md. Fix what it finds.
5. Only then capture screenshots (desktop and a 390 px phone) and send them to Rico for sign-off. Do not send screenshots that skipped steps 3 and 4.
6. Add new corrections from Rico to DESIGN.md as numbered rules: the rule, then one line of why with the date.

## Delivery

- Production is a Cloudflare Worker deployed by hand with `wrangler deploy --env production`. Merging to main deploys nothing. A prod deploy takes the sermons deploy lock, verifies live, and names the rollback version.
- Run lint and typecheck while iterating. Run `pnpm build` once before calling the work done.
- Use `pnpm`. Scratch files go in `.scratch/<run-id>/`, never `/tmp`.

<!-- favor-review-policy:start -->
## Mandatory Favor PR review

Every pull request in this repository **MUST** be reviewed by Favor Review, the canonical PR review service, by posting the PR comment `/review` (default reviewer). Use `gh pr comment <n> --body "/review"`.

- **MUST NOT** replace it with self-review, a locally dispatched reviewer, a subagent, a direct model call or `@claude review`. These may supplement it only.
- **MUST** honor an explicit reviewer choice with the documented syntax: `/review codex`, `/review sonnet`, `/review opus`, `/review sonnet sub`, `/review opus sub` (default is `/review` or `/review shared`). Never switch reviewer silently.
- **MUST** confirm the published review is for the PR's current HEAD and base, and resolve blocking findings before merging. After any push, request the review again with the same command.
- **MUST** fail visibly: if the review fails, is unavailable, or the reviewer's subscription is exhausted, say so on the PR and stop. Do not merge on an acknowledgement alone. Only if the service is genuinely unavailable for this repository and repository policy permits another independent review may you use one, recorded on the PR as a **bootstrap exception** (never called a Favor Review).
- Reviews never authorize a merge by themselves; branch protection, required checks and deployment rules still apply.

Full instructions: the `favor-review` skill in https://github.com/favorchurch/favor-skills and https://github.com/favorchurch/favor-review/blob/main/docs/USAGE.md.
<!-- favor-review-policy:end -->
