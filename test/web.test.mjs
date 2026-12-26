// Documents on a web server, with the optional web access already granted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch, until } from './browser.mjs';

let chrome, server, base;
const hits = {};
before(async () => {
  server = createServer((request, reply) => {
    const path = request.url;
    hits[path] = (hits[path] ?? 0) + 1;
    if (path === '/euc.md') reply.setHeader('content-type', 'text/plain; charset=EUC-KR').end(Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]));
    else if (path === '/latin.md') reply.setHeader('content-type', 'text/plain; charset=iso-8859-1').end(Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    else if (path === '/slow.md' && hits[path] > 1) reply.writeHead(200, { 'content-type': 'text/plain' }).write('# 앞\n'); // never ends
    else reply.setHeader('content-type', 'text/plain; charset=utf-8').end('# 웹 글\n');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  chrome = await launch({ webAccess: true });
  // The background script hands web pages over once it has seen the permission.
  await until('the web script', () => chrome.asExtension(async () => (await chrome.scripting.getRegisteredContentScripts()).length > 0));
});
after(async () => {
  await chrome?.close();
  server.closeAllConnections();
  server.close();
});

const text = `document.getElementById('v-doc').textContent`;

for (const [path, title, shown] of [
  ['/a.md', 'a.md', '웹 글'],
  ['/README.MD', 'README.MD', '웹 글'],
  ['/100%.md', '100%.md', '웹 글'],
  ['/%C7%D1.md', '%C7%D1.md', '웹 글'],
  ['/euc.md', 'euc.md', '한글'],
  ['/latin.md', 'latin.md', 'café'],
]) {
  test(`${path} opens in the viewer`, async () => {
    const page = await chrome.open(base + path);
    await page.until(`document.title === ${JSON.stringify(title)} && ${text}.includes(${JSON.stringify(shown)})`);
    await page.close();
  });
}

test('a server that does not finish says so, first that it is waiting', async () => {
  const page = await chrome.open(`${base}/slow.md`, {
    before: () => {
      const { timeout } = AbortSignal;
      AbortSignal.timeout = () => timeout.call(AbortSignal, 2000);
    },
  });
  const hint = `document.getElementById('v-hint')?.textContent`;
  await page.until(`${hint}?.includes('받는 중입니다')`);
  await page.until(`${hint}?.includes('답을 끝내지 않았습니다')`);
  await page.close();
});

test('a document in an incognito window stays the text it is', async () => {
  const id = new URL(chrome.base).host;
  const extensions = await chrome.open('chrome://extensions/');
  await extensions.until('typeof chrome.developerPrivate === "object"');
  await extensions.evaluate(async (extensionId) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, incognitoAccess: true }); // loads it again
  }, id);
  await extensions.until(`chrome.developerPrivate.getExtensionInfo('${id}').then((info) => info.state === 'ENABLED' && info.incognitoAccess.isActive)`);
  await sleep(1000);
  const url = await chrome.file('secret.md', '# 가\n');
  await chrome.asExtension((u) => chrome.windows.create({ incognito: true, url: u }).then(() => true), url);
  await sleep(2000);
  const { targetInfos } = await chrome.send('Target.getTargets');
  assert.deepEqual(targetInfos.filter((t) => t.url.includes('secret.md')).map((t) => t.url), [url]);
});
