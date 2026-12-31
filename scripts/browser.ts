/// <reference types="bun" />
import { EventEmitter, on, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { headlessFlags } from './browser-path';

export function launchBrowser(path: string, ...flags: string[]) {
  const profile = mkdtempSync(join(tmpdir(), 'headless-'));
  const removeProfile = () => rmSync(profile, { recursive: true, force: true });
  let launcher: Bun.Subprocess;
  try {
    launcher = Bun.spawn([path, ...headlessFlags(profile), ...flags, 'about:blank'], {
      detached: true,
      stdout: 'ignore',
      stderr: 'ignore',
    });
  } catch (error) {
    removeProfile();
    throw error;
  }

  let ws: WebSocket | undefined;
  async function connect(timeout: number) {
    const startup = AbortSignal.timeout(timeout);
    const file = Bun.file(join(profile, 'DevToolsActivePort'));
    while (!startup.aborted && launcher.exitCode === null && launcher.signalCode === null) {
      const [port, endpoint] = (await file.text().catch(() => '')).trim().split(/\r?\n/);
      if (/^\d+$/.test(port) && endpoint?.startsWith('/devtools/browser/')) {
        ws = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
        return attachPage(ws, startup);
      }
      await Bun.sleep(100);
    }
    throw new Error(`${path} did not start`);
  }

  // Brave's launcher waits for the actual browser. Killing just the launcher
  // leaves the browser writing to its profile.
  function signalGroup(signal: 0 | 'SIGKILL') {
    try {
      return process.kill(-launcher.pid, signal);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false;
      throw error;
    }
  }

  async function stopped(timeout: number) {
    const deadline = AbortSignal.timeout(timeout);
    while (!deadline.aborted) {
      if (launcher.exitCode !== null || launcher.signalCode !== null) {
        await launcher.exited;
        if (!signalGroup(0)) return true;
      }
      await Bun.sleep(50);
    }
    return false;
  }

  async function close() {
    const connected = ws?.readyState === WebSocket.OPEN;
    if (connected) ws?.send(JSON.stringify({ id: 0, method: 'Browser.close' }));
    const graceful = await stopped(connected ? 5000 : 500);
    if (!graceful) {
      ws?.close();
      if (launcher.exitCode === null && launcher.signalCode === null) signalGroup('SIGKILL');
      if (!(await stopped(2000))) {
        launcher.unref();
        console.error(`Browser shutdown unconfirmed, keeping ${profile}`);
        process.exitCode = 1;
        return;
      }
    }
    removeProfile();
    if (!graceful || launcher.exitCode !== 0 || (ws && !connected)) {
      console.error(`Browser exited unexpectedly (${launcher.signalCode ?? launcher.exitCode})`);
      process.exitCode = 1;
    }
  }

  // The detached browser won't receive terminal signals. An interrupt and
  // normal disposal can overlap when Browser.close rejects an in-flight call.
  let closing: Promise<void> | undefined;
  const dispose = () =>
    (closing ??= close().finally(() => {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
    }));
  const interrupt = () => void dispose().finally(() => process.exit(130));
  const terminate = () => void dispose().finally(() => process.exit(143));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  return { connect, [Symbol.asyncDispose]: dispose };
}

async function attachPage(ws: WebSocket, startup: AbortSignal) {
  const closed = new AbortController();
  ws.onclose = ws.onerror = () => closed.abort();
  const messages = new EventEmitter();
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data));
    messages.emit(String(msg.id ?? msg.method), msg);
  };
  await once(ws, 'open', { signal: AbortSignal.any([startup, closed.signal]) });

  let id = 0;
  let sessionId: string | undefined;
  async function send(method: string, params: object = {}, timeout = AbortSignal.timeout(30_000)) {
    const signal = AbortSignal.any([timeout, closed.signal]);
    const replyEvent = once(messages, String(++id), { signal });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
    const [reply] = await replyEvent;
    if (reply.error) throw new Error(reply.error.message);
    const exception = reply.result?.exceptionDetails;
    if (exception) throw new Error(exception.exception?.description ?? exception.text);
    return reply.result;
  }

  while (!sessionId) {
    const { targetInfos } = await send('Target.getTargets', {}, startup);
    const page = targetInfos.find((t: { type: string }) => t.type === 'page');
    if (page) {
      const { targetId } = page;
      sessionId = (await send('Target.attachToTarget', { targetId, flatten: true }, startup))
        .sessionId;
    } else await Bun.sleep(100);
  }
  await send('Page.enable');
  await send('Page.setLifecycleEventsEnabled', { enabled: true });
  async function navigate(url: string, timeout = 15_000) {
    const deadline = AbortSignal.timeout(timeout);
    const signal = AbortSignal.any([deadline, closed.signal]);
    await using events = on(messages, 'Page.lifecycleEvent', { signal });
    try {
      const { loaderId, errorText } = await send('Page.navigate', { url }, deadline);
      if (errorText) throw new Error(`Failed to navigate to ${url}: ${errorText}`);
      if (!loaderId) return; // Same-document navigation has no new load event.
      for await (const [{ params }] of events) {
        if (params.loaderId === loaderId && params.name === 'load') return;
      }
    } catch (error) {
      if (deadline.aborted) throw new Error(`Navigation timed out for ${url}`, { cause: error });
      throw error;
    }
  }
  return { send, navigate };
}
