// The renderer's HTML, without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXTENSION } from './browser.mjs';

const { renderNotebook } = await import(pathToFileURL(join(EXTENSION, 'vendor/render.js')).href);

const code = (source, outputs = []) => ({ cell_type: 'code', metadata: {}, execution_count: 1, source, outputs });
const display = (data) => ({ output_type: 'display_data', metadata: {}, data });

for (const mime of ['image/png', 'image/jpeg']) {
  test(`${mime} given as a list of lines is drawn`, () => {
    const html = renderNotebook({ cells: [code('', [display({ [mime]: ['aGVs\n', 'bG8=\n'] })])] });
    assert.match(html, new RegExp(`src="data:${mime};base64,aGVs\\s?bG8="`));
  });
}
