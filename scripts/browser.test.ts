/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { launchBrowser } from './browser';
import { browserPath } from './browser-path';

test('Chromium distinguishes fragment jumps, failed checks and unfinished loads', async () => {
  if (!browserPath) throw new Error('Set CHROME_PATH to a Chromium-based browser');
  using site = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === '/pending') return new Response(new ReadableStream());
      const html = path === '/slow' ? '<img src="/pending">' : '<section id="here"></section>';
      return new Response(html, { headers: { 'Content-Type': 'text/html' } });
    },
  });
  await using browser = launchBrowser(browserPath);
  const { navigate, send } = await browser.connect(30_000);
  const base = site.url.href;
  await navigate(base);
  await navigate(base + '#here', 1000);
  const { result } = await send('Runtime.evaluate', { expression: 'location.hash' });
  expect(result.value).toBe('#here');
  await expect(
    send('Runtime.evaluate', { expression: 'Promise.reject(Error("probe"))', awaitPromise: true }),
  ).rejects.toThrow('probe');
  await expect(navigate('http://127.0.0.1:1/')).rejects.toThrow('ERR_UNSAFE_PORT');
  await expect(navigate(base + 'slow#here', 1000)).rejects.toThrow('timed out');
}, 60_000);
