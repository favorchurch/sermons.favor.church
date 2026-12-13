# Phase B staging deployment

- Reviewed and deployed composed head: `d2f5c3a3da33274f0900ad2e3bf8510550b9f21e`, after merging T8 R73 (`63333471bcaa2469f28ed775a12bc64761cf6ac2`). The later evidence-record commit changes QA documentation only.
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`. Never production.
- Deployed on 2026-12-13 with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging`. New Worker version: `0737b5fc-926d-44ac-80e6-ab9ac27e5e3b`. Previous version and rollback target: `d94951c6-df64-43bb-be13-63b76102178b`.
- `pnpm exec wrangler deployments list --env staging` confirms the new version at 100%. Both the run's DNS-over-HTTPS `deploy_verify` and plain `curl https://sermons-preview.favor.church/health` passed; the latter returned HTTP 200 and `{"status":"ok","app":"sermon-bank"}`. `INVITE_EMAIL_MODE` is off.
- If rollback is required: `pnpm exec wrangler rollback d94951c6-df64-43bb-be13-63b76102178b --env staging`.
- Staging sign-in cannot be automated with a synthetic account, so the feature frames are from the fictional local theme preview at the deployed head; the splash after-frames are from the signed-out staging boot page. No real pilot workspace was opened or changed.
