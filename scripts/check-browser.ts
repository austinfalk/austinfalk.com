/// <reference types="bun" />
/**
 * Checks what only a real browser can see, on the built site served by
 * `wrangler dev` (so _redirects and _headers apply):
 * - desktop: Tab reaches every visible link, each with a mustard focus ring
 * - desktop: a deep link (/#<first pursuit>) puts its section near the top
 * - phone (390×844, touch): no sideways scroll on / and /about, and the
 *   hover-only heading anchors are hidden
 *
 *   bun run build && bun run check:browser
 *
 * Finds the browser with browser-path.ts. Without one it
 * skips locally and fails in CI.
 */

import { existsSync } from 'node:fs';
import { launchBrowser } from './browser';
import { browserPath } from './browser-path';
import { freePort } from './free-port';

if (!browserPath) {
  const msg = 'no Chromium found; set CHROME_PATH to a Chromium-based browser';
  console.log(process.env.CI ? `FAIL ${msg}` : `SKIP ${msg}`);
  process.exit(process.env.CI ? 1 : 0);
}
if (!existsSync('dist/index.html')) {
  console.log('FAIL dist/ has no build; run `bun run build` first');
  process.exit(1);
}

const problems: string[] = [];
const fail = (where: string, why: string) => problems.push(`${where}: ${why}`);

const sitePort = await freePort();
const base = `http://127.0.0.1:${sitePort}`;
const server = Bun.spawn(
  ['./node_modules/.bin/wrangler', 'dev', '--port', String(sitePort), '--ip', '127.0.0.1'],
  { stdout: 'ignore', stderr: 'ignore' },
);
server.unref();
process.once('exit', () => server.kill());
const startup = AbortSignal.timeout(30_000);
while (
  !(await fetch(`${base}/`, { signal: startup })
    .then((r) => r.ok)
    .catch(() => false))
) {
  if (startup.aborted) throw new Error("FAIL wrangler dev didn't start");
  await Bun.sleep(500);
}

// Desktop is a mouse even on runners that report no hover; the phone pass
// switches to touch emulation.
const desktopInput =
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4';
await using browser = launchBrowser(browserPath, desktopInput);
const { send, navigate } = await browser.connect(30_000);
const evaluate = async <T>(expression: string): Promise<T> =>
  (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result
    .value;

async function viewport(phone: boolean) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: phone ? 390 : 1440,
    height: phone ? 844 : 900,
    deviceScaleFactor: 1,
    mobile: phone,
  });
  await send(
    'Emulation.setTouchEmulationEnabled',
    phone ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
  );
}

/** Fails loudly when the viewport isn't the input type the checks assume. */
async function assertHover(path: string, phone: boolean) {
  const hover = await evaluate<boolean>(`matchMedia('(hover: hover)').matches`);
  if (hover === phone) {
    throw new Error(
      `FAIL ${path}: hover is ${hover} at ${phone ? 'phone' : 'desktop'} width; the checks assume ${!phone}`,
    );
  }
}

async function goto(path: string) {
  await navigate(base + path);
  await evaluate('document.fonts.ready.then(() => true)');
}

async function pressTab() {
  const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}

// The accent as the browser resolves it, to compare focus rings against.
const accentOf = `(() => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--ring)';
  document.body.append(probe);
  const rgb = getComputedStyle(probe).color.match(/[\\d.]+/g).slice(0, 3).map(Number);
  probe.remove();
  return rgb;
})()`;

/** True when a computed color string is the accent (any alpha, rgb or srgb form). */
const isAccent = (color: string, accent: number[]) => {
  const rgb = color.startsWith('rgb') ? '' : color;
  const nums = (color.match(/[\d.]+/g) ?? []).map(Number);
  const channels = rgb.startsWith('color(srgb')
    ? nums.slice(0, 3).map((n) => n * 255)
    : nums.slice(0, 3);
  return channels.length === 3 && channels.every((n, i) => Math.abs(n - accent[i]) <= 2);
};

for (const path of ['/', '/about']) {
  await viewport(false);
  await goto(path);
  await assertHover(path, false);
  const accent = await evaluate<number[]>(accentOf);
  const visibleLinks = await evaluate<string[]>(`[...document.querySelectorAll('a[href]')]
    .filter((a) => a.getClientRects().length && getComputedStyle(a).visibility !== 'hidden')
    .map((a) => a.getAttribute('href'))`);
  const reached = new Map<string, { focusVisible: boolean; outline: string; ring: string }>();
  for (let i = 0; i < visibleLinks.length + 5; i++) {
    await pressTab();
    // Read the ring after its transition (the icon buttons animate it in).
    const focus = await evaluate<{
      href: string;
      focusVisible: boolean;
      outline: string;
      ring: string;
    } | null>(`(async () => {
      const el = document.activeElement;
      if (!el || el === document.body || !el.matches('a[href]')) return null;
      await Promise.race([
        Promise.all(el.getAnimations().map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 1000)),
      ]);
      const s = getComputedStyle(el);
      return {
        href: el.getAttribute('href'),
        focusVisible: el.matches(':focus-visible'),
        outline: s.outlineStyle === 'none' ? '' : s.outlineColor,
        ring: s.boxShadow === 'none' ? '' : s.boxShadow,
      };
    })()`);
    if (focus && !reached.has(focus.href)) reached.set(focus.href, focus);
  }
  for (const href of visibleLinks) {
    const focus = reached.get(href);
    if (!focus) fail(path, `Tab never reaches ${href}`);
    else if (!focus.focusVisible) fail(path, `${href} takes focus without :focus-visible`);
    else if (
      !isAccent(focus.outline, accent) &&
      !(focus.ring.match(/(?:rgba?|color)\([^)]*\)/g) ?? []).some((c) => isAccent(c, accent))
    )
      fail(
        path,
        `${href} has no mustard focus ring (outline "${focus.outline}", ring "${focus.ring}")`,
      );
  }
}

// A deep link lands with its section near the top of the window.
await viewport(false);
await goto('/');
const firstSection = await evaluate<string | null>(
  `document.querySelector('main section[id]')?.id ?? null`,
);
if (!firstSection) fail('/', 'no section with an id to deep-link');
else {
  await goto(`/#${firstSection}`);
  await Bun.sleep(300);
  const top = await evaluate<number>(
    `document.getElementById(${JSON.stringify(firstSection)}).getBoundingClientRect().top`,
  );
  if (top < -1 || top > 120)
    fail(`/#${firstSection}`, `section lands at top ${Math.round(top)}px, want 0-120`);
}

// Phone: nothing runs off the side, and hover-only anchors are hidden.
await viewport(true);
for (const path of ['/', '/about']) {
  await goto(path);
  await assertHover(path, true);
  const layout = await evaluate<{ overflow: number; shownAnchors: number }>(`({
    // Against the device width: mobile emulation widens innerWidth to fit overflow.
    overflow: document.documentElement.scrollWidth - 390,
    shownAnchors: [...document.querySelectorAll('.heading-anchor')]
      .filter((a) => getComputedStyle(a).display !== 'none').length,
  })`);
  if (layout.overflow > 0) fail(`${path} at 390px`, `scrolls sideways by ${layout.overflow}px`);
  if (layout.shownAnchors)
    fail(`${path} at 390px`, `${layout.shownAnchors} hover-only # anchors shown on touch`);
}

for (const problem of problems) console.log(`FAIL ${problem}`);
console.log(
  problems.length
    ? `\n${problems.length} problem(s)`
    : `ok   browser: focus, deep links, phone layout (${browserPath.split('/').pop()})`,
);
process.exitCode = problems.length ? 1 : 0;
