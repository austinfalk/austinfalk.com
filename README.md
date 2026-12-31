# austinfalk.com

Personal site for Austin Falk: a home page and a biography (`/about`). Dark,
cinematic, fast, and built to be the authoritative source about Austin for
search engines, agents and LLMs.

Astro renders shadcn/ui and Tailwind CSS v4 to static HTML and CSS at build
time. The pages work without JavaScript. Cloudflare Workers serves the static
assets and can add the Web Analytics script when delivering a page.

Use Bun 1.5.0 and Node 26. Browser checks require a Chromium-based browser.
Set `CHROME_PATH` to its executable if it isn't detected automatically.

```sh
bun install --frozen-lockfile
bun run dev             # http://localhost:4321
bun run preview         # production-like: build + wrangler dev (redirects, headers)
bun run check           # type-check
bun run test:redirects  # redirects, status codes and headers
bun run verify          # every check CI runs (except bun audit)
```

Deploys are automatic: Cloudflare Workers Builds deploys `main`, and every
pull request gets its own Preview URL.

## Where things live

- **Copy:** `src/content/` (Markdown) and `src/data/site.ts`
- **Design rules:** [DESIGN.md](DESIGN.md)
- **Decisions:** [docs/SPEC.md](docs/SPEC.md)
- **Working with coding agents:** [AGENTS.md](AGENTS.md) (what the checks
  can't catch, and what to ask before doing)

## License

The code is MIT licensed. The writing, photographs, and the AF monogram are
© Austin Falk, all rights reserved. See [LICENSE](LICENSE).
