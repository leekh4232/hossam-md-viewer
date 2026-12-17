// Runs at document_start on http(s) pages whose address ends in .md /
// .markdown / .ipynb (registered by background.js only while the user has
// granted web access). Only a document the server sent as text is handed to
// the viewer; an HTML page such as GitHub's file view is left alone.
(() => {
  if (!/\.(ipynb|md|markdown)$/i.test(location.pathname)) return;
  const text = ['text/plain', 'text/markdown', 'text/x-markdown'];
  const types = /\.ipynb$/i.test(location.pathname) ? [...text, 'application/json'] : text;
  if (!types.includes(document.contentType)) return;
  // Back from the viewer lands here again; opening the viewer once more
  // would trap the tab, so the text stays as it is.
  if (performance.getEntriesByType('navigation')[0]?.type === 'back_forward') return;
  chrome.runtime.sendMessage({ type: 'open-web' });
})();
