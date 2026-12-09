# Phase B staging deployment

- Composed application head: `795697ccddeed7422110e6c8b81a81d4e1ae7682` (round 2 of the orchestrator final gates, N1-N15 applied). Later commits on this branch change docs and captures only.
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`. Never production.
- Deployed on 2026-12-09 with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging`. Worker version: `9e4859cd-c3c7-4f90-bf93-e9572a2ffdd5`. Previous version: `78d66b30-d6a6-41a0-958e-fd0da21cc005` (the round-1 deploy of `7aa970b`; before that `e489bb2c-6b1f-4a2c-842d-9251612fe6b8`).
- `pnpm exec wrangler deployments list --env staging` shows `9e4859cd-c3c7-4f90-bf93-e9572a2ffdd5` as the latest 100% deployment.
- The DNS-over-HTTPS check against `1.1.1.1` is blocked on this machine, so verification used plain DNS: `curl https://sermons-preview.favor.church/health` returned HTTP 200 with `{"status":"ok","app":"sermon-bank"}`. Static assets answer 404 to a signed-out request, so the splash frames were checked by eye in the browser instead.
- Rollback target: `wrangler rollback 78d66b30-d6a6-41a0-958e-fd0da21cc005 --env staging`.
