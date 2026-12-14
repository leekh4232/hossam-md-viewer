// Viewer colour themes. `base` picks the tone of the document
// sheet (light/dark); `code` is a highlight.js sheet in media/themes/ and
// `codeVars` the code cell colours that go with it. The chrome and document
// colours of each theme live in viewer.css under [data-viewer-theme="<id>"].
// `swatch` is only for the theme menu: background, panel, accent.
export const THEMES = [
  {
    id: 'light',
    label: 'Orca Light',
    base: 'light',
    code: 'notepdf-dark',
    swatch: ['#ffffff', '#fafafa', '#171717'],
  },
  {
    id: 'dark',
    label: 'Orca Dark',
    base: 'dark',
    code: 'notepdf-dark',
    swatch: ['#0a0a0a', '#171717', '#e5e5e5'],
  },
  {
    id: 'vscode-light',
    label: 'VS Code Light',
    base: 'light',
    code: 'vs',
    swatch: ['#ffffff', '#f3f3f3', '#007acc'],
  },
  {
    id: 'vscode-dark',
    label: 'VS Code Dark',
    base: 'dark',
    code: 'vs2015',
    swatch: ['#1e1e1e', '#252526', '#007acc'],
  },
  {
    id: 'github-light',
    label: 'GitHub Light',
    base: 'light',
    code: 'github',
    swatch: ['#ffffff', '#f6f8fa', '#0969da'],
  },
  {
    id: 'github-dark',
    label: 'GitHub Dark',
    base: 'dark',
    code: 'github-dark',
    swatch: ['#0d1117', '#151b23', '#4493f8'],
  },
  {
    id: 'dracula',
    label: 'Dracula',
    base: 'dark',
    code: 'dracula',
    swatch: ['#282a36', '#21222c', '#bd93f9'],
  },
  {
    id: 'one-dark',
    label: 'One Dark',
    base: 'dark',
    code: 'atom-one-dark',
    swatch: ['#282c34', '#21252b', '#61afef'],
  },
  {
    id: 'nord',
    label: 'Nord',
    base: 'dark',
    code: 'nord',
    swatch: ['#2e3440', '#292e39', '#88c0d0'],
  },
];

// Code cell colours per highlight.js sheet: background, text, border, line numbers.
export const CODE_VARS = {
  'notepdf-dark': ['#1c212c', '#c8cdda', '#333947', '#9aa0ac'],
  vs: ['#f8f8f8', '#000000', '#e5e5e5', '#237893'],
  vs2015: ['#181818', '#dcdcdc', '#2b2b2b', '#6e7681'],
  github: ['#f6f8fa', '#24292e', '#d0d7de', '#8b949e'],
  'github-dark': ['#151b23', '#c9d1d9', '#30363d', '#6e7681'],
  dracula: ['#21222c', '#f8f8f2', '#44475a', '#6272a4'],
  'atom-one-dark': ['#21252b', '#abb2bf', '#3e4451', '#636d83'],
  nord: ['#3b4252', '#d8dee9', '#4c566a', '#616e88'],
};

// Document style themes: the shape of the text (fonts, headings, quotes,
// tables), chosen apart from the colour theme. 'indigo' is indigo.css alone;
// the others are in media/page-themes/doc-styles.css. `sample` is the menu
// preview's font.
export const DOC_STYLES = [
  { id: 'indigo', label: '기본 (Indigo)', desc: '제목 옆 색 막대 · 색 상자 인용' },
  { id: 'github', label: 'GitHub', desc: '제목 밑줄 · 회색 막대 인용 · 줄무늬 표' },
  { id: 'notion', label: 'Notion', desc: '꾸밈 없는 제목 · 콜아웃 상자 · 넓은 줄 간격' },
  { id: 'academic', label: '학술 논문', desc: '명조체 · 가운데 제목 · 세 줄 표' },
  { id: 'obsidian', label: 'Obsidian', desc: '강조색 제목 · 강조색 코드 · 콜아웃' },
  { id: 'textbook', label: '교안', desc: '색 띠 제목 · 라벨 달린 상자 · 색 머리행 표' },
];

export function styleById(id) {
  return DOC_STYLES.find((s) => s.id === id) ?? DOC_STYLES[0];
}

export function themeById(id) {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
