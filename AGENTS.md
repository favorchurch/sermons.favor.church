# Agent instructions: Sermon Bank

## UX rules

Rico has corrected sermons UI by hand many times. These steps stop that. They apply to every change that touches what a user sees, including copy, spacing and icons.

1. Read [DESIGN.md](DESIGN.md) before designing. Every UI change follows its tokens and its numbered UX rules. If a rule conflicts with what Rico just told you, follow Rico and update DESIGN.md in the same PR with the date and his words.
2. Prototype first for anything new or redesigned. Mock data is fine.
3. Run a ui-ux-pro-max self-critique on the prototype or build. Check it against the DESIGN.md rules by number, and fix what it finds.
4. Run an impeccable finish-reviewer pass against DESIGN.md. Fix what it finds.
5. Only then capture screenshots (desktop and a 390 px phone) and send them to Rico for sign-off. Do not send screenshots that skipped steps 3 and 4.
6. Add new corrections from Rico to DESIGN.md as numbered rules: the rule, then one line of why with the date.
7. A change to the look updates DESIGN.md in the same pull request. A gold-stamped design updates DESIGN.md when it is built, not before.
8. Finished docs are listed in `docs/history.jsonl`. Read one with `git show <last_commit>:<path>`.

## Delivery

- Production is a Cloudflare Worker deployed by hand with `wrangler deploy --env production`. Merging to main deploys nothing. A prod deploy takes the sermons deploy lock, verifies live, and names the rollback version.
- Run lint and typecheck while iterating. Run `pnpm build` once before calling the work done.
- Use `pnpm`. Scratch files go in `.scratch/<run-id>/`, never `/tmp`.

<!-- favor-review-policy:start -->
## Recommended PR review

Favor Review (`/review`) is an optional, recommended code review service available to Favor Church contributors and agents. Use it when beneficial to improve code quality and identify potential issues.

Favor Review is not a merge gate. Neither requesting a review, receiving a completed review, nor obtaining an approval verdict is required to merge. Review verdicts are advisory.

Exercise engineering judgment, address genuine issues, and comply with existing repository safeguards and merge authorization.

To use it, post `/review` as the first line of a PR comment (`gh pr comment <n> --body "/review"`). Personal, local, subagent and other review mechanisms remain valid. Pending reviews, service failures and exhausted subscriptions do not by themselves block a merge. If someone explicitly asks for a particular review workflow for a task, follow that request for that task only.
<!-- favor-review-policy:end -->
