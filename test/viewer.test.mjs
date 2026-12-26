// The viewer page in a headless browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './browser.mjs';

let chrome;
before(async () => (chrome = await launch()));
after(() => chrome?.close());

const store = (values) => chrome.setSettings(values);

// Opens a document, runs a function in the page and closes the tab.
async function inViewer(name, content, run, { settings, ...options } = {}) {
  if (settings) await store(settings);
  const page = await chrome.view(await chrome.file(name, content), options);
  try {
    return await page.evaluate(run);
  } finally {
    await page.close();
    if (settings) await store(null);
  }
}

const code = (source) => ({ cell_type: 'code', metadata: {}, execution_count: 1, source, outputs: [] });
const notebook = (...cells) => JSON.stringify({ cells, metadata: {}, nbformat: 4, nbformat_minor: 5 });

// ---------- notebooks ----------

test('line numbers stay beside their lines when a line wraps', async () => {
  const source = `a = 1\nlong = "${'글자 '.repeat(200)}"\nb = 2`;
  const tops = await inViewer(
    'a.ipynb',
    notebook(code(source)),
    () => {
      const line = document.querySelector('.jp-LineNumber[data-line="3"]');
      const walker = document.createTreeWalker(document.querySelector('#v-doc pre.hljs'), NodeFilter.SHOW_TEXT);
      let last;
      while (walker.nextNode()) last = walker.currentNode;
      const range = document.createRange();
      range.selectNodeContents(last);
      const numbers = document.querySelector('#v-doc .jp-LineNumbers').getBoundingClientRect();
      return { number: line?.getBoundingClientRect().top, code: range.getBoundingClientRect().top, gutter: numbers.width };
    },
    { settings: { showLineNumbers: 'on' } }
  );
  assert.ok(tops.gutter > 0);
  assert.ok(Math.abs(tops.number - tops.code) < 4, JSON.stringify(tops));
});

for (const [label, content, message] of [
  ['an empty notebook', '', /빈 파일/],
  ['a cut notebook', '{"cells": [', /노트북 형식/],
  ['an nbformat 3 notebook', '{"worksheets": [{"cells": []}], "metadata": {}, "nbformat": 3}', /nbformat 3.*Jupyter/],
  ['JSON that is no notebook', '{"a": 1}', /셀이 없어/],
]) {
  test(`${label} says what is wrong`, async () => {
    assert.match(await inViewer('a.ipynb', content, () => document.getElementById('v-doc').textContent), message);
  });
}
