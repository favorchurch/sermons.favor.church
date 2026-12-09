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
