# Phase B staging deployment

- Composed application commit: `7aa970b497516979912c792e722bf2152307f6e9`.
- Target: `https://sermons-preview.favor.church`, Cloudflare account `4ef8a3ebba5a69f902bf2f935457fcd2`, Worker `sermon-bank-staging`.
- Deployed with `pnpm install --frozen-lockfile && pnpm exec wrangler deploy --env staging` on 2026-12-09. Worker version: `78d66b30-d6a6-41a0-958e-fd0da21cc005`. Previous version: `e489bb2c-6b1f-4a2c-842d-9251612fe6b8`.
- `pnpm exec wrangler deployments list --env staging` confirmed version `78d66b30-d6a6-41a0-958e-fd0da21cc005` is the latest 100% deployment.
- The prescribed DNS-over-HTTPS verification using `https://1.1.1.1/dns-query` timed out. The orchestrator confirmed the same local network failure and accepted plain DNS. `https://sermons-preview.favor.church/health` over ordinary DNS returned HTTP success; the orchestrator confirmed the response `{"status":"ok","app":"sermon-bank"}`.
