// Терминал с вкладками.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { call, on, h, icon, btn, fill, toast, menu, debounce } from './util.js';
import { S, abs, modKey } from './store.js';
import { open } from './editor.js';

let screens, tl, terms = [], cur = null, el;
const THEME = {
  night: { background: '#00000000', foreground: '#ece7ff', cursor: '#ff5ca8', selectionBackground: '#7a4bd066', black: '#2b2350', red: '#ff5d73', green: '#4fe0a5', yellow: '#ffd166', blue: '#3cc2ff', magenta: '#ff6fb1', cyan: '#6fe3f0', white: '#d9d2f5', brightBlack: '#7b72a6', brightRed: '#ff8494', brightGreen: '#83f0c2', brightYellow: '#ffe29a', brightBlue: '#7ed8ff', brightMagenta: '#ff9ccb', brightCyan: '#a2f1f8', brightWhite: '#ffffff' },
  day: { background: '#00000000', foreground: '#2a1f4a', cursor: '#df2c80', selectionBackground: '#c9b0ff88', black: '#2a1f4a', red: '#d42646', green: '#118a5c', yellow: '#a06a00', blue: '#0a78b8', magenta: '#c41c70', cyan: '#0c8292', white: '#675b8c', brightBlack: '#8f84b0', brightRed: '#e84a66', brightGreen: '#16a36e', brightYellow: '#b97d08', brightBlue: '#1a93d8', brightMagenta: '#df2c80', brightCyan: '#149cae', brightWhite: '#2a1f4a' },
};
const theme = () => THEME[S.set.theme] || THEME.night;
export function buildTerm() {
  screens = h('div.screens'); tl = h('div.tl');
  el = h('div.terms', screens, tl);
  new ResizeObserver(debounce(fit, 40)).observe(screens);
  return el;
}
const fit = () => { if (cur && screens.offsetWidth > 40 && screens.offsetHeight > 20) { cur.fit.fit(); } };
export async function newTerm(cwd, sh) {
  const x = new Terminal({ fontFamily: `'${S.set.font}', 'JetBrainsMono Nerd Font', 'Symbols Nerd Font', monospace`, fontSize: S.set.termSize, theme: theme(), allowTransparency: true, cursorBlink: true, cursorStyle: 'bar', scrollback: 8000, lineHeight: 1.15 });
  const t = { x, fit: new FitAddon(), box: h('div'), title: 'терминал', buf: [] };
  x.loadAddon(t.fit); x.loadAddon(new WebLinksAddon((_, u) => call('external', u)));
  // путь вида src/player.lua:12 открывает файл в редакторе
  x.registerLinkProvider({ provideLinks(y, cb) {
    const s = x.buffer.active.getLine(y - 1)?.translateToString(true) || '', out = [];
    for (const m of s.matchAll(S.boot.win ? /((?:[A-Za-z]:)?[\w./\\\-а-яёА-ЯЁ]+\.(?:lua|glsl|json|md|txt)):(\d+)/g : /([\w./\-а-яёА-ЯЁ]+\.(?:lua|glsl|json|md|txt)):(\d+)/g)) out.push({ range: { start: { x: m.index + 1, y }, end: { x: m.index + m[0].length, y } }, text: m[0], activate: () => open(abs((S.boot.win ? m[1].replaceAll('\\', '/') : m[1]).replace(/^\.\//, '')), +m[2]) });
    cb(out);
  } });
  x.attachCustomKeyEventHandler(e => {
    if (e.type !== 'keydown') return true;
    // на Mac копируют и вставляют привычными Cmd+C и Cmd+V; Ctrl+C остаётся программам терминала
    const mac = S.boot.mac && e.metaKey && !e.shiftKey;
    if (mac && e.code === 'KeyC' && x.hasSelection()) { navigator.clipboard.writeText(x.getSelection()); e.preventDefault(); return false; }
    if (mac && e.code === 'KeyV') { navigator.clipboard.readText().then(v => x.paste(v)); e.preventDefault(); return false; }
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyC') { navigator.clipboard.writeText(x.getSelection()); e.preventDefault(); return false; }
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyV') { navigator.clipboard.readText().then(v => x.paste(v)); e.preventDefault(); return false; }
    return !(/^F(5|6|7|11)$/.test(e.key) || (e.ctrlKey && e.code === 'Backquote' || modKey(e) && e.shiftKey && /^Key[PFEDB]$/.test(e.code)));
  });
  t.box.oncontextmenu = e => { e.preventDefault(); menu(e.clientX, e.clientY, [{ label: 'Копировать', icon: 'copy', key: 'Ctrl+Shift+C', disabled: !x.hasSelection(), run: () => navigator.clipboard.writeText(x.getSelection()) }, { label: 'Вставить', icon: 'paste', key: 'Ctrl+Shift+V', run: () => navigator.clipboard.readText().then(v => x.paste(v)) }, { label: 'Очистить', icon: 'clear', run: () => x.clear() }, '-', { label: 'Закрыть терминал', icon: 'trash', run: () => kill(t) }]); };
  screens.append(t.box); terms.push(t); x.open(t.box); show(t);
  try { const r = await call('termNew', { cols: x.cols, rows: x.rows, cwd, shell: sh }); t.id = r.id; t.title = r.title; } catch (e) { toast(e.message, 'error'); return kill(t); }
  if (t.dead) return call('termKill', t.id);
  x.onData(d => call('termWrite', t.id, d)); x.onResize(s => call('termSize', t.id, s.cols, s.rows)); call('termSize', t.id, x.cols, x.rows);
  x.onTitleChange(v => { t.title = v.split(/[/\\]/).pop().slice(0, 24) || t.title; list(); });
  for (const d of early.get(t.id) || []) x.write(d); early.delete(t.id);
  list();
}
const early = new Map();
on('term', m => {
  const t = terms.find(t => t.id === m.id);
  if (m.d !== undefined) { if (t) t.x.write(m.d); else early.set(m.id, [...(early.get(m.id) || []), m.d]); }
  if (m.exit !== undefined && t) kill(t, true);
});
function kill(t, gone) { const i = terms.indexOf(t); if (i < 0) return; terms.splice(i, 1); t.dead = true; if (!gone && t.id) call('termKill', t.id); t.x.dispose(); t.box.remove(); if (cur === t) { cur = null; if (terms.length) show(terms[Math.max(0, i - 1)]); } list(); }
function show(t) { cur = t; for (const o of terms) o.box.style.display = o === t ? '' : 'none'; fit(); t.x.focus(); list(); }
function list() {
  tl.style.display = terms.length > 1 ? '' : 'none';
  fill(tl, terms.map(t => h('div.node', { class: t === cur ? 'sel' : '', onclick: () => show(t) }, icon('terminal', 'c-pink'), h('span.nm', t.title), btn('x', 'Закрыть', e => { e.stopPropagation(); kill(t); }))));
}
export const ensureTerm = () => { if (!terms.length) newTerm(); else { fit(); cur?.x.focus(); } };
export const resetTerms = () => { for (const t of [...terms]) kill(t); };
export const termOptions = () => { for (const t of terms) { t.x.options.fontSize = S.set.termSize; t.x.options.theme = theme(); t.x.options.fontFamily = `'${S.set.font}', 'JetBrainsMono Nerd Font', monospace`; } fit(); };
