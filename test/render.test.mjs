// The renderer's HTML, without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXTENSION } from './browser.mjs';

const { renderMarkdown, renderNotebook } = await import(pathToFileURL(join(EXTENSION, 'vendor/render.js')).href);

const code = (source, outputs = []) => ({ cell_type: 'code', metadata: {}, execution_count: 1, source, outputs });
const display = (data) => ({ output_type: 'display_data', metadata: {}, data });

for (const mime of ['image/png', 'image/jpeg']) {
  test(`${mime} given as a list of lines is drawn`, () => {
    const html = renderNotebook({ cells: [code('', [display({ [mime]: ['aGVs\n', 'bG8=\n'] })])] });
    assert.match(html, new RegExp(`src="data:${mime};base64,aGVs\\s?bG8="`));
  });
}

// ---------- front matter ----------

const shows = (html, words) => words.filter((word) => !html.includes(word));

for (const [label, source, words] of [
  ['a document that opens with a rule', '---\n\n# 제목\n\n첫 문단\n\n---\n\n둘째\n', ['제목', '첫 문단', '둘째']],
  ['a rule right above the title', '---\n# 제목\n첫 문단\n---\n둘째\n', ['제목', '첫 문단', '둘째']],
  ['a title and a labelled line between rules', '---\n# 제목\n\n비고: 확인할 것\n\n---\n', ['제목', '확인할 것']],
  ['a labelled list between rules at the top', '---\n1. 이름: 가\n2. 값: 나\n---\n', ['이름: 가', '값: 나']],
  ['a note between two rules', '# 글\n\n---\nNote: 꼭 읽을 것\n---\n\n끝\n', ['꼭 읽을 것', '끝']],
  ['a note between two rules under front matter', '---\ntitle: 글\nlayout: post\n---\n\n---\nNote: 꼭 읽을 것\n---\n\n끝\n', ['꼭 읽을 것', '끝']],
]) {
  test(`shown: ${label}`, () => assert.deepEqual(shows(renderMarkdown(source), words), []));
}

const body = '\n# 본문\n';
for (const [label, source] of [
  ['YAML front matter', `---\ntitle: HIDE\ntags:\n- HIDE\n- "HIDE"\nnested:\n  key: HIDE\n\n# HIDE\ndate: 2026-01-01\n---\n${body}`],
  ['front matter with Korean keys, spaces and a flow list', `---\n제목: HIDE\n만든 날짜: HIDE\n목록: [\n  HIDE,\n]\n링크: https://HIDE\n---\n${body}`],
  ['front matter closed by dots', `---\ntitle: HIDE\n...\n${body}`],
  ['front matter after a byte order mark, with CRLF', `\ufeff---\r\ntitle: HIDE\r\n---\r\n${body}`],
  ['a Slidev deck', `---\n# HIDE a comment\ntheme: HIDE\ninfo: |\n  ## HIDE\n\n  HIDE\n---\n${body}\n---\nlayout: HIDE\nimage: HIDE\n---\n\n가\n\n---\nname: HIDE\n---\n\n나\n`],
  ['a Slidev deck without a head block', `${body}\n---\nlayout: HIDE\nclass: HIDE\n---\n\n가\n`],
]) {
  test(`hidden: ${label}`, () => {
    const html = renderMarkdown(source);
    assert.doesNotMatch(html, /HIDE/);
    assert.match(html, /본문/);
  });
}
test('a dropped block keeps the line numbers', () => {
  assert.match(renderMarkdown('---\na: 1\n---\n글\n', { sourceLines: true }), /<p data-line="3"/);
});

test('a very large embedded image is drawn', () => {
  const html = renderMarkdown(`제목\n===\n\n![](data:image/png;base64,${'A'.repeat(15e6)})\n\n둘째\n---\n`, { sourceMap: true });
  assert.ok(html.includes('<img src="data:image/png'));
  assert.match(html.slice(0, 200), /<h1>.*제목/);
  assert.match(html.slice(-200), /<h2>.*둘째/);
});

// ---------- formulas and diagrams ----------

const { MathText, texOf } = await import(pathToFileURL(join(EXTENSION, 'math.js')).href);

for (const { name, md, math } of JSON.parse(await readFile(new URL('math-cases.json', import.meta.url), 'utf8'))) {
  test(`formulas: ${name}`, () => {
    const text = new MathText();
    const hidden = text.hide(md);
    assert.equal(hidden.length, md.length);
    assert.deepEqual(
      text.formulas.map((formula) => ({ tex: texOf(formula), display: formula.display })),
      math.map(({ tex, display = false }) => ({ tex, display }))
    );
  });
}

test('a hidden formula keeps its text from Markdown and the offsets after it', () => {
  const math = new MathText();
  const html = renderMarkdown('가 $a_i * b_i$ 나 **다**\n\n| x |\n| --- |\n| $|x|$ 라 |\n', { sourceMap: true, hide: (text) => math.hide(text) });
  assert.equal(math.formulas.length, 2);
  assert.doesNotMatch(html, /<em>/);
  assert.match(html, /<!--w:16,21--><!--t:18-->다/);
  assert.match(html, /<td><!--t:39-->[^|]{5} 라<\/td>/);
});

test('a mermaid block is wrapped and its source escaped', () => {
  const html = renderMarkdown('```mermaid\ngraph TD; A["<b>가</b>"]-->B\n```\n');
  assert.match(html, /<div class="v-diagram"><pre class="hljs"><code>graph TD; A\[&quot;&lt;b&gt;/);
  assert.doesNotMatch(renderMarkdown('```js\n1\n```\n'), /v-diagram/);
});
