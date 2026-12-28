// Drives Chrome or Edge as a person would: real mouse clicks and typing, over the browser's own remote control
// (the DevTools Protocol). Node has the WebSocket for it built in, so there is nothing to install.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PLACES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, check, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    const found = await check().catch(() => null);   // the page may be loading: try again
    if (found) return found;
    if (Date.now() > end) throw new Error(`Waited ${timeout / 1000} s for ${what}`);
    await sleep(100);
  }
}

export async function openBrowser() {
  const program = PLACES.find((p) => p && existsSync(p));
  if (!program) throw new Error('Chrome or Edge was not found. Set CHROME_PATH to the browser program.');
  const profile = mkdtempSync(join(tmpdir(), 'markerplan-browser-'));
  const downloads = join(profile, 'downloads');
  const child = spawn(program, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1366,900',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });

  const portFile = join(profile, 'DevToolsActivePort');
  const [port, path] = await until('the browser to start', async () => readFileSync(portFile, 'utf8').split('\n')[1] && readFileSync(portFile, 'utf8').split('\n'));
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });

  const waiting = new Map(), pages = [], errors = [], finished = [], names = new Map();
  let last = 0;
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject, method });
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });
  socket.onmessage = async ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const call = waiting.get(m.id);
      waiting.delete(m.id);
      return m.error ? call.reject(new Error(`${call.method}: ${m.error.message}`)) : call.resolve(m.result);
    }
    const p = m.params;
    if (m.method === 'Target.attachedToTarget') {
      const id = p.sessionId;
      if (p.targetInfo.type === 'page') {
        pages.push(page(id, p.targetInfo.targetId));
        // listen before the tab runs its first script (it waits for us)
        await Promise.all(['Runtime.enable', 'Log.enable', 'Page.enable', 'DOM.enable'].map((x) => send(x, {}, id))).catch(() => {});
      }
      await send('Runtime.runIfWaitingForDebugger', {}, id).catch(() => {});
    } else if (m.method === 'Target.detachedFromTarget') {
      const at = pages.findIndex((x) => x.session === p.sessionId);
      if (at >= 0) pages[at].closed = true;
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push(p.exceptionDetails.exception?.description?.split('\n')[0] || p.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && p.type === 'error') {
      errors.push(p.args.map((a) => a.value ?? a.description).join(' '));
    } else if (m.method === 'Log.entryAdded' && p.entry.level === 'error' && p.entry.source !== 'network') {
      errors.push(p.entry.text);   // includes what the Content-Security-Policy blocks
    } else if (m.method === 'Browser.downloadWillBegin') {
      names.set(p.guid, p.suggestedFilename);
    } else if (m.method === 'Browser.downloadProgress' && p.state === 'completed') {
      finished.push({ name: names.get(p.guid), path: join(downloads, p.guid) });
    }
  };

  function page(session, target) {
    const self = {
      session, target, closed: false,
      send: (method, params) => send(method, params, session),
      async eval(fn, ...args) {
        const r = await self.send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      waitFor: (what, fn, ...args) => until(what, () => self.eval(fn, ...args)),
      goto: async (url) => {
        await self.send('Page.navigate', { url });
        await self.waitFor(`${url} to load`, () => document.readyState === 'complete');
      },
      // The first element on screen that matches, and whose text matches `text` (a regular expression).
      // A click goes to what is really on top there, so a button that something covers is not clicked.
      async click(selector, text) {
        const spot = await until(`something to click: ${selector} ${text || ''}`, () => self.eval((sel, re) => {
          const node = [...document.querySelectorAll(sel)].find((x) => x.getClientRects().length && !x.disabled
            && (!re || new RegExp(re).test((x.getAttribute('aria-label') || x.textContent).trim())));
          if (!node) return null;
          node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          const r = node.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          const top = document.elementFromPoint(x, y);
          return top && (node === top || node.contains(top) || top.closest('label')?.control === node) ? { x, y } : null;
        }, selector, text?.source ?? null));
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
          await self.send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
        }
      },
      async press(key) {
        const code = { Enter: 13, Tab: 9, Escape: 27 }[key];
        const event = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
        await self.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(key === 'Enter' ? { text: '\r' } : {}) });
        await self.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
      },
      // Replaces what a box holds by typing, then leaves the box.
      async type(selector, text) {
        await self.click(selector);
        await self.eval((sel) => document.querySelector(sel).select?.(), selector);
        await self.send('Input.insertText', { text });
        await self.press('Tab');
      },
      async choose(selector, ...files) {
        const { root } = await self.send('DOM.getDocument');
        const { nodeId } = await self.send('DOM.querySelector', { nodeId: root.nodeId, selector });
        await self.send('DOM.setFileInputFiles', { nodeId, files });
      },
      text: (selector) => self.eval((sel) => document.querySelector(sel)?.textContent.trim() ?? null, selector),
      screenshot: async () => Buffer.from((await self.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
    };
    return self;
  }

  await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: downloads, eventsEnabled: true });
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  const first = await until('the first tab', async () => pages[0]);
  await until('the first tab to be ready', () => first.eval(() => true));

  return {
    page: first, errors,
    tabs: () => pages.filter((p) => !p.closed),
    // the tab that opens when `act` is done
    async newTab(act) {
      const before = pages.length;
      await act();
      const tab = await until('a new tab', async () => pages[before]);
      await until('the new tab to have its page', () => tab.eval(() => document.readyState === 'complete' && Boolean(document.querySelector('h1'))));
      return tab;
    },
    async download(act) {
      const before = finished.length;
      await act();
      const file = await until('a download', async () => finished[before], 30000);
      return { name: file.name, bytes: readFileSync(file.path) };
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await new Promise((resolve) => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); setTimeout(() => { child.kill(); resolve(); }, 5000); } });
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    },
  };
}
