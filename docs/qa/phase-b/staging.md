# Phase B staging deployment

- Composed application head: `76140d00f044196786495764cfe6c6ec1077519c` (orchestrator final gates rounds 1 and 2 applied: N1-N15, then P1-P10, with the finish-review and self-review fixes). Later commits on this branch change docs only.
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`. Never production.
- Deployed on 2026-12-09 with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging`. Worker version: `8478cb10-d97b-4d01-8da9-d9a9248a50c4`. Previous version: `c06b66a1-1339-462d-ab95-e2b54078e5ad` (the round 1 deploy; before it `9e4859cd-c3c7-4f90-bf93-e9572a2ffdd5`, `78d66b30-d6a6-41a0-958e-fd0da21cc005` for `7aa970b`, and `e489bb2c-6b1f-4a2c-842d-9251612fe6b8`).
- `pnpm exec wrangler deployments list --env staging` shows `8478cb10-d97b-4d01-8da9-d9a9248a50c4` as the latest 100% deployment.
- The DNS-over-HTTPS check against `1.1.1.1` is blocked on this machine, so verification used plain DNS: `curl https://sermons-preview.favor.church/health` returned HTTP 200 with `{"status":"ok","app":"sermon-bank"}`. Static assets answer 404 to a signed-out request, so the splash frames were checked by eye in the browser instead.
- Rollback target: `wrangler rollback c06b66a1-1339-462d-ab95-e2b54078e5ad --env staging` (the round 1 build).
- The splash "after" frames were taken on `9e4859cd`. Nothing deployed since changed the splash markup or CSS (round 2 touched Import Review, All Sermons, Search, the tag Hide button and copy).
