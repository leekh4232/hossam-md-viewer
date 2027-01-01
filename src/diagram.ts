// Draws mermaid diagrams. The bundle is large, so the viewer loads it only for a
// document that has one.
import mermaid from 'mermaid';

const ID = 'v-diagram-svg';
const MAX_LENGTH = 50_000; // mermaid draws a notice in place of a longer one
// What a diagram's own settings may not change: mermaid's list, and the styles
// that could reach beyond the diagram.
const SECURE = ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'themeCSS', 'fontFamily', 'altFontFamily'];

// One at a time: mermaid keeps its settings for the whole page.
let last: Promise<string> = Promise.resolve('');

// The diagram as SVG, or '' when it cannot be drawn.
export function drawDiagram(text: string, tone: 'light' | 'dark'): Promise<string> {
  last = last.then(() => draw(text, tone)).catch(() => '');
  return last;
}

async function draw(text: string, tone: 'light' | 'dark'): Promise<string> {
  if (text.length > MAX_LENGTH) {
    return '';
  }
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    secure: SECURE,
    suppressErrorRendering: true,
    theme: tone === 'dark' ? 'dark' : 'default',
  });
  // Mermaid measures the labels here, so no style of the page may reach them.
  const box = document.createElement('div');
  box.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 900px; visibility: hidden';
  document.body.append(box);
  try {
    return (await mermaid.render(ID, text, box)).svg;
  } finally {
    box.remove();
  }
}
