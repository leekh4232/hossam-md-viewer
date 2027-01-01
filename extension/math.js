// 마크다운의 수식. 같은 규칙을 쓰는 다른 앱과 함께 쓰는 파일이라 이 사본만 고치지 않음
// 마크다운이 _, *, \\, |를 먼저 바꾸지 않게, 원문의 수식을 길이와 줄이 같은 자리표로 가려 넘기고, 정리까지 끝난 화면에서 KaTeX로 그림

// 자리표: 여는 글자, 몇 번째 수식인지(두 자리), 나머지를 채우는 글자. 글로는 쓰지 않기로 정해진 글자라 문서의 글과 겹치지 않음
const OPEN = '\ufdd0';
const FILL = '\ufdd1';
const DIGIT = 0xe000;
const BASE = 6400;
export const HIDDEN = new RegExp(`${OPEN}\\s*([\ue000-\uf8ff])\\s*([\ue000-\uf8ff])(?:\\s*${FILL})*`, 'g');

/** 목록과 인용의 앞머리 */
const LEAD = /(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/y;
const FENCE = /(`{3,})[^`\n]*$|(~{3,}).*$/my;
const DEFINITION = /\[[^\]\n]+\]:[ \t]*\S+/y;
const COMMENT = /<!--[^]*?-->/y;
/** 안의 글을 그대로 보이는 태그 */
const VERBATIM = /<(pre|code|kbd|samp|script|style|textarea)\b[^>]*>[^]*?<\/\1\s*>/iy;
const TAG = /<\/?[a-z][\w-]*(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>|<[a-z][a-z\d+.-]*:[^\s<>]*>/iy;
const ADDRESS = /https?:\/\/[^\s<]+/y;
// 글자마다가 아니라 묶음으로 셈: 수십 MB인 data 그림에서 정규식의 자리가 모자람
const DESTINATION = /\]\((?:<[^<>\n]*>|(?:[^\s()\\]+|\\.|\([^\s()]*\))*)/y;
/** 표의 둘째 줄 */
const DIVIDER = /[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t\r]*(?=\n|$)/y;
/** 표를 끝내는 줄 */
const AFTER_TABLE = /[ \t\r]*(?:\n|$)|#{1,6}[ \t]|`{3}|~{3}|<|([-*_])[ \t]*(?:\1[ \t]*){2,}\r?(?=\n|$)/y;
const BLANK = /\n[ \t\r>]*(?=\n|$)/g;

/** 한 문서의 수식. [hide]는 셀마다 부르고 [draw]는 다 붙인 뒤에 부름 */
export class MathText {
  formulas = [];

  /** 수식을 자리표로 바꾼 글. 글자 수와 줄바꿈의 자리는 그대로임 */
  hide(text) {
    if (!/\$|\\[([]/.test(text) || text.includes(OPEN)) return text;
    let hidden = '';
    let from = 0;
    for (const formula of formulasIn(text)) {
      hidden += text.slice(from, formula.start) + this.#cover(text.slice(formula.start, formula.end), formula);
      from = formula.end;
    }
    return hidden + text.slice(from);
  }

  #cover(raw, { quotes, ...formula }) {
    const index = this.formulas.length;
    const marks = [OPEN, String.fromCharCode(DIGIT + Math.floor(index / BASE)), String.fromCharCode(DIGIT + (index % BASE))];
    const lead = new RegExp(`^(?:[ \\t]*>){0,${quotes}}[ \\t]*`);
    const pieces = [];
    const covered = raw.split('\n').map((line, i) => {
      const kept = i ? lead.exec(line)[0] : '';
      pieces.push(line.slice(kept.length));
      return kept + pieces[i].replace(/[^\r]/g, () => marks.shift() ?? FILL);
    });
    const written = pieces.join('\n').replaceAll('\r', '');
    this.formulas.push({ ...formula, pieces, written });
    return covered.join('\n');
  }

  /** [root] 안의 자리표를 수식으로 그림. 코드 안에 있던 것과 KaTeX가 그리지 못하는 것은 적은 글로 되돌림 */
  draw(root, katex) {
    if (!this.formulas.length) return;
    for (const el of root.querySelectorAll('*')) {
      for (const { name, value } of el.attributes) if (value.includes(OPEN)) el.setAttribute(name, this.#written(value));
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (walker.currentNode.data.includes(OPEN)) texts.push(walker.currentNode);
    for (const text of texts) {
      if (text.parentElement?.closest('pre, code, kbd, samp, textarea, script, style')) text.data = this.#written(text.data);
      else text.replaceWith(...this.#drawn(text.data, katex));
    }
  }

  /** 자리표의 두 글자가 가리키는 수식. `start`와 `end`는 원문에서 그 수식의 자리 */
  of = (high, low) => this.formulas[(high.charCodeAt() - DIGIT) * BASE + low.charCodeAt() - DIGIT];

  #written(text) {
    return text.replace(HIDDEN, (covered, high, low) => {
      const { pieces } = this.of(high, low);
      let i = 0;
      return covered.replace(/\S+/g, () => pieces[i++].replace('\r', ''));
    });
  }

  #drawn(text, katex) {
    const nodes = [];
    let from = 0;
    for (const { 0: covered, 1: high, 2: low, index } of text.matchAll(HIDDEN)) {
      nodes.push(text.slice(from, index), drawOne(this.of(high, low), katex) ?? this.#written(covered));
      from = index + covered.length;
    }
    return [...nodes, text.slice(from)].filter((node) => node !== '');
  }
}

/** [text]에서 수식인 곳을 앞에서부터. 코드, 태그, 주소는 건너뜀 */
export function formulasIn(text) {
  const found = [];
  let quotes = 0; // 지금 줄이 든 인용의 깊이
  let outer = 0; // 표가 될 첫 줄이 든 인용의 깊이. >를 빼고 이은 행이 있어도 그대로 둠
  let begins = 0; // 지금 줄에서 앞머리를 뺀 글이 시작하는 곳
  let table = false; // 지금 줄이 표의 줄인지. 빈 줄 없이 이은 줄은 모두 표의 줄이 됨
  let at = 0;
  const match = (pattern) => {
    pattern.lastIndex = at;
    return pattern.exec(text);
  };
  // 줄표와 그 앞 줄([from]부터)의 칸 수가 같을 때만 표. 수식 안의 |는 칸을 나누지 않음
  const startsTable = (from) => {
    const divider = match(DIVIDER)?.[0];
    if (!divider || !/[:|]/.test(divider)) return false;
    let above = text.slice(from, text.lastIndexOf('\n', at));
    for (const { start, end } of found.filter(({ start }) => start >= from).reverse()) above = above.slice(0, start - from) + above.slice(end - from);
    return !!above.trim() && cellsIn(above) === cellsIn(divider);
  };
  const startLine = () => {
    const [lead] = match(LEAD);
    if (!table) outer = quotes;
    quotes = lead.split('>').length - 1;
    const last = begins;
    begins = at += lead.length;
    table = !match(AFTER_TABLE) && !/[^\s>]/.test(lead) && quotes <= outer && (table || startsTable(last));
    const fence = match(FENCE);
    if (fence) at = fenceEnd(text, at + fence[0].length, fence[1] ?? fence[2], quotes);
    else at += match(DEFINITION)?.[0].length ?? 0;
  };
  startLine();
  while (at < text.length) {
    const c = text[at];
    if (c === '\n') {
      at++;
      startLine();
      continue;
    }
    const formula = c === '$' || c === '\\' ? formulaAt(text, at, at === begins, table) : null;
    if (formula) {
      found.push({ start: at, quotes, ...formula });
      at = formula.end;
    } else if (c === '\\') at += text[at + 1] === '\n' ? 1 : 2;
    else if (c === '$') at += /^\$+/.exec(text.slice(at, at + 99))[0].length;
    else if (c === '`') at = codeEnd(text, at);
    else {
      const skipped = c === '<' ? (match(COMMENT) ?? match(VERBATIM) ?? match(TAG)) : c === 'h' ? match(ADDRESS) : c === ']' ? match(DESTINATION) : null;
      at += skipped?.[0].length ?? 1;
    }
  }
  return found;
}

/** 표의 한 줄 [line]의 칸 수 */
const cellsIn = (line) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).length;

/** 울타리 코드가 끝나는 곳. 닫지 않았으면 인용이나 글의 끝 */
function fenceEnd(text, from, fence, quotes) {
  const close = new RegExp(`^[ \\t>]*${fence[0]}{${fence.length},}[ \\t\\r]*$`);
  for (let at = from; at < text.length; ) {
    const end = text.indexOf('\n', at + 1);
    const line = text.slice(at + 1, end < 0 ? text.length : end);
    if (quotes && !/^[ \t]*>/.test(line)) return at;
    if (end < 0 || close.test(line)) return end < 0 ? text.length : end;
    at = end;
  }
  return text.length;
}

/** 역따옴표로 묶은 코드의 끝. 짝이 없으면 그 역따옴표만 넘김 */
function codeEnd(text, at) {
  const [ticks] = /^`+/.exec(text.slice(at));
  const close = new RegExp(`(?<!\`)${ticks}(?!\`)`, 'g');
  close.lastIndex = at + ticks.length;
  const end = close.exec(text)?.index ?? Infinity;
  return end < blankAfter(text, at) ? end + ticks.length : at + ticks.length;
}

function blankAfter(text, at) {
  BLANK.lastIndex = at;
  return BLANK.exec(text)?.index ?? text.length;
}

const PAIRS = { $: '$', $$: '$$', '\\(': '\\)', '\\[': '\\]' };

/** [at]에서 여는 수식. 수식이 아니면 null. [first]는 줄의 첫 글인지, [table]은 표의 줄인지 */
function formulaAt(text, at, first, table) {
  const [open] = /^(?:\$+|\\[([]|)/.exec(text.slice(at, at + 3));
  const close = PAIRS[open];
  if (!close) return null;
  const display = open === '$$' || open === '\\[';
  if (open === '\\[' && !first) return null;
  // 줄의 첫 글인 따로 선 수식만 여러 줄. 빈 줄은 넘지 않음. 표의 줄은 한 줄이 한 행이라 넘지 않음
  const line = text.indexOf('\n', at);
  const limit = display && first && !table ? blankAfter(text, at) : line < 0 ? text.length : line;
  let end = at + open.length;
  while (end < limit && !text.startsWith(close, end)) end += text[end] === '\\' ? 2 : 1;
  if (end + close.length > limit) return null;
  const tex = text.slice(at + open.length, end);
  end += close.length;
  // 짝이 없는 달러가 뒤의 코드까지 묶지 않게 함
  if (!tex.trim() || (!display && tex.includes('`'))) return null;
  if (open === '$') {
    // 「$5에서 $10」, 「$5, 세금은 5$」 같은 금액
    if (/^\s|\s$/.test(tex) || /\d/.test(text[end] ?? '') || (/^\d/.test(tex) && hasHangul(tex))) return null;
  } else if (open === '$$') {
    if (text[end] === '$') return null;
  } else {
    // 마크다운이 괄호를 글로 보이려고 쓰는 「\(참고\)」, 「\[1\]」
    if (hasHangul(tex) || /^\s*\d+\s*$/.test(tex)) return null;
    if (display && !/^[ \t\r]*$/.test(text.slice(end, text.indexOf('\n', end) + 1 || undefined).replace('\n', ''))) return null;
  }
  return { end, open, display };
}

/** 중괄호 밖에 한글이 있는지. `\text{평균}`은 수식의 글임 */
function hasHangul(tex) {
  let flat = tex;
  for (let was; was !== flat; ) flat = (was = flat).replace(/\{[^{}]*\}/g, '');
  return /[가-힣]/.test(flat);
}

/** 수식의 TeX. 여닫는 표시는 뺌 */
export const texOf = ({ written, open }) => written.slice(open.length, -open.length).trim();

/** KaTeX가 그리지 못하면 null */
function drawOne(formula, katex) {
  const el = document.createElement('span');
  const tex = texOf(formula);
  try {
    katex.render(tex, el, {
      displayMode: formula.display,
      output: 'html',
      strict: 'ignore', // 한글이 든 수식도 그림
      maxSize: 50,
      // 링크, 그림, html을 넣는 명령. 끄기만 하면 명령의 이름이 붉게 보이므로 던져서 적은 글로 되돌림
      trust: ({ command }) => {
        throw new Error(command);
      },
    });
  } catch {
    return null;
  }
  el.className = formula.display ? 'hv-math hv-display' : 'hv-math';
  el.setAttribute('role', 'math');
  el.setAttribute('aria-label', tex);
  el.dataset.written = formula.written;
  return el;
}

// ---------- 그린 뒤 ----------

/** KaTeX의 글꼴을 모두 읽음. 글꼴이 늦게 오면 수식의 폭과 높이가 바뀜 */
export const mathFonts = () => Promise.allSettled([...document.fonts].filter(({ family }) => family.includes('KaTeX_')).map((font) => font.load()));

/** 이보다 더 줄여야 하는 수식은 화면에서 옆으로 넘겨 봄 */
const LEAST = 0.5;

/**
 * 본문보다 넓은 수식을 줄임. 글꼴을 다 읽은 뒤와 본문의 폭이나 글자 크기가 바뀔 때 부름. 다시 배치하지 않게 재기와 바꾸기를 모아서 함.
 * [whole]이면 넘겨 볼 수 없는 종이라 모두 보일 때까지 줄임
 */
export function fitMath(root, whole = false) {
  const all = [...root.querySelectorAll('.hv-math')];
  const least = whole ? 0 : LEAST;
  all.forEach((el) => {
    el.style.fontSize = '';
    el.classList.remove('hv-wide');
  });
  const scales = all.map(roomFor);
  all.forEach((el, i) => scales[i] < 1 && shrink(el, scales[i], least));
  // 표의 칸은 수식만큼 넓어지므로 표를 보고 줄임
  const tables = [...root.querySelectorAll('table')].filter((table) => table.querySelector('.hv-math'));
  for (const table of tables) {
    const inside = [...table.querySelectorAll('.hv-math')];
    for (let scale = 1, i = 0; i < 6 && scale > least; i++) {
      const [room, width] = [table.parentElement.clientWidth, table.offsetWidth];
      if (!room || width <= room + 1) break;
      scale *= room / width;
      inside.forEach((el) => (el.style.fontSize = `${Math.max(scale, least)}em`));
    }
  }
}

function shrink(el, scale, least) {
  // 넘겨 볼 수 있으면 줄이지 않는 편이 읽기 쉬움
  if (scale < least) el.classList.add('hv-wide');
  else el.style.fontSize = `${Math.floor(scale * 1000) / 1000}em`;
}

/** 들어갈 자리의 폭을 수식의 폭으로 나눈 값 */
function roomFor(el) {
  if (el.classList.contains('hv-display')) return el.clientWidth / el.scrollWidth;
  let box = el.parentElement;
  while (box.parentElement && getComputedStyle(box).display === 'inline') box = box.parentElement;
  const { paddingLeft, paddingRight } = getComputedStyle(box);
  const room = box.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
  // 글 속 수식은 =, + 뒤에서 줄이 바뀌므로 나뉘지 않는 조각만 봄
  return room / Math.max(1, ...[...el.querySelectorAll('.katex-base')].map((base) => base.offsetWidth));
}

/** 수식을 적은 대로 되돌린 [el]의 글. 제목의 이름과 id에 씀 */
export const textOf = (el) => unmathed(el.cloneNode(true)).textContent;

function unmathed(content) {
  content.querySelectorAll('.hv-math').forEach((math) => math.replaceWith(math.dataset.written));
  return content;
}

/** `copy` 이벤트. 수식이 든 글을 복사하면 적은 대로 나오게 함 */
export function copyMath(event) {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0).cloneRange();
  // 수식의 일부만 골라도 하나를 통째로
  const mathOf = (node) => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('.hv-math');
  const [first, last] = [mathOf(range.startContainer), mathOf(range.endContainer)];
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  const content = document.createElement('div');
  content.append(range.cloneContents());
  if (!content.querySelector('.hv-math')) return;
  unmathed(content);
  event.clipboardData.setData('text/plain', content.textContent);
  event.clipboardData.setData('text/html', content.innerHTML);
  event.preventDefault();
}
