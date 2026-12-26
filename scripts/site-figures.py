#!/usr/bin/env python3
"""Draws the step figures of the guide pages (assets/img/*.svg), which live in
the hossam-main repository under apps/hossam-md-viewer.

The figures are simplified drawings, not screenshots: window frames, menus and
buttons carry the on-screen labels, and the place to click is marked in red.
Shared figure rules with the other Hossam product sites: accent #E53935,
white numbers in the step circles, 6px window corners, 720px wide.

Run: python3 scripts/site-figures.py <hossam-main>/apps/hossam-md-viewer/assets/img
"""
import sys
from html import escape
from pathlib import Path

if len(sys.argv) != 2 or not Path(sys.argv[1]).is_dir():
    sys.exit('Give the folder of the figures: <hossam-main>/apps/hossam-md-viewer/assets/img')
OUT = Path(sys.argv[1])
W = 720
RED = '#E53935'
FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif'

STYLE = f"""
text{{font-family:{FONT};fill:#1f1f1f}}
.s{{fill:#666}} .w{{fill:#fff}} .lk{{fill:#1a73e8}}
.page{{fill:#ffffff}} .win{{fill:#ffffff;stroke:#c7c7c7}} .bar{{fill:#f1f1f1}}
.ctl{{fill:#f7f7f7;stroke:#bdbdbd}} .pri{{fill:#1a73e8}} .sel{{fill:#dbe7fb}}
.line{{stroke:#d9d9d9}} .ph{{fill:#e6e6e6}} .off{{fill:#bdbdbd}}
.hl{{fill:none;stroke:{RED};stroke-width:3}} .ar{{stroke:{RED};stroke-width:3;fill:none}}
@media (prefers-color-scheme: dark){{
text{{fill:#ececec}} .s{{fill:#a8a8a8}} .lk{{fill:#8ab4f8}}
.page{{fill:#161616}} .win{{fill:#202020;stroke:#4a4a4a}} .bar{{fill:#2b2b2b}}
.ctl{{fill:#2f2f2f;stroke:#555}} .pri{{fill:#3b78e7}} .sel{{fill:#29416a}}
.line{{stroke:#3a3a3a}} .ph{{fill:#3a3a3a}} .off{{fill:#5a5a5a}}
}}
"""


def tw(s, size):
    """Rough text width: wide (Hangul) glyphs ~1em, the rest ~0.58em."""
    return sum(size * (0.98 if ord(c) > 0x1100 else 0.58) for c in s)


def text(x, y, s, size=14, cls='', weight=400, anchor='start'):
    c = f' class="{cls}"' if cls else ''
    w = f' font-weight="{weight}"' if weight != 400 else ''
    a = f' text-anchor="{anchor}"' if anchor != 'start' else ''
    return f'<text x="{x:.0f}" y="{y:.0f}" font-size="{size}"{w}{a}{c}>{escape(s)}</text>'


def rect(x, y, w, h, cls, r=4):
    return f'<rect x="{x:.0f}" y="{y:.0f}" width="{w:.0f}" height="{h:.0f}" rx="{r}" class="{cls}"/>'


def line(x1, y1, x2, y2, cls='line'):
    return f'<path d="M{x1:.0f} {y1:.0f}H{x2:.0f}" class="{cls}"/>' if y1 == y2 else f'<path d="M{x1:.0f} {y1:.0f}V{y2:.0f}" class="{cls}"/>'


def hl(box, pad=4):
    x, y, w, h = box
    return rect(x - pad, y - pad, w + 2 * pad, h + 2 * pad, 'hl', 6)


def num(x, y, n):
    return f'<circle cx="{x:.0f}" cy="{y:.0f}" r="13" fill="{RED}"/><text x="{x:.0f}" y="{y + 5:.0f}" font-size="15" font-weight="700" text-anchor="middle" class="w">{n}</text>'


def mark(box, n, side='left'):
    """Red frame around a box with its step number beside it."""
    x, y, w, h = box
    cx = x - 24 if side == 'left' else x + w + 24
    if side == 'top':
        cx, cy = x + w / 2, y - 24
    else:
        cy = y + h / 2
    return hl(box) + num(cx, cy, n)


def arrow(x1, y1, x2, y2):
    return (f'<path d="M{x1:.0f} {y1:.0f}L{x2:.0f} {y2:.0f}" class="ar"/>'
            f'<circle cx="{x2:.0f}" cy="{y2:.0f}" r="5" fill="{RED}"/>')


def button(x, y, label, cls='ctl', size=14, h=30, w=None):
    w = w or tw(label, size) + 28
    svg = rect(x, y, w, h, cls, 6) + text(x + w / 2, y + h / 2 + size * 0.36, label, size, 'w' if cls == 'pri' else '', anchor='middle')
    return svg, (x, y, w, h)


def toggle(x, y, on):
    knob = x + 25 if on else x + 9
    track = f'<rect x="{x}" y="{y}" width="34" height="18" rx="9" fill="#1a73e8"/>' if on else rect(x, y, 34, 18, 'off', 9)
    return track + f'<circle cx="{knob}" cy="{y + 9}" r="7" fill="#fff"/>', (x, y, 34, 18)


def checkbox(x, y, label, checked=True, size=14):
    box = (f'<rect x="{x}" y="{y}" width="16" height="16" rx="3" fill="#1a73e8"/><path d="M{x + 4} {y + 8}l3 3l6-6" stroke="#fff" stroke-width="2" fill="none"/>'
           if checked else rect(x, y, 16, 16, 'ctl', 3))
    return box + text(x + 24, y + 13, label, size), (x, y, tw(label, size) + 26, 16)


def menu(x, y, items, w=None, row=30, size=14):
    """A drop-down menu. Items are labels, '-' for a separator, or (label, hint).
    Returns the svg and the box of each label row by label."""
    labels = [i if isinstance(i, str) else i[0] for i in items]
    w = w or max(tw(l, size) for l in labels) + 80
    h = sum(9 if l == '-' else row for l in labels) + 8
    svg = [rect(x, y, w, h, 'win', 6)]
    boxes, cy = {}, y + 4
    for item, label in zip(items, labels):
        if label == '-':
            svg.append(line(x + 8, cy + 4, x + w - 8, cy + 4))
            cy += 9
            continue
        svg.append(text(x + 16, cy + row / 2 + 5, label, size))
        if not isinstance(item, str):
            svg.append(text(x + w - 14, cy + row / 2 + 5, item[1], size - 1, 's', anchor='end'))
        boxes[label] = (x + 4, cy + 2, w - 8, row - 4)
        cy += row
    return ''.join(svg), boxes, (x, y, w, h)


def file_icon(x, y, name, ext):
    """A plain document icon with the extension on it and the name below."""
    return (f'<path d="M{x} {y}h30l12 12v40h-42z" class="win"/><path d="M{x + 30} {y}v12h12" class="line" fill="none"/>'
            + text(x + 21, y + 40, ext, 10, 's', 700, 'middle') + text(x + 21, y + 70, name, 13, anchor='middle'))


# ---------- window frames ----------

def win_frame(x, y, w, h, title):
    """Windows 11: title on the left, minimise / maximise / close on the right."""
    r = x + w
    controls = (f'<path d="M{r - 96} {y + 17}h10M{r - 61} {y + 12}h9v9h-9zM{r - 28} {y + 12}l9 9M{r - 19} {y + 12}l-9 9" class="line" fill="none" style="stroke-width:1.5"/>')
    return rect(x, y, w, h, 'win', 6) + text(x + 14, y + 22, title, 13) + controls


def mac_frame(x, y, w, h, title):
    """macOS: three window buttons on the left, title in the middle."""
    dots = ''.join(f'<circle cx="{x + 16 + i * 18}" cy="{y + 16}" r="6" fill="{c}"/>' for i, c in enumerate(['#ff5f57', '#febc2e', '#28c840']))
    return rect(x, y, w, h, 'win', 6) + dots + text(x + w / 2, y + 21, title, 13, weight=600, anchor='middle')


def chrome_frame(x, y, w, h, url, tab='새 탭'):
    """Chrome: one tab and the address bar. Returns svg and the address box."""
    addr = (x + 80, y + 42, w - 140, 28)
    svg = (rect(x, y, w, h, 'win', 6) + rect(x + 1, y + 1, w - 2, 76, 'bar', 6)
           + rect(x + 12, y + 8, 190, 30, 'win', 6) + text(x + 26, y + 28, tab, 12)
           + text(x + 18, y + 62, '←  →  ↻', 14, 's')
           + rect(*addr, 'win', 14) + text(addr[0] + 14, addr[1] + 19, url, 13)
           + rect(x + w - 45, y + 48, 16, 16, 'ctl', 3)
           + ''.join(f'<circle cx="{x + w - 16}" cy="{y + 49 + i * 6}" r="1.6" class="off"/>' for i in range(3)))
    return svg, addr, (x + w - 50, y + 44, 22, 24)


def viewer(x, y, w, h):
    """The viewer page inside Chrome: contents tree on the left, document in the middle."""
    svg, addr, _ = chrome_frame(x, y, w, h, 'chrome-extension://…/viewer.html?file=…', '강의노트.md')
    top = y + 80
    svg += rect(x + 1, top, 150, h - 81, 'bar', 0) + text(x + 14, top + 22, '목차', 12, weight=700)
    for i, t in enumerate(['1. 개요', '2. 데이터', '  2.1 불러오기', '3. 정리']):
        svg += text(x + 14, top + 46 + i * 22, t, 12, 's')
    svg += text(x + 172, top + 32, '강의노트', 20, weight=700)
    for i in range(4):
        svg += rect(x + 172, top + 52 + i * 18, (w - 220) * (0.9 if i % 2 else 0.7), 8, 'ph', 3)
    svg += rect(x + 172, top + 128, w - 210, 44, 'ph', 4)
    return svg, (addr[0], addr[1], 160, addr[3])


# ---------- figures ----------

FIGS = {}


def fig(name, height, alt):
    def wrap(draw):
        FIGS[name] = (height, alt, draw)
        return draw
    return wrap


def store_page(x, y, w, h):
    svg, _, _ = chrome_frame(x, y, w, h, 'chromewebstore.google.com/detail/hossam-md-viewer/…', 'Chrome 웹 스토어')
    svg += rect(x + 30, y + 104, 64, 64, 'ph', 12)
    svg += text(x + 112, y + 128, 'Hossam MD Viewer', 22, weight=700) + text(x + 112, y + 154, '.ipynb · .md 파일을 보여 주고 PDF로 변환', 13, 's')
    return svg


# --- install ---

@fig('install-1-add', 230, '크롬에서 Chrome 웹 스토어의 Hossam MD Viewer 페이지를 열고 오른쪽 위의 「Chrome에 추가」 단추를 누르는 그림')
def _():
    svg = store_page(20, 20, 680, 190)
    b, box = button(548, 108, 'Chrome에 추가', 'pri', h=34)
    return svg + b + mark(box, 1)


@fig('install-2-confirm', 250, '「Hossam MD Viewer을(를) 추가하시겠습니까?」 확인 창에서 「확장 프로그램 추가」 단추를 누르는 그림')
def _():
    svg = store_page(20, 20, 680, 210)
    svg += rect(180, 60, 400, 150, 'win', 8)
    svg += text(204, 96, '“Hossam MD Viewer”을(를) 추가하시겠습니까?', 15, weight=700)
    svg += text(204, 122, '읽기 및 변경 권한이 필요합니다', 13, 's')
    b1, box = button(344, 160, '확장 프로그램 추가', 'pri')
    b2, _ = button(506, 160, '취소', w=62)
    return svg + b1 + b2 + mark(box, 1, 'top')


@fig('install-3-extensions', 150, '크롬 주소창에 chrome://extensions 를 입력하고 Enter 키를 누르는 그림')
def _():
    svg, addr, _ = chrome_frame(20, 20, 680, 110, 'chrome://extensions')
    return svg + mark(addr, 1, 'top') + text(addr[0] + addr[2] - 10, addr[1] + 19, 'Enter ↵', 13, 'lk', 700, 'end')


@fig('install-4-details', 270, '확장 프로그램 화면에서 Hossam MD Viewer 칸의 「세부정보」 단추를 누르는 그림')
def _():
    svg, _, _ = chrome_frame(20, 20, 680, 230, 'chrome://extensions', '확장 프로그램')
    svg += text(44, 126, '확장 프로그램', 20, weight=700) + text(590, 126, '개발자 모드', 13, 's', anchor='end') + toggle(600, 113, False)[0]
    svg += rect(44, 146, 330, 88, 'win', 8) + rect(60, 160, 36, 36, 'ph', 8)
    svg += text(108, 174, 'Hossam MD Viewer  0.1.7', 14, weight=700) + text(108, 194, '.ipynb · .md 파일을 보여 주고 PDF로 변환', 12, 's')
    b1, box = button(60, 204, '세부정보', h=24, size=13)
    b2, _ = button(150, 204, '삭제', h=24, size=13)
    return svg + b1 + b2 + toggle(324, 207, True)[0] + mark(box, 1, 'left')


@fig('install-5-file-access', 330, '세부정보 화면을 아래로 내려 「파일 URL에 대한 액세스 허용」 스위치를 켜는 그림')
def _():
    svg, _, _ = chrome_frame(20, 20, 680, 290, 'chrome://extensions/?id=…', '확장 프로그램')
    svg += text(44, 120, '← Hossam MD Viewer', 17, weight=700)
    rows = [('설명', None), ('버전', None), ('사이트 액세스', None), ('시크릿 모드에서 허용', False), ('파일 URL에 대한 액세스 허용', True), ('확장 프로그램 옵션', None)]
    out = ''
    for i, (label, on) in enumerate(rows):
        ry = 140 + i * 28
        out += line(44, ry + 24, 676, ry + 24) + text(44, ry + 18, label, 14)
        if on is not None:
            t, box = toggle(630, ry + 4, on)
            out += t
            if on:
                out += mark((40, ry, 634, 24), 1)
    return svg + out


def popup(x, y, auto=True, web=False):
    """The extension popup. Returns svg and the boxes of its two switches."""
    svg = rect(x, y, 300, 214, 'win', 8) + rect(x + 14, y + 14, 30, 30, 'ph', 7)
    svg += text(x + 54, y + 28, 'Hossam MD Viewer', 14, weight=700) + text(x + 54, y + 44, 'NotePDF 테마 뷰어 · PDF 변환', 11, 's')
    svg += button(x + 14, y + 56, '파일 열기', w=272, h=28)[0]
    t1, b1 = toggle(x + 252, y + 102, auto)
    t2, b2 = toggle(x + 252, y + 146, web)
    svg += text(x + 14, y + 112, '파일 자동으로 열기', 13, weight=700) + text(x + 14, y + 128, 'file:// 의 .ipynb · .md 를 뷰어로 엽니다', 10, 's') + t1
    svg += text(x + 14, y + 156, '웹 주소의 파일도 자동으로 열기', 13, weight=700) + text(x + 14, y + 172, 'http · https 의 .ipynb · .md 를 뷰어로 엽니다', 10, 's') + t2
    svg += text(x + 14, y + 200, '환경 설정 열기', 12, 'lk')
    return svg, (x + 8, y + 98, 284, 34), (x + 8, y + 142, 284, 34)


@fig('install-6-popup', 360, '주소창 오른쪽의 「확장 프로그램」 단추에서 Hossam MD Viewer를 눌러 팝업을 열고 「파일 자동으로 열기」가 켜져 있는지 보는 그림')
def _():
    svg, _, ext = chrome_frame(20, 20, 680, 320, '')
    p, auto, _ = popup(380, 124)
    tip = text(ext[0] + ext[2] / 2, ext[1] + 44, '확장 프로그램', 11, 's', anchor='middle')
    return svg + mark(ext, 1, 'top') + tip + p + mark(auto, 2, 'left')


@fig('install-7-drop', 330, '내 컴퓨터의 .md 파일을 크롬 창으로 끌어다 놓으면 주소가 chrome-extension:// 으로 시작하는 뷰어 화면이 열리는 그림')
def _():
    svg = file_icon(40, 140, '강의노트.md', '.md') + arrow(96, 166, 176, 166)
    v, url = viewer(190, 20, 510, 290)
    return svg + v + mark(url, 1, 'top')


@fig('install-8-web', 260, '팝업에서 「웹 주소의 파일도 자동으로 열기」 스위치를 켜는 그림')
def _():
    p, _, web = popup(210, 24, web=True)
    return p + mark(web, 1, 'left')


@fig('install-9-permission', 210, '크롬이 웹사이트 접근 권한을 묻는 창에서 「허용」 단추를 누르는 그림')
def _():
    svg = rect(160, 20, 400, 170, 'win', 8)
    svg += text(184, 56, '“Hossam MD Viewer”에서 다음을 요청합니다', 15, weight=700)
    svg += text(184, 86, '· 모든 웹사이트에서 사용자의 데이터 읽기 및 변경', 13, 's')
    b1, box = button(390, 140, '허용', 'pri', w=70)
    b2, _ = button(470, 140, '거부', w=70)
    return svg + b1 + b2 + mark(box, 1, 'left')


# --- Windows 11 ---

def explorer(x, y, w, h, files, selected=None):
    """File Explorer with a command bar and a row of file icons."""
    svg = win_frame(x, y, w, h, '파일 탐색기')
    svg += line(x, y + 70, x + w, y + 70)
    for label, lx in [('+ 새로 만들기', 14), ('잘라내기', 130), ('복사', 200), ('↑↓ 정렬', 260), ('☰ 보기', 330), ('…', 410)]:
        svg += text(x + lx, y + 56, label, 13)
    for i, (name, ext) in enumerate(files):
        fx = x + 40 + i * 110
        if name == selected:
            svg += rect(fx - 22, y + 86, 86, 100, 'sel', 4)
        svg += file_icon(fx, y + 94, name, ext)
    return svg, {'보기': (x + 326, y + 40, 60, 22)}


@fig('win-0-extensions', 360, '파일 탐색기 위쪽의 「보기」 → 「표시」 → 「파일 확장명」을 차례로 누르는 그림')
def _():
    svg, boxes = explorer(20, 20, 680, 320, [('강의노트.md', '.md'), ('실습.ipynb', '.ipynb')])
    m1, b1, _ = menu(346, 84, ['큰 아이콘', '보통 아이콘', '자세히', '-', ('표시', '›')], w=150)
    m2, b2, _ = menu(500, 176, ['탐색 창', '세부 정보 창', '항목 확인란', '✓ 파일 확장명', '숨긴 항목'], w=170)
    return svg + mark(boxes['보기'], 1, 'top') + m1 + mark(b1['표시'], 2, 'left') + m2 + mark(b2['✓ 파일 확장명'], 3, 'right')


def context_menu(name, ext):
    svg, _ = explorer(20, 20, 680, 340, [(name, ext)], selected=name)
    m1, b1, _ = menu(170, 120, ['열기', ('연결 프로그램', '›'), '-', '경로로 복사', '속성', '-', '추가 옵션 표시'], w=190)
    m2, b2, _ = menu(366, 150, ['메모장', '-', '다른 앱 선택'], w=170)
    return svg + m1 + mark(b1['연결 프로그램'], 1, 'left') + m2 + mark(b2['다른 앱 선택'], 2, 'right')


@fig('win-1-open-with', 380, '.md 파일을 마우스 오른쪽 단추로 누르고 「연결 프로그램」 → 「다른 앱 선택」을 누르는 그림')
def _():
    return context_menu('강의노트.md', '.md')


def app_picker(ext, chrome=True, default_button=False):
    """The Windows 11 「다른 앱 선택」 dialog."""
    x, y, w, h = 130, 20, 460, 360
    svg = win_frame(x, y, w, h, '') + text(x + 24, y + 56, f'이 {ext} 파일을 열 앱 선택', 17, weight=700)
    svg += text(x + 24, y + 84, '추천 앱', 12, 's')
    apps = ['메모장', 'Google Chrome', 'Microsoft Edge'] if chrome else ['메모장', 'Microsoft Edge', 'WordPad']
    boxes = {}
    for i, a in enumerate(apps):
        ay = y + 96 + i * 40
        if a == 'Google Chrome':
            svg += rect(x + 20, ay, w - 40, 34, 'sel', 4)
        svg += rect(x + 32, ay + 7, 20, 20, 'ph', 4) + text(x + 64, ay + 22, a, 14)
        boxes[a] = (x + 20, ay, w - 40, 34)
    svg += text(x + 24, y + 244, 'PC에서 앱 선택', 13, 'lk')
    boxes['pc'] = (x + 20, y + 230, 110, 20)
    if default_button:
        b, boxes['ok'] = button(x + w - 140, y + h - 54, '기본값 설정', 'pri', w=116)
        svg += b
    else:
        b1, boxes['ok'] = button(x + w - 236, y + h - 54, '항상', 'pri', w=104)
        b2, _ = button(x + w - 124, y + h - 54, '한 번만', w=104)
        svg += b1 + b2
    return svg, boxes


@fig('win-2-always', 400, '「다른 앱 선택」 창에서 「Google Chrome」을 고르고 「항상」 단추를 누르는 그림')
def _():
    svg, b = app_picker('.md')
    return svg + mark(b['Google Chrome'], 1, 'left') + mark(b['ok'], 2, 'left')


@fig('win-3-find', 400, '앱 목록에 Google Chrome이 없을 때 「PC에서 앱 선택」을 누르는 그림')
def _():
    svg, b = app_picker('.md', chrome=False)
    return svg + mark(b['pc'], 1, 'left')


@fig('win-4-chrome-exe', 360, '파일 고르기 창에서 C:\\Program Files\\Google\\Chrome\\Application 폴더로 가서 chrome.exe 를 고르고 「열기」를 누르는 그림')
def _():
    x, y, w, h = 40, 20, 640, 320
    svg = win_frame(x, y, w, h, '연결 프로그램...')
    addr = (x + 16, y + 40, w - 32, 28)
    svg += rect(*addr, 'ctl', 4) + text(addr[0] + 10, addr[1] + 19, 'C:\\Program Files\\Google\\Chrome\\Application', 13)
    files = ['130.0.0.0', 'chrome.exe', 'chrome_proxy.exe']
    for i, f in enumerate(files):
        fy = y + 92 + i * 32
        if f == 'chrome.exe':
            svg += rect(x + 16, fy, w - 32, 28, 'sel', 4)
            exe = (x + 16, fy, w - 32, 28)
        svg += text(x + 40, fy + 19, f, 13)
    svg += text(x + 16, y + h - 52, '파일 이름:', 13) + rect(x + 96, y + h - 70, 300, 28, 'ctl', 4) + text(x + 106, y + h - 51, 'chrome.exe', 13)
    b1, ok = button(x + w - 200, y + h - 48, '열기', 'pri', w=86)
    b2, _ = button(x + w - 104, y + h - 48, '취소', w=86)
    return svg + mark(addr, 1, 'top') + mark(exe, 2, 'left') + b1 + b2 + mark(ok, 3, 'left')


@fig('win-5-ipynb', 380, '.ipynb 파일도 마우스 오른쪽 단추로 누르고 「연결 프로그램」 → 「다른 앱 선택」을 누르는 그림')
def _():
    return context_menu('실습.ipynb', '.ipynb')


def settings_frame():
    x, y, w, h = 20, 20, 680, 340
    svg = win_frame(x, y, w, h, '설정')
    nav = ['홈', '시스템', 'Bluetooth 및 장치', '네트워크 및 인터넷', '개인 설정', '앱', '계정']
    boxes = {}
    for i, n in enumerate(nav):
        ny = y + 50 + i * 34
        if n == '앱':
            svg += rect(x + 10, ny, 170, 30, 'sel', 4)
        svg += text(x + 24, ny + 20, n, 13)
        boxes[n] = (x + 10, ny, 170, 30)
    return svg, boxes


@fig('win-6-settings', 380, '설정 창에서 왼쪽의 「앱」을 누르고 오른쪽의 「기본 앱」을 누르는 그림')
def _():
    svg, boxes = settings_frame()
    svg += text(240, 82, '앱', 22, weight=700)
    items = {}
    for i, n in enumerate(['설치된 앱', '고급 앱 설정', '기본 앱', '시작 프로그램']):
        iy = 100 + i * 50
        svg += rect(240, iy, 440, 44, 'ctl', 6) + text(260, iy + 27, n, 14) + text(660, iy + 27, '›', 16, 's', anchor='end')
        items[n] = (240, iy, 440, 44)
    return svg + mark(boxes['앱'], 1, 'right') + mark(items['기본 앱'], 2, 'right')


@fig('win-7-default-type', 380, '「기본 앱」 화면의 「파일 형식 또는 링크 형식의 기본값 설정」 입력란에 .md 를 입력하고 아래 나온 .md 항목을 누르는 그림')
def _():
    svg, _ = settings_frame()
    svg += text(240, 82, '앱  ›  기본 앱', 20, weight=700)
    svg += text(240, 116, '파일 형식 또는 링크 형식의 기본값 설정', 13)
    field = (240, 126, 420, 30)
    svg += rect(*field, 'ctl', 4) + text(252, 146, '.md', 14)
    row = (240, 172, 420, 52)
    svg += rect(*row, 'ctl', 6) + text(260, 194, '.md', 14, weight=700) + text(260, 212, '메모장', 12, 's') + text(640, 202, '↗', 14, 's', anchor='end')
    return svg + mark(field, 1, 'right') + mark(row, 2, 'left')


@fig('win-8-set-default', 400, '앱 고르기 창에서 「Google Chrome」을 고르고 「기본값 설정」 단추를 누르는 그림')
def _():
    svg, b = app_picker('.md', default_button=True)
    return svg + mark(b['Google Chrome'], 1, 'left') + mark(b['ok'], 2, 'left')


def double_click_done():
    svg = file_icon(40, 130, '강의노트.md', '.md') + text(61, 230, '두 번 클릭', 13, 'lk', 700, 'middle') + arrow(96, 156, 176, 156)
    v, url = viewer(190, 20, 510, 300)
    return svg + v + mark(url, 1, 'top')


fig('win-9-done', 340, '파일 탐색기에서 .md 파일을 두 번 누르면 크롬에 주소가 chrome-extension:// 으로 시작하는 뷰어 화면이 열리는 그림')(double_click_done)


# --- macOS ---

def mac_menubar(items):
    svg = rect(0, 0, W, 28, 'bar', 0) + '<circle cx="18" cy="14" r="6" class="off"/>'
    boxes, x = {}, 40
    for i, it in enumerate(items):
        weight = 700 if i == 0 else 400
        svg += text(x, 19, it, 13, weight=weight)
        boxes[it] = (x - 6, 3, tw(it, 13) + 12, 22)
        x += tw(it, 13) + 46
    return svg, boxes


@fig('mac-0-settings', 300, '메뉴 막대의 「Finder」 → 「설정…」을 누르는 그림')
def _():
    svg, boxes = mac_menubar(['Finder', '파일', '편집', '보기', '이동', '윈도우', '도움말'])
    m, b, _ = menu(34, 34, ['Finder에 관하여', '-', ('설정…', '⌘,'), '-', '휴지통 비우기…', '-', 'Finder 가리기'], w=230)
    return svg + mark(boxes['Finder'], 1, 'right') + m + mark(b['설정…'], 2, 'right')


@fig('mac-1-show-ext', 260, 'Finder 설정 창의 「고급」 탭에서 「모든 파일 확장자 보기」에 체크하는 그림')
def _():
    x, y, w, h = 160, 20, 400, 220
    svg = mac_frame(x, y, w, h, '고급')
    tabs = {}
    for i, t in enumerate(['일반', '태그', '사이드바', '고급']):
        tx = x + 60 + i * 80
        if t == '고급':
            svg += rect(tx - 10, y + 36, 70, 40, 'sel', 6)
        svg += rect(tx + 14, y + 42, 22, 16, 'ph', 4) + text(tx + 25, y + 72, t, 11, anchor='middle')
        tabs[t] = (tx - 10, y + 36, 70, 40)
    c, cb = checkbox(x + 30, y + 104, '모든 파일 확장자 보기', True, 13)
    c2, _ = checkbox(x + 30, y + 134, '확장자를 변경하기 전에 경고 보기', False, 13)
    return svg + mark(tabs['고급'], 1, 'right') + c + mark(cb, 2, 'left') + c2


def finder(name, ext):
    x, y, w, h = 20, 50, 680, 230
    svg = mac_frame(x, y, w, h, '다운로드') + rect(x + 1, y + 32, 140, h - 33, 'bar', 0)
    for i, s in enumerate(['최근 항목', '응용 프로그램', '데스크탑', '다운로드']):
        svg += text(x + 14, y + 58 + i * 24, s, 12, 's')
    fx = x + 400
    svg += rect(fx - 22, y + 50, 86, 100, 'sel', 4) + file_icon(fx, y + 58, name, ext)
    return svg, (fx - 22, y + 50, 86, 100)


def get_info_step(name, ext):
    menubar, boxes = mac_menubar(['Finder', '파일', '편집', '보기', '이동', '윈도우', '도움말'])
    svg, file_box = finder(name, ext)
    m, b, _ = menu(boxes['파일'][0], 34, ['새로운 Finder 윈도우', '-', ('정보 가져오기', '⌘I'), '이름 변경'], w=220)
    return menubar + svg + mark(file_box, 1, 'left') + mark(boxes['파일'], 2, 'right') + m + mark(b['정보 가져오기'], 3, 'right')


@fig('mac-2-get-info', 300, 'Finder에서 .md 파일을 누르고 메뉴 막대의 「파일」 → 「정보 가져오기」(⌘I)를 누르는 그림')
def _():
    return get_info_step('강의노트.md', '.md')


def info_window(app, ext='.md'):
    x, y, w, h = 200, 20, 320, 340
    svg = mac_frame(x, y, w, h, f'강의노트{ext} 정보')
    svg += text(x + 20, y + 58, '▸ 일반:', 13, weight=700) + text(x + 20, y + 84, '▸ 추가 정보:', 13, weight=700) + text(x + 20, y + 110, '▸ 이름 및 확장자:', 13, weight=700)
    svg += text(x + 20, y + 140, '▾ 다음으로 열기:', 13, weight=700)
    pop = (x + 30, y + 152, 260, 28)
    svg += rect(*pop, 'ctl', 6) + text(pop[0] + 12, pop[1] + 19, app, 13) + text(pop[0] + pop[2] - 12, pop[1] + 19, '▾', 12, 's', anchor='end')
    svg += text(x + 30, y + 206, f'이 응용 프로그램으로 모든 {ext} 문서를', 11, 's') + text(x + 30, y + 222, '열려면 이 설정을 사용하십시오.', 11, 's')
    b, change = button(x + 30, y + 236, '모두 변경…', w=110, h=28, size=13)
    svg += b + text(x + 20, y + 300, '▸ 미리보기:', 13, weight=700)
    return svg, pop, change, (x, y)


@fig('mac-3-open-with', 400, '정보 창의 「다음으로 열기:」에서 팝업 메뉴를 열고 「Google Chrome」을 고르는 그림')
def _():
    svg, pop, _, _ = info_window('텍스트 편집기')
    m, b, _ = menu(pop[0], pop[1] + 32, ['텍스트 편집기 (기본)', '-', 'Google Chrome', 'Visual Studio Code', '-', 'App Store…', '기타…'], w=260)
    return svg + mark(pop, 1, 'left') + m + mark(b['Google Chrome'], 2, 'right')


@fig('mac-4-other', 340, 'Google Chrome이 목록에 없을 때 「기타…」를 눌러 「응용 프로그램」 폴더의 「Google Chrome」을 고르고 「추가」를 누르는 그림')
def _():
    x, y, w, h = 80, 20, 560, 300
    svg = mac_frame(x, y, w, h, '') + rect(x + 1, y + 32, 140, h - 33, 'bar', 0)
    side = (x + 8, y + 70, 126, 24)
    svg += text(x + 14, y + 62, '즐겨찾기', 11, 's') + rect(*side, 'sel', 4) + text(x + 16, y + 87, '응용 프로그램', 13)
    apps = ['App Store', 'Google Chrome', 'Safari', '텍스트 편집기']
    for i, a in enumerate(apps):
        ay = y + 46 + i * 30
        if a == 'Google Chrome':
            svg += rect(x + 150, ay, w - 166, 26, 'sel', 4)
            chrome = (x + 150, ay, w - 166, 26)
        svg += text(x + 166, ay + 18, a, 13)
    b1, add = button(x + w - 100, y + h - 46, '추가', 'pri', w=80)
    b2, _ = button(x + w - 190, y + h - 46, '취소', w=80)
    return svg + mark(side, 1, 'left') + mark(chrome, 2, 'right') + b1 + b2 + mark(add, 3, 'top')


@fig('mac-5-change-all', 380, '「다음으로 열기:」가 Google Chrome으로 바뀐 것을 보고 「모두 변경…」 단추를 누르는 그림')
def _():
    svg, _, change, _ = info_window('Google Chrome')
    return svg + mark(change, 1, 'left')


@fig('mac-6-continue', 230, '「모든 .md 문서를 Google Chrome 응용 프로그램으로 열겠습니까?」처럼 묻는 창에서 「계속」을 누르는 그림')
def _():
    x, y, w, h = 190, 20, 340, 190
    svg = rect(x, y, w, h, 'win', 10) + rect(x + w / 2 - 24, y + 18, 48, 48, 'ph', 10)
    svg += text(x + w / 2, y + 92, '모든 .md 문서를 응용 프로그램', 14, weight=700, anchor='middle')
    svg += text(x + w / 2, y + 112, '“Google Chrome”(으)로 여시겠습니까?', 14, weight=700, anchor='middle')
    b1, _ = button(x + 20, y + 142, '취소', w=144)
    b2, ok = button(x + 176, y + 142, '계속', 'pri', w=144)
    return svg + b1 + b2 + mark(ok, 1, 'right')


@fig('mac-7-ipynb', 300, 'Finder에서 .ipynb 파일도 누르고 「파일」 → 「정보 가져오기」(⌘I)를 누르는 그림')
def _():
    return get_info_step('실습.ipynb', '.ipynb')


fig('mac-8-done', 340, 'Finder에서 .md 파일을 두 번 누르면 크롬에 주소가 chrome-extension:// 으로 시작하는 뷰어 화면이 열리는 그림')(double_click_done)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (height, alt, draw) in FIGS.items():
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {height}" width="{W}" height="{height}" role="img">'
               f'<title>{escape(alt)}</title><style>{STYLE}</style>'
               f'{rect(0, 0, W, height, "page", 6)}{draw()}</svg>\n')
        (OUT / f'{name}.svg').write_text(svg, encoding='utf-8')
    print(f'{len(FIGS)} figures -> {OUT}')


if __name__ == '__main__':
    main()
