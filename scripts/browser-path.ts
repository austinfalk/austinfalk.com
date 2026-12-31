/// <reference types="bun" />
function findBrowser() {
  const configured = process.env.CHROME_PATH;
  if (configured !== undefined) {
    const path = Bun.which(configured);
    if (!path) throw new Error('CHROME_PATH must point to an executable Chromium-based browser');
    return path;
  }
  return (
    Bun.which('chromium') ??
    Bun.which('chromium-browser') ??
    Bun.which('google-chrome') ??
    Bun.which('google-chrome-stable') ??
    Bun.which('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ??
    Bun.which('/Applications/Chromium.app/Contents/MacOS/Chromium') ??
    Bun.which('/Applications/Brave Origin.app/Contents/MacOS/Brave Origin') ??
    Bun.which('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser')
  );
}

export const browserPath = findBrowser();

/** Flags for a throwaway headless instance. CI runners can't use Chrome's sandbox. */
export const headlessFlags = (profile: string) => [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--hide-scrollbars',
  ...(process.env.CI ? ['--no-sandbox'] : []),
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
];
