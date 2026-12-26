// The extension in a real browser without a window, driven over the DevTools
// protocol. Needs Chrome for Testing or Chromium:
//   CHROME=<path to the browser> npm test
// EXTENSION=<folder> tests another copy of the extension.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

export const EXTENSION = process.env.EXTENSION ? resolve(process.env.EXTENSION) : join(import.meta.dirname, '../extension');

// Patient, as a computer busy with other work can be many times slower.
export async function until(what, check, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`timed out: ${what}`);
}

// webAccess: a copy of the extension that has the optional http(s) permission,
// which only a click in a visible browser could grant.
export async function launch({ webAccess = false } = {}) {
  assert.ok(process.env.CHROME, 'set CHROME to a Chrome for Testing or Chromium binary');
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'md-viewer-test-')));
  let extension = EXTENSION;
  if (webAccess) {
    extension = join(dir, 'extension');
    await cp(EXTENSION, extension, { recursive: true });
    const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
    manifest.host_permissions.push(...manifest.optional_host_permissions);
    delete manifest.optional_host_permissions;
    await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
  }

  const browser = spawn(
    process.env.CHROME,
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}/profile`, '--enable-unsafe-extension-debugging', '--no-first-run', '--use-mock-keychain', 'about:blank'],
    { stdio: 'ignore' }
  );
  process.once('exit', () => browser.kill()); // a failed test file leaves none behind
  const [port, path] = await until('browser start', async () => {
    const lines = (await readFile(`${dir}/profile/DevToolsActivePort`, 'utf8').catch(() => '')).split('\n');
    return lines[1] && lines;
  });
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await once(socket, 'open');
  let calls = 0;
  const waiting = new Map();
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const call = waiting.get(id);
    waiting.delete(id);
    if (error) call?.fail(new Error(error.message));
    else call?.done(result);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((done, fail) => {
      waiting.set(++calls, { done, fail });
      socket.send(JSON.stringify({ id: calls, method, params, sessionId }));
    });

  const { id } = await send('Extensions.loadUnpacked', { path: extension });
  const base = `chrome-extension://${id}/`;
  const downloads = join(dir, 'downloads');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });

  // A tab. evaluate() takes an expression, or a function and its arguments.
  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = {
      targetId,
      send: (method, params) => send(method, params, sessionId),
      async evaluate(code, ...args) {
        const expression = typeof code === 'function' ? `(${code})(${args.map((arg) => JSON.stringify(arg)).join(',')})` : code;
        const { result, exceptionDetails } = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      },
      // Waits for an expression to be true; there may be no page while it loads.
      until: (code) => until(String(code), () => page.evaluate(code).catch(() => false)),
      // Loads the page again and waits until the expression holds in the new one.
      async reload(code) {
        await page.evaluate('window.isOld = true');
        await page.send('Page.reload');
        await page.until(`!window.isOld && ${code}`);
      },
      goto: (to) => page.send('Page.navigate', { url: to }),
      close: () => send('Target.closeTarget', { targetId }),
    };
    await page.send('Page.enable');
    return page;
  }

  async function open(url, { width, height, before } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const page = await attach(targetId);
    if (before) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${before})()` });
    if (width) await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await page.goto(url);
    return page;
  }

  // The viewer with a file:// or web address, once the document is drawn.
  async function view(url, options) {
    const page = await open(`${base}viewer.html?file=${encodeURIComponent(url)}`, options);
    await page.until(`document.title !== 'Hossam MD Viewer' && document.title !== ''`);
    return page;
  }

  // Runs in the extension's popup page, which has every chrome.* API.
  async function asExtension(run, ...args) {
    const page = await open(`${base}popup.html`);
    try {
      await page.until(`location.href.startsWith('chrome-extension') && document.readyState === 'complete'`);
      return await page.evaluate(run, ...args);
    } finally {
      await page.close();
    }
  }

  // null puts every setting back.
  const setSettings = (values) => asExtension((v) => (v ? chrome.storage.local.set(v) : chrome.storage.local.clear()), values);

  // Writes a file of its own folder; returns its file:// address.
  let files = 0;
  async function file(name, content) {
    const folder = await mkdtemp(join(dir, `f${++files}-`));
    await writeFile(join(folder, name), content);
    return pathToFileURL(join(folder, name)).href;
  }

  // Opens a document, runs a function in the page and closes the tab.
  async function inViewer(name, content, run, { settings, ...options } = {}) {
    if (settings) await setSettings(settings);
    const page = await view(await file(name, content), options);
    try {
      return await page.evaluate(run);
    } finally {
      await page.close();
      if (settings) await setSettings(null);
    }
  }

  return {
    dir,
    base,
    downloads,
    send,
    attach,
    open,
    view,
    asExtension,
    setSettings,
    file,
    inViewer,
    async close() {
      socket.close();
      if (browser.exitCode === null) {
        browser.kill();
        await once(browser, 'exit');
      }
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
