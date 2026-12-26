// Opens .ipynb / .md files in the viewer page and prints the viewer to PDF.
import { clearOpenFiles } from './open-files.js';
import { DEFAULTS, WEB_ACCESS, decodePath } from './settings.js';

const VIEWER = chrome.runtime.getURL('viewer.html');
const SOURCE = /\.(ipynb|md|markdown)$/i;

// A file:// URL of a notebook or Markdown file is sent to the viewer before
// Chrome shows it as plain text (.md) or downloads it (.ipynb).
const FILES = { url: [{ schemes: ['file'] }] };
const held = new Set(); // tabs that go from the viewer to the very text it shows
chrome.webNavigation.onBeforeNavigate.addListener(async ({ tabId, frameId, url }) => {
  if (frameId !== 0 || !isSource(url)) return;
  if (!/\.ipynb$/i.test(new URL(url).pathname) && (await isShown(tabId, url))) held.add(tabId);
  else await openViewer(tabId, url);
}, FILES);
// Such a tab mostly goes back, to text Chrome had shown before this script was
// awake; the viewer opening once more would trap it there. Whether it was Back
// is known only now.
chrome.webNavigation.onCommitted.addListener(async ({ tabId, frameId, url, transitionQualifiers }) => {
  if (frameId === 0 && held.delete(tabId) && !transitionQualifiers.includes('forward_back')) await openViewer(tabId, url);
}, FILES);

// Chrome tells of no page opened before this script first ran, right after the
// extension is installed or updated: often the very file that started Chrome.
chrome.runtime.onInstalled.addListener(async () => {
  for (const { id, url, pendingUrl = url } of await chrome.tabs.query({})) {
    if (pendingUrl?.startsWith('file:') && isSource(pendingUrl)) await openViewer(id, pendingUrl);
  }
});

function isSource(url) {
  return SOURCE.test(decodePath(new URL(url).pathname));
}

async function isShown(tabId, url) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab?.url === viewerUrl(url);
}

// Web addresses (http/https) need the optional host permission the user
// grants from the popup or the options page. While it is granted, a content
// script checks each .md / .markdown / .ipynb page and asks for the viewer.
// The script is synced on every permission change and on install/update and
// browser start, so it follows the permission even after a restart.
const WEB_SCRIPT = 'web-source';

async function syncWebScript() {
  const granted = await chrome.permissions.contains(WEB_ACCESS);
  const registered = (await chrome.scripting.getRegisteredContentScripts({ ids: [WEB_SCRIPT] })).length > 0;
  if (granted && !registered) {
    await chrome.scripting.registerContentScripts([
      {
        id: WEB_SCRIPT,
        js: ['web-source.js'],
        // The path of a match pattern may or may not include the query, so
        // both forms are listed; web-source.js checks the path again.
        // Patterns tell capitals apart.
        matches: ['md', 'markdown', 'ipynb', 'MD', 'MARKDOWN', 'IPYNB'].flatMap((ext) => [`*://*/*.${ext}`, `*://*/*.${ext}?*`]),
        runAt: 'document_start',
      },
    ]);
  } else if (!granted && registered) {
    await chrome.scripting.unregisterContentScripts({ ids: [WEB_SCRIPT] });
  }
}
chrome.permissions.onAdded.addListener(syncWebScript);
chrome.permissions.onRemoved.addListener(syncWebScript);
chrome.runtime.onInstalled.addListener(syncWebScript);
chrome.runtime.onStartup.addListener(syncWebScript);

// Saved files serve reloads within one browser session only.
chrome.runtime.onStartup.addListener(() => clearOpenFiles());

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'open-web' && sender.tab?.id !== undefined) void openViewer(sender.tab.id, sender.url);
});

// The viewer asks for its PDF over a port: { options } in; { chunk } (base64)
// for each part, then { done } or { error } out. One message holds 64 MiB at most.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'print' || port.sender?.tab?.id === undefined) return;
  port.onMessage.addListener(({ options }) => {
    printTab(port.sender.tab.id, options, (chunk) => port.postMessage({ chunk })).then(
      () => port.postMessage({ done: true }),
      (error) => port.postMessage({ error: String(error?.message ?? error) })
    );
  });
});

function viewerUrl(url) {
  return `${VIEWER}?file=${encodeURIComponent(url)}`;
}

// Shows a file:// or web document in the viewer, unless "파일 자동으로 열기"
// is off (it covers both).
async function openViewer(tabId, url) {
  const { autoOpen } = await chrome.storage.local.get({ autoOpen: DEFAULTS.autoOpen });
  if (autoOpen) chrome.tabs.update(tabId, { url: viewerUrl(url) });
}

// Page.printToPDF through the debugger: a real PDF with selectable text and
// the running header/footer, without the print dialog. Chrome shows its
// "debugging this browser" bar while attached, so it is detached right away.
const CHUNK = 8 * 1024 * 1024; // bytes
async function printTab(tabId, options, onChunk) {
  const target = { tabId };
  await chrome.debugger.attach(target, '1.3');
  try {
    const { stream } = await chrome.debugger.sendCommand(target, 'Page.printToPDF', {
      printBackground: true,
      displayHeaderFooter: true,
      generateDocumentOutline: true,
      transferMode: 'ReturnAsStream',
      ...options,
    });
    for (let eof = false; !eof; ) {
      const part = await chrome.debugger.sendCommand(target, 'IO.read', { handle: stream, size: CHUNK });
      if (part.data) onChunk(part.data);
      eof = part.eof;
    }
  } finally {
    await chrome.debugger.detach(target).catch(() => {});
  }
}
