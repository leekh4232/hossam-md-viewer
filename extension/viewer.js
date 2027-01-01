// The viewer page: renders a .ipynb / .md file with NotePDF's renderer and
// sheets, and adds the outline sidebar, the minimap, theme and font controls
// and PDF export (plain or with a password).
import { renderMarkdown, renderNotebook } from './vendor/render.js';
import { sanitizeHtml } from './vendor/sanitize.js';
import katex from './vendor/katex.js';
import { HIDDEN, MathText, copyMath, fitMath, mathFonts, textOf } from './math.js';
import { getOpenFile, putOpenFile } from './open-files.js';
import { DEFAULTS, PAPER_SIZES, decodePath, loadSettings, saveSettings, splitTags } from './settings.js';
import { THEMES, CODE_VARS, DOC_STYLES, themeById, styleById } from './themes.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const viewer = $('v-viewer');
const doc = $('v-doc');
const toc = $('v-toc');
const filter = $('v-toc-filter');
const minimap = $('v-minimap');
const mmContent = $('v-mm-content');
const mmView = $('v-mm-view');
const bookmarks = $('v-bookmarks');

const FONT_STEPS = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2];
const RUNNING = "color:#8a919c;font-family:'Noto Sans KR','Apple SD Gothic Neo','Malgun Gothic',sans-serif;";

let settings = { ...DEFAULTS };
// { name, kind: 'ipynb' | 'md', text } with url (file:// or web), or for a dropped
// or picked file key (its id in open-files.js), handle and detached (shown from
// the saved text, the file itself not readable yet).
let source = null;
let headings = [];
let links = [];
let current = -1;
const imageCache = new Map(); // file URL -> blob URL
const imageSigs = new Map(); // file URL -> size:sha1, to notice a changed image

// ---------- settings ----------

function applyTheme(id) {
  const theme = themeById(id);
  root.dataset.viewerTheme = theme.id;
  root.dataset.viewerBase = theme.base;
  root.dataset.npTone = theme.base;
  const [bg, fg, border, lineNumber] = CODE_VARS[theme.code];
  root.style.setProperty('--code-bg', bg);
  root.style.setProperty('--code-fg', fg);
  root.style.setProperty('--code-border', border);
  root.style.setProperty('--line-number-color', lineNumber);
  const link = $('v-code-theme');
  const href = `media/themes/${theme.code}.css`;
  if (link.getAttribute('href') !== href) {
    link.dataset.loading = '1';
    link.onload = link.onerror = () => delete link.dataset.loading;
    link.setAttribute('href', href);
  }
  $('v-theme-name').textContent = theme.label;
  $('v-theme-swatch').querySelectorAll('i').forEach((i, n) => (i.style.background = theme.swatch[n]));
  themeMenu.querySelectorAll('[data-theme-id]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeId === theme.id)));
  void drawDiagrams();
}

function applyStyle(id) {
  const style = styleById(id);
  root.dataset.docStyle = style.id;
  $('v-style-name').textContent = style.label;
  styleMenu.querySelectorAll('[data-style-id]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.styleId === style.id)));
  fitWidths();
}

// `shrink` px comes off both sizes: the PDF prints one level (PDF_SHRINK)
// smaller than the screen.
const PDF_SHRINK = 2;
function applyFont(scale, shrink = 0) {
  root.style.fontSize = `${(settings.baseFontSize - shrink) * scale}px`;
  root.style.setProperty('--v-code-size', `${(settings.codeFontSize - shrink) * scale}px`);
  const width = { normal: settings.docWidth, wide: settings.wideWidth }[settings.widthMode];
  root.style.setProperty('--v-doc-w', width ? `${Math.round(width * Math.min(scale, 1.6))}px` : '100%');
  document.querySelectorAll('#v-width [data-width]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.width === settings.widthMode)));
  $('v-font-reset').textContent = scale === 1 ? '원본' : `${Math.round(scale * 100)}%`;
  $('v-font-down').disabled = scale <= FONT_STEPS[0];
  $('v-font-up').disabled = scale >= FONT_STEPS[FONT_STEPS.length - 1];
  fitWidths();
}

// Fits the tables, then the formulas: one in a table is shrunk only when the
// table is still too wide. Paper cannot be scrolled, so there all of it shows.
function fitWidths() {
  doc.querySelectorAll('.hv-math').forEach((math) => (math.style.fontSize = ''));
  fitTables();
  fitMath(doc, document.body.classList.contains('v-on-paper'));
}

// A table that fits on one line per cell gets snug leading columns and a last
// column that takes the spare width (.v-fit in viewer.css). A wider table
// keeps the browser's automatic widths and wraps between words; one that is
// still too wide wraps its first column too (.v-wrap), and breaks words only
// as a last resort (.v-break). All tables are measured together: a layout per
// table is slow in a document with hundreds of them.
function fitTables() {
  const tables = [...doc.querySelectorAll('table')];
  tables.forEach((table) => table.classList.remove('v-fit', 'v-wrap', 'v-break'));
  const rooms = new Map(tables.map((table) => [table, table.parentElement.clientWidth]));
  tables.forEach((table) => table.classList.add('v-measure'));
  const fits = tables.map((table) => table.offsetWidth > 0 && table.offsetWidth <= rooms.get(table));
  tables.forEach((table, i) => {
    table.classList.remove('v-measure');
    if (fits[i] && !table.hasAttribute('width')) table.classList.add('v-fit');
  });
  let wide = tables;
  for (const cls of ['v-wrap', 'v-break']) {
    wide = wide.filter((table) => table.offsetWidth > rooms.get(table));
    wide.forEach((table) => table.classList.add(cls));
  }
}

function applyPanels() {
  root.style.setProperty('--v-left-w', `${settings.leftWidth}px`);
  // The bookmark list needs more room than the minimap's narrowest widths.
  const onBookmarks = settings.rightTab === 'bookmarks';
  root.style.setProperty('--v-right-w', `${onBookmarks ? Math.max(settings.rightWidth, BOOKMARKS_MIN_WIDTH) : settings.rightWidth}px`);
  minimap.hidden = onBookmarks;
  bookmarks.hidden = !onBookmarks;
  document.querySelectorAll('#v-right [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === settings.rightTab)));
  document.body.classList.toggle('v-left-open', settings.leftOpen);
  document.body.classList.toggle('v-right-open', settings.rightOpen);
  $('v-toggle-left').setAttribute('aria-pressed', String(settings.leftOpen));
  $('v-toggle-right').setAttribute('aria-pressed', String(settings.rightOpen));
}

// Options-page settings that only need CSS: fonts, line numbers, table cells
// and the PDF's forced page starts.
function applyDocumentOptions() {
  root.dataset.tableNowrap = settings.tableNowrap;
  if (settings.showLineNumbers === 'auto') delete root.dataset.lineNumbers;
  else root.dataset.lineNumbers = settings.showLineNumbers;
  const breakAt = { h1: 'h1', 'h1-h2': 'h1, .np-document h2' }[settings.pageBreakBefore];
  const css = [
    settings.bodyFontFamily && `body .np-document, .np-document .markdown-body { font-family: ${settings.bodyFontFamily} !important; }`,
    settings.codeFontFamily &&
      `.np-document pre, .np-document code, .np-document .jp-RenderedText { font-family: ${settings.codeFontFamily} !important; }`,
    breakAt && `@media print { .np-document ${breakAt} { break-before: page; } }`,
  ].filter(Boolean);
  let style = $('v-user-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'v-user-css';
    document.head.appendChild(style);
  }
  style.textContent = css.join('\n');
}

function applyAll() {
  applyDocumentOptions();
  applyTheme(settings.theme);
  applyStyle(settings.docStyle);
  applyFont(settings.fontScale);
  applyPanels();
}

function update(values) {
  Object.assign(settings, values);
  void saveSettings(values);
}

// Keeps the reading position when the layout width changes.
function keepPlace(change) {
  const ratio = viewer.scrollHeight > viewer.clientHeight ? viewer.scrollTop / (viewer.scrollHeight - viewer.clientHeight) : 0;
  change();
  requestAnimationFrame(() => {
    viewer.scrollTop = ratio * (viewer.scrollHeight - viewer.clientHeight);
    refreshMinimap();
  });
}

// Theme menu: light themes first, then dark ones, each with its swatch.
const themeMenu = $('v-theme-menu');
themeMenu.innerHTML = ['light', 'dark']
  .map(
    (base) =>
      `<div class="v-menu-title">${base === 'light' ? '라이트' : '다크'}</div>` +
      THEMES.filter((t) => t.base === base)
        .map(
          (t) =>
            `<button role="menuitemradio" data-theme-id="${t.id}"><span class="v-swatch">${t.swatch
              .map((c) => `<i style="background:${c}"></i>`)
              .join('')}</span><span>${t.label}</span></button>`
        )
        .join('')
  )
  .join('');
themeMenu.querySelectorAll('[data-theme-id]').forEach((button) =>
  button.addEventListener('click', () => {
    closeMenus();
    update({ theme: button.dataset.themeId });
    applyTheme(settings.theme);
    refreshMinimap();
  })
);
// Style menu: each style with a one-line description of its look.
const styleMenu = $('v-style-menu');
styleMenu.innerHTML =
  '<div class="v-menu-title">스타일 테마</div>' +
  DOC_STYLES.map(
    (s) =>
      `<button role="menuitemradio" data-style-id="${s.id}"><span class="v-style-text"><span>${s.label}</span><small>${s.desc}</small></span></button>`
  ).join('');
styleMenu.querySelectorAll('[data-style-id]').forEach((button) =>
  button.addEventListener('click', () => {
    closeMenus();
    update({ docStyle: button.dataset.styleId });
    keepPlace(() => applyStyle(settings.docStyle));
  })
);

const MENUS = [
  [$('v-theme'), themeMenu],
  [$('v-style'), styleMenu],
];
function closeMenus() {
  for (const [button, menu] of MENUS) {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
}
for (const [button, menu] of MENUS) {
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = menu.hidden;
    closeMenus();
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  });
}
document.addEventListener('click', (event) => {
  if (!MENUS.some(([, menu]) => menu.contains(event.target))) closeMenus();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMenus();
});
$('v-font-down').addEventListener('click', () => stepFont(-1));
$('v-font-up').addEventListener('click', () => stepFont(1));
$('v-font-reset').addEventListener('click', () => setFont(1));

function stepFont(direction) {
  const at = FONT_STEPS.indexOf(settings.fontScale);
  const index = at < 0 ? FONT_STEPS.indexOf(1) : at;
  setFont(FONT_STEPS[Math.max(0, Math.min(FONT_STEPS.length - 1, index + direction))]);
}

function setFont(scale) {
  if (scale === settings.fontScale) return;
  update({ fontScale: scale });
  keepPlace(() => applyFont(scale));
}

document.querySelectorAll('#v-width [data-width]').forEach((b) =>
  b.addEventListener('click', () => {
    update({ widthMode: b.dataset.width });
    keepPlace(() => applyFont(settings.fontScale));
  })
);
// Dragging a sidebar's inner edge sets its width; a double click resets it.
const PANEL_LIMITS = { leftWidth: [180, 560], rightWidth: [80, 320] };
const BOOKMARKS_MIN_WIDTH = 220;
function makeResizer(handle, key, fromLeft) {
  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add('v-resizing');
    const [min, max] = PANEL_LIMITS[key];
    const move = (e) => {
      const width = Math.round(Math.min(max, Math.max(min, fromLeft ? e.clientX : window.innerWidth - e.clientX)));
      settings[key] = width;
      applyPanels();
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      document.body.classList.remove('v-resizing');
      void saveSettings({ [key]: settings[key] });
      refreshMinimap();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
    handle.addEventListener('pointercancel', up, { once: true });
  });
  handle.addEventListener('dblclick', () => update({ [key]: DEFAULTS[key] }));
}
makeResizer($('v-left-resize'), 'leftWidth', true);
makeResizer($('v-right-resize'), 'rightWidth', false);

$('v-toggle-left').addEventListener('click', () => {
  update({ leftOpen: !settings.leftOpen });
  keepPlace(applyPanels);
});
$('v-toggle-right').addEventListener('click', () => {
  update({ rightOpen: !settings.rightOpen });
  keepPlace(applyPanels);
});
document.querySelectorAll('#v-right [data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.tab === settings.rightTab) return;
    update({ rightTab: b.dataset.tab });
    keepPlace(applyPanels);
  })
);

// The popup changes the same settings.
// Settings that change what is rendered, not only how it looks.
const RENDER_KEYS = ['hideCodeCells', 'hideOutputs', 'excludeCellTags', 'breakBeforeTags', 'tocDepth'];
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  // A cleared storage (options page reset) reports the old values only.
  for (const [key, change] of Object.entries(changes)) settings[key] = 'newValue' in change ? change.newValue : DEFAULTS[key];
  applyAll();
  if (source && Object.keys(changes).some((k) => RENDER_KEYS.includes(k))) show(source, false);
  if (['liveReload', 'pollSeconds', 'watchDropped', 'watchImages'].some((k) => k in changes)) startPolling();
  refreshMinimap();
});

// ---------- loading ----------

// file:// URLs are read with XHR: fetch() does not support the file scheme.
function readFileUrl(url) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.responseType = 'blob';
    xhr.onload = () => (xhr.status === 0 || xhr.status === 200 ? resolve(xhr.response) : reject(new Error(`HTTP ${xhr.status}`)));
    xhr.onerror = () => reject(new Error('읽을 수 없음'));
    xhr.send();
  });
}

// The text of a file or response: UTF-8, else the encoding the server names,
// else CP949 (the "euc-kr" of the web), which older Korean programs save in.
async function readText(blob, charset = '') {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const decode = (label) => {
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes);
    } catch {
      return null; // other bytes than this encoding has, or no such encoding
    }
  };
  const mark = bytes[0] << 8 | bytes[1];
  if (mark === 0xfffe || mark === 0xfeff) return new TextDecoder(mark === 0xfffe ? 'utf-16le' : 'utf-16be').decode(bytes);
  const text = decode('utf-8');
  if (text !== null) return text;
  // UTF-8 with a few bad bytes keeps its other letters.
  const loose = new TextDecoder().decode(bytes);
  const count = (pattern) => loose.match(pattern)?.length ?? 0;
  if (count(/[^\0-\x7f\ufffd]/g) > count(/\ufffd/g)) return loose;
  return (charset && decode(charset)) || decode('euc-kr') || loose;
}

// A document on a web server (http/https). It is read once and not watched,
// and it cannot be written back, so the highlight toolbar stays closed.
function isRemote(url) {
  return /^https?:/i.test(url ?? '');
}

// 'no-cache' asks the server again on every open, so a reload shows the
// current text rather than a cached copy.
const REMOTE_SECONDS = 60;
async function readRemote(url) {
  const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(REMOTE_SECONDS * 1000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  const charset = /charset=["']?([^\s;"']+)/i.exec(response.headers.get('content-type') ?? '')?.[1];
  return readText(await response.blob(), charset);
}

function kindOf(name) {
  return /\.ipynb$/i.test(name) ? 'ipynb' : 'md';
}

// The address may end in the heading to show ("글.md#제목").
async function openUrl(address) {
  const [url, anchor = ''] = address.split('#');
  const name = decodePath(new URL(url).pathname.split('/').pop() || url);
  const remote = isRemote(url);
  // Chrome grants file:///* for this computer only, not for an address with a
  // host (\\server\folder on Windows).
  if (!remote && new URL(url).host) {
    showEmpty('네트워크 폴더의 문서는 바로 열 수 없습니다. 크롬은 확장 프로그램이 네트워크 폴더를 직접 읽지 못하게 합니다. 「파일 열기」에서 이 파일을 고르면 열립니다');
    return;
  }
  const slow = remote && setTimeout(() => showEmpty(`${url} 을(를) 받는 중입니다`), 500);
  try {
    const text = remote ? await readRemote(url) : await readText(await readFileUrl(url));
    clearTimeout(slow);
    show({ name, kind: kindOf(name), url, text }, true, anchor);
    startPolling();
  } catch (error) {
    clearTimeout(slow);
    if (remote) {
      // fetch() rejects with a TypeError when the server cannot be reached or
      // does not allow the request (CORS); an HTTP error carries its status.
      const reason =
        error.name === 'TimeoutError'
          ? `서버가 ${REMOTE_SECONDS}초 안에 답을 끝내지 않았습니다`
          : error instanceof TypeError
            ? '서버에 연결하지 못했거나 서버가 이 확장의 읽기를 허용하지 않았습니다'
            : error.message;
      showEmpty(`${url} 을(를) 읽지 못했습니다. ${reason}`);
      return;
    }
    const allowed = await chrome.extension.isAllowedFileSchemeAccess();
    showEmpty(
      allowed
        ? `${name} 파일을 읽지 못했습니다. 경로를 확인해 주세요`
        : '파일을 열려면 chrome://extensions 에서 이 확장의 「세부정보 → 파일 URL에 대한 액세스 허용」을 켜 주세요. 그 전에는 파일을 이 창에 끌어다 놓아 볼 수 있습니다'
    );
  }
}

// A file from a drop or the picker. With a file handle it can be read again
// when it changes (watchDropped).
async function openLocalFile(file, handle = null) {
  const key = crypto.randomUUID();
  try {
    await showLocalFile(file, handle, key);
  } catch {
    toast(`${file.name} 파일을 읽지 못했습니다. 옮기거나 지운 파일이 아닌지, 다른 프로그램이 쓰고 있지 않은지 확인해 주세요`, true);
    return;
  }
  // The history entry survives a reload. The address loses its ?file=, or a
  // reload would bring back the document that was open before this one.
  history.replaceState({ key }, '', 'viewer.html');
}

async function showLocalFile(file, handle, key) {
  const text = await readText(file);
  show({ name: file.name, kind: kindOf(file.name), text, handle, key, stamp: `${file.lastModified}:${file.size}` }, true);
  startPolling();
}

// After a reload: the file this tab had open. Chrome takes the read permission
// back on a reload, so the saved text is shown until the user reconnects.
async function reopenLocalFile(key) {
  const saved = await getOpenFile(key).catch(() => null);
  if (!saved) return showEmpty('이 탭에서 보던 파일의 기록이 없습니다. 기록은 브라우저를 다시 시작하면 지워지니 파일을 다시 열어 주세요');
  const { handle, name, text } = saved;
  show({ name, kind: kindOf(name), text, handle, key, detached: Boolean(handle) }, true);
}

// Chrome asks for the permission again only after a click.
$('v-reconnect').addEventListener('click', async () => {
  const { handle, key } = source;
  try {
    if ((await handle.requestPermission({ mode: 'read' })) === 'granted') await showLocalFile(await handle.getFile(), handle, key);
  } catch {
    toast(`${handle.name} 파일을 읽지 못했습니다. 옮기거나 지운 파일이면 다시 열어 주세요`, true);
  }
});

function showEmpty(hint = '') {
  document.body.classList.add('v-no-doc');
  $('v-empty').hidden = false;
  $('v-hint').textContent = hint;
  $('v-pdf').disabled = true;
  $('v-pdf-lock').disabled = true;
  buildToc();
  buildBookmarks();
  refreshMinimap();
}

// ---------- rendering ----------

// `anchor` is the heading to show, unless the page is only loaded again.
function show(next, restoreScroll, anchor = '') {
  closeMarker();
  const sameFile = Boolean(source && (next.url ? source.url === next.url : source.key === next.key));
  const foldedIds = sameFile ? [...folded].map((i) => headings[i].id) : [];
  unfinished = null;
  const scroll = sameFile ? viewer.scrollTop : restoreScroll ? savedScroll(next.url ?? next.key) : 0;
  source = next;
  if (next.key) void putOpenFile(next.key, { handle: next.handle, name: next.name, text: next.text }).catch(() => {});
  document.title = next.name;
  $('v-filename').textContent = next.name;
  const kind = $('v-kind');
  kind.hidden = false;
  kind.textContent = next.kind === 'ipynb' ? 'Notebook' : 'Markdown';
  kind.classList.toggle('is-md', next.kind === 'md');
  updateLiveBadge();

  let meta = [];
  const shownDiagrams = sameFile ? [...doc.querySelectorAll(DIAGRAMS)].map((host) => host.shadowRoot?.innerHTML) : [];
  const math = new MathText();
  const drawing = { sourceMap: true, hide: (text) => math.hide(text) };
  try {
    let html;
    if (next.kind === 'ipynb') {
      const nb = parseNotebook(next.text);
      notebook = nb;
      html = renderNotebook(nb, {
        ...drawing,
        hideCodeCells: settings.hideCodeCells,
        hideOutputs: settings.hideOutputs,
        excludeCellTags: splitTags(settings.excludeCellTags),
        breakBeforeTags: splitTags(settings.breakBeforeTags),
      });
      meta = notebookMeta(nb);
    } else {
      html = renderMarkdown(next.text, drawing);
      meta = markdownMeta(next.text);
    }
    doc.replaceChildren(holdImages(html));
    splitRuns();
    math.draw(doc, katex);
  } catch (error) {
    doc.innerHTML = `<h2>파일을 그리지 못했습니다</h2><pre>${escapeHtml(String(error?.message ?? error))}</pre>`;
  }
  $('v-meta').innerHTML = meta.map(([label, value]) => `<span class="v-chip">${label} <b>${value}</b></span>`).join('');

  document.body.classList.remove('v-no-doc');
  $('v-empty').hidden = true;
  $('v-pdf').disabled = false;
  $('v-pdf-lock').disabled = false;

  // A changed diagram keeps its old picture until the new one is drawn.
  doc.querySelectorAll(DIAGRAMS).forEach((host, i) => shownDiagrams[i] && fillDiagram(host, shownDiagrams[i]));
  const diagramsReady = drawDiagrams();
  fixLinks();
  fitWidths();
  buildToc(foldedIds);
  buildBookmarks();
  const target = anchor && performance.getEntriesByType('navigation')[0]?.type === 'navigate' ? findAnchor(anchor) : null;
  const place = () => (target ? scrollToElement(target) : (viewer.scrollTop = scroll));
  place();
  onScroll();
  refreshMinimap();
  // The formulas' fonts, the diagrams and the images push the text down as they come in.
  const before = gestures;
  const settle = () => {
    if (source === next && gestures === before) place();
  };
  void Promise.all([mathReady(), diagramsReady]).then(settle);
  void resolveImages()
    .then(() => {
      refreshMinimap();
      return imagesLoaded(10_000);
    })
    .then(settle);
}

// Counts what the reader does, to leave the position alone once they move.
let gestures = 0;
for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
  window.addEventListener(type, () => gestures++, { capture: true, passive: true });
}

function parseNotebook(text) {
  if (!text.trim()) throw new Error('빈 파일입니다');
  let nb;
  try {
    nb = JSON.parse(text);
  } catch (error) {
    throw new Error(`노트북 형식(JSON)이 아니거나 파일이 잘렸습니다\n${error.message}`);
  }
  if (nb?.worksheets) throw new Error('옛 형식(nbformat 3)의 노트북입니다. Jupyter에서 열어 다시 저장한 뒤 열어 주세요');
  if (!Array.isArray(nb?.cells)) throw new Error('셀이 없어 노트북 파일로 볼 수 없습니다');
  return nb;
}

function notebookMeta(nb) {
  const cells = nb.cells ?? [];
  const count = (type) => cells.filter((c) => c.cell_type === type).length;
  const kernel = nb.metadata?.kernelspec?.display_name ?? nb.metadata?.language_info?.name;
  return [
    ['마크다운', count('markdown')],
    ['코드', count('code')],
    ...(kernel ? [['커널', escapeHtml(kernel)]] : []),
  ];
}

function markdownMeta(text) {
  // The emphasis tags the viewer writes into the file are not text.
  const chars = text.replace(/<\/?(?:b|i|u|mark)(?:\s[^>]*)?>|\s/gi, '').length;
  return [
    ['글자', chars.toLocaleString('ko-KR')],
    ['읽는 시간', `약 ${Math.max(1, Math.round(chars / 500))}분`],
  ];
}

function slug(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

// What a "#..." link points to: an id or <a name>, else the heading whose id
// differs only in capitals, signs or repeated hyphens.
function findAnchor(hash) {
  const id = decodePath(hash);
  const loose = (text) => slug(text).replace(/-+/g, '-');
  return (
    doc.querySelector(`[id="${CSS.escape(id)}"], a[name="${CSS.escape(id)}"]`) ??
    [...doc.querySelectorAll('[id]')].find((el) => loose(el.id) === loose(id)) ??
    (id === '' || id === 'top' ? doc : null)
  );
}

// Headings get GitHub-style ids so in-document links (#제목) work; links to
// other .ipynb / .md files open in the viewer.
function fixLinks() {
  const used = new Map();
  doc.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
    if (h.id) return;
    const base = slug(textOf(h)) || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    h.id = n ? `${base}-${n}` : base;
  });
  doc.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (href.startsWith('#')) return;
    if (/^(https?:|mailto:)/i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener';
      return;
    }
    if (!source.url) return;
    try {
      const url = resolveUrl(href);
      if (url.protocol === 'file:' && /\.(ipynb|md|markdown)$/i.test(url.pathname)) {
        a.href = `viewer.html?file=${encodeURIComponent(url.href)}`;
      } else {
        a.href = url.href;
      }
    } catch {
      // leave it
    }
  });
}

function followLink(event) {
  const a = event.target.closest?.('a[href]');
  if (!a) return;
  const href = a.getAttribute('href');
  if (href.startsWith('#')) {
    event.preventDefault();
    const target = findAnchor(href.slice(1));
    if (target) scrollToElement(target);
  } else if (!source.url && !/^[a-z][a-z\d+.-]+:/i.test(href)) {
    // Chrome does not tell where a dropped or picked file is.
    event.preventDefault();
    toast('끌어다 놓거나 골라서 연 문서에서는 옆에 있는 파일의 위치를 알 수 없어 링크를 열 수 없습니다. 링크한 파일을 직접 열어 주세요', true);
  }
}
doc.addEventListener('click', followLink);
doc.addEventListener('auxclick', (event) => event.button === 1 && followLink(event)); // the middle button

// A local document keeps its HTML, but not what acts on the viewer page around
// it: tags that lead the tab elsewhere, load pages or send forms go, and its
// style sheets (pandas tables have them) reach only the document.
function confine(content) {
  content.querySelectorAll('meta, base, link, iframe, frame, object, embed').forEach((el) => el.remove());
  content.querySelectorAll('form').forEach((form) => form.replaceWith(...form.childNodes));
  content.querySelectorAll('style').forEach((style) => {
    // Written out again from the parsed rules, so a stray "}" cannot end the scope.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent);
    style.textContent = `@scope (.np-document) {\n${[...sheet.cssRules].map((rule) => rule.cssText).join('\n')}\n}`;
  });
}

// Parsed in a <template> so relative image paths are not requested from the
// extension's own folder; they wait in data-src until resolveImages. Every
// render passes here, so a web document is cleaned here too.
function holdImages(html) {
  const template = document.createElement('template');
  template.innerHTML = isRemote(source?.url) ? sanitizeHtml(html) : html;
  confine(template.content);
  template.content.querySelectorAll('img[src]').forEach((img) => {
    const raw = img.getAttribute('src');
    if (/^(data:|blob:|https?:)/i.test(raw)) return;
    // Next to a web document the image is on the same server: load it there.
    if (isRemote(source?.url)) {
      try {
        img.setAttribute('src', new URL(raw, source.url).href);
      } catch {
        // not a URL; leave it
      }
      return;
    }
    const cached = source?.url ? cachedImage(raw) : null;
    img.dataset.src = raw;
    if (cached) img.setAttribute('src', cached);
    else img.removeAttribute('src');
  });
  return template.content;
}

// The address an image or link in the document names. In a local path a drive
// letter would read as a URL scheme, and a # or ? belongs to a name
// ("C# 자료/그림.png", "a.b#c.svg") unless it follows the extension of a
// document or an image ("글.md#제목", "그림.png?v=2"). A % that starts no UTF-8 escape is a plain one ("100%DB").
// The Markdown renderer has already turned a backslash into %5C.
const PERCENT = /(%[0-7][\da-f]|%[cd][\da-f]%[89ab][\da-f]|%e[\da-f](?:%[89ab][\da-f]){2}|%f[0-7](?:%[89ab][\da-f]){3})|%/gi;
const NAME_SIGN = /(?<!\.(?:md|markdown|ipynb|html?|pdf|txt|csv|png|jpe?g|jfif|gif|svg|webp|avif|bmp|ico)(?:[#?].*)?)[#?](?=.*\.[a-z])/gi;
function resolveUrl(raw) {
  if (isRemote(source.url) || /^[a-z][a-z\d+.-]+:/i.test(raw)) return new URL(raw, source.url);
  const path = raw
    .replace(/^[a-z]:(?:[\\/]|%5C).*/i, (drive) => `file:///${drive.replace(/%5C/gi, '/')}`)
    .replace(PERCENT, (whole, escape) => escape ?? '%25')
    .replace(NAME_SIGN, encodeURIComponent);
  return new URL(path, source.url);
}

function cachedImage(raw) {
  try {
    return imageCache.get(resolveUrl(raw).href) ?? null;
  } catch {
    return null;
  }
}

// Images next to the file: an extension page may not load file:// URLs
// directly, so they are read with XHR and shown as blob: URLs.
async function resolveImages() {
  if (!source?.url) return;
  const jobs = [...doc.querySelectorAll('img[data-src]')].map(async (img) => {
    const raw = img.dataset.src;
    let url;
    try {
      url = resolveUrl(raw);
    } catch {
      return;
    }
    if (url.protocol !== 'file:') return;
    try {
      if (!imageCache.has(url.href)) {
        const blob = await readFileUrl(url.href);
        imageCache.set(url.href, URL.createObjectURL(blob));
        imageSigs.set(url.href, await blobSignature(blob));
      }
      img.src = imageCache.get(url.href);
      await img.decode().catch(() => {});
    } catch {
      img.alt = img.alt || raw;
    }
  });
  await Promise.all(jobs);
}

// Waits until every image is in or has failed, for `limit` ms at most. One
// that loads only when it comes into view is not waited for.
function imagesLoaded(limit) {
  const jobs = [...doc.querySelectorAll('img:not([loading="lazy"])')].map(
    (img) => img.complete || new Promise((r) => ['load', 'error'].forEach((type) => img.addEventListener(type, r, { once: true })))
  );
  return Promise.race([Promise.all(jobs), sleep(limit)]);
}

// ---------- formulas and diagrams ----------

// Formulas are hidden from the Markdown renderer and drawn in the finished page
// (math.js). Each splits the text run it stands in, so what follows it gets its
// own "t" comment (parseMapped in src/render.ts); a formula in a line gets an
// "a" comment, to be marked whole.
function splitRuns() {
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
  const runs = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const note = node.previousSibling;
    if (note?.nodeType === Node.COMMENT_NODE && note.data.startsWith('t:') && node.data.search(HIDDEN) >= 0) runs.push([node, note]);
  }
  for (const [node, note] of runs) {
    const { data } = node;
    const spots = spotsOf(data, markdownOf(node).text, note.data.slice(2).split(',').map(Number));
    const parts = [];
    const add = (kind, places, piece) => piece && parts.push(document.createComment(`${kind}:${places.map((i) => spots[i].at)}`), piece);
    const addText = (from, to) => {
      const piece = data.slice(from, to);
      add('t', [from, ...[...piece.matchAll(/\n/g)].map(({ index }) => from + index + 1)], piece);
    };
    let end = 0;
    for (const { 0: covered, index } of data.matchAll(HIDDEN)) {
      addText(end, index);
      end = index + covered.length;
      if (covered.includes('\n')) addText(index, end);
      else add('a', [index, end], covered);
    }
    addText(end, data.length);
    note.remove();
    node.replaceWith(...parts);
  }
}

// Resolves once the formulas have their fonts and are fitted with them.
async function mathReady() {
  if (!doc.querySelector('.hv-math')) return;
  await mathFonts();
  fitWidths();
}

// A diagram is drawn in the shadow tree of its block, out of reach of the page's
// styles (and the page out of its own), while the source stays in the document.
const DIAGRAMS = '.jp-MarkdownCell .v-diagram';
const DIAGRAM_CSS = `
  :host { display: block; margin: 1em 0; contain: content; }
  div { all: initial; display: block; }
  svg { display: block; max-width: 100%; height: auto; max-height: var(--v-diagram-h); margin: auto; }`;
const drawn = new Map(); // source -> { light, dark }: SVG, '' if it cannot be drawn, or a promise of them

function fillDiagram(host, html) {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  shadow.innerHTML = html;
  shadow.querySelectorAll('a').forEach((a) => a.setAttribute('target', '_blank'));
}

// Shows the diagrams drawn already in the tone of the colour theme. One that
// cannot be drawn shows its source (the slot).
function showDiagrams(within = doc) {
  for (const host of within.querySelectorAll(DIAGRAMS)) {
    const svg = drawn.get(host.textContent)?.[root.dataset.viewerBase];
    if (typeof svg === 'string') fillDiagram(host, svg ? `<style>${DIAGRAM_CSS}</style><div>${svg}</div>` : '<slot></slot>');
  }
}

async function drawDiagrams() {
  showDiagrams();
  if (await prepareDiagrams(root.dataset.viewerBase)) {
    showDiagrams();
    refreshMinimap();
  }
  void prepareDiagrams('light'); // for paper: printing does not wait
}

// Draws the diagrams not drawn yet in a tone; whether there were any.
async function prepareDiagrams(tone) {
  const texts = new Set([...doc.querySelectorAll(DIAGRAMS)].map((host) => host.textContent));
  for (const text of drawn.keys()) if (!texts.has(text)) drawn.delete(text);
  let added = false;
  for (const text of texts) {
    if (!drawn.has(text)) drawn.set(text, {});
    const tones = drawn.get(text);
    if (typeof tones[tone] === 'string') continue;
    added = true;
    tones[tone] ??= import('./vendor/diagram.js').then(({ drawDiagram }) => drawDiagram(text, tone));
    tones[tone] = await tones[tone];
  }
  return added;
}

// Formulas are copied as they were written, and so are the diagrams, whose
// source is not on screen for Chrome to copy.
doc.addEventListener('copy', (event) => {
  copyMath(event);
  const selection = getSelection();
  if (event.defaultPrevented || !selection.rangeCount) return;
  const content = document.createElement('div');
  content.append(selection.getRangeAt(0).cloneContents());
  if (!content.querySelector('.v-diagram')) return;
  event.clipboardData.setData('text/plain', content.textContent);
  event.clipboardData.setData('text/html', content.innerHTML);
  event.preventDefault();
});

// ---------- live reload ----------

// Every pollSeconds the open file is read again (file:// URL by XHR, a
// dropped or picked file through its handle) and, when watchImages is on, the
// image files it links. A change re-renders in place.
let poll = 0;
let checking = false;

function watching() {
  if (!settings.liveReload || !source) return false;
  return Boolean((source.url && !isRemote(source.url)) || (source.handle && !source.detached && settings.watchDropped));
}

function updateLiveBadge() {
  $('v-live').hidden = !watching();
  $('v-reconnect').hidden = !source?.detached;
}

function startPolling() {
  stopPolling();
  updateLiveBadge();
  if (!watching()) return;
  poll = setInterval(() => void checkOnce(), Math.max(0.5, settings.pollSeconds) * 1000);
}
function stopPolling() {
  clearInterval(poll);
}

// Text that looks like a file emptied or cut while a program saves it. It is
// drawn only when the next check finds it unchanged.
let unfinished = null;
function looksUnfinished(text) {
  if (source.kind === 'md') return !text.trim();
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
}

// now: look once even when nothing is watched, and draw whatever is there.
async function checkOnce({ now = false } = {}) {
  if (checking || !(now || watching()) || document.hidden) return;
  checking = true;
  const checked = source;
  try {
    const text = await readChanged();
    if (source !== checked) return; // another file was opened meanwhile
    if (text !== null && text !== source.text) {
      if (!now && text !== unfinished && looksUnfinished(text)) {
        unfinished = text;
        source.stamp = ''; // read it again even if it does not change
        return;
      }
      show({ ...source, text }, false);
      flashLive();
    } else if (source.url && settings.watchImages && (await refreshChangedImages())) {
      flashLive();
    }
  } catch {
    // the file may be mid-save; try again next time
  } finally {
    checking = false;
  }
}

// The file's text when it may have changed, else null.
async function readChanged() {
  if (source.url) return readText(await readFileUrl(source.url));
  const file = await source.handle.getFile();
  const stamp = `${file.lastModified}:${file.size}`;
  if (stamp === source.stamp) return null;
  source.stamp = stamp;
  return readText(file);
}

// Reads the linked images again; a changed or new one gets a new blob URL in
// the document and the minimap. Returns whether any changed.
async function refreshChangedImages() {
  const urls = new Set();
  for (const img of doc.querySelectorAll('img[data-src]')) {
    try {
      const url = resolveUrl(img.dataset.src);
      if (url.protocol === 'file:') urls.add(url.href);
    } catch {
      // not a URL
    }
  }
  let changed = false;
  let added = false; // made after the document was opened
  for (const href of urls) {
    const blob = await readFileUrl(href).catch(() => null);
    if (!blob) continue;
    const sig = await blobSignature(blob, imageSigs.get(href));
    if (sig === imageSigs.get(href)) continue;
    const old = imageCache.get(href);
    const next = URL.createObjectURL(blob);
    imageCache.set(href, next);
    imageSigs.set(href, sig);
    changed = true;
    if (!old) {
      added = true;
      continue;
    }
    document.querySelectorAll(`img[src="${old}"]`).forEach((img) => (img.src = next));
    URL.revokeObjectURL(old);
  }
  if (added) {
    await resolveImages();
    refreshMinimap();
  }
  return changed;
}

// Size plus a SHA-1 of the bytes. The hash is skipped when the size alone
// already differs from the previous signature.
async function blobSignature(blob, previous = '') {
  if (previous && !previous.startsWith(`${blob.size}:`)) return `${blob.size}:`;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', await blob.arrayBuffer()));
  return `${blob.size}:${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function flashLive() {
  const live = $('v-live');
  live.classList.remove('is-flash');
  void live.offsetWidth;
  live.classList.add('is-flash');
}

// A tab in the background is not checked; look at once when it comes back.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void checkOnce();
});

function savedScroll(id) {
  try {
    return Number(sessionStorage.getItem(`scroll:${id}`)) || 0;
  } catch {
    return 0;
  }
}

// ---------- outline (left) ----------

const CHEVRON = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
let parents = []; // index of each heading's parent heading, -1 at the top
const folded = new Set(); // headings whose children are hidden

// foldedIds: the headings to show folded, by id.
function buildToc(foldedIds = []) {
  toc.textContent = '';
  current = -1;
  const levels = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].slice(0, settings.tocDepth).join(', ');
  headings = source ? [...doc.querySelectorAll(levels)].filter((h) => h.textContent.trim()) : [];
  folded.clear();
  headings.forEach((h, i) => foldedIds.includes(h.id) && folded.add(i));
  const minLevel = headings.reduce((m, h) => Math.min(m, Number(h.tagName[1])), 6);
  const stack = [];
  parents = headings.map((h) => {
    const level = Number(h.tagName[1]);
    while (stack.length && Number(headings[stack[stack.length - 1]].tagName[1]) >= level) stack.pop();
    const parent = stack.length ? stack[stack.length - 1] : -1;
    stack.push(headings.indexOf(h));
    return parent;
  });
  links = headings.map((h, i) => {
    const level = Number(h.tagName[1]);
    const a = document.createElement('a');
    a.className = 'v-node';
    a.title = textOf(h).trim();
    a.dataset.level = String(level - minLevel + 1);
    a.dataset.depth = String(level - minLevel);
    a.style.setProperty('--depth', a.dataset.depth);
    const hasChildren = parents.includes(i);
    const twist = document.createElement(hasChildren ? 'button' : 'span');
    twist.className = 'v-twist';
    if (hasChildren) {
      twist.innerHTML = CHEVRON;
      twist.title = '접기/펴기';
      twist.setAttribute('aria-expanded', String(!folded.has(i)));
      twist.addEventListener('click', (event) => {
        event.stopPropagation();
        if (folded.has(i)) folded.delete(i);
        else folded.add(i);
        twist.setAttribute('aria-expanded', String(!folded.has(i)));
        applyFilter();
      });
    }
    const label = document.createElement('span');
    label.className = 'v-label';
    label.textContent = a.title;
    a.append(twist, label);
    a.addEventListener('click', () => scrollToElement(h));
    toc.appendChild(a);
    return a;
  });
  $('v-toc-count').textContent = String(headings.length);
  if (links.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'v-toc-empty';
    empty.textContent = source ? '제목이 없습니다' : '문서를 열면 목차가 보입니다';
    toc.appendChild(empty);
  }
  applyFilter();
}

function isFolded(i) {
  for (let p = parents[i]; p >= 0; p = parents[p]) if (folded.has(p)) return true;
  return false;
}

// A search shows the matching headings flat; otherwise folded branches hide.
function applyFilter() {
  const query = filter.value.trim().toLowerCase();
  toc.classList.toggle('is-searching', Boolean(query));
  links.forEach((a, i) => {
    const label = a.querySelector('.v-label');
    const text = a.title;
    const at = query ? text.toLowerCase().indexOf(query) : -1;
    a.hidden = query ? at < 0 : isFolded(i);
    if (at >= 0) {
      label.innerHTML = `${escapeHtml(text.slice(0, at))}<mark>${escapeHtml(text.slice(at, at + query.length))}</mark>${escapeHtml(text.slice(at + query.length))}`;
    } else {
      label.textContent = text;
    }
  });
  current = -1;
  markCurrent();
}
filter.addEventListener('input', applyFilter);
filter.addEventListener('keydown', (event) => {
  if (event.isComposing) return; // the key ends a Hangul syllable
  if (event.key === 'Escape') {
    filter.value = '';
    applyFilter();
  } else if (event.key === 'Enter') {
    const first = links.find((a) => !a.hidden);
    first?.click();
  }
});

function scrollToElement(el) {
  const top = el.getBoundingClientRect().top - viewer.getBoundingClientRect().top + viewer.scrollTop;
  viewer.scrollTo({ top: Math.max(0, top - 16), behavior: 'instant' });
  if (el === doc) return;
  el.classList.remove('v-flash-target');
  void el.offsetWidth;
  el.classList.add('v-flash-target');
}

// The current heading is the last one whose top has passed the top quarter of
// the viewer; at the very bottom it is the last visible heading. Its parent
// headings are marked as the trail.
function markCurrent() {
  if (headings.length === 0) return;
  const viewTop = viewer.getBoundingClientRect().top;
  const line = viewTop + Math.min(140, viewer.clientHeight / 4);
  let index = 0;
  headings.forEach((h, i) => {
    if (h.getBoundingClientRect().top <= line) index = i;
  });
  if (viewer.scrollTop + viewer.clientHeight >= viewer.scrollHeight - 2) {
    for (let i = headings.length - 1; i > index; i--) {
      if (headings[i].getBoundingClientRect().top < viewTop + viewer.clientHeight) {
        index = i;
        break;
      }
    }
  }
  if (index === current) return;
  current = index;
  links.forEach((a) => a.classList.remove('is-current', 'is-trail'));
  // Inside a folded branch, the visible ancestor stands in for the heading.
  let shown = index;
  while (links[shown].hidden && parents[shown] >= 0 && !filter.value.trim()) shown = parents[shown];
  links[shown].classList.add('is-current');
  for (let p = parents[shown]; p >= 0; p = parents[p]) links[p].classList.add('is-trail');
  keepInView(links[shown]);
}

// Scrolls the outline only as far as needed to keep the current row inside
// the middle half of the panel, so it follows the page instead of jumping.
function keepInView(a) {
  if (a.hidden) return;
  const box = toc.getBoundingClientRect();
  const row = a.getBoundingClientRect();
  const band = toc.clientHeight / 4;
  let delta = 0;
  if (row.top < box.top + band) delta = row.top - (box.top + band);
  else if (row.bottom > box.bottom - band) delta = row.bottom - (box.bottom - band);
  if (delta) toc.scrollBy({ top: delta, behavior: Math.abs(delta) > toc.clientHeight / 2 ? 'auto' : 'smooth' });
}

// ---------- minimap (right) ----------

let mmScale = 0;
let mmOffset = 0;

// A scaled copy of the document. Rebuilt after each render and layout change.
function refreshMinimap() {
  if (!source || !settings.rightOpen || settings.rightTab !== 'minimap') {
    mmContent.textContent = '';
    mmView.hidden = true;
    mmScale = 0;
    return;
  }
  const width = doc.offsetWidth;
  if (!width) return;
  mmContent.innerHTML = `<article class="np-document">${doc.innerHTML}</article>`;
  mmContent.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  showDiagrams(mmContent);
  mmContent.style.width = `${width}px`;
  mmScale = minimap.clientWidth / width;
  mmContent.style.transform = `scale(${mmScale})`;
  mmView.hidden = false;
  syncMinimap();
}

function docBox() {
  const top = doc.getBoundingClientRect().top - viewer.getBoundingClientRect().top + viewer.scrollTop;
  return { top, height: doc.offsetHeight };
}

function syncMinimap() {
  if (!mmScale || mmView.hidden) return;
  const { top, height } = docBox();
  const mapH = height * mmScale;
  const room = minimap.clientHeight;
  const range = viewer.scrollHeight - viewer.clientHeight;
  const progress = range > 0 ? viewer.scrollTop / range : 0;
  mmOffset = mapH > room ? progress * (mapH - room) : 0;
  mmContent.style.top = `${-mmOffset}px`;
  mmView.style.top = `${(viewer.scrollTop - top) * mmScale - mmOffset}px`;
  mmView.style.height = `${viewer.clientHeight * mmScale}px`;
}

function minimapToScroll(y) {
  const { top } = docBox();
  return (y + mmOffset) / mmScale + top - viewer.clientHeight / 2;
}

minimap.addEventListener('pointerdown', (event) => {
  if (!mmScale) return;
  event.preventDefault();
  const rect = minimap.getBoundingClientRect();
  const onView = event.target === mmView;
  if (!onView) viewer.scrollTop = minimapToScroll(event.clientY - rect.top);
  const startY = event.clientY;
  const startScroll = viewer.scrollTop;
  const { height } = docBox();
  const mapH = height * mmScale;
  const room = minimap.clientHeight;
  const range = viewer.scrollHeight - viewer.clientHeight;
  // Dragging the frame moves the document as if the whole map fit the panel.
  const perPx = mapH > room ? range / Math.max(1, room - viewer.clientHeight * mmScale) : 1 / mmScale;
  minimap.classList.add('is-dragging');
  minimap.setPointerCapture(event.pointerId);
  const move = (e) => {
    viewer.scrollTop = startScroll + (e.clientY - startY) * perPx;
  };
  const up = () => {
    minimap.classList.remove('is-dragging');
    minimap.removeEventListener('pointermove', move);
    minimap.removeEventListener('pointerup', up);
    minimap.removeEventListener('pointercancel', up);
  };
  minimap.addEventListener('pointermove', move);
  minimap.addEventListener('pointerup', up);
  minimap.addEventListener('pointercancel', up);
});
minimap.addEventListener('wheel', (event) => {
  viewer.scrollTop += event.deltaY;
}, { passive: true });

// ---------- bookmarks (right) ----------

// Every highlighter mark in the document, in reading order. One drag across
// bold or linked text leaves several <mark> tags side by side; marks of one
// colour with nothing but spaces between them, in one block, are one bookmark.
function buildBookmarks() {
  bookmarks.textContent = '';
  const items = []; // { first, last, block, color, text }
  for (const mark of source ? doc.querySelectorAll('mark') : []) {
    const text = textOf(mark);
    if (!text.trim()) continue;
    const block = mark.closest(BLOCKS);
    const color = getComputedStyle(mark).backgroundColor;
    const prev = items[items.length - 1];
    if (prev && prev.block === block && prev.color === color) {
      const gap = document.createRange();
      gap.setStartAfter(prev.last);
      gap.setEndBefore(mark);
      if (!gap.toString().trim()) {
        prev.text += gap.toString() + text;
        prev.last = mark;
        continue;
      }
    }
    items.push({ first: mark, last: mark, block, color, text });
  }
  $('v-bm-count').textContent = String(items.length);
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'v-toc-empty';
    empty.textContent = source ? '형광펜으로 강조한 곳이 없습니다. 본문 글자를 끌어 형광펜을 고르면 여기에 모입니다' : '문서를 열면 북마크가 보입니다';
    bookmarks.appendChild(empty);
    return;
  }
  for (const item of items) {
    const a = document.createElement('a');
    a.className = 'v-bm';
    a.style.setProperty('--bm-color', item.color);
    const label = document.createElement('span');
    label.className = 'v-bm-text';
    label.textContent = item.text.replace(/\s+/g, ' ').trim();
    a.title = label.textContent;
    a.appendChild(label);
    // The section the mark sits in, for context.
    const heading = headings.findLast((h) => h.compareDocumentPosition(item.first) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (heading && !heading.contains(item.first)) {
      const where = document.createElement('span');
      where.className = 'v-bm-where';
      where.textContent = textOf(heading).trim();
      a.appendChild(where);
    }
    a.addEventListener('click', () => scrollToMark(item.first));
    bookmarks.appendChild(a);
  }
}

// Puts the mark a third of the way down the viewer and rings it for a moment.
function scrollToMark(mark) {
  const top = mark.getBoundingClientRect().top - viewer.getBoundingClientRect().top + viewer.scrollTop;
  viewer.scrollTo({ top: Math.max(0, top - viewer.clientHeight / 3), behavior: 'instant' });
  mark.classList.remove('v-flash-mark');
  void mark.offsetWidth;
  mark.classList.add('v-flash-mark');
}

// ---------- scrolling ----------

let ticking = false;
function onScroll() {
  const range = viewer.scrollHeight - viewer.clientHeight;
  $('v-progress').firstElementChild.style.width = `${range > 0 ? (viewer.scrollTop / range) * 100 : 0}%`;
  markCurrent();
  syncMinimap();
  const id = source?.url ?? source?.key;
  if (id) {
    try {
      sessionStorage.setItem(`scroll:${id}`, String(Math.round(viewer.scrollTop)));
    } catch {
      // storage may be unavailable
    }
  }
}
viewer.addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    onScroll();
  });
});
let resizeTimer = 0;
const resized = new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    fitWidths();
    refreshMinimap();
    if (picked) openMarker(); // follows its text
  }, 120);
});
resized.observe(viewer);
resized.observe(doc); // a <details> opened, images in, another font size

// ---------- PDF ----------

$('v-pdf').addEventListener('click', () => void exportPdf());
$('v-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('v-pdf-lock').addEventListener('click', () => void exportWithPassword());

// Asks for the password (remembered one filled in), then converts.
const pwDialog = $('v-pw');
async function exportWithPassword() {
  if (!source) return;
  const { pdfPassword } = await chrome.storage.local.get({ pdfPassword: '' });
  const input = $('v-pw-input');
  input.value = pdfPassword;
  input.type = 'password';
  $('v-pw-remember').checked = Boolean(pdfPassword);
  $('v-pw-desc').textContent = `이 비밀번호를 알아야 PDF를 열 수 있습니다. ${permissionText()}`;
  const password = await new Promise((resolve) => {
    const done = (value) => {
      pwDialog.removeEventListener('close', onClose);
      resolve(value);
    };
    const onClose = () => done(pwDialog.returnValue === 'ok' ? input.value : null);
    pwDialog.addEventListener('close', onClose);
    pwDialog.returnValue = '';
    pwDialog.showModal();
    input.select();
  });
  if (!password) return;
  await chrome.storage.local.set({ pdfPassword: $('v-pw-remember').checked ? password : '' });
  await exportPdf(password);
}
function permissionText() {
  const names = { 'annot-forms': '메모·양식 입력', print: '인쇄', copy: '복사', modify: '편집' };
  const allowed = Object.keys(names).filter((k) => settings.pdfPermissions.includes(k));
  const blocked = Object.keys(names).filter((k) => !allowed.includes(k));
  if (blocked.length === 0) return '열고 나면 모든 작업을 허용합니다';
  const list = blocked.map((k) => names[k]).join('·');
  const particle = (list.charCodeAt(list.length - 1) - 0xac00) % 28 ? '은' : '는'; // by its final consonant
  const limits = `${list}${particle} 막고${allowed.length ? ` ${allowed.map((k) => names[k]).join('·')}만 허용합니다` : ' 아무 작업도 허용하지 않습니다'}`;
  return settings.ownerPassword ? limits : `${limits}. 환경 설정에서 소유자 비밀번호를 따로 정하지 않으면 이 비밀번호로 제한을 풀 수도 있습니다`;
}
$('v-pw-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!$('v-pw-input').value) return;
  pwDialog.close('ok');
});
$('v-pw-cancel').addEventListener('click', () => pwDialog.close(''));
$('v-pw-show').addEventListener('click', () => {
  const input = $('v-pw-input');
  input.type = input.type === 'password' ? 'text' : 'password';
  input.focus();
});

// The PDF is paper: NotePDF's light look (unless pdfLook is 'screen') one
// level under the base font size, whatever the screen shows, laid out as wide
// as the page's text so the tables fit it. Returns a function that puts the
// screen settings and the reading position back.
function paperMode() {
  const theme = settings.theme;
  const scale = settings.fontScale;
  const top = viewer.scrollTop;
  const page = pageSetup();
  if (settings.pdfLook !== 'screen') applyTheme('light');
  root.style.setProperty('--v-page-w', `${(page.width - 2 * page.margin) * 96}px`);
  root.style.setProperty('--v-page-h', `${(page.height - 2 * page.margin) * 96}px`);
  document.body.classList.add('v-on-paper');
  applyFont(1, PDF_SHRINK);
  return () => {
    document.body.classList.remove('v-on-paper');
    applyTheme(theme);
    applyFont(scale);
    viewer.scrollTop = top;
  };
}
let restorePrint = null;
window.addEventListener('beforeprint', () => {
  restorePrint ??= paperMode();
});
window.addEventListener('afterprint', () => {
  restorePrint?.();
  restorePrint = null;
});

async function exportPdf(password = '') {
  if (!source) return;
  const title = source.name.replace(/\.(ipynb|md|markdown)$/i, '');
  $('v-busy').hidden = false;
  const restore = paperMode();
  try {
    await codeThemeLoaded();
    // Two frames for the new look; a tab in the background gets none.
    await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), sleep(300)]);
    await Promise.all([resolveImages(), mathReady(), drawDiagrams()]);
    doc.querySelectorAll('img').forEach((img) => (img.loading = 'eager'));
    await imagesLoaded(10_000);
    const page = pageSetup();
    const vars = { file: escapeHtml(title), date: localDate(), page: '<span class="pageNumber"></span>', total: '<span class="totalPages"></span>' };
    const band = (text, align, fontPx) =>
      `<div style="box-sizing:border-box;width:100%;padding:0 ${page.margin}in;${RUNNING}font-size:${fontPx}px;text-align:${align};">${text}</div>`;
    // Like NotePDF, no running text when the margin cannot hold it.
    const room = settings.pdfPageMargin >= settings.headerFooterFontSize * 2;
    const header = band(room ? fill(escapeHtml(settings.headerText), vars) : '', settings.headerAlign, settings.headerFooterFontSize);
    const footer = band(room ? fill(escapeHtml(settings.footerText), vars) : '', settings.footerAlign, settings.headerFooterFontSize);
    let bytes = await printPdf({
      paperWidth: page.width,
      paperHeight: page.height,
      marginTop: page.margin,
      marginBottom: page.margin,
      marginLeft: page.margin,
      marginRight: page.margin,
      headerTemplate: header,
      footerTemplate: footer,
    });
    if (password) {
      const { encryptPdf } = await import('./vendor/encrypt.js');
      bytes = await encryptPdf(bytes, password, {
        ownerPassword: settings.ownerPassword || password,
        permissions: settings.pdfPermissions,
      });
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const base = fill(settings.outputFileName || '{name}', { name: title, date: localDate() }).trim() || title;
    const id = await chrome.downloads.download({ url, filename: `${safeName(base)}.pdf`, conflictAction: 'uniquify', saveAs: settings.saveAs });
    const item = await downloaded(id);
    URL.revokeObjectURL(url);
    if (item.state === 'interrupted') throw new Error(item.error);
    // The name differs from the asked one when that file exists ("travel (1).pdf").
    const [file, folder] = item.filename.split(/[\\/]/).reverse();
    toast(`${file} 을(를) ${folder} 폴더에 저장했습니다${password ? ' (비밀번호 걸림)' : ''}`);
  } catch (error) {
    const message = String(error?.message ?? error);
    if (/already attached|Another debugger/i.test(message)) {
      toast('개발자 도구가 열려 있으면 PDF를 바로 만들 수 없습니다. 개발자 도구를 닫고 다시 시도해 주세요', true);
    } else if (/cancel/i.test(message)) {
      toast('PDF 저장을 취소했습니다');
    } else if (/NO_SPACE/.test(message)) {
      toast('디스크에 남은 공간이 없어 PDF를 저장하지 못했습니다', true);
    } else {
      toast(`PDF를 만들지 못했습니다: ${message}`, true);
    }
  } finally {
    restore();
    $('v-busy').hidden = true;
  }
}

// The tab as PDF bytes, printed by background.js and sent in parts.
function printPdf(options) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const port = chrome.runtime.connect({ name: 'print' });
    port.onDisconnect.addListener(() => reject(new Error('변환이 도중에 끊겼습니다')));
    port.onMessage.addListener(({ chunk, error }) => {
      if (chunk) {
        chunks.push(Uint8Array.from(atob(chunk), (c) => c.charCodeAt(0)));
        return;
      }
      port.disconnect();
      if (error) reject(new Error(error));
      else resolve(new Blob(chunks).arrayBuffer().then((buffer) => new Uint8Array(buffer)));
    });
    port.postMessage({ options });
  });
}

// The download's entry once it has ended, which may take an answer from the
// user (where to save it).
async function downloaded(id) {
  for (;;) {
    const [item] = await chrome.downloads.search({ id });
    if (item.state !== 'in_progress') return item;
    await sleep(50);
  }
}

// Chrome refuses a file name that starts with "." or "~", holds invisible
// characters or is a device name of Windows.
function safeName(name) {
  const safe = name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .replace(/[\\/:*?"<>|]|^[.~]+|[.~]+$/g, '_');
  return /^(?:con|prn|aux|nul|clock\$|com\d|lpt\d)(?:\.|$)/i.test(safe) ? `_${safe}` : safe || '_';
}

// Paper size in inches from the options (NotePDF's table, in mm).
function pageSetup() {
  const [short, long] = PAPER_SIZES[settings.pdfPageSize] ?? PAPER_SIZES.A4;
  const [w, h] = settings.pdfPageOrientation === 'landscape' ? [long, short] : [short, long];
  return { width: w / 25.4, height: h / 25.4, margin: settings.pdfPageMargin / 96 };
}

function fill(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? vars[key] : whole));
}

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The code theme sheet swapped back to the PDF's must be in before printing.
function codeThemeLoaded() {
  const link = $('v-code-theme');
  if (!link.dataset.loading) return Promise.resolve();
  return new Promise((resolve) => link.addEventListener('load', resolve, { once: true }));
}

// ---------- drop and file picker ----------

$('v-file').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  if (file) void openLocalFile(file);
});
// The picker that hands out a file handle is used instead of the plain file
// input, so the file can be read again when it changes.
$('v-file').closest('label').addEventListener('click', async (event) => {
  if (!window.showOpenFilePicker) return;
  event.preventDefault();
  try {
    const [handle] = await window.showOpenFilePicker({
      types: [{ description: 'Notebook · Markdown', accept: { 'text/plain': ['.ipynb', '.md', '.markdown'] } }],
    });
    void openLocalFile(await handle.getFile(), handle);
  } catch {
    // cancelled
  }
});
let dragDepth = 0;
window.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth++;
  $('v-drop').classList.add('is-over');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) $('v-drop').classList.remove('is-over');
});
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  $('v-drop').classList.remove('is-over');
  const files = [...(event.dataTransfer?.files ?? [])];
  const index = files.findIndex((f) => /\.(ipynb|md|markdown)$/i.test(f.name));
  if (index < 0) {
    toast('.ipynb 또는 .md 파일만 열 수 있습니다', true);
    return;
  }
  // The handle must be asked for while the drop event is still running.
  const item = [...event.dataTransfer.items].filter((i) => i.kind === 'file')[index];
  const pending = item?.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : null;
  void (async () => openLocalFile(files[index], (await pending) ?? null))();
});

// ---------- text marks ----------

// Bold, italic, underline and highlighter for dragged text. A mark is written
// into the file itself, as a <b> / <i> / <u> / <mark> tag around the text, so
// it shows in any Markdown viewer and the browser keeps nothing about it. The
// renderer's source map (parseMapped in src/render.ts) says where each piece
// of text sits in the Markdown. Code cells and outputs have no Markdown source
// and cannot be marked.
const marker = $('v-marker');
const MARK_TAGS = 'b[data-o], i[data-o], u[data-o], mark[data-o]';
const HL = { yellow: '', green: '#b9f0c2', blue: '#b3daff', pink: '#ffc2dc' };
const BLOCKS = 'p, li, td, th, dd, dt, h1, h2, h3, h4, h5, h6, summary';
let notebook = null; // the parsed .ipynb on screen
let picked = null; // the selection the toolbar acts on: { range, units, covered }
let saving = false;

// The Markdown a node was rendered from: the file (cell -1), or its notebook cell.
function markdownOf(node) {
  const cell = source.kind === 'md' ? -1 : Number(node.parentElement.closest('[data-cell]')?.dataset.cell ?? -1);
  return { cell, text: cellText(cell) };
}
function cellText(cell) {
  if (source.kind === 'md') return source.text;
  const text = notebook?.cells[cell]?.source ?? '';
  return Array.isArray(text) ? text.join('') : text;
}

// Where each character of a line on screen, and its end, stands in the
// Markdown from `at` on, and whether the two are the same there. The screen
// shows "&amp;" as "&" and a table's "\|" as "|".
const entity = document.createElement('textarea');
function sourceSpots(line, text, at) {
  const spots = [];
  while (spots.length < line.length) {
    const written = /^(?:\\\||&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/i.exec(text.slice(at, at + 40))?.[0];
    let shown = text[at];
    if (written) {
      entity.innerHTML = written;
      shown = written === '\\|' ? '|' : entity.value;
    }
    const same = line.startsWith(shown, spots.length);
    const length = same ? shown.length : 1;
    for (let i = 0; i < length; i++) spots.push({ at, same });
    at += same && written ? written.length : 1;
  }
  return [...spots, { at, same: true }];
}

// The same for a whole text run, whose lines start at `starts`. A line's end
// stands for its line break, so the places are the run's own.
function spotsOf(data, text, starts) {
  return data.split('\n').flatMap((line, i) => sourceSpots(line, text, starts[i]));
}

// The selected text as units that can be wrapped in the source: a text run
// (the part selected, without the spaces around it), or a whole code span,
// escaped character or formula. `a` and `b` are the unit's offsets in its Markdown.
function pick(range) {
  const root = range.commonAncestorContainer;
  const nodes = [];
  if (root.nodeType === Node.TEXT_NODE) {
    nodes.push(root);
  } else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (range.intersectsNode(walker.currentNode)) nodes.push(walker.currentNode);
  }
  const units = [];
  const covered = new Map(); // text node -> whether all of it is selected
  const add = (node, top, cell, a, b) => units.push({ node, cell, a, b, parent: top.parentElement, block: top.parentElement.closest(BLOCKS) });
  for (const node of nodes) {
    const math = node.parentElement.closest('.hv-math');
    if (math) {
      const place = /^a:(\d+),(\d+)$/.exec(math.previousSibling?.data);
      if (!place || covered.has(node)) continue;
      const walker = document.createTreeWalker(math, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) covered.set(walker.currentNode, true);
      add(math, math, markdownOf(math).cell, Number(place[1]), Number(place[2]));
      continue;
    }
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (from >= to) continue;
    covered.set(node, from === 0 && to === node.length);
    const note = node.previousSibling;
    if (note?.nodeType !== Node.COMMENT_NODE || !/^[ta]:/.test(note.data)) continue;
    const at = note.data.slice(2).split(',').map(Number);
    const { cell, text } = markdownOf(node);
    if (note.data[0] === 'a') {
      add(node, node.parentElement.tagName === 'CODE' ? node.parentElement : node, cell, at[0], at[1]);
      continue;
    }
    const part = node.data.slice(from, to);
    const start = from + part.length - part.trimStart().length;
    const end = to - (part.length - part.trimEnd().length);
    if (start >= end) continue;
    const spots = spotsOf(node.data, text, at);
    if (spots.slice(start, end).every((spot) => spot.same)) add(node, node, cell, spots[start].at, spots[end].at);
  }
  return { range, units, covered };
}

// The stretches to wrap, each within one element so the tags nest properly:
// from a unit to the last one in the same block that shares its parent.
// "a **b** c" becomes one piece; "a **b" becomes two.
function pieces(units) {
  const out = [];
  for (let i = 0; i < units.length; ) {
    let last = i;
    for (let k = i; k < units.length && units[k].block === units[i].block; k++) if (units[k].parent === units[i].parent) last = k;
    out.push({ cell: units[i].cell, a: units[i].a, b: units[last].b, parent: units[i].parent });
    i = last + 1;
  }
  return out;
}

// The source range of an element with everything that writes it: emphasis or a
// link, or a mark. Null for any other element.
function rangeOf(el) {
  const note = (child, key) => (child?.nodeType === Node.COMMENT_NODE && child.data.startsWith(key) ? child.data.slice(2).split(',').map(Number) : null);
  if (!el.matches(MARK_TAGS)) return note(el.firstChild, 'w:');
  const close = note(el.lastChild, 'x:');
  return close && [Number(el.dataset.o.split(',')[0]), close[1]];
}

// Whether an element has text and all of it is selected.
function isCovered(el, covered) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let any = false;
  while (walker.nextNode()) {
    if (!covered.get(walker.currentNode)) return false;
    any = true;
  }
  return any;
}

// Pieces that fill emphasis or a link go around it: "**<mark>중요</mark>**한"
// would no longer be bold (a closing ** between a sign and a letter does not
// count), and a tag inside "<https://...>" or "[이름]" breaks the link.
function widened(list, covered) {
  const out = [];
  for (const { cell, a, b, parent } of list) {
    let piece = { cell, a, b };
    for (let el = parent; doc.contains(el) && isCovered(el, covered); el = el.parentElement) {
      const range = rangeOf(el);
      if (!range) break;
      piece = { cell, a: range[0], b: range[1] };
    }
    if (!out.some((other) => other.cell === cell && other.a <= piece.a && piece.b <= other.b)) out.push(piece);
  }
  return out;
}

// Edits that write the emphasis around the units as tags ("**" as <strong>),
// which count wherever they stand. Emphasis inside one of the pieces may stay.
function emphasisAsTags(units, pieces) {
  const edits = [];
  const seen = new Set();
  for (const { node, cell } of units) {
    for (let el = node.parentElement; el && el !== doc; el = el.parentElement) {
      const range = ['STRONG', 'EM', 'DEL'].includes(el.tagName) && rangeOf(el);
      if (!range || seen.has(el)) continue;
      seen.add(el);
      const [start, end] = range;
      if (pieces.some((piece) => piece.cell === cell && piece.a <= start && end <= piece.b)) continue;
      const sign = /^(?:\*\*|__|~+)/.exec(cellText(cell).slice(start, end))?.[0];
      const cut = el.tagName === 'EM' ? 1 : sign.length;
      const name = el.tagName.toLowerCase();
      edits.push({ cell, at: start, cut }, { cell, at: start, add: `<${name}>` }, { cell, at: end - cut, cut }, { cell, at: end - cut, add: `</${name}>` });
    }
  }
  return edits;
}

// Whether the document still reads the same with the edits: the same text and
// structure once the marks are taken out. Taking a mark off may also mend
// emphasis that the mark had broken, so signs may go from the text.
function keepsShape(edits, erasing) {
  const draw = (text) => {
    const math = new MathText();
    const options = { sourceMap: true, hide: (part) => math.hide(part) };
    const template = document.createElement('template');
    template.innerHTML =
      source.kind === 'md' ? renderMarkdown(text, options) : renderNotebook({ cells: [{ cell_type: 'markdown', source: text }] }, options);
    template.content.querySelectorAll('b, i, u, mark').forEach((el) => el.replaceWith(...el.childNodes));
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_COMMENT);
    const notes = [];
    while (walker.nextNode()) notes.push(walker.currentNode);
    notes.forEach((note) => note.remove());
    template.content.normalize();
    return template;
  };
  return [...new Set(edits.map((edit) => edit.cell))].every((cell) => {
    const text = cellText(cell);
    const was = draw(text);
    const now = draw(edited(text, edits.filter((edit) => edit.cell === cell)));
    return now.innerHTML === was.innerHTML || (erasing && now.content.textContent.length < was.content.textContent.length);
  });
}

function holder(node, tag) {
  const el = node.parentElement.closest(`${tag}[data-o]`);
  return el && doc.contains(el) ? el : null;
}

function colorOf(el) {
  const hex = /background(?:-color)?\s*:\s*(#[0-9a-f]+)/i.exec(el.getAttribute('style') ?? '')?.[1].toLowerCase() ?? '';
  return Object.keys(HL).find((name) => HL[name] === hex) ?? 'other';
}

// Whether all of the selection already has the mark.
function isOn(tag, color) {
  return picked.units.every((unit) => {
    const el = holder(unit.node, tag);
    return el && (tag !== 'mark' || colorOf(el) === color);
  });
}

// The file's new text for a toolbar button: the mark goes on, or comes off
// when the whole selection has it. No tag: every mark on the selection goes.
// Null when there is nothing to change, or no way to write it that keeps the
// document as it is.
function marked(tag, color) {
  const { units, covered } = picked;
  let gone;
  let ways = [[], emphasisAsTags(units, [])]; // of edits: { cell, at, cut } or { cell, at, add }
  const erasing = !tag || isOn(tag, color);
  if (!tag) {
    gone = units.flatMap((unit) => {
      const all = [];
      for (let el = unit.node.parentElement.closest(MARK_TAGS); el && doc.contains(el); el = el.parentElement.closest(MARK_TAGS)) all.push(el);
      return all;
    });
  } else if (erasing) {
    gone = units.map((unit) => holder(unit.node, tag));
  } else {
    // The same mark lying wholly inside the selection is replaced.
    gone = [...doc.querySelectorAll(`${tag}[data-o]`)].filter((el) => isCovered(el, covered));
    const open = tag === 'mark' && HL[color] ? `<mark style="background-color:${HL[color]}">` : `<${tag}>`;
    const todo = units.filter((unit) => {
      const el = holder(unit.node, tag);
      return !el || gone.includes(el) || (tag === 'mark' && colorOf(el) !== color);
    });
    const wrap = (list) => list.flatMap(({ cell, a, b }) => [{ cell, at: a, add: open }, { cell, at: b, add: `</${tag}>` }]);
    const tight = pieces(todo);
    const wide = widened(tight, covered);
    ways = [wrap(tight), wrap(wide), [...wrap(wide), ...emphasisAsTags(todo, wide)]];
  }
  const cuts = [];
  for (const el of new Set(gone)) {
    const { cell, text } = markdownOf(el);
    const [a, b] = el.dataset.o.split(',').map(Number);
    if (!new RegExp(`^<${el.tagName}[\\s>]`, 'i').test(text.slice(a, b))) continue;
    cuts.push({ cell, at: a, cut: b - a });
    const close = el.lastChild?.nodeType === Node.COMMENT_NODE && /^x:(\d+),(\d+)$/.exec(el.lastChild.data);
    if (close && new RegExp(`^</${el.tagName}\\s*>$`, 'i').test(text.slice(close[1], close[2]))) {
      cuts.push({ cell, at: Number(close[1]), cut: close[2] - close[1] });
    }
  }
  if (!cuts.length && !ways[0].length) return null;
  const edits = ways.map((way) => [...way, ...cuts]).find((way) => keepsShape(way, erasing));
  if (!edits) {
    toast('이 부분만 바꾸면 문서의 굵은 글씨나 링크가 깨져 저장하지 않았습니다. 앞뒤 글자나 링크 전체를 함께 골라 주세요', true);
    return null;
  }
  if (source.kind === 'md') return edited(source.text, edits);
  // A notebook: only the source of the cells that changed is rewritten, from
  // the last cell so the earlier ones stay where they are in the file.
  let json = source.text;
  for (const cell of [...new Set(edits.map((edit) => edit.cell))].sort((p, q) => q - p)) {
    const span = cellSourceSpan(json, cell);
    if (!span) return null;
    const literal = editedLiteral(json.slice(span[0], span[1]), edits.filter((edit) => edit.cell === cell));
    json = json.slice(0, span[0]) + literal + json.slice(span[1]);
  }
  return json;
}

// Applies the edits from the end, so the offsets before each one stay true.
// At one offset a cut goes first, then the insert made last: a piece's
// opening tag goes in before the closing tag of the piece that ends there.
function edited(text, edits) {
  const order = edits.map((edit, n) => ({ ...edit, n })).sort((p, q) => q.at - p.at || (p.cut ? 0 : 1) - (q.cut ? 0 : 1) || q.n - p.n);
  for (const { at, cut = 0, add = '' } of order) text = text.slice(0, at) + add + text.slice(at + cut);
  return text;
}

// Where cells[index].source stands in the notebook's JSON text, as [start,
// end), so only that value is replaced and the rest of the file keeps its
// exact bytes. The text has already been through JSON.parse.
function cellSourceSpan(json, index) {
  let i = 0;
  let span = null;
  const space = () => {
    while (/\s/.test(json[i])) i++;
  };
  const string = () => {
    const start = i++;
    while (json[i] !== '"') i += json[i] === '\\' ? 2 : 1;
    return JSON.parse(json.slice(start, ++i));
  };
  const skip = () => {
    if (json[i] === '"') string();
    else if (json[i] === '{') object(skip);
    else if (json[i] === '[') array(skip);
    else while (!/[,\]}\s]/.test(json[i])) i++;
  };
  // Calls each(key) / each(n) with i at the start of the value; each consumes it.
  const object = (each) => {
    i++;
    for (space(); json[i] !== '}'; space()) {
      if (json[i] === ',') {
        i++;
        space();
      }
      const key = string();
      space();
      i++; // the colon
      space();
      each(key);
    }
    i++;
  };
  const array = (each) => {
    i++;
    let n = 0;
    for (space(); json[i] !== ']'; space()) {
      if (json[i] === ',') {
        i++;
        space();
      }
      each(n++);
    }
    i++;
  };
  space();
  object((key) => {
    if (key !== 'cells') return skip();
    array((n) => {
      if (n !== index) return skip();
      object((name) => {
        const start = i;
        skip();
        if (name === 'source') span = [start, i];
      });
    });
  });
  return span;
}

// The edits made in the cell source's JSON itself (one string, or a list of
// lines), so its escapes, line breaks and spacing keep their exact bytes.
function editedLiteral(literal, edits) {
  const starts = []; // where each character of the source stands in the literal
  const ends = [];
  let inString = false;
  for (const { 0: char, index } of literal.matchAll(/\\u.{4}|\\.|[^\\]/g)) {
    if (char === '"') {
      inString = !inString;
    } else if (inString) {
      starts.push(index);
      ends.push(index + char.length);
    }
  }
  return edited(
    literal,
    edits.map(({ at, cut, add }) =>
      cut ? { at: starts[at], cut: ends[at + cut - 1] - starts[at] } : { at: starts[at] ?? ends.at(-1), add: JSON.stringify(add).slice(1, -1) }
    )
  );
}

// The file's text with its byte order mark, or null (and a message) when it is
// not UTF-8: writing it back would turn what could not be read into U+FFFD.
async function readExact(handle) {
  const bytes = await (await handle.getFile()).arrayBuffer();
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    // UTF-16 without a byte order mark can pass for UTF-8, with NULs in it.
    if (!text.includes('\0')) return text;
  } catch {
    // not UTF-8
  }
  toast('UTF-8로 읽을 수 없는 글자가 있어 원본에 저장하지 않았습니다. 파일을 UTF-8로 저장한 뒤 강조해 주세요', true);
  return null;
}

// A file opened by its file:// URL has no handle to write through, so the
// user picks it once in this tab. The handle is kept in memory only.
async function sourceHandle() {
  if (source.handle) return source.handle;
  const dialog = $('v-grant');
  $('v-grant-name').textContent = source.name;
  dialog.returnValue = '';
  dialog.showModal();
  await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
  if (dialog.returnValue !== 'ok') return null;
  let handle;
  try {
    [handle] = await window.showOpenFilePicker({
      types: [{ description: 'Notebook · Markdown', accept: { 'text/plain': ['.ipynb', '.md', '.markdown'] } }],
    });
  } catch {
    return null; // cancelled
  }
  const text = await readExact(handle);
  if (text === null) return null;
  if (plainName(handle.name) !== plainName(source.name) || text.replace(/^\ufeff/, '') !== source.text) {
    toast(`지금 보고 있는 ${source.name} 파일이 아닙니다. 같은 파일을 골라 주세요`, true);
    return null;
  }
  source.handle = handle;
  return handle;
}

// A link may spell the name with other capitals, or with Hangul composed where
// the disk has it in parts.
const plainName = (name) => name.normalize('NFC').toLowerCase();

// Writes the file's new text. False when it was not written.
async function writeSource(text) {
  // What the edits were made on: source.text may be read again while Chrome asks.
  const was = source.text;
  let out;
  try {
    const handle = await sourceHandle();
    if (!handle) return false;
    if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') {
      toast('쓰기를 허용하지 않아 원본에 저장하지 못했습니다', true);
      return false;
    }
    if (source.detached) {
      source.detached = false;
      startPolling();
    }
    const now = await readExact(handle);
    if (now === null) return false;
    const bom = now.startsWith('\ufeff') ? '\ufeff' : '';
    let same = now === bom + was;
    if (same) {
      // Chrome writes to a copy that takes the file's place on close(), so the
      // file is read once more just before that.
      out = await handle.createWritable();
      await out.write(bom + text);
      same = (await readExact(handle)) === now;
    }
    if (!same) {
      await out?.abort();
      toast('파일이 그사이 바뀌었습니다. 다시 그린 뒤에 강조해 주세요', true);
      void checkOnce({ now: true });
      return false;
    }
    await out.close();
    return true;
  } catch (error) {
    await out?.abort().catch(() => {}); // drops the unfinished copy
    // Chrome asks for write access only right after a click; picking the
    // file can use that click up.
    if (['NotAllowedError', 'SecurityError'].includes(error?.name)) toast('쓰기 허용이 필요합니다. 강조 단추를 한 번 더 눌러 주세요', true);
    else toast(`원본에 저장하지 못했습니다: ${error?.message ?? error}`, true);
    return false;
  }
}

// Characters of document text before a point, and the selection put back
// from two such counts: marks change the tags, never the text.
function textBefore(node, offset) {
  const range = document.createRange();
  range.selectNodeContents(doc);
  range.setEnd(node, offset);
  return range.toString().length;
}
function selectText(start, end) {
  const range = document.createRange();
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let begun = false;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!begun && start < seen + node.length) {
      range.setStart(node, start - seen);
      begun = true;
    }
    if (begun && end <= seen + node.length) {
      range.setEnd(node, end - seen);
      break;
    }
    seen += node.length;
  }
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

// Shows the toolbar over the selection when some of it can be marked.
function openMarker() {
  if (isRemote(source?.url)) return closeMarker();
  const selection = getSelection();
  const range = selection.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  picked = range && source && doc.contains(range.commonAncestorContainer) ? pick(range) : null;
  if (!picked?.units.length) return closeMarker();
  marker.querySelectorAll('[data-tag]').forEach((b) => b.setAttribute('aria-pressed', String(isOn(b.dataset.tag, b.dataset.color))));
  $('v-marker-clear').disabled = !picked.units.some((unit) => unit.node.parentElement.closest(MARK_TAGS));
  marker.hidden = false;
  // Above the selection; below it when there is no room; inside the viewer.
  const frame = viewer.getBoundingClientRect();
  const box = range.getBoundingClientRect();
  const height = marker.offsetHeight;
  let top = box.top - frame.top - height - 8;
  if (top < 4) top = Math.max(4, Math.min(box.bottom - frame.top + 8, viewer.clientHeight - height - 8));
  const left = box.left - frame.left + box.width / 2 - marker.offsetWidth / 2;
  marker.style.top = `${top + viewer.scrollTop}px`;
  marker.style.left = `${Math.max(8, Math.min(left, viewer.clientWidth - marker.offsetWidth - 8)) + viewer.scrollLeft}px`;
}

function closeMarker() {
  picked = null;
  marker.hidden = true;
}

marker.addEventListener('mousedown', (event) => event.preventDefault()); // keeps the selection
marker.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button || !picked || saving) return;
  const text = marked(button.dataset.tag, button.dataset.color);
  if (text === null) return;
  const { range } = picked;
  const start = textBefore(range.startContainer, range.startOffset);
  const end = textBefore(range.endContainer, range.endOffset);
  saving = true;
  const written = await writeSource(text);
  saving = false;
  if (!written) return;
  show({ ...source, text }, false);
  selectText(start, end);
  openMarker();
});
// After a drag the toolbar opens on the selection; a click on a mark selects it.
document.addEventListener('mouseup', (event) => {
  if (marker.contains(event.target) || event.target.closest?.('dialog')) return;
  setTimeout(() => {
    const el = getSelection().isCollapsed && event.target.closest?.(MARK_TAGS);
    if (el && doc.contains(el)) getSelection().selectAllChildren(el);
    openMarker();
  });
});
// Backspace and Delete press the eraser while the toolbar is open.
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMarker();
  if (!['Backspace', 'Delete'].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
  if (picked && !event.target.closest?.('input, textarea, select, dialog')) $('v-marker-clear').click();
});
window.addEventListener('resize', closeMarker);

// ---------- misc ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let toastTimer = 0;
function toast(message, error = false) {
  const el = $('v-toast');
  el.textContent = message;
  el.classList.toggle('is-error', error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), error ? 6000 : 3200);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---------- start ----------

settings = await loadSettings();
applyAll();
const fileParam = new URLSearchParams(location.search).get('file');
if (fileParam) await openUrl(fileParam);
else if (history.state?.key) await reopenLocalFile(history.state.key);
else showEmpty();
