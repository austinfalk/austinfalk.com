/// <reference types="bun" />
/**
 * Fails if the install drifts from what package.json and bunfig.toml promise:
 * - bunfig.toml keeps the release-age gate with no exemptions committed.
 * - Bun is the only package manager, TypeScript stays on 6, Wrangler is the CLI.
 * - `@astrojs/markdown-satteri` resolves once. Astro pins it exactly, so the
 *   root pin must match Astro's or the lockfile carries two copies.
 *
 *   bun run check:install
 */

import { existsSync, readFileSync } from 'node:fs';

const problems: string[] = [];

const { install } = Bun.TOML.parse(readFileSync('bunfig.toml', 'utf8')) as {
  install?: Record<string, unknown>;
};
if (install?.minimumReleaseAge !== 3 * 24 * 60 * 60) {
  problems.push('bunfig.toml must set install.minimumReleaseAge to 259200 (three days)');
}
if (install && Object.hasOwn(install, 'minimumReleaseAgeExcludes')) {
  problems.push('bunfig.toml commits minimumReleaseAgeExcludes');
}

const satteri = '@astrojs/markdown-satteri';
const lock = Bun.JSONC.parse(readFileSync('bun.lock', 'utf8')) as {
  packages: Record<string, [string, ...unknown[]]>;
};
const copies = Object.entries(lock.packages)
  .filter(([key]) => key === satteri || key.endsWith(`/${satteri}`))
  .map(([, [id]]) => id);
if (copies.length !== 1) problems.push(`${satteri} resolves ${copies.length} times: ${copies}`);

// Bun only: no other package manager's lockfile.
for (const lockfile of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json'])
  if (existsSync(lockfile))
    problems.push(`${lockfile} exists; this project installs with Bun only`);

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (pkg.packageManager !== `bun@${Bun.version}`)
  problems.push(`Running Bun ${Bun.version}; use the Bun version pinned in package.json`);

// `astro check` doesn't support TypeScript 7 yet.
const ts: string = pkg.devDependencies?.typescript ?? '';
if (!/^[\^~]?6\./.test(ts))
  problems.push(`typescript is "${ts}"; stay on 6 until astro check supports 7`);

// Wrangler is the project's CLI. `cf init` writes cloudflare.config.ts.
if (existsSync('cloudflare.config.ts'))
  problems.push('cloudflare.config.ts exists; the project uses wrangler.jsonc, not the cf CLI');

for (const problem of problems) console.log(`FAIL ${problem}`);
console.log(problems.length ? `\n${problems.length} problem(s)` : 'ok   install policy');
process.exit(problems.length ? 1 : 0);
