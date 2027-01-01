// Formulas and mermaid diagrams in the real viewer page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { launch } from './browser.mjs';

let chrome;
before(async () => (chrome = await launch()));
after(() => chrome?.close());

const fence = (source) => `\`\`\`mermaid\n${source}\n\`\`\`\n`;
const FLOW = 'flowchart LR\n  A[자료 모으기] --> B{충분한가}\n  B -->|예| C[분석]';
const WRONG = 'flowchart LR\n  A[닫지 않음 --> B';
const DOC = `# 평균 $\\bar{x}$

값은 $x_1 + x_2$이고 가격은 $5에서 $10입니다. 틀린 $\\frac{1}{2$ 뒤

$$
\\sqrt{x}
$$

${fence(FLOW)}
${fence(WRONG)}
## 끝
`;

const DRAWN = `[...document.querySelectorAll('#v-doc .v-diagram')].every((el) => el.shadowRoot?.querySelector('svg, slot'))`;
const view = async (name, text) => {
  const page = await chrome.view(await chrome.file(name, text));
  await page.until(DRAWN);
  return page;
};

const look = () => {
  const doc = document.getElementById('v-doc');
  const [flow, wrong] = [...doc.querySelectorAll('.v-diagram')].map((el) => el.shadowRoot);
  return {
    formulas: [...doc.querySelectorAll('.hv-math')].map((el) => el.dataset.written),
    text: doc.querySelector('p').lastChild.textContent,
    id: doc.querySelector('h1').id,
    outline: document.querySelector('#v-toc .v-label').textContent,
    labels: flow.querySelector('svg')?.textContent.includes('자료 모으기'),
    wrong: Boolean(wrong.querySelector('slot')) && wrong.host.querySelector('pre').checkVisibility(),
    minimap: document.querySelectorAll('#v-mm-content .hv-math').length + [...document.querySelectorAll('#v-mm-content .v-diagram')].filter((el) => el.shadowRoot?.querySelector('svg')).length,
    left: document.querySelectorAll('body > [style*="visibility"]').length,
  };
};
const expected = {
  formulas: ['$\\bar{x}$', '$x_1 + x_2$', '$$\n\\sqrt{x}\n$$'],
  text: ' 뒤',
  id: '평균-barx',
  outline: '평균 $\\bar{x}$',
  labels: true,
  wrong: true,
  minimap: 4,
  left: 0,
};

test('formulas and diagrams are drawn, wrong ones and prices stay as written', async () => {
  const page = await view('a.md', DOC);
  const seen = await page.evaluate(look);
  await page.close();
  assert.deepEqual(seen, expected);
});

test('the same in a notebook, but not in its outputs', async () => {
  const output = { output_type: 'display_data', metadata: {}, data: { 'text/markdown': `$y$\n\n${fence(FLOW)}` } };
  const cells = [
    { cell_type: 'markdown', metadata: {}, source: DOC },
    { cell_type: 'code', metadata: {}, execution_count: 1, source: 'cost = "$x$"', outputs: [output] },
  ];
  const page = await chrome.view(await chrome.file('a.ipynb', JSON.stringify({ cells, metadata: {}, nbformat: 4, nbformat_minor: 5 })));
  await page.until(`document.querySelector('#v-doc .v-diagram').shadowRoot?.querySelector('svg')`);
  const seen = await page.evaluate(look);
  const outside = await page.evaluate(`document.querySelectorAll('.jp-CodeCell .hv-math').length + Number(Boolean(document.querySelector('.jp-CodeCell .v-diagram').shadowRoot))`);
  await page.close();
  assert.deepEqual(seen, expected);
  assert.equal(outside, 0);
});

test('a diagram cannot loosen its settings or bring a script', async () => {
  const open = `%%{init: {"securityLevel": "loose", "themeCSS": "svg { opacity: 0.5 }"}}%%`;
  const page = await view('a.md', fence(`${open}\nflowchart LR\n  A["<img src=x onerror='window.hacked = 1'><script>window.hacked = 1</script>가"] --> B\n  click B call alert()`));
  const seen = await page.evaluate(() => {
    const shadow = document.querySelector('#v-doc .v-diagram').shadowRoot;
    const nodes = [...shadow.querySelectorAll('*')];
    return {
      drawn: Boolean(shadow.querySelector('svg')),
      hacked: window.hacked ?? 0,
      scripts: nodes.filter((el) => el.localName === 'script' || [...el.attributes].some(({ name }) => name.startsWith('on'))).length,
      opacity: getComputedStyle(shadow.querySelector('svg')).opacity,
    };
  });
  await page.close();
  assert.deepEqual(seen, { drawn: true, hacked: 0, scripts: 0, opacity: '1' });
});

test('a diagram follows the colour theme and is light on paper', async () => {
  await chrome.setSettings({ theme: 'dark' });
  const page = await view('a.md', fence(FLOW));
  const picture = `document.querySelector('#v-doc .v-diagram').shadowRoot.innerHTML`;
  const dark = await page.evaluate(picture);
  // Printing does not wait, so the light one is made ahead.
  await page.until(`(dispatchEvent(new Event('beforeprint')), ${picture} !== ${JSON.stringify(dark)} || (dispatchEvent(new Event('afterprint')), false))`);
  await page.evaluate(`dispatchEvent(new Event('afterprint'))`);
  const back = await page.evaluate(picture);
  await page.close();
  await chrome.setSettings(null);
  assert.equal(back, dark);
});

test('a changed diagram keeps the reading position', async () => {
  const filler = '글\n\n'.repeat(80);
  const text = `${fence(FLOW)}\n${filler}`;
  const url = await chrome.file('a.md', text);
  const page = await chrome.view(url);
  await page.until(DRAWN);
  const top = `document.getElementById('v-viewer').scrollTop`;
  await page.evaluate(`${top} = 700`);
  await writeFile(new URL(url), text.replace('분석', '정리'));
  await page.until(`document.querySelector('#v-doc .v-diagram').shadowRoot?.querySelector('svg')?.textContent.includes('정리')`);
  const now = await page.evaluate(`new Promise((done) => setTimeout(() => done(${top}), 300))`);
  await page.close();
  assert.equal(now, 700);
});

test('formulas and diagrams are copied as they were written', async () => {
  const page = await view('a.md', DOC);
  const copied = await page.evaluate(() => {
    getSelection().selectAllChildren(document.getElementById('v-doc'));
    const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
    document.querySelector('#v-doc p').dispatchEvent(event);
    return event.clipboardData.getData('text/plain');
  });
  await page.close();
  for (const part of ['$\\bar{x}$', '$x_1 + x_2$', '$$\n\\sqrt{x}\n$$', FLOW, WRONG]) assert.ok(copied.includes(part), part);
});
