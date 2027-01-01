// Marks text in the real viewer page and compares the file's bytes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launch } from './browser.mjs';

let chrome;
before(async () => (chrome = await launch()));
after(() => chrome?.close());

// Runs in the page. The file picker hands out a file of the origin's private
// file system: a real handle, with no permission prompt.
async function inPage({ name, picked = name, bytes, fromUrl, find, button }, setup) {
  const wait = async (check) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50));
    if (!check()) throw new Error(`timed out: ${check}`);
  };
  const $ = (id) => document.getElementById(id);
  const handle = await (await navigator.storage.getDirectory()).getFileHandle(picked, { create: true });
  const put = async (data) => {
    const out = await handle.createWritable();
    await out.write(data);
    await out.close();
  };
  const get = async () => [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
  await put(new Uint8Array(bytes));
  window.showOpenFilePicker = async () => [handle];
  if (!fromUrl) $('v-file').closest('label').click();
  await wait(() => $('v-filename').textContent === name && $('v-doc').textContent.includes(find));
  await setup?.(handle, put, wait);

  const walker = document.createTreeWalker($('v-doc'), NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && !walker.currentNode.data.includes(find));
  const at = walker.currentNode.data.indexOf(find);
  getSelection().setBaseAndExtent(walker.currentNode, at, walker.currentNode, at + find.length);
  $('v-doc').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  await wait(() => !$('v-marker').hidden);
  const before = await get();
  $('v-marker').querySelector(button).click();
  if (fromUrl) {
    await wait(() => $('v-grant').open);
    $('v-grant').querySelector('[value=ok]').click();
  }
  // Either the page is drawn again with the mark changed, or a message says why not.
  const mark = walker.currentNode;
  await wait(() => !$('v-toast').hidden || !mark.isConnected);
  await new Promise((r) => setTimeout(r, 300));
  return { before, after: await get(), toast: $('v-toast').hidden ? '' : $('v-toast').textContent };
}

let files = 0;
async function mark(bytes, { ext = 'md', stem = '', picked, fromUrl = false, find = 'target', button = '[data-tag=b]', setup, finish } = {}) {
  const name = `${stem}${++files}.${ext}`;
  if (picked) picked += `${files}.${ext}`;
  const page = fromUrl ? await chrome.view(await chrome.file(name, bytes)) : await chrome.open(`${chrome.base}viewer.html`);
  try {
    // The page's script ends by showing the document or the empty page.
    if (!fromUrl) await page.until(`document.getElementById('v-empty')?.hidden === false`);
    const args = JSON.stringify({ name, picked, bytes: [...bytes], fromUrl, find, button });
    const result = await page.evaluate(`(${inPage})(${args}, ${setup})`);
    if (finish) await page.evaluate(finish);
    return { before: Buffer.from(result.before), after: Buffer.from(result.after), toast: result.toast };
  } finally {
    await page.close();
  }
}

const utf8 = (text) => Buffer.from(text);
const bold = (bytes) => utf8(bytes.toString().replace('target', '<b>target</b>'));

async function refused(bytes, message, options) {
  const { before, after, toast } = await mark(bytes, options);
  assert.deepEqual(after, before);
  assert.match(toast, message);
}

// ---------- files that cannot be read as UTF-8 ----------

const cp949 = Buffer.concat([utf8('target '), Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]), utf8('\n')]); // 한글
const notUtf8 = {
  CP949: cp949,
  'UTF-8 with one bad byte': Buffer.concat([utf8('한글 target '), Buffer.from([0xff]), utf8(' 끝\n')]),
  'UTF-8 cut in the middle of a character': utf8('target 한글').subarray(0, -1),
  'UTF-16 with a byte order mark': Buffer.from('\ufeff한글 target 끝\n', 'utf16le'),
};
for (const [label, bytes] of Object.entries(notUtf8)) {
  for (const fromUrl of [false, true]) {
    test(`${label} is not written (${fromUrl ? 'file:// URL' : 'file handle'})`, () => refused(bytes, /UTF-8/, { fromUrl }));
  }
}
test('CP949 is not written by the eraser', () =>
  refused(Buffer.concat([utf8('<b>target</b> '), cp949]), /UTF-8/, { button: '#v-marker-clear' }));
test('a notebook with a bad byte is not written', () =>
  refused(
    Buffer.concat([utf8('{"cells":[{"cell_type":"markdown","metadata":{},"source":["target '), Buffer.from([0xc7, 0xd1]), utf8('"]}],"metadata":{},"nbformat":4,"nbformat_minor":5}')]),
    /UTF-8/,
    { ext: 'ipynb' }
  ));
// Without a byte order mark each letter has a NUL beside it, which is valid UTF-8.
test('UTF-16 without a byte order mark is not written', () =>
  refused(Buffer.concat([utf8('target '), Buffer.from('plain\n', 'utf16le')]), /UTF-8/));

// ---------- files that are written ----------

const good = {
  plain: utf8('한글 target 끝\n'),
  'byte order mark': utf8('\ufeff한글 target 끝\n'),
  CRLF: utf8('# 제목\r\n\r\n한글 target 끝\r\n둘째 줄\r\n'),
  'mixed line breaks, trailing blanks': utf8('한글 target 끝  \r\n둘째\n\n\n'),
  'no line break at the end': utf8('한글 target 끝'),
  'decomposed Hangul': utf8(`${'한글'.normalize('NFD')} target ${'끝'.normalize('NFD')}\n`),
  emoji: utf8('👩‍💻🇰🇷 target 🎉\n'),
  'a real U+FFFD': utf8('\ufffd target \ufffd\n'),
};
for (const [label, bytes] of Object.entries(good)) {
  for (const fromUrl of [false, true]) {
    test(`${label}: only the mark is added (${fromUrl ? 'file:// URL' : 'file handle'})`, async () => {
      const { after, toast } = await mark(bytes, { fromUrl });
      assert.equal(toast, '');
      assert.deepEqual(after, bold(bytes));
    });
  }
}
test('marking the emoji and the decomposed Hangul themselves', async () => {
  const find = `👩‍💻 ${'한글'.normalize('NFD')}`;
  const { after } = await mark(utf8(`가 ${find} 끝\n`), { find });
  assert.deepEqual(after, utf8(`가 <b>${find}</b> 끝\n`));
});
test('the eraser takes only the mark away', async () => {
  const { after } = await mark(utf8('\ufeff한글 <b>target</b> 끝\r\n'), { button: '#v-marker-clear' });
  assert.deepEqual(after, utf8('\ufeff한글 target 끝\r\n'));
});

const notebook = (source) => utf8(`\ufeff{\r\n "cells": [{"cell_type": "markdown", "metadata": {"x": "\\ud55c 1.0"}, "source": ${source}}],\r\n "metadata": {}, "nbformat": 4, "nbformat_minor": 5}\r\n`);
for (const [label, source] of Object.entries({
  'list of lines': '[\r\n   "한글 target 끝\\n",\r\n   "둘째"\r\n  ]',
  'one string': '"한글 target 끝\\n둘째"',
  'escaped characters and uneven spacing': '["\\ud55c\\uae00 \\u003e target \\/ \\"q\\" \\ud83c\\udf89\\n" ,"\\ub458\\uc9f8 \\ud83c"]',
})) {
  test(`notebook, ${label}: only the mark is added and taken away`, async () => {
    const plain = notebook(source);
    const { after } = await mark(plain, { ext: 'ipynb' });
    assert.equal(after.toString(), bold(plain).toString());
    const erased = await mark(after, { ext: 'ipynb', button: '#v-marker-clear' });
    assert.equal(erased.after.toString(), plain.toString());
  });
}
test('notebook: a highlighter colour is escaped for JSON', async () => {
  const { after } = await mark(notebook('["한글 target"]'), { ext: 'ipynb', button: '[data-color=green]' });
  assert.equal(after.toString(), notebook('["한글 <mark style=\\"background-color:#b9f0c2\\">target</mark>"]').toString());
});

// ---------- failures and other programs ----------

test('a write that fails halfway leaves the file as it was', () =>
  refused(utf8('한글 target 끝\n'), /저장하지 못했습니다/, {
    setup: () => {
      const { write } = FileSystemWritableFileStream.prototype;
      FileSystemWritableFileStream.prototype.write = async function () {
        await write.call(this, 'half');
        throw new Error('disk full');
      };
    },
  }));
const other = utf8('다른 프로그램이 쓴 target\n');
test('a change made while the new text is being written is kept', async () => {
  const { after, toast } = await mark(utf8('한글 target 끝\n'), {
    setup: (handle, put) => {
      const { write } = FileSystemWritableFileStream.prototype;
      FileSystemWritableFileStream.prototype.write = async function (data) {
        await write.call(this, data);
        FileSystemWritableFileStream.prototype.write = write;
        await put('다른 프로그램이 쓴 target\n');
      };
    },
  });
  assert.equal(after.toString(), other.toString());
  assert.match(toast, /바뀌었습니다/);
});
test('a change drawn while Chrome asks for write access is kept', async () => {
  const { after, toast } = await mark(utf8('한글 target 끝\n'), {
    setup: (handle, put, wait) => {
      FileSystemHandle.prototype.requestPermission = async () => {
        await put('다른 프로그램이 쓴 target\n');
        await wait(() => document.getElementById('v-doc').textContent.includes('다른 프로그램'));
        return 'granted';
      };
    },
  });
  assert.equal(after.toString(), other.toString());
  assert.match(toast, /바뀌었습니다/);
});

for (const [label, stem, picked] of [
  ['Hangul in parts', '한글', '한글'.normalize('NFD')],
  ['other capitals', 'Report', 'REPORT'],
]) {
  test(`a file whose name the disk has with ${label} is the same file`, async () => {
    const { after, toast } = await mark(utf8('한글 target 끝\n'), { stem, picked, fromUrl: true });
    assert.equal(toast, '');
    assert.equal(after.toString(), '한글 <b>target</b> 끝\n');
  });
}

test('a changed file is drawn again even when nothing is watched', async () => {
  await chrome.setSettings({ liveReload: false });
  const { after, toast } = await mark(utf8('한글 target 끝\n'), {
    setup: (handle, put, wait) => {
      FileSystemHandle.prototype.requestPermission = async () => {
        await put('다른 프로그램이 쓴 target\n');
        // The message comes first; the test ends once the new text shows.
        window.redrawn = wait(() => document.getElementById('v-doc').textContent.includes('다른 프로그램'));
        return 'granted';
      };
    },
    finish: () => window.redrawn,
  });
  await chrome.setSettings(null);
  assert.equal(after.toString(), other.toString());
  assert.match(toast, /바뀌었습니다/);
});

// ---------- marks that would break the document ----------

const yellow = '[data-color=yellow]';
for (const [source, find, expected] of [
  ['이것은 **중요**한 말이다.', '중요', '이것은 <mark>**중요**</mark>한 말이다.'],
  ['***나***다', '나', '<mark>***나***</mark>다'],
  ['*나*는 **안**', '나', '<mark>*나*</mark>는 **안**'],
  ['**아주 중요**한 말', '중요', '<strong>아주 <mark>중요</mark></strong>한 말'],
  ['***아주 중요***한 말', '중요', '<em><strong>아주 <mark>중요</mark></strong></em>한 말'],
  ['**중요** 하다', '중요', '**<mark>중요</mark>** 하다'],
  ['<https://example.com> 끝', 'https://example.com', '<mark><https://example.com></mark> 끝'],
  ['[링크] 끝\n\n[링크]: https://example.com', '링크', '<mark>[링크]</mark> 끝\n\n[링크]: https://example.com'],
  ['[링크][] 끝\n\n[링크]: https://example.com', '링크', '<mark>[링크][]</mark> 끝\n\n[링크]: https://example.com'],
  ['[글](https://example.com) 끝', '글', '[<mark>글</mark>](https://example.com) 끝'],
  // characters the source spells otherwise
  ['AT&amp;T 회사 &lt;가&gt;', '회사', 'AT&amp;T <mark>회사</mark> &lt;가&gt;'],
  ['AT&amp;T 회사', 'T&T', 'A<mark>T&amp;T</mark> 회사'],
  ['&#128512; 회사 &copy; &foo; 끝', '회사 © &foo;', '&#128512; <mark>회사 &copy; &foo;</mark> 끝'],
  ['| a \\| b | 값 |\n|---|---|\n| x \\| **y** \\| z | 값둘 |', '값둘', '| a \\| b | 값 |\n|---|---|\n| x \\| **y** \\| z | <mark>값둘</mark> |'],
  ['| a \\| b | 값 |\n|---|---|\n| x \\| y | 값둘 |', 'a | b', '| <mark>a \\| b</mark> | 값 |\n|---|---|\n| x \\| y | 값둘 |'],
  ['| a |\n|---|\n| x \\| **y** \\| z |', 'y', '| a |\n|---|\n| x \\| **<mark>y</mark>** \\| z |'],
  // text beside formulas, and a formula itself
  ['A &amp; $a_1$ 뒤 글', '글', 'A &amp; $a_1$ 뒤 <mark>글</mark>'],
  ['앞\n$$\na\n$$\n뒤 글', '글', '앞\n$$\na\n$$\n뒤 <mark>글</mark>'],
  ['| $|x|$ 라 | 값 |\n|---|---|\n| 1 | 2 |', '라', '| $|x|$ <mark>라</mark> | 값 |\n|---|---|\n| 1 | 2 |'],
  ['값 $x$ 끝', 'x', '값 <mark>$x$</mark> 끝'],
]) {
  test(`marking "${find}" in ${JSON.stringify(source)}`, async () => {
    const { after, toast } = await mark(utf8(source), { find, button: yellow });
    assert.equal(after.toString(), expected);
    assert.equal(toast, '');
  });
}
test('the same in a notebook', async () => {
  const { after } = await mark(notebook('["이것은 **중요**한\\n", "말 \\"**아주 큰**한\\""]'), { ext: 'ipynb', find: '주 큰', button: yellow });
  assert.equal(after.toString(), notebook('["이것은 **중요**한\\n", "말 \\"<strong>아<mark>주 큰</mark></strong>한\\""]').toString());
});
for (const [source, find] of [
  ['https://example.com/abc 끝', 'example'],
  ['[긴 링크] 끝\n\n[긴 링크]: https://example.com', '링크'],
]) {
  test(`part of a link that is its own address is not marked: ${JSON.stringify(source)}`, () => refused(utf8(source), /저장하지 않았습니다/, { find, button: yellow }));
}
for (const [source, find, expected] of [
  ['이것은 **<mark>중요</mark>**한 말', '중요', '이것은 **중요**한 말'], // broken by an earlier version
  ['<mark>**중요!**</mark>한 말', '중요!', '<strong>중요!</strong>한 말'],
]) {
  test(`erasing in ${JSON.stringify(source)}`, async () => {
    const { after } = await mark(utf8(source), { find, button: '#v-marker-clear' });
    assert.equal(after.toString(), expected);
  });
}

// ---------- random marks ----------

// Marks random stretches of a document, one after another, and draws the saved
// file after each: without the marks it must read as the original did.
async function markAtRandom({ name, text, seed, rounds }) {
  const { renderMarkdown, renderNotebook } = await import('./vendor/render.js');
  const $ = (id) => document.getElementById(id);
  const isNotebook = name.endsWith('.ipynb');
  const shape = (saved) => {
    const template = document.createElement('template');
    template.innerHTML = isNotebook ? renderNotebook(JSON.parse(saved)) : renderMarkdown(saved);
    template.content.querySelectorAll('b, i, u, mark').forEach((el) => el.replaceWith(...el.childNodes));
    template.content.normalize();
    return template.innerHTML;
  };
  const random = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const wait = async (check) => {
    for (let i = 0; i < 2000 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
    if (!check()) throw new Error(`timed out: ${check}`);
  };

  const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
  const out = await handle.createWritable();
  await out.write(text);
  await out.close();
  window.showOpenFilePicker = async () => [handle];
  $('v-file').closest('label').click();
  await wait(() => $('v-filename').textContent === name);

  const read = async () => (await handle.getFile()).text();
  const original = shape(text);
  const result = { written: 0, refused: 0, broken: [] };
  let saved = text;
  for (let round = 0; round < rounds; round++) {
    const nodes = [];
    const walker = document.createTreeWalker($('v-doc'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (walker.currentNode.data.trim()) nodes.push(walker.currentNode);
    const first = random(nodes.length);
    const last = Math.min(nodes.length - 1, first + random(3));
    const from = random(2) ? 0 : random(nodes[first].length);
    const to = random(2) ? nodes[last].length : random(nodes[last].length + 1);
    if (first === last && from >= to) continue;
    getSelection().setBaseAndExtent(nodes[first], from, nodes[last], to);
    $('v-doc').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise((r) => setTimeout(r));
    await new Promise((r) => setTimeout(r));
    if ($('v-marker').hidden) continue;
    const buttons = [...$('v-marker').querySelectorAll('button:not(:disabled)')];
    $('v-toast').hidden = true;
    const drawn = $('v-doc').firstElementChild;
    buttons[random(buttons.length)].click();
    await wait(() => !drawn.isConnected || !$('v-toast').hidden);
    const now = await read();
    if (drawn.isConnected) {
      result.refused++;
      if (now !== saved) result.broken.push({ round, refused: $('v-toast').textContent });
      continue;
    }
    result.written++;
    if (shape(now) !== original) {
      result.broken.push({ round, was: saved, now });
      break;
    }
    saved = now;
  }
  return result;
}

const MIXED = `# 제목 **굵게**는

이것은 **중요**한 말이고 ***아주 중요***하며 *기울임*은 _밑줄_ 이다. ~~지움~~은 \\*별표\\* 와 \`코드\`를 **\`섞은\` 글**로.
둘째 줄은 **해설: ** 뒤에 AT&amp;T &lt;가&gt; <u>원래 **밑줄**</u>과 <b>굵은</b>글.

- 목록 **하나**의 <https://example.com/a?b=c&d=e> 와 https://example.com/abc 끝
  - 안쪽 [링크 **글**](https://example.com "제목")의 [참조], [참조][], [다른 글][참조]와 ![그림](a.png)
1. 번호 "**따옴표**"와 (**괄호**)를 **"안쪽"**으로

> 인용 **글**이
> 두 줄로 *이어*진다

| 이름 | a \\| b |
|---|:-:|
| **값**은 | x \\| **y** \\| &amp; z |
| \`p \\| q\` | [가](b.md)**나**다 |

[참조]: https://example.com/ref
`;
const cells = JSON.stringify({ cells: MIXED.split('\n\n').map((source) => ({ cell_type: 'markdown', metadata: {}, source })), metadata: {}, nbformat: 4, nbformat_minor: 5 });
const README = await readFile(new URL('../README.md', import.meta.url), 'utf8');
for (const [name, text, seeds, rounds] of [
  ['mixed.md', MIXED, [1, 2, 3, 4, 5, 6], 120],
  ['mixed.ipynb', cells, [7, 8], 120],
  ['README.md', README, [9], 60],
]) {
  for (const seed of seeds) {
    test(`random marks keep ${name} as it reads (seed ${seed})`, async () => {
      const page = await chrome.open(`${chrome.base}viewer.html`);
      await page.until(`document.getElementById('v-empty')?.hidden === false`);
      const { written, broken } = await page.evaluate(markAtRandom, { name: `${seed}-${name}`, text, seed, rounds });
      await page.close();
      assert.deepEqual(broken, []);
      assert.ok(written > rounds / 3, `${written} written`);
    });
  }
}
