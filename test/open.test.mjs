// Opening, following links and watching files in a headless browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch, until } from './browser.mjs';

let chrome;
before(async () => (chrome = await launch()));
after(() => chrome?.close());

const text = `document.getElementById('v-doc').textContent`;
const scrollTop = `Math.round(document.getElementById('v-viewer').scrollTop)`;
const LONG = `${'글 '.repeat(200)}\n\n`.repeat(20);
const WIDE = { width: 1400, height: 800 }; // room for the minimap
const SVG = (height) => `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="${height}"><rect width="300" height="${height}"/></svg>`;

// ---------- encodings ----------

const cp949 = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]); // 한글
for (const [label, bytes, shown] of [
  ['CP949', Buffer.concat([Buffer.from('# a\n\n'), cp949, Buffer.from(' abc\n')]), '한글 abc'],
  ['UTF-16 (LE)', Buffer.from('\ufeff한글 abc\n', 'utf16le'), '한글 abc'],
  ['UTF-16 (BE)', Buffer.from('\ufeff한글 abc\n', 'utf16le').swap16(), '한글 abc'],
  ['UTF-8 with one bad byte', Buffer.concat([Buffer.from('한글 abc '), Buffer.from([0xe9]), Buffer.from(' 끝\n')]), '한글 abc \ufffd 끝'],
]) {
  test(`${label} is read`, async () => {
    assert.ok((await chrome.inViewer('a.md', bytes, text)).includes(shown));
  });
  test(`${label} is read from a dropped file`, async () => {
    const page = await dropped('a.md', bytes);
    assert.ok((await page.evaluate(text)).includes(shown));
    await page.close();
  });
}

// The empty viewer with a file dropped on it.
async function dropped(name, bytes) {
  const page = await chrome.open(`${chrome.base}viewer.html`);
  await page.until(`document.getElementById('v-empty')?.hidden === false`);
  await page.evaluate(
    (n, b) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(b)], n));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    },
    name,
    [...bytes]
  );
  await page.until(`document.title === ${JSON.stringify(name)}`);
  return page;
}

// ---------- links ----------

for (const [link, heading] of [
  ['#q--a', 'Q & A'],
  ['#q-a', 'Q & A'],
  ['#100%-달성', '100% 달성'],
  ['#%EB%91%98%EC%A7%B8', '둘째'],
  ['#named', '<a name="named"></a>이름'],
]) {
  test(`the link ${link} goes to "${heading}"`, async () => {
    const top = await chrome.inViewer('a.md', `[x](${link})\n\n${LONG}\n# ${heading}\n\n${LONG}`, async () => {
      document.querySelector('#v-doc a[href]').click();
      const h = document.querySelector('#v-doc h1');
      return h.getBoundingClientRect().top - document.getElementById('v-viewer').getBoundingClientRect().top;
    });
    assert.ok(top >= 0 && top < 60, `${top}px`);
  });
}
test('the right button on a link moves nothing', async () => {
  const page = await chrome.view(await chrome.file('a.md', `[x](#둘째)\n\n${LONG}\n# 둘째\n\n${LONG}`));
  const { x, y, width, height } = await page.evaluate(() => document.querySelector('#v-doc a').getBoundingClientRect().toJSON());
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x: x + width / 2, y: y + height / 2, button: 'right', clickCount: 1 });
  }
  await sleep(500);
  assert.equal(await page.evaluate(scrollTop), 0);
  await page.close();
});
test('#top goes to the top', async () => {
  const top = await chrome.inViewer('a.md', `${LONG}\n[x](#top)\n`, async () => {
    document.getElementById('v-viewer').scrollTop = 1e6;
    document.querySelector('#v-doc a[href]').click();
    return document.getElementById('v-viewer').scrollTop;
  });
  assert.ok(top < 20, `${top}px`);
});

test('a link to a heading of another document shows that heading', async () => {
  const url = await chrome.file('a.md', '[x](b.md#둘째-절)\n');
  await writeFile(new URL('b.md', url), `![](a.svg)\n\n${LONG}\n## 둘째 절\n\n${LONG}`);
  await writeFile(new URL('a.svg', url), SVG(900));
  const page = await chrome.view(url);
  await page.evaluate(`document.querySelector('#v-doc a').click()`);
  await page.until(`document.title === 'b.md' && document.querySelector('#v-doc img').naturalWidth`);
  const top = `document.querySelector('#v-doc h2').getBoundingClientRect().top`;
  await page.until(`${top} > 0 && ${top} < 160`);
  // A reload keeps the place the reader has moved to.
  await page.evaluate(`document.getElementById('v-viewer').scrollTop = 40`);
  await sleep(100);
  await page.reload(`${scrollTop} === 40`);
  await page.close();
});

test('an image whose name has a dot and a # shows', async () => {
  const names = ['a.b%23c.svg', 'a.b#c.svg', 'C# 1.2#d.svg'];
  const url = await chrome.file('a.md', `![](${names[0]}) ![](${names[1]}) ![](<${names[2]}>) ![](e.svg?v=1.2) ![](e.svg#f.g)\n`);
  for (const name of [names[1], names[2], 'e.svg']) await writeFile(new URL(encodeURIComponent(name), url), SVG(10));
  const page = await chrome.view(url);
  await until('images', () => page.evaluate(`[...document.querySelectorAll('#v-doc img')].every((img) => img.naturalWidth === 300)`));
  await page.close();
});

test('a link beside a dropped document says why it does not open', async () => {
  const page = await dropped('a.md', Buffer.from('[x](b.md)\n'));
  await page.evaluate(`document.querySelector('#v-doc a').click()`);
  await sleep(300);
  assert.equal(await page.evaluate('document.title'), 'a.md');
  assert.match(await page.evaluate(`document.getElementById('v-toast').textContent`), /링크를 열 수 없습니다/);
  await page.close();
});

test('Back leaves the viewer for a text Chrome showed first', async () => {
  const url = await chrome.file('a.md', '# 가\n');
  await chrome.setSettings({ autoOpen: false });
  const page = await chrome.open(url); // the plain text, as when the extension wakes too late
  await page.until(`location.protocol === 'file:' && document.readyState === 'complete'`);
  await chrome.setSettings(null);
  await page.goto(`${chrome.base}viewer.html?file=${encodeURIComponent(url)}`);
  await page.until(`document.title === 'a.md' && location.protocol !== 'file:'`);
  await page.evaluate('history.back()').catch(() => {});
  await sleep(1000);
  assert.equal(await page.evaluate('location.protocol'), 'file:');
  // The same address entered again does open the viewer.
  await page.goto(url);
  await page.until(`location.protocol === 'chrome-extension:'`);
  await page.close();
});

// ---------- reloading and watching ----------

test('a document opened before the extension first ran opens in the viewer', async () => {
  const fresh = await launch();
  try {
    const page = await fresh.open(await fresh.file('a.md', '# 가\n'));
    await page.until(`document.title === 'a.md' && ${text}.includes('가')`);
  } finally {
    await fresh.close();
  }
});

test('a reload keeps the place in a document with images', async () => {
  const url = await chrome.file('a.md', Array.from({ length: 12 }, (_, i) => `![](${i}.svg)\n\n글\n\n`).join(''));
  for (let i = 0; i < 12; i++) await writeFile(new URL(`${i}.svg`, url), SVG(700));
  const page = await chrome.view(url);
  await page.until(`document.getElementById('v-viewer').scrollHeight > 8000`);
  await page.evaluate(`document.getElementById('v-viewer').scrollTop = 6000`);
  await sleep(200);
  await page.reload(`${scrollTop} === 6000`);
  await page.close();
});

test('a file emptied while it is saved keeps the place; one left empty is drawn', async () => {
  const url = await chrome.file('a.md', LONG);
  await chrome.setSettings({ pollSeconds: 0.5 });
  const page = await chrome.view(url);
  await page.evaluate(`document.getElementById('v-viewer').scrollTop = 1000`);
  await writeFile(new URL(url), '');
  await page.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`); // looks at once
  await sleep(150);
  await writeFile(new URL(url), `${LONG}새 글\n`);
  await page.until(`${text}.includes('새 글')`);
  assert.equal(await page.evaluate(scrollTop), 1000);
  await writeFile(new URL(url), '');
  await page.until(`!${text}.trim()`);
  await page.close();
  await chrome.setSettings(null);
});

test('folded headings stay folded when the file changes', async () => {
  const url = await chrome.file('a.md', '# 가\n\n## 나\n\n## 다\n\n# 라\n\n## 마\n');
  const page = await chrome.view(url);
  await page.evaluate(`document.querySelector('#v-toc .v-twist[aria-expanded]').click()`);
  await writeFile(new URL(url), '# 새\n\n# 가\n\n## 나\n\n## 다\n\n# 라\n\n## 마\n');
  await page.until(`${text}.includes('새')`);
  const shown = await page.evaluate(() => [...document.querySelectorAll('#v-toc .v-node')].filter((a) => !a.hidden).map((a) => a.title).join(' '));
  assert.equal(shown, '새 가 라 마');
  await page.close();
});

test('an image made after the document was opened shows', async () => {
  const url = await chrome.file('a.md', '![](a.svg)\n');
  const page = await chrome.view(url, WIDE);
  await writeFile(new URL('a.svg', url), SVG(10));
  await page.until(`document.querySelector('#v-doc img').naturalWidth === 300`);
  // The minimap has it too, and a later change shows in both.
  await page.until(`document.querySelector('#v-mm-content img').naturalHeight === 10`);
  await writeFile(new URL('a.svg', url), SVG(20));
  await page.until(`[...document.querySelectorAll('#v-doc img, #v-mm-content img')].every((img) => img.naturalHeight === 20)`);
  await page.close();
});

test('the minimap follows an opened <details>', async () => {
  const [doc, map] = await chrome.inViewer('a.md', `${LONG}\n\n<details><summary>더</summary>\n\n${LONG}\n</details>\n`, async () => {
    await new Promise((r) => setTimeout(r, 500)); // past the first drawing
    document.querySelector('#v-doc details').open = true;
    await new Promise((r) => setTimeout(r, 500));
    return ['#v-doc', '#v-mm-content .np-document'].map((q) => document.querySelector(q).offsetHeight);
  }, WIDE);
  assert.ok(doc > 1000);
  assert.equal(map, doc);
});

test('a file that cannot be read says so and leaves the open document watched', async () => {
  const url = await chrome.file('a.md', '# 가\n');
  const page = await chrome.view(url);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'b.md'));
    File.prototype.arrayBuffer = Blob.prototype.text = () => Promise.reject(new DOMException('gone', 'NotFoundError'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await page.until(`!document.getElementById('v-toast').hidden`);
  assert.match(await page.evaluate(`document.getElementById('v-toast').textContent`), /b\.md 파일을 읽지 못했습니다/);
  await page.evaluate('delete File.prototype.arrayBuffer');
  await writeFile(new URL(url), '# 새 글\n');
  await page.until(`${text}.includes('새 글')`);
  await page.close();
});

test('a document in a network folder says how to open it', async () => {
  const page = await chrome.open(`${chrome.base}viewer.html?file=${encodeURIComponent('file://server/share/a.md')}`);
  await page.until(`document.getElementById('v-empty')?.hidden === false`);
  assert.match(await page.evaluate(`document.getElementById('v-empty').textContent`), /네트워크 폴더의 문서는 바로 열 수 없습니다.*「파일 열기」/s);
  await page.close();
});

test('a tab whose file record is gone says why it is empty', async () => {
  const page = await dropped('a.md', Buffer.from('# 가\n'));
  await page.evaluate(async () => (await import('./open-files.js')).clearOpenFiles());
  await page.send('Page.reload');
  await page.until(`document.getElementById('v-empty')?.hidden === false`);
  assert.match(await page.evaluate(`document.getElementById('v-hint').textContent`), /다시 열어 주세요/);
  await page.close();
});

test('a document opened while the old one is read keeps its own text', async () => {
  const url = await chrome.file('a.md', '# 가\n');
  const page = await chrome.view(url);
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    window.slow = 0;
    // The watched file's text comes in late, after the drop below.
    Blob.prototype.arrayBuffer = async function () {
      if (!(this instanceof File)) {
        window.slow++;
        await new Promise((r) => setTimeout(r, 800));
      }
      return read.call(this);
    };
  });
  await writeFile(new URL(url), '# 바뀐 가\n');
  await page.until('window.slow > 0');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['# 나\n'], 'b.md'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await sleep(1200);
  assert.deepEqual(await page.evaluate(`[document.title, ${text}.trim()]`), ['b.md', '나']);
  await rm(new URL(url));
  await page.close();
});
