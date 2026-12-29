// Отладка: стек, переменные, выражения, точки останова, профайлер.
import { call, on, fire, h, icon, btn, fill, base, menu, modal, toast } from './util.js';
import { S, rel, abs } from './store.js';
import * as E from './editor.js';

export const D = { run: false, brk: null, frame: 0, paused: false };
let el, secs = {}, openSet = new Set(), seq = 0, waits = new Map(), lastVals = new Map(), alive = null;
const cmd = m => call('game', m);
export const req = (m, ms = 4000) => new Promise(ok => { const id = ++seq; waits.set(id, ok); cmd({ ...m, id }); setTimeout(() => { if (waits.delete(id)) ok({ ok: false, r: 'Игра не отвечает' }); }, ms); });
/** Место ошибки. Перед ним бывают слова: «Syntax error: », «error loading module 'x' from file 'x.lua':» */
export const errAt = s => { const m = /(?:^|[\s:])(?:\.\/)?([^\s:'"][^:\n'"]*\.lua):(\d+): ?([\s\S]*)/.exec(s); return m; };
const toErr = async quiet => {
  const { f, l } = D.err || {}; if (!f) return quiet || toast('В тексте ошибки не указан файл');
  if (await call('exists', abs(f))) E.open(abs(f), l, 1, !quiet); else if (!quiet) toast(`Файла «${f}» нет в проекте`, 'warn');
};
on('game', m => {
  if (m.e === 'reply') { waits.get(m.id)?.(m); waits.delete(m.id); }
  if (m.e === 'hello') { D.run = true; schedule(); }
  if (m.e === 'break') {
    D.brk = m; D.frame = 1; fire('show-side', 'debug');
    const top = m.stack.find(f => f.l > 0);
    if (m.reason === 'error') { const at = errAt(m.msg); D.err = { f: at?.[1] || top?.f, l: +(at?.[2] || top?.l || 1), msg: (at?.[3] || m.msg).trim().split('\n')[0], full: m.msg.trim() }; }
    if (top) go(m.stack.indexOf(top) + 1, D.err); else { if (D.err) E.setMarks({ err: D.err }); render(); }
    if (D.err) toErr(true);
  }
  if (m.e === 'resumed') { D.brk = null; D.frame = 0; D.err = null; E.setMarks({}); render(); }
  if (m.e === 'exit') { for (const ok of waits.values()) ok({ ok: false, r: 'Игра закрылась' }); waits.clear(); D.run = false; D.brk = null; D.err = null; clearTimeout(alive); E.setMarks({}); render(); }
  if (m.e === 'stepped' || m.e === 'paused') { D.paused = m.on ?? true; vars(); }
});
function go(i, still) {
  D.frame = i; const f = D.brk.stack[i - 1];
  E.setMarks({ now: D.err ? null : { f: f.f, l: f.l }, err: D.err });
  if (!still) call('exists', abs(f.f)).then(ok => { if (ok) E.open(abs(f.f), f.l, 1, false); });
  render();
}
function schedule() { clearTimeout(alive); alive = setTimeout(async () => { if (!D.run) return; if (!D.brk && !D.paused && el?.offsetParent && document.hasFocus() && !el.querySelector('.var input')) await vars(); schedule(); }, 900); }

const sec = (id, title, ...acts) => { const b = h('div.sb'), s = h('div.sec', h('div.sh', { onclick: e => { if (!e.target.closest('.ib')) s.classList.toggle('shut'); } }, icon('chevron', 'ch'), h('span', title), acts), b); secs[id] = b; b.sec = s; return s; };
export function buildDebug() {
  const w = h('input', { placeholder: 'Выражение, например player.x', onkeydown: e => { if (e.key === 'Enter' && w.value.trim()) { S.watch.push(w.value.trim()); w.value = ''; E.saveSession(); vars(); } } });
  el = h('div.view', h('div.vhead', h('h3', 'Отладка'), btn('bug', 'Запустить (F5)', () => fire('run'))), h('div.scroll', h('div#dbgtop'), sec('stack', 'Стек вызовов'), sec('vars', 'Переменные'), sec('watch', 'Выражения'), sec('bps', 'Точки останова', btn('trash', 'Убрать все', () => { S.bps.length = 0; fire('bps'); }))));
  secs.watchIn = h('div', { style: 'display:flex;padding:0 6px' }, (w.style.flex = 1, w)); secs.top = el.querySelector('#dbgtop');
  render(); return el;
}
function render() {
  if (!el) return;
  const b = D.brk;
  fill(secs.top, b && h('div.dbar', h('button.primary.small', { onclick: () => step('continue') }, D.err ? 'Дальше' : 'Продолжить'), !D.err && [btn('stepOver', 'Шаг через (F10)', () => step('next')), btn('stepInto', 'Шаг внутрь (F8)', () => step('step')), btn('stepOut', 'Выйти из функции (Shift+F8)', () => step('out'))], btn('stop', 'Остановить (Shift+F5)', () => fire('stop'))),
    D.err && h('div.errcard', h('b', 'Игра упала с ошибкой'), h('code', D.err.full), h('div.row', { style: 'margin-top:9px;flex-wrap:wrap' }, h('button.small', { onclick: () => toErr() }, 'К строке'), h('button.small', { onclick: () => navigator.clipboard.writeText(D.err.full + '\n' + (b.trace || '').trim()).then(() => toast('Ошибка скопирована', 'ok')) }, 'Скопировать'), h('button.small', { onclick: () => fire('restart') }, 'Перезапустить'))),
    b && !D.err && h('div.empty', b.reason === 'bp' ? 'Остановка на точке останова' : 'Остановка после шага'));
  secs.stack.sec.style.display = b ? '' : 'none';
  fill(secs.stack, b?.stack.length ? b.stack.map((f, i) => h('div.frame', { class: D.frame === i + 1 ? 'on' : '', onclick: () => go(i + 1) }, h('span', f.n), h('span.at', `${f.f}:${f.l}`))) : h('div.empty', 'Стек пуст'));
  bps(); vars();
}
const TIPS = { stack: '', idle: 'Запусти игру, и здесь появятся её переменные. Значения можно менять двойным щелчком.' };
let drawing = 0;
async function vars() {
  if (!el) return;
  const my = ++drawing;
  if (!D.run) { fill(secs.vars, h('div.empty', TIPS.idle)); fill(secs.watch, (S.watch || []).map((x, i) => watchRow(x, i, { v: '—', t: 'nil' })), secs.watchIn); return; }
  if (!el.offsetParent) return;
  const r = await req({ c: 'vars', fresh: true, frame: D.brk ? D.frame : undefined });
  if (!r.ok || my !== drawing) return;
  const g = r.r, groups = g.locals ? [['local-переменные', g.locals], ['Внешние (upvalue)', g.up], ['Глобальные', g.globals]] : [['Файлы игры', g.file], ['Глобальные', g.globals]];
  const out = [];
  for (const [t, list] of groups) if (list.length) { out.push(h('div.lbl', { style: 'padding:5px 6px 2px' }, t)); out.push(await rows(list, t, 0)); }
  const w = S.watch?.length ? await req({ c: 'watch', list: S.watch, frame: D.brk ? D.frame : undefined }) : { r: [] };
  if (my !== drawing || el.querySelector('.var input')) return;
  fill(secs.vars, out.length ? out : h('div.empty', 'У игры нет своих переменных'));
  const wr = []; for (const [i, x] of (S.watch || []).entries()) wr.push(watchRow(x, i, w.r[i] || { v: '?', t: 'error' }));
  fill(secs.watch, wr, secs.watchIn);
}
async function rows(list, path, depth) {
  const out = [];
  for (const v of list) {
    const id = path + '/' + (v.src || '') + v.n, isOpen = v.r && openSet.has(id), old = lastVals.get(id);
    lastVals.set(id, v.v);
    const val = h('span.v', { class: 't-' + v.t, title: v.v }, v.v);
    const row = h('div.var', { class: (isOpen ? 'open' : '') + (old !== undefined && old !== v.v && v.t !== 'table' ? ' new' : ''), style: `padding-left:${4 + depth * 12}px`, title: v.src ? v.src : '', ondblclick: () => v.s && edit(row, val, v), oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, [v.s && { label: 'Изменить', icon: 'edit', run: () => edit(row, val, v) }, { label: 'Скопировать', icon: 'copy', run: () => navigator.clipboard.writeText(v.v) }, !depth && { label: 'Следить', icon: 'eye', run: () => { S.watch.push(v.n); E.saveSession(); vars(); } }, v.f && { label: 'К определению', icon: 'code', run: () => E.open(abs(v.f), v.l) }]); } },
      h('span.ch', { onclick: () => { if (!v.r) return; isOpen ? openSet.delete(id) : openSet.add(id); vars(); } }, v.r ? icon('chevron') : ''), h('span.k', v.n), val);
    out.push(row);
    if (isOpen && depth < 12) { const c = await req({ c: 'children', ref: v.r }); if (c.ok) { out.push(await rows(c.r, id, depth + 1)); if (c.total > c.r.length) out.push(h('div.empty', `…и ещё ${c.total - c.r.length}`)); } }
  }
  return out;
}
function edit(row, val, v) {
  const i = h('input', { value: v.v, onkeydown: async e => { e.stopPropagation(); if (e.key === 'Escape') { i.remove(); vars(); } if (e.key === 'Enter') { const r = await req({ c: 'set', ref: v.s, code: i.value, frame: D.brk ? D.frame : undefined }); if (!r.ok) toast('Не получилось: ' + r.r, 'error'); i.remove(); vars(); } }, onblur: () => { i.remove(); vars(); } });
  val.replaceWith(i); i.focus(); i.select();
}
const watchRow = (x, i, v) => h('div.var', h('span.ch'), h('span.k', x), h('span.v', { class: 't-' + v.t, title: v.v }, v.v), btn('x', 'Убрать', () => { S.watch.splice(i, 1); E.saveSession(); vars(); }));
function bps() {
  fill(secs.bps, S.bps.length ? S.bps.map(b => h('div.frame', { onclick: () => E.open(abs(b.f), b.l), oncontextmenu: e => { e.preventDefault(); bpMenu(e.clientX, e.clientY, b); } }, h('span.bpdot', { style: 'align-self:center', class: b.off ? 'off' : b.c ? 'cond' : '', title: 'Включить или выключить', onclick: e => { e.stopPropagation(); b.off = !b.off; fire('bps'); } }), h('span', base(b.f)), b.c && h('span.dim', 'если ' + b.c), h('span.at', b.l))) : h('div.empty', 'Щёлкни слева от номера строки, и игра остановится на ней.'));
}
function bpMenu(x, y, b) {
  menu(x, y, [{ label: b.c ? 'Изменить условие' : 'Добавить условие', icon: 'edit', run: () => { const i = h('input', { value: b.c || '', placeholder: 'player.hp <= 0' }); modal({ title: 'Условие остановки', body: [h('p.ask', `${b.f}, строка ${b.l}. Игра остановится, только когда выражение истинно.`), i], actions: [{ label: 'Готово', cls: 'primary', run: () => { b.c = i.value.trim(); fire('bps'); } }] }); } }, { label: b.off ? 'Включить' : 'Выключить', icon: 'eye', run: () => { b.off = !b.off; fire('bps'); } }, { label: 'Убрать', icon: 'trash', run: () => { S.bps.splice(S.bps.indexOf(b), 1); fire('bps'); } }]);
}
on('bp-menu', ({ x, y, path, line }) => { let b = S.bps.find(b => b.f === rel(path) && b.l === line); if (!b) { b = { f: rel(path), l: line }; S.bps.push(b); fire('bps'); } bpMenu(x, y, b); });
export const bpList = () => S.bps.filter(b => !b.off).map(({ f, l, c }) => ({ f, l, c }));
on('bps', () => { bps(); if (D.run) cmd({ c: 'bps', list: bpList() }); });
export const step = mode => { if (D.brk) cmd({ c: 'go', mode }); };
export const refreshVars = () => vars();
// значение под мышью, пока игра остановлена
export async function hoverValue(expr) { if (!D.brk) return null; const r = await req({ c: 'eval', code: expr, frame: D.frame }); return r.ok && r.r[0] ? r.r[0].v : null; }

/* ---- профайлер ---- */
export function buildProfiler() {
  let on1 = false, last = null; const go1 = h('button.small', { onclick: () => { if (!D.run) return toast('Сначала запусти игру'); set(!on1); cmd({ c: 'prof', on: on1 }); } }, 'Начать замер'), body = h('div.scroll'), note = h('span.dim', 'Покажет, какие функции съедают время кадра.');
  const set = v => { on1 = v; go1.textContent = v ? 'Остановить' : 'Начать замер'; go1.classList.toggle('danger', v); };
  const draw = () => {
    const m = last; if (!m || !m.n) return;
    note.textContent = `${m.n} замеров · скомпилированный код ${Math.round(100 * (m.vm.N || 0) / m.n)}% · интерпретатор ${Math.round(100 * (m.vm.I || 0) / m.n)}% · функции LÖVE ${Math.round(100 * (m.vm.C || 0) / m.n)}% · сборка мусора ${Math.round(100 * (m.vm.G || 0) / m.n)}%`;
    const line = (n, c, extra) => { const p = 100 * c / m.n, at = /([^\s:]+\.lua):(\d+)/.exec(n); return h('div.frame', { onclick: () => at && call('exists', abs(at[1])).then(ok => ok && E.open(abs(at[1]), +at[2])) }, h('span', { style: 'width:52px;text-align:right;font-variant-numeric:tabular-nums' }, p.toFixed(1) + '%'), h('span', { style: `align-self:center;height:7px;border-radius:5px;background:var(--grad);width:${Math.max(2, p * 1.6)}px` }), h('span.mono', n), extra && h('span.at', extra)); };
    fill(body, h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:0 10px 10px' }, h('div', h('div.lbl', 'Функции (вместе с вызванными)'), m.fn.filter(f => !/bridge\.lua|boot\.lua/.test(f.n)).slice(0, 30).map(f => line(f.n, f.total, 'сама ' + (100 * f.self / m.n).toFixed(1) + '%'))), h('div', h('div.lbl', 'Самые горячие строки'), m.line.slice(0, 30).map(f => line(f.n, f.c)))));
  };
  on('game', m => { if (m.e === 'prof') { last = m; if (m.on !== on1) set(m.on); draw(); } if (m.e === 'exit') set(false); });
  return h('div', { style: 'display:flex;flex-direction:column' }, h('div.row', { style: 'padding:2px 12px 8px' }, go1, note), body);
}
