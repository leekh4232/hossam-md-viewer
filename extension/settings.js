// Settings kept in chrome.storage.local, shared by the popup, the options
// page and the viewer. Names and defaults follow NotePDF's notepdf.* settings
// where one exists.
export const DEFAULTS = {
  // general
  autoOpen: true, // open file:// .ipynb / .md in the viewer
  // view
  theme: 'light', // a theme id from themes.js
  docStyle: 'indigo', // a DOC_STYLES id from themes.js
  baseFontSize: 18, // root font size in px; the body text is 0.875 of it
  codeFontSize: 16, // code cells and fenced blocks, px at the original size
  fontScale: 1, // the −/원본/+ buttons; 1 = baseFontSize
  docWidth: 860, // document column at the original size, px
  widthMode: 'normal', // normal (docWidth) | wide (wideWidth) | full (the whole pane)
  wideWidth: 1200,
  bodyFontFamily: '',
  codeFontFamily: '',
  showLineNumbers: 'auto', // auto | on | off
  tableNowrap: 'first', // first | all | none
  tocDepth: 6, // deepest heading level in the outline
  leftOpen: true, // outline sidebar
  rightOpen: true, // minimap and bookmarks
  rightTab: 'minimap', // minimap | bookmarks
  leftWidth: 272, // outline sidebar width, dragged by its edge
  rightWidth: 120, // minimap width
  liveReload: true, // re-render when the file changes
  watchDropped: true, // also watch files opened by drop or the file picker
  watchImages: true, // also watch the image files a Markdown document links
  pollSeconds: 1,
  // notebook
  hideCodeCells: false,
  hideOutputs: false,
  excludeCellTags: '', // comma separated
  breakBeforeTags: '', // comma separated
  // PDF
  pdfLook: 'notepdf', // notepdf | screen
  pdfPageSize: 'A4',
  pdfPageOrientation: 'portrait',
  pdfPageMargin: 48, // px
  pageBreakBefore: 'none', // none | h1 | h1-h2
  headerText: '{file}',
  footerText: '{page} / {total}',
  headerAlign: 'right',
  footerAlign: 'right',
  headerFooterFontSize: 10, // px
  outputFileName: '{name}',
  saveAs: false, // ask where to save every time
  // password
  pdfPassword: '', // default / remembered password
  ownerPassword: '', // '' = same as the password
  pdfPermissions: ['annot-forms'], // print | copy | modify | annot-forms
};

// Paper sizes in millimetres as [short edge, long edge] (NotePDF paper.ts).
const px = (s, l) => [(s * 25.4) / 96, (l * 25.4) / 96];
export const PAPER_SIZES = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  B4: [257, 364],
  B5: [182, 257],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
  Widescreen: [190.5, 338.7],
  iPadPro13: px(1032, 1376),
  iPadPro11: px(834, 1210),
  iPadAir13: px(1024, 1366),
  iPad11: px(820, 1180),
  iPadMini: px(744, 1133),
  GalaxyTabS11: px(800, 1280),
  GalaxyTabS11Ultra: px(924, 1480),
};

const opts = (pairs) => pairs.map(([value, label]) => ({ value, label }));

// The options page is built from this list. Each section groups fields;
// `type` decides the control and the stored value's type.
export const SCHEMA = [
  {
    id: 'view',
    title: '보기',
    fields: [
      { key: 'theme', label: '기본 색상 테마', type: 'theme' },
      { key: 'docStyle', label: '기본 스타일 테마', type: 'docStyle', help: '글꼴 · 제목 · 인용 · 표의 모양. 색상 테마와 따로 고르며 PDF에도 그대로 들어갑니다' },
      { key: 'baseFontSize', label: '기본 글자 크기', type: 'number', min: 10, max: 28, step: 1, unit: 'px', help: '문서의 모든 글자가 이 값에 비례합니다. 본문은 이 값의 0.875배(18px → 15.75px)입니다. PDF는 이보다 2px 작게(16px → 본문 14px) 만듭니다' },
      { key: 'codeFontSize', label: '코드 글자 크기', type: 'number', min: 9, max: 24, step: 0.5, unit: 'px', help: '노트북 코드 셀과 마크다운 코드 블록의 글자 크기. 글자 크기 −/+ 를 따르고, PDF는 이보다 2px 작게 만듭니다' },
      { key: 'docWidth', label: '기본 폭', type: 'number', min: 560, max: 1600, step: 20, unit: 'px', help: '본문 폭이 기본일 때 본문 줄의 최대 길이. 글자 크기 −/+ 를 누르면 함께 늘고 줄어듭니다' },
      { key: 'widthMode', label: '본문 폭', type: 'select', options: opts([['normal', '기본'], ['wide', '와이드'], ['full', '가득 채움']]), help: '툴바의 폭 단추로 바꾼 값도 여기에 저장됩니다. PDF는 용지 폭을 따릅니다' },
      { key: 'wideWidth', label: '와이드 폭', type: 'number', min: 800, max: 2400, step: 20, unit: 'px', help: '본문 폭을 와이드로 골랐을 때의 최대 폭' },
      { key: 'bodyFontFamily', label: '본문 글꼴', type: 'text', placeholder: '"Pretendard", "Noto Sans KR", sans-serif', help: 'CSS font-family 값. 비우면 테마 글꼴(Noto Sans KR)' },
      { key: 'codeFontFamily', label: '코드 글꼴', type: 'text', placeholder: '"JetBrains Mono", "D2Coding", monospace', help: '코드 셀 · 출력 · 인라인 코드의 글꼴. 비우면 테마 글꼴(D2Coding · Menlo)' },
      { key: 'showLineNumbers', label: '코드 줄 번호', type: 'select', options: opts([['auto', '테마 기본값'], ['on', '항상 표시'], ['off', '숨김']]) },
      { key: 'tableNowrap', label: '표 셀 줄바꿈 막기', type: 'select', options: opts([['first', '첫 열만 한 줄'], ['all', '모든 셀 한 줄'], ['none', '줄바꿈 허용']]) },
      { key: 'tocDepth', label: '목차에 보일 제목 수준', type: 'select', options: opts([[1, '1수준까지'], [2, '2수준까지'], [3, '3수준까지'], [4, '4수준까지'], [5, '5수준까지'], [6, '6수준까지 (전체)']]) },
      { key: 'leftOpen', label: '목차 사이드바 열기', type: 'toggle', help: '툴바 단추로 바꾼 상태도 여기에 저장됩니다' },
      { key: 'rightOpen', label: '미니맵 · 북마크 사이드바 열기', type: 'toggle' },
      { key: 'liveReload', label: '파일이 바뀌면 자동으로 다시 그리기', type: 'toggle', help: '끄면 아래 두 감시도 함께 멈춥니다' },
      { key: 'watchDropped', label: '끌어다 놓은 파일도 감시', type: 'toggle', help: '끌어다 놓거나 파일 열기로 연 파일도 바뀌면 다시 그립니다' },
      { key: 'watchImages', label: '그림 파일도 감시', type: 'toggle', help: '문서가 링크한 그림(png · jpg · svg 등)만 바뀌어도 다시 그립니다. 그림이 많으면 끄는 편이 가볍습니다' },
      { key: 'pollSeconds', label: '파일 확인 간격', type: 'number', min: 0.5, max: 10, step: 0.5, unit: '초' },
    ],
  },
  {
    id: 'notebook',
    title: '노트북',
    fields: [
      { key: 'hideCodeCells', label: '코드 셀 숨기기', type: 'toggle', help: '코드는 빼고 출력만 보입니다' },
      { key: 'hideOutputs', label: '셀 출력 숨기기', type: 'toggle', help: '텍스트 · 표 · 그림 출력을 모두 뺍니다' },
      { key: 'excludeCellTags', label: '뺄 셀 태그', type: 'text', placeholder: 'hide, answer', help: '이 메타데이터 태그가 달린 셀은 통째로 뺍니다. 쉼표로 구분' },
      { key: 'breakBeforeTags', label: '새 쪽을 시작할 셀 태그', type: 'text', placeholder: 'pagebreak', help: '이 태그가 달린 셀은 PDF에서 새 쪽에서 시작합니다. 쉼표로 구분' },
    ],
  },
  {
    id: 'pdf',
    title: 'PDF',
    fields: [
      { key: 'pdfLook', label: 'PDF 모양', type: 'select', options: opts([['notepdf', 'NotePDF 기본 (흰 종이 · Orca Light 색상)'], ['screen', '지금 화면의 색상 테마']]) },
      { key: 'pdfPageSize', label: '용지 크기', type: 'select', options: opts(Object.keys(PAPER_SIZES).map((k) => [k, k])) },
      { key: 'pdfPageOrientation', label: '용지 방향', type: 'select', options: opts([['portrait', '세로'], ['landscape', '가로']]) },
      { key: 'pdfPageMargin', label: '페이지 여백', type: 'number', min: 0, max: 150, step: 2, unit: 'px', help: '네 변 공통. 48px = 0.5in' },
      { key: 'pageBreakBefore', label: '새 쪽을 시작할 제목', type: 'select', options: opts([['none', '나누지 않음'], ['h1', '1수준 제목'], ['h1-h2', '1 · 2수준 제목']]) },
      { key: 'headerText', label: '머릿말', type: 'text', placeholder: '{file}', help: '자리표시자 {file} {date} {page} {total}. 비우면 없음.' },
      { key: 'headerAlign', label: '머릿말 위치', type: 'select', options: opts([['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']]) },
      { key: 'footerText', label: '꼬릿말', type: 'text', placeholder: '{page} / {total}', help: '자리표시자 {file} {date} {page} {total}. 비우면 없음' },
      { key: 'footerAlign', label: '꼬릿말 위치', type: 'select', options: opts([['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']]) },
      { key: 'headerFooterFontSize', label: '머릿말 · 꼬릿말 글자 크기', type: 'number', min: 6, max: 20, step: 1, unit: 'px' },
      { key: 'outputFileName', label: 'PDF 파일 이름', type: 'text', placeholder: '{name}', help: '확장자를 뺀 이름. 자리표시자 {name}(원본 이름) {date}(YYYY-MM-DD)' },
      { key: 'saveAs', label: '저장할 때마다 위치 묻기', type: 'toggle', help: '끄면 다운로드 폴더에 바로 저장하고, 같은 이름이 있으면 번호를 붙입니다' },
    ],
  },
  {
    id: 'password',
    title: '비밀번호',
    fields: [
      { key: 'pdfPassword', label: '기본 비밀번호', type: 'password', help: '비밀번호 PDF를 만들 때 미리 채워 둡니다. 비우면 매번 입력합니다. 이 브라우저에 평문으로 저장됩니다' },
      { key: 'ownerPassword', label: '소유자 비밀번호', type: 'password', help: '아래에서 막은 작업을 모두 풀 수 있는 비밀번호. 비우면 열기 비밀번호와 같습니다' },
      {
        key: 'pdfPermissions',
        label: '허용할 작업',
        type: 'checks',
        options: opts([['annot-forms', '메모 · 양식 입력'], ['print', '인쇄'], ['copy', '글자 복사'], ['modify', '편집']]),
        help: '기본값은 NotePDF와 같이 메모 · 양식 입력만 허용',
      },
    ],
  },
  {
    id: 'general',
    title: '일반',
    fields: [
      { key: 'autoOpen', label: '파일 자동으로 열기', type: 'toggle', help: 'file:// 의 .ipynb · .md 를 이 뷰어로 엽니다. 끄면 웹 주소의 파일도 자동으로 열지 않습니다' },
      {
        key: 'webAccess',
        label: '웹 주소의 파일도 자동으로 열기',
        type: 'webAccess',
        help: 'http · https 주소의 .ipynb · .md 가운데 글자로 보이는 파일을 이 뷰어로 엽니다. 켤 때 크롬이 웹사이트 접근 권한을 묻습니다',
      },
    ],
  },
];

// The optional host permission behind "웹 주소의 파일도 자동으로 열기". The
// permission itself is the setting, so the switch can never disagree with it.
export const WEB_ACCESS = { origins: ['http://*/*', 'https://*/*'] };

// Ties a switch (popup or options page) to the permission. Turning it on asks
// Chrome inside the click, as Chrome requires; a refusal leaves it off. It
// also follows changes made elsewhere (the other page, chrome://extensions).
export function bindWebAccess(box, onChange) {
  const show = async () => (box.checked = await chrome.permissions.contains(WEB_ACCESS));
  void show();
  chrome.permissions.onAdded.addListener(show);
  chrome.permissions.onRemoved.addListener(show);
  box.addEventListener('change', async () => {
    if (box.checked) box.checked = await chrome.permissions.request(WEB_ACCESS);
    else await chrome.permissions.remove(WEB_ACCESS);
    onChange?.();
  });
}

export async function loadSettings() {
  return chrome.storage.local.get(DEFAULTS);
}

export function saveSettings(values) {
  return chrome.storage.local.set(values);
}

export function splitTags(text) {
  return String(text || '')
    .split(/[,\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

// A name or path from an address. A stray "%" ("100%.md") and escapes in
// another encoding than UTF-8 stay as they are written.
export function decodePath(text) {
  return text.replace(/(?:%[\da-f]{2})+/gi, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return escapes;
    }
  });
}
