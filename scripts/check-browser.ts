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

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserPath, headlessFlags } from './browser-path';

if (!browserPath) {
  const msg = 'no Chromium found; set CHROME_PATH to a Chromium-based browser';
  console.log(process.env.CI ? `FAIL ${msg}` : `SKIP ${msg}`);
  process.exit(process.env.CI ? 1 : 0);
}
if (!existsSync('dist/index.html')) {
  console.log('FAIL dist/ has no build; run `bun run build` first');
  process.exit(1);
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });

const problems: string[] = [];
const fail = (where: string, why: string) => problems.push(`${where}: ${why}`);

const sitePort = await freePort();
const base = `http://127.0.0.1:${sitePort}`;
const server = Bun.spawn(
  ['./node_modules/.bin/wrangler', 'dev', '--port', String(sitePort), '--ip', '127.0.0.1'],
  { stdout: 'ignore', stderr: 'ignore' },
);
const cdpPort = await freePort();
const profile = mkdtempSync(join(tmpdir(), 'check-browser-'));
// Desktop is a mouse even on runners that report no hover; the phone pass
// switches to touch emulation.
const desktopInput =
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4';
const browser = Bun.spawn(
  [browserPath, ...headlessFlags(cdpPort, profile), desktopInput, 'about:blank'],
  {
    stdout: 'ignore',
    stderr: 'ignore',
  },
);
const cleanup = () => {
  server.kill();
  browser.kill();
  rmSync(profile, { recursive: true, force: true });
};
process.on('exit', cleanup);

async function waitFor<T>(what: string, probe: () => Promise<T | undefined>, tries = 60) {
  for (let i = 0; i < tries; i++) {
    const value = await probe().catch(() => undefined);
    if (value) return value;
    await Bun.sleep(500);
  }
  console.log(`FAIL ${what} didn't start`);
  process.exit(1);
}

await waitFor('wrangler dev', async () => (await fetch(`${base}/`)).ok || undefined);
const wsUrl = await waitFor('the browser', async () => {
  const targets = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  return targets.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
});

// Minimal Chrome DevTools Protocol client.
const ws = new WebSocket(wsUrl);
await new Promise((resolve) => (ws.onopen = resolve));
let nextId = 0;
const pending = new Map<number, (msg: any) => void>();
const listeners = new Set<(msg: any) => void>();
ws.onmessage = (event) => {
  const msg = JSON.parse(String(event.data));
  if (msg.id) pending.get(msg.id)?.(msg);
  else for (const listen of listeners) listen(msg);
};
const send = (method: string, params: object = {}) =>
  new Promise<any>((resolve, reject) => {
    pending.set(++nextId, (msg) =>
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result),
    );
    ws.send(JSON.stringify({ id: nextId, method, params }));
  });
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
    console.log(
      `FAIL ${path}: hover is ${hover} at ${phone ? 'phone' : 'desktop'} width; the checks assume ${!phone}`,
    );
    process.exit(1);
  }
}

async function goto(path: string) {
  const loaded = new Promise<void>((resolve) => {
    const listen = (msg: any) => {
      if (msg.method === 'Page.loadEventFired') {
        listeners.delete(listen);
        resolve();
      }
    };
    listeners.add(listen);
  });
  await send('Page.navigate', { url: base + path });
  await Promise.race([loaded, Bun.sleep(15_000)]);
  await evaluate('document.fonts.ready.then(() => true)');
}

async function pressTab() {
  const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}

await send('Page.enable');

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

ws.close();
for (const problem of problems) console.log(`FAIL ${problem}`);
console.log(
  problems.length
    ? `\n${problems.length} problem(s)`
    : `ok   browser: focus, deep links, phone layout (${browserPath.split('/').pop()})`,
);
cleanup();
process.exit(problems.length ? 1 : 0);
