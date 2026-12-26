// The viewer in an incognito window, which has its own copy of the extension
// ("split") but the same settings.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch, until } from './browser.mjs';

let chrome, server;
before(async () => {
  server = createServer((_, reply) => reply.setHeader('content-type', 'text/plain; charset=utf-8').end('# 웹 글\n'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  chrome = await launch({ webAccess: true });
  const id = new URL(chrome.base).host;
  const extensions = await chrome.open('chrome://extensions/');
  await extensions.until('typeof chrome.developerPrivate === "object"');
  await extensions.evaluate(async (extensionId) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, incognitoAccess: true }); // loads it again
  }, id);
  await extensions.until(`chrome.developerPrivate.getExtensionInfo('${id}').then((info) => info.state === 'ENABLED' && info.incognitoAccess.isActive)`);
  await sleep(1000);
  await until('the web script', () => chrome.asExtension(async () => (await chrome.scripting.getRegisteredContentScripts()).length > 0));
});
after(async () => {
  await chrome?.close();
  server.closeAllConnections();
  server.close();
});

const text = `document.getElementById('v-doc')?.textContent`;
const tabs = async () => (await chrome.send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page');

// A new incognito window with this address.
async function openPrivate(url) {
  const known = new Set((await tabs()).map((t) => t.targetId));
  await chrome.asExtension((u) => chrome.windows.create({ incognito: true, url: u }).then(() => true), url);
  const tab = await until('the incognito tab', async () => (await tabs()).find((t) => !known.has(t.targetId) && !t.url.endsWith('popup.html')));
  return chrome.attach(tab.targetId);
}

// The empty viewer with a file picked: a real handle, with no permission prompt.
async function pickFile(page, name, content) {
  await page.until(`document.getElementById('v-empty')?.hidden === false`);
  await page.evaluate(
    async (n, c) => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(n, { create: true });
      const out = await handle.createWritable();
      await out.write(c);
      await out.close();
      window.showOpenFilePicker = async () => [handle];
      document.getElementById('v-file').closest('label').click();
    },
    name,
    content
  );
  await page.until(`document.title === ${JSON.stringify(name)}`);
}

test('a file:// and a web document open in the viewer', async () => {
  for (const url of [await chrome.file('secret.md', '# 비밀 글\n'), `http://127.0.0.1:${server.address().port}/secret.md`]) {
    const page = await openPrivate(url);
    await page.until(`location.protocol === 'chrome-extension:' && ${text}?.includes('글')`);
    assert.equal(await page.evaluate('chrome.extension.inIncognitoContext'), true);
    await page.close();
  }
});

test('the settings are the ones of the other windows, both ways', async () => {
  const url = await chrome.file('a.md', '# 가\n');
  const mine = await chrome.view(url);
  const page = await openPrivate(url);
  const theme = `document.getElementById('v-theme-name').textContent`;
  await page.until(`${text}?.includes('가')`);
  await chrome.setSettings({ theme: 'dracula' });
  await page.until(`${theme} === 'Dracula'`);
  await page.evaluate(() => chrome.storage.local.set({ theme: 'light' }));
  await mine.until(`${theme} === 'Orca Light'`);
  await chrome.setSettings({ autoOpen: false });
  const plain = await openPrivate(url);
  await sleep(1000);
  assert.equal(await plain.evaluate('location.href'), url);
  await chrome.setSettings(null);
  for (const p of [mine, page, plain]) await p.close();
});

test('a document in another window opens once, and its record outlives an incognito window', async () => {
  const mine = await chrome.open(`${chrome.base}viewer.html`);
  await pickFile(mine, 'mine.md', '# 내 글\n');
  const page = await openPrivate(`${chrome.base}viewer.html`);
  await pickFile(page, 'secret.md', '# 비밀 글\n');
  const records = async () => {
    const db = await new Promise((r) => (indexedDB.open('open-files').onsuccess = (e) => r(e.target.result)));
    const all = await new Promise((r) => (db.transaction('files').objectStore('files').getAll().onsuccess = (e) => r(e.target.result)));
    db.close();
    return all.map((file) => file.name);
  };
  await sleep(300);
  assert.deepEqual(await mine.evaluate(records), ['mine.md']);
  // Whether or not Chrome keeps a file handle here, the page says what happened.
  await page.send('Page.reload');
  await sleep(500);
  await page.until(`${text}?.includes('비밀 글') || document.getElementById('v-hint')?.textContent.includes('기록이 없습니다')`);
  await page.close();
  await mine.send('Page.reload');
  await sleep(500);
  await mine.until(`${text}?.includes('내 글')`);
  await mine.close();

  const url = await chrome.file('once.md', '# 한 번\n');
  const other = await chrome.open(url);
  await other.until(`${text}?.includes('한 번')`);
  await sleep(500);
  assert.equal((await tabs()).filter((t) => t.url.includes('once.md')).length, 1);
  await other.close();
});

test('a PDF is made', async () => {
  const page = await openPrivate(await chrome.file('secret.md', '# 비밀 글\n'));
  await page.until(`${text}?.includes('비밀 글')`);
  await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: chrome.downloads }); // a headless browser refuses otherwise
  const files = () => readdir(chrome.downloads).catch(() => []);
  const before = await files();
  await page.evaluate(`document.getElementById('v-pdf').click()`);
  await page.until(`!document.getElementById('v-toast').hidden`);
  assert.match(await page.evaluate(`document.getElementById('v-toast').textContent`), /저장했습니다/);
  const made = (await files()).find((name) => !before.includes(name));
  assert.match((await readFile(`${chrome.downloads}/${made}`)).subarray(0, 5).toString(), /%PDF/);
  await page.close();
});

test('a mark is written to the file', async () => {
  const page = await openPrivate(`${chrome.base}viewer.html`);
  await pickFile(page, 'mark.md', '앞 target 뒤\n');
  await page.evaluate(() => {
    const node = document.createTreeWalker(document.getElementById('v-doc'), NodeFilter.SHOW_TEXT);
    while (node.nextNode() && !node.currentNode.data.includes('target'));
    getSelection().setBaseAndExtent(node.currentNode, 2, node.currentNode, 8);
    document.getElementById('v-doc').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.until(`!document.getElementById('v-marker').hidden`);
  await page.evaluate(`document.querySelector('#v-marker [data-tag=b]').click()`);
  await page.until(`document.querySelector('#v-doc b')?.textContent === 'target'`);
  assert.equal(await page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('mark.md')).getFile()).text()), '앞 <b>target</b> 뒤\n');
  await page.close();
});
