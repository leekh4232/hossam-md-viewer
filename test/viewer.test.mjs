// The viewer page in a headless browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './browser.mjs';

let chrome;
before(async () => (chrome = await launch()));
after(() => chrome?.close());

const inViewer = (...args) => chrome.inViewer(...args);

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
  await chrome.setSettings(null);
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

// ---------- outline ----------

test('Enter and Esc that end a Hangul syllable leave the heading search alone', async () => {
  const [value, top] = await inViewer('a.md', `# 가\n\n${'글\n\n'.repeat(200)}\n# 나\n`, () => {
    const filter = document.getElementById('v-toc-filter');
    filter.value = '나';
    filter.dispatchEvent(new Event('input'));
    for (const key of ['Enter', 'Escape']) filter.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true }));
    return [filter.value, document.getElementById('v-viewer').scrollTop];
  });
  assert.deepEqual([value, top], ['나', 0]);
});

test('no empty space is left to scroll after zooming out with the marker toolbar open', async () => {
  const extra = await inViewer('a.md', `${'글 '.repeat(300)}\n\n`.repeat(20), async () => {
    const viewer = document.getElementById('v-viewer');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 6; i++) document.getElementById('v-font-up').click();
    viewer.scrollTop = 1e6;
    await wait(200);
    getSelection().selectAllChildren(document.querySelector('#v-doc p:last-of-type'));
    document.getElementById('v-doc').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await wait(100);
    document.getElementById('v-font-reset').click();
    await wait(300);
    return viewer.scrollHeight - document.getElementById('v-paper').offsetHeight;
  });
  await chrome.setSettings(null);
  assert.ok(extra < 120, `${extra}px`);
});

// ---------- HTML in the document ----------

const PANDAS = `<div><style scoped>
  .dataframe tbody tr th { color: rgb(9, 8, 7); }
  </style><table border="1" class="dataframe"><thead><tr><th></th><th>x</th></tr></thead><tbody><tr><th>0</th><td>1</td></tr></tbody></table></div>`;
const STYLER = '<style type="text/css">#T_a_row0_col0 { background-color: #ffcc00; }</style><table id="T_a"><tbody><tr><td id="T_a_row0_col0">1</td></tr></tbody></table>';
const htmlCell = (html) => ({ ...code(''), outputs: [{ output_type: 'display_data', metadata: {}, data: { 'text/html': html } }] });

test("pandas' own styles still apply", async () => {
  const styles = await inViewer('a.ipynb', notebook(htmlCell(PANDAS), htmlCell(STYLER)), () => {
    const get = (query, key) => getComputedStyle(document.querySelector(query))[key];
    return [get('#v-doc .dataframe tbody th', 'color'), get('#v-doc #T_a_row0_col0', 'backgroundColor')];
  });
  assert.deepEqual(styles, ['rgb(9, 8, 7)', 'rgb(255, 204, 0)']);
});

test('HTML in a local document stays inside the document', async () => {
  const html = [
    '<meta http-equiv="refresh" content="0;url=https://example.invalid/">',
    '<base href="https://example.invalid/">',
    '<link rel="stylesheet" href="https://example.invalid/a.css">',
    '<iframe src="https://example.invalid/"></iframe><object data="x"></object><embed src="x">',
    '<form action="https://example.invalid/"><b>양식 글</b><button>보내기</button></form>',
    '<style>#v-toolbar { display: none } } #v-left { display: none } p { color: rgb(1, 2, 3) }</style>',
    '<p>본문 글</p>',
  ].join('\n');
  for (const [name, content] of [
    ['a.md', html],
    ['a.ipynb', notebook(htmlCell(html))],
  ]) {
    const page = await chrome.view(await chrome.file(name, content));
    const result = await page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 500));
      const shown = (id) => getComputedStyle(document.getElementById(id)).display !== 'none';
      return {
        there: location.protocol,
        bars: shown('v-toolbar') && shown('v-left'),
        colour: getComputedStyle([...document.querySelectorAll('#v-doc p')].at(-1)).color,
        left: document.querySelectorAll('#v-doc :is(meta, base, link, iframe, object, embed, form)').length,
        text: document.getElementById('v-doc').textContent.includes('양식 글'),
      };
    });
    await page.close();
    assert.deepEqual(result, { there: 'chrome-extension:', bars: true, colour: 'rgb(1, 2, 3)', left: 0, text: true });
  }
});

// ---------- options page ----------

async function optionsPage() {
  const page = await chrome.open(`${chrome.base}options.html`);
  await page.until(`document.getElementById('f-theme') !== null`);
  return page;
}

test('an emptied number goes back to its default', async () => {
  const page = await optionsPage();
  const margin = await page.evaluate(async () => {
    const el = document.getElementById('f-pdfPageMargin');
    el.value = '';
    el.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 200));
    return [el.value, (await chrome.storage.local.get('pdfPageMargin')).pdfPageMargin];
  });
  await page.close();
  await chrome.setSettings(null);
  assert.deepEqual(margin, ['48', 48]);
});

test('the options page follows changes made in a viewer', async () => {
  const page = await optionsPage();
  await chrome.setSettings({ theme: 'nord', widthMode: 'wide', leftOpen: false, pdfPermissions: ['print'], outputFileName: 'x' });
  await new Promise((r) => setTimeout(r, 300));
  const get = () =>
    page.evaluate(() => {
      const el = (key) => document.getElementById(`f-${key}`);
      return [el('theme').value, el('widthMode').value, el('leftOpen').checked, [...el('pdfPermissions').querySelectorAll('input:checked')].map((i) => i.value).join(), el('outputFileName').value];
    });
  assert.deepEqual(await get(), ['nord', 'wide', false, 'print', 'x']);
  await chrome.setSettings(null);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await get(), ['light', 'normal', true, 'annot-forms', '{name}']);
  await page.close();
});

test('resetting the options gives the web access back', async () => {
  const page = await optionsPage();
  const removed = await page.evaluate(async () => {
    window.confirm = () => true;
    let origins;
    chrome.permissions.remove = async (permissions) => (origins = permissions.origins);
    document.getElementById('reset').click();
    await new Promise((r) => setTimeout(r, 300));
    return origins;
  });
  await page.close();
  assert.deepEqual(removed, ['http://*/*', 'https://*/*']);
});
