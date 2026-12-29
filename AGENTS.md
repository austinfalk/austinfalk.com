# austinfalk.com

Workers Builds deploys `main` to production. Work on `build/<topic>`.
Leave branch commits unsigned and Git config unchanged.

`bun run verify` must pass. For visual changes, also use `bun run shot` at
1440×900 and 390×844.

## Editorial and infrastructure decisions

- Fix only typos in `src/content/` and `src/data/site.ts` copy. Flag
  conflicts with IMDb or Austin's profiles.
- Read [DESIGN.md](DESIGN.md) and get approval for visible design changes.
- Get approval for URL, page title or redirect changes. Use the search
  baseline in `docs/private/`.
- Use `cf` for Cloudflare reads. Get approval for dashboard, API or DNS
  changes. Never touch protected records in `docs/private/PLAN.md`.
- Before bumping Bun, have Austin update Workers Builds' `BUN_VERSION`.

## This repo is public

Keep IDs, emails, photo metadata, DNS and email setup, analytics and
Search Console data out of Git. Keep private notes in `docs/private/`.
Don't recreate `docs/private/` or `.env` if missing. Never read `.env`,
`.env.*` or `.dev.vars`.
