// Marks text in the real viewer page and compares the file's bytes. Needs
// Chrome for Testing or Chromium, and opens no window:
//   CHROME=<path to the browser> npm test
// EXTENSION=<folder> tests another copy of the extension.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const extension = resolve(process.env.EXTENSION ?? 'extension');
let dir, browser, socket, base;
let calls = 0;
const waiting = new Map();

function send(method, params = {}, sessionId) {
  return new Promise((done, fail) => {
    waiting.set(++calls, { done, fail });
    socket.send(JSON.stringify({ id: calls, method, params, sessionId }));
  });
}

async function until(what, check) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}`);
}

before(async () => {
  assert.ok(process.env.CHROME, 'set CHROME to a Chrome for Testing or Chromium binary');
  dir = await realpath(await mkdtemp(join(tmpdir(), 'md-viewer-test-')));
  browser = spawn(
    process.env.CHROME,
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}/profile`, '--enable-unsafe-extension-debugging', '--no-first-run', '--use-mock-keychain', 'about:blank'],
    { stdio: 'ignore' }
  );
  const [port, path] = await until('browser start', async () => {
    const lines = (await readFile(`${dir}/profile/DevToolsActivePort`, 'utf8').catch(() => '')).split('\n');
    return lines[1] && lines;
  });
  socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await once(socket, 'open');
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const call = waiting.get(id);
    waiting.delete(id);
    if (error) call?.fail(new Error(error.message));
    else call?.done(result);
  });
  const { id } = await send('Extensions.loadUnpacked', { path: extension });
  base = `chrome-extension://${id}/`;
});

after(async () => {
  socket?.close();
  if (browser && browser.exitCode === null) {
    browser.kill();
    await once(browser, 'exit');
  }
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

// Runs in the page. The file picker hands out a file of the origin's private
// file system: a real handle, with no permission prompt.
async function inPage({ name, bytes, fromUrl, find, button }, setup) {
  const wait = async (check) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50));
    if (!check()) throw new Error(`timed out: ${check}`);
  };
  const $ = (id) => document.getElementById(id);
  const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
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
async function mark(bytes, { ext = 'md', fromUrl = false, find = 'target', button = '[data-tag=b]', setup } = {}) {
  const name = `file${++files}.${ext}`;
  await writeFile(join(dir, name), bytes);
  const query = fromUrl ? `?file=${encodeURIComponent(pathToFileURL(join(dir, name)))}` : '';
  const { targetId } = await send('Target.createTarget', { url: `${base}viewer.html${query}` });
  try {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    // The page's script ends by showing the document or the empty page.
    const shown = `document.title === ${JSON.stringify(name)} || document.getElementById('v-empty')?.hidden === false`;
    await until('viewer page', () => evaluate(shown).catch(() => false)); // no context while it loads
    const args = JSON.stringify({ name, bytes: [...bytes], fromUrl, find, button });
    const result = await evaluate(`(${inPage})(${args}, ${setup})`);
    return { before: Buffer.from(result.before), after: Buffer.from(result.after), toast: result.toast };
  } finally {
    await send('Target.closeTarget', { targetId });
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
