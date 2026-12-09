# Phase B staging deployment

- Composed application head: `c0c677e1c63db995fc6f3ad537895c2503b4f42b` (orchestrator final gates N1-N15 applied, then the finish-review and self-review fixes). Later commits on this branch change docs and captures only.
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`. Never production.
- Deployed on 2026-12-09 with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging`. Worker version: `c06b66a1-1339-462d-ab95-e2b54078e5ad`. Previous version: `9e4859cd-c3c7-4f90-bf93-e9572a2ffdd5` (an earlier deploy of this same round; before it `78d66b30-d6a6-41a0-958e-fd0da21cc005` for `7aa970b`, and `e489bb2c-6b1f-4a2c-842d-9251612fe6b8` before that).
- `pnpm exec wrangler deployments list --env staging` shows `c06b66a1-1339-462d-ab95-e2b54078e5ad` as the latest 100% deployment.
- The DNS-over-HTTPS check against `1.1.1.1` is blocked on this machine, so verification used plain DNS: `curl https://sermons-preview.favor.church/health` returned HTTP 200 with `{"status":"ok","app":"sermon-bank"}`. Static assets answer 404 to a signed-out request, so the splash frames were checked by eye in the browser instead.
- Rollback target: `wrangler rollback 9e4859cd-c3c7-4f90-bf93-e9572a2ffdd5 --env staging` (or `78d66b30-d6a6-41a0-958e-fd0da21cc005` for the previous round).
- The splash "after" frames were taken on `9e4859cd`. The later deploy changed only the All Sermons popover, import prompt fallback and tests, not the splash markup or CSS.
