/// <reference types="bun" />
/**
 * Fails on source that breaks the site's written conventions, so they don't
 * have to live in AGENTS.md or DESIGN.md as prose:
 * - copy: no em dashes or emoji in page copy
 * - design: no raw hex in class lists, mustard (primary, ring) only on
 *   hover or focus, none of DESIGN.md's banned looks
 * - markup: images through astro:assets, internal links without a trailing
 *   slash, `cn` from 'cn'
 * - redirects: static rules before splats, the trailing-slash rule last
 *
 *   bun run check:conventions
 */

import { readFileSync } from 'node:fs';

const tracked = Bun.spawnSync([
  'git',
  'ls-files',
  '-z',
  '--cached',
  '--others',
  '--exclude-standard',
])
  .stdout.toString()
  .split('\0')
  .filter(Boolean);
if (!tracked.length) {
  console.log('FAIL git listed no files; run this inside the repository');
  process.exit(1);
}
const problems: string[] = [];
const fail = (where: string, why: string) => problems.push(`${where}: ${why}`);

/** Calls `check` with each line and its 1-based number. */
function eachLine(file: string, check: (line: string, at: string) => void) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => check(line, `${file}:${i + 1}`));
}

// Copy: src/content/ and the strings in src/data/site.ts.
const copy = tracked.filter((f) => /^src\/content\/.*\.md$/.test(f) || f === 'src/data/site.ts');
for (const file of copy)
  eachLine(file, (line, at) => {
    if (line.includes('—')) fail(at, 'em dash in copy; site copy uses none');
    if (/\p{Emoji_Presentation}/u.test(line)) fail(at, 'emoji in copy');
  });

// Design: class lists in components, layouts and pages. shadcn's generated
// components (src/components/ui/) are left as the CLI writes them.
const markup = tracked.filter(
  (f) => /^src\/.*\.(astro|tsx)$/.test(f) && !f.startsWith('src/components/ui/'),
);
const accent =
  /^-?(?:bg|text|border|fill|stroke|decoration|outline|ring|from|via|to|shadow|caret|accent)-(?:primary|ring|mustard)\b/;
const banned: [RegExp, string][] = [
  [/^bg-(?:linear|radial|conic|gradient)-/, 'gradient'],
  [/^(?:from|via|to)-/, 'gradient stop'],
  [/^uppercase$/, 'uppercase label'],
  [/^tracking-(?:wide|wider|widest)$/, 'letter-spaced label'],
  [/^font-(?:serif|mono)$/, 'second typeface (Outfit only)'],
  [/^animate-/, 'animation'],
  [/^-?(?:rotate|skew)-/, 'tilted element'],
  [/^(?:drop-)?shadow-(?:primary|ring|mustard|\[)/, 'glow'],
  [/^blur-/, 'blur'],
];

/** Splits `hover:[&_a]:text-primary` into variants and the utility, respecting brackets. */
function splitVariants(token: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    if (token[i] === '[') depth++;
    else if (token[i] === ']') depth--;
    else if (token[i] === ':' && depth === 0) {
      parts.push(token.slice(start, i));
      start = i + 1;
    }
  }
  const utility = token.slice(start).replace(/^!|!$/g, '');
  return { variants: parts, utility };
}

const classToken = /^[!-]?[a-z[@&][\w\-[\]&:().,%#/>+~=*'"@!]*$/;
for (const file of markup) {
  const source = readFileSync(file, 'utf8');
  const lines = source.split('\n');
  lines.forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    if (/<img\b/.test(line)) fail(at, 'raw <img>; use astro:assets <Image> or <Picture>');
    for (const [, href] of line.matchAll(/\bhref=["'{`](\/[^"'`}\s#?]+\/)["'`}]/g))
      fail(at, `internal link ${href} ends in a slash; URLs have none`);
    if (/from ['"](?:clsx|tailwind-merge|@\/lib\/utils)['"]/.test(line))
      fail(at, "import cn from 'cn'");
    if (/style=.*#[0-9a-f]{3,8}\b/i.test(line)) fail(at, 'raw hex in a style; use theme classes');
    // Class-like tokens inside string literals.
    for (const [, , body] of line.matchAll(/(["'`])((?:(?!\1).)*)\1/g)) {
      for (const token of body.split(/\s+/)) {
        if (!classToken.test(token)) continue;
        const { variants, utility } = splitVariants(token);
        if (/\[#[0-9a-f]{3,8}\]/i.test(token))
          fail(at, `${token}: raw hex; use the semantic classes (DESIGN.md)`);
        const interactive = variants.some((v) => /hover|focus|active/.test(v));
        if (accent.test(utility) && !interactive)
          fail(at, `${token}: mustard is only for hover and focus states`);
        for (const [pattern, look] of banned)
          if (pattern.test(utility)) fail(at, `${token}: ${look} (DESIGN.md "Don't")`);
      }
    }
  });
}

// Stylesheets: banned looks in @apply.
for (const file of tracked.filter((f) => /^src\/.*\.css$/.test(f)))
  eachLine(file, (line, at) => {
    const apply = line.match(/@apply\s+([^;]+)/)?.[1];
    if (/gradient\(/.test(line)) fail(at, 'gradient (DESIGN.md "Don\'t")');
    for (const token of apply?.split(/\s+/) ?? [])
      for (const [pattern, look] of banned)
        if (pattern.test(splitVariants(token).utility)) fail(at, `${token}: ${look}`);
  });

// Redirects: Cloudflare applies the first match, so static rules go first,
// splats after, and the trailing-slash rule last. All permanent.
const rules = readFileSync('public/_redirects', 'utf8')
  .split('\n')
  .map((line, i) => ({
    fields: line
      .replace(/^\s*#.*/, '')
      .trim()
      .split(/\s+/),
    n: i + 1,
  }))
  .filter(({ fields }) => fields[0]);
let sawSplat = false;
for (const { fields, n } of rules) {
  const [from, , status] = fields;
  const at = `public/_redirects:${n}`;
  const dynamic = /[*:]/.test(from);
  if (!dynamic && sawSplat) fail(at, `static rule ${from} after a splat; move it above them`);
  sawSplat ||= dynamic;
  if (status !== '301') fail(at, `status ${status ?? '(none)'}; redirects here are 301`);
}
const last = rules.at(-1)?.fields.join(' ');
if (last !== '/*/ /:splat 301')
  fail(
    'public/_redirects',
    `last rule is "${last}"; the trailing-slash rule "/*/ /:splat 301" stays last`,
  );

for (const problem of problems) console.log(`FAIL ${problem}`);
console.log(problems.length ? `\n${problems.length} problem(s)` : 'ok   conventions');
process.exit(problems.length ? 1 : 0);
