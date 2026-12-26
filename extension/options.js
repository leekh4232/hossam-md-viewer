// Options page, built from SCHEMA. Every change is saved at once; open
// viewers pick it up through chrome.storage.onChanged.
import { DEFAULTS, SCHEMA, WEB_ACCESS, bindWebAccess, loadSettings, saveSettings } from './settings.js';
import { THEMES, DOC_STYLES } from './themes.js';

const form = document.getElementById('form');
const nav = document.getElementById('nav');
let settings = await loadSettings();

const manifest = chrome.runtime.getManifest();
document.getElementById('about-version').textContent = `v${manifest.version}`;
document.getElementById('about-desc').textContent = manifest.description;

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function control(field) {
  const value = settings[field.key];
  const id = `f-${field.key}`;
  switch (field.type) {
    case 'toggle':
      return `<input class="switch" type="checkbox" id="${id}" ${value ? 'checked' : ''} />`;
    case 'webAccess': // checked from the permission in bindWebAccess
      return `<input class="switch" type="checkbox" id="${id}" />`;
    case 'number':
      return `<input type="number" id="${id}" min="${field.min}" max="${field.max}" step="${field.step}" value="${esc(value)}" /><span class="unit">${field.unit ?? ''}</span>`;
    case 'text':
      return `<input type="text" id="${id}" value="${esc(value)}" placeholder="${esc(field.placeholder ?? '')}" spellcheck="false" />`;
    case 'password':
      return `<input type="password" id="${id}" value="${esc(value)}" autocomplete="new-password" /><button type="button" class="reveal" data-for="${id}">보기</button>`;
    case 'select':
      return `<select id="${id}">${field.options
        .map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value) ? 'selected' : ''}>${esc(o.label)}</option>`)
        .join('')}</select>`;
    case 'theme':
      return `<select id="${id}">${['light', 'dark']
        .map(
          (base) =>
            `<optgroup label="${base === 'light' ? '라이트' : '다크'}">${THEMES.filter((t) => t.base === base)
              .map((t) => `<option value="${t.id}" ${t.id === value ? 'selected' : ''}>${t.label}</option>`)
              .join('')}</optgroup>`
        )
        .join('')}</select>`;
    case 'docStyle':
      return `<select id="${id}">${DOC_STYLES.map((s) => `<option value="${s.id}" ${s.id === value ? 'selected' : ''}>${s.label}</option>`).join('')}</select>`;
    case 'checks':
      return `<div class="checks" id="${id}">${field.options
        .map((o) => `<label><input type="checkbox" value="${o.value}" ${value.includes(o.value) ? 'checked' : ''} /> ${esc(o.label)}</label>`)
        .join('')}</div>`;
    default:
      return '';
  }
}

function render() {
  nav.innerHTML = SCHEMA.map((s) => `<a href="#${s.id}" data-id="${s.id}">${s.title}</a>`).join('');
  form.innerHTML = SCHEMA.map(
    (s) =>
      `<section id="${s.id}"><h2>${s.title}</h2><div class="card">` +
      s.fields
        .map(
          (f) =>
            `<div class="row${f.type === 'checks' ? ' is-wide' : ''}"><div class="text"><label class="label" for="f-${f.key}">${esc(f.label)}</label>` +
            (f.help ? `<div class="help">${esc(f.help)}</div>` : '') +
            `</div><div class="control">${control(f)}</div></div>`
        )
        .join('') +
      `</div></section>`
  ).join('');
  for (const section of SCHEMA) for (const field of section.fields) bind(field);
  form.querySelectorAll('.reveal').forEach((b) =>
    b.addEventListener('click', () => {
      const input = document.getElementById(b.dataset.for);
      input.type = input.type === 'password' ? 'text' : 'password';
      b.textContent = input.type === 'password' ? '보기' : '숨기기';
    })
  );
}

function read(field, el) {
  switch (field.type) {
    case 'toggle':
      return el.checked;
    case 'number': {
      const n = Number(el.value);
      if (!el.value.trim() || !Number.isFinite(n)) return DEFAULTS[field.key];
      return Math.min(field.max, Math.max(field.min, n));
    }
    case 'checks':
      return [...el.querySelectorAll('input:checked')].map((i) => i.value);
    case 'select':
      return typeof DEFAULTS[field.key] === 'number' ? Number(el.value) : el.value;
    default:
      return el.value;
  }
}

// Shows a value that changed elsewhere, such as in a viewer's toolbar.
function write(field, el, value) {
  if (field.type === 'toggle') el.checked = value;
  else if (field.type === 'checks') el.querySelectorAll('input').forEach((i) => (i.checked = value.includes(i.value)));
  else el.value = value;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const field of SCHEMA.flatMap((section) => section.fields)) {
    if (!(field.key in changes)) continue;
    const { newValue = DEFAULTS[field.key] } = changes[field.key];
    if (JSON.stringify(newValue) === JSON.stringify(settings[field.key])) continue; // made on this page
    settings[field.key] = newValue;
    write(field, document.getElementById(`f-${field.key}`), newValue);
  }
});

let savedTimer = 0;
function bind(field) {
  const el = document.getElementById(`f-${field.key}`);
  if (field.type === 'webAccess') return bindWebAccess(el, flashSaved); // not stored: the permission is the value
  const commit = () => {
    const value = read(field, el);
    if (field.type === 'number') el.value = value;
    settings[field.key] = value;
    void saveSettings({ [field.key]: value }).then(flashSaved);
  };
  el.addEventListener('change', commit);
  if (field.type === 'text' || field.type === 'password') {
    let timer = 0;
    el.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(commit, 400);
    });
  }
}

function flashSaved() {
  const el = document.getElementById('saved');
  el.hidden = false;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => (el.hidden = true), 1500);
}

document.getElementById('reset').addEventListener('click', async () => {
  if (!confirm('모든 설정을 기본값으로 되돌릴까요? 기억한 비밀번호도 지워지고, 웹 주소의 파일 자동 열기도 꺼집니다')) return;
  await chrome.storage.local.clear();
  await chrome.permissions.remove(WEB_ACCESS);
  settings = await loadSettings();
  render();
  flashSaved();
});

// The current section in the side navigation follows the scroll position. The
// last sections cannot reach the top, so at the end of the page the one picked
// in the navigation counts, or else the last.
function markNav() {
  const top = (s) => document.getElementById(s.id).getBoundingClientRect().top;
  let current = SCHEMA.findLast((s) => top(s) < 120) ?? SCHEMA[0];
  if (scrollY + innerHeight >= document.documentElement.scrollHeight - 1) {
    const picked = SCHEMA.find((s) => `#${s.id}` === location.hash && top(s) >= 120);
    current = picked ?? (scrollY > 0 ? SCHEMA.at(-1) : current);
  }
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('is-current', a.dataset.id === current.id));
}
window.addEventListener('scroll', markNav, { passive: true });
window.addEventListener('hashchange', markNav);

render();
markNav();
