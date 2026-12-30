import icons from './icons.js';
import { kb } from './store.js';

export const call = (...a) => window.ide.call(...a);
const subs = {};
export const on = (name, f) => { (subs[name] ||= []).push(f); };
export const fire = (name, data) => { for (const f of subs[name] || []) f(data); };
window.ide.on(fire);

/** h('div.cls#id', {onclick, title}, ...дети) */
export function h(sel, props, ...kids) {
  const [, tag, rest] = /^([\w-]*)(.*)$/.exec(sel), el = document.createElement(tag || 'div');
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) if (m[1] === '#') el.id = m[2]; else el.classList.add(m[2]);
  if (props && (props.nodeType || typeof props !== 'object' || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'class') el.className += ' ' + v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
export function add(el, kids) {
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
}
export const fill = (el, ...kids) => { el.textContent = ''; return add(el, kids); };
export function icon(name, cls = '') {
  const s = document.createElement('i');
  s.className = 'ic ' + cls; s.innerHTML = icons[name] || icons.circle;
  return s;
}
export const btn = (ic, title, onclick, cls = '') => h('button.ib', { title, 'aria-label': title, onclick, class: cls }, icon(ic));
export const base = p => p.slice(p.lastIndexOf('/') + 1);
export const dir = p => { const d = p.slice(0, p.lastIndexOf('/')); return /^[A-Z]:$/.test(d) ? d + '/' : d || '/'; };
export const size = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' ГБ' : n > 1e6 ? (n / 1e6).toFixed(1) + ' МБ' : n > 1e3 ? Math.round(n / 1e3) + ' КБ' : n + ' Б';
export const debounce = (f, ms) => { let t; const g = (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; g.now = (...a) => { clearTimeout(t); f(...a); }; g.cancel = () => clearTimeout(t); return g; };
export const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c}`;
export const ago = d => { const m = (Date.now() - new Date(d)) / 6e4; return m < 1 ? 'только что' : m < 60 ? `${Math.floor(m)} мин назад` : m < 1440 ? `${Math.floor(m / 60)} ч назад` : m < 2880 ? 'вчера' : new Date(d).toLocaleDateString('ru', { day: 'numeric', month: 'long' }); };
export const projUrl = p => 'proj://file' + (p.startsWith('/') ? p : '/' + p).split('/').map(encodeURIComponent).join('/');

/* Игра — настоящее окно поверх страницы. Когда над ней нужно показать меню или окно, она на время прячется. */
const overlays = new Set();
export function overlay(el) { overlays.add(el); fire('overlay'); return () => { overlays.delete(el); fire('overlay'); }; }
export function covered(r) {
  for (const o of overlays) { const b = o.getBoundingClientRect(); if (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top) return true; }
  return false;
}

let toasts;
export function toast(text, kind = 'info', actions = []) {
  toasts ||= document.body.appendChild(h('div#toasts'));
  const t = h('div.toast.' + kind, icon({ info: 'info', ok: 'check', error: 'alert', warn: 'alert', love: 'heart' }[kind] || 'info'), h('div.tt', text),
    actions.map(([label, f]) => h('button.small', { onclick: () => { t.remove(); f(); } }, label)), btn('x', 'Закрыть', () => t.remove()));
  toasts.append(t);
  while (toasts.children.length > 4) toasts.firstChild.remove();
  if (!actions.length) setTimeout(() => { t.classList.add('bye'); setTimeout(() => t.remove(), 250); }, kind === 'error' ? 9000 : 3800);
  return t;
}
export const guard = f => async (...a) => { try { return await f(...a); } catch (e) { toast(e.message, 'error'); } };

export function modal({ title, body, actions = [], cls = '', onclose, dismiss = true }) {
  const back = document.activeElement;
  const close = v => { if (!w.isConnected) return; w.remove(); free(); onclose?.(v); if (back?.isConnected) back.focus(); };
  const box = h('div.modal', { class: cls, role: 'dialog', 'aria-label': title }, h('div.mhead', h('h2', title), btn('x', 'Закрыть', () => close())), h('div.mbody', body),
    actions.length ? h('div.mfoot', actions.map(a => h('button', { class: a.cls || '', onclick: async () => { if (await a.run?.() !== false) close('value' in a ? a.value : true); } }, a.label))) : null);
  const w = h('div.mwrap', { onmousedown: e => { if (e.target === w && dismiss) close(); }, onkeydown: e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'Enter' && e.target.tagName === 'INPUT') w.querySelector('.mfoot .primary')?.click(); } }, box);
  document.body.append(w);
  const free = overlay(w);
  (w.querySelector('[autofocus],.mbody input,.mfoot .primary') || box).focus();
  return { close, el: box };
}
export const ask = (title, text, yes = 'Да', cls = 'primary', extra = []) => new Promise(ok => {
  modal({ title, body: h('p.ask', text), onclose: v => ok(v === undefined ? null : v), actions: [{ label: 'Отмена', value: null, cls: 'ghost' }, ...extra, { label: yes, cls, value: true }].map(a => ({ ...a, run: () => true })) });
});

let openMenu;
export function menu(x, y, items) {
  openMenu?.();
  const m = h('div.menu', { role: 'menu' }, items.filter(Boolean).map(it => it === '-' ? h('hr') : h('button', { role: 'menuitem', class: it.cls || '', disabled: !!it.disabled, onclick: () => { close(); it.run(); } }, icon(it.icon || 'dot'), h('span', it.label), it.key && h('kbd', kb(it.key)), it.on !== undefined && icon(it.on ? 'check' : 'blank'))));
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px'; m.style.top = Math.max(6, y + r.height > innerHeight - 6 ? y - r.height : y) + 'px';
  const free = overlay(m), out = e => { if (!m.contains(e.target)) close(); }, key = e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const b = [...m.querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length].focus(); }
  };
  const close = () => { m.remove(); free(); removeEventListener('mousedown', out, true); removeEventListener('keydown', key, true); removeEventListener('blur', close); openMenu = null; };
  openMenu = close;
  addEventListener('mousedown', out, true); addEventListener('keydown', key, true); addEventListener('blur', close);
}
export const under = el => { const r = el.getBoundingClientRect(); return [r.left, r.bottom + 6]; };

/** Полоса между панелями: тянем и меняем размер. */
export function splitter(vertical, get, set, done) {
  const s = h('div.split' + (vertical ? '.v' : '.h'), {
    onpointerdown: e => {
      e.preventDefault(); s.setPointerCapture(e.pointerId); s.classList.add('on');
      const from = vertical ? e.clientX : e.clientY, was = get();
      const mv = m => set(was + ((vertical ? m.clientX : m.clientY) - from)), up = () => { s.removeEventListener('pointermove', mv); s.classList.remove('on'); done?.(); };
      s.addEventListener('pointermove', mv); s.addEventListener('pointerup', up, { once: true }); s.addEventListener('lostpointercapture', up, { once: true });
    },
  });
  return s;
}
export const FILE_ICON = p => {
  const n = base(p).toLowerCase(), e = n.slice(n.lastIndexOf('.') + 1);
  if (n === 'main.lua') return ['heart', 'c-pink']; if (n === 'conf.lua' || n === 'loveide.json') return ['settings', 'c-violet'];
  return { lua: ['moon', 'c-blue'], glsl: ['sparkles', 'c-violet'], frag: ['sparkles', 'c-violet'], vert: ['sparkles', 'c-violet'], json: ['braces', 'c-yellow'], md: ['fileText', 'c-dim'], txt: ['fileText', 'c-dim'],
    png: ['image', 'c-green'], jpg: ['image', 'c-green'], jpeg: ['image', 'c-green'], webp: ['image', 'c-green'], gif: ['image', 'c-green'], svg: ['image', 'c-green'], bmp: ['image', 'c-green'],
    ogg: ['music', 'c-orange'], mp3: ['music', 'c-orange'], wav: ['music', 'c-orange'], flac: ['music', 'c-orange'], ttf: ['type', 'c-yellow'], otf: ['type', 'c-yellow'], woff2: ['type', 'c-yellow'],
    love: ['heart', 'c-pink'], zip: ['archive', 'c-dim'], apk: ['phone', 'c-green'], appimage: ['package', 'c-blue'], tmx: ['grid', 'c-yellow'], tmj: ['grid', 'c-yellow'], sh: ['terminal', 'c-green'], py: ['code', 'c-yellow'] }[e] || ['file', 'c-dim'];
};
export const fileIcon = p => icon(...FILE_ICON(p));
