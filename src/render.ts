import { marked, Token, Tokens } from 'marked';
import hljs from 'highlight.js';
import markdownLanguage from 'highlight.js/lib/languages/markdown';
import {
  Cell,
  CellOutput,
  CodeCell,
  MarkdownCell,
  MimeBundle,
  MultilineString,
  Notebook,
  RawCell,
  joinSource,
} from './notebook';

marked.setOptions({
  gfm: true,
  breaks: false,
});

// Fenced blocks get the same highlight.js markup as notebook code cells, so the
// code theme colours them. An unknown or missing language is only escaped.
// A mermaid block is wrapped, for the viewer to draw the diagram in its place.
marked.use({
  renderer: {
    code(code: string, infostring: string | undefined): string {
      const language = (infostring ?? '').trim().split(/\s+/)[0].toLowerCase();
      const block = `<pre class="hljs"><code>${highlightCode(code.replace(/\n$/, ''), language)}</code></pre>`;
      return language === 'mermaid' ? `<div class="v-diagram">${block}</div>\n` : `${block}\n`;
    },
  },
});

// marked looks for an underlined heading ("Title\n===") with a regex that runs
// out of stack on a line of 10 MB, such as an embedded image. Only text that
// has an underline before the next blank line needs it.
marked.use({
  tokenizer: {
    lheading(src: string) {
      const end = src.indexOf('\n\n');
      return /\n {0,3}(?:=+|-+) *(?:\n|$)/.test(end < 0 ? src : src.slice(0, end + 1)) ? false : undefined;
    },
  },
});

// CommonMark refuses a closing ** that follows whitespace, so "**해설: **" stays
// literal. Authors mean bold there, so accept it when the closing ** ends a word
// (followed by whitespace, punctuation or the end). Anything else, such as
// "**a **b**", is left to the standard rules.
const LOOSE_STRONG = /^\*\*(?![\s*])((?:[^*\n]|\*(?!\*))*?[^\s*])[ \t]+\*\*(?![^\s\p{P}])/u;

marked.use({
  extensions: [
    {
      name: 'looseStrong',
      level: 'inline',
      start(src: string): number | undefined {
        const index = src.indexOf('**');
        return index < 0 ? undefined : index;
      },
      tokenizer(src: string) {
        const match = LOOSE_STRONG.exec(src);
        if (!match) {
          return undefined;
        }
        return {
          type: 'looseStrong',
          raw: match[0],
          text: match[1],
          tokens: this.lexer.inlineTokens(match[1]),
        };
      },
      renderer(token) {
        return `<strong>${this.parser.parseInline(token.tokens ?? [])}</strong>`;
      },
    },
  ],
});

// eslint-disable-next-line no-control-regex
const ANSI_SGR = /\x1b\[([0-9;]*)m/g;

// ansi2html's inline palette, which nb_convert.py uses for coloured outputs.
const ANSI_COLORS = ['#000316', '#aa0000', '#00aa00', '#aa5500', '#0000aa', '#E850A8', '#00aaaa', '#F5F1DE'];
const ANSI_BRIGHT = ['#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff'];

const RICH_MIME = ['image/png', 'image/jpeg', 'image/svg+xml', 'text/html', 'text/markdown'];

export interface RenderOptions {
  hideCodeCells?: boolean;
  hideOutputs?: boolean;
  // Cells carrying any of these metadata tags are left out entirely.
  excludeCellTags?: string[];
  // Cells carrying any of these tags start a new page (.jp-PageBreakBefore).
  breakBeforeTags?: string[];
  // Markdown cells say where their text sits in the cell source (parseMapped).
  sourceMap?: boolean;
  hide?: Hide;
}

// Covers what Markdown must not read, such as formulas, with text of the same
// length and lines, so the source map still holds (MathText in math.js).
type Hide = (text: string) => string;

export function renderNotebook(nb: Notebook, options: RenderOptions = {}): string {
  const language =
    nb.metadata?.language_info?.name ??
    nb.metadata?.kernelspec?.language ??
    'python';

  const cellsHtml = nb.cells
    .map((cell, index) =>
      hasAnyTag(cell, options.excludeCellTags)
        ? null
        : renderCell(cell, index, language, options, hasAnyTag(cell, options.breakBeforeTags) ? ' jp-PageBreakBefore' : '')
    )
    .filter((html) => html !== null)
    .join('\n');
  return `<div class="jp-Notebook">\n${cellsHtml}\n</div>`;
}

function hasAnyTag(cell: Cell, tags: string[] | undefined): boolean {
  if (!tags || tags.length === 0) {
    return false;
  }
  const cellTags = cell.metadata?.tags;
  return Array.isArray(cellTags) && cellTags.some((tag) => tags.includes(String(tag)));
}

// Renders a standalone Markdown document, reusing the same notebook chrome so it
// flows through the identical capture/theme pipeline as a .ipynb file.
// With sourceLines (the preview), each top-level block carries the 0-based
// source lines it came from as data-line / data-line-end, so a double click
// can open the file there. The PDF leaves them out.
// With sourceMap (the viewer), the text carries its offsets in the file so a
// selection can be marked up in the source (parseMapped).
export function renderMarkdown(source: string, options: { sourceLines?: boolean; sourceMap?: boolean; hide?: Hide } = {}): string {
  const shown = stripFrontMatter(source, options.sourceLines || options.sourceMap);
  const text = options.hide?.(shown) ?? shown;
  const html = options.sourceMap
    ? parseMapped(text, lineEnds(source))
    : options.sourceLines
      ? parseWithLines(text)
      : (marked.parse(text) as string);
  const cell = markdownCellHtml(html);
  return `<div class="jp-Notebook">\n${cell}\n</div>`;
}

// Parses block by block; the raw text of the top-level tokens adds up to the
// source, so counting its line breaks gives each block's lines.
function parseWithLines(source: string): string {
  const tokens = marked.lexer(source);
  let line = 0;
  return tokens
    .map((token) => {
      const start = line + (token.raw.match(/^\n*/)?.[0].length ?? 0);
      line += (token.raw.match(/\n/g) ?? []).length;
      const end = Math.max(start, line - (token.raw.match(/\n*$/)?.[0].length ?? 0));
      const html = marked.parser(Object.assign([token], { links: tokens.links }));
      // Raw HTML that opens with a comment (feedback markers) is left as is.
      return html.replace(/^(\s*<[a-zA-Z][\w-]*)/, `$1 data-line="${start}" data-line-end="${end}"`);
    })
    .join('');
}

// ---- Source map ----
// parseMapped renders Markdown like marked.parse and also writes into the HTML
// where each piece of text sits in the source, so the viewer can wrap a
// selection in <b> / <i> / <u> / <mark> tags in the file itself:
//   <!--t:12,40-->text    a text run; the source offset where each of its lines starts
//   <!--a:12,19-->        before a code span or an escaped character; its whole source range
//   <b data-o="12,15">    an inline b / i / u / mark opening tag's source range
//   <!--x:30,34--></b>    and the closing tag's
//   <strong><!--w:8,20-->  the source range of emphasis or a link, marks included
// Comments are used because they change neither the text nor what CSS matches.

// A piece of the lexed text and, for each of its lines, the source offset
// where that line ends. Lines are tracked by their end because the lexer only
// ever rewrites the start of a line (tabs to spaces, "> " and list indents).
interface Mapped {
  text: string;
  ends: number[];
  // In a table cell each "|" of the text is a "\|" in the source.
  pipes?: boolean;
}

const width = (m: Mapped, text: string): number => text.length + (m.pipes ? text.split('|').length - 1 : 0);

let inRawTag = false; // inside <code>, <script>, ...: the text there is raw HTML

function lineEnds(source: string): number[] {
  const ends: number[] = [];
  for (const match of source.matchAll(/\r?\n/g)) {
    ends.push(match.index ?? 0);
  }
  ends.push(source.length);
  return ends;
}

// What Lexer.blockTokens does to its input before it cuts it into tokens.
function expandTabs(text: string): string {
  return text.replace(/^( *)(\t+)/gm, (_, leading: string, tabs: string) => leading + '    '.repeat(tabs.length));
}

function parseMapped(text: string, ends: number[]): string {
  const tokens = marked.lexer(text);
  const lexed = expandTabs(text.replace(/\r\n|\r/g, '\n'));
  if (lexed.split('\n').length === ends.length) {
    inRawTag = false;
    mapTokens(tokens, { text: lexed, ends });
  }
  return marked.parser(tokens);
}

const lineBreaks = (text: string): number => text.split('\n').length - 1;
const trailing = (line: string): number => line.length - line.trimEnd().length;

// `text` as it stands in parent.text at `index`, which is on parent line `line`.
function part(parent: Mapped, line: number, index: number, text: string): Mapped {
  const ends: number[] = [];
  let at = index;
  for (const piece of text.split('\n')) {
    at += piece.length;
    const lineEnd = parent.text.indexOf('\n', at);
    ends.push(parent.ends[line++] - width(parent, parent.text.slice(at, lineEnd < 0 ? undefined : lineEnd)));
    at++;
  }
  return { text, ends, pipes: parent.pipes };
}

// `text` found inside m.text, such as the words between a pair of **.
function inside(m: Mapped, text: string): Mapped | undefined {
  const at = m.text.indexOf(text);
  return at < 0 ? undefined : part(m, lineBreaks(m.text.slice(0, at)), at, text);
}

// `text` is m.text with the start of each line cut off (a quote's "> ", a list
// item's bullet and indent), so the lines still end at the same place.
function unprefixed(m: Mapped, text: string): Mapped | undefined {
  const outer = m.text.split('\n');
  const lines = text.split('\n');
  if (lines.length > outer.length) {
    return undefined;
  }
  return { text, ends: lines.map((line, k) => m.ends[k] - trailing(outer[k]) + trailing(line)) };
}

// The raw text of sibling tokens adds up to the text they were cut from. The
// one exception is a run of text lines the lexer merged into one token: its
// raw gains a line break per merge, so its text is matched instead.
function mapTokens(tokens: Token[], parent: Mapped): void {
  let index = 0;
  let line = 0;
  for (const token of tokens) {
    const text = (token as Tokens.Generic).text;
    const found = parent.text.startsWith(token.raw, index)
      ? token.raw
      : typeof text === 'string' && text && parent.text.startsWith(text, index)
        ? text
        : undefined;
    if (found === undefined) {
      return; // it does not add up here: the rest stays unmapped
    }
    mapToken(token, part(parent, line, index, found));
    line += lineBreaks(found);
    index += found.length;
    while (found !== token.raw && parent.text[index] === '\n') {
      line++;
      index++;
    }
  }
}

const RAW_TAG = /^<(\/?)(?:pre|code|kbd|script|style|textarea)[\s>]/i;
const MARK_OPEN = /^<(?:b|i|u|mark)(?:\s[^>]*)?>$/i;
const MARK_CLOSE = /^<\/(?:b|i|u|mark)\s*>$/i;

const WRAPPERS = ['strong', 'looseStrong', 'em', 'del', 'link'];

function mapToken(token: Token, m: Mapped): void {
  const lines = m.text.split('\n');
  const start = m.ends[0] - width(m, lines[0]);
  const end = m.ends[m.ends.length - 1];
  switch (token.type) {
    case 'list':
      mapTokens((token as Tokens.List).items, m);
      return;
    case 'blockquote':
    case 'list_item': {
      const inner = unprefixed(m, expandTabs((token as Tokens.Blockquote).text));
      if (inner) {
        mapTokens(token.tokens ?? [], inner);
      }
      return;
    }
    case 'table': {
      const table = token as Tokens.Table;
      // Raw line 0 is the header, line 1 the delimiter row, then one per row.
      let lineStart = 0;
      lines.forEach((line, k) => {
        let column = 0;
        for (const cell of (k === 0 ? table.header : table.rows[k - 2]) ?? []) {
          const raw = cell.text.replace(/\|/g, '\\|');
          const at = line.indexOf(raw, column);
          if (at < 0) {
            break;
          }
          mapTokens(cell.tokens, { text: cell.text, ends: part(m, k, lineStart + at, raw).ends, pipes: true });
          column = at + raw.length;
        }
        lineStart += line.length + 1;
      });
      return;
    }
    case 'html': {
      const html = token as Tokens.HTML | Tokens.Tag;
      if (html.block) {
        return;
      }
      const raw = RAW_TAG.exec(html.raw);
      if (raw) {
        inRawTag = !raw[1];
      } else if (MARK_OPEN.test(html.raw)) {
        html.text = html.raw.replace(/>$/, ` data-o="${start},${end}">`);
      } else if (MARK_CLOSE.test(html.raw)) {
        html.text = `<!--x:${start},${end}-->${html.raw}`;
      }
      return;
    }
    case 'escape':
    case 'codespan':
      if (!inRawTag) {
        (token as Tokens.Codespan).text = `<!--a:${start},${end}-->${(token as Tokens.Codespan).text}`;
      }
      return;
    default: {
      const inline = token as Tokens.Generic;
      if (inline.tokens) {
        const inner = typeof inline.text === 'string' ? inside(m, inline.text) : undefined;
        if (inner) {
          mapTokens(inline.tokens, inner);
        }
        if (WRAPPERS.includes(token.type)) {
          const note = `<!--w:${start},${end}-->`;
          inline.tokens.unshift({ type: 'html', raw: note, text: note, block: false, pre: false });
        }
      } else if (token.type === 'text' && !inRawTag) {
        inline.text = `<!--t:${lines.map((line, k) => m.ends[k] - width(m, line)).join(',')}-->${inline.text}`;
      }
    }
  }
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const YAML_KEY = /^[A-Za-z_$][\w$.-]*[ \t]*:(?:[ \t]|$)/;
const YAML_MORE = /^(?:[ \t]+\S|#)/;
// At the top of the file a key may be in any script and hold spaces, and a
// list may stand unindented under a key without a value.
const HEAD_KEY = /^(?!\d+[.)][ \t])[^\s\-#>*+`|<!?&%@{}\[\],][^:]*(?::\S[^:]*)*:(?:[ \t]|$)/;
const HEAD_MORE = /^[ \t#\]}]/;
const HEAD_OPEN_KEY = /:[ \t]*(?:#.*)?$/;
// Keys only a Slidev deck has, at its top or on one of its slides.
const SLIDEV_KEY = /^(?:theme|addons|themeConfig|highlighter|lineNumbers|drawings|mdc|fonts|canvasWidth|aspectRatio|colorSchema|routerMode|class|background|transition)[ \t]*:/;
const SLIDE_KEY = /^(?:layout|class|background|transition|clicks|clicksStart|hide|hideInToc|routeAlias|src|zoom|preload|disabled|level)[ \t]*:/;

// YAML front matter is metadata, not content, so it is dropped instead of
// rendering as a rule plus a paragraph: the block at the top of the file
// (Slidev, Jekyll, ...) and, in a Slidev deck, the per-slide blocks such as
// "---\nlayout: two-cols\n---". Only blocks that read as YAML are dropped, so
// ordinary text between two rules survives; blocks inside fenced code are left
// alone so syntax examples still print.
// keepLines leaves a blank line for each line dropped, so line numbers still
// match the file.
function stripFrontMatter(source: string, keepLines = false): string {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const blocks = frontMatterBlocks(lines);
  const isDeck = blocks.some(([start, end]) => lines.slice(start, end).some((line) => (start === 0 ? SLIDEV_KEY : SLIDE_KEY).test(line)));
  for (const [start, end] of blocks.reverse()) {
    if (start === 0 || isDeck) {
      lines.splice(start, end - start + 1, ...(keepLines ? new Array<string>(end - start + 1).fill('') : ['']));
    }
  }
  return lines.join('\n');
}

// [first line, last line] of each block between two "---" that reads as YAML.
function frontMatterBlocks(lines: string[]): [number, number][] {
  const blocks: [number, number][] = [];
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const fenceMatch = FENCE.exec(lines[i]);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        fence = '';
      }
    } else if (fenceMatch) {
      fence = fenceMatch[1];
    } else if (/^---[ \t]*$/.test(lines[i])) {
      const end = i === 0 ? headBlockEnd(lines) : slideBlockEnd(lines, i);
      if (end > 0) {
        blocks.push([i, end]);
        i = end;
      }
    }
  }
  return blocks;
}

const BLOCK_END = /^(?:---|\.\.\.)[ \t]*$/;

// Index of the closing "---" of the block that opens the file, or -1 when a
// line in between is not YAML.
function headBlockEnd(lines: string[]): number {
  let hasKey = false;
  let openKey = false; // the last key has no value yet: a list may follow
  for (let j = 1; j < lines.length; j++) {
    const line = lines[j];
    if (BLOCK_END.test(line)) {
      return hasKey || j === 1 ? j : -1;
    }
    if (HEAD_KEY.test(line)) {
      hasKey = true;
      openKey = HEAD_OPEN_KEY.test(line);
    } else if (!(hasKey ? !line.trim() || HEAD_MORE.test(line) || (openKey && /^-[ \t]/.test(line)) : line[0] === '#')) {
      return -1;
    }
  }
  return -1;
}

// The same for a later block, which must hold only `key: value` lines (plus
// indented or # lines).
function slideBlockEnd(lines: string[], start: number): number {
  for (let j = start + 1; j < lines.length; j++) {
    const line = lines[j];
    if (BLOCK_END.test(line)) {
      return j > start + 1 ? j : -1;
    }
    if (!YAML_KEY.test(line) && (j === start + 1 || !YAML_MORE.test(line))) {
      return -1;
    }
  }
  return -1;
}

function markdownCellHtml(html: string, cls = '', attrs = ''): string {
  return `<div class="jp-Cell jp-MarkdownCell${cls}"${attrs}><div class="jp-Cell-inputWrapper"><div class="markdown-body">${markFeedbackQuotes(html)}</div></div></div>`;
}

// Feedback documents wrap each note in "<!-- feedback round=1 kind=note -->"
// ... "<!-- /feedback -->". The kind (verdict, note, critical) becomes a class
// on the quote that follows, so the page theme can colour the box by kind.
const FEEDBACK_QUOTE = /(<!--\s*feedback\b[^>]*?\bkind=([\w-]+)[^>]*-->\s*)<blockquote([^>]*)>/g;

function markFeedbackQuotes(html: string): string {
  return html.replace(FEEDBACK_QUOTE, '$1<blockquote class="feedback feedback-$2"$3>');
}

function renderCell(cell: Cell, index: number, language: string, options: RenderOptions, cls: string): string {
  switch (cell.cell_type) {
    case 'markdown':
      return renderMarkdownCell(cell, index, options, cls);
    case 'code':
      return renderCodeCell(cell, language, options, cls);
    case 'raw':
      return renderRawCell(cell, cls);
    default:
      return '';
  }
}

// With sourceMap the cell also carries its index in the notebook (data-cell).
function renderMarkdownCell(cell: MarkdownCell, index: number, options: RenderOptions, cls: string): string {
  const source = joinSource(cell.source);
  const text = options.hide?.(source) ?? source;
  let html = options.sourceMap ? parseMapped(text, lineEnds(source)) : (marked.parse(text) as string);
  if (cell.attachments) {
    html = resolveAttachments(html, cell.attachments);
  }
  return markdownCellHtml(html, cls, options.sourceMap ? ` data-cell="${index}"` : '');
}

// ![x](attachment:name) refers to an image stored base64-encoded in the cell.
function resolveAttachments(html: string, attachments: Record<string, MimeBundle>): string {
  return html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])attachment:([^"']+)\2/gi,
    (whole, prefix: string, quote: string, name: string) => {
      let key = name;
      try {
        key = decodeURIComponent(name);
      } catch {
        // keep the raw name
      }
      const bundle = attachments[key] ?? attachments[name];
      const mime = bundle && Object.keys(bundle).find((k) => k.startsWith('image/'));
      if (!mime) {
        return whole;
      }
      const data = joinSource(bundle[mime] as MultilineString).trim();
      return `${prefix}${quote}data:${mime};base64,${data}${quote}`;
    }
  );
}

function renderRawCell(cell: RawCell, cls: string): string {
  return `<div class="jp-Cell jp-RawCell${cls}"><pre class="jp-RenderedText">${escapeHtml(joinSource(cell.source))}</pre></div>`;
}

function renderCodeCell(cell: CodeCell, language: string, options: RenderOptions, cls: string): string {
  const source = joinSource(cell.source).replace(/\n$/, '');
  const highlighted = highlightCode(source, language);
  // Each line starts with its number, so a wrapped line keeps the ones after it
  // in place. The gutter holds the last number, out of sight, for its width.
  const lines = highlighted.split('\n').map((line, i) => `<span class="jp-LineNumber" data-line="${i + 1}"></span>${line}`);

  const inputBlock = options.hideCodeCells
    ? ''
    : `<div class="jp-Cell-inputWrapper">
    <div class="jp-InputArea-editor">
      <pre class="jp-LineNumbers"><span>${lines.length}</span></pre>
      <pre class="hljs"><code>${lines.join('\n')}</code></pre>
    </div>
  </div>`;
  const outputs = options.hideOutputs ? '' : renderOutputs(cell.outputs ?? []);
  const outputsBlock = outputs
    ? `<div class="jp-Cell-outputWrapper">${outputs}</div>`
    : '';
  if (!inputBlock && !outputsBlock) {
    return '';
  }

  return `<div class="jp-Cell jp-CodeCell${cls}">
  ${inputBlock}
  ${outputsBlock}
</div>`;
}

// nb_convert.py goes through `nbconvert --to markdown`, where every text output
// (stream, text/plain result, error traceback) becomes an indented block and
// consecutive blocks fuse into one <pre> with a blank line between them. Mirror
// that grouping so a cell gets one box per run of text outputs.
function renderOutputs(outputs: CellOutput[]): string {
  const blocks: string[] = [];
  let run: { text: string; cls: string }[] = [];
  const flush = () => {
    if (run.length === 0) {
      return;
    }
    const text = run.map((o) => o.text).join('\n\n').replace(/\n+$/, '');
    const cls = run.find((o) => o.cls === 'jp-OutputArea-error')?.cls ?? run.find((o) => o.cls)?.cls ?? '';
    blocks.push(
      `<div class="jp-OutputArea${cls ? ` ${cls}` : ''}"><pre class="jp-RenderedText">${ansiToHtml(text)}</pre></div>`
    );
    run = [];
  };
  for (const output of outputs) {
    const text = textOutput(output);
    if (text) {
      run.push(text);
      continue;
    }
    flush();
    blocks.push(renderRich(output));
  }
  flush();
  return blocks.filter(Boolean).join('\n');
}

// Plain text of an output that has no richer representation, else undefined.
function textOutput(output: CellOutput): { text: string; cls: string } | undefined {
  switch (output.output_type) {
    case 'stream':
      return { text: joinSource(output.text), cls: output.name === 'stderr' ? 'jp-OutputArea-stderr' : '' };
    case 'error':
      return { text: (output.traceback ?? []).join('\n'), cls: 'jp-OutputArea-error' };
    case 'display_data':
    case 'execute_result': {
      const data = output.data;
      if (RICH_MIME.some((mime) => data[mime]) || !data['text/plain']) {
        return undefined;
      }
      return { text: joinSource(data['text/plain'] as string | string[]), cls: '' };
    }
    default:
      return undefined;
  }
}

function renderRich(output: CellOutput): string {
  if (output.output_type !== 'display_data' && output.output_type !== 'execute_result') {
    return '';
  }
  return renderMime(output.data);
}

function renderMime(data: MimeBundle): string {
  // Priority order — pick the richest representation Jupyter would show.
  if (data['image/png']) {
    const src = `data:image/png;base64,${joinSource(data['image/png']).trim()}`;
    return `<div class="jp-OutputArea jp-OutputArea-image"><img class="jp-OutputImage" src="${src}" /></div>`;
  }
  if (data['image/jpeg']) {
    const src = `data:image/jpeg;base64,${joinSource(data['image/jpeg']).trim()}`;
    return `<div class="jp-OutputArea jp-OutputArea-image"><img class="jp-OutputImage" src="${src}" /></div>`;
  }
  if (data['image/svg+xml']) {
    const svg = joinSource(data['image/svg+xml'] as string | string[]);
    return `<div class="jp-OutputArea jp-OutputArea-image"><div class="jp-OutputImage">${svg}</div></div>`;
  }
  if (data['text/html']) {
    const html = joinSource(data['text/html'] as string | string[]);
    return `<div class="jp-OutputArea jp-OutputArea-html"><div class="jp-RenderedHTML">${html}</div></div>`;
  }
  if (data['text/markdown']) {
    const html = marked.parse(joinSource(data['text/markdown'] as string | string[])) as string;
    return `<div class="jp-OutputArea jp-OutputArea-html"><div class="markdown-body">${html}</div></div>`;
  }
  return '';
}

// highlight.js's Markdown grammar opens emphasis on any "_" (so "my_var" turns
// everything up to the next "_", lines later, into one grey run) and lets
// emphasis cross lines. Follow CommonMark instead: "_" / "__" must not touch a
// word on the outside, and every delimiter must close on the same line.
const WORD_BEFORE = '(?<![A-Za-z0-9_\\u00C0-\\uFFFF])';
const WORD_AFTER = '(?![A-Za-z0-9_\\u00C0-\\uFFFF])';
const EMPHASIS_BEGIN: Record<string, RegExp> = {
  [/_(?![_\s])/.source]: new RegExp(`${WORD_BEFORE}_(?![_\\s])(?=[^_\\n]*[^_\\s]_${WORD_AFTER})`),
  [/_{2}(?!\s)/.source]: new RegExp(`${WORD_BEFORE}__(?!\\s)(?=[^\\n]*?\\S__${WORD_AFTER})`),
  [/\*(?![*\s])/.source]: /\*(?![*\s])(?=[^*\n]*[^*\s]\*)/,
  [/\*{2}(?!\s)/.source]: /\*\*(?!\s)(?=[^\n]*?\S\*\*)/,
};

hljs.registerLanguage('markdown', (api) => {
  const language = markdownLanguage(api);
  const seen = new Set<object>();
  const visit = (mode: unknown): void => {
    if (!mode || typeof mode !== 'object' || seen.has(mode)) {
      return;
    }
    seen.add(mode);
    const m = mode as { begin?: unknown; contains?: unknown[]; variants?: unknown[] };
    if (m.begin instanceof RegExp && EMPHASIS_BEGIN[m.begin.source]) {
      m.begin = EMPHASIS_BEGIN[m.begin.source];
    }
    (m.variants ?? []).forEach(visit);
    (m.contains ?? []).forEach(visit);
  };
  visit(language);
  return language;
});

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^`\n]*)$/;

// Markdown source with fenced blocks inside (a prompt that quotes Python, say).
// highlight.js paints such a block as one flat "code" run, so split the fences
// out and colour each body in its own language; the text between them gets the
// Markdown grammar. An unclosed fence runs to the end, as in CommonMark.
function highlightMarkdown(source: string): string {
  const lines = source.split('\n');
  const out: string[] = [];
  let text: string[] = [];
  const flushText = (): void => {
    if (text.length > 0) {
      out.push(hljs.highlight(text.join('\n'), { language: 'markdown', ignoreIllegals: true }).value);
      text = [];
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE_OPEN.exec(lines[i]);
    if (!open) {
      text.push(lines[i]);
      continue;
    }
    flushText();
    const marker = open[1];
    const close = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`);
    let end = i + 1;
    while (end < lines.length && !close.test(lines[end])) {
      end++;
    }
    const body = lines.slice(i + 1, end).join('\n');
    const lang = open[2].trim().split(/\s+/)[0].toLowerCase();
    const parts = [`<span class="hljs-code">${escapeHtml(lines[i])}</span>`];
    if (end > i + 1) {
      parts.push(highlightCode(body, lang));
    }
    if (end < lines.length) {
      parts.push(`<span class="hljs-code">${escapeHtml(lines[end])}</span>`);
    }
    out.push(parts.join('\n'));
    i = end;
  }
  flushText();
  return out.join('\n');
}

function highlightCode(source: string, language: string): string {
  if (hljs.getLanguage(language)?.name === 'Markdown') {
    try {
      return highlightMarkdown(source);
    } catch {
      // fall through to the stock grammar
    }
  }
  if (hljs.getLanguage(language)) {
    try {
      return hljs.highlight(source, { language, ignoreIllegals: true }).value;
    } catch {
      // fall through to escape-only
    }
  }
  return escapeHtml(source);
}

// ANSI SGR escapes → inline-styled spans (bold and the 16 foreground colours),
// the subset Jupyter outputs use. Unknown codes are dropped.
function ansiToHtml(text: string): string {
  let html = '';
  let last = 0;
  let open = false;
  let bold = false;
  let color: string | undefined;
  for (const match of text.matchAll(ANSI_SGR)) {
    html += escapeHtml(text.slice(last, match.index));
    last = (match.index ?? 0) + match[0].length;
    for (const code of (match[1] || '0').split(';').map(Number)) {
      if (code === 0) {
        bold = false;
        color = undefined;
      } else if (code === 1) {
        bold = true;
      } else if (code === 22) {
        bold = false;
      } else if (code === 39) {
        color = undefined;
      } else if (code >= 30 && code <= 37) {
        color = ANSI_COLORS[code - 30];
      } else if (code >= 90 && code <= 97) {
        color = ANSI_BRIGHT[code - 90];
      }
    }
    if (open) {
      html += '</span>';
      open = false;
    }
    const style = [bold ? 'font-weight: bold' : '', color ? `color: ${color}` : ''].filter(Boolean).join('; ');
    if (style) {
      html += `<span style="${style}">`;
      open = true;
    }
  }
  html += escapeHtml(text.slice(last));
  return open ? `${html}</span>` : html;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
