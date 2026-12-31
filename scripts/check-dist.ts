/// <reference types="bun" />
/**
 * Checks the built site in dist/ against the data it was built from, so a
 * change to src/data/site.ts or src/content/ can't leave one surface behind:
 * - every page: one <h1>, internal links that resolve (pages, files,
 *   redirects, #anchors) with no trailing slash, images with size and alt
 * - footer: the profiles in `socials` order, each rel="me" in a new tab, and
 *   the public email
 * - head: the installed Outfit font, canonical and Markdown alternate on real pages, noindex on the 404
 * - structured data: `sameAs` holds every profile and record
 * - home: one <h2> per pursuit, in `order`, deep-linkable at /#<file name>
 * - agent copies: llms.txt and index.md list every profile; robots.txt and
 *   the sitemap name the real pages
 * - redirects: every destination (and its #anchor) exists
 * - link-preview card: rendered from the current photo, name and title
 * - security.txt: Expires at least 30 days away
 *
 *   bun run build && bun run check:dist
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { person, site, socials } from '../src/data/site';
import { ogInputsHash, ogStamp } from './og-inputs';

const dist = 'dist';
const problems: string[] = [];
const fail = (where: string, why: string) => problems.push(`${where}: ${why}`);
const read = (path: string) => readFileSync(`${dist}/${path}`, 'utf8');

if (!existsSync(`${dist}/index.html`)) {
  console.log('FAIL dist/ has no build; run `bun run build` first');
  process.exit(1);
}

type Link = { href: string; rel: string; target: string; label: string; inFooter: boolean };
type Page = {
  h1: number;
  h2: { text: string }[];
  ids: Set<string>;
  links: Link[];
  fonts: string[];
  head: { canonical?: string; alternate?: string; robots?: string };
  images: { src: string; width?: string; height?: string; alt?: string | null }[];
  jsonLd: string[];
  text: string;
};

async function parse(file: string): Promise<Page> {
  const page: Page = {
    h1: 0,
    h2: [],
    ids: new Set(),
    links: [],
    fonts: [],
    head: {},
    images: [],
    jsonLd: [],
    text: '',
  };
  let inFooter = false;
  let h2: { text: string } | undefined;
  let jsonLd: string | undefined;
  await new HTMLRewriter()
    .on('[id]', { element: (e) => void page.ids.add(e.getAttribute('id')!) })
    .on('h1', { element: () => void page.h1++ })
    .on('h2', {
      element(e) {
        h2 = { text: '' };
        page.h2.push(h2);
        e.onEndTag(() => void (h2 = undefined));
      },
      text: (t) => void (h2 && (h2.text += t.text)),
    })
    .on('h2 .heading-anchor', { text: (t) => void (h2 && (h2.text = h2.text.replace(t.text, ''))) })
    .on('footer', {
      element(e) {
        inFooter = true;
        e.onEndTag(() => void (inFooter = false));
      },
    })
    .on('a[href]', {
      element(e) {
        page.links.push({
          href: e.getAttribute('href')!,
          rel: e.getAttribute('rel') ?? '',
          target: e.getAttribute('target') ?? '',
          label: e.getAttribute('aria-label') ?? '',
          inFooter,
        });
      },
    })
    .on('link[rel=canonical]', {
      element: (e) => void (page.head.canonical = e.getAttribute('href')!),
    })
    .on('link[rel=preload][as=font]', {
      element: (e) => void page.fonts.push(e.getAttribute('href') ?? ''),
    })
    .on('link[rel=alternate][type="text/markdown"]', {
      element: (e) => void (page.head.alternate = e.getAttribute('href')!),
    })
    .on('meta[name=robots]', {
      element: (e) => void (page.head.robots = e.getAttribute('content')!),
    })
    .on('img', {
      element(e) {
        page.images.push({
          src: e.getAttribute('src') ?? '',
          width: e.getAttribute('width') ?? undefined,
          height: e.getAttribute('height') ?? undefined,
          alt: e.getAttribute('alt'),
        });
      },
    })
    .on('script[type="application/ld+json"]', {
      element(e) {
        jsonLd = '';
        e.onEndTag(() => void (page.jsonLd.push(jsonLd!), (jsonLd = undefined)));
      },
      text: (t) => void (jsonLd !== undefined && (jsonLd += t.text)),
    })
    .on('body', { text: (t) => void (page.text += t.text) })
    .transform(new Response(read(file)))
    .text();
  return page;
}

const pages = new Map<string, Page>();
for (const file of readdirSync(dist).filter((f) => f.endsWith('.html')))
  pages.set(file, await parse(file));

/** The dist/ HTML file a site path serves, if any. */
const fileFor = (path: string) =>
  path === '/'
    ? 'index.html'
    : pages.has(`${path.slice(1)}.html`)
      ? `${path.slice(1)}.html`
      : undefined;

const redirectSources = read('_redirects')
  .split('\n')
  .filter((line) => line.trim() && !line.trimStart().startsWith('#'))
  .map((line) => line.trim().split(/\s+/)[0]);

const outfit = readFileSync(
  new URL(import.meta.resolve('@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2')),
);

// Every page.
for (const [file, page] of pages) {
  if (page.h1 !== 1) fail(file, `${page.h1} <h1> elements; each page has exactly one`);
  const [font] = page.fonts;
  if (
    page.fonts.length !== 1 ||
    !/^\/_astro\/fonts\/[\w.-]+\.woff2$/.test(font) ||
    !existsSync(dist + font) ||
    !readFileSync(dist + font).equals(outfit)
  )
    fail(file, 'preload the local Outfit Latin font from the installed package');

  for (const { src, width, height, alt } of page.images) {
    if (!width || !height) fail(file, `<img ${src}> has no width/height`);
    if (alt === null) fail(file, `<img ${src}> has no alt`);
  }

  for (const { href } of page.links) {
    if (!href.startsWith('/') && !href.startsWith('#')) continue;
    const url = new URL(href, `${site.url}/${file.replace(/(index)?\.html$/, '')}`);
    const path = url.pathname;
    if (path !== '/' && path.endsWith('/')) fail(file, `link ${href} ends in a slash`);
    const target = fileFor(path);
    const resolves =
      target ?? (existsSync(`${dist}${path}`) || redirectSources.includes(path) ? path : undefined);
    if (!resolves) fail(file, `link ${href} leads nowhere (no page, file or redirect)`);
    const id = decodeURIComponent(url.hash.slice(1));
    if (id && target && !pages.get(target)!.ids.has(id))
      fail(file, `link ${href} points at #${id}, which ${target} doesn't have`);
  }

  if (page.text.includes('—')) fail(file, 'em dash in page text');
  if (file === '404.html') continue; // the 404 page has no footer

  // Footer: the profiles in `socials` order, then the public email.
  const profiles = page.links.filter((l) => l.inFooter && /\bme\b/.test(l.rel));
  const got = profiles.map((l) => l.href).join(' ');
  const want = socials.map((s) => s.href).join(' ');
  if (got !== want) fail(file, `footer profiles are [${got}], want socials order [${want}]`);
  for (const link of profiles) {
    const social = socials.find((s) => s.href === link.href);
    if (link.target !== '_blank' || link.rel !== 'me noopener noreferrer')
      fail(file, `${link.href} needs target="_blank" rel="me noopener noreferrer"`);
    if (social && link.label !== `${social.label}, opens in a new tab`)
      fail(
        file,
        `${link.href} is named "${link.label}", want "${social.label}, opens in a new tab"`,
      );
  }
  if (!page.links.some((l) => l.inFooter && l.href === `mailto:${site.email}`))
    fail(file, `footer has no mailto:${site.email}`);
}

// Head: canonical and Markdown copy on real pages; noindex on the 404.
for (const [file, path, markdown] of [
  ['index.html', '/', '/index.md'],
  ['about.html', '/about', '/about.md'],
] as const) {
  const { head, jsonLd } = pages.get(file)!;
  const canonical = path === '/' ? `${site.url}/` : `${site.url}${path}`;
  if (head.canonical !== canonical) fail(file, `canonical is ${head.canonical}, want ${canonical}`);
  if (head.alternate !== markdown)
    fail(file, `Markdown alternate is ${head.alternate}, want ${markdown}`);
  if (!existsSync(`${dist}${markdown}`)) fail(file, `${markdown} wasn't built`);
  if (head.robots) fail(file, `robots meta "${head.robots}" on an indexable page`);

  const sameAs = new Set(
    jsonLd.flatMap((block) => {
      const nodes = JSON.parse(block)['@graph'] ?? [JSON.parse(block)];
      return nodes
        .filter((n: { '@type'?: string }) => n['@type'] === 'Person')
        .flatMap((n: { sameAs?: string[] }) => n.sameAs ?? []);
    }),
  );
  for (const href of [...socials.map((s) => s.href), ...person.records])
    if (!sameAs.has(href)) fail(file, `structured data sameAs is missing ${href}`);
}
const notFound = pages.get('404.html');
if (notFound?.head.robots !== 'noindex')
  fail('404.html', 'needs <meta name="robots" content="noindex">');
if (notFound?.head.canonical) fail('404.html', 'has a canonical link');

// Home: one <h2> per pursuit, in `order`, id from the file name.
const pursuits = readdirSync('src/content/pursuits')
  .filter((f) => f.endsWith('.md'))
  .map((f) => {
    const front = readFileSync(`src/content/pursuits/${f}`, 'utf8');
    return {
      id: f.replace(/\.md$/, ''),
      title: front.match(/^title:\s*['"]?(.+?)['"]?\s*$/m)?.[1] ?? '',
      order: Number(front.match(/^order:\s*(\d+)/m)?.[1]),
    };
  })
  .sort((a, b) => a.order - b.order);
const home = pages.get('index.html')!;
const homeH2 = home.h2.map((h) => h.text.trim()).join(', ');
const wantH2 = pursuits.map((p) => p.title).join(', ');
if (homeH2 !== wantH2) fail('index.html', `pursuit headings are [${homeH2}], want [${wantH2}]`);
for (const { id } of pursuits) if (!home.ids.has(id)) fail('index.html', `/#${id} has no target`);

// Agent copies.
for (const file of ['llms.txt', 'index.md']) {
  const body = read(file);
  for (const { href } of socials) if (!body.includes(href)) fail(file, `doesn't list ${href}`);
}
const llms = read('llms.txt');
for (const copy of ['index.md', 'about.md'])
  if (!llms.includes(`${site.url}/${copy}`)) fail('llms.txt', `doesn't link ${site.url}/${copy}`);
if (!read('index.md').startsWith(`# ${site.name}`))
  fail('index.md', `doesn't start with "# ${site.name}"`);
const robots = read('robots.txt');
if (!robots.includes(`Sitemap: ${site.url}/sitemap-index.xml`))
  fail('robots.txt', 'has no Sitemap line for /sitemap-index.xml');
const locs = [...read('sitemap-0.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
const wantLocs = [`${site.url}/`, `${site.url}/about`];
if (locs.join() !== wantLocs.join()) fail('sitemap-0.xml', `lists [${locs}], want [${wantLocs}]`);

// Redirects: a renamed heading or page must not strand an old URL.
for (const line of read('_redirects').split('\n')) {
  const [from, to] = line.trim().split(/\s+/);
  if (!from || from.startsWith('#') || !to || to.includes(':')) continue;
  const url = new URL(to, site.url);
  const target = fileFor(url.pathname);
  if (!target && !existsSync(`${dist}${url.pathname}`))
    fail('_redirects', `${from} -> ${to}: ${url.pathname} doesn't exist`);
  const id = decodeURIComponent(url.hash.slice(1));
  if (id && target && !pages.get(target)!.ids.has(id))
    fail('_redirects', `${from} -> ${to}: ${target} has no #${id} (renamed heading?)`);
}

// Link-preview card: re-render with `bun run og` when its inputs change.
const stamp = existsSync(ogStamp) ? readFileSync(ogStamp, 'utf8').trim() : '';
if (stamp !== ogInputsHash())
  fail(ogStamp, 'the photo, name or title changed since the card was rendered; run `bun run og`');

// security.txt (RFC 9116): renew before it lapses, not after.
const expires = read('.well-known/security.txt').match(/^Expires: (.+)$/m)?.[1];
const daysLeft = expires ? (new Date(expires).getTime() - Date.now()) / 86_400_000 : NaN;
if (!(daysLeft >= 30))
  fail(
    'security.txt',
    `Expires ${expires ?? '(missing)'} is under 30 days away; renew it in public/.well-known/security.txt`,
  );

for (const problem of problems) console.log(`FAIL ${problem}`);
console.log(
  problems.length
    ? `\n${problems.length} problem(s)`
    : `ok   dist/: ${pages.size} pages and agent copies`,
);
process.exit(problems.length ? 1 : 0);
