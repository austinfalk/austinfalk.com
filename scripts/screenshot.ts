/// <reference types="bun" />
/**
 * Screenshots a page in headless Chromium.
 *
 *   bun run shot <url> <out.png> [width] [height] [--full]
 *
 * Defaults to 1440x900. `--full` captures the whole page while keeping the
 * viewport height, so full-screen (100dvh) sections render as they do live.
 */

import { launchBrowser } from './browser';
import { browserPath } from './browser-path';

const args = process.argv.slice(2);
const full = args.includes('--full');
const [url, out, w = '1440', h = '900'] = args.filter((a) => a !== '--full');
if (!url || !out) {
  console.error('usage: bun run shot <url> <out.png> [width] [height] [--full]');
  process.exit(1);
}

if (!browserPath) {
  console.error('No Chromium found; set CHROME_PATH to a Chromium-based browser.');
  process.exit(1);
}

await using browser = launchBrowser(browserPath);
const { send, navigate } = await browser.connect(10_000);

const width = Number(w);
const height = Number(h);
await send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: 1,
  mobile: width < 600,
});
await navigate(url);
await send('Runtime.evaluate', { expression: 'document.fonts.ready', awaitPromise: true });

let clip;
if (full) {
  const metrics = await send('Page.getLayoutMetrics');
  clip = { x: 0, y: 0, width, height: Math.ceil(metrics.cssContentSize.height), scale: 1 };
}
const shot = await send('Page.captureScreenshot', {
  format: 'png',
  captureBeyondViewport: full,
  ...(clip ? { clip } : {}),
});
await Bun.write(out, Buffer.from(shot.data, 'base64'));
console.log(`wrote ${out}`);
