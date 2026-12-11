# Phase B staging deployment

- Reviewed and deployed composed application head: `41b5a2fde53299ad270e456ca228a20a24649d31`, the T9 restack on T8 R58. A43 replaces the earlier `a992f0d` pin; subsequent T9 changes are QA documentation only.
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`. Never production.
- Deployed on 2026-12-11 with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging`. New Worker version: `d18a6363-3c98-49f8-92c6-b522fad0e2c3`. Previous version and rollback target: `14c335e4-1a4e-4980-a7d0-2831a646d442`.
- `pnpm exec wrangler deployments list --env staging` confirms the new version at 100%. Both the run's DNS-over-HTTPS `deploy_verify` and plain `curl https://sermons-preview.favor.church/health` passed; the latter returned HTTP 200 and `{"status":"ok","app":"sermon-bank"}`. `INVITE_EMAIL_MODE` is off.
- If rollback is required: `pnpm exec wrangler rollback 14c335e4-1a4e-4980-a7d0-2831a646d442 --env staging`.
- Staging sign-in cannot be automated with a synthetic account, so the feature frames are from the fictional local theme preview at the deployed head; the splash after-frames are from the signed-out staging boot page. No real pilot workspace was opened or changed.
