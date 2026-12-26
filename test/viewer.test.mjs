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

// ---------- tables ----------

// How many lines the text of the first cell that holds it takes.
const linesOf = (word) => {
  const walker = document.createTreeWalker(document.getElementById('v-doc'), NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && walker.currentNode.data.trim() !== word);
  const range = document.createRange();
  range.selectNodeContents(walker.currentNode);
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
};

test('a PDF gives the last column of a table its room', async () => {
  const row = (text) => `|${Array.from({ length: 7 }, (_, i) => ` ${text}${i} `).join('|')}|\n`;
  const table = row('제목') + '|' + '---|'.repeat(7) + '\n' + row('긴 내용 글자 번호') + row('긴 내용 글자 번호');
  const width = await inViewer('a.md', table, () => {
    window.dispatchEvent(new Event('beforeprint'));
    // A4 less the margins, as the print layout has it.
    document.getElementById('v-paper').style.cssText = 'width: 698px; padding: 0';
    const { width } = document.querySelector('#v-doc td:last-child').getBoundingClientRect();
    window.dispatchEvent(new Event('afterprint'));
    return width;
  }, { width: 1500, height: 900 });
  assert.ok(width > 60, `${width}px`);
});

test('a short word is not broken beside a long first column', async () => {
  const table = `| ${'긴 첫 칸의 글 '.repeat(8)} | DataFrame |\n|---|---|\n| ${'긴 첫 칸의 글 '.repeat(8)} | 번호 |\n`;
  const lines = await inViewer('a.md', table, `(${linesOf})('DataFrame')`, { width: 700, height: 600, settings: { leftOpen: false } });
  assert.equal(lines, 1);
});

test('a table never runs out of the page', async () => {
  const table = `| ${'a'.repeat(120)} | \`${'b'.repeat(120)}\` |\n|---|---|\n| \`${'c'.repeat(120)}\` | d |\n`;
  const over = await inViewer('a.md', table, () => {
    const t = document.querySelector('#v-doc table');
    return t.offsetWidth - t.parentElement.clientWidth;
  });
  assert.ok(over <= 0, `${over}px`);
});

test('width and valign of an HTML table count', async () => {
  const html = '<table width="50%"><tr><td valign="bottom">가</td><td>나</td></tr></table>\n\n<table style="width: 30%"><tr><td>다</td></tr></table>\n\n| 가 |\n|---|\n| 나 |\n';
  const [half, inline, plain, bottom, top] = await inViewer('a.md', html, () => {
    const tables = [...document.querySelectorAll('#v-doc table')];
    const cells = [...document.querySelectorAll('#v-doc td')];
    return [...tables.map((t) => t.offsetWidth / t.parentElement.clientWidth), ...cells.slice(0, 2).map((c) => getComputedStyle(c).verticalAlign)];
  });
  assert.ok(Math.abs(half - 0.5) < 0.02 && Math.abs(inline - 0.3) < 0.02 && plain === 1, `${half} ${inline} ${plain}`);
  assert.deepEqual([bottom, top], ['bottom', 'top']);
});

test('many tables are measured together', async () => {
  const page = await chrome.view(await chrome.file('a.md', '| 가 | 나 |\n|---|---|\n| 다 | 라 |\n\n'.repeat(300)));
  await page.send('Performance.enable');
  const count = async () => (await page.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value;
  const before = await count();
  await page.evaluate(() => document.getElementById('v-font-up').click());
  await page.until(`document.getElementById('v-font-reset').textContent === '110%'`);
  const layouts = (await count()) - before;
  await page.close();
  await store(null);
  assert.ok(layouts < 50, `${layouts} layouts`);
});

// ---------- narrow windows ----------

const DOC = `# 제목\n\n${'글 '.repeat(400)}\n\n## 둘째\n`;

for (const width of [320, 400, 481, 700, 961, 1000, 1100, 1101]) {
  test(`every toolbar button works in a window ${width}px wide`, async () => {
    const bad = await inViewer(
      'a.md',
      DOC,
      () =>
        [...document.querySelectorAll('#v-toolbar :is(button, a)')]
          .filter((b) => b.offsetWidth)
          .filter((b) => {
            const { left, top, width, height } = b.getBoundingClientRect();
            return !b.contains(document.elementFromPoint(left + width / 2, top + height / 2));
          })
          .map((b) => b.id || b.title),
      { width, height: 700 }
    );
    assert.deepEqual(bad, []);
  });
  test(`the right sidebar's button shows only with the sidebar at ${width}px`, async () => {
    const [button, bar] = await inViewer('a.md', DOC, () => ['v-toggle-right', 'v-right'].map((id) => getComputedStyle(document.getElementById(id)).display !== 'none'), {
      width,
      height: 700,
    });
    assert.equal(button, bar);
  });
}

for (const [width, height] of [
  [400, 700],
  [700, 700],
  [1366, 330],
]) {
  test(`every menu item can be reached in a ${width}x${height} window`, async () => {
    const bad = await inViewer(
      'a.md',
      DOC,
      () => {
        const out = [];
        for (const id of ['v-theme', 'v-style']) {
          document.getElementById(id).click();
          for (const item of document.querySelectorAll(`#${id}-menu button`)) {
            item.scrollIntoView({ block: 'nearest' });
            const { left, top, right, height } = item.getBoundingClientRect();
            const y = top + height / 2;
            if (![left + 12, right - 12].every((x) => item.contains(document.elementFromPoint(x, y)))) out.push(item.textContent);
          }
        }
        return out;
      },
      { width, height }
    );
    assert.deepEqual(bad, []);
  });
}
