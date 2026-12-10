# Phase B staging deployment

- Reviewed composed application head: `a992f0d5912250247a95c205318b7d5549e2b342`; deployed T9 HEAD `f6c675dc97994aafc2fe6ac1ef435fb75c1b4f66` has an identical tree (`git diff a992f0d5912250247a95c205318b7d5549e2b342 HEAD` was empty before deployment).
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`. Never production.
- Deployed on 2026-12-10 with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging`. New Worker version: `14c335e4-1a4e-4980-a7d0-2831a646d442`. Previous version and rollback target: `2b16b2c7-cfaa-4e63-8b53-f3d8dc5570ee`.
- `pnpm exec wrangler deployments list --env staging` confirms the new version at 100%. `curl https://sermons-preview.favor.church/health` returned HTTP 200 and `{"status":"ok","app":"sermon-bank"}`.
- If rollback is required: `pnpm exec wrangler rollback 2b16b2c7-cfaa-4e63-8b53-f3d8dc5570ee --env staging`.
- Staging sign-in cannot be automated with a synthetic account, so the feature frames are from the fictional local theme preview at the deployed tree; the splash after-frames are from the signed-out staging boot page. No real pilot workspace was opened or changed.
