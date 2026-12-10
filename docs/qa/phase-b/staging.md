# Phase B staging deployment

- Deployed application head: `f873a4e6f8881a08e667759e82b80999d0432f42` (orchestrator final gates rounds 1 to 3 applied: N1-N15, P1-P10, then S1-S5, with the finish-review and self-review fixes). The later T8 restack and select-all repair change the application and have not been deployed; the recaptures in screens.md are from local theme preview.
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`. Never production.
- Deployed on 2026-12-09 with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging`. Worker version: `2b16b2c7-cfaa-4e63-8b53-f3d8dc5570ee`. Previous version: `8478cb10-d97b-4d01-8da9-d9a9248a50c4` (the round 2 deploy; before it `c06b66a1-1339-462d-ab95-e2b54078e5ad` for round 1, `9e4859cd-c3c7-4f90-bf93-e9572a2ffdd5`, `78d66b30-d6a6-41a0-958e-fd0da21cc005` for `7aa970b`, and `e489bb2c-6b1f-4a2c-842d-9251612fe6b8`).
- `pnpm exec wrangler deployments list --env staging` shows `2b16b2c7-cfaa-4e63-8b53-f3d8dc5570ee` as the latest 100% deployment.
- The DNS-over-HTTPS check against `1.1.1.1` is blocked on this machine, so verification used plain DNS: `curl https://sermons-preview.favor.church/health` returned HTTP 200 with `{"status":"ok","app":"sermon-bank"}`. Static assets answer 404 to a signed-out request, so the splash frames were checked by eye in the browser instead.
- Rollback target: `wrangler rollback 8478cb10-d97b-4d01-8da9-d9a9248a50c4 --env staging` (the round 2 build).
- The splash "after" frames were taken on `9e4859cd`. Nothing deployed since changed the splash markup or CSS (rounds 2 and 3 touched Import Review, All Sermons, Search, the tag buttons and copy).
