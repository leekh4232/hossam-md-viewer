// PDFs made by the viewer page in a headless browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';
import { launch, until } from './browser.mjs';

let chrome;
before(async () => (chrome = await launch()));
after(() => chrome?.close());

// Presses the PDF button; returns the message shown and the file made.
async function pdfOf(page) {
  const files = async () => await readdir(chrome.downloads).catch(() => []);
  const before = await files();
  await page.evaluate(() => {
    document.getElementById('v-toast').hidden = true;
    document.getElementById('v-pdf').click();
  });
  await until('the PDF', () => page.evaluate(`!document.getElementById('v-toast').hidden && document.getElementById('v-busy').hidden`), 180);
  const toast = await page.evaluate(`document.getElementById('v-toast').textContent`);
  const made = (await files()).find((name) => !before.includes(name));
  return { toast, bytes: made && (await readFile(`${chrome.downloads}/${made}`)) };
}

function noisePng(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), randomBytes(width * 3)])));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

test('a PDF larger than one message can hold is made', async () => {
  const names = [1, 2, 3, 4, 5].map((n) => `${n}.png`);
  const url = await chrome.file('big.md', names.map((name) => `![](${name})\n\n`).join(''));
  for (const name of names) await writeFile(new URL(name, url), noisePng(2200, 1700));
  const page = await chrome.view(url);
  const { toast, bytes } = await pdfOf(page);
  await page.close();
  assert.match(toast, /저장했습니다/);
  assert.ok(bytes.length > 50e6, `${bytes.length} bytes`);
  assert.match(bytes.subarray(-8).toString(), /%%EOF/);
});

for (const name of ['.숨김.md', '~메모.md', 'con.md', 'a\u200bb.md']) {
  const skip = name === 'con.md' && process.platform === 'win32'; // no such file there
  test(`a PDF of ${JSON.stringify(name)} is made`, { skip }, async () => {
    const page = await chrome.view(await chrome.file(name, '# 가\n'));
    const { toast, bytes } = await pdfOf(page);
    await page.close();
    assert.match(toast, /저장했습니다/);
    assert.ok(bytes);
  });
}

for (const [error, message] of [
  ['USER_CANCELED', /취소했습니다/],
  ['FILE_NO_SPACE', /공간이 없어/],
]) {
  test(`a download that ends with ${error} is not called saved`, async () => {
    const page = await chrome.view(await chrome.file('a.md', '# 가\n'));
    await page.evaluate((e) => {
      chrome.downloads.search = async () => [{ filename: '/Users/me/Downloads/a.pdf', state: 'interrupted', error: e }];
    }, error);
    const { toast } = await pdfOf(page);
    await page.close();
    assert.match(toast, message);
  });
}
test('the message names the folder the PDF went to', async () => {
  const page = await chrome.view(await chrome.file('a.md', '# 가\n'));
  await page.evaluate(() => {
    chrome.downloads.search = async () => [{ filename: 'C:\\문서\\과제\\a (1).pdf', state: 'complete' }];
  });
  const { toast } = await pdfOf(page);
  await page.close();
  assert.match(toast, /^a \(1\)\.pdf .*과제 폴더/);
});

test('a PDF is made in a tab that is out of sight', async () => {
  const page = await chrome.view(await chrome.file('a.md', '# 가\n'));
  const other = await chrome.open('about:blank');
  await chrome.send('Target.activateTarget', { targetId: other.targetId });
  await page.until('document.hidden');
  const { toast } = await pdfOf(page);
  await Promise.all([page.close(), other.close()]);
  assert.match(toast, /저장했습니다/);
});

test('a PDF waits for the images on the web', async () => {
  const server = createServer((_, reply) => setTimeout(() => reply.setHeader('content-type', 'image/png').end(noisePng(40, 40)), 4000));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const page = await chrome.view(await chrome.file('a.md', `![](http://127.0.0.1:${server.address().port}/a.png)\n`));
    const { bytes } = await pdfOf(page);
    await page.close();
    assert.ok(bytes.includes('/Subtype /Image'));
  } finally {
    server.close();
  }
});

test('an image that cannot be read does not hold a PDF up', async () => {
  const page = await chrome.view(await chrome.file('a.md', '![](없음.png)\n\n![](http://127.0.0.1:9/a.png)\n'));
  const start = Date.now();
  await pdfOf(page);
  await page.close();
  assert.ok(Date.now() - start < 5000);
});

test('the reading position at the end of a document survives a PDF', async () => {
  const page = await chrome.view(await chrome.file('a.md', `${'글 '.repeat(200)}\n\n`.repeat(40)));
  const top = `Math.round(document.getElementById('v-viewer').scrollTop)`;
  await page.evaluate(`document.getElementById('v-viewer').scrollTop = 1e6`);
  const before = await page.evaluate(top);
  await pdfOf(page);
  const now = await page.evaluate(top);
  await page.close();
  assert.ok(before > 1000);
  assert.equal(now, before);
});

test('a PDF in the colours of the screen has them in the margins too', async () => {
  await chrome.setSettings({ theme: 'dracula', pdfLook: 'screen' });
  const page = await chrome.view(await chrome.file('a.md', '# 가\n'));
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  const [colour, margins] = await page.evaluate(() => {
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
    return [getComputedStyle(document.documentElement).backgroundColor, rules.find((rule) => rule instanceof CSSPageRule)?.style.background];
  });
  await page.close();
  await chrome.setSettings(null);
  assert.equal(colour, 'rgb(40, 42, 54)');
  assert.equal(margins, 'var(--np-paper)');
});

test('running text is not read as HTML', async () => {
  await chrome.setSettings({ headerText: '<draft> a<b {file}' });
  const page = await chrome.view(await chrome.file('a&b.md', '# 가\n'));
  await page.evaluate(() => {
    const { connect } = chrome.runtime;
    chrome.runtime.connect = (info) => {
      const port = connect.call(chrome.runtime, info);
      const { postMessage } = port;
      port.postMessage = (message) => {
        window.sent = message.options.headerTemplate;
        postMessage.call(port, message);
      };
      return port;
    };
  });
  await pdfOf(page);
  const text = await page.evaluate(() => {
    const div = document.createElement('div');
    div.innerHTML = window.sent;
    return div.textContent;
  });
  await page.close();
  await chrome.setSettings(null);
  assert.equal(text, '<draft> a<b a&b');
});

for (const [settings, message] of [
  [{}, /인쇄·복사·편집은 막고 메모·양식 입력만 허용합니다.*이 비밀번호로 제한을 풀 수도/],
  [{ pdfPermissions: ['annot-forms', 'modify'] }, /인쇄·복사는 막고/],
  [{ pdfPermissions: ['annot-forms', 'modify', 'copy'], ownerPassword: 'x' }, /인쇄는 막고 .*만 허용합니다$/],
]) {
  test(`the password window explains the limits of ${JSON.stringify(settings)}`, async () => {
    await chrome.setSettings(settings);
    const page = await chrome.view(await chrome.file('a.md', '# 가\n'));
    await page.evaluate(`document.getElementById('v-pdf-lock').click()`);
    await page.until(`document.getElementById('v-pw').open`);
    const text = await page.evaluate(`document.getElementById('v-pw-desc').textContent`);
    await page.close();
    await chrome.setSettings(null);
    assert.match(text, message);
  });
}

test('a PDF gives the last column of a table its room', async () => {
  const row = (text) => `|${Array.from({ length: 7 }, (_, i) => ` ${text}${i} `).join('|')}|\n`;
  const table = row('제목') + '|' + '---|'.repeat(7) + '\n' + row('긴 내용 글자 번호') + row('긴 내용 글자 번호');
  const width = await chrome.inViewer('a.md', table, () => {
    window.dispatchEvent(new Event('beforeprint'));
    // A4 less the margins, as the print layout has it.
    document.getElementById('v-paper').style.cssText = 'width: 698px; padding: 0';
    const { width } = document.querySelector('#v-doc td:last-child').getBoundingClientRect();
    window.dispatchEvent(new Event('afterprint'));
    return width;
  }, { width: 1500, height: 900 });
  assert.ok(width > 60, `${width}px`);
});
