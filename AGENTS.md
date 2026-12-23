# AGENTS.md

Austin Falk's personal site: static Astro on Cloudflare Workers static
assets. It replaced a WordPress site and must keep that site's search ranking.

`bun run verify` runs every check CI runs (except `bun audit`). A change isn't
done until it passes. For visual changes, also screenshot 1440×900 and 390×844
with `bun run shot`.

## Judgment calls no check catches

- **Copy belongs to Austin** (`src/content/`, strings in `src/data/site.ts`).
  Fix plain typos only. Flag, don't change, facts that contradict IMDb or his
  profiles.
- **Ask Austin first** before: visible design changes (read
  [DESIGN.md](DESIGN.md), then propose them);
  changing URLs, page titles or redirects (needs the search baseline in
  `docs/private/`); deploying, pushing to or merging into `main`; any
  Cloudflare dashboard, API or DNS change; bumping Bun (production reads the
  Workers Builds `BUN_VERSION` variable, so Austin changes that first).
- **Reading Cloudflare is fine**, with the `cf` CLI. Never touch the DNS
  records on the do-not-touch list in `docs/private/PLAN.md`.
- **This repo is public.** `check:public` catches IDs, emails and photo
  metadata. You must also keep out DNS or email setup and analytics or Search
  Console data. Private notes go in `docs/private/` (gitignored, local only).
  If it or `.env` is missing, don't recreate it.
- Keep local secrets private. Do not read `.env`, `.env.*` or `.dev.vars`.
- **Git:** work on `build/<topic>`, push with `git push -u origin build/<topic>`,
  ship by PR (Workers Builds deploys `main`). Branch commits are unsigned on
  purpose; GitHub signs the squash merge. Don't change git config.
