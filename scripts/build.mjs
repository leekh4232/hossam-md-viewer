// Bundles the renderer (src/render.ts, shared with NotePDF) and its libraries
// into one ES module the viewer page imports.
import { build } from 'esbuild';

// and the PDF encryption (src/encrypt.ts, @cantoo/pdf-lib) and the HTML
// cleaning for web documents (src/sanitize.ts, DOMPurify) the same way.
for (const name of ['render', 'encrypt', 'sanitize']) {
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
