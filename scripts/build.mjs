// Bundles the renderer (src/render.ts, shared with NotePDF) and its libraries
// into one ES module the viewer page imports.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

// and the PDF encryption (src/encrypt.ts, @cantoo/pdf-lib), the HTML cleaning
// for web documents (src/sanitize.ts, DOMPurify), the formulas (src/katex.ts,
// KaTeX) and the diagrams (src/diagram.ts, mermaid) the same way.
for (const name of ['render', 'encrypt', 'sanitize', 'katex', 'diagram']) {
  await build({
    entryPoints: [`src/${name}.ts`],
    bundle: true,
    format: 'esm',
    target: 'chrome110',
    minify: true,
    legalComments: 'none',
    outfile: `extension/vendor/${name}.js`,
  });
  console.log(`built extension/vendor/${name}.js`);
}

// KaTeX's sheet and fonts, without the older font formats Chrome never reads.
const KATEX = 'node_modules/katex/dist';
const sheet = await readFile(`${KATEX}/katex.min.css`, 'utf8');
await mkdir('extension/media/katex', { recursive: true });
await writeFile('extension/media/katex/katex.css', sheet.replace(/,url\([^)]*\.(?:woff|ttf)\) format\("\w+"\)/g, ''));
await cp(`${KATEX}/fonts`, 'extension/media/katex/fonts', { recursive: true, filter: (path) => !/\.(?:woff|ttf)$/.test(path) });
console.log('copied extension/media/katex');
