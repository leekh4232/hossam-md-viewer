// Cleans the HTML of a document opened from a web address (http/https)
// before the viewer shows it: no scripts, styles, frames, embedded objects,
// forms or event handlers, and no inline style. Local files do not come
// through here.
import DOMPurify from 'dompurify';

// The viewer's own highlighter writes <mark style="background-color:#rrggbb">;
// that one style is kept so the colour still shows.
const HIGHLIGHTER = /^background-color:#[0-9a-f]{6};?$/i;

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName === 'style') data.keepAttr = node.nodeName === 'MARK' && HIGHLIGHTER.test(data.attrValue.replace(/\s/g, ''));
});
// A task-list checkbox (<input type="checkbox" disabled>) stays; any other
// input goes.
DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  const el = node as Element;
  if (data.tagName === 'input' && !(el.getAttribute('type') === 'checkbox' && el.hasAttribute('disabled'))) el.remove();
});

export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ['style', 'link', 'meta', 'base', 'iframe', 'frame', 'object', 'embed', 'form', 'button', 'textarea', 'select'],
  });
}
