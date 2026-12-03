/// <reference types="bun" />
/**
 * The Chromium-based browser that shot, og and check:browser drive:
 * $CHROME_PATH, else chromium or Google Chrome. Undefined if none is found.
 */

import { existsSync } from 'node:fs';

export const browserPath = [
  process.env.CHROME_PATH,
  Bun.which('chromium'),
  Bun.which('chromium-browser'),
  Bun.which('google-chrome'),
  Bun.which('google-chrome-stable'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].find((p): p is string => !!p && existsSync(p));

/** Flags for a throwaway headless instance. CI runners can't use Chrome's sandbox. */
export const headlessFlags = (cdpPort: number, profile: string) => [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--hide-scrollbars',
  ...(process.env.CI ? ['--no-sandbox'] : []),
  `--remote-debugging-port=${cdpPort}`,
  `--user-data-dir=${profile}`,
];
